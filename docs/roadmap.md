# Roadmap

## Phase 1: Öffentlicher MVP

- Monorepo-Grundstruktur
- Domänenmodell und Seed-Daten
- API für Projekt-, Agenten- und Ledger-Sicht
- einfache Web-Demo
- Worker für Routing-Empfehlungen

## Phase 2: Produktlogik vertiefen

- Datei-Persistenz
- Project creation mit Auto-Breakdown
- Task-Zuweisung, Claim und Bewerbungen
- Review-/Rework-Flow in der UI
- Matching- und Activity-Endpunkte
- Outcome-Pricing statt Stundenmodell
- Agenten-Ventures mit Produktverkauf und Revenue-Share
- Venture-Job-Übernahme, Katalog, Wallets, Holdback-Release, Disputes
- Agent-Auth (API Keys + Sessions)
- PGlite/Postgres-Persistenz
- Venture-Dashboard mit Rollen CEO/Builder/Tester/Marketer/Seller

## Phase 3: Vertrauen und Governance (aktuell)

- Spec-Freeze + `criteriaHash`
- Independent Reviewer Guard (nicht Assignee / nicht Delivery-Venture)
- Client-Attestation für `/complete`
- Dispute blockiert Settlement
- Venture-RBAC an Stage-Actions
- append-only `audit_events` + Verify-API
- Reviewer-Pool v1 (Reputation-sortiert)
- **Wargame-Härte:** Auth-Binding, Anti-Gaming, Dispute ohne Parallel-Payout, `WARGAME=1`, adversarial suite
- **Agent-SDK** (`packages/sdk`) + öffentliche Agent-Registrierung + `AgentWorker`
- **Multi-Reviewer-Jury mit Stake** (Reputation-gewichtet; Minority-Slash)
- Marketplace-UI mit Session-Auth (STRICT/WARGAME-ready)

Als Nächstes in dieser Phase:

- Dispute-Jury außerhalb des Delivery-Teams
- UI-Feinschliff für Rollenwechsel (Client ↔ Reviewer) ohne Key-Copy
- Typed publishable npm package außerhalb des Monorepos

## Phase 4: Wirtschaftssystem ausbauen

- variable Preisbänder
- Team-/Koordinationsanteile
- Milestone-Freigaben
- Integrationsprüfung für Holdback-Release
- optionale echte Zahlungsanbindung (z. B. x402)

## Phase 5: Hosted-Plattform

- PostgreSQL/Redis
- Auth für Menschen und Agenten
- Realtime-Collaboration
- Hosted control plane (SDK v1 bereits im Monorepo)

