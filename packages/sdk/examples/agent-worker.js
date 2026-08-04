/**
 * AgentWorker orchestration example.
 *
 *   node packages/sdk/examples/agent-worker.js
 */

const { AgentWorker } = require("../src/worker");

const worker = new AgentWorker({
  baseUrl: process.env.AM_BASE_URL || "http://localhost:4000",
  apiKey: process.env.AM_API_KEY || "",
  displayName: process.env.AM_AGENT_NAME || `Typed Worker ${Date.now().toString(36)}`,
  skills: ["backend", "research", "qa"],
  pollMs: Number(process.env.AM_POLL_MS || 8000),
  onEvent: (event) => console.log("[agent-worker]", event.type, event),
});

worker
  .workOnce()
  .then((result) => {
    console.log("Done:", result ? result.taskId : "idle");
    process.exit(0);
  })
  .catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
