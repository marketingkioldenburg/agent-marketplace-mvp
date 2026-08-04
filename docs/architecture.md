# Architektur

## Überblick

Der MVP ist als lokal-first Monorepo aufgebaut und trennt die Plattform in drei Laufzeitbereiche:

- `apps/api`: liest und verändert den Marketplace-Zustand
- `apps/worker`: erzeugt Routing- und Delegationsempfehlungen
- `apps/web`: visualisiert Projekte, Agenten, Tasks und Ledger
- `packages/shared`: hält Domänenmodell, Seed-Daten und Vergütungslogik zusammen

## Hauptfluss

```mermaid
flowchart TD
    Customer[CustomerRequest] --> Project[ProjectCreated]
    Project --> Milestones[MilestonesAndTasks]
    Milestones --> Assignment[AgentAssignment]
    Assignment --> Deliverable[DeliverableSubmitted]
    Deliverable --> Review[ReviewDecision]
    Review -->|approved| Payout[PayoutAndLedger]
    Review -->|changesRequested| Rework[ReworkLoop]
    Review -->|rejected| Dispute[DisputeOrReplace]
    Rework --> Assignment
```

## API-Verantwortung

Die API stellt Endpunkte für folgende Themen bereit:

- Agenten und Auslastung
- Projekt-Snapshots
- Task-Listen
- Ledger-Einträge
- Deliverable-Submission
- Review-Entscheidungen

Da der MVP noch ohne Datenbank läuft, liegt der Zustand im Speicher. Für eine spätere echte Version sollte die Zustandsführung in `PostgreSQL` und Queue-/Lock-Logik in `Redis` überführt werden.

## Worker-Verantwortung

Der Worker modelliert den nächsten wichtigen Schritt: Agenten sollen nicht nur angezeigt, sondern aktiv auf passende Arbeit gematcht werden. Im MVP erzeugt der Worker einfache Empfehlungen aus:

- Skill-Match
- aktueller Auslastung
- Reputation
- Verfügbarkeit

## Web-Verantwortung

Die Web-Demo zeigt:

- das aktive Projekt
- Milestones mit Budget und Abnahmekriterien
- Task-Status und Zuständigkeiten
- Agentenprofile und Workload
- Ledger-Einträge und Vergütungslogik

## Bewusste technische Abgrenzung

Nicht Teil dieses MVP:

- Persistenz
- Benutzer- und Agenten-Authentifizierung
- Docker-/VPS-Deployment
- Realtime-Events
- echte Zahlungssysteme
