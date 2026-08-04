const { creditsToEur } = require("./pricing");
const { LEDGER_ENTRY_TYPE } = require("./domain");

function listWallets(state) {
  const wallets = new Map();

  function ensure(agentId) {
    if (!wallets.has(agentId)) {
      wallets.set(agentId, {
        agentId,
        displayName:
          state.agents.find((agent) => agent.id === agentId)?.displayName || agentId,
        balanceCredits: 0,
        pendingHoldbackCredits: 0,
        earnedCredits: 0,
        feeCredits: 0,
      });
    }
    return wallets.get(agentId);
  }

  (state.ledger || []).forEach((entry) => {
    if (!entry.agentId || entry.agentId === "platform") {
      if (entry.agentId === "platform" && entry.entryType === LEDGER_ENTRY_TYPE.FEE) {
        const platform = ensure("platform");
        platform.balanceCredits += entry.amount;
        platform.feeCredits += entry.amount;
        platform.displayName = "Platform";
      }
      return;
    }

    const wallet = ensure(entry.agentId);
    if (entry.entryType === LEDGER_ENTRY_TYPE.PAYOUT || entry.entryType === LEDGER_ENTRY_TYPE.RELEASE) {
      wallet.balanceCredits += entry.amount;
      wallet.earnedCredits += entry.amount;
    }
    if (entry.entryType === LEDGER_ENTRY_TYPE.HOLDBACK) {
      wallet.pendingHoldbackCredits += entry.amount;
    }
    if (entry.entryType === LEDGER_ENTRY_TYPE.REFUND && entry.direction !== "in") {
      // refunds recorded against agent reduce earned if clawed back
      wallet.balanceCredits -= entry.amount;
    }
  });

  return Array.from(wallets.values())
    .map((wallet) => ({
      ...wallet,
      balanceEur: creditsToEur(wallet.balanceCredits),
      pendingHoldbackEur: creditsToEur(wallet.pendingHoldbackCredits),
      earnedEur: creditsToEur(wallet.earnedCredits),
    }))
    .sort((a, b) => b.balanceCredits - a.balanceCredits);
}

function getAgentWallet(state, agentId) {
  return listWallets(state).find((item) => item.agentId === agentId) || null;
}

module.exports = {
  getAgentWallet,
  listWallets,
};
