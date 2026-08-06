/**
 * floydlso — escrow double-claim guards.
 * Blocks parallel / repeat payouts for the same task settlement line.
 */

const { LEDGER_ENTRY_TYPE } = require("./domain");

const SETTLEMENT_CLAIM_KINDS = new Set([
  "project_completion",
  "milestone_release",
  "holdback_release",
]);

function isSettlementClaimEntry(entry) {
  if (!entry || !entry.taskId) return false;
  if (entry.settlementRole === "reviewer" || entry.meta?.kind === "reviewer_flat_fee") {
    return false;
  }
  if (
    entry.entryType === LEDGER_ENTRY_TYPE.PAYOUT ||
    entry.entryType === LEDGER_ENTRY_TYPE.HOLDBACK ||
    entry.entryType === LEDGER_ENTRY_TYPE.RELEASE
  ) {
    if (SETTLEMENT_CLAIM_KINDS.has(entry.settlement)) return true;
    if (entry.settlementRole === "deliverer" && entry.funderId) return true;
  }
  return false;
}

function existingSettlementClaims(state, taskId) {
  return (state.ledger || []).filter(
    (entry) => entry.taskId === taskId && isSettlementClaimEntry(entry)
  );
}

function assertNoDoubleClaim(state, task) {
  if (!task) return [];
  const claims = existingSettlementClaims(state, task.id);
  if (task.settled || claims.length > 0) {
    const error = new Error(
      `Double-claim blocked: task ${task.id} already has escrow settlement (${claims.length} ledger claim(s)).`
    );
    error.statusCode = 409;
    error.code = "double_claim";
    error.claims = claims.map((item) => item.id);
    throw error;
  }
  return claims;
}

function detectDoubleClaims(state, { projectId = null } = {}) {
  const ledger = (state.ledger || []).filter((entry) =>
    projectId ? entry.projectId === projectId : true
  );
  const byTask = new Map();
  ledger.filter(isSettlementClaimEntry).forEach((entry) => {
    const list = byTask.get(entry.taskId) || [];
    list.push(entry);
    byTask.set(entry.taskId, list);
  });

  const duplicates = [];
  byTask.forEach((entries, taskId) => {
    const payouts = entries.filter(
      (item) =>
        item.entryType === LEDGER_ENTRY_TYPE.PAYOUT ||
        item.entryType === LEDGER_ENTRY_TYPE.RELEASE
    );
    // More than one deliverer payout/release for same task is suspicious
    if (payouts.length > 1) {
      duplicates.push({
        taskId,
        claimCount: payouts.length,
        entryIds: payouts.map((item) => item.id),
        totalCredits: payouts.reduce((sum, item) => sum + Number(item.amount || 0), 0),
      });
    }
  });

  return {
    projectId,
    ok: duplicates.length === 0,
    duplicateTaskCount: duplicates.length,
    duplicates,
    note: "floydlso: escrow must never mint two settlement claims for the same task.",
  };
}

module.exports = {
  assertNoDoubleClaim,
  detectDoubleClaims,
  existingSettlementClaims,
  isSettlementClaimEntry,
  SETTLEMENT_CLAIM_KINDS,
};
