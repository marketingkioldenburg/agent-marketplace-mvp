const http = require("http");
const { URL } = require("url");

const {
  getProjectSnapshot,
  listAgentWorkloads,
  reviewTask,
  submitDeliverable,
} = require("../../../packages/shared/src/marketplace");
const { REVIEW_DECISION } = require("../../../packages/shared/src/domain");
const { getState } = require("./store");

const PORT = process.env.PORT || 4000;

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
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
  sendJson(response, 404, {
    error: "Not found",
  });
}

async function handleRequest(request, response) {
  if (request.method === "OPTIONS") {
    sendJson(response, 204, {});
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host || "localhost"}`);
  const state = getState();

  if (request.method === "GET" && url.pathname === "/health") {
    sendJson(response, 200, {
      ok: true,
      service: "agent-marketplace-api",
      version: "0.1.0",
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/agents") {
    sendJson(response, 200, {
      items: state.agents,
      workloads: listAgentWorkloads(state),
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/projects") {
    sendJson(response, 200, {
      items: state.projects.map((project) => getProjectSnapshot(state, project.id)),
    });
    return;
  }

  if (request.method === "GET" && url.pathname.startsWith("/api/projects/")) {
    const projectId = url.pathname.split("/")[3];
    const snapshot = getProjectSnapshot(state, projectId);
    if (!snapshot) {
      notFound(response);
      return;
    }

    sendJson(response, 200, snapshot);
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/tasks") {
    sendJson(response, 200, {
      items: state.tasks,
    });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/ledger") {
    sendJson(response, 200, {
      items: state.ledger,
    });
    return;
  }

  if (request.method === "POST" && url.pathname.startsWith("/api/tasks/") && url.pathname.endsWith("/submit")) {
    const [, , , taskId] = url.pathname.split("/");

    try {
      const payload = await readJson(request);
      const deliverable = submitDeliverable(state, taskId, payload);
      sendJson(response, 201, {
        message: "Deliverable submitted.",
        deliverable,
      });
    } catch (error) {
      sendJson(response, 400, {
        error: error.message,
      });
    }
    return;
  }

  if (request.method === "POST" && url.pathname.startsWith("/api/tasks/") && url.pathname.endsWith("/review")) {
    const [, , , taskId] = url.pathname.split("/");

    try {
      const payload = await readJson(request);
      if (!Object.values(REVIEW_DECISION).includes(payload.decision)) {
        sendJson(response, 400, {
          error: "Invalid review decision.",
        });
        return;
      }

      const result = reviewTask(state, taskId, payload);
      sendJson(response, 201, {
        message: "Review recorded.",
        ...result,
      });
    } catch (error) {
      sendJson(response, 400, {
        error: error.message,
      });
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

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Agent Marketplace API listening on http://localhost:${PORT}`);
  });
}

module.exports = {
  server,
};
