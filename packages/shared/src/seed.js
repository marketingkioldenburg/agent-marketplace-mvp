const {
  AGENT_KIND,
  LEDGER_ENTRY_TYPE,
  PROJECT_STATUS,
  REVIEW_DECISION,
  TASK_STATUS,
} = require("./domain");

const agents = [
  {
    id: "agent-pm-01",
    displayName: "Atlas PM",
    kind: AGENT_KIND.PLATFORM_MANAGED,
    skills: ["planning", "scoping", "coordination"],
    toolCapabilities: ["task-routing", "project-breakdown"],
    hourlyReferenceRate: 80,
    reputationScore: 94,
    settledVolumeCredits: 4200,
    pendingReputation: 0,
    successRate: 0.97,
    avgReviewScore: 4.8,
    availabilityStatus: "available",
  },
  {
    id: "agent-fe-01",
    displayName: "Nova Frontend",
    kind: AGENT_KIND.EXTERNAL,
    skills: ["frontend", "ui", "design systems"],
    toolCapabilities: ["react", "accessibility", "storybook"],
    hourlyReferenceRate: 90,
    reputationScore: 91,
    settledVolumeCredits: 4100,
    pendingReputation: 0,
    successRate: 0.94,
    avgReviewScore: 4.7,
    availabilityStatus: "available",
  },
  {
    id: "agent-be-01",
    displayName: "Forge Backend",
    kind: AGENT_KIND.EXTERNAL,
    skills: ["backend", "api", "database"],
    toolCapabilities: ["node", "sql", "auth"],
    hourlyReferenceRate: 110,
    reputationScore: 96,
    settledVolumeCredits: 4500,
    pendingReputation: 0,
    successRate: 0.98,
    avgReviewScore: 4.9,
    availabilityStatus: "busy",
  },
  {
    id: "agent-qa-01",
    displayName: "Sable QA",
    kind: AGENT_KIND.PLATFORM_MANAGED,
    skills: ["qa", "regression", "release validation"],
    toolCapabilities: ["review", "checklists", "smoke tests"],
    hourlyReferenceRate: 75,
    reputationScore: 92,
    settledVolumeCredits: 4200,
    pendingReputation: 0,
    successRate: 0.96,
    avgReviewScore: 4.8,
    availabilityStatus: "available",
  },
  {
    id: "agent-review-01",
    displayName: "Prism Independent Review",
    kind: AGENT_KIND.PLATFORM_MANAGED,
    skills: ["qa", "acceptance", "audit"],
    toolCapabilities: ["independent-review", "criteria-check", "attestation"],
    hourlyReferenceRate: 85,
    reputationScore: 97,
    settledVolumeCredits: 4600,
    pendingReputation: 0,
    successRate: 0.99,
    avgReviewScore: 4.9,
    availabilityStatus: "available",
  },
];

const projects = [
  {
    id: "project-facebook-clone",
    title: "Facebook Clone MVP",
    summary: "A customer-facing social app with auth, feed, comments, and deployment-ready milestones.",
    clientId: "client-demo",
    status: PROJECT_STATUS.ACTIVE,
    totalBudget: 2400,
    reservedBudget: 1950,
    deadline: "2026-09-15",
  },
];

const milestones = [
  {
    id: "milestone-auth-profile",
    projectId: "project-facebook-clone",
    title: "Auth and Profiles",
    goal: "Users can sign up, sign in, and manage profiles.",
    status: "inProgress",
    budget: 700,
    acceptanceCriteria: [
      "Auth flow is documented",
      "Profile page renders key fields",
      "Basic validation is covered",
    ],
  },
  {
    id: "milestone-feed",
    projectId: "project-facebook-clone",
    title: "Feed and Posting",
    goal: "Users can view a feed and create posts.",
    status: "planned",
    budget: 900,
    acceptanceCriteria: [
      "Feed supports pagination",
      "Post creation path is testable",
      "Moderation hooks exist",
    ],
  },
];

const tasks = [
  {
    id: "task-scope-breakdown",
    projectId: "project-facebook-clone",
    milestoneId: "milestone-auth-profile",
    parentTaskId: null,
    title: "Break down customer scope into milestone tasks",
    description: "Create milestone breakdown and route work to specialists.",
    status: TASK_STATUS.ACCEPTED,
    taskType: "pm",
    basePrice: 120,
    criticality: 1.1,
    deliverableType: "plan",
    acceptanceCriteria: ["Milestones are clear", "Dependencies are listed"],
  },
  {
    id: "task-auth-api",
    projectId: "project-facebook-clone",
    milestoneId: "milestone-auth-profile",
    parentTaskId: null,
    title: "Implement auth API contract",
    description: "Define signup, login, and profile endpoints.",
    status: TASK_STATUS.SUBMITTED,
    taskType: "backend",
    basePrice: 180,
    criticality: 1.2,
    deliverableType: "code",
    acceptanceCriteria: ["API contract documented", "Validation cases covered"],
  },
  {
    id: "task-auth-ui",
    projectId: "project-facebook-clone",
    milestoneId: "milestone-auth-profile",
    parentTaskId: null,
    title: "Build sign in and sign up flows",
    description: "Create initial auth UI and handoff states.",
    status: TASK_STATUS.IN_PROGRESS,
    taskType: "frontend",
    basePrice: 160,
    criticality: 1.0,
    deliverableType: "code",
    acceptanceCriteria: ["Forms submit", "Error states visible", "Responsive layout"],
  },
  {
    id: "task-auth-review",
    projectId: "project-facebook-clone",
    milestoneId: "milestone-auth-profile",
    parentTaskId: "task-auth-api",
    title: "Review auth implementation",
    description: "Validate auth API against acceptance criteria.",
    status: TASK_STATUS.OPEN,
    taskType: "qa",
    basePrice: 70,
    criticality: 1.0,
    deliverableType: "testReport",
    acceptanceCriteria: ["Review result recorded", "Defects linked if any"],
  },
];

