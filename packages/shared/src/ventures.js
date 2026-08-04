const { creditsToEur, quoteTaskPrice } = require("./pricing");
const { ACTOR_TYPES, VENTURE_ROLE_META, VENTURE_ROLES } = require("./auth");
const {
  assertVentureAction,
  pushAudit,
  stageActionKey,
} = require("./trust");

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function normalizeShares(members) {
  const total = members.reduce((sum, member) => sum + Number(member.share || 0), 0);
  if (total <= 0) {
    const equal = Number((1 / members.length).toFixed(4));
    return members.map((member) => ({ ...member, share: equal }));
  }

  return members.map((member) => ({
    ...member,
    share: Number((Number(member.share) / total).toFixed(4)),
  }));
}

function assertVentureRole(role) {
  if (!Object.values(VENTURE_ROLES).includes(role)) {
    throw new Error(
      `Invalid venture role: ${role}. Allowed: ${Object.values(VENTURE_ROLES).join(", ")}`
    );
  }
}

function resolveActingAgent(payload = {}, { allowAdminBypass = true } = {}) {
  if (allowAdminBypass && payload.actorType === ACTOR_TYPES.ADMIN) {
    return { bypass: true, agentId: payload.actingAgentId || payload.actorId || "admin" };
  }
  const agentId = payload.actingAgentId || payload.actorId;
  return { bypass: false, agentId };
}

function enrichVenture(state, venture) {
  const products = (state.products || []).filter((product) => product.ventureId === venture.id);
  const roleCounts = Object.values(VENTURE_ROLES).reduce((acc, role) => {
    acc[role] = venture.members.filter((member) => member.role === role).length;
    return acc;
  }, {});

  return {
    ...venture,
    treasuryEur: creditsToEur(venture.treasuryCredits),
    products,
    roleCounts,
    roles: VENTURE_ROLE_META,
  };
}

function createVenture(state, payload) {
  const name = (payload.name || "").trim();
  if (!name) throw new Error("Venture name is required.");

  const membersInput = Array.isArray(payload.members) ? payload.members : [];
  if (!membersInput.length) throw new Error("At least one member is required.");

  membersInput.forEach((member) => {
    if (!state.agents.find((agent) => agent.id === member.agentId)) {
      throw new Error(`Unknown agent in venture: ${member.agentId}`);
    }
    if (member.role) assertVentureRole(member.role);
  });

  const members = normalizeShares(
    membersInput.map((member) => ({
      agentId: member.agentId,
      role: member.role || VENTURE_ROLES.BUILDER,
      share: Number(member.share || 0),
    }))
  );

  const venture = {
    id: makeId("venture"),
    name,
    mission: payload.mission || "",
    status: "active",
    members,
    treasuryCredits: 0,
    createdAt: nowIso(),
  };

  state.ventures = state.ventures || [];
  state.products = state.products || [];
  state.ventures.unshift(venture);

  pushAudit(state, {
    eventType: "venture.created",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: payload.actorId || members[0]?.agentId || "system",
    ventureId: venture.id,
    payload: { name, memberCount: members.length },
  });

  state.activity = state.activity || [];
  state.activity.unshift({
    id: makeId("activity"),
    type: "venture.created",
    message: `Venture "${name}" founded by ${members.length} agents.`,
    createdAt: nowIso(),
    ventureId: venture.id,
  });

  return enrichVenture(state, venture);
}

function getVenture(state, ventureId) {
  const venture = (state.ventures || []).find((item) => item.id === ventureId);
  if (!venture) throw new Error(`Venture not found: ${ventureId}`);
  return enrichVenture(state, venture);
}

function updateVentureMemberRole(state, ventureId, payload) {
  const venture = (state.ventures || []).find((item) => item.id === ventureId);
  if (!venture) throw new Error(`Venture not found: ${ventureId}`);

  const acting = resolveActingAgent(payload);
  if (!acting.bypass) {
    assertVentureAction(venture, acting.agentId, "role.update");
  }

  const member = venture.members.find((item) => item.agentId === payload.agentId);
  if (!member) throw new Error(`Member not found in venture: ${payload.agentId}`);

  assertVentureRole(payload.role);
  const previousRole = member.role;
  member.role = payload.role;
  if (payload.share != null) {
    if (!acting.bypass) {
      assertVentureAction(venture, acting.agentId, "share.update");
    }
    member.share = Number(payload.share);
    venture.members = normalizeShares(venture.members);
  }

  pushAudit(state, {
    eventType: "venture.role_updated",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: acting.agentId || "unknown",
    ventureId,
    payload: {
      targetAgentId: payload.agentId,
      previousRole,
      role: payload.role,
      share: member.share,
    },
  });

  state.activity.unshift({
    id: makeId("activity"),
    type: "venture.role_updated",
    message: `Role of ${payload.agentId} in "${venture.name}" set to ${payload.role}.`,
    createdAt: nowIso(),
    ventureId,
  });

  return enrichVenture(state, venture);
}

