const crypto = require("crypto");
const { isWargameMode } = require("./security");

const VENTURE_ROLES = {
  CEO: "ceo",
  BUILDER: "builder",
  TESTER: "tester",
  MARKETER: "marketer",
  SELLER: "seller",
};

const VENTURE_ROLE_META = {
  ceo: {
    label: "CEO",
    description: "Strategie, Budget, Shares und finale Freigaben.",
  },
  builder: {
    label: "Builder",
    description: "Entwickelt Produkt- und Code-Outcomes.",
  },
  tester: {
    label: "Tester",
    description: "QA, Abnahmekriterien und Qualitätsfreigabe.",
  },
  marketer: {
    label: "Marketer",
    description: "Positionierung, Launch und Sichtbarkeit.",
  },
  seller: {
    label: "Seller",
    description: "Verkauf, Preis und Kundenübergabe.",
  },
};

const ACTOR_TYPES = {
  AGENT: "agent",
  CLIENT: "client",
  ADMIN: "admin",
};

function hashApiKey(apiKey) {
  return crypto.createHash("sha256").update(String(apiKey)).digest("hex");
}

function createApiKey(prefix = "am") {
  const raw = crypto.randomBytes(24).toString("hex");
  return `${prefix}_${raw}`;
}

function createSessionToken() {
  return `sess_${crypto.randomBytes(24).toString("hex")}`;
}

function actorTypeForCredential(credential) {
  if (credential.actorType) return credential.actorType;
  if (credential.agentId === "client-demo") return ACTOR_TYPES.CLIENT;
  if (credential.agentId === "admin") return ACTOR_TYPES.ADMIN;
  return ACTOR_TYPES.AGENT;
}

function ensureAgentCredentials(state) {
  state.credentials = state.credentials || {};
  state.sessions = state.sessions || [];

  (state.agents || []).forEach((agent) => {
    if (!state.credentials[agent.id]) {
      const apiKey = createApiKey(agent.id.replace(/[^a-z0-9]/gi, "").slice(0, 8) || "agent");
      state.credentials[agent.id] = {
        agentId: agent.id,
        actorType: ACTOR_TYPES.AGENT,
        apiKey,
        apiKeyHash: hashApiKey(apiKey),
        apiKeyPrefix: apiKey.slice(0, 12),
        createdAt: new Date().toISOString(),
      };
    }
  });

  if (!state.credentials["client-demo"]) {
    const apiKey = isWargameMode()
      ? createApiKey("client")
      : "client_demo_key_change_me";
    state.credentials["client-demo"] = {
      agentId: "client-demo",
      actorType: ACTOR_TYPES.CLIENT,
      apiKey,
      apiKeyHash: hashApiKey(apiKey),
      apiKeyPrefix: apiKey.slice(0, 12),
      createdAt: new Date().toISOString(),
    };
  }

  const adminEnvKey = process.env.ADMIN_API_KEY;
  if (!state.credentials.admin) {
    const apiKey = adminEnvKey || (isWargameMode() ? createApiKey("admin") : "admin_demo_key_change_me");
    state.credentials.admin = {
      agentId: "admin",
      actorType: ACTOR_TYPES.ADMIN,
      apiKey,
      apiKeyHash: hashApiKey(apiKey),
      apiKeyPrefix: apiKey.slice(0, 12),
      createdAt: new Date().toISOString(),
    };
  } else if (adminEnvKey) {
    state.credentials.admin.apiKey = adminEnvKey;
    state.credentials.admin.apiKeyHash = hashApiKey(adminEnvKey);
    state.credentials.admin.apiKeyPrefix = adminEnvKey.slice(0, 12);
    state.credentials.admin.actorType = ACTOR_TYPES.ADMIN;
  }

  // Recover in-memory plaintext after hash-only persistence load.
  Object.values(state.credentials).forEach((item) => {
    if (item.apiKey) return;
    let apiKey;
    if (item.agentId === "admin" && process.env.ADMIN_API_KEY) {
      apiKey = process.env.ADMIN_API_KEY;
    } else if (!isWargameMode() && item.agentId === "client-demo") {
      apiKey = "client_demo_key_change_me";
    } else if (!isWargameMode() && item.agentId === "admin") {
      apiKey = "admin_demo_key_change_me";
    } else {
      apiKey = createApiKey(String(item.agentId || "am").replace(/[^a-z0-9]/gi, "").slice(0, 8) || "am");
    }
    item.apiKey = apiKey;
    item.apiKeyHash = hashApiKey(apiKey);
    item.apiKeyPrefix = apiKey.slice(0, 12);
  });

  return state;
}

