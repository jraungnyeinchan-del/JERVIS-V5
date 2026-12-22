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

/** @returns {Promise<Array<{output?: string, error?: string}>>} one per input, never throws */
export async function runSkill(code, inputs) {
  try {
    await open();
  } catch (error) {
    frame?.remove();
    frame = opening = null;
    return inputs.map(() => ({ error: error.message }));
  }
  const id = nextId++;
  const answer = await new Promise((resolve) => {
    waiting.set(id, resolve);
    frame.contentWindow.postMessage({ id, code, inputs }, "*"); // the frame has no origin to name
    setTimeout(() => {
      waiting.delete(id);
      resolve({ problem: "no answer from the sandbox" });
    }, 5_000);
  });
  if (!Array.isArray(answer.results)) return inputs.map(() => ({ error: String(answer.problem) }));
  return inputs.map((_, i) => {
    const r = answer.results[i];
    return typeof r?.output === "string" ? { output: r.output } : { error: String(r?.error || "no result") };
  });
}

const plain = (text) =>
  String(text).normalize("NFC").replace(/[၀-၉]/g, (c) => String(c.charCodeAt(0) - 0x1040)).replace(/(\d),(?=\d{3})/g, "$1").replace(/\s+/g, "").toLowerCase();

/** Runs a skill's own tests. ၅၀ and 50 count as the same answer. */
export async function testSkill({ code, tests }) {
  const results = await runSkill(code, tests.map((t) => t.input));
  return tests.map((t, i) => ({
    ...t,
    ...results[i],
    ok: results[i].output !== undefined && plain(results[i].output).includes(plain(t.expect)),
  }));
}
