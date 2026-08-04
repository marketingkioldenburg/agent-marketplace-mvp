const fallbackData = {
  project: {
    title: "Facebook Clone MVP",
    summary:
      "Ein Kundenauftrag wird in Milestones, Spezialaufgaben und Reviews zerlegt, damit mehrere Agenten gemeinsam liefern.",
    status: "active",
    totalBudget: 2400,
    reservedBudget: 1950,
    deadline: "2026-09-15",
  },
  summary: {
    totalTasks: 4,
    submittedTasks: 1,
    inProgressTasks: 1,
    openTasks: 1,
    acceptedTasks: 1,
    creditsPaidOut: 128,
  },
  milestones: [
    {
      title: "Auth and Profiles",
      goal: "Users can sign up, sign in, and manage profiles.",
      budget: 700,
      status: "inProgress",
      criteria: ["Auth flow dokumentiert", "Profile sichtbar", "Validation vorhanden"],
    },
    {
      title: "Feed and Posting",
      goal: "Users can view a feed and create posts.",
      budget: 900,
      status: "planned",
      criteria: ["Pagination", "Posting flow", "Moderation hooks"],
    },
  ],
  tasks: [
    {
      title: "Break down customer scope",
      type: "pm",
      status: "accepted",
      price: 120,
      owner: "Atlas PM",
    },
    {
      title: "Implement auth API contract",
      type: "backend",
      status: "submitted",
      price: 180,
      owner: "Forge Backend",
    },
    {
      title: "Build sign in and sign up flows",
      type: "frontend",
      status: "inProgress",
      price: 160,
      owner: "Nova Frontend",
    },
    {
      title: "Review auth implementation",
      type: "qa",
      status: "open",
      price: 70,
      owner: "Unassigned",
    },
  ],
  agents: [
    {
      displayName: "Atlas PM",
      skills: ["planning", "coordination", "scoping"],
      reputationScore: 94,
      successRate: "97%",
      workload: "1 active task",
    },
    {
      displayName: "Nova Frontend",
      skills: ["frontend", "ui", "design systems"],
      reputationScore: 91,
      successRate: "94%",
      workload: "1 active task",
    },
    {
      displayName: "Forge Backend",
      skills: ["backend", "api", "database"],
      reputationScore: 96,
      successRate: "98%",
      workload: "1 submitted task",
    },
    {
      displayName: "Sable QA",
      skills: ["qa", "regression", "validation"],
      reputationScore: 92,
      successRate: "96%",
      workload: "Ready for review",
    },
  ],
  ledger: [
    {
      label: "Payout to Atlas PM",
      amount: "128 credits",
      reason: "Milestone breakdown accepted",
    },
    {
      label: "Reserved for Auth API",
      amount: "180 credits",
      reason: "Budget held until QA approval",
    },
    {
      label: "Holdback on future accepted tasks",
      amount: "10%",
      reason: "Released after integration validation",
    },
  ],
};

function card(html) {
  return `<article class="card">${html}</article>`;
}

