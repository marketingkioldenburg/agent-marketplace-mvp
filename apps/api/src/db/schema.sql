-- Agent Marketplace persistence schema (Postgres / PGlite compatible)

CREATE TABLE IF NOT EXISTS app_state (
  id TEXT PRIMARY KEY,
  payload JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agent_credentials (
  agent_id TEXT PRIMARY KEY,
  api_key_hash TEXT NOT NULL,
  api_key_prefix TEXT NOT NULL,
  actor_type TEXT NOT NULL DEFAULT 'agent',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  seq BIGSERIAL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  actor_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  project_id TEXT,
  task_id TEXT,
  venture_id TEXT,
  product_id TEXT,
  criteria_hash TEXT,
  payload JSONB NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_events_project ON audit_events (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_type ON audit_events (event_type, created_at DESC);

