import { createRouter } from "./http/router.js";
import { fail } from "./http/response.js";
import { getConfig, getCapabilities } from "./config/app.js";
import {
  rootHandler,
  healthHandler,
  pageHandler,
  manifestHandler,
  iconHandler,
} from "./routes/system.js";
import { chatHandler } from "./routes/chat.js";
import { unlockHandler } from "./routes/owner.js";
import { listFactsHandler, addFactHandler, forgetFactHandler } from "./routes/facts.js";
import { runStudySession } from "./tools/study.js";
import { runTeachSession } from "./tools/teach.js";
import { runBuilderSession } from "./tools/builder.js";
import {
  getStyleHandler,
  addStyleHandler,
  forgetStyleHandler,
  getStudyHandler,
  forgetStudyHandler,
  getSelfCheckHandler,
  applySelfCheckHandler,
} from "./routes/style.js";
import {
  getBrainHandler,
  rememberBrainHandler,
  forgetBrainHandler,
  resetBrainHandler,
} from "./routes/brain.js";
import {
  getBuilderHandler,
  postBuilderHandler,
  improveBuilderHandler,
  deleteBuilderHandler,
} from "./routes/builder.js";
import { showroomHandler, embedHandler } from "./routes/showroom.js";
import {
  agentHandler,
  agentTaskCreateHandler,
  agentTasksHandler,
  agentTaskEventsHandler,
  agentTaskStartHandler,
  agentTaskApproveHandler,
  agentTaskRejectHandler,
  agentTaskCancelHandler,
} from "./routes/agent.js";
import {
  getRemindersHandler,
  postRemindersHandler,
  deleteRemindersHandler,
} from "./routes/reminders.js";
import {
  companionHandler,
  listenHandler,
  voiceModelHandler,
  companionSelftestHandler,
  appHandler,
  dataHandler,
  drawHandler,
  libHandler,
  learnedHandler,
  reminderSeenHandler,
} from "./routes/companion.js";
import * as lab from "./routes/lab.js";
import { runLearnShift } from "./lab/learn.js";
import { handlePreflight, withCors } from "./http/cors.js";
import {
  generateHandler,
  streamHandler,
  visionHandler,
  classifyHandler,
  summarizeHandler,
  providersHandler,
  usageHandler,
  selftestHandler,
} from "./routes/ai.js";

/**
 * JERVIS V5 — Worker entry point.
 *
 * Architecture note: this file only wires things together.
 * Logic lives in src/routes/* and shared concerns in src/http/*, src/config/*.
 */

/**
 * NOTE: Cloudflare Workers freeze `Date.now()` during module evaluation, so the
 * timer must be started lazily inside the first request, not at module scope.
 */
let startedAt = null;

/** UTC. The hours themselves are in wrangler.jsonc: `triggers.crons`. */
const DAILY_HOUR = 2;
const BUILD_HOUR = 17;

