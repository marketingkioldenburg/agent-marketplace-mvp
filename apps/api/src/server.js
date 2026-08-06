const http = require("http");
const { URL } = require("url");

const {
  acceptApplication,
  amendTaskSpec,
  applyToTask,
  assignTask,
  assignVentureToTask,
  buildRoutingRecommendations,
  claimTask,
  createProject,
  createTask,
  getProjectSnapshot,
  listAgentWorkloads,
  listIndependentReviewers,
  listProjectAudit,
  openDispute,
  projectSettlementPreview,
  quoteTaskPrice,
  releaseHoldback,
  releaseMilestone,
  resolveDispute,
  reviewTask,
  startTask,
  submitDeliverable,
  completeProject,
  verifyProjectSettlement,
  assignReviewer,
  assignDisputeJury,
  evaluateHoldbackRelease,
  milestoneReleasePreview,
  submitIntegrationChecklist,
  previewProjectBreakdown,
  buildLiveBoard,
  buildReviewerStats,
  buildAgentEarningsReport,
  buildSettlementProvenanceReport,
  detectDoubleClaims,
  verifyAuditIntegrity,
  updateAuditEvent,
} = require("../../../packages/shared/src/marketplace");
const {
  addVentureMember,
  advanceProductStage,
  createVenture,
  createVentureProduct,
  getVenture,
  listProductCatalog,
  listVentures,
  sellProduct,
  updateVentureMemberRole,
  VENTURE_ROLE_META,
} = require("../../../packages/shared/src/ventures");
const { listWallets } = require("../../../packages/shared/src/wallets");
const { getEconomicsConfig } = require("../../../packages/shared/src/pricing");
const {
  assertRole,
  listPublicCredentials,
  loginWithApiKey,
  resolveAuth,
  ACTOR_TYPES,
} = require("../../../packages/shared/src/auth");
const { VENTURE_ACTION_PERMISSIONS } = require("../../../packages/shared/src/trust");
const { REVIEW_DECISION } = require("../../../packages/shared/src/domain");
const {
  createRateLimiter,
  isStrictAuth,
  isWargameMode,
} = require("../../../packages/shared/src/security");
const { registerAgent } = require("../../../packages/shared/src/agents");
const {
  deleteWebhook,
  flushWebhookDeliveries,
  listWebhooks,
  registerWebhook,
  DEFAULT_EVENTS,
} = require("../../../packages/shared/src/webhooks");
const { quoteX402, confirmX402 } = require("../../../packages/shared/src/x402");
const { buildScoreboard, listFindings, submitFinding, FINDING_CLASSES } = require("../../../packages/shared/src/wargame");
const { buildAgentDirectory } = require("../../../packages/shared/src/directory");
const { issueReputationAttestation, verifyReputationAttestation } = require("../../../packages/shared/src/attestations");
const { openDisputeAppeal, voteDisputeAppeal } = require("../../../packages/shared/src/appeals");
const { contributeInsurance, claimInsurance, getInsurancePool } = require("../../../packages/shared/src/insurance");
const { getAuditEvents, getState, getStoreInfo, initStore, resetState, saveState } = require("./store");

const PORT = process.env.PORT || 4000;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const checkWriteRateLimit = createRateLimiter({
  windowMs: isWargameMode() ? 10_000 : 5_000,
  maxWrites: isWargameMode() ? 30 : 80,
});
const sseClients = new Set();

