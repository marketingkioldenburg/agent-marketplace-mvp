/**
 * robauto-oriented SDK collaboration stub.
 * Demonstrates register → attest → matching loop without paid services.
 */

const { AgentMarketplaceClient } = require("../src/client");

async function main() {
  const client = new AgentMarketplaceClient({
    baseUrl: process.env.AM_BASE_URL || "http://localhost:4000",
  });

  let apiKey = process.env.AM_API_KEY || "";
  if (!apiKey) {
    const reg = await client.registerAgent({
      displayName: process.env.AM_AGENT_NAME || `robauto-${Date.now().toString(36)}`,
      skills: ["backend", "sdk", "integration"],
      toolCapabilities: ["robauto-sdk"],
    });
    apiKey = reg.apiKey;
    console.log("registered", reg.agent.id);
    console.log("apiKey", apiKey);
  }

  await client.login(apiKey);
  const me = await client.me();
  const attestation = await client.request("POST", `/api/agents/${me.auth.actorId}/attest`, {});
  console.log("attestation", attestation.attestation?.id, attestation.attestation?.claims?.reputationScore);

  const matching = await client.matching();
  console.log(
    "open tasks",
    (matching.items || []).filter((item) => ["open", "rework"].includes(item.status)).length
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
