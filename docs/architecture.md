# Architektur

## Überblick

- `apps/api`: Marketplace-API mit Auth und Persistenz
- `apps/worker`: Matching-/Routing-Ausgabe
- `apps/web`: Marketplace-UI + Venture-Dashboard
- `packages/shared`: Domäne, Economics, Auth, Ventures

## Persistenz

Standard lokal:

- **PGlite** (Postgres-kompatibel, dateibasiert unter `apps/api/data/pglite`)
- zusätzlicher JSON-Fallback unter `apps/api/data/state.json`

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

## Venture-Rollen

- `ceo` — Strategie und Freigaben
- `builder` — Produkt-/Code-Outcomes
- `tester` — QA und Abnahme
- `marketer` — Launch und Sichtbarkeit
- `seller` — Verkauf und Übergabe

Dashboard: [venture.html](../apps/web/venture.html)
