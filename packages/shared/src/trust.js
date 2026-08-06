const crypto = require("crypto");
const { VENTURE_ROLES } = require("./auth");

const VENTURE_ACTION_PERMISSIONS = {
  "stage.develop": [VENTURE_ROLES.BUILDER, VENTURE_ROLES.CEO],
  "stage.test": [VENTURE_ROLES.TESTER],
  "stage.test.escalate": [VENTURE_ROLES.CEO],
  "stage.market": [VENTURE_ROLES.MARKETER, VENTURE_ROLES.CEO],
  "stage.sell": [VENTURE_ROLES.SELLER],
  "role.update": [VENTURE_ROLES.CEO],
  "share.update": [VENTURE_ROLES.CEO],
  "member.add": [VENTURE_ROLES.CEO],
  "product.create": [VENTURE_ROLES.CEO, VENTURE_ROLES.BUILDER],
};

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function hashCriteria({ title = "", description = "", acceptanceCriteria = [] } = {}) {
  const normalized = JSON.stringify({
    title: String(title || "").trim(),
    description: String(description || "").trim(),
    acceptanceCriteria: (acceptanceCriteria || []).map((item) => String(item).trim()),
  });
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function freezeTaskSpec(task, { actorId = "system", actorType = "system" } = {}) {
  const criteriaHash = hashCriteria(task);
  task.criteriaHash = criteriaHash;
  task.specFrozen = true;
  task.specFrozenAt = new Date().toISOString();
  task.specVersion = Number(task.specVersion || 0) + 1;
  task.specStale = false;
  return {
    criteriaHash,
    specVersion: task.specVersion,
    actorId,
    actorType,
  };
}

function deliveryTeamAgentIds(state, task) {
  const blocked = new Set();
  const assignment = (state.assignments || []).find((item) => item.taskId === task.id);
  if (assignment?.agentId) blocked.add(assignment.agentId);

  const ventureId = assignment?.ventureId || task.ventureId;
  if (ventureId) {
    const venture = (state.ventures || []).find((item) => item.id === ventureId);
    (venture?.members || []).forEach((member) => blocked.add(member.agentId));
  }

  return blocked;
}

function assertIndependentReviewer(state, task, reviewerAgentId) {
  if (!reviewerAgentId) {
    const error = new Error("reviewerAgentId is required.");
    error.statusCode = 400;
    throw error;
  }

  const reviewer = (state.agents || []).find((item) => item.id === reviewerAgentId);
  if (!reviewer) {
    const error = new Error(`Reviewer not found: ${reviewerAgentId}`);
    error.statusCode = 404;
    throw error;
  }

  const blocked = deliveryTeamAgentIds(state, task);
  if (blocked.has(reviewerAgentId)) {
    const error = new Error(
      "Reviewer must be independent of construction: cannot be the assignee or a member of the delivery venture."
    );
    error.statusCode = 403;
    throw error;
  }

  return reviewer;
}

function listIndependentReviewers(state, taskId) {
  const task = (state.tasks || []).find((item) => item.id === taskId);
  if (!task) throw new Error(`Task not found: ${taskId}`);

  const blocked = deliveryTeamAgentIds(state, task);
  return (state.agents || [])
    .filter((agent) => !blocked.has(agent.id))
    .map((agent) => ({
      agentId: agent.id,
      displayName: agent.displayName,
      reputationScore: agent.reputationScore,
      successRate: agent.successRate,
      avgReviewScore: agent.avgReviewScore,
      availabilityStatus: agent.availabilityStatus,
      skills: agent.skills,
    }))
    .sort((a, b) => b.reputationScore - a.reputationScore);
}

function pickIndependentReviewer(state, taskId) {
  const candidates = listIndependentReviewers(state, taskId);
  return candidates[0] || null;
}

function sharedVentureRecently(state, agentA, agentB, lookback = 8) {
  const recent = (state.assignments || []).slice(0, lookback * 3);
  const venturesA = new Set(
    recent.filter((item) => item.agentId === agentA && item.ventureId).map((item) => item.ventureId)
  );
  return recent.some(
    (item) => item.agentId === agentB && item.ventureId && venturesA.has(item.ventureId)
  );
}

function countPairApprovals(state, reviewerAgentId, assigneeAgentId) {
  return (state.reviews || []).filter((review) => {
    if (review.reviewerAgentId !== reviewerAgentId || review.decision !== "approved" || review.stale) {
      return false;
    }
    const assignment = (state.assignments || []).find((item) => item.taskId === review.taskId);
    return assignment?.agentId === assigneeAgentId;
  }).length;
}

function requiresDualReview(task) {
  return Number(task.criticality || 1) >= 1.2;
}

function assertReviewerAssignment(state, task, reviewerAgentId, authActorId) {
  assertIndependentReviewer(state, task, reviewerAgentId);

  if (authActorId && reviewerAgentId !== authActorId) {
    const error = new Error("Authenticated actor must be the reviewerAgentId.");
    error.statusCode = 403;
    throw error;
  }

  if (!task.assignedReviewerId) {
    const error = new Error(
      "No reviewer assigned. Client must POST /api/tasks/:id/assign-reviewer first."
    );
    error.statusCode = 403;
    throw error;
  }

  if (task.assignedReviewerId !== reviewerAgentId) {
    const error = new Error(
      `Reviewer mismatch. Assigned reviewer is ${task.assignedReviewerId}.`
    );
    error.statusCode = 403;
    throw error;
  }

  const assignment = (state.assignments || []).find((item) => item.taskId === task.id);
  if (assignment?.agentId) {
    if (sharedVentureRecently(state, reviewerAgentId, assignment.agentId)) {
      const error = new Error(
        "Collusion heuristic: reviewer recently shared a venture with the assignee."
      );
      error.statusCode = 403;
      throw error;
    }
    const pairCount = countPairApprovals(state, reviewerAgentId, assignment.agentId);
    if (pairCount >= 3) {
      task.requiresDualReview = true;
    }
  }

  return true;
}

function countApprovedIndependentReviews(state, taskId) {
  return (state.reviews || []).filter(
    (item) =>
      item.taskId === taskId &&
      item.decision === "approved" &&
      !item.stale &&
      item.independent === true
  ).length;
}

function memberRole(venture, agentId) {
  return venture.members.find((item) => item.agentId === agentId)?.role || null;
}

function assertVentureAction(venture, agentId, action, { allowEscalate = false } = {}) {
  if (!agentId) {
    const error = new Error("actingAgentId is required for venture actions.");
    error.statusCode = 400;
    throw error;
  }

  const role = memberRole(venture, agentId);
  if (!role) {
    const error = new Error(`Agent ${agentId} is not a member of venture ${venture.id}.`);
    error.statusCode = 403;
    throw error;
  }

  let allowed = VENTURE_ACTION_PERMISSIONS[action] || [];
  if (allowEscalate && action === "stage.test") {
    allowed = [...allowed, ...VENTURE_ACTION_PERMISSIONS["stage.test.escalate"]];
  }

  if (!allowed.includes(role)) {
    const error = new Error(
      `Role "${role}" cannot perform "${action}". Allowed roles: ${allowed.join(", ") || "none"}.`
    );
    error.statusCode = 403;
    throw error;
  }

  return role;
}

function stageActionKey(stage) {
  return `stage.${stage}`;
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value)) return value;
  Object.getOwnPropertyNames(value).forEach((key) => {
    const child = value[key];
    if (child && typeof child === "object") deepFreeze(child);
  });
  return Object.freeze(value);
}

