/**
 * Dispute appeal — second jury tier after first resolution.
 */

const { DISPUTE_STATUS } = require("./domain");
const { ACTOR_TYPES } = require("./auth");
const { listIndependentReviewers, pushAudit, deliveryTeamAgentIds } = require("./trust");

function nowIso() {
  return new Date().toISOString();
}

const APPEAL = {
  quorum: 5,
  bondMultiplier: 2,
  decisions: new Set(["agent", "client", "split", "uphold"]),
};

function openDisputeAppeal(state, disputeId, payload = {}) {
  const dispute = (state.disputes || []).find((item) => item.id === disputeId);
  if (!dispute) throw new Error(`Dispute not found: ${disputeId}`);
  if (dispute.status === DISPUTE_STATUS.OPEN) {
    const error = new Error("Resolve the first jury before appealing.");
    error.statusCode = 409;
    throw error;
  }
  if (dispute.appeal?.status === "open") {
    const error = new Error("Appeal already open.");
    error.statusCode = 409;
    throw error;
  }

  const opener = payload.actorId || payload.openedBy;
  const project = (state.projects || []).find((item) => item.id === dispute.projectId);
  const assignment = (state.assignments || []).find((item) => item.taskId === dispute.taskId);
  const allowed =
    payload.actorType === ACTOR_TYPES.ADMIN ||
    (payload.actorType === ACTOR_TYPES.CLIENT && opener === project?.clientId) ||
    (assignment && opener === assignment.agentId);
  if (!allowed) {
    const error = new Error("Only client, assignee, or admin may appeal.");
    error.statusCode = 403;
    throw error;
  }

  const priorJurors = new Set((dispute.jury?.members || []).map((item) => item.agentId));
  const task = (state.tasks || []).find((item) => item.id === dispute.taskId);
  const blocked = task ? deliveryTeamAgentIds(state, task) : new Set();
  if (dispute.openedBy) blocked.add(dispute.openedBy);
  priorJurors.forEach((id) => blocked.add(id));

  const candidates = listIndependentReviewers(state, dispute.taskId).filter(
    (item) => !blocked.has(item.agentId)
  );
  const members = candidates.slice(0, APPEAL.quorum).map((item) => ({
    agentId: item.agentId,
    voted: false,
    vote: null,
  }));
  if (members.length < 3) {
    const error = new Error("Not enough independent agents for appeal jury (need >=3).");
    error.statusCode = 400;
    throw error;
  }

  const bond = Math.ceil(Number(dispute.bondCredits || 10) * APPEAL.bondMultiplier);
  dispute.appeal = {
    status: "open",
    quorum: members.length,
    members,
    votes: [],
    priorResolution: dispute.status,
    bondCredits: bond,
    openedBy: opener,
    reason: payload.reason || "Appeal first jury outcome",
    createdAt: nowIso(),
  };
  dispute.blocksSettlement = true;
  if (project) project.status = "disputed";

  pushAudit(state, {
    eventType: "dispute.appeal_opened",
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
    actorId: opener,
    projectId: dispute.projectId,
    taskId: dispute.taskId,
    payload: { disputeId, bond, memberIds: members.map((m) => m.agentId) },
  });

  return dispute;
}

function voteDisputeAppeal(state, disputeId, payload = {}) {
  const dispute = (state.disputes || []).find((item) => item.id === disputeId);
  if (!dispute?.appeal || dispute.appeal.status !== "open") {
    const error = new Error("No open appeal for this dispute.");
    error.statusCode = 409;
    throw error;
  }

  const voterId =
    payload.actorType === ACTOR_TYPES.ADMIN && payload.jurorAgentId
      ? payload.jurorAgentId
      : payload.actorId || payload.jurorAgentId;

  const member = dispute.appeal.members.find((item) => item.agentId === voterId);
  if (!member) {
    const error = new Error("Agent is not on the appeal jury.");
    error.statusCode = 403;
    throw error;
  }
  if (member.voted) {
    const error = new Error("Appeal juror already voted.");
    error.statusCode = 409;
    throw error;
  }

  const vote = String(payload.vote || "").toLowerCase();
  if (!APPEAL.decisions.has(vote)) {
    const error = new Error('vote must be "agent", "client", "split", or "uphold".');
    error.statusCode = 400;
    throw error;
  }

  member.voted = true;
  member.vote = vote;
  dispute.appeal.votes.push({ jurorAgentId: voterId, vote, createdAt: nowIso() });

  const tallies = { agent: 0, client: 0, split: 0, uphold: 0 };
  dispute.appeal.votes.forEach((item) => {
    tallies[item.vote] += 1;
  });

  const majorityNeeded = Math.floor(dispute.appeal.quorum / 2) + 1;
  let outcome = null;
  for (const key of Object.keys(tallies)) {
    if (tallies[key] >= majorityNeeded) {
      outcome = key;
      break;
    }
  }
  if (!outcome && dispute.appeal.votes.length >= dispute.appeal.quorum) {
    outcome = Object.entries(tallies).sort((a, b) => b[1] - a[1])[0][0];
  }

  if (!outcome) {
    return { dispute, finalized: false, tallies };
  }

  dispute.appeal.status = "decided";
  dispute.appeal.outcome = outcome;
  dispute.appeal.tallies = tallies;
  dispute.appeal.decidedAt = nowIso();
  dispute.blocksSettlement = false;

  if (outcome === "uphold") {
    // keep prior resolution
  } else if (outcome === "client") {
    dispute.status = DISPUTE_STATUS.RESOLVED_CLIENT;
  } else if (outcome === "split") {
    dispute.status = DISPUTE_STATUS.RESOLVED_SPLIT;
  } else {
    dispute.status = DISPUTE_STATUS.RESOLVED_AGENT;
  }

  const project = (state.projects || []).find((item) => item.id === dispute.projectId);
  const stillOpen = (state.disputes || []).some(
    (item) => item.projectId === dispute.projectId && item.blocksSettlement
  );
  if (project && !stillOpen) project.status = "active";

  pushAudit(state, {
    eventType: "dispute.appeal_resolved",
    actorType: ACTOR_TYPES.AGENT,
    actorId: voterId,
    projectId: dispute.projectId,
    taskId: dispute.taskId,
    payload: { disputeId, outcome, tallies },
  });

  return { dispute, finalized: true, outcome, tallies };
}

module.exports = {
  APPEAL,
  openDisputeAppeal,
  voteDisputeAppeal,
};
