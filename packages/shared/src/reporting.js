/**
 * johnnybucks Finding B — settlement provenance reporting.
 * Distinguishes settlement-earned credits from other credit mints using
 * funderId → delivererId on ledger rows + audit_events.
 */

const { LEDGER_ENTRY_TYPE } = require("./domain");
const { creditsToEur } = require("./pricing");
const { reputationCapFromSettledVolume } = require("./security");

const SETTLEMENT_EARNED = new Set([
  "project_completion",
  "milestone_release",
  "product_sale",
  "holdback_release",
]);

const NON_FLOOR = new Set([
  "reviewer_flat_fee",
  "x402",
  "insurance_demo",
  "venture_treasury",
]);

function isSettlementEarned(entry) {
  if (entry.entryType !== LEDGER_ENTRY_TYPE.PAYOUT && entry.entryType !== LEDGER_ENTRY_TYPE.RELEASE) {
    return false;
  }
  if (entry.settlementRole === "reviewer" || entry.meta?.kind === "reviewer_flat_fee") {
    return false;
  }
  if (NON_FLOOR.has(entry.settlement)) return false;
  if (SETTLEMENT_EARNED.has(entry.settlement)) return true;
  // Provenance-backed payout with funder counts as earned floor even if legacy settlement tag
  return Boolean(entry.funderId && entry.delivererId && entry.settlementRole === "deliverer");
}

function buildAgentEarningsReport(state, agentId) {
  const agent = (state.agents || []).find((item) => item.id === agentId);
  if (!agent) {
    const error = new Error(`Agent not found: ${agentId}`);
    error.statusCode = 404;
    throw error;
  }

  const rows = (state.ledger || []).filter((entry) => entry.agentId === agentId);
  const settlementEarned = rows.filter(isSettlementEarned);
  const reviewFees = rows.filter(
    (entry) => entry.meta?.kind === "reviewer_flat_fee" || entry.settlement === "reviewer_flat_fee"
  );
  const otherPayouts = rows.filter(
    (entry) =>
      (entry.entryType === LEDGER_ENTRY_TYPE.PAYOUT || entry.entryType === LEDGER_ENTRY_TYPE.RELEASE) &&
      !isSettlementEarned(entry) &&
      !(entry.meta?.kind === "reviewer_flat_fee" || entry.settlement === "reviewer_flat_fee")
  );

  const sum = (list) => list.reduce((acc, item) => acc + Number(item.amount || 0), 0);
  const settledSalesFloor = sum(settlementEarned);
  const reviewFeeTotal = sum(reviewFees);
  const otherTotal = sum(otherPayouts);

  const withProvenance = settlementEarned.filter((item) => item.funderId && item.delivererId);
  const missingProvenance = settlementEarned.filter((item) => !item.funderId || !item.delivererId);

  const attestedSettlements = (state.auditEvents || []).filter(
    (item) =>
      (item.eventType === "project.settled" ||
        item.eventType === "project.attested" ||
        item.eventType === "milestone.released" ||
        item.eventType === "product.sold") &&
      (item.payload?.agentId === agentId ||
        !item.payload?.agentId)
  );

  return {
    agentId,
    displayName: agent.displayName,
    reputationScore: agent.reputationScore,
    settledVolumeCredits: Number(agent.settledVolumeCredits || 0),
    reputationCap: reputationCapFromSettledVolume(agent.settledVolumeCredits),
    settledSalesFloorCredits: settledSalesFloor,
    settledSalesFloorEur: creditsToEur(settledSalesFloor),
    reviewFlatFeesCredits: reviewFeeTotal,
    reviewFlatFeesEur: creditsToEur(reviewFeeTotal),
    otherPayoutCredits: otherTotal,
    otherPayoutEur: creditsToEur(otherTotal),
    provenance: {
      settlementRows: settlementEarned.length,
      withFunderDeliverer: withProvenance.length,
      missingFunderDeliverer: missingProvenance.length,
      ok: missingProvenance.length === 0,
    },
    floorNote:
      "Reputation durable score should track settledSalesFloor (funder→deliverer settlement), not review fees or mint paths.",
    lines: {
      settlementEarned: settlementEarned.slice(0, 50),
      reviewFees: reviewFees.slice(0, 50),
      otherPayouts: otherPayouts.slice(0, 50),
    },
    relatedAuditCount: attestedSettlements.length,
  };
}

function buildSettlementProvenanceReport(state, { projectId = null } = {}) {
  const ledger = (state.ledger || []).filter((entry) =>
    projectId ? entry.projectId === projectId : true
  );

  const payouts = ledger.filter(
    (entry) =>
      entry.entryType === LEDGER_ENTRY_TYPE.PAYOUT || entry.entryType === LEDGER_ENTRY_TYPE.RELEASE
  );

  const byRole = {};
  payouts.forEach((entry) => {
    const role = entry.settlementRole || "unspecified";
    byRole[role] = byRole[role] || { count: 0, credits: 0 };
    byRole[role].count += 1;
    byRole[role].credits += Number(entry.amount || 0);
  });

  const missing = payouts.filter((entry) => !entry.funderId || !entry.delivererId);
  const complete = payouts.filter((entry) => entry.funderId && entry.delivererId);

  const agents = (state.agents || []).map((agent) => {
    const report = buildAgentEarningsReport(state, agent.id);
    return {
      agentId: agent.id,
      displayName: agent.displayName,
      settledSalesFloorCredits: report.settledSalesFloorCredits,
      reviewFlatFeesCredits: report.reviewFlatFeesCredits,
      otherPayoutCredits: report.otherPayoutCredits,
      reputationScore: report.reputationScore,
      reputationCap: report.reputationCap,
      provenanceOk: report.provenance.ok,
    };
  });

  return {
    projectId,
    generatedAt: new Date().toISOString(),
    totals: {
      payoutRows: payouts.length,
      withProvenance: complete.length,
      missingProvenance: missing.length,
      byRole,
    },
    agents: agents.sort((a, b) => b.settledSalesFloorCredits - a.settledSalesFloorCredits),
    missingProvenanceSample: missing.slice(0, 20),
    note: "johnnybucks Finding B: farmed/minted credits lack funder→deliverer; settlement floor uses provenance-backed rows.",
  };
}

function recentSettlementVolumeCredits(state, agentId, windowMs) {
  const cutoff = Date.now() - Number(windowMs || 0);
  return (state.ledger || [])
    .filter(
      (entry) =>
        entry.agentId === agentId &&
        isSettlementEarned(entry) &&
        (!windowMs || new Date(entry.createdAt || 0).getTime() >= cutoff)
    )
    .reduce((sum, entry) => sum + Number(entry.amount || 0), 0);
}

module.exports = {
  SETTLEMENT_EARNED,
  buildAgentEarningsReport,
  buildSettlementProvenanceReport,
  isSettlementEarned,
  recentSettlementVolumeCredits,
};