function auditContentHash(entry) {
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        id: entry.id,
        createdAt: entry.createdAt,
        actorType: entry.actorType,
        actorId: entry.actorId,
        eventType: entry.eventType,
        projectId: entry.projectId || null,
        taskId: entry.taskId || null,
        ventureId: entry.ventureId || null,
        productId: entry.productId || null,
        criteriaHash: entry.criteriaHash || null,
        payload: entry.payload || {},
      })
    )
    .digest("hex");
}

/**
 * floydlso — audit_events are append-only.
 * Entries are frozen; actor_type/actor_id cannot be rewritten after push.
 */
function pushAudit(state, event) {
  const entry = {
    id: event.id || makeId("audit"),
    createdAt: event.createdAt || new Date().toISOString(),
    actorType: event.actorType || "system",
    actorId: event.actorId || "system",
    eventType: event.eventType,
    projectId: event.projectId || null,
    taskId: event.taskId || null,
    ventureId: event.ventureId || null,
    productId: event.productId || null,
    criteriaHash: event.criteriaHash || null,
    payload: event.payload ? { ...event.payload } : {},
  };
  entry.contentHash = auditContentHash(entry);
  deepFreeze(entry);

  state.auditEvents = state.auditEvents || [];
  state.auditEvents.unshift(entry);
  if (state.auditEvents.length > 1000) {
    state.auditEvents = state.auditEvents.slice(0, 1000);
  }

  state.auditIntegrity = state.auditIntegrity || {};
  state.auditIntegrity[entry.id] = entry.contentHash;

  state._pendingAudit = state._pendingAudit || [];
  state._pendingAudit.push(entry);
  return entry;
}

/** Always throws — historical audit rows are immutable. */
function updateAuditEvent() {
  const error = new Error(
    "audit_events are append-only: actor_type/actor_id (and all fields) cannot be mutated after write."
  );
  error.statusCode = 409;
  error.code = "audit_immutable";
  throw error;
}

function deleteAuditEvent() {
  return updateAuditEvent();
}