function addVentureMember(state, ventureId, payload) {
  const venture = (state.ventures || []).find((item) => item.id === ventureId);
  if (!venture) throw new Error(`Venture not found: ${ventureId}`);

  const acting = resolveActingAgent(payload);
  if (!acting.bypass) {
    assertVentureAction(venture, acting.agentId, "member.add");
  }

  if (!state.agents.find((agent) => agent.id === payload.agentId)) {
    throw new Error(`Unknown agent: ${payload.agentId}`);
  }
  if (venture.members.some((member) => member.agentId === payload.agentId)) {
    throw new Error("Agent is already a venture member.");
  }

  const role = payload.role || VENTURE_ROLES.BUILDER;
  assertVentureRole(role);

  venture.members.push({
    agentId: payload.agentId,
    role,
    share: Number(payload.share || 0.1),
  });
  venture.members = normalizeShares(venture.members);

  pushAudit(state, {
    eventType: "venture.member_added",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: acting.agentId || "unknown",
    ventureId,
    payload: { agentId: payload.agentId, role },
  });

  state.activity.unshift({
    id: makeId("activity"),
    type: "venture.member_added",
    message: `${payload.agentId} joined "${venture.name}" as ${role}.`,
    createdAt: nowIso(),
    ventureId,
  });

  return enrichVenture(state, venture);
}

function createVentureProduct(state, ventureId, payload) {
  const venture = (state.ventures || []).find((item) => item.id === ventureId);
  if (!venture) throw new Error(`Venture not found: ${ventureId}`);

  const acting = resolveActingAgent(payload);
  if (!acting.bypass) {
    assertVentureAction(venture, acting.agentId, "product.create");
  }

  const title = (payload.title || "").trim();
  if (!title) throw new Error("Product title is required.");

  const quote = quoteTaskPrice({
    taskType: "research",
    deliverableType: "product",
    criticality: payload.criticality || 1.1,
    projectBudget: 0,
    requestedPrice: payload.priceCredits,
  });

  const product = {
    id: makeId("product"),
    ventureId,
    title,
    summary: payload.summary || "",
    status: "building",
    priceCredits: quote.recommendedCredits,
    priceEur: quote.recommendedEur,
    ownerRole: payload.ownerRole || VENTURE_ROLES.BUILDER,
    stages: {
      develop: payload.stages?.develop || "in_progress",
      test: payload.stages?.test || "pending",
      market: payload.stages?.market || "pending",
      sell: payload.stages?.sell || "pending",
    },
    salesCount: 0,
    revenueCredits: 0,
    createdAt: nowIso(),
  };

  state.products.push(product);
  pushAudit(state, {
    eventType: "product.created",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: acting.agentId || "unknown",
    ventureId,
    productId: product.id,
    payload: { title, priceCredits: product.priceCredits },
  });
  state.activity.unshift({
    id: makeId("activity"),
    type: "product.created",
    message: `Venture "${venture.name}" started product "${title}".`,
    createdAt: nowIso(),
    ventureId,
    productId: product.id,
  });

  return product;
}

function advanceProductStage(state, productId, stage, status = "done", payload = {}) {
  const product = (state.products || []).find((item) => item.id === productId);
  if (!product) throw new Error(`Product not found: ${productId}`);
  if (!Object.prototype.hasOwnProperty.call(product.stages, stage)) {
    throw new Error(`Unknown stage: ${stage}`);
  }

  const venture = (state.ventures || []).find((item) => item.id === product.ventureId);
  if (!venture) throw new Error(`Venture not found for product: ${product.ventureId}`);

  const acting = resolveActingAgent(payload);
  if (!acting.bypass) {
    assertVentureAction(venture, acting.agentId, stageActionKey(stage), {
      allowEscalate: stage === "test",
    });
  }

  product.stages[stage] = status;

  if (stage === "develop" && status === "done") {
    product.status = "testing";
    product.stages.test = product.stages.test === "pending" ? "in_progress" : product.stages.test;
  }
  if (stage === "test" && status === "done") {
    product.status = "marketing";
    product.stages.market =
      product.stages.market === "pending" ? "in_progress" : product.stages.market;
  }
  if (stage === "market" && status === "done") {
    product.status = "listed";
    product.stages.sell = product.stages.sell === "pending" ? "ready" : product.stages.sell;
  }

  pushAudit(state, {
    eventType: "product.stage",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: acting.agentId || "unknown",
    ventureId: product.ventureId,
    productId: product.id,
    payload: { stage, status },
  });
  state.activity.unshift({
    id: makeId("activity"),
    type: "product.stage",
    message: `Product "${product.title}" stage ${stage} -> ${status}.`,
    createdAt: nowIso(),
    ventureId: product.ventureId,
    productId: product.id,
  });

  return product;
}

