/**
 * VERIFY — a second, mechanical look at an answer before it is trusted.
 *
 * THE REQUEST THIS ANSWERS
 * "Be honest. Don't be afraid to have made a mistake; when a mistake is found,
 * correct it." That is not a request for more confidence. It is a request for the
 * assistant to say *which parts of this answer it could not check*.
 *
 * WHAT THIS IS NOT
 * It is not a second model judging the first. Two models agreeing is not
 * evidence: they share training data and failure modes, they cost twice as much,
 * and the judge is as happy to be confidently wrong as the author. A critic model
 * would make the output feel audited without making it more true.
 *
 * WHAT IT IS
 * A small set of patterns that catch the mistakes this deployment actually makes,
 * each one checkable without judgement:
 *
 *   - a URL to a host that was not read for this request
 *   - a precise number or year with nothing behind it
 *   - "studies show" / "according to" with no citation
 *   - a Burmese cluster broken by a space (renders as a dotted circle)
 *   - absolute certainty in an answer that had no retrieved context at all
 *
 * Every check is deterministic, so a flagged answer is reproducible and the flag
 * can be argued with. The output says what could not be checked; it never claims
 * the answer is wrong.
 */

/** Hosts this deployment can legitimately have read from. */
const KNOWN_SOURCE_HOSTS = [
  "api.openalex.org",
  "export.arxiv.org",
  "arxiv.org",
  "api.crossref.org",
  "doi.org",
  "api.github.com",
  "github.com",
  "wikipedia.org",
];

const ISSUE_LIMIT = 5;

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function knownHost(host) {
  if (!host) return false;
  return KNOWN_SOURCE_HOSTS.some((known) => host === known || host.endsWith(`.${known}`));
}

/** A Burmese combining mark that has been orphaned after a space. */
const DANGLING_MARK = /(^|[\s(])([\u102B-\u103E\u1056-\u1059\u105E-\u1060\u1062-\u1064\u1067-\u106D])/;

/**
 * @param {string} answer the text that was produced
 * @param {object} opts
 * @param {string} opts.groundedText the retrieved text this answer was allowed to
 *   rely on, if any. Empty means the answer came from training data alone.
 * @param {string[]} opts.sourceUrls URLs actually fetched for this request
 */
export function verifyAnswer(answer, { groundedText = "", sourceUrls = [] } = {}) {
  const text = String(answer || "");
  const issues = [];
  const grounded = String(groundedText || "");
  const allowedHosts = new Set(sourceUrls.map(hostOf).filter(Boolean));

  const push = (issue) => {
    if (issues.length < ISSUE_LIMIT) issues.push(issue);
  };

  /* 1. Links the answer could not have read. */
  const urls = text.match(/https?:\/\/[^\s)<>"'\]]+/g) || [];
  for (const url of urls.slice(0, 4)) {
    const host = hostOf(url);
    if (!host) continue;
    if (allowedHosts.has(host) || knownHost(host)) continue;
    push({
      kind: "unverified_link",
      severity: "warn",
      detail: `The answer cites ${host}, which was not read for this request.`,
      fix: "Treat that link as unverified until it is opened.",
    });
  }

  /* 2. Numbers with nothing behind them. */
  const numbers = text.match(/\b(?:19|20)\d{2}\b|\b\d{3,}(?:[.,]\d+)?\b|\b\d+(?:\.\d+)?\s?%/g) || [];
  if (numbers.length > 0) {
    if (!grounded) {
      push({
        kind: "unsourced_number",
        severity: "warn",
        detail: `The answer states ${numbers.slice(0, 3).join(", ")} with no retrieved source behind it.`,
        fix: "Ask for a source, or check the figure before using it.",
      });
    } else {
      const missing = numbers.filter((n) => !grounded.includes(String(n).replace(/\s/g, "")));
      if (missing.length > 0) {
        push({
          kind: "unsourced_number",
          severity: "warn",
          detail: `${missing.slice(0, 3).join(", ")} does not appear in the retrieved text, so it came from memory.`,
          fix: "Check it. A number that is not in the source is the most common way an answer drifts.",
        });
      }
    }
  }

  /* 3. Attribution without a citation. */
  if (
    /\b(studies|research|researchers|scientists|experts|reports?)\s+(show|shows|suggest|suggests|say|said|found|find)\b/i.test(
      text
    ) &&
    urls.length === 0
  ) {
    push({
      kind: "unsourced_claim",
      severity: "warn",
      detail: 'The answer appeals to "studies" or "experts" without naming one.',
      fix: "Ask which study. An appeal to unnamed authority is not a source.",
    });
  }

  /* 4. Broken Burmese clusters -- the failure the language rules exist to prevent. */
  const broken = DANGLING_MARK.exec(text);
  if (broken) {
    push({
      kind: "broken_myanmar",
      severity: "warn",
      detail: `A Burmese combining mark appears on its own after a space ("${broken[1]}${broken[2]}"). It will render as a dotted circle.`,
      fix: "Fix the cluster: the mark belongs on the consonant before it.",
    });
  }

  /* 5. Certainty where there was nothing to be certain about. */
  if (
    !grounded &&
    /\b(definitely|certainly|guaranteed|without a doubt|100%)\b/i.test(text) &&
    !/\b(may|might|could|probably|likely)\b/i.test(text)
  ) {
    push({
      kind: "unearned_certainty",
      severity: "info",
      detail: "The answer is stated with certainty and had no retrieved source behind it.",
      fix: "Worth a second look; this is a warning, not proof of an error.",
    });
  }

  const state = issues.some((i) => i.severity === "warn") ? "unsupported" : "clean";

  return {
    state,
    issues,
    checked: {
      urls: urls.length,
      numbers: numbers.length,
      grounded: Boolean(grounded),
      chars: text.length,
    },
    /**
     * Stated in the payload so the page cannot imply more was checked than was.
     */
    scope:
      "Mechanical checks only: links, numbers, attribution, Burmese clusters, and certainty. A clean result does not mean the answer is correct.",
  };
}
