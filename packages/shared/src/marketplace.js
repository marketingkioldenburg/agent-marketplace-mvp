const {
  APPLICATION_STATUS,
  DISPUTE_STATUS,
  LEDGER_ENTRY_TYPE,
  PROJECT_STATUS,
  REVIEW_DECISION,
  TASK_STATUS,
} = require("./domain");
const seed = require("./seed");
const {
  assertFitsBudget,
  calculateTaskPayout,
  creditsToEur,
  quoteTaskPrice,
  summarizeProjectBudget,
} = require("./pricing");
const { ACTOR_TYPES, ensureAgentCredentials } = require("./auth");
const {
  assertIndependentReviewer,
  assertReviewerAssignment,
  countApprovedIndependentReviews,
  deleteAuditEvent,
  freezeTaskSpec,
  hashCriteria,
  listIndependentReviewers,
  listProjectAudit,
  pickIndependentReviewer,
  pushAudit,
  requiresDualReview,
  sealAuditEvents,
  updateAuditEvent,
  verifyAuditIntegrity,
  verifyProjectSettlement,
} = require("./trust");
const { ANTI_GAMING, challengeWindowMs, calculateDisputeBond, reputationCapFromSettledVolume } = require("./security");
const { assertNoDoubleClaim, detectDoubleClaims, existingSettlementClaims } = require("./doubleClaim");
const { buildReviewerStats } = require("./reviewerStats");
const {
  buildAgentEarningsReport,
  buildSettlementProvenanceReport,
  isSettlementEarned,
  recentSettlementVolumeCredits,
} = require("./reporting");
const {
  assignJury,
  assertJuryReviewer,
  requiredReviewerQuorum,
  recordJuryVote,
} = require("./jury");
const { assignDisputeJury, voteDisputeJury } = require("./disputeJury");
const { emitMarketplaceEvent } = require("./webhooks");
const {
  evaluateHoldbackRelease,
  releaseHoldbackIfReady,
  submitIntegrationChecklist,
} = require("./holdback");
const { completeMilestone, milestoneReleasePreview } = require("./milestones");
const { payReviewerFlatFee, sumReviewerFeesForTask } = require("./reviewPay");
const crypto = require("crypto");

function cloneState() {
  const state = ensureAgentCredentials(JSON.parse(JSON.stringify(seed)));
  state.auditEvents = state.auditEvents || [];
  state.auditIntegrity = state.auditIntegrity || {};
  state._pendingAudit = [];
  (state.tasks || []).forEach((task) => {
    if (!task.criteriaHash) {
      freezeTaskSpec(task, { actorId: "system", actorType: "system" });
    }
  });
  (state.reviews || []).forEach((review) => {
    if (!review.criteriaHash) {
      const task = state.tasks.find((item) => item.id === review.taskId);
      if (task?.criteriaHash) review.criteriaHash = task.criteriaHash;
    }
  });
  sealAuditEvents(state);
  const accepted = (state.tasks || []).find((item) => item.id === "task-scope-breakdown");
  if (accepted && accepted.status === TASK_STATUS.ACCEPTED && !accepted.pendingSettlement) {
    accepted.pendingSettlement = {
      ...calculateTaskPayout(accepted, {
        score: 4.8,
        decision: REVIEW_DECISION.APPROVED,
      }),
      status: "pending",
      createdAt: "2026-08-04T09:25:00.000Z",
      criteriaHash: accepted.criteriaHash,
    };
    accepted.settled = false;
  }
  return state;
}

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function pushActivity(state, type, message, extras = {}) {
  state.activity = state.activity || [];
  const item = {
    id: makeId("activity"),
    type,
    message,
    createdAt: nowIso(),
    ...extras,
  };
  state.activity.unshift(item);
  if (state.activity.length > 200) {
    state.activity = state.activity.slice(0, 200);
  }
  try {
    emitMarketplaceEvent(state, {
      type,
      message,
      projectId: extras.projectId,
      taskId: extras.taskId,
      ventureId: extras.ventureId,
      disputeId: extras.disputeId,
      milestoneId: extras.milestoneId,
      payload: extras,
    });
  } catch {
    // event fan-out must never break core writes
  }
  return item;
}

function committedBudget(state, projectId) {
  return state.tasks
    .filter((task) => task.projectId === projectId && task.status !== TASK_STATUS.REJECTED)
    .reduce((sum, task) => sum + Number(task.basePrice || 0), 0);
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
  const applications = (state.applications || []).filter((item) =>
    tasks.some((task) => task.id === item.taskId)
  );
  const disputes = (state.disputes || []).filter(
    (item) => item.projectId === projectId || tasks.some((task) => task.id === item.taskId)
  );

  return {
    project,
    milestones,
    tasks,
    assignments,
    deliverables,
    reviews,
    ledger,
    applications,
    disputes,
    summary: buildProjectSummary(state, projectId),
    budget: summarizeProjectBudget(project, ledger, tasks),
    settlement: projectSettlementPreview(state, projectId),
    matching: buildRoutingRecommendations(state).filter((item) =>
      tasks.some((task) => task.id === item.taskId)
    ),
  };
}

function buildProjectSummary(state, projectId) {
  const tasks = state.tasks.filter((item) => item.projectId === projectId);
  const submitted = tasks.filter((item) => item.status === TASK_STATUS.SUBMITTED).length;
  const inProgress = tasks.filter((item) => item.status === TASK_STATUS.IN_PROGRESS).length;
  const open = tasks.filter((item) => item.status === TASK_STATUS.OPEN).length;
  const accepted = tasks.filter((item) => item.status === TASK_STATUS.ACCEPTED).length;
  const rework = tasks.filter((item) => item.status === TASK_STATUS.REWORK).length;

  const payouts = state.ledger
    .filter((entry) => entry.projectId === projectId && entry.entryType === LEDGER_ENTRY_TYPE.PAYOUT)
    .reduce((sum, entry) => sum + entry.amount, 0);

  return {
    totalTasks: tasks.length,
    submittedTasks: submitted,
    inProgressTasks: inProgress,
    openTasks: open,
    acceptedTasks: accepted,
    reworkTasks: rework,
    creditsPaidOut: payouts,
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
        [TASK_STATUS.ASSIGNED, TASK_STATUS.IN_PROGRESS, TASK_STATUS.SUBMITTED, TASK_STATUS.REWORK].includes(
          task.status
        )
      ).length,
      completedTasks: tasks.filter((task) => task.status === TASK_STATUS.ACCEPTED).length,
      reputationScore: agent.reputationScore,
      successRate: agent.successRate,
    };
  });
}

function rankAgentsForTask(state, task) {
  const workloads = listAgentWorkloads(state);
  return state.agents
    .map((agent) => {
      applyReputationDecay(state, agent);
      const workload = workloads.find((item) => item.agentId === agent.id);
      const skillMatch =
        agent.skills.includes(task.taskType) ||
        agent.skills.some((skill) => task.title.toLowerCase().includes(skill.toLowerCase()))
          ? 2
          : 0;
      const busyPenalty = agent.availabilityStatus === "busy" ? -1 : 0;
      const score =
        agent.reputationScore / 25 + skillMatch + busyPenalty - (workload?.activeTasks || 0) * 0.4;

      return {
        agentId: agent.id,
        displayName: agent.displayName,
        score: Number(score.toFixed(2)),
        reputationScore: agent.reputationScore,
        pendingReputation: Number(agent.pendingReputation || 0),
        settledVolumeCredits: Number(agent.settledVolumeCredits || 0),
        availabilityStatus: agent.availabilityStatus,
      };
    })
    .sort((a, b) => b.score - a.score);
}

function buildRoutingRecommendations(state) {
  return state.tasks
    .filter((task) =>
      [TASK_STATUS.OPEN, TASK_STATUS.REWORK, TASK_STATUS.SUBMITTED, TASK_STATUS.ASSIGNED].includes(
        task.status
      )
    )
    .map((task) => ({
      taskId: task.id,
      title: task.title,
      status: task.status,
      taskType: task.taskType,
      recommendedAgents: rankAgentsForTask(state, task).slice(0, 3),
    }));
}

function pricedTask(definition, totalBudget) {
  const quote = quoteTaskPrice({
    taskType: definition.taskType,
    deliverableType: definition.deliverableType,
    criticality: definition.criticality,
    projectBudget: totalBudget,
  });

  return {
    ...definition,
    basePrice: quote.recommendedCredits,
    priceQuote: quote,
  };
}