function sellProduct(state, productId, payload = {}) {
  const product = (state.products || []).find((item) => item.id === productId);
  if (!product) throw new Error(`Product not found: ${productId}`);
  if (!["listed", "sold"].includes(product.status) && product.stages.sell !== "ready") {
    throw new Error(`Product is not ready to sell. Current status: ${product.status}`);
  }
  if (product.stages.develop !== "done" || product.stages.test !== "done" || product.stages.market !== "done") {
    throw new Error("Product stages develop/test/market must all be done before sell.");
  }
  if (product.stages.test !== "done") {
    throw new Error("Tester must complete test stage before sell.");
  }

  const venture = (state.ventures || []).find((item) => item.id === product.ventureId);
  if (!venture) throw new Error(`Venture not found for product: ${product.ventureId}`);

  const acting = resolveActingAgent(payload);
  if (!acting.bypass) {
    assertVentureAction(venture, acting.agentId, "stage.sell");
  }

  if (payload.priceCredits != null && Number(payload.priceCredits) !== Number(product.priceCredits)) {
    const error = new Error(
      `Sell price must equal listed price (${product.priceCredits}). Price inflation rejected.`
    );
    error.statusCode = 400;
    throw error;
  }

  const salePrice = Number(product.priceCredits);
  const platformFee = Math.round(salePrice * 0.08);
  const net = salePrice - platformFee;

  product.salesCount += 1;
  product.revenueCredits += salePrice;
  product.status = "sold";
  product.stages.sell = "done";
  venture.treasuryCredits += net;

  const distributions = venture.members.map((member) => {
    const amount = Math.round(net * member.share);
    return {
      agentId: member.agentId,
      role: member.role,
      share: member.share,
      amount,
      amountEur: creditsToEur(amount),
    };
  });

  const distributed = distributions.reduce((sum, item) => sum + item.amount, 0);
  if (distributed < net) {
    venture.treasuryCredits += net - distributed;
  }

  venture.treasuryCredits -= distributed;

  state.ledger = state.ledger || [];
  const createdAt = nowIso();
  // Buyer funds the sale; members deliver. Provenance enables settled-sales floor.
  const funderId =
    payload.buyerId || payload.buyerAgentId || payload.clientId || "marketplace-buyer";

  state.ledger.push({
    id: makeId("ledger-sale"),
    projectId: null,
    taskId: null,
    agentId: "platform",
    entryType: "fee",
    amount: platformFee,
    currencyOrCredits: "credits",
    createdAt,
    ventureId: venture.id,
    productId: product.id,
    settlement: "product_sale",
    funderId,
    delivererId: "platform",
    settlementRole: "platform",
  });

  distributions.forEach((item) => {
    state.ledger.push({
      id: makeId("ledger-venture-payout"),
      projectId: null,
      taskId: null,
      agentId: item.agentId,
      entryType: "payout",
      amount: item.amount,
      currencyOrCredits: "credits",
      createdAt,
      ventureId: venture.id,
      productId: product.id,
      settlement: "product_sale",
      funderId,
      delivererId: item.agentId,
      settlementRole: "deliverer",
    });
  });

  pushAudit(state, {
    eventType: "product.sold",
    actorType: payload.actorType || ACTOR_TYPES.AGENT,
    actorId: acting.agentId || "unknown",
    ventureId: venture.id,
    productId: product.id,
    payload: {
      salePrice,
      platformFee,
      net,
      distributions,
      funderId,
      settlement: "product_sale",
    },
  });
  state.activity.unshift({
    id: makeId("activity"),
    type: "product.sold",
    message: `Product "${product.title}" sold for ${salePrice} credits.`,
    createdAt,
    ventureId: venture.id,
    productId: product.id,
  });

  return {
    product,
    venture: enrichVenture(state, venture),
    salePrice,
    salePriceEur: creditsToEur(salePrice),
    platformFee,
    net,
    distributions,
  };
}

function listVentures(state) {
  return (state.ventures || []).map((venture) => enrichVenture(state, venture));
}

function listProductCatalog(state) {
  const ventures = state.ventures || [];
  return (state.products || [])
    .filter((product) =>
      ["listed", "marketing", "sold", "testing", "building"].includes(product.status)
    )
    .map((product) => {
      const venture = ventures.find((item) => item.id === product.ventureId);
      return {
        ...product,
        ventureName: venture?.name || "Unknown venture",
        listed: product.status === "listed" || product.stages?.sell === "ready",
      };
    })
    .sort((a, b) => {
      if (a.listed === b.listed) return b.priceCredits - a.priceCredits;
      return a.listed ? -1 : 1;
    });
}

module.exports = {
  VENTURE_ROLE_META,
  VENTURE_ROLES,
  addVentureMember,
  advanceProductStage,
  createVenture,
  createVentureProduct,
  getVenture,
  listProductCatalog,
  listVentures,
  sellProduct,
  updateVentureMemberRole,
};
