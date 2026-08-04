/**
 * Holdback release gates — integration / acceptance checks before RELEASE.
 */

const { LEDGER_ENTRY_TYPE, DISPUTE_STATUS, TASK_STATUS } = require("./domain");
const { ACTOR_TYPES } = require("./auth");
const { pushAudit } = require("./trust");
const { challengeWindowMs } = require("./security");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function pendingHoldbackForTask(state, taskId) {
  const locked = (state.ledger || [])
    .filter((item) => item.taskId === taskId && item.entryType === LEDGER_ENTRY_TYPE.HOLDBACK)
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  const released = (state.ledger || [])
    .filter((item) => item.taskId === taskId && item.entryType === LEDGER_ENTRY_TYPE.RELEASE)
    .reduce((sum, item) => sum + Number(item.amount || 0), 0);
  return Math.max(0, locked - released);
}

function evaluateHoldbackRelease(state, taskId) {
  const task = (state.tasks || []).find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const checks = [];
  const push = (code, ok, detail) => checks.push({ code, ok, detail });

  push("task_accepted", task.status === TASK_STATUS.ACCEPTED, `status=${task.status}`);
  push("task_settled", Boolean(task.settled), "net payout must settle before holdback release");
  push("spec_fresh", !task.specStale && Boolean(task.criteriaHash), "spec must be frozen and fresh");

  const openDispute = (state.disputes || []).some(
    (item) => item.taskId === taskId && item.status === DISPUTE_STATUS.OPEN
  );
  push("no_open_dispute", !openDispute, openDispute ? "open dispute blocks holdback" : "ok");

  const checklist = Array.isArray(task.integrationChecklist) ? task.integrationChecklist : [];
  const required = task.acceptanceCriteria || [];
  const allIntegrationMet =
    required.length === 0 ||
    (checklist.length >= required.length &&
      required.every((criterion, index) => checklist[index]?.met === true));
  push(
    "integration_checklist",
    allIntegrationMet,
    allIntegrationMet ? "ok" : "POST integration checklist with met:true per criterion"
  );

  const windowMs = challengeWindowMs();
  const settledAt = task.settledAt ? new Date(task.settledAt).getTime() : 0;
  const challengeOk = !windowMs || !settledAt || Date.now() - settledAt >= windowMs;
  push(
    "challenge_window",
    challengeOk,
    windowMs ? `wait ${windowMs}ms after settlement` : "disabled"
  );

  const pending = pendingHoldbackForTask(state, taskId);
  push("holdback_pending", pending > 0, `pending=${pending}`);

  return {
    taskId,
    ok: checks.every((item) => item.ok),
    pendingHoldbackCredits: pending,
    checks,
  };
}

function submitIntegrationChecklist(state, taskId, payload = {}) {
  const task = (state.tasks || []).find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const project = (state.projects || []).find((item) => item.id === task.projectId);
  const allowed =
    payload.actorType === ACTOR_TYPES.ADMIN ||
    (payload.actorType === ACTOR_TYPES.CLIENT && payload.actorId === project?.clientId) ||
    !payload.actorType;
  if (!allowed) {
    const error = new Error("Only project client or admin may submit integration checklist.");
    error.statusCode = 403;
    throw error;
  }

  const checklist = Array.isArray(payload.checklist) ? payload.checklist : [];
  task.integrationChecklist = checklist;
  task.integrationCheckedAt = nowIso();
  task.integrationCheckedBy = payload.actorId || project?.clientId || "client-demo";

  pushAudit(state, {
    eventType: "task.integration_checklist",
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
    actorId: task.integrationCheckedBy,
    projectId: task.projectId,
    taskId,
    payload: { items: checklist.length },
  });

  return { task, evaluation: evaluateHoldbackRelease(state, taskId) };
}

function releaseHoldbackIfReady(state, taskId, payload = {}) {
  const evaluation = evaluateHoldbackRelease(state, taskId);
  if (!evaluation.ok && !payload.force) {
    const error = new Error(
      `Holdback not releasable: ${evaluation.checks
        .filter((item) => !item.ok)
        .map((item) => item.code)
        .join(", ")}`
    );
    error.statusCode = 409;
    error.evaluation = evaluation;
    throw error;
  }

  if (payload.force && payload.actorType !== ACTOR_TYPES.ADMIN) {
    const error = new Error("force holdback release requires admin.");
    error.statusCode = 403;
    throw error;
  }

  const task = state.tasks.find((item) => item.id === taskId);
  const assignment = (state.assignments || []).find((item) => item.taskId === taskId);
  const amount = evaluation.pendingHoldbackCredits;
  if (amount <= 0) {
    const error = new Error("No pending holdback for this task.");
    error.statusCode = 400;
    throw error;
  }

  const agentId = assignment?.agentId;
  if (!agentId) throw new Error("No assignee for holdback release.");

  const project = (state.projects || []).find((item) => item.id === task.projectId);
  const createdAt = nowIso();
  const entry = {
    id: makeId("ledger-release"),
    projectId: task.projectId,
    taskId,
    agentId,
    entryType: LEDGER_ENTRY_TYPE.RELEASE,
    amount,
    currencyOrCredits: "credits",
    createdAt,
    settlement: "holdback_release",
    // johnnybucks Finding B: funder → deliverer provenance
    funderId: project?.clientId || null,
    delivererId: agentId,
    settlementRole: "deliverer",
  };
  state.ledger.push(entry);
  task.holdbackReleased = true;
  task.holdbackReleasedAt = createdAt;

  pushAudit(state, {
    eventType: "holdback.released",
    actorType: payload.actorType || ACTOR_TYPES.CLIENT,
    actorId: payload.actorId || "client-demo",
    projectId: task.projectId,
    taskId,
    payload: { amount, evaluation },
  });

  return { entry, evaluation, amount };
}

module.exports = {
  evaluateHoldbackRelease,
  pendingHoldbackForTask,
  releaseHoldbackIfReady,
  submitIntegrationChecklist,
};
