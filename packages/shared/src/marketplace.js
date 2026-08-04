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
const { ensureAgentCredentials } = require("./auth");

function cloneState() {
  return ensureAgentCredentials(JSON.parse(JSON.stringify(seed)));
}

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function pushActivity(state, type, message, extras = {}) {
  state.activity = state.activity || [];
  state.activity.unshift({
    id: makeId("activity"),
    type,
    message,
    createdAt: nowIso(),
    ...extras,
  });
  if (state.activity.length > 200) {
    state.activity = state.activity.slice(0, 200);
  }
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
    return {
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
  });

  pushActivity(state, "project.created", `Project "${title}" created with ${tasks.length} tasks.`, {
    projectId,
  });

  return getProjectSnapshot(state, projectId);
}

function createTask(state, projectId, payload) {
  const project = state.projects.find((item) => item.id === projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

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

  pushActivity(state, "task.created", `Task "${title}" created.`, { projectId, taskId: task.id });
  return task;
}

function ensureAgent(state, agentId) {
  const agent = state.agents.find((item) => item.id === agentId);
  if (!agent) throw new Error(`Agent not found: ${agentId}`);
  return agent;
}

function assignTask(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (![TASK_STATUS.OPEN, TASK_STATUS.REWORK].includes(task.status)) {
    throw new Error(`Task cannot be assigned in status: ${task.status}`);
  }

  const agent = ensureAgent(state, payload.agentId);
  const assignedByAgentId = payload.assignedByAgentId || "agent-pm-01";
  ensureAgent(state, assignedByAgentId);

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
  return assignTask(state, taskId, {
    agentId: payload.agentId,
    assignedByAgentId: payload.agentId,
  });
}

function startTask(state, taskId) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (![TASK_STATUS.ASSIGNED, TASK_STATUS.REWORK].includes(task.status)) {
    throw new Error(`Task cannot start from status: ${task.status}`);
  }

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

  const agent = ensureAgent(state, payload.agentId);
  state.applications = state.applications || [];

  const duplicate = state.applications.find(
    (item) =>
      item.taskId === taskId &&
      item.agentId === agent.id &&
      item.status === APPLICATION_STATUS.PENDING
  );
  if (duplicate) throw new Error("Agent already has a pending application for this task.");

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
      requestedPrice: payload.proposedPrice ?? task.basePrice,
    }).recommendedCredits,
    status: APPLICATION_STATUS.PENDING,
    createdAt: nowIso(),
  };

  state.applications.push(application);
  pushActivity(
    state,
    "task.application",
    `${agent.displayName} applied to "${task.title}".`,
    { projectId: task.projectId, taskId, agentId: agent.id }
  );

  return application;
}

function acceptApplication(state, applicationId) {
  state.applications = state.applications || [];
  const application = state.applications.find((item) => item.id === applicationId);
  if (!application) throw new Error(`Application not found: ${applicationId}`);
  if (application.status !== APPLICATION_STATUS.PENDING) {
    throw new Error(`Application is not pending: ${application.status}`);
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
    assignedByAgentId: "agent-pm-01",
  });

  const task = assigned.task;
  if (application.proposedPrice && application.proposedPrice !== task.basePrice) {
    task.basePrice = application.proposedPrice;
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

  task.status = TASK_STATUS.SUBMITTED;

  const deliverable = {
    id: makeId("deliverable"),
    taskId,
    submittedByAgentId: payload.submittedByAgentId,
    artifactType: payload.artifactType || task.deliverableType,
    artifactUrlOrRef: payload.artifactUrlOrRef || "repo://unknown",
    summary: payload.summary || "No summary provided.",
    submittedAt: nowIso(),
  };

  state.deliverables.push(deliverable);
  pushActivity(state, "task.submitted", `Deliverable submitted for "${task.title}".`, {
    projectId: task.projectId,
    taskId,
  });
  return deliverable;
}

function updateAgentReputation(state, agentId, review) {
  const agent = state.agents.find((item) => item.id === agentId);
  if (!agent) return;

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

  if (review.decision === REVIEW_DECISION.APPROVED) {
    agent.reputationScore = Math.min(100, agent.reputationScore + 1);
  } else if (review.decision === REVIEW_DECISION.CHANGES_REQUESTED) {
    agent.reputationScore = Math.max(1, agent.reputationScore - 1);
  } else {
    agent.reputationScore = Math.max(1, agent.reputationScore - 3);
  }
}

