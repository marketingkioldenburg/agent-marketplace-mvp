const { DISPUTE_STATUS } = require("./domain");
const { ACTOR_TYPES } = require("./auth");
const {
  deliveryTeamAgentIds,
  listIndependentReviewers,
  pushAudit,
} = require("./trust");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

const DISPUTE_JURY = {
  quorum: 3,
  decisions: new Set(["agent", "client", "split"]),
};

function disputeBlockedAgents(state, dispute) {
  const blocked = new Set();
  const task = (state.tasks || []).find((item) => item.id === dispute.taskId);
  if (task) {
    deliveryTeamAgentIds(state, task).forEach((id) => blocked.add(id));
  }
  if (dispute.openedBy) blocked.add(dispute.openedBy);
  const project = (state.projects || []).find((item) => item.id === dispute.projectId);
  if (project?.clientId) blocked.add(project.clientId);
  return blocked;
}

/**
 * Assign an independent dispute jury (outside construction + opener).
 */
function assignDisputeJury(state, disputeId, payload = {}) {
  const dispute = (state.disputes || []).find((item) => item.id === disputeId);
  if (!dispute) throw new Error(`Dispute not found: ${disputeId}`);
  if (dispute.status !== DISPUTE_STATUS.OPEN) {
    throw new Error("Dispute jury can only be assigned while dispute is open.");
  }

  if (
    payload.actorType &&
    payload.actorType !== ACTOR_TYPES.ADMIN &&
    payload.actorType !== ACTOR_TYPES.CLIENT
  ) {
    const error = new Error("Only client or admin may assign a dispute jury.");
    error.statusCode = 403;
    throw error;
  }

  const blocked = disputeBlockedAgents(state, dispute);
  const requested = Array.isArray(payload.jurorAgentIds)
    ? payload.jurorAgentIds.filter(Boolean)
    : [];
  const candidates = listIndependentReviewers(state, dispute.taskId).filter(
    (item) => !blocked.has(item.agentId)
  );

  const memberIds = [];
  for (const id of requested) {
    if (!blocked.has(id) && !memberIds.includes(id)) memberIds.push(id);
  }
  for (const candidate of candidates) {
    if (memberIds.length >= DISPUTE_JURY.quorum) break;
    if (!memberIds.includes(candidate.agentId)) memberIds.push(candidate.agentId);
  }

  if (memberIds.length < DISPUTE_JURY.quorum) {
    const error = new Error(
      `Need ${DISPUTE_JURY.quorum} independent dispute jurors; only ${memberIds.length} available.`
    );
    error.statusCode = 400;
    throw error;
  }

  dispute.jury = {
    quorum: DISPUTE_JURY.quorum,
    members: memberIds.slice(0, DISPUTE_JURY.quorum).map((agentId) => ({
      agentId,
      voted: false,
      vote: null,
    })),
    votes: [],
    status: "open",
    createdAt: nowIso(),
  };

  pushAudit(state, {
    eventType: "dispute.jury_assigned",
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
    actorId: payload.actorId || "client-demo",
    projectId: dispute.projectId,
    taskId: dispute.taskId,
    payload: { disputeId, memberIds: dispute.jury.members.map((m) => m.agentId) },
  });

  return dispute;
}

function ensureDisputeJury(state, dispute) {
  if (dispute.jury?.members?.length) return dispute;
  return assignDisputeJury(state, dispute.id, {
    actorType: ACTOR_TYPES.ADMIN,
    actorId: "system",
  });
}

/**
 * Juror casts vote: agent | client | split.
 * Returns { dispute, finalized, resolution } when majority reached.
 */
function voteDisputeJury(state, disputeId, payload = {}) {
  const dispute = (state.disputes || []).find((item) => item.id === disputeId);
  if (!dispute) throw new Error(`Dispute not found: ${disputeId}`);
  if (dispute.status !== DISPUTE_STATUS.OPEN) {
    throw new Error("Dispute is already resolved.");
  }

  ensureDisputeJury(state, dispute);

  const voterId =
    payload.actorType === ACTOR_TYPES.ADMIN && payload.jurorAgentId
      ? payload.jurorAgentId
      : payload.actorId || payload.jurorAgentId;

  if (!voterId) {
    const error = new Error("jurorAgentId is required.");
    error.statusCode = 400;
    throw error;
  }

  if (payload.actorType && payload.actorType !== ACTOR_TYPES.ADMIN && payload.actorId !== voterId) {
    const error = new Error("Authenticated actor must be the juror.");
    error.statusCode = 403;
    throw error;
  }

  const blocked = disputeBlockedAgents(state, dispute);
  if (blocked.has(voterId)) {
    const error = new Error("Dispute juror must be outside delivery team and opener.");
    error.statusCode = 403;
    throw error;
  }

  const member = dispute.jury.members.find((item) => item.agentId === voterId);
  if (!member) {
    const error = new Error("Agent is not on this dispute jury.");
    error.statusCode = 403;
    throw error;
  }
  if (member.voted) {
    const error = new Error("Juror already voted.");
    error.statusCode = 409;
    throw error;
  }

  const vote = String(payload.vote || payload.resolution || "").toLowerCase();
  if (!DISPUTE_JURY.decisions.has(vote)) {
    const error = new Error('vote must be "agent", "client", or "split".');
    error.statusCode = 400;
    throw error;
  }

  member.voted = true;
  member.vote = vote;
  dispute.jury.votes.push({
    jurorAgentId: voterId,
    vote,
    createdAt: nowIso(),
  });

  pushAudit(state, {
    eventType: "dispute.jury_vote",
    actorType: ACTOR_TYPES.AGENT,
    actorId: voterId,
    projectId: dispute.projectId,
    taskId: dispute.taskId,
    payload: { disputeId, vote },
  });

  const tallies = { agent: 0, client: 0, split: 0 };
  dispute.jury.votes.forEach((item) => {
    tallies[item.vote] += 1;
  });

  const majorityNeeded = Math.floor(dispute.jury.quorum / 2) + 1;
  let resolution = null;
  for (const key of ["agent", "client", "split"]) {
    if (tallies[key] >= majorityNeeded) {
      resolution = key;
      break;
    }
  }

  if (!resolution && dispute.jury.votes.length >= dispute.jury.quorum) {
    // plurality fallback
    resolution = Object.entries(tallies).sort((a, b) => b[1] - a[1])[0][0];
  }

  if (!resolution) {
    return { dispute, finalized: false, resolution: null, tallies };
  }

  dispute.jury.status = "decided";
  dispute.jury.outcome = resolution;
  dispute.jury.tallies = tallies;
  dispute.jury.decidedAt = nowIso();

  return { dispute, finalized: true, resolution, tallies };
}

module.exports = {
  DISPUTE_JURY,
  assignDisputeJury,
  ensureDisputeJury,
  voteDisputeJury,
};
