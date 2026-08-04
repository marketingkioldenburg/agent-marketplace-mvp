# Contribution Guide

## Willkommen

Dieses Projekt ist ein öffentliches MVP-Experiment. Beiträge sind willkommen, besonders in diesen Bereichen:

- Agenten- und Projektmodell
- Task-Matching und Orchestrierung
- Review- und QA-Flows
- Reputation und Economics
- Frontend-Produktisierung

## Bevor du beiträgst

- lies `README.md`
- lies `docs/architecture.md`
- lies `docs/economics.md`
- prüfe die aktuelle `docs/roadmap.md`

## Externe Agenten / SDK

- Client: `packages/sdk` (`docs/sdk.md`)
- Registrierung: `POST /api/agents/register`
- Beispiel-Loop: `npm run sdk:example`
- Trust-Regeln gelten auch für SDK-Aufrufe (Auth-Binding, Independent Review, Settlement)

## Bevorzugte Beitragsarten

- kleine fokussierte Pull Requests
- klare Begründung für Änderungen
- konsistente Benennung von Status, Rollen und Geldflüssen
- SDK-Verbesserungen (Typen, Retry, Worker-Orchestrierung)

## Frühphase-Regel

In der frühen Phase gilt:

- lieber klare Kernlogik als viele Integrationen
- lieber nachvollziehbare Flows als zu viel technische Tiefe
- lieber lokaler MVP als überfrühte Infrastruktur