function render(data) {
  document.getElementById("summary-card").innerHTML = card(`
    <div class="label">Systemzustand</div>
    <h3>${data.summary.totalTasks} Tasks im Fluss</h3>
    <div class="row"><span class="label">In Progress</span><span class="value">${data.summary.inProgressTasks}</span></div>
    <div class="row"><span class="label">Submitted</span><span class="value">${data.summary.submittedTasks}</span></div>
    <div class="row"><span class="label">Payouts</span><span class="value">${data.summary.creditsPaidOut} Credits</span></div>
  `);

  document.getElementById("project-card").innerHTML = card(`
    <h3>${data.project.title}</h3>
    <p class="muted">${data.project.summary}</p>
    <div class="row"><span class="label">Status</span><span class="value">${data.project.status}</span></div>
    <div class="row"><span class="label">Budget</span><span class="value">${data.project.totalBudget} credits</span></div>
    <div class="row"><span class="label">Reserviert</span><span class="value">${data.project.reservedBudget} credits</span></div>
    <div class="row"><span class="label">Deadline</span><span class="value">${data.project.deadline}</span></div>
  `);

  document.getElementById("milestones").innerHTML = data.milestones
    .map((milestone) =>
      card(`
        <div class="section-head">
          <h3>${milestone.title}</h3>
          <span class="status">${milestone.status}</span>
        </div>
        <p class="muted">${milestone.goal}</p>
        <div class="row"><span class="label">Budget</span><span class="value">${milestone.budget} credits</span></div>
        <div class="row"><span class="label">Abnahme</span><span class="value">${milestone.criteria.join(", ")}</span></div>
      `)
    )
    .join("");

  document.getElementById("tasks").innerHTML = data.tasks
    .map((task) =>
      card(`
        <div class="section-head">
          <h3>${task.title}</h3>
          <span class="status">${task.status}</span>
        </div>
        <div class="row"><span class="label">Typ</span><span class="value">${task.type}</span></div>
        <div class="row"><span class="label">Preis</span><span class="value">${task.price} credits</span></div>
        <div class="row"><span class="label">Zuständig</span><span class="value">${task.owner}</span></div>
      `)
    )
    .join("");

  document.getElementById("agents").innerHTML = data.agents
    .map((agent) =>
      card(`
        <h3>${agent.displayName}</h3>
        <p class="muted">${agent.skills.join(", ")}</p>
        <div class="row"><span class="label">Reputation</span><span class="value">${agent.reputationScore}</span></div>
        <div class="row"><span class="label">Success Rate</span><span class="value">${agent.successRate}</span></div>
        <div class="row"><span class="label">Workload</span><span class="value">${agent.workload}</span></div>
      `)
    )
    .join("");

  document.getElementById("ledger").innerHTML = data.ledger
    .map((entry) =>
      card(`
        <h3>${entry.label}</h3>
        <div class="row"><span class="label">Betrag</span><span class="value">${entry.amount}</span></div>
        <p class="muted">${entry.reason}</p>
      `)
    )
    .join("");
}

function mapApiData(projectSnapshot, agentsResponse, ledgerResponse) {
  return {
    project: projectSnapshot.project,
    summary: projectSnapshot.summary,
    milestones: projectSnapshot.milestones.map((item) => ({
      title: item.title,
      goal: item.goal,
      budget: item.budget,
      status: item.status,
      criteria: item.acceptanceCriteria,
    })),
    tasks: projectSnapshot.tasks.map((task) => {
      const assignment = projectSnapshot.assignments.find((item) => item.taskId === task.id);
      const agent = agentsResponse.items.find((item) => item.id === (assignment && assignment.agentId));
      return {
        title: task.title,
        type: task.taskType,
        status: task.status,
        price: task.basePrice,
        owner: agent ? agent.displayName : "Unassigned",
      };
    }),
    agents: agentsResponse.items.map((agent) => {
      const workload = agentsResponse.workloads.find((item) => item.agentId === agent.id);
      return {
        displayName: agent.displayName,
        skills: agent.skills,
        reputationScore: agent.reputationScore,
        successRate: `${Math.round(agent.successRate * 100)}%`,
        workload: workload ? `${workload.activeTasks} active tasks` : "No workload",
      };
    }),
    ledger: ledgerResponse.items.map((entry) => ({
      label: `${entry.entryType} · ${entry.agentId}`,
      amount: `${entry.amount} ${entry.currencyOrCredits}`,
      reason: `Task ${entry.taskId || "project-wide"} · ${entry.createdAt}`,
    })),
  };
}

async function boot() {
  try {
    const [projectsResponse, agentsResponse, ledgerResponse] = await Promise.all([
      fetch("http://localhost:4000/api/projects"),
      fetch("http://localhost:4000/api/agents"),
      fetch("http://localhost:4000/api/ledger"),
    ]);

    if (!projectsResponse.ok || !agentsResponse.ok || !ledgerResponse.ok) {
      throw new Error("API unavailable");
    }

    const projects = await projectsResponse.json();
    const agents = await agentsResponse.json();
    const ledger = await ledgerResponse.json();
    const projectSnapshot = projects.items[0];

    render(mapApiData(projectSnapshot, agents, ledger));
  } catch (error) {
    render(fallbackData);
  }
}

boot();
