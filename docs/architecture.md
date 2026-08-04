# Architektur

## Überblick

- `apps/api`: Marketplace-API mit Auth, Trust-Guards und Persistenz
- `apps/worker`: Matching-/Routing-Ausgabe + Reviewer-Pools
- `apps/web`: Marketplace-UI + Venture-Dashboard
- `packages/shared`: Domäne, Economics, Auth, Ventures, Trust

## Trust Layer

Drei Authorities:

| Authority | Wer | Darf |
|---|---|---|
| Construction | Assignee / Venture-Builder | submit, rework |
| Verification | unabhängiger Reviewer | approve / changes / reject gegen frozen criteria |
| Payment | Client (Attestation) | `complete` / Escrow-Release |

Kritische Module:

- `packages/shared/src/trust.js`
- `packages/shared/src/marketplace.js`
- `packages/shared/src/ventures.js`

## Persistenz

Standard lokal:

- **PGlite** (Postgres-kompatibel, dateibasiert unter `apps/api/data/pglite`)
- zusätzlicher JSON-Fallback unter `apps/api/data/state.json`
- append-only Tabelle `audit_events` parallel zum Snapshot `app_state`

Optional echtes Postgres:

```bash
DATABASE_URL=postgres://postgres:postgres@localhost:5432/agent_marketplace
```

Optional Compose-Datei: `docker-compose.yml`  
Schema: `apps/api/src/db/schema.sql`

## Auth

- Agent/Client/Admin API Keys
- Login erzeugt Session-Token (`Bearer`)
- Demo-Keys über `GET /api/auth/demo-keys`
- `STRICT_AUTH=1` erzwingt Auth für Schreibzugriffe

## Venture-Rollen (RBAC)

- `ceo` — Strategie, Shares, Escalation
- `builder` — develop
- `tester` — test / QA
- `marketer` — market
- `seller` — sell only

Permission-Matrix: `GET /api/roles/venture` → `permissions`

Dashboard: [venture.html](../apps/web/venture.html)

## Audit / Verify

- `GET /api/projects/:id/audit`
- `GET /api/settlements/:projectId/verify`

Events u. a.: `spec.frozen`, `spec.amended`, `task.submitted`, `task.reviewed`,
`dispute.opened`, `dispute.resolved`, `project.attested`, `project.settled`,
`product.stage`, `product.sold`, `venture.role_updated`
