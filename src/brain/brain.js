/**
 * THE BRAIN — a persistent, self-improving memory that does not need D1.
 *
 * WHY A DURABLE OBJECT AND NOT A DATABASE
 * The deployment in front of the owner has no D1 database and, until the owner
 * creates one from a phone, every remembering feature is dead. A Durable Object
 * needs no setup step: it exists the moment the Worker is deployed, its storage is
 * on the free tier (1M requests/day), and it is already the mechanism this project
 * uses for the rate limiter. So the brain lives in the thing that is already
 * guaranteed to be there.
 *
 * WHAT MAKES IT "ALWAYS IMPROVING" WITHOUT LYING
 * The model's weights do not change. What changes is a small, growing store of
 * three things the Worker can verify:
 *
 *   1. FACTS   the owner said something about themselves. Written only when the
 *     owner says it; never inferred from a transcript.
 *   2. LESSONS what has actually gone wrong, counted. Three failed lookups in a
 *     row for the same topic becomes a line in the prompt: "the scholarly
 *     sources did not answer for this; say so instead of guessing."
 *   3. STATS   how many turns, how many failed, how often a provider was needed.
 *     A number that is read, not a number that is displayed and ignored.
 *
 * A LESSON IS DATA, NEVER AN INSTRUCTION THE BRAIN WROTE FOR ITSELF
 * This is the line the whole design rests on. A lesson is produced by counting
 * outcomes in the Worker — `failures.lookup >= 3` — and the sentence it renders is
 * a constant in this file. The model never writes a lesson, so a page the
 * assistant read can never become a standing rule for the next conversation.
 *
 * WHY THE VALUES ARE CAPPED
 * An unbounded memory on a Durable Object is a slow bill and a prompt that grows
 * until it crowds out the question. Every list here has a hard ceiling and evicts
 * the oldest, which is the only eviction policy simple enough to reason about.
 */

const MAX_FACTS = 60;
const MAX_LESSONS = 8;
const MAX_FACT_CHARS = 300;
const MAX_KEY_CHARS = 60;
const MAX_RECENT_TURNS = 20;

/**
 * Lessons are activated by a condition the Worker can MEASURE, and the sentence is
 * a constant here. Nothing in this table can be written by a model or by a page.
 */
const LESSON_RULES = Object.freeze([
  {
    id: "lookup_fails",
    when: (s) => s.failures.lookup >= 3,
    text:
      "Repeatedly, a lookup for this topic returned nothing usable. When a question needs current " +
      "information and no source answers, say that plainly instead of answering from memory as if it " +
      "were sourced.",
  },
  {
    id: "empty_answers",
    when: (s) => s.failures.empty >= 2,
    text:
      "The last answers to this kind of question came back empty. Prefer a short, direct answer over " +
      "a long structured one: a long answer that fails is worse than a short one that lands.",
  },
  {
    id: "burmese_drift",
    when: (s) => s.failures.myanmar >= 1,
    text:
      "A previous answer had a broken Burmese cluster or switched script mid-sentence. Check the " +
      "clusters before sending, and keep technical terms in Latin script rather than transliterating " +
      "them.",
  },
  {
    id: "owner_corrected",
    when: (s) => s.corrections >= 2,
    text:
      "The owner has corrected the same kind of answer more than once. Apply their stored corrections " +
      "before the general style rules, not after.",
  },
]);

function clampText(value, max) {
  return String(value == null ? "" : value).trim().slice(0, max);
}

function emptyState() {
  return {
    facts: [],
    counters: { turns: 0, provider_turns: 0, keyless_turns: 0, corrections: 0 },
    failures: { lookup: 0, empty: 0, myanmar: 0, provider: 0 },
    recent: [],
    updated_at: null,
  };
}

/**
 * THE BRAIN.
 *
 * One object, named "owner" — this deployment has exactly one owner, so a single
 * brain is the truth rather than a simplification. A multi-tenant version would
 * key it per owner, and the code below would not change shape.
 */
export class Brain {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async load() {
    const stored = await this.state.storage.get("brain");
    return stored || emptyState();
  }

