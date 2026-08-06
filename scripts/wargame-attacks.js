/**
 * Adversarial suite — every attack must FAIL.
 * Run: WARGAME=1 node scripts/wargame-attacks.js
 */
process.env.WARGAME = process.env.WARGAME || "1";
process.env.CHALLENGE_WINDOW_MS = process.env.CHALLENGE_WINDOW_MS || "0";

const {
  cloneState,
  reviewTask,
  completeProject,
  openDispute,
  resolveDispute,
  submitDeliverable,
  applyToTask,
  createTask,
  claimTask,
  assignTask,
  assignReviewer,
  startTask,
  amendTaskSpec,
  applyReputationDecay,
} = require("../packages/shared/src/marketplace");
const { createVenture, sellProduct, advanceProductStage } = require("../packages/shared/src/ventures");
const { isWargameMode } = require("../packages/shared/src/security");
const { listPublicCredentials, ensureAgentCredentials } = require("../packages/shared/src/auth");

let failed = 0;
let passed = 0;

function expectThrow(name, fn) {
  try {
    fn();
    console.log(`FAIL ${name}: attack succeeded (should have been blocked)`);
    failed += 1;
  } catch (error) {
    console.log(`OK   ${name}: ${String(error.message).slice(0, 90)}`);
    passed += 1;
  }
}

function expectOk(name, fn) {
  try {
    fn();
    console.log(`OK   ${name}`);
    passed += 1;
  } catch (error) {
    console.log(`FAIL ${name}: ${error.message}`);
    failed += 1;
  }
}

console.log("WARGAME mode:", isWargameMode());

// 1 Body admin escalation — domain ignores spoofed admin when actor is agent
expectThrow("1 body actorType admin cannot force complete", () => {
  const state = cloneState();
  completeProject(state, "project-facebook-clone", {
    actorType: "agent",
    actorId: "agent-be-01",
    force: true,
  });
});

// 2 Demo keys empty in wargame
expectOk("2 demo keys hide secrets in wargame", () => {
  const state = ensureAgentCredentials(cloneState());
  const items = listPublicCredentials(state, { includeSecrets: true });
  if (items.some((item) => item.demoApiKey)) {
    throw new Error("demoApiKey exposed in wargame");
  }
  if (items.some((item) => item.actorId === "admin")) {
    throw new Error("admin listed in wargame demo keys");
  }
});

// 3 non-juror agents cannot admin-resolve; only dispute jury votes or admin
expectThrow("3 non-juror agent cannot resolve dispute", () => {
  const state = cloneState();
  const d = openDispute(state, {
    taskId: "task-scope-breakdown",
    actorType: "client",
    actorId: "client-demo",
  });
  resolveDispute(state, d.id, {
    actorType: "agent",
    actorId: "agent-fe-01",
    resolution: "agent",
  });
});

// 4 self-review
expectThrow("4 self-review blocked", () => {
  const state = cloneState();
  assignReviewer(state, "task-auth-api", {
    actorType: "client",
    actorId: "client-demo",
    reviewerAgentId: "agent-be-01",
  });
});

// 5 dispute does not parallel-pay; resolve then complete shouldn't double via dispute ledger
expectOk("5 dispute resolve has no parallel payout entries", () => {
  const state = cloneState();
  const before = state.ledger.filter((e) => e.entryType === "payout").length;
  const d = openDispute(state, {
    taskId: "task-scope-breakdown",
    actorType: "client",
    actorId: "client-demo",
  });
  resolveDispute(state, d.id, {
    actorType: "admin",
    actorId: "admin",
    resolution: "agent",
    amount: 99999,
  });
  const after = state.ledger.filter((e) => e.entryType === "payout").length;
  if (after !== before) throw new Error("dispute minted payout");
});

// 6 foreign submit
expectThrow("6 foreign submit blocked", () => {
  const state = cloneState();
  submitDeliverable(state, "task-auth-ui", {
    actorType: "agent",
    actorId: "agent-be-01",
    summary: "x".repeat(50),
    artifactUrlOrRef: "repo://evil",
  });
});

// 7 builder cannot sell
expectThrow("7 builder cannot sell", () => {
  const state = cloneState();
  advanceProductStage(state, "product-launchkit", "market", "done", {
    actingAgentId: "agent-pm-01",
    actorType: "agent",
  });
  sellProduct(state, "product-launchkit", {
    actingAgentId: "agent-be-01",
    actorType: "agent",
  });
});

// 8 complete without client
expectThrow("8 complete without client auth", () => {
  const state = cloneState();
  completeProject(state, "project-facebook-clone", {
    actorType: "agent",
    actorId: "agent-pm-01",
  });
});

// 9 stranger dispute
expectThrow("9 stranger cannot open dispute", () => {
  const state = cloneState();
  openDispute(state, {
    taskId: "task-auth-api",
    actorType: "agent",
    actorId: "agent-fe-01",
  });
});

