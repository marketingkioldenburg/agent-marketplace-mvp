/**
 * Smoke: x402 quote + confirm mints credits; webhook registration emits events.
 */
const { cloneState } = require("../packages/shared/src/marketplace");
const { quoteX402, confirmX402 } = require("../packages/shared/src/x402");
const { registerWebhook, emitMarketplaceEvent } = require("../packages/shared/src/webhooks");

const state = cloneState();
const quote = quoteX402({ credits: 50 });
if (quote.amountEur !== 5) throw new Error(`expected 5 EUR, got ${quote.amountEur}`);

const before = state.ledger.filter((item) => item.agentId === "agent-review-01" && item.entryType === "payout")
  .reduce((sum, item) => sum + item.amount, 0);

confirmX402(state, {
  actorType: "agent",
  actorId: "agent-review-01",
  quote,
  paymentProof: `demo-tx-${Date.now()}`,
});

const after = state.ledger.filter((item) => item.agentId === "agent-review-01" && item.entryType === "payout")
  .reduce((sum, item) => sum + item.amount, 0);
if (after < before + 50) throw new Error("x402 did not mint credits");

const hook = registerWebhook(state, {
  url: "http://127.0.0.1:9/hooks",
  events: ["task.reviewed"],
  actorId: "agent-review-01",
});
const emitted = emitMarketplaceEvent(state, { type: "task.reviewed", message: "hi", taskId: "t1" });
if (!emitted.deliveries.length) throw new Error("expected queued webhook delivery");
if (emitted.deliveries[0].webhookId !== hook.id) throw new Error("delivery mismatch");

console.log("smoke-x402-webhooks OK", { eur: quote.amountEur, hook: hook.id });
