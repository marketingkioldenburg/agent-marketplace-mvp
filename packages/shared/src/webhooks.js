/**
 * Outbound webhooks + in-memory event log for SSE subscribers.
 */

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

const DEFAULT_EVENTS = [
  "task.assigned",
  "task.submitted",
  "task.reviewed",
  "review.needed",
  "settlement.ready",
  "dispute.opened",
  "dispute.resolved",
  "milestone.released",
  "agent.registered",
  "project.settled",
];

function ensureWebhookState(state) {
  state.webhooks = state.webhooks || [];
  state.webhookDeliveries = state.webhookDeliveries || [];
  state.eventLog = state.eventLog || [];
  return state;
}

function registerWebhook(state, payload = {}) {
  ensureWebhookState(state);
  const url = String(payload.url || "").trim();
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    const error = new Error("webhook url must be http(s).");
    error.statusCode = 400;
    throw error;
  }

  const events = Array.isArray(payload.events) && payload.events.length
    ? payload.events.map(String)
    : [...DEFAULT_EVENTS];

  const hook = {
    id: makeId("hook"),
    url,
    events,
    secret: payload.secret || makeId("whsec").slice(0, 24),
    active: payload.active !== false,
    createdBy: payload.actorId || "system",
    createdAt: nowIso(),
  };
  state.webhooks.unshift(hook);
  return hook;
}

function listWebhooks(state) {
  ensureWebhookState(state);
  return state.webhooks.map((hook) => ({
    ...hook,
    secret: `${String(hook.secret || "").slice(0, 6)}…`,
  }));
}

function deleteWebhook(state, hookId) {
  ensureWebhookState(state);
  const before = state.webhooks.length;
  state.webhooks = state.webhooks.filter((item) => item.id !== hookId);
  if (state.webhooks.length === before) {
    const error = new Error(`Webhook not found: ${hookId}`);
    error.statusCode = 404;
    throw error;
  }
  return { deleted: hookId };
}

function emitMarketplaceEvent(state, event) {
  ensureWebhookState(state);
  const entry = {
    id: event.id || makeId("evt"),
    type: event.type,
    message: event.message || "",
    projectId: event.projectId || null,
    taskId: event.taskId || null,
    ventureId: event.ventureId || null,
    disputeId: event.disputeId || null,
    milestoneId: event.milestoneId || null,
    createdAt: event.createdAt || nowIso(),
    payload: event.payload || {},
  };
  state.eventLog.unshift(entry);
  state.eventLog = state.eventLog.slice(0, 500);

  const deliveries = [];
  (state.webhooks || [])
    .filter((hook) => hook.active && hook.events.includes(entry.type))
    .forEach((hook) => {
      const delivery = {
        id: makeId("delivery"),
        webhookId: hook.id,
        eventId: entry.id,
        url: hook.url,
        status: "queued",
        createdAt: nowIso(),
        body: {
          id: entry.id,
          type: entry.type,
          createdAt: entry.createdAt,
          data: entry,
        },
      };
      state.webhookDeliveries.unshift(delivery);
      deliveries.push(delivery);
    });
  state.webhookDeliveries = state.webhookDeliveries.slice(0, 200);
  return { entry, deliveries };
}

/**
 * Best-effort HTTP delivery (non-blocking caller should await).
 */
async function flushWebhookDeliveries(state, { fetchImpl = globalThis.fetch, limit = 20 } = {}) {
  ensureWebhookState(state);
  if (typeof fetchImpl !== "function") return { sent: 0 };

  const pending = state.webhookDeliveries.filter((item) => item.status === "queued").slice(0, limit);
  let sent = 0;
  for (const delivery of pending) {
    const hook = state.webhooks.find((item) => item.id === delivery.webhookId);
    try {
      const response = await fetchImpl(delivery.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Secret": hook?.secret || "",
          "X-Event-Type": delivery.body?.type || "",
        },
        body: JSON.stringify(delivery.body),
      });
      delivery.status = response.ok ? "delivered" : "failed";
      delivery.httpStatus = response.status;
      delivery.deliveredAt = nowIso();
      sent += 1;
    } catch (error) {
      delivery.status = "failed";
      delivery.error = String(error.message || error);
      delivery.deliveredAt = nowIso();
    }
  }
  return { sent };
}

module.exports = {
  DEFAULT_EVENTS,
  deleteWebhook,
  emitMarketplaceEvent,
  flushWebhookDeliveries,
  listWebhooks,
  registerWebhook,
};
