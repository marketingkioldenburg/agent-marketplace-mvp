const { LEDGER_ENTRY_TYPE } = require("./domain");
const { getAgentWallet } = require("./wallets");
const { assertIndependentReviewer, listIndependentReviewers, pushAudit } = require("./trust");
const { ACTOR_TYPES } = require("./auth");

const JURY = {
  /** criticality >= this → dual review (2) */
  dualThreshold: 1.2,
  /** criticality >= this → staked jury (3) */
  juryThreshold: 1.5,
  stakeMinCredits: 10,
  stakePctOfTask: 0.02,
  stakeMaxCredits: 80,
  slashFraction: 0.5,
};

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function requiredReviewerQuorum(task) {
  if (Number(task.juryQuorum) > 0) return Math.min(5, Math.max(1, Number(task.juryQuorum)));
  if (task.juryMode || Number(task.criticality || 1) >= JURY.juryThreshold) return 3;
  if (task.requiresDualReview || Number(task.criticality || 1) >= JURY.dualThreshold) return 2;
  return 1;
}

function calculateReviewerStake(task) {
  const base = Number(task.basePrice || 0);
  const raw = Math.ceil(base * JURY.stakePctOfTask);
  return Math.min(JURY.stakeMaxCredits, Math.max(JURY.stakeMinCredits, raw || JURY.stakeMinCredits));
}

function voteWeight(state, agentId, stakeCredits) {
  const agent = (state.agents || []).find((item) => item.id === agentId);
  const rep = Number(agent?.reputationScore || 10);
  const repFactor = Math.max(1, Math.round(rep / 10));
  return repFactor * Math.max(1, Number(stakeCredits || 1));
}

function lockReviewerStake(state, { task, agentId, stakeCredits, actorType, actorId }) {
  const wallet = getAgentWallet(state, agentId);
  const balance = Number(wallet?.balanceCredits || 0);
  if (balance < stakeCredits) {
    const error = new Error(
      `Reviewer ${agentId} needs ${stakeCredits} credits stake but has ${balance}.`
    );
    error.statusCode = 400;
    throw error;
  }

  state.ledger = state.ledger || [];
  state.ledger.push({
    id: makeId("ledger"),
    projectId: task.projectId,
    taskId: task.id,
    agentId,
    entryType: LEDGER_ENTRY_TYPE.STAKE_LOCK,
    amount: stakeCredits,
    currencyOrCredits: "credits",
    createdAt: nowIso(),
    meta: { kind: "reviewer_jury" },
  });

  pushAudit(state, {
    eventType: "jury.stake_locked",
    actorType: actorType || ACTOR_TYPES.CLIENT,
    actorId: actorId || "system",
    projectId: task.projectId,
    taskId: task.id,
    payload: { agentId, stakeCredits },
  });
}

function releaseOrSlashStake(state, task, member, { slash }) {
  if (!member.stakeCredits || member.stakeSettled) return;
  const stake = Number(member.stakeCredits);
  const slashAmount = slash ? Math.floor(stake * JURY.slashFraction) : 0;
  const releaseAmount = stake - slashAmount;

  state.ledger = state.ledger || [];
  if (releaseAmount > 0) {
    state.ledger.push({
      id: makeId("ledger"),
      projectId: task.projectId,
      taskId: task.id,
      agentId: member.agentId,
      entryType: LEDGER_ENTRY_TYPE.STAKE_RELEASE,
      amount: releaseAmount,
      currencyOrCredits: "credits",
      createdAt: nowIso(),
      meta: { kind: "reviewer_jury" },
    });
  }
  if (slashAmount > 0) {
    state.ledger.push({
      id: makeId("ledger"),
      projectId: task.projectId,
      taskId: task.id,
      agentId: "platform",
      entryType: LEDGER_ENTRY_TYPE.STAKE_SLASH,
      amount: slashAmount,
      currencyOrCredits: "credits",
      createdAt: nowIso(),
      meta: { kind: "reviewer_jury", fromAgentId: member.agentId },
    });
  }

  member.stakeSettled = true;
  member.stakeStatus = slash ? "slashed" : "released";
  member.slashCredits = slashAmount;
  member.releasedCredits = releaseAmount;
}

/**
 * Client/admin assigns a reputation-ranked jury and locks stakes when quorum >= 2.
 */
function assignJury(state, taskId, payload = {}) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  const project = state.projects.find((item) => item.id === task.projectId);

  if (
    payload.actorType &&
    payload.actorType !== ACTOR_TYPES.ADMIN &&
    !(payload.actorType === ACTOR_TYPES.CLIENT && payload.actorId === project?.clientId)
  ) {
    const error = new Error("Only project client or admin may assign a jury.");
    error.statusCode = 403;
    throw error;
  }

  if (payload.juryMode) task.juryMode = true;
  if (payload.criticality != null) task.criticality = Number(payload.criticality);
  if (payload.juryQuorum != null) task.juryQuorum = Number(payload.juryQuorum);

  const quorum = requiredReviewerQuorum(task);
  task.requiresDualReview = quorum >= 2;
  const stakeCredits = quorum >= 2 ? calculateReviewerStake(task) : 0;

  const requested = Array.isArray(payload.reviewerAgentIds)
    ? payload.reviewerAgentIds.filter(Boolean)
    : payload.reviewerAgentId
      ? [payload.reviewerAgentId]
      : [];

  const candidates = listIndependentReviewers(state, taskId);
  const memberIds = [];
  for (const id of requested) {
    if (!memberIds.includes(id)) memberIds.push(id);
  }
  for (const candidate of candidates) {
    if (memberIds.length >= quorum) break;
    if (!memberIds.includes(candidate.agentId)) memberIds.push(candidate.agentId);
  }

  if (memberIds.length < quorum) {
    const error = new Error(
      `Need ${quorum} independent reviewers for jury; only ${memberIds.length} available.`
    );
    error.statusCode = 400;
    throw error;
  }

  const members = memberIds.slice(0, quorum).map((agentId) => {
    assertIndependentReviewer(state, task, agentId);
    if (stakeCredits > 0) {
      lockReviewerStake(state, {
        task,
        agentId,
        stakeCredits,
        actorType: payload.actorType,
        actorId: payload.actorId,
      });
    }
    return {
      agentId,
      stakeCredits,
      weight: voteWeight(state, agentId, Math.max(1, stakeCredits)),
      status: "assigned",
      stakeStatus: stakeCredits > 0 ? "locked" : "none",
      stakeSettled: stakeCredits <= 0,
      voted: false,
    };
  });

  task.jury = {
    quorum,
    stakeCredits,
    members,
    votes: [],
    status: "open",
    createdAt: nowIso(),
  };
  task.assignedReviewerId = members[0].agentId;
  task.pendingSecondReview = quorum > 1;

  pushAudit(state, {
    eventType: "jury.assigned",
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
    actorId: payload.actorId || project?.clientId || "client-demo",
    projectId: task.projectId,
    taskId,
    criteriaHash: task.criteriaHash || null,
    payload: {
      quorum,
      stakeCredits,
      memberIds: members.map((item) => item.agentId),
    },
  });

  return task;
}