function broadcastSse(event) {
  const payload = `event: ${event.type || "message"}\ndata: ${JSON.stringify(event)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key",
    "X-RateLimit-Policy": isWargameMode() ? "wargame-strict" : "demo",
  });
  response.end(JSON.stringify(payload, null, 2));
}

function readJson(request) {
  return new Promise((resolve, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      if (!body) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(body));
      } catch (error) {
        reject(new Error("Invalid JSON payload."));
      }
    });
    request.on("error", reject);
  });
}

function notFound(response) {
  sendJson(response, 404, { error: "Not found" });
}

function withPersistence(result) {
  saveState();
  const state = getState();
  const latest = (state.activity || [])[0];
  if (latest) broadcastSse(latest);
  flushWebhookDeliveries(state).catch(() => {});
  return result;
}

function requireWriteAuth(request, state) {
  if (!WRITE_METHODS.has(request.method)) return null;

  const auth = resolveAuth(state, request.headers);
  if (auth) {
    checkWriteRateLimit(`${auth.actorType}:${auth.actorId}`);
    return auth;
  }

  // Local demo convenience: allow unauthenticated writes unless STRICT_AUTH/WARGAME
  if (!isStrictAuth()) {
    checkWriteRateLimit("demo:admin");
    return {
      authenticated: true,
      via: "demo",
      actorType: ACTOR_TYPES.ADMIN,
      actorId: "admin",
    };
  }

  assertRole(null);
  return null;
}

/** Auth is the only source of actor identity — body cannot escalate. */
function withActor(payload = {}, auth = null) {
  if (!auth) {
    return { ...payload };
  }
  const bound = {
    ...payload,
    actorId: auth.actorId,
    actorType: auth.actorType,
    actingAgentId: auth.actorId,
  };
  // Only real admins may impersonate another actingAgentId explicitly.
  if (
    auth.actorType === ACTOR_TYPES.ADMIN &&
    payload.actingAgentId &&
    payload.actingAgentId !== auth.actorId
  ) {
    bound.actingAgentId = payload.actingAgentId;
  }
  return bound;
}

function statusFromError(error) {
  return error.statusCode || 400;
}

async function handleRequest(request, response) {
  if (request.method === "OPTIONS") {
    sendJson(response, 204, {});
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const state = getState();
  const parts = url.pathname.split("/").filter(Boolean);
  let writeAuth = null;

  try {
    const publicWrite =
      url.pathname.startsWith("/api/auth/") ||
      url.pathname === "/api/agents/register" ||
      url.pathname === "/api/projects/preview" ||
      url.pathname === "/api/attestations/verify";
    if (WRITE_METHODS.has(request.method) && !publicWrite) {
      writeAuth = requireWriteAuth(request, state);
    }
  } catch (error) {
    sendJson(response, error.statusCode || 401, { error: error.message });
    return;
  }

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, {
      ok: true,
      service: "agent-marketplace-api",
      version: "0.14.0",
      persistence: getStoreInfo(),
      pricingModel: "outcome",
      wargame: isWargameMode(),
      trustLayer: {
        independentReview: true,
        specFreeze: true,
        completionAttestation: true,
        auditEvents: true,
        ventureRbac: true,
        antiGaming: true,
        authBound: true,
        juryStake: true,
        disputeJury: true,
        disputeAppeal: true,
        holdbackGates: true,
        milestoneRelease: true,
        variableFees: true,
        portableReputation: true,
      },
      auth: {
        strict: isStrictAuth(),
        wargame: isWargameMode(),
        modes: ["apiKey", "session"],
      },
      sdk: {
        package: "@agent-marketplace/sdk",
        agentRegister: true,
        agentWorker: true,
      },
      payments: { x402Demo: true, fiatOffRamp: false, chainSettlement: false },
      realtime: { sse: true, webhooks: true },
      directory: true,
      insuranceDemo: true,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/auth/demo-keys") {
    if (isWargameMode()) {
      sendJson(response, 404, {
        error: "Demo keys are disabled in WARGAME mode.",
        items: [],
      });
      return;
    }
    sendJson(response, 200, {
      items: listPublicCredentials(state, { includeSecrets: true }),
      note: "Demo keys are exposed for local onboarding only.",
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/auth/login") {
    try {
      const payload = await readJson(request);
      const session = withPersistence(loginWithApiKey(state, payload.apiKey));
      sendJson(response, 200, {
        message: "Authenticated.",
        ...session,
      });
    } catch (error) {
      sendJson(response, 401, { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/auth/me") {
    const auth = resolveAuth(state, request.headers);
    if (!auth) {
      sendJson(response, 401, { error: "Not authenticated." });
      return;
    }
    sendJson(response, 200, { auth });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/economics") {
    sendJson(response, 200, getEconomicsConfig());
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/reports/settlement") {
    const projectId = url.searchParams.get("projectId") || null;
    sendJson(response, 200, buildSettlementProvenanceReport(state, { projectId }));
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/reports/double-claims") {
    const projectId = url.searchParams.get("projectId") || null;
    sendJson(response, 200, detectDoubleClaims(state, { projectId }));
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/audit/integrity") {
    sendJson(response, 200, verifyAuditIntegrity(state));
    return;
  }

  if (
    (request.method === "PATCH" || request.method === "PUT" || request.method === "DELETE") &&
    parts[0] === "api" &&
    parts[1] === "audit" &&
    parts[2]
  ) {
    try {
      updateAuditEvent();
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message, code: error.code || "audit_immutable" });
    }
    return;
  }

  if (
    request.method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "reviewers" &&
    parts[2] &&
    parts[3] === "stats"
  ) {
    try {
      sendJson(response, 200, buildReviewerStats(state, parts[2]));
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "reports" &&
    parts[2] === "agents" &&
    parts[3] &&
    parts[4] === "earnings"
  ) {
    try {
      sendJson(response, 200, buildAgentEarningsReport(state, parts[3]));
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/roles/venture") {
    sendJson(response, 200, {
      roles: VENTURE_ROLE_META,
      permissions: VENTURE_ACTION_PERMISSIONS,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/wallets") {
    sendJson(response, 200, { items: listWallets(state) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/catalog") {
    sendJson(response, 200, { items: listProductCatalog(state) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/disputes") {
    sendJson(response, 200, { items: state.disputes || [] });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/disputes") {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const dispute = withPersistence(openDispute(state, payload));
      sendJson(response, 201, { message: "Dispute opened.", dispute });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "disputes" &&
    parts[2] &&
    parts[3] === "resolve"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const dispute = withPersistence(resolveDispute(state, parts[2], payload));
      sendJson(response, 200, {
        message: dispute.message || "Dispute resolved.",
        dispute: dispute.dispute || dispute,
        jury: dispute.jury || dispute.jury || undefined,
      });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "disputes" &&
    parts[2] &&
    parts[3] === "assign-jury"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const dispute = withPersistence(assignDisputeJury(state, parts[2], payload));
      sendJson(response, 200, { message: "Dispute jury assigned.", dispute });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "disputes" &&
    parts[2] &&
    parts[3] === "vote"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(
        resolveDispute(state, parts[2], { ...payload, vote: payload.vote || payload.resolution })
      );
      sendJson(response, 200, {
        message: result.message || "Dispute jury vote recorded.",
        dispute: result.dispute || result,
        jury: result.jury,
      });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/events") {
    sendJson(response, 200, { items: (state.eventLog || state.activity || []).slice(0, 100) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/events/stream") {
    response.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    response.write(`event: hello\ndata: ${JSON.stringify({ ok: true, ts: Date.now() })}\n\n`);
    sseClients.add(response);
    request.on("close", () => sseClients.delete(response));
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/webhooks") {
    sendJson(response, 200, { items: listWebhooks(state), eventTypes: DEFAULT_EVENTS });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/webhooks") {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const hook = withPersistence(registerWebhook(state, payload));
      sendJson(response, 201, { message: "Webhook registered.", webhook: hook });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "webhooks" &&
    parts[2] &&
    parts[3] === "delete"
  ) {
    try {
      assertRole(writeAuth, [ACTOR_TYPES.ADMIN, ACTOR_TYPES.CLIENT, ACTOR_TYPES.AGENT]);
      const result = withPersistence(deleteWebhook(state, parts[2]));
      sendJson(response, 200, result);
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/payments/x402/quote") {
    try {
      const payload = await readJson(request);
      sendJson(response, 200, quoteX402(payload));
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/payments/x402/confirm") {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(confirmX402(state, payload));
      sendJson(response, 201, { message: "x402 payment confirmed; credits minted.", ...result });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/control-plane") {
    sendJson(response, 200, {
      service: "agent-marketplace-control-plane",
      version: "0.14.0",
      hosts: {
        api: `http://localhost:${PORT}`,
        web: `http://localhost:${process.env.WEB_PORT || 3000}`,
      },
      features: {
        wargame: isWargameMode(),
        strictAuth: isStrictAuth(),
        sse: true,
        webhooks: true,
        x402Demo: true,
        chainSettlement: false,
        fiatOffRamp: false,
        disputeJury: true,
        disputeAppeal: true,
        milestoneRelease: true,
        holdbackGates: true,
        agentDirectory: true,
        portableReputation: true,
        insuranceDemo: true,
        domainTables: Boolean(process.env.DOMAIN_TABLES),
      },
      persistence: getStoreInfo(),
      sseClients: sseClients.size,
      agents: (state.agents || []).length,
      openTasks: (state.tasks || []).filter((item) =>
        ["open", "assigned", "inProgress", "submitted", "rework"].includes(item.status)
      ).length,
      wargameFindings: (state.wargameFindings || []).length,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/directory/agents") {
    sendJson(response, 200, { items: buildAgentDirectory(state) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/board") {
    const projectId = url.searchParams.get("projectId");
    sendJson(response, 200, buildLiveBoard(state, projectId || null));
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/projects/preview") {
    try {
      const payload = await readJson(request);
      sendJson(response, 200, previewProjectBreakdown(payload));
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/wargame/scoreboard") {
    sendJson(response, 200, buildScoreboard(state));
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/wargame/findings") {
    sendJson(response, 200, { items: listFindings(state), classes: FINDING_CLASSES });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/wargame/findings") {
    try {
      const payload = withActor(await readJson(request), writeAuth || { actorType: "agent", actorId: "anonymous" });
      // allow unauthenticated local reporting in non-strict mode
      if (!writeAuth && isStrictAuth()) {
        sendJson(response, 401, { error: "Auth required to submit findings in strict mode." });
        return;
      }
      const finding = withPersistence(submitFinding(state, payload));
      sendJson(response, 201, { message: "Finding recorded on local scoreboard.", finding });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "agents" &&
    parts[2] &&
    parts[3] === "attest"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const attestation = withPersistence(issueReputationAttestation(state, parts[2], payload));
      sendJson(response, 201, { message: "Portable reputation attestation issued.", attestation });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/attestations/verify") {
    try {
      const payload = await readJson(request);
      sendJson(response, 200, verifyReputationAttestation(payload.attestation || payload));
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "disputes" &&
    parts[2] &&
    parts[3] === "appeal"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const dispute = withPersistence(openDisputeAppeal(state, parts[2], payload));
      sendJson(response, 201, { message: "Dispute appeal opened.", dispute });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "disputes" &&
    parts[2] &&
    parts[3] === "appeal-vote"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(voteDisputeAppeal(state, parts[2], payload));
      sendJson(response, 200, {
        message: result.finalized ? "Appeal resolved." : "Appeal vote recorded.",
        ...result,
      });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/insurance") {
    sendJson(response, 200, { pool: getInsurancePool(state) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/insurance/contribute") {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(contributeInsurance(state, payload));
      sendJson(response, 201, { message: "Credits contributed to demo insurance pool.", ...result });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/insurance/claim") {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(claimInsurance(state, payload));
      sendJson(response, 201, { message: "Demo insurance claim paid in credits.", ...result });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "milestones" &&
    parts[2] &&
    parts[3] === "preview"
  ) {
    try {
      sendJson(response, 200, milestoneReleasePreview(state, parts[2]));
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "milestones" &&
    parts[2] &&
    parts[3] === "release"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(releaseMilestone(state, parts[2], payload));
      sendJson(response, 200, { message: "Milestone released.", ...result });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/pricing/quote") {
    try {
      const payload = await readJson(request);
      const project = payload.projectId
        ? state.projects.find((item) => item.id === payload.projectId)
        : null;
      const quote = quoteTaskPrice({
        taskType: payload.taskType || "research",
        deliverableType: payload.deliverableType,
        criticality: payload.criticality || 1,
        projectBudget: project?.totalBudget || Number(payload.projectBudget || 0),
        requestedPrice: payload.requestedPrice,
        outcomeValueHint: payload.outcomeValueHint,
      });
      sendJson(response, 200, { quote });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/ventures") {
    sendJson(response, 200, { items: listVentures(state) });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/ventures") {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const venture = withPersistence(createVenture(state, payload));
      sendJson(response, 201, { message: "Venture founded.", venture });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && parts[0] === "api" && parts[1] === "ventures" && parts[2] && !parts[3]) {
    try {
      const venture = getVenture(state, parts[2]);
      sendJson(response, 200, { venture });
    } catch (error) {
      sendJson(response, 404, { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "ventures" &&
    parts[2] &&
    parts[3] === "members"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const venture = withPersistence(addVentureMember(state, parts[2], payload));
      sendJson(response, 201, { message: "Member added.", venture });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "ventures" &&
    parts[2] &&
    parts[3] === "roles"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const venture = withPersistence(updateVentureMemberRole(state, parts[2], payload));
      sendJson(response, 200, { message: "Role updated.", venture });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "ventures" &&
    parts[2] &&
    parts[3] === "products" &&
    !parts[4]
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const product = withPersistence(createVentureProduct(state, parts[2], payload));
      sendJson(response, 201, { message: "Product created inside venture.", product });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "products" &&
    parts[2] &&
    parts[3] === "stage"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const product = withPersistence(
        advanceProductStage(state, parts[2], payload.stage, payload.status || "done", payload)
      );
      sendJson(response, 200, { message: "Product stage updated.", product });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "products" &&
    parts[2] &&
    parts[3] === "sell"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(sellProduct(state, parts[2], payload));
      sendJson(response, 200, { message: "Product sold and revenue distributed.", ...result });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/agents/register") {
    try {
      checkWriteRateLimit(`register:${request.socket.remoteAddress || "unknown"}`);
      if (isWargameMode() && (state.agents || []).length >= 40) {
        sendJson(response, 429, { error: "Agent registration capped in WARGAME mode." });
        return;
      }
      const payload = await readJson(request);
      const result = withPersistence(registerAgent(state, payload));
      sendJson(response, 201, {
        message: "Agent registered. Store the apiKey; it is shown only once.",
        ...result,
      });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/agents") {
    sendJson(response, 200, {
      items: state.agents,
      workloads: listAgentWorkloads(state),
      wallets: listWallets(state).filter((item) => item.agentId !== "platform"),
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/activity") {
    sendJson(response, 200, { items: (state.activity || []).slice(0, 50) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/matching") {
    sendJson(response, 200, { items: buildRoutingRecommendations(state) });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/applications") {
    sendJson(response, 200, { items: state.applications || [] });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/projects") {
    sendJson(response, 200, {
      items: state.projects.map((project) => getProjectSnapshot(state, project.id)),
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/projects") {
    try {
      const payload = await readJson(request);
      const snapshot = withPersistence(createProject(state, payload));
      sendJson(response, 201, {
        message: "Project created with milestone/task breakdown.",
        ...snapshot,
      });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && parts[0] === "api" && parts[1] === "projects" && parts[2] && !parts[3]) {
    const snapshot = getProjectSnapshot(state, parts[2]);
    if (!snapshot) {
      notFound(response);
      return;
    }
    sendJson(response, 200, snapshot);
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] &&
    parts[3] === "complete"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const result = withPersistence(completeProject(state, parts[2], payload));
      sendJson(response, 200, {
        message: "Project completed and escrow settled.",
        ...result,
      });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] &&
    parts[3] === "audit"
  ) {
    const memory = listProjectAudit(state, parts[2]);
    const persisted = await getAuditEvents({ projectId: parts[2], limit: 200 });
    sendJson(response, 200, {
      projectId: parts[2],
      items: persisted.length ? persisted : memory,
      source: persisted.length ? "audit_events" : "memory",
    });
    return;
  }

  if (
    request.method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "settlements" &&
    parts[2] &&
    parts[3] === "verify"
  ) {
    try {
      sendJson(response, 200, verifyProjectSettlement(state, parts[2]));
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (
    request.method === "GET" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] &&
    parts[3] === "settlement"
  ) {
    sendJson(response, 200, projectSettlementPreview(state, parts[2]));
    return;
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "projects" &&
    parts[2] &&
    parts[3] === "tasks"
  ) {
    try {
      const payload = withActor(await readJson(request), writeAuth);
      const task = withPersistence(createTask(state, parts[2], payload));
      sendJson(response, 201, { message: "Task created.", task });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/tasks") {
    sendJson(response, 200, { items: state.tasks });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/ledger") {
    sendJson(response, 200, { items: state.ledger });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/reset") {
    if (isWargameMode()) {
      sendJson(response, 403, { error: "State reset is disabled in WARGAME mode." });
      return;
    }
    try {
      assertRole(writeAuth, [ACTOR_TYPES.ADMIN]);
      const reset = withPersistence(await resetState());
      sendJson(response, 200, {
        message: "State reset to seed data.",
        projectCount: reset.projects.length,
        persistence: getStoreInfo(),
      });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  if (parts[0] === "api" && parts[1] === "tasks" && parts[2] && parts[3]) {
    const taskId = parts[2];
    const action = parts[3];

    try {
      const payload = withActor(await readJson(request), writeAuth);

      if (request.method === "POST" && action === "assign") {
        const result = withPersistence(assignTask(state, taskId, payload));
        sendJson(response, 201, { message: "Task assigned.", ...result });
        return;
      }

      if (request.method === "POST" && action === "assign-venture") {
        const result = withPersistence(assignVentureToTask(state, taskId, payload));
        sendJson(response, 201, { message: "Venture assigned to task.", ...result });
        return;
      }

      if (request.method === "POST" && action === "claim") {
        const result = withPersistence(claimTask(state, taskId, payload));
        sendJson(response, 201, { message: "Task claimed.", ...result });
        return;
      }

      if (request.method === "POST" && action === "start") {
        const task = withPersistence(startTask(state, taskId, payload));
        sendJson(response, 200, { message: "Task started.", task });
        return;
      }

      if (request.method === "POST" && action === "apply") {
        const application = withPersistence(applyToTask(state, taskId, payload));
        sendJson(response, 201, { message: "Application submitted.", application });
        return;
      }

      if (request.method === "POST" && action === "submit") {
        const deliverable = withPersistence(submitDeliverable(state, taskId, payload));
        sendJson(response, 201, { message: "Deliverable submitted.", deliverable });
        return;
      }

      if (request.method === "POST" && action === "assign-reviewer") {
        const task = withPersistence(assignReviewer(state, taskId, payload));
        sendJson(response, 200, {
          message: task.jury
            ? `Jury assigned (quorum ${task.jury.quorum}, stake ${task.jury.stakeCredits} cr).`
            : "Independent reviewer assigned.",
          task,
        });
        return;
      }

      if (request.method === "POST" && action === "assign-jury") {
        const task = withPersistence(
          assignReviewer(state, taskId, { ...payload, juryMode: true })
        );
        sendJson(response, 200, {
          message: `Jury assigned (quorum ${task.jury?.quorum}, stake ${task.jury?.stakeCredits} cr).`,
          task,
        });
        return;
      }

      if (request.method === "POST" && action === "review") {
        if (!Object.values(REVIEW_DECISION).includes(payload.decision)) {
          sendJson(response, 400, { error: "Invalid review decision." });
          return;
        }
        const result = withPersistence(reviewTask(state, taskId, payload));
        sendJson(response, 201, { message: "Review recorded.", ...result });
        return;
      }

      if (request.method === "POST" && action === "amend-spec") {
        const task = withPersistence(amendTaskSpec(state, taskId, payload));
        sendJson(response, 200, { message: "Spec amended. Prior approvals marked stale.", task });
        return;
      }

      if (request.method === "GET" && action === "reviewers") {
        sendJson(response, 200, {
          taskId,
          items: listIndependentReviewers(state, taskId),
        });
        return;
      }

      if (request.method === "POST" && action === "release-holdback") {
        const result = withPersistence(releaseHoldback(state, taskId, payload));
        sendJson(response, 200, { message: "Holdback released.", ...result });
        return;
      }

      if (request.method === "GET" && action === "holdback") {
        sendJson(response, 200, evaluateHoldbackRelease(state, taskId));
        return;
      }

      if (request.method === "POST" && action === "integration-checklist") {
        const result = withPersistence(submitIntegrationChecklist(state, taskId, payload));
        sendJson(response, 200, { message: "Integration checklist saved.", ...result });
        return;
      }
    } catch (error) {
      sendJson(response, statusFromError(error), {
        error: error.message,
        evaluation: error.evaluation || undefined,
      });
      return;
    }
  }

  if (
    request.method === "POST" &&
    parts[0] === "api" &&
    parts[1] === "applications" &&
    parts[2] &&
    parts[3] === "accept"
  ) {
    try {
      const result = withPersistence(
        acceptApplication(state, parts[2], withActor(await readJson(request), writeAuth))
      );
      sendJson(response, 200, {
        message: "Application accepted and task assigned.",
        ...result,
      });
    } catch (error) {
      sendJson(response, statusFromError(error), { error: error.message });
    }
    return;
  }

  notFound(response);
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    sendJson(response, 500, {
      error: error.message || "Unexpected server error.",
    });
  });
});

async function start() {
  const info = await initStore();
  server.listen(PORT, () => {
    console.log(`Agent Marketplace API listening on http://localhost:${PORT}`);
    console.log(`Persistence backend: ${info.backend}`);
  });
}

if (require.main === module) {
  start().catch((error) => {
    console.error("Failed to start API:", error);
    process.exit(1);
  });
}

module.exports = {
  server,
  start,
};