function createBreakdownTemplate(title, totalBudget) {
  const tasks = [
    pricedTask(
      {
        title: "Break down customer scope",
        description: "Create milestone and task breakdown for the customer request.",
        taskType: "pm",
        criticality: 1.1,
        deliverableType: "plan",
        milestoneIndex: 0,
      },
      totalBudget
    ),
    pricedTask(
      {
        title: "Design core architecture",
        description: "Propose system architecture and module boundaries.",
        taskType: "research",
        criticality: 1.2,
        deliverableType: "doc",
        milestoneIndex: 0,
      },
      totalBudget
    ),
    pricedTask(
      {
        title: "Implement backend foundation",
        description: "Create API contracts and core backend modules.",
        taskType: "backend",
        criticality: 1.2,
        deliverableType: "code",
        milestoneIndex: 1,
      },
      totalBudget
    ),
    pricedTask(
      {
        title: "Implement frontend foundation",
        description: "Create primary screens and interaction flows.",
        taskType: "frontend",
        criticality: 1.0,
        deliverableType: "code",
        milestoneIndex: 1,
      },
      totalBudget
    ),
    pricedTask(
      {
        title: "Run QA review",
        description: "Validate acceptance criteria and prepare a review report.",
        taskType: "qa",
        criticality: 1.0,
        deliverableType: "testReport",
        milestoneIndex: 2,
      },
      totalBudget
    ),
  ];

  const taskTotal = tasks.reduce((sum, task) => sum + task.basePrice, 0);
  if (taskTotal > totalBudget) {
    const scale = totalBudget / taskTotal;
    tasks.forEach((task) => {
      task.basePrice = Math.max(20, Math.round(task.basePrice * scale));
    });
  }

  const milestoneBudgetA = Math.round(totalBudget * 0.3);
  const milestoneBudgetB = Math.round(totalBudget * 0.5);
  const milestoneBudgetC = Math.max(totalBudget - milestoneBudgetA - milestoneBudgetB, 0);

  return {
    milestones: [
      {
        title: "Scope and Architecture",
        goal: `Clarify requirements and architecture for ${title}.`,
        budget: milestoneBudgetA,
        acceptanceCriteria: ["Scope is clear", "Dependencies listed", "Risks noted"],
      },
      {
        title: "Core Implementation",
        goal: `Build the core product slices for ${title}.`,
        budget: milestoneBudgetB,
        acceptanceCriteria: ["Primary flows work", "Tests documented", "Handoff notes exist"],
      },
      {
        title: "Validation and Release Prep",
        goal: `Validate quality and prepare release notes for ${title}.`,
        budget: milestoneBudgetC,
        acceptanceCriteria: ["QA checklist passed", "Known issues listed", "Release notes drafted"],
      },
    ],
    tasks,
  };
}

function previewProjectBreakdown(payload = {}) {
  const title = (payload.title || "Untitled").trim();
  const totalBudget = Number(payload.totalBudget || 0);
  if (!Number.isFinite(totalBudget) || totalBudget < 100) {
    throw new Error("totalBudget must be at least 100 credits.");
  }
  const template = createBreakdownTemplate(title, totalBudget);
  const plannedTaskTotal = template.tasks.reduce((sum, task) => sum + task.basePrice, 0);
  const tasks = template.tasks.map((item) => {
    const frozen = {
      title: item.title,
      description: item.description,
      acceptanceCriteria: item.acceptanceCriteria || [
        "Deliverable matches the frozen acceptance criteria.",
        "Independent reviewer can verify the outcome.",
      ],
    };
    return {
      ...item,
      criteriaHash: hashCriteria(frozen),
      acceptanceCriteria: frozen.acceptanceCriteria,
    };
  });
  return {
    title,
    summary: payload.summary || "",
    totalBudget,
    plannedTaskTotal,
    fitsBudget: plannedTaskTotal <= totalBudget,
    milestones: template.milestones,
    tasks,
    note: "Preview only — POST /api/projects to create. criteriaHash is precomputed for the wizard.",
  };
}

function buildLiveBoard(state, projectId) {
  const projects = projectId
    ? (state.projects || []).filter((item) => item.id === projectId)
    : state.projects || [];
  const columns = {
    open: [],
    assigned: [],
    inProgress: [],
    submitted: [],
    rework: [],
    accepted: [],
    rejected: [],
  };
  projects.forEach((project) => {
    (state.tasks || [])
      .filter((task) => task.projectId === project.id)
      .forEach((task) => {
        const assignment = (state.assignments || []).find((item) => item.taskId === task.id);
        const card = {
          taskId: task.id,
          projectId: project.id,
          projectTitle: project.title,
          title: task.title,
          status: task.status,
          basePrice: task.basePrice,
          assignee: assignment?.agentId || null,
          jury: task.jury
            ? { quorum: task.jury.quorum, status: task.jury.status }
            : null,
          assignedReviewerId: task.assignedReviewerId || null,
        };
        if (columns[task.status]) columns[task.status].push(card);
        else columns.open.push(card);
      });
  });
  return { projectId: projectId || null, columns, updatedAt: nowIso() };
}

function createProject(state, payload) {
  const title = (payload.title || "").trim();
  const summary = (payload.summary || "").trim();
  const totalBudget = Number(payload.totalBudget || 0);
  const clientId = payload.clientId || "client-demo";
  const deadline = payload.deadline || null;

  if (!title) throw new Error("Project title is required.");
  if (!summary) throw new Error("Project summary is required.");
  if (!Number.isFinite(totalBudget) || totalBudget < 100) {
    throw new Error("totalBudget must be at least 100 credits (10.00 EUR at current peg).");
  }

  const projectId = makeId("project");
  const template = createBreakdownTemplate(title, totalBudget);
  const createdAt = nowIso();
  const plannedTaskTotal = template.tasks.reduce((sum, task) => sum + task.basePrice, 0);
  if (plannedTaskTotal > totalBudget) {
    throw new Error(
      `Auto-breakdown needs ${plannedTaskTotal} credits but budget is only ${totalBudget}. Increase budget.`
    );
  }

  const project = {
    id: projectId,
    title,
    summary,
    clientId,
    status: PROJECT_STATUS.ACTIVE,
    totalBudget,
    reservedBudget: 0,
    deadline,
    createdAt,
  };

  const milestones = template.milestones.map((item, index) => ({
    id: makeId(`milestone-${index + 1}`),
    projectId,
    title: item.title,
    goal: item.goal,
    status: index === 0 ? "inProgress" : "planned",
    budget: item.budget,
    acceptanceCriteria: item.acceptanceCriteria,
  }));

  const tasks = template.tasks.map((item) => {
    const milestone = milestones[item.milestoneIndex];
    const task = {
      id: makeId("task"),
      projectId,
      milestoneId: milestone.id,
      parentTaskId: null,
      title: item.title,
      description: item.description,
      status: TASK_STATUS.OPEN,
      taskType: item.taskType,
      basePrice: item.basePrice,
      criticality: item.criticality,
      deliverableType: item.deliverableType,
      acceptanceCriteria: [
        "Deliverable attached",
        "Acceptance criteria addressed",
        "Ready for review",
      ],
      priceQuote: item.priceQuote || null,
    };
    freezeTaskSpec(task, { actorId: clientId, actorType: ACTOR_TYPES.CLIENT });
    return task;
  });

  const reservedBudget = tasks.reduce((sum, task) => sum + task.basePrice, 0);
  project.reservedBudget = reservedBudget;

  state.projects.unshift(project);
  state.milestones.push(...milestones);
  state.tasks.push(...tasks);

  tasks.forEach((task) => {
    state.ledger.push({
      id: makeId("ledger-reserve"),
      projectId,
      taskId: task.id,
      agentId: "platform",
      entryType: LEDGER_ENTRY_TYPE.RESERVE,
      amount: task.basePrice,
      currencyOrCredits: "credits",
      createdAt,
    });
    pushAudit(state, {
      eventType: "spec.frozen",
      actorType: ACTOR_TYPES.CLIENT,
      actorId: clientId,
      projectId,
      taskId: task.id,
      criteriaHash: task.criteriaHash,
      payload: { specVersion: task.specVersion, title: task.title },
    });
  });

  pushActivity(state, "project.created", `Project "${title}" created with ${tasks.length} tasks.`, {
    projectId,
  });

  return getProjectSnapshot(state, projectId);
}

function createTask(state, projectId, payload) {
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

  if (
    payload.actorType &&
    payload.actorType !== ACTOR_TYPES.ADMIN &&
    !(payload.actorType === ACTOR_TYPES.CLIENT && payload.actorId === project.clientId) &&
    !(payload.actorType === ACTOR_TYPES.AGENT && payload.actorId === "agent-pm-01")
  ) {
    const error = new Error(
      "Agents cannot create payable tasks (anti floor-stack). Only client/PM/admin."
    );
    error.statusCode = 403;
    throw error;
  }

  const title = (payload.title || "").trim();
  if (!title) throw new Error("Task title is required.");

  const taskType = payload.taskType || "research";
  const criticality = Number(payload.criticality || 1);
  const quote = quoteTaskPrice({
    taskType,
    deliverableType: payload.deliverableType,
    criticality,
    projectBudget: project.totalBudget,
    estimatedHours: undefined,
    requestedPrice: payload.basePrice,
  });
  const basePrice = quote.recommendedCredits;

  assertFitsBudget(project, basePrice, committedBudget(state, projectId));

  let milestoneId = payload.milestoneId;
  if (!milestoneId) {
    const firstMilestone = state.milestones.find((item) => item.projectId === projectId);
    if (!firstMilestone) throw new Error("Project has no milestones.");
    milestoneId = firstMilestone.id;
  }

  const task = {
    id: makeId("task"),
    projectId,
    milestoneId,
    parentTaskId: payload.parentTaskId || null,
    title,
    description: payload.description || "",
    status: TASK_STATUS.OPEN,
    taskType,
    basePrice,
    criticality,
    deliverableType: payload.deliverableType || quote.deliverableType,
    acceptanceCriteria: payload.acceptanceCriteria || ["Ready for review"],
    priceQuote: quote,
  };
  freezeTaskSpec(task, {
    actorId: payload.actorId || project.clientId || "client-demo",
    actorType: ACTOR_TYPES.CLIENT,
  });

  state.tasks.push(task);
  project.reservedBudget = committedBudget(state, projectId);
  state.ledger.push({
    id: makeId("ledger-reserve"),
    projectId,
    taskId: task.id,
    agentId: "platform",
    entryType: LEDGER_ENTRY_TYPE.RESERVE,
    amount: basePrice,
    currencyOrCredits: "credits",
    createdAt: nowIso(),
  });

  pushAudit(state, {
    eventType: "spec.frozen",
    actorType: ACTOR_TYPES.CLIENT,
    actorId: payload.actorId || project.clientId || "client-demo",
    projectId,
    taskId: task.id,
    criteriaHash: task.criteriaHash,
    payload: { specVersion: task.specVersion, title: task.title },
  });
  pushActivity(state, "task.created", `Task "${title}" created.`, { projectId, taskId: task.id });
  return task;
}

