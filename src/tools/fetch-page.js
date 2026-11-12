import { AiError, AiErrorCode } from "../ai/errors.js";

/**
 * Reading a page from the open internet — with the guards that make it safe.
 *
 * WHY THIS IS THE MOST DANGEROUS FILE IN THE PROJECT
 * Everywhere else, the untrusted input is something the owner typed. Here it is
 * an arbitrary URL that a *model* chose, fetched by a Worker that sits inside
 * Cloudflare's network. That combination is the classic server-side request
 * forgery setup: point the fetcher at an internal address and the reply becomes
 * a side channel for things the Worker can reach and the caller cannot.
 *
 * THE GUARDS, AND WHAT EACH ONE ACTUALLY STOPS
 *
 * 1. https only. Stops plaintext interception and removes a whole class of
 *    redirect tricks. Nothing an assistant needs to read requires http.
 *
 * 2. A hostname deny-list (below) checked BEFORE the request and again on every
 *    redirect hop. Stops "http://169.254.169.254/..." — the cloud metadata
 *    endpoint — and localhost/RFC1918 names, which are the two things an SSRF
 *    attack is actually after.
 *
 * 3. Redirects handled by hand, capped at 3. `redirect: "follow"` would let a
 *    public URL 302 to an internal one and never consult the deny-list. Handling
 *    them manually is the whole point: each hop is re-validated.
 *
 * 4. A byte cap enforced while streaming, not after. `await response.text()` on
 *    a hostile URL is an unbounded allocation; a 2 GB stream would kill the
 *    isolate and take every other request on it with it.
 *
 * 5. HTML is stripped to text, never passed through as markup, and the result
 *    is framed as untrusted content for the model.
 *
 * WHAT THIS DOES NOT STOP
 * DNS rebinding: a hostname can resolve to a private address after the check.
 * Workers cannot do a DNS lookup, so this cannot be closed here. It is recorded
 * rather than ignored — the deny-list makes the easy attack impossible, and the
 * remaining one requires an attacker who controls a DNS server *and* knows the
 * hostname the model will be asked to fetch.
 */

const MAX_BYTES = 300_000;
const MAX_CHARS = 12_000;
const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 10_000;

/**
 * Hostnames that must never be fetched.
 *
 * Matched as exact names or suffixes, so "metadata.google.internal" and
 * "x.internal" both fail without a regex that can be fooled by "internal.evil".
 */
const BLOCKED_SUFFIXES = [
  "localhost",
  "localhost.localdomain",
  "local",
  "internal",
  "intranet",
  "lan",
  "home.arpa",
  "in-addr.arpa",
  "ip6.arpa",
  // Cloud metadata endpoints. 169.254.169.254 is the one that matters; the rest
  // are the equivalents on other clouds and cost nothing to list.
  "metadata.google.internal",
  "metadata.goog",
];

/** Literal IPs that are private, loopback, link-local or unspecified. */
function isBlockedIpv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const octets = m.slice(1).map(Number);
  if (octets.some((n) => n > 255)) return true; // malformed: refuse, do not guess
  const [a, b] = octets;
  return (
    a === 0 || // "this network"
    a === 10 || // RFC1918
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local, incl. 169.254.169.254
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 168) || // RFC1918
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    a >= 224 // multicast and reserved
  );
}

/** @returns {string|null} a reason when the URL must not be fetched */
export function rejectReason(rawUrl) {
  let url;
  try {
    url = new URL(String(rawUrl));
  } catch {
    return "not a valid URL";
  }

  if (url.protocol !== "https:") return "only https URLs can be read";

  // Credentials in a URL are never needed to read a page and are a phishing
  // vector ("https://trusted.example@evil.example/").
  if (url.username || url.password) return "URLs with credentials are refused";

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return "no host";

  if (isBlockedIpv4(host)) return "private or link-local addresses are refused";
  // IPv6 literals: refuse all of them. A Worker has no legitimate reason to read
  // one, and zone-id and mapped-address forms are easy to get wrong.
  if (host.includes(":") || host.startsWith("[")) return "IPv6 literals are refused";

  for (const suffix of BLOCKED_SUFFIXES) {
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return "that hostname is not reachable from here";
    }
  }

  // A hostname with no dot cannot be a public site. This catches "internalserver"
  // and every single-label name used on a private network.
  if (!host.includes(".")) return "single-label hostnames are refused";

  return null;
}

