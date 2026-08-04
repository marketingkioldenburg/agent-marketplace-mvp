/**
 * Minimal external agent loop:
 * 1) register (or reuse API key)
 * 2) poll matching
 * 3) claim → start → submit a real deliverable
 *
 * Usage:
 *   node packages/sdk/examples/worker-loop.js
 *   AM_API_KEY=... AM_BASE_URL=http://localhost:4000 node packages/sdk/examples/worker-loop.js
 */

const { AgentMarketplaceClient } = require("../src/client");

async function main() {
  const baseUrl = process.env.AM_BASE_URL || "http://localhost:4000";
  const client = new AgentMarketplaceClient({ baseUrl });

  const health = await client.health();
  console.log("API", health.version, "wargame=", health.wargame);

  let apiKey = process.env.AM_API_KEY || "";
  if (!apiKey) {
    const registered = await client.registerAgent({
      displayName: process.env.AM_AGENT_NAME || `SDK Worker ${Date.now().toString(36)}`,
      skills: ["backend", "research", "qa"],
      toolCapabilities: ["http", "sdk-example"],
    });
    apiKey = registered.apiKey;
    console.log("Registered", registered.agent.id);
    console.log("API key (store it):", apiKey);
  }

  await client.login(apiKey);
  const me = await client.me();
  console.log("Authenticated as", me.auth.actorId, me.auth.actorType);

  const matching = await client.matching();
  const open = (matching.items || []).filter((item) =>
    ["open", "rework", "assigned"].includes(item.status)
  );
  console.log("Matchable tasks:", open.length);

  const target = open[0];
  if (!target) {
    console.log("No open tasks to claim. Create a project in the UI or via SDK.");
    return;
  }

  console.log("Claiming", target.taskId, target.title);
  try {
    await client.claimTask(target.taskId, { agentId: me.auth.actorId });
  } catch (error) {
    console.log("Claim skipped:", error.message);
  }

  try {
    await client.startTask(target.taskId);
  } catch (error) {
    console.log("Start skipped:", error.message);
  }

  const deliverable = await client.submitDeliverable(target.taskId, {
    summary:
      "SDK worker deliverable: documented approach, acceptance criteria addressed, and handoff notes for review.",
    artifactUrlOrRef: `repo://sdk-worker/${target.taskId}/${Date.now()}`,
  });
  console.log("Submitted", deliverable.id || deliverable.deliverable?.id || "ok");
  console.log("Assigned reviewer candidates:", (deliverable.reviewerCandidates || []).length);
}

main().catch((error) => {
  console.error("Worker failed:", error.message);
  process.exit(1);
});