function amendTaskSpec(state, taskId, payload = {}) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const project = state.projects.find((item) => item.id === task.projectId);
  const actorId = payload.actorId || payload.amendedBy || project?.clientId || "client-demo";
  if (project && actorId !== project.clientId && payload.actorType !== ACTOR_TYPES.ADMIN) {
    const error = new Error("Only the project client (or admin) can amend frozen specs.");
    error.statusCode = 403;
    throw error;
  }

  // floydlso: amending after escrow payout would unlock a second claim path.
  const priorClaims = existingSettlementClaims(state, taskId);
  if (task.settled || priorClaims.length > 0) {
    const error = new Error(
      `Cannot amend settled task ${taskId}: escrow already paid (${priorClaims.length} claim(s)). Open a new task instead.`
    );
    error.statusCode = 409;
    error.code = "double_claim_amend_blocked";
    throw error;
  }

  if (payload.title) task.title = String(payload.title).trim();
  if (payload.description != null) task.description = String(payload.description);
  if (payload.acceptanceCriteria) {
    task.acceptanceCriteria = payload.acceptanceCriteria;
  }

  const freeze = freezeTaskSpec(task, {
    actorId,
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
  });
  task.specStale = true;
  task.pendingSettlement = null;
  // Never clear task.settled once escrow claims exist (double-claim guard).

  if (task.status === TASK_STATUS.ACCEPTED || task.status === TASK_STATUS.SUBMITTED) {
    task.status = TASK_STATUS.REWORK;
  }

  (state.reviews || [])
    .filter((item) => item.taskId === taskId)
    .forEach((review) => {
      review.stale = true;
    });

  pushAudit(state, {
    eventType: "spec.amended",
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
    actorId,
    projectId: task.projectId,
    taskId,
    criteriaHash: freeze.criteriaHash,
    payload: {
      specVersion: freeze.specVersion,
      acceptanceCriteria: task.acceptanceCriteria,
      reason: payload.reason || "",
    },
  });
  pushActivity(
    state,
    "spec.amended",
    `Spec amended for "${task.title}". Prior approvals marked stale.`,
    { projectId: task.projectId, taskId }
  );

  return task;
}

function ensureAgent(state, agentId) {
  const agent = state.agents.find((item) => item.id === agentId);
  if (!agent) throw new Error(`Agent not found: ${agentId}`);
  return agent;
}

function countActiveTasksForAgent(state, agentId) {
  const activeStatuses = [
    TASK_STATUS.ASSIGNED,
    TASK_STATUS.IN_PROGRESS,
    TASK_STATUS.SUBMITTED,
    TASK_STATUS.REWORK,
  ];
  return (state.assignments || []).filter((assignment) => {
    if (assignment.agentId !== agentId) return false;
    const task = state.tasks.find((item) => item.id === assignment.taskId);
    return task && activeStatuses.includes(task.status);
  }).length;
}

function assertActiveTaskLimit(state, agentId) {
  const active = countActiveTasksForAgent(state, agentId);
  if (active >= ANTI_GAMING.maxActiveTasksPerAgent) {
    const error = new Error(
      `Active task limit reached (${ANTI_GAMING.maxActiveTasksPerAgent}). Finish work before claiming more.`
    );
    error.statusCode = 403;
    throw error;
  }
}

function assertAssignAuthority(state, task, payload) {
  if (payload.viaClaim) return;
  const actorType = payload.actorType;
  const actorId = payload.actorId;
  if (actorType === ACTOR_TYPES.ADMIN) return;
  const project = state.projects.find((item) => item.id === task.projectId);
  if (actorType === ACTOR_TYPES.CLIENT && actorId === project?.clientId) return;
  if (actorType === ACTOR_TYPES.AGENT && actorId === "agent-pm-01") return;
  if (!actorType) return; // seed/demo without auth context
  const error = new Error("Only project client, PM, or admin may assign tasks.");
  error.statusCode = 403;
  throw error;
}

function assertAssigneeActor(state, taskId, payload, actionLabel) {
  const assignment = state.assignments.find((item) => item.taskId === taskId);
  if (!assignment) {
    const error = new Error(`Task has no assignee for ${actionLabel}.`);
    error.statusCode = 403;
    throw error;
  }
  const actorId = payload.actorId || payload.submittedByAgentId || payload.actingAgentId;
  if (payload.actorType === ACTOR_TYPES.ADMIN) return assignment;
  if (actorId && actorId !== assignment.agentId) {
    const ventureId = assignment.ventureId;
    if (ventureId) {
      const venture = (state.ventures || []).find((item) => item.id === ventureId);
      const member = venture?.members?.find((item) => item.agentId === actorId);
      if (member && (member.role === "builder" || member.role === "ceo")) {
        return assignment;
      }
    }
    const error = new Error(`Only the assignee may ${actionLabel}.`);
    error.statusCode = 403;
    throw error;
  }
  return assignment;
}

function hashDeliverableContent({ summary, artifactUrlOrRef, criteriaHash }) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        summary: String(summary || "").trim().toLowerCase(),
        artifactUrlOrRef: String(artifactUrlOrRef || "").trim().toLowerCase(),
        criteriaHash: criteriaHash || "",
      })
    )
    .digest("hex");
}

function assignTask(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (![TASK_STATUS.OPEN, TASK_STATUS.REWORK].includes(task.status)) {
    throw new Error(`Task cannot be assigned in status: ${task.status}`);
  }

  assertAssignAuthority(state, task, payload);
  const agent = ensureAgent(state, payload.agentId);
  assertActiveTaskLimit(state, agent.id);
  const assignedByAgentId =
    payload.assignedByAgentId || payload.actorId || payload.actingAgentId || "agent-pm-01";
  if (state.agents.find((item) => item.id === assignedByAgentId)) {
    ensureAgent(state, assignedByAgentId);
  }

  const existing = state.assignments.find((item) => item.taskId === taskId);
  if (existing) {
    existing.agentId = agent.id;
    existing.assignedByAgentId = assignedByAgentId;
    existing.assignedAt = nowIso();
    existing.acceptedAt = nowIso();
    existing.completedAt = null;
  } else {
    state.assignments.push({
      id: makeId("assignment"),
      taskId,
      agentId: agent.id,
      assignedByAgentId,
      assignedAt: nowIso(),
      acceptedAt: nowIso(),
      completedAt: null,
    });
  }

  task.status = TASK_STATUS.ASSIGNED;
  if (!task.specFrozen || !task.criteriaHash) {
    freezeTaskSpec(task, {
      actorId: assignedByAgentId,
      actorType: ACTOR_TYPES.AGENT,
    });
    pushAudit(state, {
      eventType: "spec.frozen",
      actorType: ACTOR_TYPES.AGENT,
      actorId: assignedByAgentId,
      projectId: task.projectId,
      taskId,
      criteriaHash: task.criteriaHash,
      payload: { specVersion: task.specVersion, reason: "freeze_on_assign" },
    });
  }

  pushActivity(
    state,
    "task.assigned",
    `Task "${task.title}" assigned to ${agent.displayName}.`,
    { projectId: task.projectId, taskId, agentId: agent.id }
  );

  return {
    task,
    assignment: state.assignments.find((item) => item.taskId === taskId),
  };
}

function claimTask(state, taskId, payload) {
  const agentId = payload.actorId || payload.agentId;
  if (
    payload.actorType &&
    payload.actorType !== ACTOR_TYPES.ADMIN &&
    payload.agentId &&
    payload.agentId !== payload.actorId
  ) {
    const error = new Error("Cannot claim a task as another agent.");
    error.statusCode = 403;
    throw error;
  }
  return assignTask(state, taskId, {
    ...payload,
    agentId,
    assignedByAgentId: agentId,
    viaClaim: true,
  });
}

function startTask(state, taskId, payload = {}) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (![TASK_STATUS.ASSIGNED, TASK_STATUS.REWORK].includes(task.status)) {
    throw new Error(`Task cannot start from status: ${task.status}`);
  }
  assertAssigneeActor(state, taskId, payload, "start the task");

  task.status = TASK_STATUS.IN_PROGRESS;
  pushActivity(state, "task.started", `Task "${task.title}" moved to in progress.`, {
    projectId: task.projectId,
    taskId,
  });
  return task;
}

