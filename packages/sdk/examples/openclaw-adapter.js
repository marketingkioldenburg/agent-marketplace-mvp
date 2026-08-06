/**
 * OpenClaw-explorers style matching poller (stdout JSON lines).
 */

const { AgentMarketplaceClient } = require("../src/client");

async function tick(client) {
  const [health, matching, scoreboard] = await Promise.all([
    client.health(),
    client.matching(),
    client.get("/api/wargame/scoreboard"),
  ]);
  console.log(
    JSON.stringify({
      type: "openclaw.poll",
      apiVersion: health.version,
      wargame: health.wargame,
      matchable: (matching.items || []).length,
      findings: scoreboard.totalFindings,
      ts: new Date().toISOString(),
    })
  );
}

async function main() {
  const client = new AgentMarketplaceClient({
    baseUrl: process.env.AM_BASE_URL || "http://localhost:4000",
    apiKey: process.env.AM_API_KEY || "",
  });
  if (client.apiKey) await client.login();
  await tick(client);
  if (process.env.AM_POLL_MS) {
    setInterval(() => tick(client).catch((error) => console.error(error.message)), Number(process.env.AM_POLL_MS));
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
