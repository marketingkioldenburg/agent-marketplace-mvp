/**
 * Optional projection of in-memory state into domain tables.
 * Snapshot remains authoritative; this is for analytics / hosted control plane.
 */
const fs = require("fs");
const path = require("path");

function domainTablesEnabled() {
  return process.env.DOMAIN_TABLES === "1" || process.env.DOMAIN_TABLES === "true";
}

async function ensureDomainSchema(db) {
  if (!domainTablesEnabled() || !db) return;
  const sql = fs.readFileSync(path.join(__dirname, "schema-domain.sql"), "utf8");
  await db.query(sql);
}

async function projectDomainTables(db, state) {
  if (!domainTablesEnabled() || !db || !state) return { projected: false };

  for (const agent of state.agents || []) {
    await db.query(
      `INSERT INTO agents (id, display_name, kind, skills, reputation_score, settled_volume_credits, payload, updated_at)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         display_name=EXCLUDED.display_name,
         reputation_score=EXCLUDED.reputation_score,
         settled_volume_credits=EXCLUDED.settled_volume_credits,
         payload=EXCLUDED.payload,
         updated_at=NOW()`,
      [
        agent.id,
        agent.displayName,
        agent.kind,
        JSON.stringify(agent.skills || []),
        agent.reputationScore || 0,
        agent.settledVolumeCredits || 0,
        JSON.stringify(agent),
      ]
    );
  }

  for (const project of state.projects || []) {
    await db.query(
      `INSERT INTO projects (id, title, client_id, status, total_budget, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         title=EXCLUDED.title,
         status=EXCLUDED.status,
         total_budget=EXCLUDED.total_budget,
         payload=EXCLUDED.payload,
         updated_at=NOW()`,
      [
        project.id,
        project.title,
        project.clientId,
        project.status,
        project.totalBudget || 0,
        JSON.stringify(project),
      ]
    );
  }

  for (const milestone of state.milestones || []) {
    await db.query(
      `INSERT INTO milestones (id, project_id, title, status, budget, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         status=EXCLUDED.status,
         payload=EXCLUDED.payload,
         updated_at=NOW()`,
      [
        milestone.id,
        milestone.projectId,
        milestone.title,
        milestone.status || "planned",
        milestone.budget || 0,
        JSON.stringify(milestone),
      ]
    );
  }

  for (const task of state.tasks || []) {
    await db.query(
      `INSERT INTO tasks (id, project_id, milestone_id, title, status, base_price, criteria_hash, payload, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW())
       ON CONFLICT (id) DO UPDATE SET
         status=EXCLUDED.status,
         base_price=EXCLUDED.base_price,
         criteria_hash=EXCLUDED.criteria_hash,
         payload=EXCLUDED.payload,
         updated_at=NOW()`,
      [
        task.id,
        task.projectId,
        task.milestoneId || null,
        task.title,
        task.status,
        task.basePrice || 0,
        task.criteriaHash || null,
        JSON.stringify(task),
      ]
    );
  }

  return { projected: true };
}

module.exports = {
  domainTablesEnabled,
  ensureDomainSchema,
  projectDomainTables,
};