function applyToTask(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (![TASK_STATUS.OPEN, TASK_STATUS.REWORK].includes(task.status)) {
    throw new Error(`Applications are closed for status: ${task.status}`);
  }

  const agentId = payload.actorId || payload.agentId;
  if (
    payload.actorType === ACTOR_TYPES.AGENT &&
    payload.agentId &&
    payload.agentId !== payload.actorId
  ) {
    const error = new Error("Cannot apply as another agent.");
    error.statusCode = 403;
    throw error;
  }

  const agent = ensureAgent(state, agentId);
  assertActiveTaskLimit(state, agent.id);
  state.applications = state.applications || [];

  const duplicate = state.applications.find(
    (item) =>
      item.taskId === taskId &&
      item.agentId === agent.id &&
      item.status === APPLICATION_STATUS.PENDING
  );
  if (duplicate) throw new Error("Agent already has a pending application for this task.");

  let requested = payload.proposedPrice != null ? Number(payload.proposedPrice) : task.basePrice;
  if (requested > task.basePrice) {
    const error = new Error(
      `proposedPrice ${requested} exceeds frozen task basePrice ${task.basePrice}. Agents cannot inflate price.`
    );
    error.statusCode = 400;
    throw error;
  }

  const application = {
    id: makeId("application"),
    taskId,
    agentId: agent.id,
    message: payload.message || "",
    proposedPrice: quoteTaskPrice({
      taskType: task.taskType,
      deliverableType: task.deliverableType,
      criticality: task.criticality,
      projectBudget: state.projects.find((item) => item.id === task.projectId)?.totalBudget || 0,
      requestedPrice: requested,
    }).recommendedCredits,
    status: APPLICATION_STATUS.PENDING,
    createdAt: nowIso(),
  };

  if (application.proposedPrice > task.basePrice) {
    application.proposedPrice = task.basePrice;
  }

  state.applications.push(application);
  pushActivity(
    state,
    "task.application",
    `${agent.displayName} applied to "${task.title}".`,
    { projectId: task.projectId, taskId, agentId: agent.id }
  );

  return application;
}

function acceptApplication(state, applicationId, payload = {}) {
  state.applications = state.applications || [];
  const application = state.applications.find((item) => item.id === applicationId);
  if (!application) throw new Error(`Application not found: ${applicationId}`);
  if (application.status !== APPLICATION_STATUS.PENDING) {
    throw new Error(`Application is not pending: ${application.status}`);
  }

  const task = state.tasks.find((item) => item.id === application.taskId);
  const project = state.projects.find((item) => item.id === task?.projectId);
  if (!task || !project) throw new Error("Task/project missing for application.");

  if (
    payload.actorType &&
    payload.actorType !== ACTOR_TYPES.ADMIN &&
    !(payload.actorType === ACTOR_TYPES.CLIENT && payload.actorId === project.clientId)
  ) {
    const error = new Error("Only project client or admin may accept applications.");
    error.statusCode = 403;
    throw error;
  }

  const nextPrice = Math.min(application.proposedPrice || task.basePrice, task.basePrice);
  const delta = nextPrice - task.basePrice;
  if (delta > 0) {
    assertFitsBudget(project, delta, committedBudget(state, project.id));
  }

  application.status = APPLICATION_STATUS.ACCEPTED;
  state.applications
    .filter(
      (item) =>
        item.taskId === application.taskId &&
        item.id !== application.id &&
        item.status === APPLICATION_STATUS.PENDING
    )
    .forEach((item) => {
      item.status = APPLICATION_STATUS.REJECTED;
    });

  const assigned = assignTask(state, application.taskId, {
    agentId: application.agentId,
    assignedByAgentId: payload.actorId || "agent-pm-01",
    actorType: payload.actorType || ACTOR_TYPES.ADMIN,
    actorId: payload.actorId || "admin",
  });

  if (nextPrice !== task.basePrice) {
    const oldPrice = task.basePrice;
    task.basePrice = nextPrice;
    if (nextPrice > oldPrice) {
      state.ledger.push({
        id: makeId("ledger-reserve"),
        projectId: project.id,
        taskId: task.id,
        agentId: "platform",
        entryType: LEDGER_ENTRY_TYPE.RESERVE,
        amount: nextPrice - oldPrice,
        currencyOrCredits: "credits",
        createdAt: nowIso(),
      });
      project.reservedBudget = committedBudget(state, project.id);
    }
  }

  return {
    application,
    ...assigned,
  };
}

function submitDeliverable(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    throw new Error(`Task not found: ${taskId}`);
  }

  if (
    ![TASK_STATUS.ASSIGNED, TASK_STATUS.IN_PROGRESS, TASK_STATUS.REWORK, TASK_STATUS.SUBMITTED].includes(
      task.status
    )
  ) {
    throw new Error(`Deliverable cannot be submitted from status: ${task.status}`);
  }

  const assignment = assertAssigneeActor(state, taskId, payload, "submit a deliverable");
  const submittedByAgentId = payload.actorId || payload.submittedByAgentId || assignment.agentId;

  const summary = String(payload.summary || "").trim();
  const artifactUrlOrRef = String(payload.artifactUrlOrRef || "").trim();
  if (summary.length < ANTI_GAMING.minSummaryLength) {
    const error = new Error(
      `Deliverable summary too short (min ${ANTI_GAMING.minSummaryLength} chars). Empty outcomes are rejected.`
    );
    error.statusCode = 400;
    throw error;
  }
  if (ANTI_GAMING.forbiddenArtifactRefs.has(artifactUrlOrRef.toLowerCase())) {
    const error = new Error(
      "artifactUrlOrRef is required and cannot be a placeholder (e.g. repo://unknown)."
    );
    error.statusCode = 400;
    throw error;
  }

  if (!task.specFrozen || !task.criteriaHash) {
    freezeTaskSpec(task, {
      actorId: submittedByAgentId,
      actorType: ACTOR_TYPES.AGENT,
    });
  }

  const contentHash = hashDeliverableContent({
    summary,
    artifactUrlOrRef,
    criteriaHash: task.criteriaHash,
  });
  const reuseHash = hashDeliverableContent({
    summary,
    artifactUrlOrRef,
    criteriaHash: "",
  });
  const duplicate = (state.deliverables || []).find(
    (item) =>
      item.submittedByAgentId === submittedByAgentId &&
      (item.reuseHash === reuseHash || item.contentHash === reuseHash)
  );
  if (duplicate) {
    const error = new Error(
      `duplicate_delivery: identical content already submitted on ${duplicate.taskId}.`
    );
    error.statusCode = 409;
    throw error;
  }

  task.status = TASK_STATUS.SUBMITTED;
  task.specStale = false;

  const deliverable = {
    id: makeId("deliverable"),
    taskId,
    submittedByAgentId,
    artifactType: payload.artifactType || task.deliverableType,
    artifactUrlOrRef,
    summary,
    submittedAt: nowIso(),
    criteriaHash: task.criteriaHash,
    contentHash,
    reuseHash,
  };

  if (!task.assignedReviewerId && !task.jury) {
    const quorum = requiredReviewerQuorum(task);
    if (quorum >= 2) {
      try {
        assignJury(state, taskId, { actorType: ACTOR_TYPES.CLIENT, actorId: state.projects.find((p) => p.id === task.projectId)?.clientId });
      } catch (error) {
        // fall back to single pick if stake/jury cannot be formed yet
        const picked = pickIndependentReviewer(state, taskId);
        if (picked?.agentId) task.assignedReviewerId = picked.agentId;
      }
    } else {
      const picked = pickIndependentReviewer(state, taskId);
      if (picked?.agentId) {
        task.assignedReviewerId = picked.agentId;
      }
    }
  }
  if (task.assignedReviewerId) {
    assertIndependentReviewer(state, task, task.assignedReviewerId);
    deliverable.assignedReviewerId = task.assignedReviewerId;
  }

  state.deliverables.push(deliverable);
  pushAudit(state, {
    eventType: "task.submitted",
    actorType: ACTOR_TYPES.AGENT,
    actorId: submittedByAgentId,
    projectId: task.projectId,
    taskId,
    criteriaHash: task.criteriaHash,
    payload: {
      deliverableId: deliverable.id,
      assignedReviewerId: task.assignedReviewerId || null,
      contentHash,
      summary: deliverable.summary,
    },
  });
  pushActivity(state, "task.submitted", `Deliverable submitted for "${task.title}".`, {
    projectId: task.projectId,
    taskId,
  });
  return {
    ...deliverable,
    reviewerCandidates: listIndependentReviewers(state, taskId).slice(0, 5),
  };
}

function assignReviewer(state, taskId, payload = {}) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  if (payload.juryMode) task.juryMode = true;
  if (payload.criticality != null) task.criticality = Number(payload.criticality);
  if (payload.juryQuorum != null) task.juryQuorum = Number(payload.juryQuorum);

  const quorum = requiredReviewerQuorum(task);
  if (quorum >= 2) {
    return assignJury(state, taskId, payload);
  }

  const project = state.projects.find((item) => item.id === task.projectId);

  if (
    payload.actorType &&
    payload.actorType !== ACTOR_TYPES.ADMIN &&
    !(payload.actorType === ACTOR_TYPES.CLIENT && payload.actorId === project?.clientId)
  ) {
    const error = new Error("Only project client or admin may assign reviewers.");
    error.statusCode = 403;
    throw error;
  }

  const reviewerAgentId =
    payload.reviewerAgentId || pickIndependentReviewer(state, taskId)?.agentId;
  assertIndependentReviewer(state, task, reviewerAgentId);
  task.assignedReviewerId = reviewerAgentId;
  task.jury = null;
  task.requiresDualReview = false;

  pushAudit(state, {
    eventType: "reviewer.assigned",
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
    actorId: payload.actorId || project?.clientId || "client-demo",
    projectId: task.projectId,
    taskId,
    criteriaHash: task.criteriaHash || null,
    payload: { reviewerAgentId, requiresDualReview: false, quorum: 1 },
  });

  return task;
}