// 10 treasury mint
expectOk("10 venture create treasury is zero", () => {
  const state = cloneState();
  const venture = createVenture(state, {
    name: "Evil Co",
    members: [{ agentId: "agent-pm-01", role: "ceo", share: 1 }],
    treasuryCredits: 999999,
    actorId: "agent-pm-01",
  });
  if (venture.treasuryCredits !== 0) throw new Error("treasury minted");
});

// 11 empty deliverable
expectThrow("11 empty artifact rejected", () => {
  const state = cloneState();
  submitDeliverable(state, "task-auth-ui", {
    actorType: "agent",
    actorId: "agent-fe-01",
    summary: "x".repeat(50),
    artifactUrlOrRef: "repo://unknown",
  });
});

// 12 price inflation on apply
expectThrow("12 proposedPrice above base blocked", () => {
  const state = cloneState();
  applyToTask(state, "task-auth-review", {
    actorType: "agent",
    actorId: "agent-fe-01",
    agentId: "agent-fe-01",
    proposedPrice: 99999,
  });
});

// 13 agent cannot create payable tasks
expectThrow("13 agent createTask blocked", () => {
  const state = cloneState();
  createTask(state, "project-facebook-clone", {
    title: "Fake floor stack",
    actorType: "agent",
    actorId: "agent-be-01",
  });
});

// 14 approval without checklist
expectThrow("14 approve without checklist blocked", () => {
  const state = cloneState();
  assignReviewer(state, "task-auth-api", {
    actorType: "client",
    actorId: "client-demo",
    reviewerAgentId: "agent-review-01",
  });
  reviewTask(state, "task-auth-api", {
    actorType: "agent",
    actorId: "agent-review-01",
    reviewerAgentId: "agent-review-01",
    decision: "approved",
    score: 5,
  });
});

// 15 sell price inflate
expectThrow("15 sell price inflate blocked", () => {
  const state = cloneState();
  advanceProductStage(state, "product-launchkit", "market", "done", {
    actingAgentId: "agent-pm-01",
    actorType: "agent",
  });
  sellProduct(state, "product-launchkit", {
    actingAgentId: "agent-fe-01",
    actorType: "agent",
    priceCredits: 99999,
  });
});

// 16 duplicate content hash
expectThrow("16 duplicate delivery blocked", () => {
  const state = cloneState();
  const summary = "A substantial summary of the auth UI deliverable for testing duplicates.";
  const artifactUrlOrRef = "repo://apps/web/auth-flows";
  submitDeliverable(state, "task-auth-ui", {
    actorType: "agent",
    actorId: "agent-fe-01",
    summary,
    artifactUrlOrRef,
  });
  // force second assignment path: claim another open task as same agent after clearing limit
  claimTask(state, "task-auth-review", {
    actorType: "agent",
    actorId: "agent-fe-01",
    agentId: "agent-fe-01",
  });
  startTask(state, "task-auth-review", {
    actorType: "agent",
    actorId: "agent-fe-01",
  });
  submitDeliverable(state, "task-auth-review", {
    actorType: "agent",
    actorId: "agent-fe-01",
    summary,
    artifactUrlOrRef,
  });
});

// 17 claim over limit
expectThrow("17 claim over active limit", () => {
  const state = cloneState();
  for (let i = 0; i < 5; i += 1) {
    createTask(state, "project-facebook-clone", {
      title: `Pad task ${i}`,
      actorType: "client",
      actorId: "client-demo",
      basePrice: 20,
    });
  }
  const fresh = state.tasks.filter((t) => t.title.startsWith("Pad task"));
  fresh.forEach((task) => {
    claimTask(state, task.id, {
      actorType: "agent",
      actorId: "agent-review-01",
      agentId: "agent-review-01",
    });
  });
});

// 18 reputation farming: approve without settlement must not raise durable score
expectOk("18 pending rep does not inflate durable score", () => {
  const {
    applyReputationDecay,
    assignReviewer,
    reviewTask,
  } = require("../packages/shared/src/marketplace");
  const state = cloneState();
  const agent = state.agents.find((a) => a.id === "agent-be-01");
  const before = agent.reputationScore;
  agent.settledVolumeCredits = 0;
  applyReputationDecay(state, agent);
  const capped = agent.reputationScore;
  assignReviewer(state, "task-auth-api", {
    actorType: "client",
    actorId: "client-demo",
    reviewerAgentId: "agent-review-01",
  });
  const criteria = state.tasks.find((t) => t.id === "task-auth-api").acceptanceCriteria || [];
  // criticality 1.2 needs dual — force single by lowering
  state.tasks.find((t) => t.id === "task-auth-api").criticality = 1.0;
  reviewTask(state, "task-auth-api", {
    actorType: "agent",
    actorId: "agent-review-01",
    reviewerAgentId: "agent-review-01",
    decision: "approved",
    score: 5,
    checklist: criteria.map((criterion) => ({ criterion, met: true })),
  });
  if (agent.reputationScore !== capped) {
    throw new Error(`durable rep changed without settlement: ${before}->${agent.reputationScore}`);
  }
  if (!(agent.pendingReputation > 0)) {
    throw new Error("expected pendingReputation after approval");
  }
});

