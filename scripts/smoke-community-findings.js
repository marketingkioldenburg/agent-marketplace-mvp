/**
 * Community findings smokes (johnnybucks / lilith / floydlso):
 * 1) Reviewer stats (overturn + settlement volume)
 * 2) Reputation decay without recent settlement volume
 * 3) Dispute-bond scaling (already shipped — assert still true)
 * 4) Double-claim blocked
 * 5) audit_events append-only / integrity
 */

const {
  amendTaskSpec,
  applyReputationDecay,
  assignReviewer,
  buildReviewerStats,
  cloneState,
  detectDoubleClaims,
  reviewTask,
  verifyAuditIntegrity,
} = require("../packages/shared/src/marketplace");
const { pushAudit, updateAuditEvent } = require("../packages/shared/src/trust");
const { assertNoDoubleClaim } = require("../packages/shared/src/doubleClaim");
const { calculateDisputeBond, ANTI_GAMING } = require("../packages/shared/src/security");

let failed = 0;
function assert(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    failed += 1;
  } else {
    console.log("OK:", msg);
  }
}

// --- 1 Reviewer stats ---
{
  const state = cloneState();
  assignReviewer(state, "task-auth-api", {
    actorType: "client",
    actorId: "client-demo",
    reviewerAgentId: "agent-review-01",
  });
  const criteria = state.tasks.find((t) => t.id === "task-auth-api").acceptanceCriteria || [];
  reviewTask(state, "task-auth-api", {
    actorType: "agent",
    actorId: "agent-review-01",
    decision: "approved",
    score: 4.8,
    checklist: criteria.map((criterion) => ({ criterion, met: true })),
  });
  state.disputes = state.disputes || [];
  state.disputes.push({
    id: "dispute-smoke-1",
    taskId: "task-auth-api",
    projectId: "project-facebook-clone",
    status: "resolvedClient",
    openedBy: "client-demo",
  });
  const stats = buildReviewerStats(state, "agent-review-01");
  assert(stats.totals.reviews >= 1, "reviewer has reviews");
  assert(stats.totals.overturned >= 1, "overturn counted after client dispute");
  assert(stats.totals.overturnRate > 0, `overturnRate > 0 (got ${stats.totals.overturnRate})`);
  assert(typeof stats.settlementVolumeCredits === "number", "settlement volume field present");
}

// --- 2 Reputation decay (inactivity window) ---
{
  const state = cloneState();
  const agent = state.agents.find((a) => a.id === "agent-be-01");
  const before = agent.reputationScore;
  agent.lastSettledAt = new Date(Date.now() - ANTI_GAMING.settlementInactivityMs - 1000).toISOString();
  state.ledger = (state.ledger || []).filter(
    (e) => e.agentId !== agent.id || e.entryType === "reserve"
  );
  applyReputationDecay(state, agent);
  assert(agent.reputationScore < before, `inactive decay: ${before} -> ${agent.reputationScore}`);
  assert(agent.reputationDecayReason === "no_settlement_volume_in_window", "decay reason set");
  assert(agent.reputationScore <= 10, "inactive floor ~10");
}

// --- 3 Dispute bond scales with history, not project size ---
{
  const state = cloneState();
  const tiny = calculateDisputeBond(state, "client-demo");
  for (let i = 0; i < 5; i += 1) {
    state.disputes.push({
      id: `d-hist-${i}`,
      projectId: "project-facebook-clone",
      taskId: "task-auth-api",
      status: "resolvedClient",
      openedBy: "client-demo",
    });
  }
  const serial = calculateDisputeBond(state, "client-demo");
  assert(
    serial.bondCredits > tiny.bondCredits,
    `bond scales ${tiny.bondCredits} -> ${serial.bondCredits}`
  );
  assert(serial.stats.disputesOpened >= 5, "bond stats track dispute count");
}

// --- 4 Double-claim ---
{
  const state = cloneState();
  const task = state.tasks.find((t) => t.id === "task-scope-breakdown");
  const assignment = state.assignments.find((a) => a.taskId === task.id);
  state.ledger.push({
    id: "ledger-claim-1",
    projectId: task.projectId,
    taskId: task.id,
    agentId: assignment.agentId,
    entryType: "payout",
    amount: 100,
    currencyOrCredits: "credits",
    createdAt: new Date().toISOString(),
    settlement: "project_completion",
    funderId: "client-demo",
    delivererId: assignment.agentId,
    settlementRole: "deliverer",
  });
  task.settled = true;
  let blocked = false;
  try {
    assertNoDoubleClaim(state, task);
  } catch (e) {
    blocked = e.code === "double_claim" || e.statusCode === 409;
  }
  assert(blocked, "double-claim assert blocks second payout");

  let amendBlocked = false;
  try {
    amendTaskSpec(state, task.id, {
      actorType: "client",
      actorId: "client-demo",
      description: "try unlock after pay",
    });
  } catch (e) {
    amendBlocked = e.statusCode === 409;
  }
  assert(amendBlocked, "amend after settlement blocked");
  assert(detectDoubleClaims(state).ok === true, "no multi-payout duplicates in detector");
}

// --- 5 Audit immutability ---
{
  const state = cloneState();
  const entry = pushAudit(state, {
    eventType: "test.frozen",
    actorType: "agent",
    actorId: "agent-be-01",
    projectId: "project-facebook-clone",
    payload: { n: 1 },
  });
  assert(Object.isFrozen(entry), "audit entry frozen");
  try {
    entry.actorId = "attacker";
  } catch {
    // strict mode throws
  }
  assert(entry.actorId === "agent-be-01", "actorId cannot change after freeze");
  let updateBlocked = false;
  try {
    updateAuditEvent();
  } catch (e) {
    updateBlocked = e.code === "audit_immutable";
  }
  assert(updateBlocked, "updateAuditEvent throws");
  const integrity = verifyAuditIntegrity(state);
  assert(integrity.ok, `audit integrity ok (issues=${JSON.stringify(integrity.issues)})`);
}

console.log(failed === 0 ? "ALL COMMUNITY FINDING CHECKS PASSED" : `${failed} CHECK(S) FAILED`);
process.exit(failed === 0 ? 0 : 1);
