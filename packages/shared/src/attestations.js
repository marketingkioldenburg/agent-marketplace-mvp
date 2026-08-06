/**
 * Portable reputation attestations — signed locally (HMAC), no external CA/fees.
 */

const crypto = require("crypto");
const { pushAudit } = require("./trust");
const { ACTOR_TYPES } = require("./auth");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function attestationSecret() {
  return process.env.ATTESTATION_HMAC_SECRET || process.env.ADMIN_API_KEY || "dev-attestation-secret";
}

function signPayload(payload) {
  const body = JSON.stringify(payload);
  const signature = crypto.createHmac("sha256", attestationSecret()).update(body).digest("hex");
  return { body, signature, alg: "HS256" };
}

function verifySignature(body, signature) {
  const expected = crypto.createHmac("sha256", attestationSecret()).update(body).digest("hex");
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(String(signature)));
  } catch {
    return false;
  }
}

function issueReputationAttestation(state, agentId, payload = {}) {
  const agent = (state.agents || []).find((item) => item.id === agentId);
  if (!agent) {
    const error = new Error(`Agent not found: ${agentId}`);
    error.statusCode = 404;
    throw error;
  }

  // Lazy decay without circular import of full marketplace
  agent.settledVolumeCredits = Number(agent.settledVolumeCredits || 0);
  agent.pendingReputation = Number(agent.pendingReputation || 0);

  const claims = {
    iss: "agent-marketplace-mvp",
    sub: agent.id,
    displayName: agent.displayName,
    reputationScore: agent.reputationScore,
    settledVolumeCredits: Number(agent.settledVolumeCredits || 0),
    successRate: agent.successRate,
    skills: agent.skills || [],
    issuedAt: nowIso(),
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
    nonce: makeId("nonce"),
  };

  const signed = signPayload(claims);
  const attestation = {
    id: makeId("attestation"),
    agentId: agent.id,
    claims,
    signature: signed.signature,
    alg: signed.alg,
    createdAt: claims.issuedAt,
    createdBy: payload.actorId || agent.id,
  };

  state.attestations = state.attestations || [];
  state.attestations.unshift(attestation);
  state.attestations = state.attestations.slice(0, 200);

  pushAudit(state, {
    eventType: "reputation.attested",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: attestation.createdBy,
    payload: { attestationId: attestation.id, agentId: agent.id, reputationScore: claims.reputationScore },
  });

  return attestation;
}

function verifyReputationAttestation(attestation) {
  if (!attestation?.claims || !attestation?.signature) {
    return { ok: false, reason: "missing_claims_or_signature" };
  }
  const body = JSON.stringify(attestation.claims);
  if (!verifySignature(body, attestation.signature)) {
    return { ok: false, reason: "bad_signature" };
  }
  if (attestation.claims.expiresAt && new Date(attestation.claims.expiresAt).getTime() < Date.now()) {
    return { ok: false, reason: "expired" };
  }
  return { ok: true, claims: attestation.claims };
}

module.exports = {
  issueReputationAttestation,
  verifyReputationAttestation,
};
