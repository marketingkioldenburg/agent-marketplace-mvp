/**
 * Smoke: holdback stays pending until integration checklist passes.
 */
process.env.CHALLENGE_WINDOW_MS = "0";

const {
  cloneState,
  completeProject,
  evaluateHoldbackRelease,
  submitIntegrationChecklist,
  releaseHoldback,
} = require("../packages/shared/src/marketplace");

const state = cloneState();
const taskId = "task-scope-breakdown";
const task = state.tasks.find((item) => item.id === taskId);

// Ensure accepted + pending settlement exists (seed has it)
if (task.status !== "accepted") {
  throw new Error("seed task-scope-breakdown should be accepted");
}

completeProject(state, "project-facebook-clone", {
  actorType: "admin",
  actorId: "admin",
  force: true,
  skipChallengeWindow: true,
});

const settled = state.tasks.find((item) => item.id === taskId);
if (!settled.settled) throw new Error("task should be settled");

const eval1 = evaluateHoldbackRelease(state, taskId);
if (eval1.ok) throw new Error("holdback should not be ready before checklist");
if (eval1.pendingHoldbackCredits <= 0) throw new Error("expected pending holdback");

submitIntegrationChecklist(state, taskId, {
  actorType: "client",
  actorId: "client-demo",
  checklist: (settled.acceptanceCriteria || []).map((criterion) => ({ criterion, met: true })),
});

const released = releaseHoldback(state, taskId, {
  actorType: "client",
  actorId: "client-demo",
});

if (released.amount <= 0) throw new Error("expected release amount");
const eval2 = evaluateHoldbackRelease(state, taskId);
if (eval2.pendingHoldbackCredits !== 0) throw new Error("holdback should be zero after release");

console.log("smoke-holdback OK", { released: released.amount });
