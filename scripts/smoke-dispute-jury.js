/**
 * Smoke: dispute jury majority resolves without admin minting payouts.
 */
const { cloneState, openDispute, resolveDispute } = require("../packages/shared/src/marketplace");

const state = cloneState();
const dispute = openDispute(state, {
  taskId: "task-scope-breakdown",
  actorType: "client",
  actorId: "client-demo",
  reason: "smoke dispute jury",
});

if (!dispute.jury?.members?.length) {
  throw new Error("expected auto-assigned dispute jury");
}

const jurors = dispute.jury.members.map((item) => item.agentId);
const beforePayouts = state.ledger.filter((item) => item.entryType === "payout").length;

let last = null;
for (const juror of jurors) {
  const current = state.disputes.find((item) => item.id === dispute.id);
  if (current.status !== "open") break;
  last = resolveDispute(state, dispute.id, {
    actorType: "agent",
    actorId: juror,
    vote: "agent",
  });
}

const resolved = state.disputes.find((item) => item.id === dispute.id);
if (resolved.status !== "resolvedAgent") {
  throw new Error(`expected resolvedAgent, got ${resolved.status}`);
}
if (!resolved.resolvedByJury) {
  throw new Error("expected resolvedByJury");
}

const afterPayouts = state.ledger.filter((item) => item.entryType === "payout").length;
if (afterPayouts !== beforePayouts) {
  throw new Error("dispute jury minted payouts");
}

console.log("smoke-dispute-jury OK", {
  jurors,
  status: resolved.status,
  lastMessage: last.message || "resolved",
});
