/**
 * Runs lab skills in the sealed frame (public/skill-sandbox.html). Shared by the lab,
 * which tests them, and the companion, which uses them.
 */
let frame = null;
let opening = null;
let nextId = 1;
const waiting = new Map();

addEventListener("message", ({ data, source }) => {
  if (!frame || source !== frame.contentWindow || !data) return;
  if (data.ready) return frame.opened();
  waiting.get(data.id)?.(data);
  waiting.delete(data.id);
});

function open() {
  opening ||= new Promise((resolve, reject) => {
    frame = document.createElement("iframe");
    frame.setAttribute("sandbox", "allow-scripts");
    frame.hidden = true;
    frame.title = "";
    frame.src = "/skill-sandbox";
    frame.opened = resolve;
    document.body.append(frame);
    setTimeout(() => reject(new Error("sandbox did not open")), 8_000);
  });
  return opening;
}

const libraries = new Map();
/** The pinned open-source file a skill was built with. Kept by the browser for good. */
function library(id) {
  if (!libraries.has(id)) {
    const text = fetch(`/api/companion/lib?id=${id}`).then((r) => (r.ok ? r.text() : Promise.reject(new Error("library"))));
    text.catch(() => libraries.delete(id));
    libraries.set(id, text);
  }
  return libraries.get(id);
}

async function readData(urls) {
  if (!urls.length) return new Map();
  const res = await fetch("/api/companion/data", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ urls }) });
  if (!res.ok) throw new Error("data");
  const { answers } = await res.json();
  return new Map(urls.map((url, i) => [url, answers[i]]));
}

async function send(job) {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    frame.contentWindow.postMessage({ id, ...job }, "*"); // the frame has no origin to name
    setTimeout(() => {
      waiting.delete(id);
      resolve({ problem: "no answer from the sandbox", phone: true });
    }, 9_000);
  });
}

/**
 * One answer per input, never throws. `phone: true` marks a failure of the sandbox, the
 * line or a data host: it says nothing about the code, so it must never start a repair.
 * `saw` and `shape` are what the code was really given, for whoever repairs it.
 * @param {{code: string, libs?: Array<{id: number, name: string}>}} skill
 * @returns {Promise<Array<{output?: string, error?: string, phone?: boolean, saw?: string, shape?: string}>>}
 */
export async function runSkill({ code, libs: wanted = [] }, inputs) {
  const all = (result) => inputs.map(() => result);
  try {
    await open();
  } catch (error) {
    frame?.remove();
    frame = opening = null;
    return all({ error: error.message, phone: true });
  }
  let libs;
  let data = new Map();
  let needs = [];
  try {
    libs = await Promise.all(wanted.map(async ({ id, name }) => ({ name, code: await library(id) })));
    if (/\bneed\b/.test(code)) {
      const asked = await send({ code, inputs, libs, asking: true });
      if (!Array.isArray(asked.results)) return all({ error: String(asked.problem), ...(asked.phone && { phone: true }) });
      needs = asked.results;
      data = await readData([...new Set(needs.flatMap((n) => n.urls || []))].slice(0, 18));
    }
  } catch {
    return all({ error: "offline", phone: true });
  }
  const given = inputs.map((_, i) => (needs[i]?.urls || []).map((url) => data.get(url) || { text: "", problem: "too many addresses" }));
  const answer = await send({ code, inputs, libs, answers: given.map((g) => g.map((d) => (d.ok ? d.text : ""))) });
  if (!Array.isArray(answer.results)) return all({ error: String(answer.problem), ...(answer.phone && { phone: true }) });
  return inputs.map((_, i) => {
    if (needs[i]?.error) return { error: `need(): ${needs[i].error}` };
    if (given[i].some((d) => d.down)) return { error: "a data source did not answer", phone: true };
    const r = answer.results[i];
    const saw = given[i].map((d, n) => `${needs[i].urls[n]} -> ${d.ok ? d.text.slice(0, 700) : `NOTHING, ${d.problem}`}`).join("\n").slice(0, 1_500);
    return { ...(typeof r?.output === "string" ? { output: r.output } : { error: String(r?.error || "no result") }), ...(saw && { saw }), ...(answer.shape && { shape: answer.shape }) };
  });
}

const plain = (text) =>
  String(text).normalize("NFC").replace(/[၀-၉]/g, (c) => String(c.charCodeAt(0) - 0x1040)).replace(/(\d),(?=\d{3})/g, "$1").replace(/\s+/g, "").toLowerCase();

/**
 * Runs a skill's own tests, plus inputs it got wrong in real use (`probes`): those must
 * no longer crash or repeat the wrong answer. ၅၀ and 50 count as the same answer.
 */
export async function testSkill({ code, libs, tests }, probes = []) {
  const cases = [...tests, ...probes];
  const answers = await runSkill({ code, libs }, cases.map((c) => c.input));
  if (answers.some((a) => a.phone)) throw Object.assign(new Error("sandbox"), { code: "sandbox" });
  const results = cases.map(({ input, expect, wrong }, i) => {
    const { output } = answers[i];
    const good = expect === undefined ? plain(output ?? "") !== plain(wrong ?? "") : plain(output ?? "").includes(plain(expect));
    return { input, expect, ...answers[i], ok: output !== undefined && good };
  });
  // The first failure tells the repair what was really there; once is enough.
  return { results, failures: results.filter((r) => !r.ok).map(({ saw, shape, ...f }, i) => (i ? f : { ...f, saw, shape })) };
}
