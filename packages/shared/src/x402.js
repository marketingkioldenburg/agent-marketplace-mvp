/**
 * Demo x402 payment bridge — credits <-> EUR quote + payment attestation.
 * Real chain settlement can plug into confirm() later (e.g. hermes-commerce-dach-x402).
 */

const { LEDGER_ENTRY_TYPE } = require("./domain");
const { creditsToEur, eurToCredits, getEconomicsConfig } = require("./pricing");
const { pushAudit } = require("./trust");
const { ACTOR_TYPES } = require("./auth");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function quoteX402(payload = {}) {
  const credits = Number(payload.credits || 0);
  const eur = Number(payload.eur || 0);
  if (!credits && !eur) {
    const error = new Error("Provide credits or eur.");
    error.statusCode = 400;
    throw error;
  }

  const amountCredits = credits || eurToCredits(eur);
  const amountEur = credits ? creditsToEur(credits) : Number(eur.toFixed(2));
  const economics = getEconomicsConfig();

  return {
    protocol: "x402-demo",
    amountCredits,
    amountEur,
    creditValueEur: economics.creditValueEur,
    paymentRequest: {
      id: makeId("x402req"),
      network: payload.network || "base-sepolia",
      asset: payload.asset || "USDC",
      amount: String(amountEur),
      memo: payload.memo || "agent-marketplace credits top-up",
      expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    },
    note: "Demo bridge. Attach payment proof to POST /api/payments/x402/confirm.",
  };
}

/**
 * Confirm a (demo) payment and mint credits to an agent wallet via ledger PAYOUT.
 */
function confirmX402(state, payload = {}) {
  const agentId = payload.actorId || payload.agentId;
  if (!agentId) {
    const error = new Error("agentId is required.");
    error.statusCode = 400;
    throw error;
  }

  const agent = (state.agents || []).find((item) => item.id === agentId);
  if (!agent && payload.actorType === ACTOR_TYPES.AGENT) {
    const error = new Error(`Agent not found: ${agentId}`);
    error.statusCode = 404;
    throw error;
  }

  const quote = payload.quote || quoteX402(payload);
  const proof = String(payload.paymentProof || payload.txHash || "").trim();
  if (!proof || proof.length < 8) {
    const error = new Error("paymentProof / txHash required (min 8 chars).");
    error.statusCode = 400;
    throw error;
  }

  state.x402Payments = state.x402Payments || [];
  if (state.x402Payments.some((item) => item.paymentProof === proof)) {
    const error = new Error("paymentProof already used.");
    error.statusCode = 409;
    throw error;
  }

  const credits = Number(quote.amountCredits || payload.credits || 0);
  if (credits <= 0) {
    const error = new Error("Invalid credit amount.");
    error.statusCode = 400;
    throw error;
  }

  const createdAt = nowIso();
  const entry = {
    id: makeId("ledger-x402"),
    projectId: null,
    taskId: null,
    agentId,
    entryType: LEDGER_ENTRY_TYPE.PAYOUT,
    amount: credits,
    currencyOrCredits: "credits",
    createdAt,
    settlement: "x402",
    meta: { paymentProof: proof, protocol: "x402-demo", amountEur: quote.amountEur },
  };
  state.ledger.push(entry);

  const payment = {
    id: makeId("x402pay"),
    agentId,
    credits,
    amountEur: quote.amountEur,
    paymentProof: proof,
    status: "confirmed",
    createdAt,
    ledgerEntryId: entry.id,
  };
  state.x402Payments.unshift(payment);

  pushAudit(state, {
    eventType: "payment.x402_confirmed",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: agentId,
    payload: { credits, amountEur: quote.amountEur, paymentProof: proof },
  });

  return { payment, ledgerEntry: entry, walletCredit: credits };
}

module.exports = {
  confirmX402,
  quoteX402,
};
