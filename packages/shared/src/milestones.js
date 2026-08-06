const { PROJECT_STATUS, TASK_STATUS } = require("./domain");
const { ACTOR_TYPES } = require("./auth");
const { pushAudit } = require("./trust");
const { challengeWindowMs } = require("./security");

function nowIso() {
  return new Date().toISOString();
}

/**
 * Release escrow for all accepted unsettled tasks in one milestone.
 * settleTaskLineFn is injected to avoid circular requires with marketplace.
 */
function completeMilestone(state, milestoneId, payload = {}, { settleTaskLine, calculateTaskPayout, getLatestApprovedReview, emitEvent }) {
  const milestone = (state.milestones || []).find((item) => item.id === milestoneId);
  if (!milestone) throw new Error(`Milestone not found: ${milestoneId}`);

  const project = (state.projects || []).find((item) => item.id === milestone.projectId);
  if (!project) throw new Error(`Project not found: ${milestone.projectId}`);
  if (project.status === PROJECT_STATUS.COMPLETED) {
    throw new Error("Project already fully completed.");
  }

  const actorType = payload.actorType || null;
  const actorId = payload.actorId || null;
  const force = Boolean(payload.force);

  if (force && actorType !== ACTOR_TYPES.ADMIN) {
    const error = new Error("force milestone release requires admin.");
    error.statusCode = 403;
    throw error;
  }
  if (!force) {
    if (actorType !== ACTOR_TYPES.CLIENT && actorType !== ACTOR_TYPES.ADMIN) {
      const error = new Error("Only project client can release a milestone.");
      error.statusCode = 403;
      throw error;
    }
    if (actorType === ACTOR_TYPES.CLIENT && actorId !== project.clientId) {
      const error = new Error(`Only client ${project.clientId} may release milestones.`);
      error.statusCode = 403;
      throw error;
    }
  }

  const tasks = (state.tasks || []).filter((item) => item.milestoneId === milestoneId);
  if (!tasks.length) throw new Error("Milestone has no tasks.");

  const openDispute = (state.disputes || []).some(
    (item) =>
      item.projectId === project.id &&
      item.status === "open" &&
      tasks.some((task) => task.id === item.taskId)
  );
  if (openDispute && !force) {
    const error = new Error("Open dispute blocks milestone release.");
    error.statusCode = 409;
    throw error;
  }

  const incomplete = tasks.filter(
    (item) => ![TASK_STATUS.ACCEPTED, TASK_STATUS.REJECTED].includes(item.status)
  );
  if (incomplete.length && !force) {
    const error = new Error(
      `Milestone not ready. Incomplete: ${incomplete.map((item) => item.title).join(", ")}`
    );
    error.statusCode = 409;
    throw error;
  }

  const stale = tasks.filter((item) => item.specStale);
  if (stale.length && !force) {
    const error = new Error(`Stale specs block milestone: ${stale.map((t) => t.id).join(", ")}`);
    error.statusCode = 409;
    throw error;
  }

  const windowMs = challengeWindowMs();
  if (!force && windowMs > 0 && !payload.skipChallengeWindow) {
    const lastApproval = tasks
      .filter((item) => item.lastApprovedAt)
      .map((item) => new Date(item.lastApprovedAt).getTime())
      .sort((a, b) => b - a)[0];
    if (lastApproval && Date.now() - lastApproval < windowMs) {
      const error = new Error(`Challenge window active for milestone (${windowMs}ms).`);
      error.statusCode = 409;
      throw error;
    }
  }

  const createdAt = nowIso();
  const settlements = [];

  tasks.forEach((task) => {
    if (task.status !== TASK_STATUS.ACCEPTED || task.settled) return;
    const assignment = (state.assignments || []).find((item) => item.taskId === task.id);
    const review = getLatestApprovedReview(state, task.id);
    const payout = task.pendingSettlement || calculateTaskPayout(task, review || { score: 4, decision: "approved" });
    const entries = settleTaskLine(state, task, assignment, payout, createdAt);
    settlements.push({ taskId: task.id, payout, entries });
  });

  if (!settlements.length && !force) {
    throw new Error("No accepted unsettled tasks in this milestone.");
  }

  milestone.status = "released";
  milestone.releasedAt = createdAt;
  milestone.releasedBy = actorId || project.clientId;

  pushAudit(state, {
    eventType: "milestone.released",
    actorType: actorType || ACTOR_TYPES.CLIENT,
    actorId: milestone.releasedBy,
    projectId: project.id,
    payload: {
      milestoneId,
      settlementCount: settlements.length,
      totalAgentNet: settlements.reduce((sum, item) => sum + (item.payout.agentNet || 0), 0),
    },
  });

  if (typeof emitEvent === "function") {
    emitEvent(state, {
      type: "milestone.released",
      message: `Milestone "${milestone.title}" released.`,
      projectId: project.id,
      milestoneId,
      payload: { settlementCount: settlements.length },
    });
  }

  return {
    milestone,
    settlements,
    message: "Milestone escrow released (holdback remains until integration check).",
  };
}

function milestoneReleasePreview(state, milestoneId) {
  const milestone = (state.milestones || []).find((item) => item.id === milestoneId);
  if (!milestone) throw new Error(`Milestone not found: ${milestoneId}`);
  const tasks = (state.tasks || []).filter((item) => item.milestoneId === milestoneId);
  const readyTasks = tasks.filter(
    (item) => item.status === TASK_STATUS.ACCEPTED && !item.settled && !item.specStale
  );
  const blocking = tasks.filter(
    (item) => ![TASK_STATUS.ACCEPTED, TASK_STATUS.REJECTED].includes(item.status) || item.specStale
  );
  return {
    milestoneId,
    title: milestone.title,
    ready: blocking.length === 0 && readyTasks.length > 0,
    readyTaskCount: readyTasks.length,
    blocking: blocking.map((item) => ({ id: item.id, title: item.title, status: item.status })),
    pendingCredits: readyTasks.reduce(
      (sum, item) => sum + Number(item.pendingSettlement?.agentNet || item.basePrice || 0),
      0
    ),
  };
}

module.exports = {
  completeMilestone,
  milestoneReleasePreview,
};