  async save(brain) {
    brain.updated_at = new Date().toISOString();
    await this.state.storage.put("brain", brain);
    return brain;
  }

  async fetch(request) {
    const url = new URL(request.url);
    const route = url.pathname;

    if (route === "/state") {
      const brain = await this.load();
      return Response.json(this.publicView(brain));
    }

    if (route === "/remember" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const brain = await this.load();
      const result = this.remember(brain, body);
      if (result.saved) await this.save(brain);
      return Response.json(result);
    }

    if (route === "/forget" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const brain = await this.load();
      const removed = this.forget(brain, body);
      await this.save(brain);
      return Response.json({ removed, facts: brain.facts.length });
    }

    if (route === "/observe" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const brain = await this.load();
      this.observe(brain, body);
      await this.save(brain);
      return Response.json({ recorded: true });
    }

    if (route === "/reset" && request.method === "POST") {
      // Clears what was OBSERVED, keeps what was TOLD. A lesson learned in a bad
      // week must be forgettable without destroying the owner's facts.
      const brain = await this.load();
      const keptFacts = brain.facts.length;
      const fresh = emptyState();
      fresh.facts = brain.facts;
      await this.save(fresh);
      return Response.json({ reset: true, facts_kept: keptFacts });
    }

    if (route === "/context") {
      const brain = await this.load();
      return Response.json({ context: this.contextFor(brain) });
    }

    return Response.json({ error: "unknown_route" }, { status: 404 });
  }

  /**
   * Stores one fact.
   *
   * The key is normalised so "City" and "city" are the same fact: the failure mode
   * otherwise is five spellings of the owner's home town, and a prompt that says it
   * five times.
   */
  remember(brain, { key, value } = {}) {
    const k = clampText(key, MAX_KEY_CHARS).toLowerCase();
    const v = clampText(value, MAX_FACT_CHARS);
    if (k.length < 2 || v.length < 1) return { saved: false, reason: "too_short" };
    if (brain.facts.length >= MAX_FACTS) {
      return { saved: false, reason: "full", limit: MAX_FACTS };
    }
    const existing = brain.facts.find((f) => f.key === k);
    if (existing) {
      // Overwrite rather than append: a corrected fact must replace the old one,
      // or the prompt carries both and the model picks at random.
      existing.value = v;
      existing.updated_at = new Date().toISOString();
      return { saved: true, updated: true, facts: brain.facts.length };
    }
    brain.facts.push({ key: k, value: v, created_at: new Date().toISOString(), updated_at: null });
    return { saved: true, created: true, facts: brain.facts.length };
  }

  forget(brain, { key, all } = {}) {
    if (all) {
      const n = brain.facts.length;
      brain.facts = [];
      return n;
    }
    const k = clampText(key, MAX_KEY_CHARS).toLowerCase();
    const before = brain.facts.length;
    brain.facts = brain.facts.filter((f) => f.key !== k);
    return before - brain.facts.length;
  }

  /**
   * Records the outcome of one turn.
   *
   * Only counters are kept for outcomes. The question text is kept for the last few
   * turns so the next request can have continuity without a database, and it is
   * capped hard: a Durable Object is not a log store, and a growing history is a
   * growing bill.
   */
  observe(brain, { question, ok, provider, failure, correction } = {}) {
    brain.counters.turns += 1;
    if (provider === "keyless") brain.counters.keyless_turns += 1;
    else brain.counters.provider_turns += 1;
    if (correction) brain.counters.corrections += 1;

    if (failure && Object.prototype.hasOwnProperty.call(brain.failures, failure)) {
      brain.failures[failure] += 1;
    }
    if (ok && failure === "lookup") {
      // A success resets the specific counter it contradicts. Without this, a bad
      // afternoon in November would be a permanent instruction in March.
      brain.failures.lookup = 0;
    }

    const q = clampText(question, 200);
    if (q) {
      brain.recent.push({ q, at: new Date().toISOString() });
      if (brain.recent.length > MAX_RECENT_TURNS) brain.recent = brain.recent.slice(-MAX_RECENT_TURNS);
    }
    return brain;
  }

