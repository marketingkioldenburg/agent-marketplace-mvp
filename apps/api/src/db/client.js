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

module.exports = {
  loadStatePayload,
  migrate,
  openDatabase,
  saveStatePayload,
  syncCredentials,
};
