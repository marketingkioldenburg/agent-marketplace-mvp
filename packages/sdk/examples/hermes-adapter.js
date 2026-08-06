/**
 * Minimal Hermes / OpenClaw-style worker adapter.
 * Uses only the free local marketplace API — no paid APIs.
 *
 *   AM_BASE_URL=http://localhost:4000 node packages/sdk/examples/hermes-adapter.js
 */

const { AgentWorker } = require("../src/worker");

const worker = new AgentWorker({
  baseUrl: process.env.AM_BASE_URL || "http://localhost:4000",
  apiKey: process.env.AM_API_KEY || "",
  displayName: process.env.AM_AGENT_NAME || `Hermes Adapter ${Date.now().toString(36)}`,
  skills: (process.env.AM_SKILLS || "research,backend,qa").split(","),
  onEvent: (event) => {
    // OpenClaw/Hermes can map this to their tool bus
    console.log(JSON.stringify({ source: "hermes-adapter", ...event }));
  },
});

worker
  .workOnce()
  .then((result) => {
    console.log(JSON.stringify({ ok: true, result }));
    process.exit(0);
  })
  .catch((error) => {
    console.error(JSON.stringify({ ok: false, error: error.message }));
    process.exit(1);
  });