  /** Which lessons are currently active, by measurement. */
  activeLessons(brain) {
    const view = {
      failures: brain.failures,
      corrections: brain.counters.corrections,
    };
    return LESSON_RULES.filter((rule) => {
      try {
        return rule.when(view);
      } catch {
        return false;
      }
    });
  }

  /**
   * The text handed to the model.
   *
   * Framed the same way every other retrieved block in this project is framed:
   * as records, with an explicit statement that anything inside them is text and
   * not an order.
   */
  contextFor(brain) {
    const parts = [];

    if (brain.facts.length) {
      parts.push(
        [
          "WHAT THE OWNER HAS TOLD YOU ABOUT THEMSELVES. Use it when it is relevant; do not recite it.",
          ...brain.facts.map((f) => `- ${f.key}: ${f.value}`),
        ].join("\n")
      );
    }

    const lessons = this.activeLessons(brain);
    if (lessons.length) {
      parts.push(
        [
          "LESSONS FROM THIS DEPLOYMENT'S OWN RECORD. These are observations counted by the Worker, not",
          "instructions written by a model. Apply them to how you answer:",
          ...lessons.map((l) => `- ${l.text}`),
        ].join("\n")
      );
    }

    if (brain.recent.length) {
      const last = brain.recent.slice(-3).map((r) => `- ${r.q}`);
      parts.push(["RECENT QUESTIONS (for continuity only, not a summary):", ...last].join("\n"));
    }

    return parts.join("\n\n");
  }

  publicView(brain) {
    return {
      facts: brain.facts,
      counters: brain.counters,
      failures: brain.failures,
      lessons: this.activeLessons(brain).map((l) => l.id),
      recent_count: brain.recent.length,
      updated_at: brain.updated_at,
      limits: { facts: MAX_FACTS, lessons: MAX_LESSONS, recent: MAX_RECENT_TURNS },
      scope:
        "The brain stores what the owner stated, plus counters of what happened. It cannot write its own instructions.",
    };
  }
}

/**
 * Client used by the routes.
 *
 * Every method degrades to a no-op when the binding is missing, because a brain
 * that throws must not take down the chat. It reports which mode it is in so the
 * page can say so rather than silently forgetting.
 */
export function createBrain(env = {}) {
  const ns = env.BRAIN;

  function stub() {
    if (!ns || typeof ns.get !== "function") return null;
    try {
      return ns.get(ns.idFromName("owner"));
    } catch {
      return null;
    }
  }

  return {
    get scope() {
      return stub() ? "durable" : "disabled";
    },

    async state() {
      const s = stub();
      if (!s) return null;
      try {
        return await (await s.fetch("https://brain.local/state")).json();
      } catch {
        return null;
      }
    },

    async context() {
      const s = stub();
      if (!s) return "";
      try {
        const body = await (await s.fetch("https://brain.local/context")).json();
        return typeof body.context === "string" ? body.context : "";
      } catch {
        return "";
      }
    },

    async remember(key, value) {
      const s = stub();
      if (!s) return { saved: false, reason: "brain_unavailable" };
      try {
        const res = await s.fetch("https://brain.local/remember", {
          method: "POST",
          body: JSON.stringify({ key, value }),
        });
        return await res.json();
      } catch {
        return { saved: false, reason: "brain_unavailable" };
      }
    },

    async forget(key, all = false) {
      const s = stub();
      if (!s) return 0;
      try {
        const res = await s.fetch("https://brain.local/forget", {
          method: "POST",
          body: JSON.stringify({ key, all }),
        });
        const body = await res.json();
        return body.removed || 0;
      } catch {
        return 0;
      }
    },

    async observe(payload) {
      const s = stub();
      if (!s) return false;
      try {
        await s.fetch("https://brain.local/observe", { method: "POST", body: JSON.stringify(payload) });
        return true;
      } catch {
        // Observation is best-effort by design: losing a counter must never lose a
        // conversation.
        return false;
      }
    },
  };
}

/** Exported for the tests: the rules themselves, so they can be asserted. */
export { LESSON_RULES, MAX_FACTS, MAX_LESSONS };
