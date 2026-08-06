const fs = require("fs");
const path = require("path");
const { cloneState } = require("../../../packages/shared/src/marketplace");
const { ensureAgentCredentials, sanitizeCredentialsForPersistence } = require("../../../packages/shared/src/auth");
const {
  loadStatePayload,
  openDatabase,
  saveStatePayload,
  syncCredentials,
  insertAuditEvents,
  listAuditEvents,
} = require("./db/client");
const { domainTablesEnabled, ensureDomainSchema, projectDomainTables } = require("./db/domain");

const dataDir = path.join(__dirname, "..", "data");
const stateFile = path.join(dataDir, "state.json");
const pgliteDir = path.join(dataDir, "pglite");

let state = null;
let db = null;
let backend = "file";
let saveTimer = null;
let readyPromise = null;

function ensureDataDir() {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

function normalizeState(raw) {
  const base = cloneState();
  const merged = {
    ...base,
    ...raw,
    activity: raw.activity || base.activity || [],
    applications: raw.applications || base.applications || [],
    agents: raw.agents || base.agents,
    assignments: raw.assignments || base.assignments,
    auditEvents: raw.auditEvents || base.auditEvents || [],
    deliverables: raw.deliverables || base.deliverables,
    disputes: raw.disputes || base.disputes,
    ledger: raw.ledger || base.ledger,
    milestones: raw.milestones || base.milestones,
    products: !raw.products || !raw.products.length ? base.products || [] : raw.products,
    projects: raw.projects || base.projects,
    reviews: raw.reviews || base.reviews,
    tasks: raw.tasks || base.tasks,
    ventures: !raw.ventures || !raw.ventures.length ? base.ventures || [] : raw.ventures,
    credentials: raw.credentials || {},
    sessions: raw.sessions || [],
  };
  merged._pendingAudit = [];
  const sealed = ensureAgentCredentials(merged);
  try {
    const { sealAuditEvents } = require("../../../packages/shared/src/trust");
    sealAuditEvents(sealed);
  } catch {
    // trust module optional during early boot
  }
  return sealed;
}

function readFileState() {
  ensureDataDir();
  if (!fs.existsSync(stateFile)) {
    return normalizeState(cloneState());
  }
  try {
    return normalizeState(JSON.parse(fs.readFileSync(stateFile, "utf8")));
  } catch (error) {
    return normalizeState(cloneState());
  }
}

function writeFileState(payload) {
  ensureDataDir();
  const { _pendingAudit, credentials, ...rest } = payload || {};
  const serializable = {
    ...rest,
    credentials: sanitizeCredentialsForPersistence(credentials || payload?.credentials || {}),
  };
  // keep in-memory plaintext keys; only strip on disk
  writeFileSyncSafe(serializable);
}

function writeFileSyncSafe(payload) {
  fs.writeFileSync(stateFile, JSON.stringify(payload, null, 2), "utf8");
}

async function persistNow() {
  const pending = state?._pendingAudit || [];
  if (state) state._pendingAudit = [];
  writeFileState(state);
  if (db) {
    const { _pendingAudit, credentials, ...rest } = state || {};
    const serializable = {
      ...rest,
      credentials: sanitizeCredentialsForPersistence(credentials || {}),
    };
    await saveStatePayload(db, serializable);
    await syncCredentials(db, state.credentials || {});
    if (pending.length) {
      await insertAuditEvents(db, pending);
    }
    try {
      await projectDomainTables(db, state);
    } catch (error) {
      console.warn("[store] domain projection skipped:", error.message);
    }
  }
}

async function initStore() {
  if (readyPromise) return readyPromise;

  readyPromise = (async () => {
    ensureDataDir();
    try {
      db = await openDatabase({
        databaseUrl: process.env.DATABASE_URL || "",
        pgliteDir,
      });
      backend = db.kind;
      try {
        await ensureDomainSchema(db);
      } catch (error) {
        console.warn("[store] domain schema skipped:", error.message);
      }
      const payload = await loadStatePayload(db);
      if (payload) {
        state = normalizeState(payload);
      } else {
        state = readFileState();
        await saveStatePayload(db, state);
        await syncCredentials(db, state.credentials || {});
      }
    } catch (error) {
      console.warn(`[store] Database unavailable (${error.message}). Falling back to file store.`);
      db = null;
      backend = "file";
      state = readFileState();
    }

    writeFileState(state);
    return {
      backend,
      state,
    };
  })();

  return readyPromise;
}

function getState() {
  if (!state) {
    state = readFileState();
  }
  return state;
}

function getStoreInfo() {
  return {
    backend,
    stateFile,
    pgliteDir,
    databaseUrlSet: Boolean(process.env.DATABASE_URL),
    domainTables: domainTablesEnabled(),
  };
}

function saveState() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    persistNow().catch((error) => {
      console.error("[store] Failed to persist state:", error.message);
    });
    saveTimer = null;
  }, 50);
}

async function resetState() {
  state = normalizeState(cloneState());
  await persistNow();
  return state;
}

async function getAuditEvents({ projectId = null, limit = 200 } = {}) {
  const memory = (getState().auditEvents || []).filter((item) =>
    projectId ? item.projectId === projectId : true
  );
  if (!db) {
    return memory.slice(0, limit);
  }
  try {
    const rows = await listAuditEvents(db, { projectId, limit });
    if (rows.length) {
      return rows.map((row) => ({
        id: row.id,
        seq: row.seq,
        createdAt: row.created_at,
        actorType: row.actor_type,
        actorId: row.actor_id,
        eventType: row.event_type,
        projectId: row.project_id,
        taskId: row.task_id,
        ventureId: row.venture_id,
        productId: row.product_id,
        criteriaHash: row.criteria_hash,
        payload: row.payload,
      }));
    }
  } catch (error) {
    console.warn("[store] audit query failed:", error.message);
  }
  return memory.slice(0, limit);
}

module.exports = {
  getAuditEvents,
  getState,
  getStoreInfo,
  initStore,
  persistNow,
  resetState,
  saveState,
  stateFile,
};
