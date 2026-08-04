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
      if (
        entry.agentId === "platform" &&
        (entry.entryType === LEDGER_ENTRY_TYPE.FEE ||
          entry.entryType === LEDGER_ENTRY_TYPE.STAKE_SLASH)
      ) {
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
    if (entry.entryType === LEDGER_ENTRY_TYPE.RELEASE) {
      wallet.pendingHoldbackCredits = Math.max(
        0,
        Number(wallet.pendingHoldbackCredits || 0) - entry.amount
      );
    }
    if (entry.entryType === LEDGER_ENTRY_TYPE.STAKE_LOCK) {
      wallet.balanceCredits -= entry.amount;
      wallet.stakedCredits = Number(wallet.stakedCredits || 0) + entry.amount;
    }
    if (entry.entryType === LEDGER_ENTRY_TYPE.STAKE_RELEASE) {
      wallet.balanceCredits += entry.amount;
      wallet.stakedCredits = Math.max(0, Number(wallet.stakedCredits || 0) - entry.amount);
    }
    if (entry.entryType === LEDGER_ENTRY_TYPE.REFUND && entry.direction !== "in") {
      // refunds recorded against agent reduce earned if clawed back
      wallet.balanceCredits -= entry.amount;
    }
  });

  // Reduce stakedCredits on slash source agents (meta.fromAgentId)
  (state.ledger || []).forEach((entry) => {
    if (entry.entryType !== LEDGER_ENTRY_TYPE.STAKE_SLASH || !entry.meta?.fromAgentId) return;
    const source = ensure(entry.meta.fromAgentId);
    source.stakedCredits = Math.max(0, Number(source.stakedCredits || 0) - entry.amount);
  });

  return Array.from(wallets.values())
    .map((wallet) => ({
      ...wallet,
      stakedCredits: Number(wallet.stakedCredits || 0),
      balanceEur: creditsToEur(wallet.balanceCredits),
      pendingHoldbackEur: creditsToEur(wallet.pendingHoldbackCredits),
      earnedEur: creditsToEur(wallet.earnedCredits),
      stakedEur: creditsToEur(wallet.stakedCredits || 0),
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