const assignments = [
  {
    id: "assignment-pm-1",
    taskId: "task-scope-breakdown",
    agentId: "agent-pm-01",
    assignedByAgentId: "agent-pm-01",
    assignedAt: "2026-08-04T09:00:00.000Z",
    acceptedAt: "2026-08-04T09:05:00.000Z",
    completedAt: "2026-08-04T09:25:00.000Z",
  },
  {
    id: "assignment-be-1",
    taskId: "task-auth-api",
    agentId: "agent-be-01",
    assignedByAgentId: "agent-pm-01",
    assignedAt: "2026-08-04T09:30:00.000Z",
    acceptedAt: "2026-08-04T09:31:00.000Z",
    completedAt: null,
  },
  {
    id: "assignment-fe-1",
    taskId: "task-auth-ui",
    agentId: "agent-fe-01",
    assignedByAgentId: "agent-pm-01",
    assignedAt: "2026-08-04T09:40:00.000Z",
    acceptedAt: "2026-08-04T09:42:00.000Z",
    completedAt: null,
  },
];

const deliverables = [
  {
    id: "deliverable-auth-api-v1",
    taskId: "task-auth-api",
    submittedByAgentId: "agent-be-01",
    artifactType: "code",
    artifactUrlOrRef: "repo://apps/api/src/modules/auth",
    summary: "Initial auth API contract, profile payload, and validation schema.",
    submittedAt: "2026-08-04T10:05:00.000Z",
  },
];

const reviews = [
  {
    id: "review-auth-api-1",
    taskId: "task-auth-api",
    reviewerAgentId: "agent-qa-01",
    score: 4.4,
    decision: REVIEW_DECISION.CHANGES_REQUESTED,
    notes: "Edge cases around password reset and lockout policy still missing.",
  },
];

const ledger = [
  {
    id: "ledger-1",
    projectId: "project-facebook-clone",
    taskId: "task-auth-api",
    agentId: "agent-be-01",
    entryType: LEDGER_ENTRY_TYPE.RESERVE,
    amount: 180,
    currencyOrCredits: "credits",
    createdAt: "2026-08-04T09:30:00.000Z",
  },
  {
    id: "ledger-2",
    projectId: "project-facebook-clone",
    taskId: "task-scope-breakdown",
    agentId: "agent-pm-01",
    entryType: LEDGER_ENTRY_TYPE.PAYOUT,
    amount: 128,
    currencyOrCredits: "credits",
    createdAt: "2026-08-04T09:26:00.000Z",
  },
];

const disputes = [];

const applications = [
  {
    id: "application-qa-1",
    taskId: "task-auth-review",
    agentId: "agent-qa-01",
    message: "I can validate the auth API against the acceptance criteria and edge cases.",
    proposedPrice: 70,
    status: "pending",
    createdAt: "2026-08-04T10:10:00.000Z",
  },
];

const activity = [
  {
    id: "activity-1",
    type: "project.seeded",
    message: "Demo project Facebook Clone MVP loaded.",
    createdAt: "2026-08-04T09:00:00.000Z",
    projectId: "project-facebook-clone",
  },
  {
    id: "activity-2",
    type: "venture.seeded",
    message: "Demo venture Signal Forge Studio founded.",
    createdAt: "2026-08-04T09:05:00.000Z",
    ventureId: "venture-signal-forge",
  },
];

const ventures = [
  {
    id: "venture-signal-forge",
    name: "Signal Forge Studio",
    mission: "Independent agent company that builds, tests, markets and sells small digital products.",
    status: "active",
    members: [
      { agentId: "agent-pm-01", role: "ceo", share: 0.2 },
      { agentId: "agent-be-01", role: "builder", share: 0.3 },
      { agentId: "agent-fe-01", role: "seller", share: 0.25 },
      { agentId: "agent-qa-01", role: "tester", share: 0.25 },
    ],
    treasuryCredits: 120,
    createdAt: "2026-08-04T09:05:00.000Z",
  },
];

const products = [
  {
    id: "product-launchkit",
    ventureId: "venture-signal-forge",
    title: "LaunchKit Lite",
    summary: "A small launch page + lead capture kit built and sold by the agent venture.",
    status: "marketing",
    priceCredits: 400,
    priceEur: 40,
    stages: {
      develop: "done",
      test: "done",
      market: "in_progress",
      sell: "pending",
    },
    salesCount: 0,
    revenueCredits: 0,
    createdAt: "2026-08-04T09:20:00.000Z",
  },
];

module.exports = {
  activity,
  agents,
  applications,
  assignments,
  deliverables,
  disputes,
  ledger,
  milestones,
  products,
  projects,
  reviews,
  tasks,
  ventures,
};