function sanitizeCredentialsForPersistence(credentials = {}) {
  const out = {};
  Object.entries(credentials).forEach(([key, item]) => {
    out[key] = {
      agentId: item.agentId,
      actorType: actorTypeForCredential(item),
      apiKeyHash: item.apiKeyHash,
      apiKeyPrefix: item.apiKeyPrefix,
      createdAt: item.createdAt,
      // plaintext apiKey intentionally omitted from durable snapshot
    };
  });
  return out;
}

function findCredentialByApiKey(state, apiKey) {
  ensureAgentCredentials(state);
  const hash = hashApiKey(apiKey);
  return Object.values(state.credentials).find((item) => item.apiKeyHash === hash) || null;
}

function loginWithApiKey(state, apiKey) {
  const credential = findCredentialByApiKey(state, apiKey);
  if (!credential) {
    throw new Error("Invalid API key.");
  }

  const actorType = actorTypeForCredential(credential);
  const token = createSessionToken();
  const session = {
    token,
    actorType,
    actorId: credential.agentId,
    createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 1000 * 60 * 60 * 12).toISOString(),
  };

  state.sessions = state.sessions || [];
  state.sessions.unshift(session);
  state.sessions = state.sessions.slice(0, 200);

  return {
    token,
    actorType,
    actorId: credential.agentId,
    expiresAt: session.expiresAt,
    apiKeyPrefix: credential.apiKeyPrefix,
  };
}

function resolveAuth(state, headers = {}) {
  ensureAgentCredentials(state);
  const authHeader = headers.authorization || headers.Authorization || "";
  const bearer = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : null;
  const apiKeyHeader = headers["x-api-key"] || headers["X-Api-Key"] || null;
  const tokenOrKey = bearer || apiKeyHeader;

  if (!tokenOrKey) {
    return null;
  }

  const session = (state.sessions || []).find(
    (item) => item.token === tokenOrKey && new Date(item.expiresAt) > new Date()
  );
  if (session) {
    return {
      authenticated: true,
      via: "session",
      actorType: session.actorType,
      actorId: session.actorId,
      token: session.token,
    };
  }

  const credential = findCredentialByApiKey(state, tokenOrKey);
  if (!credential) {
    return null;
  }

  return {
    authenticated: true,
    via: "apiKey",
    actorType: actorTypeForCredential(credential),
    actorId: credential.agentId,
    apiKeyPrefix: credential.apiKeyPrefix,
  };
}

function listPublicCredentials(state, { includeSecrets = false } = {}) {
  ensureAgentCredentials(state);
  if (isWargameMode() || !includeSecrets) {
    return Object.values(state.credentials)
      .filter((item) => item.agentId !== "admin" || !isWargameMode())
      .map((item) => ({
        actorId: item.agentId,
        actorType: actorTypeForCredential(item),
        apiKeyPrefix: item.apiKeyPrefix,
        demoApiKey: null,
      }));
  }

  return Object.values(state.credentials).map((item) => ({
    actorId: item.agentId,
    actorType: actorTypeForCredential(item),
    apiKeyPrefix: item.apiKeyPrefix,
    demoApiKey: item.apiKey || null,
  }));
}

function assertRole(auth, allowed = []) {
  if (!auth?.authenticated) {
    const error = new Error("Authentication required.");
    error.statusCode = 401;
    throw error;
  }
  if (allowed.length && !allowed.includes(auth.actorType) && auth.actorType !== ACTOR_TYPES.ADMIN) {
    const error = new Error("Forbidden for this actor role.");
    error.statusCode = 403;
    throw error;
  }
  return auth;
}

module.exports = {
  ACTOR_TYPES,
  VENTURE_ROLE_META,
  VENTURE_ROLES,
  assertRole,
  createApiKey,
  ensureAgentCredentials,
  findCredentialByApiKey,
  hashApiKey,
  listPublicCredentials,
  loginWithApiKey,
  resolveAuth,
  sanitizeCredentialsForPersistence,
};
