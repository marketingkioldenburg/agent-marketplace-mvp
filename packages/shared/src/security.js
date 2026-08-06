const ACTOR_TYPES = {
  AGENT: "agent",
  CLIENT: "client",
  ADMIN: "admin",
};

function isWargameMode() {
  return process.env.WARGAME === "1" || process.env.WARGAME === "true";
}

function isStrictAuth() {
  return isWargameMode() || process.env.STRICT_AUTH === "1" || process.env.STRICT_AUTH === "true";
}

function challengeWindowMs() {
  if (process.env.CHALLENGE_WINDOW_MS != null && process.env.CHALLENGE_WINDOW_MS !== "") {
    return Number(process.env.CHALLENGE_WINDOW_MS);
  }
  return isWargameMode() ? 60 * 60 * 1000 : 0;
}

const ANTI_GAMING = {
  minSummaryLength: 40,
  maxActiveTasksPerAgent: 3,
  disputeBondCredits: 10,
  /** How strongly client dispute-rate multiplies the bond */
  disputeBondRateScale: 4,
  /** Extra bond credits per historical dispute opened by this client */
  disputeBondPerDispute: 5,
  disputeBondMax: 200,
  /** Pending approval rep expires if not settled within this window */
  pendingRepTtlMs: 7 * 24 * 60 * 60 * 1000,
  /**
   * lilith_legion: durable reputation decays when no real settlement volume
   * lands inside this rolling window (default 7 days).
   */
  settlementInactivityMs: 7 * 24 * 60 * 60 * 1000,
  /** Settled credits needed roughly per durable reputation point */
  settledCreditsPerRepPoint: 50,
  forbiddenArtifactRefs: new Set(["", "repo://unknown", "unknown", "n/a", "none"]),
};

function getClientDisputeStats(state, clientId) {
  const projects = (state.projects || []).filter((item) => item.clientId === clientId);
  const projectIds = new Set(projects.map((item) => item.id));
  const disputes = (state.disputes || []).filter((item) => projectIds.has(item.projectId));
  const disputesOpened = disputes.length;
  const projectsCreated = projects.length;
  const rate = disputesOpened / Math.max(1, projectsCreated);
  return {
    clientId,
    projectsCreated,
    disputesOpened,
    disputeRate: Number(rate.toFixed(4)),
  };
}

/**
 * Bond scales with the client's historical dispute rate — not project size.
 * Serial disputers pay escalating bonds even on tiny projects.
 */
function calculateDisputeBond(state, clientId) {
  const stats = getClientDisputeStats(state, clientId);
  const multiplier =
    1 +
    ANTI_GAMING.disputeBondRateScale * stats.disputeRate +
    (ANTI_GAMING.disputeBondPerDispute * stats.disputesOpened) / ANTI_GAMING.disputeBondCredits;
  const bond = Math.ceil(ANTI_GAMING.disputeBondCredits * multiplier);
  return {
    bondCredits: Math.min(ANTI_GAMING.disputeBondMax, Math.max(ANTI_GAMING.disputeBondCredits, bond)),
    stats,
    multiplier: Number(multiplier.toFixed(4)),
  };
}

function reputationCapFromSettledVolume(settledVolumeCredits = 0) {
  const volume = Math.max(0, Number(settledVolumeCredits) || 0);
  // Soft cap: durable rep cannot far exceed what settlement volume justifies.
  return Math.min(
    100,
    Math.max(1, Math.floor(10 + volume / ANTI_GAMING.settledCreditsPerRepPoint))
  );
}

function createRateLimiter({ windowMs = 10_000, maxWrites = 40 } = {}) {
  const hits = new Map();

  return function checkRateLimit(key) {
    const now = Date.now();
    const bucket = hits.get(key) || [];
    const recent = bucket.filter((ts) => now - ts < windowMs);
    if (recent.length >= maxWrites) {
      const error = new Error("Rate limit exceeded. Slow down write attempts.");
      error.statusCode = 429;
      throw error;
    }
    recent.push(now);
    hits.set(key, recent);
  };
}

module.exports = {
  ACTOR_TYPES,
  ANTI_GAMING,
  calculateDisputeBond,
  challengeWindowMs,
  createRateLimiter,
  getClientDisputeStats,
  isStrictAuth,
  isWargameMode,
  reputationCapFromSettledVolume,
};