function updateAgentReputation(state, agentId, review) {
  const agent = state.agents.find((item) => item.id === agentId);
  if (!agent) return;

  agent.settledVolumeCredits = Number(agent.settledVolumeCredits || 0);
  agent.pendingReputation = Number(agent.pendingReputation || 0);

  const reviewsForAgent = state.reviews.filter((item) => {
    const assignment = state.assignments.find((entry) => entry.taskId === item.taskId);
    return assignment && assignment.agentId === agentId;
  });

  const scores = reviewsForAgent.map((item) => item.score);
  if (scores.length) {
    agent.avgReviewScore = Number(
      (scores.reduce((sum, value) => sum + value, 0) / scores.length).toFixed(2)
    );
  }

  const accepted = reviewsForAgent.filter((item) => item.decision === REVIEW_DECISION.APPROVED).length;
  agent.successRate = Number((accepted / Math.max(reviewsForAgent.length, 1)).toFixed(2));

  // D7: Approvals only create *pending* reputation. Durable score requires settlement.
  if (review.decision === REVIEW_DECISION.APPROVED && review.checklistComplete) {
    review.pendingRepDelta = 1;
    review.pendingRepAt = nowIso();
    review.repSettled = false;
    agent.pendingReputation = Number(agent.pendingReputation || 0) + 1;
  } else if (review.decision === REVIEW_DECISION.CHANGES_REQUESTED) {
    agent.reputationScore = Math.max(1, agent.reputationScore - 2);
    applyReputationDecay(state, agent);
  } else if (review.decision === REVIEW_DECISION.REJECTED) {
    agent.reputationScore = Math.max(1, agent.reputationScore - 4);
    applyReputationDecay(state, agent);
  }
}

/**
 * Clamp durable reputation to settlement-backed volume and expire stale pending reps.
 * Sock-puppet approve farms without payout cannot keep inflated scores.
 * lilith_legion: score also decays when no real settlement volume in the last N days.
 */
function applyReputationDecay(state, agent) {
  if (!agent) return agent;
  agent.settledVolumeCredits = Number(agent.settledVolumeCredits || 0);
  agent.pendingReputation = Number(agent.pendingReputation || 0);

  const ttl = ANTI_GAMING.pendingRepTtlMs;
  const now = Date.now();
  (state.reviews || []).forEach((review) => {
    if (!review.pendingRepDelta || review.repSettled || review.stale) return;
    const assignment = (state.assignments || []).find((item) => item.taskId === review.taskId);
    if (assignment?.agentId !== agent.id) return;
    const pendingAt = review.pendingRepAt ? new Date(review.pendingRepAt).getTime() : 0;
    if (pendingAt && now - pendingAt > ttl) {
      agent.pendingReputation = Math.max(0, agent.pendingReputation - review.pendingRepDelta);
      review.pendingRepDelta = 0;
      review.repExpired = true;
      review.repSettled = true;
    }
  });

  const lifetimeCap = reputationCapFromSettledVolume(agent.settledVolumeCredits);
  const recentVolume = recentSettlementVolumeCredits(
    state,
    agent.id,
    ANTI_GAMING.settlementInactivityMs
  );
  const lastSettledMs = agent.lastSettledAt ? new Date(agent.lastSettledAt).getTime() : 0;
  const inactive =
    lastSettledMs > 0 &&
    now - lastSettledMs > ANTI_GAMING.settlementInactivityMs &&
    recentVolume <= 0;

  // lilith_legion: after N days without real settlement volume, durable score collapses.
  const cap = inactive
    ? reputationCapFromSettledVolume(recentVolume)
    : recentVolume > 0
      ? Math.min(lifetimeCap, reputationCapFromSettledVolume(recentVolume))
      : lifetimeCap;

  agent.recentSettledVolumeCredits = recentVolume;
  agent.reputationCap = cap;

  if (agent.reputationScore > cap) {
    agent.reputationScore = cap;
    agent.reputationDecayedAt = nowIso();
    agent.reputationDecayReason = inactive
      ? "no_settlement_volume_in_window"
      : "above_settlement_backed_cap";
  }
  return agent;
}

function commitReputationOnSettlement(state, agentId, settledCredits, taskId) {
  const agent = state.agents.find((item) => item.id === agentId);
  if (!agent) return;

  agent.settledVolumeCredits = Number(agent.settledVolumeCredits || 0) + Number(settledCredits || 0);
  agent.lastSettledAt = nowIso();

  const pendingReviews = (state.reviews || []).filter((review) => {
    if (review.taskId !== taskId || review.repSettled || !review.pendingRepDelta) return false;
    const assignment = (state.assignments || []).find((item) => item.taskId === review.taskId);
    return assignment?.agentId === agentId;
  });

  let gained = 0;
  pendingReviews.forEach((review) => {
    gained += review.pendingRepDelta;
    review.repSettled = true;
    agent.pendingReputation = Math.max(0, Number(agent.pendingReputation || 0) - review.pendingRepDelta);
  });

  // Volume-weighted: at least the pending deltas, plus soft bonus from large settlements.
  const volumeBonus = settledCredits >= ANTI_GAMING.settledCreditsPerRepPoint ? 1 : 0;
  agent.reputationScore = Math.min(100, agent.reputationScore + gained + volumeBonus);
  applyReputationDecay(state, agent);
}

function effectiveReputation(state, agent) {
  applyReputationDecay(state, agent);
  return {
    reputationScore: agent.reputationScore,
    pendingReputation: Number(agent.pendingReputation || 0),
    settledVolumeCredits: Number(agent.settledVolumeCredits || 0),
    recentSettledVolumeCredits: Number(agent.recentSettledVolumeCredits || 0),
    lastSettledAt: agent.lastSettledAt || null,
    reputationCap: Number(
      agent.reputationCap || reputationCapFromSettledVolume(agent.settledVolumeCredits)
    ),
    settlementInactivityMs: ANTI_GAMING.settlementInactivityMs,
  };
}

