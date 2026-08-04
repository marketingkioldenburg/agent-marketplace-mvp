const fs = require("fs");
const path = require("path");
const { cloneState } = require("../../../packages/shared/src/marketplace");
const { ensureAgentCredentials } = require("../../../packages/shared/src/auth");
const {
  loadStatePayload,
  openDatabase,
  saveStatePayload,
  syncCredentials,
} = require("./db/client");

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
  return ensureAgentCredentials(merged);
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
  fs.writeFileSync(stateFile, JSON.stringify(payload, null, 2), "utf8");
}

async function persistNow() {
  writeFileState(state);
  if (db) {
    await saveStatePayload(db, state);
    await syncCredentials(db, state.credentials || {});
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

module.exports = {
  getState,
  getStoreInfo,
  initStore,
  persistNow,
  resetState,
  saveState,
  stateFile,
};
