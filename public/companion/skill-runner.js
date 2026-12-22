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

/**
 * One answer per input, never throws. `phone: true` marks a failure of the sandbox
 * itself: it says nothing about the code, so it must never start a repair.
 * @returns {Promise<Array<{output?: string, error?: string, phone?: boolean}>>}
 */
export async function runSkill(code, inputs) {
  try {
    await open();
  } catch (error) {
    frame?.remove();
    frame = opening = null;
    return inputs.map(() => ({ error: error.message, phone: true }));
  }
  const id = nextId++;
  const answer = await new Promise((resolve) => {
    waiting.set(id, resolve);
    frame.contentWindow.postMessage({ id, code, inputs }, "*"); // the frame has no origin to name
    setTimeout(() => {
      waiting.delete(id);
      resolve({ problem: "no answer from the sandbox", phone: true });
    }, 5_000);
  });
  if (!Array.isArray(answer.results)) return inputs.map(() => ({ error: String(answer.problem), ...(answer.phone && { phone: true }) }));
  return inputs.map((_, i) => {
    const r = answer.results[i];
    return typeof r?.output === "string" ? { output: r.output } : { error: String(r?.error || "no result") };
  });
}

const plain = (text) =>
  String(text).normalize("NFC").replace(/[၀-၉]/g, (c) => String(c.charCodeAt(0) - 0x1040)).replace(/(\d),(?=\d{3})/g, "$1").replace(/\s+/g, "").toLowerCase();

/**
 * Runs a skill's own tests, plus inputs it got wrong in real use (`probes`): those must
 * no longer crash or repeat the wrong answer. ၅၀ and 50 count as the same answer.
 */
export async function testSkill({ code, tests }, probes = []) {
  const cases = [...tests, ...probes];
  const answers = await runSkill(code, cases.map((c) => c.input));
  if (answers.some((a) => a.phone)) throw Object.assign(new Error("sandbox"), { code: "sandbox" });
  const results = cases.map(({ input, expect, wrong }, i) => {
    const { output } = answers[i];
    const good = expect === undefined ? plain(output ?? "") !== plain(wrong ?? "") : plain(output ?? "").includes(plain(expect));
    return { input, expect, ...answers[i], ok: output !== undefined && good };
  });
  return { results, failures: results.filter((r) => !r.ok) };
}