function buildRouter() {
  const router = createRouter();

  // The page is the primary surface for the owner's phone. The JSON landing
  // payload moved to /api (same shape as before, so nothing is lost).
  router.get("/", pageHandler);
  // A shared link ending in /index.html is a normal thing for a person to type
  // or for an old bookmark to contain; serving the page is friendlier than JSON.
  router.get("/index.html", pageHandler);
  router.get("/manifest.webmanifest", manifestHandler);
  router.get("/icon.svg", iconHandler);
  // Browsers ask for these unprompted. Answering with a redirect to the SVG
  // keeps the console quiet without inventing a binary.
  router.get("/favicon.ico", iconHandler);
  router.get("/apple-touch-icon.png", iconHandler);
  router.get("/api", rootHandler);
  router.get("/api/health", healthHandler);

  // Display surfaces. /showroom is the read-only Brain inventory ("ဦးနှောက်
  // ပြခန်း"); /embed is the frameable chat window for other pages the owner
  // controls — the "chat anywhere" surface. See src/routes/showroom.js for why
  // one is frameable and the other is not.
  router.get("/showroom", showroomHandler);
  router.get("/embed", embedHandler);

  // Stage 6 — AI provider integration layer
  router.post("/api/ai/generate", generateHandler);
  router.post("/api/ai/stream", streamHandler);
  router.post("/api/ai/vision", visionHandler);
  router.post("/api/ai/classify", classifyHandler);
  router.post("/api/ai/summarize", summarizeHandler);
  router.get("/api/ai/providers", providersHandler);
  router.get("/api/ai/usage", usageHandler);
  router.get("/api/ai/selftest", selftestHandler);

  // Stage 6.5 — the streaming endpoint the phone UI calls.
  router.post("/api/chat", chatHandler);

  // AGENT MODE — the bounded tool loop (search/knowledge/remember/note, max 3
  // steps). Non-streaming on purpose: an agent turn is a sequence the owner
  // should read as a record, not watch as tokens. See src/tools/agent.js.
  router.post("/api/agent", agentHandler);
  // The persistent execution layer (D1-backed tasks + append-only event log,
  // approval pause/resume, stored cancellation). See src/storage/agent-tasks.js.
  router.post("/api/agent/tasks", agentTaskCreateHandler);
  router.get("/api/agent/tasks", agentTasksHandler);
  router.get("/api/agent/task-events", agentTaskEventsHandler);
  router.post("/api/agent/tasks/start", agentTaskStartHandler);
  router.post("/api/agent/tasks/approve", agentTaskApproveHandler);
  router.post("/api/agent/tasks/reject", agentTaskRejectHandler);
  router.post("/api/agent/tasks/cancel", agentTaskCancelHandler);

  // Stage 6.6 — the owner passphrase. Verified in the Worker, never by the
  // model; see src/config/owner.js for why that distinction is load-bearing.
  router.post("/api/owner/unlock", unlockHandler);

  // Stage 6.8 — LIFELONG MEMORY. What JERVIS knows about the owner, readable,
  // correctable and deletable by the owner and nobody else.
  router.get("/api/facts", listFactsHandler);
  router.post("/api/facts", addFactHandler);
  router.delete("/api/facts", forgetFactHandler);

  // Stage 7.2 — the improvement loop. How JERVIS writes, and what it studied.
  router.get("/api/style", getStyleHandler);
  router.post("/api/style", addStyleHandler);
  router.delete("/api/style", forgetStyleHandler);
  router.get("/api/study", getStudyHandler);
  router.delete("/api/study", forgetStudyHandler);

  // Stage 8.3 — the honesty loop: look at itself, and repair only what is
  // provably safe. See src/self-check.js for why this is mechanical rather than
  // a model judging itself.
  router.get("/api/selfcheck", getSelfCheckHandler);
  router.post("/api/selfcheck", applySelfCheckHandler);

  // THE BRAIN — memory that needs no database and therefore works on a fresh
  // deployment. See src/brain/brain.js for what it may and may not learn.
  router.get("/api/brain", getBrainHandler);
  router.post("/api/brain", rememberBrainHandler);
  router.delete("/api/brain", forgetBrainHandler);
  router.post("/api/brain/reset", resetBrainHandler);

  // Stage 9 — THE BUILDER. JERVIS writes code, checks it mechanically, stores it
  // as versions, and improves its own work nightly. See src/tools/builder.js for
  // what it deliberately does NOT do (run code, deploy, change its own source).
  router.get("/api/builder", getBuilderHandler);
  router.post("/api/builder", postBuilderHandler);
  router.post("/api/builder/improve", improveBuilderHandler);
  router.delete("/api/builder", deleteBuilderHandler);

  // REMINDERS — deadlines the owner sets through the agent's `remind` tool or
  // here directly; surfaced once when due, on the next unlocked chat turn.
  router.get("/api/reminders", getRemindersHandler);
  router.post("/api/reminders", postRemindersHandler);
  router.delete("/api/reminders", deleteRemindersHandler);

  // THE COMPANION — the talking friend at /companion. The page is a static asset
  // (public/companion.html); only its brain, ears and voice download live here.
  router.post("/api/companion", companionHandler);
  router.post("/api/companion/listen", listenHandler);
  router.get("/api/companion/voice-model", voiceModelHandler);
  router.get("/api/companion/selftest", companionSelftestHandler);
  router.get("/api/companion/learned", learnedHandler);
  router.post("/api/companion/reminder-seen", reminderSeenHandler);
  router.post("/api/companion/draw", drawHandler);
  router.post("/api/companion/data", dataHandler);
  router.get("/api/companion/lib", libHandler);
  router.get("/app", appHandler);

  // THE LAB — JERVIS builds, tests and repairs its own skills, and researches
  // questions, behind the owner's Main password. See docs/LAB.md.
  router.get("/api/lab", lab.labStatusHandler);
  router.post("/api/lab/main", lab.labSetMainHandler);
  router.post("/api/lab/main/change", lab.labChangeMainHandler);
  router.post("/api/lab/enter", lab.labEnterHandler);
  router.post("/api/lab/leave", lab.labLeaveHandler);
  router.get("/api/lab/skills", lab.labSkillsHandler);
  router.post("/api/lab/skills", lab.labSkillStateHandler);
  router.delete("/api/lab/skills", lab.labSkillDeleteHandler);
  router.post("/api/lab/build", lab.labBuildHandler);
  router.post("/api/lab/fix", lab.labFixHandler);
  router.post("/api/lab/idea", lab.labIdeaHandler);
  router.get("/api/lab/goal", lab.labGoalHandler);
  router.post("/api/lab/goal", lab.labGoalSetHandler);
  router.post("/api/lab/want", lab.labWantHandler);
  router.get("/api/lab/projects", lab.labProjectsHandler);
  router.post("/api/lab/project", lab.labProjectHandler);
  router.post("/api/lab/project/approve", lab.labProjectApproveHandler);
  router.post("/api/lab/project/pack", lab.labProjectPackHandler);
  router.post("/api/lab/backup", lab.labBackupHandler);
  router.post("/api/lab/backup/store", lab.labBackupStoreHandler);
  router.post("/api/lab/backup/latest", lab.labBackupLatestHandler);
  router.post("/api/lab/backup/import", lab.labBackupImportHandler);
  router.get("/api/lab/scan", lab.labScanHandler);
  router.post("/api/lab/scan/fix", lab.labScanFixHandler);
  router.delete("/api/lab/want", lab.labWantDeleteHandler);
  router.post("/api/lab/app/fix", lab.labAppFixHandler);
  router.post("/api/lab/app/tried", lab.labAppTriedHandler);
  router.delete("/api/lab/app", lab.labAppDeleteHandler);
  router.get("/api/lab/reports", lab.labReportsHandler);
  router.delete("/api/lab/reports", lab.labReportDeleteHandler);
  router.post("/api/lab/research", lab.labResearchHandler);
  router.get("/api/lab/learn", lab.labLearnListHandler);
  router.post("/api/lab/learn", lab.labLearnHandler);
  router.delete("/api/lab/learn", lab.labLearnDeleteHandler);
  router.post("/api/lab/learn/next", lab.labLearnNextHandler);
  router.post("/api/lab/learn/lesson", lab.labLessonHandler);
  router.post("/api/lab/learn/state", lab.labLearnStateHandler);

  return router;
}