/**
 * Turns HTML into readable text.
 *
 * Deliberately not a parser: a parser is a dependency, and dependencies in a
 * Worker bundle are paid for on every cold start. This removes the parts that
 * are never prose and collapses the rest. The output is fed to a model, not
 * rendered, so precision matters less than dropping <script> and <style>.
 */
export function htmlToText(html) {
  return String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|br)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/\n\s*\n\s*\n+/g, "\n\n")
    .trim();
}

/**
 * Fetches a URL and returns readable text.
 *
 * FAILURE POLICY: never throws for a bad page. A page that 404s, is blocked, or
 * is not https returns `{ok:false, reason}` so the model can tell the owner what
 * happened rather than the whole answer dying. Only a genuine programming error
 * propagates.
 */
export async function readPage(rawUrl, options = {}) {
  const { fetchImpl, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, maxChars = MAX_CHARS } = options;
  const doFetch = fetchImpl || globalThis.fetch;
  if (typeof doFetch !== "function") {
    throw new AiError(AiErrorCode.NETWORK, "No fetch implementation available", { provider: "web" });
  }

  let current = String(rawUrl || "").trim();
  if (!/^https?:\/\//i.test(current)) {
    // A bare "example.com" is what a model usually emits when asked to read a
    // site. Assuming https is kinder than failing, and the scheme check above
    // still applies to the result.
    current = `https://${current.replace(/^\/+/, "")}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const reason = rejectReason(current);
      if (reason) return { ok: false, url: current, reason };

      const response = await doFetch(current, {
        method: "GET",
        redirect: "manual",
        headers: {
          // Some sites serve a stub to unknown clients; an honest UA is also the
          // polite thing to do.
          "user-agent": "JERVIS/5 (personal assistant; +https://workers.dev)",
          accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
        },
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) return { ok: false, url: current, reason: "redirect with no location" };
        current = new URL(location, current).toString();
        // The next loop iteration re-validates before fetching.
        continue;
      }

      if (!response.ok) {
        return { ok: false, url: current, reason: `the server answered ${response.status}` };
      }

      const type = (response.headers.get("content-type") || "").toLowerCase();
      const readable = type === "" || /text\/|application\/(xhtml|xml|json)/.test(type);
      if (!readable) {
        return { ok: false, url: current, reason: `that address is ${type}, not readable text` };
      }

      const text = await readBounded(response, maxBytes);
      const isHtml = /html|xml/.test(type) || /^\s*</.test(text);
      const body = (isHtml ? htmlToText(text) : text).slice(0, maxChars);

      return {
        ok: true,
        url: current,
        title: extractTitle(text),
        text: body,
        truncated: text.length >= maxBytes || body.length >= maxChars,
      };
    }

    return { ok: false, url: current, reason: `more than ${MAX_REDIRECTS} redirects` };
  } catch (error) {
    if (controller.signal.aborted) {
      return { ok: false, url: current, reason: `timed out after ${timeoutMs}ms` };
    }
    return { ok: false, url: current, reason: "could not be reached" };
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a body with a hard ceiling, aborting the stream once it is hit. */
async function readBounded(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let out = "";
  let total = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
      if (total >= maxBytes) {
        // Stop pulling rather than trusting the server to stop sending.
        await reader.cancel().catch(() => {});
        break;
      }
    }
    out += decoder.decode();
  } finally {
    reader.releaseLock?.();
  }

  return out;
}

function extractTitle(html) {
  const m = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(String(html || ""));
  return m ? htmlToText(m[1]).slice(0, 200) : "";
}