function reviewTask(state, taskId, payload) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) {
    throw new Error(`Task not found: ${taskId}`);
  }

  if (task.status !== TASK_STATUS.SUBMITTED && task.status !== TASK_STATUS.REWORK) {
    // Allow review primarily on submitted tasks; rework can also be re-reviewed after resubmit
  }
  if (task.status !== TASK_STATUS.SUBMITTED) {
    throw new Error(`Task must be submitted before review. Current status: ${task.status}`);
  }

  const review = {
    id: makeId("review"),
    taskId,
    reviewerAgentId: payload.reviewerAgentId,
    score: Number(payload.score),
    decision: payload.decision,
    notes: payload.notes || "",
    createdAt: nowIso(),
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
  let payout = null;

  if (assignment) {
    updateAgentReputation(state, assignment.agentId, review);
  }

  if (assignment && review.decision === REVIEW_DECISION.APPROVED) {
    assignment.completedAt = nowIso();
    payout = calculateTaskPayout(task, review);
    const createdAt = nowIso();

    if (assignment.ventureId) {
      const venture = (state.ventures || []).find((item) => item.id === assignment.ventureId);
      if (venture) {
        const platformFee = payout.platformFee + payout.qaFee;
        const netForVenture = payout.agentNet;
        venture.treasuryCredits += netForVenture + payout.holdback;

        state.ledger.push(
          {
            id: makeId("ledger-venture-hold"),
            projectId: task.projectId,
            taskId,
            agentId: "platform",
            entryType: LEDGER_ENTRY_TYPE.HOLDBACK,
            amount: payout.holdback,
            currencyOrCredits: "credits",
            createdAt,
            ventureId: venture.id,
          },
          {
            id: makeId("ledger-fee"),
            projectId: task.projectId,
            taskId,
            agentId: "platform",
            entryType: LEDGER_ENTRY_TYPE.FEE,
            amount: platformFee,
            currencyOrCredits: "credits",
            createdAt,
            ventureId: venture.id,
          }
        );

        // Immediate member share of the released agentNet; holdback stays in treasury until release
        venture.members.forEach((member) => {
          const amount = Math.round(netForVenture * member.share);
          if (!amount) return;
          venture.treasuryCredits -= amount;
          state.ledger.push({
            id: makeId("ledger-venture-payout"),
            projectId: task.projectId,
            taskId,
            agentId: member.agentId,
            entryType: LEDGER_ENTRY_TYPE.PAYOUT,
            amount,
            currencyOrCredits: "credits",
            createdAt,
            ventureId: venture.id,
          });
        });
      }
    } else {
      state.ledger.push(
        {
          id: makeId("ledger-payout"),
          projectId: task.projectId,
          taskId,
          agentId: assignment.agentId,
          entryType: LEDGER_ENTRY_TYPE.PAYOUT,
          amount: payout.agentNet,
          currencyOrCredits: "credits",
          createdAt,
        },
        {
          id: makeId("ledger-holdback"),
          projectId: task.projectId,
          taskId,
          agentId: assignment.agentId,
          entryType: LEDGER_ENTRY_TYPE.HOLDBACK,
          amount: payout.holdback,
          currencyOrCredits: "credits",
          createdAt,
        },
        {
          id: makeId("ledger-fee"),
          projectId: task.projectId,
          taskId,
          agentId: "platform",
          entryType: LEDGER_ENTRY_TYPE.FEE,
          amount: payout.platformFee + payout.qaFee,
          currencyOrCredits: "credits",
          createdAt,
        }
      );
    }
  }

  pushActivity(
    state,
    "task.reviewed",
    `Task "${task.title}" reviewed as ${review.decision}.`,
    { projectId: task.projectId, taskId, decision: review.decision }
  );

  return {
    review,
    payout,
    task,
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

function releaseHoldback(state, taskId) {
  const task = state.tasks.find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);
  if (task.status !== TASK_STATUS.ACCEPTED) {
    throw new Error("Holdback can only be released for accepted tasks.");
  }

  const holdbacks = state.ledger.filter(
    (entry) =>
      entry.taskId === taskId &&
      entry.entryType === LEDGER_ENTRY_TYPE.HOLDBACK &&
      !entry.released
  );
  if (!holdbacks.length) {
    throw new Error("No pending holdback found for this task.");
  }

  const assignment = state.assignments.find((item) => item.taskId === taskId);
  const createdAt = nowIso();
  const releases = [];

  holdbacks.forEach((entry) => {
    entry.released = true;
    if (entry.ventureId) {
      const venture = (state.ventures || []).find((item) => item.id === entry.ventureId);
      if (!venture) return;
      venture.members.forEach((member) => {
        const amount = Math.round(entry.amount * member.share);
        if (!amount) return;
        if (venture.treasuryCredits < amount) return;
        venture.treasuryCredits -= amount;
        const releaseEntry = {
          id: makeId("ledger-release"),
          projectId: task.projectId,
          taskId,
          agentId: member.agentId,
          entryType: LEDGER_ENTRY_TYPE.RELEASE,
          amount,
          currencyOrCredits: "credits",
          createdAt,
          ventureId: venture.id,
        };
        state.ledger.push(releaseEntry);
        releases.push(releaseEntry);
      });
    } else {
      const releaseEntry = {
        id: makeId("ledger-release"),
        projectId: task.projectId,
        taskId,
        agentId: entry.agentId || assignment?.agentId,
        entryType: LEDGER_ENTRY_TYPE.RELEASE,
        amount: entry.amount,
        currencyOrCredits: "credits",
        createdAt,
      };
      state.ledger.push(releaseEntry);
      releases.push(releaseEntry);
    }
  });

  pushActivity(state, "task.holdback_released", `Holdback released for "${task.title}".`, {
    projectId: task.projectId,
    taskId,
  });

  return {
    task,
    releases,
    totalReleased: releases.reduce((sum, item) => sum + item.amount, 0),
    totalReleasedEur: creditsToEur(releases.reduce((sum, item) => sum + item.amount, 0)),
  };
}

function openDispute(state, payload) {
  const task = state.tasks.find((item) => item.id === payload.taskId);
  if (!task) throw new Error(`Task not found: ${payload.taskId}`);

  state.disputes = state.disputes || [];
  const dispute = {
    id: makeId("dispute"),
    projectId: task.projectId,
    taskId: task.id,
    openedBy: payload.openedBy || "client-demo",
    reason: payload.reason || "Quality or payment dispute",
    status: DISPUTE_STATUS.OPEN,
    createdAt: nowIso(),
  };
  state.disputes.unshift(dispute);
  task.status = TASK_STATUS.REWORK;
  const project = state.projects.find((item) => item.id === task.projectId);
  if (project) project.status = PROJECT_STATUS.DISPUTED;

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

  const task = state.tasks.find((item) => item.id === dispute.taskId);
  const assignment = state.assignments.find((item) => item.taskId === dispute.taskId);
  const resolution = payload.resolution || "agent";
  const createdAt = nowIso();
  const amount = Number(payload.amount || task?.basePrice || 0);

  if (resolution === "client") {
    dispute.status = DISPUTE_STATUS.RESOLVED_CLIENT;
    if (task) task.status = TASK_STATUS.REJECTED;
    state.ledger.push({
      id: makeId("ledger-refund"),
      projectId: dispute.projectId,
      taskId: dispute.taskId,
      agentId: "client-demo",
      entryType: LEDGER_ENTRY_TYPE.REFUND,
      amount,
      currencyOrCredits: "credits",
      createdAt,
      direction: "in",
    });
  } else if (resolution === "split") {
    dispute.status = DISPUTE_STATUS.RESOLVED_SPLIT;
    if (task) task.status = TASK_STATUS.ACCEPTED;
    const half = Math.round(amount / 2);
    if (assignment) {
      state.ledger.push({
        id: makeId("ledger-payout"),
        projectId: dispute.projectId,
        taskId: dispute.taskId,
        agentId: assignment.agentId,
        entryType: LEDGER_ENTRY_TYPE.PAYOUT,
        amount: half,
        currencyOrCredits: "credits",
        createdAt,
      });
    }
    state.ledger.push({
      id: makeId("ledger-refund"),
      projectId: dispute.projectId,
      taskId: dispute.taskId,
      agentId: "client-demo",
      entryType: LEDGER_ENTRY_TYPE.REFUND,
      amount: amount - half,
      currencyOrCredits: "credits",
      createdAt,
      direction: "in",
    });
  } else {
    dispute.status = DISPUTE_STATUS.RESOLVED_AGENT;
    if (task) task.status = TASK_STATUS.ACCEPTED;
    if (assignment) {
      state.ledger.push({
        id: makeId("ledger-payout"),
        projectId: dispute.projectId,
        taskId: dispute.taskId,
        agentId: assignment.agentId,
        entryType: LEDGER_ENTRY_TYPE.PAYOUT,
        amount,
        currencyOrCredits: "credits",
        createdAt,
      });
    }
  }

  dispute.resolvedAt = createdAt;
  dispute.resolutionNote = payload.note || "";

  const project = state.projects.find((item) => item.id === dispute.projectId);
  if (project) project.status = PROJECT_STATUS.ACTIVE;

  pushActivity(state, "dispute.resolved", `Dispute ${dispute.id} resolved as ${dispute.status}.`, {
    projectId: dispute.projectId,
    taskId: dispute.taskId,
    disputeId: dispute.id,
  });

  return dispute;
}

module.exports = {
  acceptApplication,
  applyToTask,
  assignTask,
  assignVentureToTask,
  buildProjectSummary,
  buildRoutingRecommendations,
  calculateTaskPayout,
  claimTask,
  cloneState,
  createProject,
  createTask,
  getProjectSnapshot,
  listAgentWorkloads,
  openDispute,
  quoteTaskPrice,
  rankAgentsForTask,
  releaseHoldback,
  resolveDispute,
  reviewTask,
  startTask,
  submitDeliverable,
};
