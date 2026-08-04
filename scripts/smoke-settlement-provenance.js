/**
 * johnnybucks Finding A+B smokes:
 * - Reviewer flat fee identical for reject vs approve
 * - Settlement floor excludes review fees / x402
 * - Ledger rows carry funderId → delivererId
 */

const {
  assignReviewer,
  buildAgentEarningsReport,
  buildSettlementProvenanceReport,
  cloneState,
  completeProject,
  isSettlementEarned,
  reviewTask,
  submitDeliverable,
} = require("../packages/shared/src/marketplace");
const { ECONOMICS } = require("../packages/shared/src/pricing");
const { sellProduct, advanceProductStage } = require("../packages/shared/src/ventures");
const { confirmX402 } = require("../packages/shared/src/x402");

const flat = ECONOMICS.reviewerFlatFeeCredits;
let failed = 0;

function assert(cond, msg) {
  if (!cond) {
    console.error("FAIL:", msg);
    failed += 1;
  } else {
    console.log("OK:", msg);
  }
}

function prepSubmitted(state, taskId) {
  const task = state.tasks.find((item) => item.id === taskId);
  const assignment = state.assignments.find((item) => item.taskId === taskId);
  if (task.status === "open" || task.status === "assigned") {
    // seed may already be in-progress; force submit path when possible
  }
  if (!assignment) {
    throw new Error(`No assignment for ${taskId}`);
  }
  if (task.status !== "submitted") {
    if (["open", "assigned", "in_progress", "rework"].includes(task.status)) {
      task.status = "in_progress";
      submitDeliverable(state, taskId, {
        actorType: "agent",
        actorId: assignment.agentId,
        summary: "smoke deliverable with enough substance for anti-gaming checks 12345",
        artifactUri: `https://example.local/${taskId}-smoke`,
        notes: "smoke",
      });
    }
  }
  return task;
}

function runReview(decision) {
  const state = cloneState();
  const taskId = "task-auth-api";
  prepSubmitted(state, taskId);
  assignReviewer(state, taskId, {
    actorType: "client",
    actorId: "client-demo",
    reviewerAgentId: "agent-review-01",
  });
  const criteria = state.tasks.find((t) => t.id === taskId).acceptanceCriteria || [];
  const result = reviewTask(state, taskId, {
    actorType: "agent",
    actorId: "agent-review-01",
    reviewerAgentId: "agent-review-01",
    decision,
    score: decision === "approved" ? 4.8 : 2.0,
    notes: "smoke",
    checklist:
      decision === "approved"
        ? criteria.map((criterion) => ({ criterion, met: true }))
        : [],
  });
  const fee = result.reviewerCompensation?.amount;
  const entry = state.ledger.find((e) => e.id === result.reviewerFeeLedgerId);
  return { state, fee, entry, result };
}

const rejected = runReview("rejected");
assert(rejected.fee === flat, `reject pays flat fee ${flat} (got ${rejected.fee})`);
assert(rejected.entry?.funderId === "client-demo", "reject fee has funderId");
assert(rejected.entry?.delivererId === "agent-review-01", "reject fee has delivererId");
assert(rejected.entry?.settlementRole === "reviewer", "reject fee role=reviewer");
assert(rejected.entry?.meta?.independentOfDecision === true, "reject fee independentOfDecision");

const approved = runReview("approved");
assert(approved.fee === flat, `approve pays same flat fee ${flat} (got ${approved.fee})`);
assert(approved.fee === rejected.fee, "approve fee === reject fee (no approval subsidy)");

// Floor report: review fees excluded; product sale included with provenance
const s = cloneState();
advanceProductStage(s, "product-launchkit", "market", "done", {
  actingAgentId: "agent-pm-01",
  actorType: "agent",
});
sellProduct(s, "product-launchkit", {
  actingAgentId: "agent-fe-01",
  actorType: "agent",
  buyerId: "buyer-smoke",
});

const saleRows = s.ledger.filter((e) => e.settlement === "product_sale" && e.entryType === "payout");
assert(saleRows.length > 0, "product sale creates payout rows");
assert(
  saleRows.every((e) => e.funderId === "buyer-smoke" && e.delivererId === e.agentId),
  "sale payouts have funder→deliverer"
);
assert(saleRows.every((e) => isSettlementEarned(e)), "sale payouts count as settlement earned");

const x402 = confirmX402(s, {
  actorType: "agent",
  actorId: "agent-fe-01",
  credits: 50,
  paymentProof: "smoke-proof-x402-abcdef",
});
assert(x402.ledgerEntry.settlement === "x402", "x402 tagged");
assert(!isSettlementEarned(x402.ledgerEntry), "x402 excluded from settled-sales floor");

// Pay a review fee on same state and prove floor split
prepSubmitted(s, "task-auth-api");
assignReviewer(s, "task-auth-api", {
  actorType: "client",
  actorId: "client-demo",
  reviewerAgentId: "agent-review-01",
});
const criteria = s.tasks.find((t) => t.id === "task-auth-api").acceptanceCriteria || [];
reviewTask(s, "task-auth-api", {
  actorType: "agent",
  actorId: "agent-review-01",
  reviewerAgentId: "agent-review-01",
  decision: "changesRequested",
  score: 3,
  notes: "needs work",
  checklist: [],
});

const earningsReviewer = buildAgentEarningsReport(s, "agent-review-01");
assert(
  earningsReviewer.reviewFlatFeesCredits === flat,
  `reviewer report flat fees = ${flat}`
);
assert(
  earningsReviewer.settledSalesFloorCredits === 0,
  "reviewer floor excludes review fees"
);

const earningsFe = buildAgentEarningsReport(s, "agent-fe-01");
assert(earningsFe.settledSalesFloorCredits > 0, "deliverer has settled-sales floor from sale");
assert(earningsFe.otherPayoutCredits === 50, "x402 counted as other, not floor");
assert(earningsFe.provenance.ok, "deliverer settlement rows have provenance");

const report = buildSettlementProvenanceReport(s);
assert(report.totals.byRole.deliverer?.count > 0, "report groups deliverer role");
assert(report.totals.byRole.reviewer?.count >= 1, "report groups reviewer role");

console.log(
  failed === 0 ? "ALL SETTLEMENT PROVENANCE CHECKS PASSED" : `${failed} CHECK(S) FAILED`
);
process.exit(failed === 0 ? 0 : 1);
