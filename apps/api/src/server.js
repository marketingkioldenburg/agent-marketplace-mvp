const http = require("http");
const { URL } = require("url");

const {
  acceptApplication,
  applyToTask,
  assignTask,
  assignVentureToTask,
  buildRoutingRecommendations,
  claimTask,
  createProject,
  createTask,
  getProjectSnapshot,
  listAgentWorkloads,
  openDispute,
  projectSettlementPreview,
  quoteTaskPrice,
  releaseHoldback,
  resolveDispute,
  reviewTask,
  startTask,
  submitDeliverable,
  completeProject,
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
} = require("../../../packages/shared/src/auth");
const { REVIEW_DECISION } = require("../../../packages/shared/src/domain");
const { getState, getStoreInfo, initStore, resetState, saveState } = require("./store");

const PORT = process.env.PORT || 4000;
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key",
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
  return result;
}

function requireWriteAuth(request, state, { allowDemo = true } = {}) {
  if (!WRITE_METHODS.has(request.method)) return null;

  const auth = resolveAuth(state, request.headers);
  if (auth) return auth;

  // Local demo convenience: allow unauthenticated writes unless STRICT_AUTH=1
  if (allowDemo && process.env.STRICT_AUTH !== "1") {
    return {
      authenticated: true,
      via: "demo",
      actorType: "admin",
      actorId: "admin",
    };
  }

  assertRole(null);
  return null;
}

async function handleRequest(request, response) {
  if (request.method === "OPTIONS") {
    sendJson(response, 204, {});
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const state = getState();
  const parts = url.pathname.split("/").filter(Boolean);

  try {
    if (WRITE_METHODS.has(request.method) && !url.pathname.startsWith("/api/auth/")) {
      requireWriteAuth(request, state);
    }
  } catch (error) {
    sendJson(response, error.statusCode || 401, { error: error.message });
    return;
  }

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, {
      ok: true,
      service: "agent-marketplace-api",
      version: "0.7.0",
      persistence: getStoreInfo(),
      pricingModel: "outcome",
      auth: {
        strict: process.env.STRICT_AUTH === "1",
        modes: ["apiKey", "session"],
      },
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/auth/demo-keys") {
    sendJson(response, 200, {
      items: listPublicCredentials(state),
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

  if (request.method === "GET" && url.pathname === "/api/roles/venture") {
    sendJson(response, 200, { roles: VENTURE_ROLE_META });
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
      const payload = await readJson(request);
      const dispute = withPersistence(openDispute(state, payload));
      sendJson(response, 201, { message: "Dispute opened.", dispute });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const dispute = withPersistence(resolveDispute(state, parts[2], payload));
      sendJson(response, 200, { message: "Dispute resolved.", dispute });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const venture = withPersistence(createVenture(state, payload));
      sendJson(response, 201, { message: "Venture founded.", venture });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const venture = withPersistence(addVentureMember(state, parts[2], payload));
      sendJson(response, 201, { message: "Member added.", venture });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const venture = withPersistence(updateVentureMemberRole(state, parts[2], payload));
      sendJson(response, 200, { message: "Role updated.", venture });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const product = withPersistence(createVentureProduct(state, parts[2], payload));
      sendJson(response, 201, { message: "Product created inside venture.", product });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const product = withPersistence(
        advanceProductStage(state, parts[2], payload.stage, payload.status || "done")
      );
      sendJson(response, 200, { message: "Product stage updated.", product });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const result = withPersistence(sellProduct(state, parts[2], payload));
      sendJson(response, 200, { message: "Product sold and revenue distributed.", ...result });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const result = withPersistence(completeProject(state, parts[2], payload));
      sendJson(response, 200, {
        message: "Project completed and escrow settled.",
        ...result,
      });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const payload = await readJson(request);
      const task = withPersistence(createTask(state, parts[2], payload));
      sendJson(response, 201, { message: "Task created.", task });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
    const reset = withPersistence(await resetState());
    sendJson(response, 200, {
      message: "State reset to seed data.",
      projectCount: reset.projects.length,
      persistence: getStoreInfo(),
    });
    return;
  }

  if (parts[0] === "api" && parts[1] === "tasks" && parts[2] && parts[3]) {
    const taskId = parts[2];
    const action = parts[3];

    try {
      const payload = await readJson(request);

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
        const task = withPersistence(startTask(state, taskId));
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

      if (request.method === "POST" && action === "review") {
        if (!Object.values(REVIEW_DECISION).includes(payload.decision)) {
          sendJson(response, 400, { error: "Invalid review decision." });
          return;
        }
        const result = withPersistence(reviewTask(state, taskId, payload));
        sendJson(response, 201, { message: "Review recorded.", ...result });
        return;
      }

      if (request.method === "POST" && action === "release-holdback") {
        const result = withPersistence(releaseHoldback(state, taskId));
        sendJson(response, 200, { message: "Holdback released.", ...result });
        return;
      }
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
      const result = withPersistence(acceptApplication(state, parts[2]));
      sendJson(response, 200, {
        message: "Application accepted and task assigned.",
        ...result,
      });
    } catch (error) {
      sendJson(response, 400, { error: error.message });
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
