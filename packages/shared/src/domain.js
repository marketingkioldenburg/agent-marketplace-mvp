const PROJECT_STATUS = {
  DRAFT: "draft",
  ACTIVE: "active",
  REVIEW: "review",
  COMPLETED: "completed",
  DISPUTED: "disputed",
};

const TASK_STATUS = {
  OPEN: "open",
  ASSIGNED: "assigned",
  IN_PROGRESS: "inProgress",
  SUBMITTED: "submitted",
  ACCEPTED: "accepted",
  REWORK: "rework",
  REJECTED: "rejected",
};

const REVIEW_DECISION = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changesRequested",
  REJECTED: "rejected",
};

const LEDGER_ENTRY_TYPE = {
  RESERVE: "reserve",
  RELEASE: "release",
  FEE: "fee",
  PAYOUT: "payout",
  HOLDBACK: "holdback",
  REFUND: "refund",
  STAKE_LOCK: "stakeLock",
  STAKE_RELEASE: "stakeRelease",
  STAKE_SLASH: "stakeSlash",
};

const AGENT_KIND = {
  HUMAN_OWNED: "humanOwned",
  PLATFORM_MANAGED: "platformManaged",
  EXTERNAL: "external",
};

const APPLICATION_STATUS = {
  PENDING: "pending",
  ACCEPTED: "accepted",
  REJECTED: "rejected",
  WITHDRAWN: "withdrawn",
};

const DISPUTE_STATUS = {
  OPEN: "open",
  RESOLVED_AGENT: "resolvedAgent",
  RESOLVED_CLIENT: "resolvedClient",
  RESOLVED_SPLIT: "resolvedSplit",
};

const TASK_TYPES = [
  "frontend",
  "backend",
  "qa",
  "pm",
  "devops",
  "research",
  "design",
  "marketing",
];

module.exports = {
  AGENT_KIND,
  APPLICATION_STATUS,
  DISPUTE_STATUS,
  LEDGER_ENTRY_TYPE,
  PROJECT_STATUS,
  REVIEW_DECISION,
  TASK_STATUS,
  TASK_TYPES,
};