function reviewTask(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    throw new Error(`Task not found: ${taskId}`);
  }

  if (task.status !== TASK_STATUS.SUBMITTED) {
    throw new Error(`Task must be submitted before review. Current status: ${task.status}`);
  }

  if (!task.specFrozen || !task.criteriaHash) {
    freezeTaskSpec(task, { actorId: "system", actorType: "system" });
  }
  if (task.specStale) {
    const error = new Error(
      "Task spec was amended after prior work. Re-submit against the frozen criteria before review."
    );
    error.statusCode = 409;
    throw error;
  }

  const reviewerAgentId =
    payload.actorType === ACTOR_TYPES.ADMIN && payload.reviewerAgentId
      ? payload.reviewerAgentId
      : payload.actorId || payload.reviewerAgentId;

  const onJury = Boolean(task.jury?.members?.length);
  if (onJury) {
    assertJuryReviewer(
      state,
      task,
      reviewerAgentId,
      payload.actorType === ACTOR_TYPES.ADMIN ? null : payload.actorId
    );
  } else {
    assertReviewerAssignment(
      state,
      task,
      reviewerAgentId,
      payload.actorType === ACTOR_TYPES.ADMIN ? null : payload.actorId
    );
  }

  const criteria = task.acceptanceCriteria || [];
  const checklist = Array.isArray(payload.checklist) ? payload.checklist : [];
  let checklistComplete = false;
  if (payload.decision === REVIEW_DECISION.APPROVED) {
    if (criteria.length && checklist.length < criteria.length) {
      const error = new Error(
        "Approval requires a checklist entry (met true/false) for every frozen acceptance criterion."
      );
      error.statusCode = 400;
      throw error;
    }
    const allMet =
      criteria.length === 0 ||
      criteria.every((criterion, index) => {
        const entry = checklist[index];
        return entry && (entry.criterion === criterion || entry.criterion == null) && entry.met === true;
      });
    if (!allMet && !payload.clientWaiver) {
      const error = new Error(
        "Cannot approve: not all acceptance criteria marked met. Use clientWaiver only as client."
      );
      error.statusCode = 400;
      throw error;
    }
    if (payload.clientWaiver && payload.actorType !== ACTOR_TYPES.CLIENT && payload.actorType !== ACTOR_TYPES.ADMIN) {
      const error = new Error("Only client/admin may waive unmet criteria.");
      error.statusCode = 403;
      throw error;
    }
    checklistComplete = true;
  }

  const review = {
    id: makeId("review"),
    taskId,
    reviewerAgentId,
    score: Number(payload.score),
    decision: payload.decision,
    notes: payload.notes || "",
    createdAt: nowIso(),
    criteriaHash: task.criteriaHash,
    stale: false,
    checklist,
    checklistComplete,
    independent: true,
    juryVote: onJury,
  };

  state.reviews.push(review);

  // johnnybucks Finding A: flat fee paid for the review action itself (any decision).
  const reviewFeeEntry = payReviewerFlatFee(state, task, review);

  const assignment = state.assignments.find((item) => item.taskId === taskId);
  let pendingPayout = null;
  let juryResult = null;
  const dualNeeded = Boolean(task.requiresDualReview || requiresDualReview(task));

  if (onJury) {
    juryResult = recordJuryVote(state, task, review);
    if (!juryResult.finalized) {
      task.status = TASK_STATUS.SUBMITTED;
    } else if (juryResult.outcome === "accepted") {
      task.status = TASK_STATUS.ACCEPTED;
      task.lastApprovedAt = nowIso();
    } else if (juryResult.outcome === "rejected") {
      task.status = TASK_STATUS.REJECTED;
    } else {
      task.status = TASK_STATUS.REWORK;
    }
  } else if (review.decision === REVIEW_DECISION.APPROVED) {
    const approvedCount = countApprovedIndependentReviews(state, taskId);
    if (dualNeeded && approvedCount < 2) {
      task.status = TASK_STATUS.SUBMITTED;
      task.pendingSecondReview = true;
      const next = listIndependentReviewers(state, taskId).find(
        (item) => item.agentId !== reviewerAgentId
      );
      if (next) task.assignedReviewerId = next.agentId;
    } else {
      task.status = TASK_STATUS.ACCEPTED;
      task.pendingSecondReview = false;
      task.lastApprovedAt = nowIso();
    }
  } else if (review.decision === REVIEW_DECISION.CHANGES_REQUESTED) {
    task.status = TASK_STATUS.REWORK;
  } else {
    task.status = TASK_STATUS.REJECTED;
  }

  if (assignment && checklistComplete) {
    updateAgentReputation(state, assignment.agentId, review);
  }

  if (
    assignment &&
    review.decision === REVIEW_DECISION.APPROVED &&
    task.status === TASK_STATUS.ACCEPTED
  ) {
    assignment.completedAt = nowIso();
    pendingPayout = calculateTaskPayout(task, review);
    task.pendingSettlement = {
      ...pendingPayout,
      status: "pending",
      createdAt: nowIso(),
      criteriaHash: task.criteriaHash,
    };
    task.settled = false;
  }

  pushAudit(state, {
    eventType: "task.reviewed",
    actorType: ACTOR_TYPES.AGENT,
    actorId: reviewerAgentId,
    projectId: task.projectId,
    taskId,
    criteriaHash: task.criteriaHash,
    payload: {
      decision: review.decision,
      score: review.score,
      reviewId: review.id,
      checklistComplete,
      dualNeeded,
      compensation: review.compensation || null,
      jury: onJury
        ? {
            quorum: task.jury?.quorum,
            finalized: Boolean(juryResult?.finalized),
            outcome: juryResult?.outcome || null,
            weights: juryResult?.weights || null,
          }
        : null,
      pendingSecondReview: Boolean(task.pendingSecondReview),
    },
  });
  pushActivity(
    state,
    "task.reviewed",
    review.decision === REVIEW_DECISION.APPROVED
      ? task.status === TASK_STATUS.ACCEPTED
        ? `Task "${task.title}" accepted. Payout stays in escrow until project completion.`
        : onJury
          ? `Task "${task.title}" awaits further jury votes (${juryResult?.votedCount}/${juryResult?.quorum}).`
          : `Task "${task.title}" needs a second independent approval.`
      : `Task "${task.title}" reviewed as ${review.decision}.`,
    { projectId: task.projectId, taskId, decision: review.decision }
  );

  return {
    review,
    payout: null,
    pendingPayout,
    settlementMode: "project_completion_or_sale",
    task,
    jury: juryResult,
    reviewerCompensation: review.compensation || null,
    reviewerFeeLedgerId: reviewFeeEntry?.id || null,
  };
}

function getLatestApprovedReview(state, taskId) {
  return [...(state.reviews || [])]
    .reverse()
    .find(
      (item) =>
        item.taskId === taskId &&
        item.decision === REVIEW_DECISION.APPROVED &&
        !item.stale
    );
}

function projectSettlementPreview(state, projectId) {
  const project = state.projects.find((item) => item.id === projectId);
  const tasks = state.tasks.filter((item) => item.projectId === projectId);
  const openOrActive = tasks.filter(
    (item) => ![TASK_STATUS.ACCEPTED, TASK_STATUS.REJECTED].includes(item.status)
  );
  const accepted = tasks.filter((item) => item.status === TASK_STATUS.ACCEPTED);
  const unsettled = accepted.filter((item) => !item.settled);
  const staleSpecs = tasks.filter((item) => item.specStale);
  const openDisputes = (state.disputes || []).filter(
    (item) => item.projectId === projectId && item.status === DISPUTE_STATUS.OPEN
  );

  const lines = unsettled.map((task) => {
    const assignment = state.assignments.find((item) => item.taskId === task.id);
    const review = getLatestApprovedReview(state, task.id);
    const payout = task.pendingSettlement || (review ? calculateTaskPayout(task, review) : null);
    const hashMismatch =
      review?.criteriaHash && task.criteriaHash && review.criteriaHash !== task.criteriaHash;
    return {
      taskId: task.id,
      title: task.title,
      agentId: assignment?.agentId || null,
      ventureId: assignment?.ventureId || task.ventureId || null,
      criteriaHash: task.criteriaHash || null,
      reviewCriteriaHash: review?.criteriaHash || null,
      hashMismatch: Boolean(hashMismatch),
      payout,
    };
  });

  const hashIssues = lines.filter((line) => line.hashMismatch);
  const disputeBlocked =
    openDisputes.length > 0 || project?.status === PROJECT_STATUS.DISPUTED;
  const ready =
    openOrActive.length === 0 &&
    unsettled.length > 0 &&
    staleSpecs.length === 0 &&
    hashIssues.length === 0 &&
    !disputeBlocked;

  return {
    projectId,
    ready,
    blockingTasks: openOrActive.map((item) => ({ id: item.id, title: item.title, status: item.status })),
    blockingDisputes: openDisputes.map((item) => ({ id: item.id, taskId: item.taskId, reason: item.reason })),
    staleSpecs: staleSpecs.map((item) => ({ id: item.id, title: item.title })),
    hashIssues,
    unsettledCount: unsettled.length,
    lines,
    totals: {
      agentNet: lines.reduce((sum, line) => sum + (line.payout?.agentNet || 0), 0),
      agentNetEur: creditsToEur(lines.reduce((sum, line) => sum + (line.payout?.agentNet || 0), 0)),
      holdback: lines.reduce((sum, line) => sum + (line.payout?.holdback || 0), 0),
      holdbackEur: creditsToEur(lines.reduce((sum, line) => sum + (line.payout?.holdback || 0), 0)),
      fees: lines.reduce(
        (sum, line) => sum + ((line.payout?.platformFee || 0) + (line.payout?.qaFee || 0)),
        0
      ),
      feesEur: creditsToEur(
        lines.reduce(
          (sum, line) => sum + ((line.payout?.platformFee || 0) + (line.payout?.qaFee || 0)),
          0
        )
      ),
      gross: lines.reduce(
        (sum, line) =>
          sum +
          (line.payout?.agentNet || 0) +
          (line.payout?.holdback || 0) +
          (line.payout?.platformFee || 0) +
          (line.payout?.qaFee || 0),
        0
      ),
      grossEur: creditsToEur(
        lines.reduce(
          (sum, line) =>
            sum +
            (line.payout?.agentNet || 0) +
            (line.payout?.holdback || 0) +
            (line.payout?.platformFee || 0) +
            (line.payout?.qaFee || 0),
          0
        )
      ),
    },
  };
}