/**
 * The live Worker export.
 *
 * The two Durable Object classes are re-exported above because `wrangler.jsonc`
 * names them as bindings; a class that is not exported from the entry point
 * cannot be bound, and the failure at deploy time is a migration error rather
 * than a useful message.
 *
 * IMPORTANT: the exported `fetch` takes exactly the three arguments Cloudflare
 * passes. Earlier revisions accepted a fourth, test-only "options" argument
 * here; that seam has been moved to `handleRequest` so the production entry
 * point has no parameter that could conceivably be influenced by a caller.
 */
export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx);
  },

  /**
   * Cron Trigger entry point — the scheduled study session.
   *
   * WHY A SEPARATE EXPORT
   * A Cron event is not an HTTP request: it has no method, no URL and no caller.
   * Routing it through fetch would mean inventing a request that anyone could
   * forge if they knew the pattern.
   *
   * WHY IT IS SAFE TO RUN UNATTENDED
   * It reads a FIXED topic list from STUDY_TOPICS and consults a fixed set of API
   * endpoints. It cannot follow a link, cannot expand its own scope, and cannot
   * write anything the owner cannot delete. That is the whole reason it is allowed
   * to run while nobody is watching -- see src/tools/study.js for the reasoning
   * about what was refused and why.
   *
   * THE SECOND PASS TEACHES: after the research notes, the teach loop asks one
   * FIXED template question per topic of the no-signup teacher AIs (Workers AI,
   * optionally LLM7) and stores the answer as another study note -- data, never
   * instructions. Same fence, same topics, same owner deletability. See
   * src/tools/teach.js.
   *
   * THE THIRD PASS BUILDS: the builder writes one small code artifact from a
   * frozen task, runs the mechanical checks, stores it as a version, then tries
   * to improve its newest stored artifact into the next version. Two model calls
   * per night, same no-signup teacher chain, and the code is DATA like the
   * lessons -- never instructions, never executed. See src/tools/builder.js.
   *
   * THE OTHER HOURS LEARN: the owner's own subjects go on by themselves, two small
   * steps at a time (src/lab/learn.js), every hour until the free pools are spent for
   * the day, then resting until the 00:00 UTC reset. They have their own hours because
   * all of it in one run would pass the platform's limit on outgoing requests.
   *
   * FAILURE IS QUIET ON PURPOSE: a cron that throws just retries on the next
   * schedule, and there is nobody to show an error to. Each topic's failure is
   * recorded in the notes metadata instead.
   */
  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    const now = new Date(event.scheduledTime || Date.now());
    if (event.cron && now.getUTCHours() !== DAILY_HOUR) {
      const did = await runLearnShift({ env, now, build: now.getUTCHours() === BUILD_HOUR }).catch((e) => ({ stopped: e?.message }));
      console.log("[learn] shift", JSON.stringify(did));
      return;
    }
    // Study first, then teach, then build, serially: one quiet daily job, not
    // three racing ones, and the teacher calls stay behind the research calls so
    // a slow paper source cannot stack model calls on top of them.
    const run = (async () => {
      await runStudySession({ db: env.DB, env, now });
      await runTeachSession({ db: env.DB, env, now });
      await runBuilderSession({ db: env.DB, env, now });
    })();
    // waitUntil so the platform does not consider the event finished before the
    // writes land, which would let a slow source be silently truncated.
    if (ctx && typeof ctx.waitUntil === "function") ctx.waitUntil(run.catch(() => {}));
    else await run.catch(() => {});
  },
};

