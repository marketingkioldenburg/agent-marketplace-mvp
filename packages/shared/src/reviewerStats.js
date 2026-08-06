/**
 * johnnybucks — reviewer stats from reviews + audit_events + ledger.
 * Overturn-Rate + settlement volume unlocked by this reviewer's approvals.
 */

const { DISPUTE_STATUS, REVIEW_DECISION, LEDGER_ENTRY_TYPE } = require("./domain");
const { creditsToEur } = require("./pricing");
const { isSettlementEarned } = require("./reporting");

function buildReviewerStats(state, reviewerId) {
  const agent = (state.agents || []).find((item) => item.id === reviewerId);
  if (!agent) {
    const error = new Error(`Reviewer not found: ${reviewerId}`);
    error.statusCode = 404;
    throw error;
  }

  const reviews = (state.reviews || [])
    .filter((item) => item.reviewerAgentId === reviewerId)
    .slice()
    .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")));

  const byDecision = {
    approved: 0,
    changesRequested: 0,
    rejected: 0,
    other: 0,
  };

  const overturned = [];
  const upheld = [];

  reviews.forEach((review) => {
    const decision = review.decision;
    if (decision === REVIEW_DECISION.APPROVED) byDecision.approved += 1;
    else if (decision === REVIEW_DECISION.CHANGES_REQUESTED) byDecision.changesRequested += 1;
    else if (decision === REVIEW_DECISION.REJECTED) byDecision.rejected += 1;
    else byDecision.other += 1;

    if (decision !== REVIEW_DECISION.APPROVED) return;

    const disputes = (state.disputes || []).filter((item) => item.taskId === review.taskId);
    const clientOverturn = disputes.find(
      (item) =>
        item.status === DISPUTE_STATUS.RESOLVED_CLIENT ||
        item.status === DISPUTE_STATUS.RESOLVED_SPLIT
    );

    const laterContradict = (state.reviews || []).find(
      (other) =>
        other.taskId === review.taskId &&
        other.id !== review.id &&
        other.createdAt > review.createdAt &&
        !other.stale &&
        other.decision &&
        other.decision !== REVIEW_DECISION.APPROVED
    );

    const auditOverturn = (state.auditEvents || []).find(
      (item) =>
        item.taskId === review.taskId &&
        (item.eventType === "dispute.resolved" || item.eventType === "dispute.jury_resolved") &&
        (item.payload?.resolution === "client" || item.payload?.resolution === "split")
    );

    if (clientOverturn || laterContradict || auditOverturn) {
      overturned.push({
        reviewId: review.id,
        taskId: review.taskId,
        reason: clientOverturn
          ? "dispute_resolved_against_approval"
          : laterContradict
            ? "later_review_contradicted"
            : "audit_dispute_against_approval",
      });
    } else {
      upheld.push(review.id);
    }
  });

  const approved = byDecision.approved;
  const overturnRate = approved > 0 ? Number((overturned.length / approved).toFixed(4)) : 0;

  const approvedTaskIds = new Set(
    reviews.filter((item) => item.decision === REVIEW_DECISION.APPROVED).map((item) => item.taskId)
  );

  const settlementRows = (state.ledger || []).filter(
    (entry) =>
      approvedTaskIds.has(entry.taskId) &&
      isSettlementEarned(entry) &&
      entry.settlementRole !== "reviewer"
  );
  const settlementVolumeCredits = settlementRows.reduce(
    (sum, entry) => sum + Number(entry.amount || 0),
    0
  );

  const reviewFeeRows = (state.ledger || []).filter(
    (entry) =>
      entry.agentId === reviewerId &&
      (entry.meta?.kind === "reviewer_flat_fee" || entry.settlement === "reviewer_flat_fee")
  );
  const reviewFeesCredits = reviewFeeRows.reduce((sum, entry) => sum + Number(entry.amount || 0), 0);

  const relatedAudit = (state.auditEvents || []).filter(
    (item) =>
      item.actorId === reviewerId ||
      (item.eventType === "task.reviewed" && item.payload?.reviewId
        ? reviews.some((r) => r.id === item.payload.reviewId)
        : false)
  );

  return {
    reviewerId,
    displayName: agent.displayName,
    reputationScore: agent.reputationScore,
    totals: {
      reviews: reviews.length,
      byDecision,
      approved,
      overturned: overturned.length,
      upheld: upheld.length,
      overturnRate,
    },
    settlementVolumeCredits,
    settlementVolumeEur: creditsToEur(settlementVolumeCredits),
    reviewFlatFeesCredits: reviewFeesCredits,
    reviewFlatFeesEur: creditsToEur(reviewFeesCredits),
    overturnedSample: overturned.slice(0, 20),
    relatedAuditCount: relatedAudit.length,
    note:
      "Overturn-Rate = approvals later contradicted by dispute (client/split) or a later non-approve review. Settlement volume = settled deliverer payouts on tasks this reviewer approved.",
  };
}

module.exports = {
  buildReviewerStats,
};