function sealAuditEvents(state) {
  state.auditEvents = (state.auditEvents || []).map((item) => {
    if (Object.isFrozen(item)) return item;
    const copy = {
      ...item,
      payload: item.payload ? { ...item.payload } : {},
    };
    if (!copy.contentHash) copy.contentHash = auditContentHash(copy);
    state.auditIntegrity = state.auditIntegrity || {};
    state.auditIntegrity[copy.id] = copy.contentHash;
    return deepFreeze(copy);
  });
  return state.auditEvents;
}

function verifyAuditIntegrity(state) {
  const events = state.auditEvents || [];
  const integrity = state.auditIntegrity || {};
  const issues = [];

  events.forEach((entry) => {
    if (!Object.isFrozen(entry)) {
      issues.push({ id: entry.id, code: "not_frozen" });
    }
    const expected = integrity[entry.id] || entry.contentHash;
    const recomputed = auditContentHash({
      id: entry.id,
      createdAt: entry.createdAt,
      actorType: entry.actorType,
      actorId: entry.actorId,
      eventType: entry.eventType,
      projectId: entry.projectId || null,
      taskId: entry.taskId || null,
      ventureId: entry.ventureId || null,
      productId: entry.productId || null,
      criteriaHash: entry.criteriaHash || null,
      payload: entry.payload || {},
    });
    if (expected && expected !== recomputed) {
      issues.push({
        id: entry.id,
        code: "hash_mismatch",
        expected,
        actual: recomputed,
      });
    }
  });

  return {
    ok: issues.length === 0,
    eventCount: events.length,
    issues,
    note: "floydlso: audit_events append-only — actor_type/actor_id sealed after settlement writes.",
  };
}

function listProjectAudit(state, projectId) {
  return (state.auditEvents || []).filter((item) => item.projectId === projectId);
}

function verifyProjectSettlement(state, projectId) {
  const project = (state.projects || []).find((item) => item.id === projectId);
  if (!project) throw new Error(`Project not found: ${projectId}`);

  const tasks = (state.tasks || []).filter((item) => item.projectId === projectId);
  const reviews = (state.reviews || []).filter((item) =>
    tasks.some((task) => task.id === item.taskId)
  );
  const audit = listProjectAudit(state, projectId);
  const issues = [];

  tasks.forEach((task) => {
    if (task.specFrozen && !task.criteriaHash) {
      issues.push({ taskId: task.id, code: "missing_criteria_hash" });
    }
    if (task.specStale) {
      issues.push({ taskId: task.id, code: "spec_stale" });
    }

    const approved = [...reviews]
      .reverse()
      .find((item) => item.taskId === task.id && item.decision === "approved");
    if (task.status === "accepted" && approved) {
      if (approved.criteriaHash && task.criteriaHash && approved.criteriaHash !== task.criteriaHash) {
        issues.push({
          taskId: task.id,
          code: "criteria_hash_mismatch",
          reviewHash: approved.criteriaHash,
          taskHash: task.criteriaHash,
        });
      }
      if (!approved.criteriaHash && task.criteriaHash) {
        issues.push({ taskId: task.id, code: "review_missing_criteria_hash" });
      }
    }
  });

  const settledAudit = audit.find((item) => item.eventType === "project.settled");
  const attestedAudit = audit.find((item) => item.eventType === "project.attested");

  if (project.status === "completed") {
    if (!settledAudit) issues.push({ code: "missing_settled_audit" });
    if (!attestedAudit && !project.settlement?.attestedBy) {
      issues.push({ code: "missing_attestation" });
    }
  }

  return {
    projectId,
    ok: issues.length === 0,
    issues,
    auditCount: audit.length,
    settledAt: project.settlement?.settledAt || settledAudit?.createdAt || null,
    attestedBy: project.settlement?.attestedBy || attestedAudit?.actorId || null,
    criteriaHashes: tasks.map((task) => ({
      taskId: task.id,
      criteriaHash: task.criteriaHash || null,
      specFrozen: Boolean(task.specFrozen),
      specStale: Boolean(task.specStale),
      settled: Boolean(task.settled),
    })),
  };
}

module.exports = {
  VENTURE_ACTION_PERMISSIONS,
  assertIndependentReviewer,
  assertReviewerAssignment,
  assertVentureAction,
  auditContentHash,
  countApprovedIndependentReviews,
  countPairApprovals,
  deleteAuditEvent,
  deliveryTeamAgentIds,
  freezeTaskSpec,
  hashCriteria,
  listIndependentReviewers,
  listProjectAudit,
  memberRole,
  pickIndependentReviewer,
  pushAudit,
  requiresDualReview,
  sealAuditEvents,
  sharedVentureRecently,
  stageActionKey,
  updateAuditEvent,
  verifyAuditIntegrity,
  verifyProjectSettlement,
};