/**
 * The Durable Object classes, exported from the entry point because
 * `wrangler.jsonc` names them as bindings. A class that is not exported from the
 * entry point cannot be bound, and the deploy-time failure is a migration error
 * rather than a useful message.
 */
export { RateLimiter, BudgetLedger } from "./security/shield.js";
// A Durable Object class that is not exported from the ENTRY POINT fails deploy
// with a misleading migration error, not a missing-export error.
export { Brain } from "./brain/brain.js";

/**
 * Testable core. Kept as a named export rather than a method on the default
 * export so the deployable surface stays minimal.
 *
 * @param {Request} request
 * @param {object} env
 * @param {object} ctx
 * @param {object} [options] dependency-injection seam (fetch/sleep/now/logger).
 *   Only the test suite passes this; the runtime never does.
 */
export async function handleRequest(request, env, ctx, options = {}) {
  const router = buildRouter();
  const config = getConfig(env);

  if (startedAt === null) startedAt = Date.now();

  try {
    // CORS preflight is answered before auth: the browser sends OPTIONS without
    // the Authorization header, so it can never pass an auth check. No data is
    // returned by a preflight, so this is not a bypass.
    const preflight = handlePreflight(request, env);
    if (preflight) return preflight;

    const response = await router.handle(request, {
      env,
      ctx,
      config,
      capabilities: getCapabilities(env),
      routes: router.list(),
      startedAt,
      options,
    });

    return withCors(response, request, env);
  } catch (error) {
    // Never leak internals (stack traces, env, tokens) to the client.
    console.error("[jervis] unhandled error:", error?.message);
    return withCors(
      fail("Internal server error", { status: 500, code: "internal_error" }),
      request,
      env
    );
  }
}