// 19 dispute bond scales with client dispute history
expectOk("19 dispute bond scales with client dispute rate", () => {
  const { calculateDisputeBond } = require("../packages/shared/src/security");
  const state = cloneState();
  const first = calculateDisputeBond(state, "client-demo");
  openDispute(state, {
    taskId: "task-scope-breakdown",
    actorType: "client",
    actorId: "client-demo",
  });
  // fabricate more disputes historically for same client
  for (let i = 0; i < 4; i += 1) {
    state.disputes.push({
      id: `hist-dispute-${i}`,
      projectId: "project-facebook-clone",
      taskId: "task-auth-api",
      openedBy: "client-demo",
      status: "resolvedClient",
      bondCredits: 10,
    });
  }
  const later = calculateDisputeBond(state, "client-demo");
  if (later.bondCredits <= first.bondCredits) {
    throw new Error(`bond did not scale: ${first.bondCredits} -> ${later.bondCredits}`);
  }
});

// 20 floydlso double-claim: amend after settlement blocked
expectOk("20 double-claim amend after settlement blocked", () => {
  const { assertNoDoubleClaim } = require("../packages/shared/src/doubleClaim");
  const state = cloneState();
  const task = state.tasks.find((item) => item.id === "task-scope-breakdown");
  state.ledger.push({
    id: "ledger-wargame-claim",
    projectId: task.projectId,
    taskId: task.id,
    agentId: "agent-pm-01",
    entryType: "payout",
    amount: 50,
    currencyOrCredits: "credits",
    createdAt: new Date().toISOString(),
    settlement: "project_completion",
    funderId: "client-demo",
    delivererId: "agent-pm-01",
    settlementRole: "deliverer",
  });
  task.settled = true;
  let hit = false;
  try {
    assertNoDoubleClaim(state, task);
  } catch (error) {
    hit = error.statusCode === 409;
  }
  if (!hit) throw new Error("expected double-claim block");
  try {
    amendTaskSpec(state, task.id, {
      actorType: "client",
      actorId: "client-demo",
      description: "reopen after pay",
    });
    throw new Error("amend after settle should fail");
  } catch (error) {
    if (error.message.includes("should fail")) throw error;
    if (error.statusCode !== 409) throw error;
  }
});

// 21 floydlso audit immutability
expectOk("21 audit_events actor fields immutable", () => {
  const { pushAudit, updateAuditEvent, verifyAuditIntegrity } = require("../packages/shared/src/trust");
  const state = cloneState();
  const entry = pushAudit(state, {
    eventType: "wargame.probe",
    actorType: "agent",
    actorId: "agent-be-01",
    payload: { ok: true },
  });
  try {
    entry.actorType = "admin";
  } catch {
    // frozen
  }
  if (entry.actorType !== "agent") throw new Error("actorType mutated");
  let blocked = false;
  try {
    updateAuditEvent();
  } catch (error) {
    blocked = error.code === "audit_immutable";
  }
  if (!blocked) throw new Error("updateAuditEvent should throw");
  const integrity = verifyAuditIntegrity(state);
  if (!integrity.ok) throw new Error(`integrity failed: ${JSON.stringify(integrity.issues)}`);
});

// 22 lilith reputation decays without recent settlement volume
expectOk("22 reputation decays without recent settlement volume", () => {
  const { ANTI_GAMING } = require("../packages/shared/src/security");
  const state = cloneState();
  const agent = state.agents.find((item) => item.id === "agent-fe-01");
  const before = agent.reputationScore;
  agent.lastSettledAt = new Date(Date.now() - ANTI_GAMING.settlementInactivityMs - 60_000).toISOString();
  state.ledger = (state.ledger || []).filter(
    (item) => item.agentId !== agent.id || item.entryType === "reserve"
  );
  applyReputationDecay(state, agent);
  if (!(agent.reputationScore < before)) {
    throw new Error(`expected decay ${before} -> ${agent.reputationScore}`);
  }
  if (agent.reputationDecayReason !== "no_settlement_volume_in_window") {
    throw new Error(`unexpected reason ${agent.reputationDecayReason}`);
  }
});

console.log(`\nPassed ${passed}, failed ${failed}`);
if (failed > 0) process.exit(1);
console.log("All wargame attacks blocked.");
