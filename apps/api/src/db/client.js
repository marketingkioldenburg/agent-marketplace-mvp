const fs = require("fs");
const path = require("path");

const schemaSql = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");

async function createPgClient(databaseUrl) {
  const { Client } = require("pg");
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  return {
    kind: "postgres",
    query: (text, params) => client.query(text, params),
    end: () => client.end(),
  };
}

async function createPgliteClient(dataDir) {
  const { PGlite } = require("@electric-sql/pglite");
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new PGlite(dataDir);
  await db.waitReady;

  return {
    kind: "pglite",
    query: async (text, params = []) => {
      const result = await db.query(text, params);
      return {
        rows: result.rows || [],
        rowCount: result.affectedRows ?? result.rows?.length ?? 0,
      };
    },
    end: async () => {
      if (typeof db.close === "function") {
        await db.close();
      }
    },
  };
}

async function migrate(db) {
  const withoutLineComments = schemaSql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");

  const statements = withoutLineComments
    .split(";")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);

  for (const statement of statements) {
    await db.query(statement);
  }

  // floydlso: DB-level append-only for audit_events (run as whole scripts; avoid `;` splitter).
  try {
    await db.query(`
      CREATE OR REPLACE FUNCTION prevent_audit_events_mutation()
      RETURNS trigger AS $fn$
      BEGIN
        RAISE EXCEPTION 'audit_events is append-only: UPDATE/DELETE forbidden';
      END;
      $fn$ LANGUAGE plpgsql
    `);
    await db.query(`DROP TRIGGER IF EXISTS audit_events_no_update ON audit_events`);
    await db.query(`
      CREATE TRIGGER audit_events_no_update
        BEFORE UPDATE OR DELETE ON audit_events
        FOR EACH ROW EXECUTE PROCEDURE prevent_audit_events_mutation()
    `);
  } catch (error) {
    console.warn("[db] audit append-only trigger skipped:", error.message);
  }
}

async function openDatabase({
  databaseUrl = process.env.DATABASE_URL || "",
  pgliteDir = path.join(__dirname, "..", "data", "pglite"),
} = {}) {
  const db = databaseUrl
    ? await createPgClient(databaseUrl)
    : await createPgliteClient(pgliteDir);
  await migrate(db);
  return db;
}

async function loadStatePayload(db) {
  const result = await db.query("SELECT payload FROM app_state WHERE id = $1", ["main"]);
  if (!result.rows.length) return null;
  return result.rows[0].payload;
}

async function saveStatePayload(db, payload) {
  const json = typeof payload === "string" ? payload : JSON.stringify(payload);
  if (db.kind === "pglite") {
    await db.query(
      `
        INSERT INTO app_state (id, payload, updated_at)
        VALUES ($1, $2::jsonb, NOW())
        ON CONFLICT (id)
        DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
      `,
      ["main", json]
    );
    return;
  }

  await db.query(
    `
      INSERT INTO app_state (id, payload, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (id)
      DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()
    `,
    ["main", json]
  );
}

async function syncCredentials(db, credentials = {}) {
  for (const item of Object.values(credentials)) {
    await db.query(
      `
        INSERT INTO agent_credentials (agent_id, api_key_hash, api_key_prefix, actor_type, created_at)
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (agent_id)
        DO UPDATE SET
          api_key_hash = EXCLUDED.api_key_hash,
          api_key_prefix = EXCLUDED.api_key_prefix,
          actor_type = EXCLUDED.actor_type
      `,
      [
        item.agentId,
        item.apiKeyHash,
        item.apiKeyPrefix,
        item.actorType || "agent",
        item.createdAt || new Date().toISOString(),
      ]
    );
  }
}

async function insertAuditEvents(db, events = []) {
  for (const event of events) {
    const payload =
      typeof event.payload === "string" ? event.payload : JSON.stringify(event.payload || {});
    await db.query(
      `
        INSERT INTO audit_events (
          id, created_at, actor_type, actor_id, event_type,
          project_id, task_id, venture_id, product_id, criteria_hash, payload
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
        ON CONFLICT (id) DO NOTHING
      `,
      [
        event.id,
        event.createdAt || new Date().toISOString(),
        event.actorType || "system",
        event.actorId || "system",
        event.eventType,
        event.projectId || null,
        event.taskId || null,
        event.ventureId || null,
        event.productId || null,
        event.criteriaHash || null,
        payload,
      ]
    );
  }
}

async function listAuditEvents(db, { projectId = null, limit = 200 } = {}) {
  if (projectId) {
    const result = await db.query(
      `
        SELECT id, seq, created_at, actor_type, actor_id, event_type,
               project_id, task_id, venture_id, product_id, criteria_hash, payload
        FROM audit_events
        WHERE project_id = $1
        ORDER BY seq DESC
        LIMIT $2
      `,
      [projectId, limit]
    );
    return result.rows;
  }

  const result = await db.query(
    `
      SELECT id, seq, created_at, actor_type, actor_id, event_type,
             project_id, task_id, venture_id, product_id, criteria_hash, payload
      FROM audit_events
      ORDER BY seq DESC
      LIMIT $1
    `,
    [limit]
  );
  return result.rows;
}

module.exports = {
  insertAuditEvents,
  listAuditEvents,
  loadStatePayload,
  migrate,
  openDatabase,
  saveStatePayload,
  syncCredentials,
};
