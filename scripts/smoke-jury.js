/**
 * Smoke: staked multi-reviewer jury reaches majority and settles stakes.
 */
const {
  cloneState,
  claimTask,
  startTask,
  submitDeliverable,
  assignReviewer,
  reviewTask,
} = require("../packages/shared/src/marketplace");
const { getAgentWallet } = require("../packages/shared/src/wallets");
const { requiredReviewerQuorum } = require("../packages/shared/src/jury");

function checklistFor(task, met = true) {
  return (task.acceptanceCriteria || []).map((criterion) => ({ criterion, met }));
}

const state = cloneState();
const taskId = "task-auth-review";
const task = state.tasks.find((item) => item.id === taskId);
task.criticality = 1.6;
task.juryMode = true;

if (requiredReviewerQuorum(task) < 3) {
  throw new Error("expected jury quorum 3");
}

claimTask(state, taskId, { agentId: "agent-be-01" });
startTask(state, taskId, { actorId: "agent-be-01" });
submitDeliverable(state, taskId, {
  submittedByAgentId: "agent-be-01",
  summary:
    "Auth review pack with acceptance checklist, regression notes, and release-ready validation summary.",
  artifactUrlOrRef: `repo://smoke-jury/${taskId}`,
});

const before = {
  r1: getAgentWallet(state, "agent-review-01")?.balanceCredits || 0,
  r2: getAgentWallet(state, "agent-review-02")?.balanceCredits || 0,
  r3: getAgentWallet(state, "agent-review-03")?.balanceCredits || 0,
};

assignReviewer(state, taskId, {
  actorType: "client",
  actorId: "client-demo",
  juryMode: true,
  reviewerAgentIds: ["agent-review-01", "agent-review-02", "agent-review-03"],
});

const afterLock = {
  r1: getAgentWallet(state, "agent-review-01")?.balanceCredits || 0,
  r2: getAgentWallet(state, "agent-review-02")?.balanceCredits || 0,
  r3: getAgentWallet(state, "agent-review-03")?.balanceCredits || 0,
};

if (!(afterLock.r1 < before.r1 && afterLock.r2 < before.r2 && afterLock.r3 < before.r3)) {
  throw new Error("stakes were not locked");
}

const current = state.tasks.find((item) => item.id === taskId);
if (!current.jury || current.jury.quorum !== 3) {
  throw new Error("jury not formed");
}

const votes = [
  { agentId: "agent-review-01", decision: "approved" },
  { agentId: "agent-review-02", decision: "approved" },
  { agentId: "agent-review-03", decision: "rejected" },
];

let last = null;
for (const vote of votes) {
  last = reviewTask(state, taskId, {
    actorType: "agent",
    actorId: vote.agentId,
    decision: vote.decision,
    score: vote.decision === "approved" ? 4.8 : 2.1,
    notes: "smoke jury vote",
    checklist: checklistFor(current, vote.decision === "approved"),
  });
}

if (last.task.status !== "accepted") {
  throw new Error(`expected accepted, got ${last.task.status}`);
}
if (last.jury?.finalized !== true) {
  throw new Error("jury should be finalized");
}

const minority = current.jury.members.find((item) => item.agentId === "agent-review-03");
if (minority.stakeStatus !== "slashed") {
  throw new Error(`minority should be slashed, got ${minority.stakeStatus}`);
}
const majority = current.jury.members.find((item) => item.agentId === "agent-review-01");
if (majority.stakeStatus !== "released") {
  throw new Error(`majority should be released, got ${majority.stakeStatus}`);
}

console.log("smoke-jury OK", {
  quorum: current.jury.quorum,
  stake: current.jury.stakeCredits,
  outcome: current.jury.outcome,
  status: last.task.status,
});
