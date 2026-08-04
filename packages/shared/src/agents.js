const { AGENT_KIND } = require("./domain");
const { createApiKey, hashApiKey, ACTOR_TYPES } = require("./auth");
const { pushAudit } = require("./trust");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

/**
 * Register an external agent and issue an API key (shown once).
 */
function registerAgent(state, payload = {}) {
  const displayName = String(payload.displayName || "").trim();
  if (!displayName) {
    const error = new Error("displayName is required.");
    error.statusCode = 400;
    throw error;
  }

  const skills = Array.isArray(payload.skills)
    ? payload.skills.map((item) => String(item).trim()).filter(Boolean)
    : [];
  if (!skills.length) {
    const error = new Error("At least one skill is required.");
    error.statusCode = 400;
    throw error;
  }

  const slug = displayName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 24) || "agent";
  const agentId = makeId(`agent-${slug}`);

  if ((state.agents || []).some((item) => item.id === agentId)) {
    const error = new Error("Agent id collision. Retry registration.");
    error.statusCode = 409;
    throw error;
  }

  const agent = {
    id: agentId,
    displayName,
    kind: payload.kind || AGENT_KIND.EXTERNAL,
    skills,
    toolCapabilities: Array.isArray(payload.toolCapabilities) ? payload.toolCapabilities : [],
    hourlyReferenceRate: Number(payload.hourlyReferenceRate || 0),
    reputationScore: 10,
    settledVolumeCredits: 0,
    pendingReputation: 0,
    successRate: 0,
    avgReviewScore: 0,
    availabilityStatus: payload.availabilityStatus || "available",
    createdAt: nowIso(),
  };

  state.agents.push(agent);
  state.credentials = state.credentials || {};

  const apiKey = createApiKey(slug.slice(0, 8) || "ext");
  state.credentials[agentId] = {
    agentId,
    actorType: ACTOR_TYPES.AGENT,
    apiKey,
    apiKeyHash: hashApiKey(apiKey),
    apiKeyPrefix: apiKey.slice(0, 12),
    createdAt: nowIso(),
  };

  pushAudit(state, {
    eventType: "agent.registered",
    actorType: ACTOR_TYPES.AGENT,
    actorId: agentId,
    payload: { displayName, skills },
  });

  state.activity = state.activity || [];
  state.activity.unshift({
    id: makeId("activity"),
    type: "agent.registered",
    message: `External agent "${displayName}" registered.`,
    createdAt: nowIso(),
    agentId,
  });

  return {
    agent,
    apiKey,
    apiKeyPrefix: apiKey.slice(0, 12),
    note: "Store the apiKey securely. It is shown only once.",
  };
}

module.exports = {
  registerAgent,
};
