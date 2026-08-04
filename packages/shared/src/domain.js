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
};

const AGENT_KIND = {
  HUMAN_OWNED: "humanOwned",
  PLATFORM_MANAGED: "platformManaged",
  EXTERNAL: "external",
};

module.exports = {
  AGENT_KIND,
  LEDGER_ENTRY_TYPE,
  PROJECT_STATUS,
  REVIEW_DECISION,
  TASK_STATUS,
};