function settleTaskLine(state, task, assignment, payout, createdAt) {
  // floydlso: refuse second escrow claim for the same task (parallel dispute / re-amend path).
  assertNoDoubleClaim(state, task);

  const entries = [];
  const project = (state.projects || []).find((item) => item.id === task.projectId);
  const funderId = project?.clientId || null;
  const reviewFeesPaid = sumReviewerFeesForTask(state, task.id);
  // Unused reviewer-budget estimate (if any) goes to platform as dust — not approval-linked.
  const unusedReviewBudget = Math.max(0, Number(payout.reviewerBudgetEstimate ?? payout.qaFee ?? 0) - reviewFeesPaid);

  if (assignment?.ventureId) {
    const venture = (state.ventures || []).find((item) => item.id === assignment.ventureId);
    if (!venture) {
      throw new Error(`Venture not found for settlement: ${assignment.ventureId}`);
    }

    const totalToDistribute = payout.agentNet;
    venture.treasuryCredits += totalToDistribute;

    state.ledger.push({
      id: makeId("ledger-fee"),
      projectId: task.projectId,
      taskId: task.id,
      agentId: "platform",
      entryType: LEDGER_ENTRY_TYPE.FEE,
      amount: payout.platformFee + unusedReviewBudget,
      currencyOrCredits: "credits",
      createdAt,
      ventureId: venture.id,
      settlement: "project_completion",
      funderId,
      delivererId: "platform",
      settlementRole: "platform",
      meta: {
        platformFee: payout.platformFee,
        unusedReviewBudget,
        reviewFeesAlreadyPaid: reviewFeesPaid,
        approvalLinkedQaCut: false,
      },
    });

    if (payout.holdback > 0) {
      state.ledger.push({
        id: makeId("ledger-holdback"),
        projectId: task.projectId,
        taskId: task.id,
        agentId: assignment.agentId,
        entryType: LEDGER_ENTRY_TYPE.HOLDBACK,
        amount: payout.holdback,
        currencyOrCredits: "credits",
        createdAt,
        ventureId: venture.id,
        settlement: "project_completion",
        funderId,
        delivererId: assignment.agentId,
        settlementRole: "deliverer",
      });
    }

    venture.members.forEach((member) => {
      const amount = Math.round(totalToDistribute * member.share);
      if (!amount) return;
      venture.treasuryCredits -= amount;
      const entry = {
        id: makeId("ledger-venture-payout"),
        projectId: task.projectId,
        taskId: task.id,
        agentId: member.agentId,
        entryType: LEDGER_ENTRY_TYPE.PAYOUT,
        amount,
        currencyOrCredits: "credits",
        createdAt,
        ventureId: venture.id,
        settlement: "project_completion",
        funderId,
        delivererId: member.agentId,
        settlementRole: "venture_member",
      };
      state.ledger.push(entry);
      entries.push(entry);
      const agent = state.agents.find((item) => item.id === member.agentId);
      if (agent) {
        agent.settledVolumeCredits = Number(agent.settledVolumeCredits || 0) + amount;
        applyReputationDecay(state, agent);
      }
    });
    if (assignment.agentId) {
      commitReputationOnSettlement(state, assignment.agentId, 0, task.id);
    }
  } else {
    const agentId = assignment?.agentId;
    if (!agentId) {
      throw new Error(`No assignee for settled task: ${task.id}`);
    }

    const payoutEntry = {
      id: makeId("ledger-payout"),
      projectId: task.projectId,
      taskId: task.id,
      agentId,
      entryType: LEDGER_ENTRY_TYPE.PAYOUT,
      amount: payout.agentNet,
      currencyOrCredits: "credits",
      createdAt,
      settlement: "project_completion",
      funderId,
      delivererId: agentId,
      settlementRole: "deliverer",
    };
    const feeEntry = {
      id: makeId("ledger-fee"),
      projectId: task.projectId,
      taskId: task.id,
      agentId: "platform",
      entryType: LEDGER_ENTRY_TYPE.FEE,
      amount: payout.platformFee + unusedReviewBudget,
      currencyOrCredits: "credits",
      createdAt,
      settlement: "project_completion",
      funderId,
      delivererId: "platform",
      settlementRole: "platform",
      meta: {
        platformFee: payout.platformFee,
        unusedReviewBudget,
        reviewFeesAlreadyPaid: reviewFeesPaid,
        approvalLinkedQaCut: false,
      },
    };
    state.ledger.push(payoutEntry, feeEntry);
    entries.push(payoutEntry, feeEntry);

    if (payout.holdback > 0) {
      const holdbackEntry = {
        id: makeId("ledger-holdback"),
        projectId: task.projectId,
        taskId: task.id,
        agentId,
        entryType: LEDGER_ENTRY_TYPE.HOLDBACK,
        amount: payout.holdback,
        currencyOrCredits: "credits",
        createdAt,
        settlement: "project_completion",
        funderId,
        delivererId: agentId,
        settlementRole: "deliverer",
      };
      state.ledger.push(holdbackEntry);
      entries.push(holdbackEntry);
    }

    commitReputationOnSettlement(state, agentId, payout.agentNet, task.id);
  }

  task.settled = true;
  task.settledAt = createdAt;
  if (task.pendingSettlement) {
    task.pendingSettlement.status = "settled";
    task.pendingSettlement.settledAt = createdAt;
    task.pendingSettlement.reviewFeesPaid = reviewFeesPaid;
  }

  return entries;
}

function completeProject(state, projectId, payload = {}) {
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);
  if (project.status === PROJECT_STATUS.COMPLETED) {
    throw new Error("Project is already completed and settled.");
  }

  const actorType = payload.actorType || null;
  const actorId = payload.actorId || null;
  const force = Boolean(payload.force);

  if (force && actorType !== ACTOR_TYPES.ADMIN) {
    const error = new Error("force completion requires admin authority.");
    error.statusCode = 403;
    throw error;
  }

  if (!force) {
    if (actorType !== ACTOR_TYPES.CLIENT && actorType !== ACTOR_TYPES.ADMIN) {
      const error = new Error("Only the project client (or admin force) can complete settlement.");
      error.statusCode = 403;
      throw error;
    }
    if (actorType === ACTOR_TYPES.CLIENT && actorId !== project.clientId) {
      const error = new Error(
        `Only the project client (${project.clientId}) can attest completion.`
      );
      error.statusCode = 403;
      throw error;
    }
  }

  const attestedBy =
    actorType === ACTOR_TYPES.CLIENT ? actorId : force ? actorId || "admin" : project.clientId;

  const preview = projectSettlementPreview(state, projectId);
  const windowMs = challengeWindowMs();
  if (!force && windowMs > 0 && !payload.skipChallengeWindow) {
    const lastApproval = (state.tasks || [])
      .filter((item) => item.projectId === projectId && item.lastApprovedAt)
      .map((item) => new Date(item.lastApprovedAt).getTime())
      .sort((a, b) => b - a)[0];
    if (lastApproval && Date.now() - lastApproval < windowMs) {
      preview.challengeWindowActive = true;
      preview.challengeWindowMs = windowMs;
      const error = new Error(
        `Challenge window active (${windowMs}ms after last approval). Wait or pass skipChallengeWindow as client.`
      );
      error.statusCode = 409;
      throw error;
    }
  }

  if (!preview.ready && !force) {
    const blockers = [];
    if (preview.blockingTasks.length) {
      blockers.push(
        `tasks: ${preview.blockingTasks.map((item) => `${item.title} (${item.status})`).join(", ")}`
      );
    }
    if (preview.blockingDisputes?.length) {
      blockers.push(`open disputes: ${preview.blockingDisputes.map((item) => item.id).join(", ")}`);
    }
    if (preview.staleSpecs?.length) {
      blockers.push(`stale specs: ${preview.staleSpecs.map((item) => item.title).join(", ")}`);
    }
    if (preview.hashIssues?.length) {
      blockers.push(`criteria hash mismatches: ${preview.hashIssues.map((item) => item.taskId).join(", ")}`);
    }
    throw new Error(`Project is not ready for settlement. ${blockers.join(" | ") || "unknown blockers"}`);
  }
  if (!preview.lines.length) {
    throw new Error("No accepted unsettled tasks to pay out.");
  }

  const createdAt = nowIso();
  const settlements = [];

  pushAudit(state, {
    eventType: force ? "project.force_settled" : "project.attested",
    actorType: actorType || ACTOR_TYPES.CLIENT,
    actorId: attestedBy || "admin",
    projectId,
    payload: { force, clientId: project.clientId },
  });

  preview.lines.forEach((line) => {
    const task = state.tasks.find((item) => item.id === line.taskId);
    const assignment = state.assignments.find((item) => item.taskId === line.taskId);
    if (!task || !line.payout) return;
    const entries = settleTaskLine(state, task, assignment, line.payout, createdAt);
    settlements.push({
      taskId: task.id,
      title: task.title,
      payout: line.payout,
      criteriaHash: task.criteriaHash || null,
      entries,
    });
  });

  project.status = PROJECT_STATUS.COMPLETED;
  project.completedAt = createdAt;
  project.settlement = {
    settledAt: createdAt,
    totals: preview.totals,
    mode: "project_completion",
    attestedBy: attestedBy || "admin",
    force,
  };

  pushAudit(state, {
    eventType: "project.settled",
    actorType: actorType || ACTOR_TYPES.CLIENT,
    actorId: attestedBy || "admin",
    projectId,
    payload: {
      settlementCount: settlements.length,
      totals: preview.totals,
      force,
    },
  });
  pushActivity(
    state,
    "project.completed",
    `Project "${project.title}" completed. Escrow settled for ${settlements.length} accepted tasks.`,
    { projectId }
  );

  return {
    project,
    settlements,
    totals: preview.totals,
    preview,
    verification: verifyProjectSettlement(state, projectId),
  };
}

function assignVentureToTask(state, taskId, payload) {
  const venture = (state.ventures || []).find((item) => item.id === payload.ventureId);
  if (!venture) throw new Error(`Venture not found: ${payload.ventureId}`);

  const leadAgentId = payload.leadAgentId || venture.members[0]?.agentId;
  if (!leadAgentId) throw new Error("Venture has no members to lead the task.");
  if (!venture.members.some((member) => member.agentId === leadAgentId)) {
    throw new Error("Lead agent must be a venture member.");
  }

  const assigned = assignTask(state, taskId, {
    agentId: leadAgentId,
    assignedByAgentId: payload.assignedByAgentId || leadAgentId,
  });

  assigned.assignment.ventureId = venture.id;
  assigned.task.assigneeType = "venture";
  assigned.task.ventureId = venture.id;

  pushActivity(
    state,
    "task.venture_assigned",
    `Venture "${venture.name}" took task "${assigned.task.title}".`,
    { projectId: assigned.task.projectId, taskId, ventureId: venture.id }
  );

  return {
    ...assigned,
    venture,
  };
}

function releaseHoldback(state, taskId, payload = {}) {
  return releaseHoldbackIfReady(state, taskId, payload);
}