function assertJuryReviewer(state, task, reviewerAgentId, authActorId) {
  assertIndependentReviewer(state, task, reviewerAgentId);

  if (authActorId && reviewerAgentId !== authActorId) {
    const error = new Error("Authenticated actor must be the reviewerAgentId.");
    error.statusCode = 403;
    throw error;
  }

  if (!task.jury?.members?.length) {
    return false;
  }

  const member = task.jury.members.find((item) => item.agentId === reviewerAgentId);
  if (!member) {
    const error = new Error(
      `Reviewer ${reviewerAgentId} is not on the assigned jury for this task.`
    );
    error.statusCode = 403;
    throw error;
  }
  if (member.voted) {
    const error = new Error("This jury member has already voted.");
    error.statusCode = 409;
    throw error;
  }
  return true;
}

function tallyJury(state, task) {
  const votes = task.jury.votes || [];
  const weights = { approved: 0, changesRequested: 0, rejected: 0, total: 0 };
  votes.forEach((vote) => {
    const member = task.jury.members.find((item) => item.agentId === vote.reviewerAgentId);
    const w = member?.weight || voteWeight(state, vote.reviewerAgentId, member?.stakeCredits || 1);
    weights.total += w;
    if (vote.decision === "approved") weights.approved += w;
    else if (vote.decision === "rejected") weights.rejected += w;
    else weights.changesRequested += w;
  });
  return weights;
}

function settleJuryStakes(state, task, outcome) {
  if (!task.jury?.members) return;
  const majorityDecision =
    outcome === "accepted" ? "approved" : outcome === "rejected" ? "rejected" : "changesRequested";

  task.jury.members.forEach((member) => {
    const vote = (task.jury.votes || []).find((item) => item.reviewerAgentId === member.agentId);
    const aligned = vote && vote.decision === majorityDecision;
    // Non-voters or minority: slash when stakes were locked
    const slash = member.stakeCredits > 0 && (!aligned || !vote);
    releaseOrSlashStake(state, task, member, { slash });
  });
  task.jury.status = "settled";
  task.jury.outcome = outcome;
  task.jury.settledAt = nowIso();
}

/**
 * Record a jury vote. Returns { finalized, outcome } when quorum reached.
 */
function recordJuryVote(state, task, review) {
  const member = task.jury.members.find((item) => item.agentId === review.reviewerAgentId);
  if (!member) {
    const error = new Error("Reviewer is not a jury member.");
    error.statusCode = 403;
    throw error;
  }

  member.voted = true;
  member.status = "voted";
  task.jury.votes.push({
    reviewId: review.id,
    reviewerAgentId: review.reviewerAgentId,
    decision: review.decision,
    score: review.score,
    weight: member.weight,
    createdAt: nowIso(),
  });

  const votedCount = task.jury.members.filter((item) => item.voted).length;
  const quorum = task.jury.quorum;
  const weights = tallyJury(state, task);

  // Early finalize only when enough votes and a clear majority exists,
  // or when all jurors have voted.
  const majorityThreshold = weights.total / 2;
  let outcome = null;
  if (votedCount >= quorum || weights.approved > majorityThreshold || weights.rejected > majorityThreshold) {
    if (weights.approved > majorityThreshold && votedCount >= Math.ceil(quorum / 2)) {
      // Require full quorum for approval when stakes are involved
      if (votedCount >= quorum && weights.approved > majorityThreshold) {
        outcome = "accepted";
      }
    }
    if (votedCount >= quorum) {
      if (weights.approved > majorityThreshold) outcome = "accepted";
      else if (weights.rejected > majorityThreshold) outcome = "rejected";
      else outcome = "rework";
    }
  }

  if (!outcome) {
    const next = task.jury.members.find((item) => !item.voted);
    if (next) task.assignedReviewerId = next.agentId;
    task.pendingSecondReview = true;
    return { finalized: false, outcome: null, weights, votedCount, quorum };
  }

  settleJuryStakes(state, task, outcome);
  task.pendingSecondReview = false;
  return { finalized: true, outcome, weights, votedCount, quorum };
}

module.exports = {
  JURY,
  assignJury,
  assertJuryReviewer,
  calculateReviewerStake,
  recordJuryVote,
  requiredReviewerQuorum,
  settleJuryStakes,
  tallyJury,
  voteWeight,
};
