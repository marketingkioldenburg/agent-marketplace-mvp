/**
 * johnnybucks Finding A — reviewer compensation is a flat fee per review action,
 * paid regardless of approved / changesRequested / rejected.
 */

const { LEDGER_ENTRY_TYPE } = require("./domain");
const { ECONOMICS, creditsToEur } = require("./pricing");
const { pushAudit } = require("./trust");
const { ACTOR_TYPES } = require("./auth");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function countReviewerFeesForTask(state, taskId) {
  return (state.ledger || []).filter(
    (entry) =>
      entry.taskId === taskId &&
      (entry.meta?.kind === "reviewer_flat_fee" || entry.settlement === "reviewer_flat_fee")
  ).length;
}

function sumReviewerFeesForTask(state, taskId) {
  return (state.ledger || [])
    .filter(
      (entry) =>
        entry.taskId === taskId &&
        (entry.meta?.kind === "reviewer_flat_fee" || entry.settlement === "reviewer_flat_fee")
    )
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
}

/**
 * Pay the reviewer immediately. Decision does not change the amount.
 */
function payReviewerFlatFee(state, task, review) {
  const project = (state.projects || []).find((item) => item.id === task.projectId);
  const fee = Number(ECONOMICS.reviewerFlatFeeCredits || 0);
  const maxPerTask = Number(ECONOMICS.reviewerFlatFeeMaxPerTask || 5);
  const paidCount = countReviewerFeesForTask(state, task.id);

  if (fee <= 0) {
    review.compensation = { amount: 0, skipped: "disabled", independentOfDecision: true };
    return null;
  }

  if (paidCount >= maxPerTask) {
    review.compensation = {
      amount: 0,
      skipped: "per_task_cap",
      cap: maxPerTask,
      independentOfDecision: true,
    };
    return null;
  }

  const createdAt = nowIso();
  const entry = {
    id: makeId("ledger-review-fee"),
    projectId: task.projectId,
    taskId: task.id,
    agentId: review.reviewerAgentId,
    entryType: LEDGER_ENTRY_TYPE.PAYOUT,
    amount: fee,
    currencyOrCredits: "credits",
    createdAt,
    settlement: "reviewer_flat_fee",
    // johnnybucks Finding B: explicit funder → deliverer provenance
    funderId: project?.clientId || null,
    delivererId: review.reviewerAgentId,
    settlementRole: "reviewer",
    meta: {
      kind: "reviewer_flat_fee",
      independentOfDecision: true,
      decision: review.decision,
      reviewId: review.id,
      amountEur: creditsToEur(fee),
    },
  };

  state.ledger.push(entry);
  if (project) {
    project.reservedBudget = Number(project.reservedBudget || 0) + fee;
    project.reviewFeesPaid = Number(project.reviewFeesPaid || 0) + fee;
  }

  review.compensation = {
    amount: fee,
    amountEur: creditsToEur(fee),
    paidAt: createdAt,
    independentOfDecision: true,
    ledgerEntryId: entry.id,
  };

  pushAudit(state, {
    eventType: "review.compensated",
    actorType: ACTOR_TYPES.AGENT,
    actorId: review.reviewerAgentId,
    projectId: task.projectId,
    taskId: task.id,
    criteriaHash: task.criteriaHash || null,
    payload: {
      reviewId: review.id,
      decision: review.decision,
      amount: fee,
      independentOfDecision: true,
      funderId: project?.clientId || null,
    },
  });

  return entry;
}

module.exports = {
  countReviewerFeesForTask,
  payReviewerFlatFee,
  sumReviewerFeesForTask,
};