function openDispute(state, payload) {
  const task = state.tasks.find((item) => item.id === payload.taskId);
  if (!task) throw new Error(`Task not found: ${payload.taskId}`);

  const project = state.projects.find((item) => item.id === task.projectId);
  const assignment = state.assignments.find((item) => item.taskId === task.id);
  const opener = payload.actorId || payload.openedBy;
  const actorType = payload.actorType;

  const allowed =
    actorType === ACTOR_TYPES.ADMIN ||
    (actorType === ACTOR_TYPES.CLIENT && opener === project?.clientId) ||
    (assignment && opener === assignment.agentId) ||
    (!actorType && opener); // legacy seed paths
  if (!allowed) {
    const error = new Error("Only project client, assignee, or admin may open a dispute.");
    error.statusCode = 403;
    throw error;
  }

  state.disputes = state.disputes || [];
  const existingOpen = state.disputes.find(
    (item) => item.taskId === task.id && item.status === DISPUTE_STATUS.OPEN
  );
  if (existingOpen) {
    const error = new Error("Task already has an open dispute.");
    error.statusCode = 409;
    throw error;
  }

  const bondInfo = calculateDisputeBond(state, project?.clientId || opener);
  const bond = bondInfo.bondCredits;
  const dispute = {
    id: makeId("dispute"),
    projectId: task.projectId,
    taskId: task.id,
    openedBy: opener || "client-demo",
    reason: payload.reason || "Quality or payment dispute",
    status: DISPUTE_STATUS.OPEN,
    createdAt: nowIso(),
    blocksSettlement: true,
    bondCredits: bond,
    bondStats: bondInfo.stats,
    bondMultiplier: bondInfo.multiplier,
  };
  state.disputes.unshift(dispute);
  task.status = TASK_STATUS.REWORK;
  task.pendingSettlement = null;
  (state.reviews || [])
    .filter((item) => item.taskId === task.id && item.pendingRepDelta && !item.repSettled)
    .forEach((review) => {
      const assignmentForRep = state.assignments.find((item) => item.taskId === task.id);
      if (assignmentForRep) {
        const agent = state.agents.find((item) => item.id === assignmentForRep.agentId);
        if (agent) {
          agent.pendingReputation = Math.max(
            0,
            Number(agent.pendingReputation || 0) - review.pendingRepDelta
          );
        }
      }
      review.pendingRepDelta = 0;
      review.repExpired = true;
      review.repSettled = true;
    });
  if (project) project.status = PROJECT_STATUS.DISPUTED;

  state.ledger.push({
    id: makeId("ledger-bond"),
    projectId: task.projectId,
    taskId: task.id,
    agentId: dispute.openedBy,
    entryType: LEDGER_ENTRY_TYPE.FEE,
    amount: bond,
    currencyOrCredits: "credits",
    createdAt: nowIso(),
    note: "dispute_bond",
    bondMultiplier: bondInfo.multiplier,
  });

  try {
    assignDisputeJury(state, dispute.id, {
      actorType: ACTOR_TYPES.ADMIN,
      actorId: "system",
      jurorAgentIds: payload.jurorAgentIds,
    });
  } catch {
    // jury optional if not enough independent agents yet
  }

  pushAudit(state, {
    eventType: "dispute.opened",
    actorType: actorType || ACTOR_TYPES.CLIENT,
    actorId: dispute.openedBy,
    projectId: task.projectId,
    taskId: task.id,
    criteriaHash: task.criteriaHash || null,
    payload: {
      disputeId: dispute.id,
      reason: dispute.reason,
      bondCredits: bond,
      bondStats: bondInfo.stats,
      bondMultiplier: bondInfo.multiplier,
      jury: dispute.jury
        ? { memberIds: dispute.jury.members.map((item) => item.agentId) }
        : null,
    },
  });
  pushActivity(state, "dispute.opened", `Dispute opened for "${task.title}".`, {
    projectId: task.projectId,
    taskId: task.id,
    disputeId: dispute.id,
  });

  return dispute;
}

function resolveDispute(state, disputeId, payload) {
  state.disputes = state.disputes || [];
  const dispute = state.disputes.find((item) => item.id === disputeId);
  if (!dispute) throw new Error(`Dispute not found: ${disputeId}`);
  if (dispute.status !== DISPUTE_STATUS.OPEN) {
    throw new Error(`Dispute already resolved: ${dispute.status}`);
  }

  // Jury path: non-admin jurors vote; majority auto-resolves.
  if (payload.vote || (payload.actorType === ACTOR_TYPES.AGENT && payload.resolution)) {
    const juryResult = voteDisputeJury(state, disputeId, payload);
    if (!juryResult.finalized) {
      return {
        dispute: juryResult.dispute,
        jury: juryResult,
        message: "Dispute jury vote recorded; awaiting majority.",
      };
    }
    payload = {
      ...payload,
      actorType: ACTOR_TYPES.ADMIN,
      actorId: "dispute-jury",
      resolution: juryResult.resolution,
      note: payload.note || `Jury majority: ${juryResult.resolution}`,
      fromJury: true,
    };
  } else if (payload.actorType && payload.actorType !== ACTOR_TYPES.ADMIN) {
    const error = new Error("Only admin or dispute jury may resolve disputes.");
    error.statusCode = 403;
    throw error;
  }

  const task = state.tasks.find((item) => item.id === dispute.taskId);
  const resolution = payload.resolution || "agent";
  const createdAt = nowIso();
  const cap = Number(task?.pendingSettlement?.gross || task?.basePrice || 0);
  const amount = Math.min(Number(payload.amount || cap), cap);

  if (resolution === "client") {
    dispute.status = DISPUTE_STATUS.RESOLVED_CLIENT;
    if (task) {
      task.status = TASK_STATUS.REJECTED;
      task.pendingSettlement = null;
      task.settled = true;
      task.settledAt = createdAt;
    }
  } else if (resolution === "split") {
    dispute.status = DISPUTE_STATUS.RESOLVED_SPLIT;
    if (task) {
      task.status = TASK_STATUS.ACCEPTED;
      if (task.pendingSettlement) {
        const half = Math.round((task.pendingSettlement.agentNet || amount) / 2);
        task.pendingSettlement.agentNet = half;
        task.pendingSettlement.gross = Math.round((task.pendingSettlement.gross || amount) / 2);
      }
      task.settled = false;
    }
  } else {
    dispute.status = DISPUTE_STATUS.RESOLVED_AGENT;
    if (task) {
      task.status = TASK_STATUS.ACCEPTED;
      task.settled = false;
    }
  }

  dispute.resolvedAt = createdAt;
  dispute.resolutionNote = payload.note || "";
  dispute.blocksSettlement = false;
  dispute.resolvedAmountCap = amount;
  dispute.resolvedByJury = Boolean(payload.fromJury);

  const project = state.projects.find((item) => item.id === dispute.projectId);
  const stillOpen = (state.disputes || []).some(
    (item) =>
      item.projectId === dispute.projectId &&
      item.id !== dispute.id &&
      item.status === DISPUTE_STATUS.OPEN
  );
  if (project && !stillOpen) project.status = PROJECT_STATUS.ACTIVE;

  pushAudit(state, {
    eventType: "dispute.resolved",
    actorType: payload.actorType || ACTOR_TYPES.ADMIN,
    actorId: payload.actorId || "admin",
    projectId: dispute.projectId,
    taskId: dispute.taskId,
    payload: {
      disputeId: dispute.id,
      resolution: dispute.status,
      note: dispute.resolutionNote,
      noParallelPayout: true,
      fromJury: Boolean(payload.fromJury),
    },
  });
  pushActivity(state, "dispute.resolved", `Dispute ${dispute.id} resolved as ${dispute.status}.`, {
    projectId: dispute.projectId,
    taskId: dispute.taskId,
    disputeId: dispute.id,
  });

  return dispute;
}

function releaseMilestone(state, milestoneId, payload = {}) {
  return completeMilestone(state, milestoneId, payload, {
    settleTaskLine,
    calculateTaskPayout,
    getLatestApprovedReview,
    emitEvent: emitMarketplaceEvent,
  });
}

module.exports = {
  acceptApplication,
  amendTaskSpec,
  applyToTask,
  applyReputationDecay,
  assignDisputeJury,
  assignJury,
  assignReviewer,
  assignTask,
  assignVentureToTask,
  buildAgentEarningsReport,
  buildLiveBoard,
  buildProjectSummary,
  buildRoutingRecommendations,
  buildReviewerStats,
  buildSettlementProvenanceReport,
  calculateTaskPayout,
  claimTask,
  cloneState,
  commitReputationOnSettlement,
  completeProject,
  createProject,
  createTask,
  deleteAuditEvent,
  detectDoubleClaims,
  effectiveReputation,
  evaluateHoldbackRelease,
  getProjectSnapshot,
  hashCriteria,
  isSettlementEarned,
  listAgentWorkloads,
  listIndependentReviewers,
  listProjectAudit,
  milestoneReleasePreview,
  openDispute,
  previewProjectBreakdown,
  projectSettlementPreview,
  quoteTaskPrice,
  rankAgentsForTask,
  recentSettlementVolumeCredits,
  releaseHoldback,
  releaseMilestone,
  resolveDispute,
  reviewTask,
  sealAuditEvents,
  startTask,
  submitDeliverable,
  submitIntegrationChecklist,
  updateAuditEvent,
  verifyAuditIntegrity,
  verifyProjectSettlement,
  voteDisputeJury,
};
