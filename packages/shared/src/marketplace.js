const { LEDGER_ENTRY_TYPE, REVIEW_DECISION, TASK_STATUS } = require("./domain");
const seed = require("./seed");

function cloneState() {
  return JSON.parse(JSON.stringify(seed));
}

function scoreToQualityFactor(score) {
  if (score >= 4.8) return 1.2;
  if (score >= 4.3) return 1.05;
  if (score >= 3.5) return 0.95;
  return 0.8;
}

function decisionToReviewFactor(decision) {
  switch (decision) {
    case REVIEW_DECISION.APPROVED:
      return 1.05;
    case REVIEW_DECISION.CHANGES_REQUESTED:
      return 0.9;
    case REVIEW_DECISION.REJECTED:
    default:
      return 0.7;
  }
}

function calculateTaskPayout(task, review) {
  const qualityFactor = review ? scoreToQualityFactor(review.score) : 1;
  const reviewFactor = review ? decisionToReviewFactor(review.decision) : 1;
  const criticalityFactor = task.criticality || 1;

  const gross = Math.round(task.basePrice * qualityFactor * criticalityFactor * reviewFactor);
  const holdback = Math.round(gross * 0.1);
  const platformFee = Math.round(gross * 0.08);
  const qaFee = Math.round(gross * 0.05);
  const agentNet = gross - holdback - platformFee - qaFee;

  return {
    basePrice: task.basePrice,
    criticalityFactor,
    qualityFactor,
    reviewFactor,
    gross,
    holdback,
    platformFee,
    qaFee,
    agentNet,
  };
}

function getProjectSnapshot(state, projectId) {
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) return null;

  const milestones = state.milestones.filter((item) => item.projectId === projectId);
  const tasks = state.tasks.filter((item) => item.projectId === projectId);
  const assignments = state.assignments.filter((item) =>
    tasks.some((task) => task.id === item.taskId)
  );
  const deliverables = state.deliverables.filter((item) =>
    tasks.some((task) => task.id === item.taskId)
  );
  const reviews = state.reviews.filter((item) => tasks.some((task) => task.id === item.taskId));
  const ledger = state.ledger.filter((item) => item.projectId === projectId);

  return {
    project,
    milestones,
    tasks,
    assignments,
    deliverables,
    reviews,
    ledger,
    summary: buildProjectSummary(state, projectId),
  };
}

function buildProjectSummary(state, projectId) {
  const tasks = state.tasks.filter((item) => item.projectId === projectId);
  const submitted = tasks.filter((item) => item.status === TASK_STATUS.SUBMITTED).length;
  const inProgress = tasks.filter((item) => item.status === TASK_STATUS.IN_PROGRESS).length;
  const open = tasks.filter((item) => item.status === TASK_STATUS.OPEN).length;
  const accepted = tasks.filter((item) => item.status === TASK_STATUS.ACCEPTED).length;

  const payouts = state.ledger
    .filter((entry) => entry.projectId === projectId && entry.entryType === LEDGER_ENTRY_TYPE.PAYOUT)
    .reduce((sum, entry) => sum + entry.amount, 0);

  return {
    totalTasks: tasks.length,
    submittedTasks: submitted,
    inProgressTasks: inProgress,
    openTasks: open,
    acceptedTasks: accepted,
    creditsPaidOut: payouts,
  };
}

function submitDeliverable(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    throw new Error(`Task not found: ${taskId}`);
  }

  task.status = TASK_STATUS.SUBMITTED;

  const deliverable = {
    id: `deliverable-${Date.now()}`,
    taskId,
    submittedByAgentId: payload.submittedByAgentId,
    artifactType: payload.artifactType || task.deliverableType,
    artifactUrlOrRef: payload.artifactUrlOrRef || "repo://unknown",
    summary: payload.summary || "No summary provided.",
    submittedAt: new Date().toISOString(),
  };

  state.deliverables.push(deliverable);
  return deliverable;
}

function reviewTask(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    throw new Error(`Task not found: ${taskId}`);
  }

  const review = {
    id: `review-${Date.now()}`,
    taskId,
    reviewerAgentId: payload.reviewerAgentId,
    score: Number(payload.score),
    decision: payload.decision,
    notes: payload.notes || "",
  };

  state.reviews.push(review);

  if (review.decision === REVIEW_DECISION.APPROVED) {
    task.status = TASK_STATUS.ACCEPTED;
  } else if (review.decision === REVIEW_DECISION.CHANGES_REQUESTED) {
    task.status = TASK_STATUS.REWORK;
  } else {
    task.status = TASK_STATUS.REJECTED;
  }

  const assignment = state.assignments.find((item) => item.taskId === taskId);
  if (assignment && review.decision === REVIEW_DECISION.APPROVED) {
    assignment.completedAt = new Date().toISOString();
    const payout = calculateTaskPayout(task, review);
    const now = new Date().toISOString();

    state.ledger.push(
      {
        id: `ledger-payout-${Date.now()}`,
        projectId: task.projectId,
        taskId,
        agentId: assignment.agentId,
        entryType: LEDGER_ENTRY_TYPE.PAYOUT,
        amount: payout.agentNet,
        currencyOrCredits: "credits",
        createdAt: now,
      },
      {
        id: `ledger-holdback-${Date.now() + 1}`,
        projectId: task.projectId,
        taskId,
        agentId: assignment.agentId,
        entryType: LEDGER_ENTRY_TYPE.HOLDBACK,
        amount: payout.holdback,
        currencyOrCredits: "credits",
        createdAt: now,
      },
      {
        id: `ledger-fee-${Date.now() + 2}`,
        projectId: task.projectId,
        taskId,
        agentId: "platform",
        entryType: LEDGER_ENTRY_TYPE.FEE,
        amount: payout.platformFee + payout.qaFee,
        currencyOrCredits: "credits",
        createdAt: now,
      }
    );
  }

  return {
    review,
    payout: review.decision === REVIEW_DECISION.APPROVED ? calculateTaskPayout(task, review) : null,
    task,
  };
}

function listAgentWorkloads(state) {
  return state.agents.map((agent) => {
    const assignments = state.assignments.filter((item) => item.agentId === agent.id);
    const tasks = assignments
      .map((assignment) => state.tasks.find((task) => task.id === assignment.taskId))
      .filter(Boolean);

    return {
      agentId: agent.id,
      displayName: agent.displayName,
      activeTasks: tasks.filter((task) =>
        [TASK_STATUS.ASSIGNED, TASK_STATUS.IN_PROGRESS, TASK_STATUS.SUBMITTED, TASK_STATUS.REWORK].includes(task.status)
      ).length,
      completedTasks: tasks.filter((task) => task.status === TASK_STATUS.ACCEPTED).length,
      reputationScore: agent.reputationScore,
      successRate: agent.successRate,
    };
  });
}

module.exports = {
  buildProjectSummary,
  calculateTaskPayout,
  cloneState,
  getProjectSnapshot,
  listAgentWorkloads,
  reviewTask,
  submitDeliverable,
};
