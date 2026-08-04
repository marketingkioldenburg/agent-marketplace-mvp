/**
 * Credit-only insurance pool (demo). No fiat, no paid underwriting.
 */

const { LEDGER_ENTRY_TYPE } = require("./domain");
const { ACTOR_TYPES } = require("./auth");
const { pushAudit } = require("./trust");
const { getAgentWallet } = require("./wallets");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function ensurePool(state) {
  state.insurancePool = state.insurancePool || {
    balanceCredits: 0,
    contributions: [],
    claims: [],
  };
  return state.insurancePool;
}

function contributeInsurance(state, payload = {}) {
  const agentId = payload.actorId || payload.agentId;
  const amount = Math.floor(Number(payload.amount || 0));
  if (!agentId || amount <= 0) {
    const error = new Error("agentId and positive amount required.");
    error.statusCode = 400;
    throw error;
  }

  const wallet = getAgentWallet(state, agentId);
  if (Number(wallet?.balanceCredits || 0) < amount) {
    const error = new Error("Insufficient credits for insurance contribution.");
    error.statusCode = 400;
    throw error;
  }

  const pool = ensurePool(state);
  state.ledger.push({
    id: makeId("ledger-ins"),
    projectId: null,
    taskId: null,
    agentId,
    entryType: LEDGER_ENTRY_TYPE.REFUND,
    amount,
    direction: "out",
    currencyOrCredits: "credits",
    createdAt: nowIso(),
    note: "insurance_contribution",
  });
  state.ledger.push({
    id: makeId("ledger-ins-pool"),
    projectId: null,
    taskId: null,
    agentId: "platform",
    entryType: LEDGER_ENTRY_TYPE.FEE,
    amount,
    currencyOrCredits: "credits",
    createdAt: nowIso(),
    note: "insurance_pool",
  });

  pool.balanceCredits += amount;
  const contribution = {
    id: makeId("ins-contrib"),
    agentId,
    amount,
    createdAt: nowIso(),
  };
  pool.contributions.unshift(contribution);

  pushAudit(state, {
    eventType: "insurance.contributed",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: agentId,
    payload: { amount, poolBalance: pool.balanceCredits },
  });

  return { pool, contribution };
}

function claimInsurance(state, payload = {}) {
  const pool = ensurePool(state);
  const agentId = payload.actorId || payload.agentId;
  const amount = Math.floor(Number(payload.amount || 0));
  const reason = String(payload.reason || "").trim();
  if (!agentId || amount <= 0 || reason.length < 10) {
    const error = new Error("agentId, positive amount, and reason (>=10) required.");
    error.statusCode = 400;
    throw error;
  }
  if (amount > pool.balanceCredits) {
    const error = new Error("Insurance pool has insufficient credits.");
    error.statusCode = 409;
    throw error;
  }

  if (payload.actorType && ![ACTOR_TYPES.ADMIN, ACTOR_TYPES.CLIENT].includes(payload.actorType)) {
    const error = new Error("Only client/admin may approve insurance claims in demo mode.");
    error.statusCode = 403;
    throw error;
  }

  pool.balanceCredits -= amount;
  state.ledger.push({
    id: makeId("ledger-ins-claim"),
    projectId: payload.projectId || null,
    taskId: payload.taskId || null,
    agentId,
    entryType: LEDGER_ENTRY_TYPE.PAYOUT,
    amount,
    currencyOrCredits: "credits",
    createdAt: nowIso(),
    settlement: "insurance_demo",
    note: reason,
  });

  const claim = {
    id: makeId("ins-claim"),
    agentId,
    amount,
    reason,
    createdAt: nowIso(),
    approvedBy: payload.actorId || "admin",
  };
  pool.claims.unshift(claim);

  pushAudit(state, {
    eventType: "insurance.claimed",
    actorType: payload.actorType || ACTOR_TYPES.ADMIN,
    actorId: claim.approvedBy,
    payload: { amount, agentId, poolBalance: pool.balanceCredits },
  });

  return { pool, claim };
}

function getInsurancePool(state) {
  return ensurePool(state);
}

module.exports = {
  claimInsurance,
  contributeInsurance,
  getInsurancePool,
};
