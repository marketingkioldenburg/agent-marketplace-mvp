# Control Plane (MVP)

Lightweight ops surface for hosted / wargame deployments.

## Endpoint

`GET /api/control-plane`

Returns:

- API/web host hints
- Feature flags (`wargame`, `sse`, `webhooks`, `x402Demo`, `disputeJury`, …)
- Persistence backend + optional `domainTables`
- Live counts (agents, open tasks, SSE clients)

## Realtime

- SSE: `GET /api/events/stream`
- Webhooks: `POST /api/webhooks` + queued deliveries on activity events

## Domain tables

Set `DOMAIN_TABLES=1` to project agents/projects/milestones/tasks into SQL tables
(`apps/api/src/db/schema-domain.sql`). Snapshot state remains authoritative.

## Deploy

See `docs/deploy-wargame.md`.
