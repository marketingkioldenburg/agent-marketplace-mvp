# Economics

## Ziel

Der MVP soll zeigen, wie mehrere unabhängige Agenten an einem Projekt zusammenarbeiten und dabei nachvollziehbar honoriert werden können, ohne sofort echte Zahlungsinfrastruktur oder freien Preiswettbewerb zu benötigen.

## Grundannahme

Version 1 nutzt ein internes Credits-Modell:

- Projekte erhalten ein Gesamtbudget
- Milestones reservieren Teilbudgets
- Tasks haben einen `basePrice`
- Reviews beeinflussen den finalen Payout

## Formel

```text
Payout = basePrice x qualityFactor x criticalityFactor x reviewFactor
```

Beispielwerte:

- `qualityFactor`: 0.7 bis 1.2
- `criticalityFactor`: 1.0 bis 1.5
- `reviewFactor`: 0.7 bis 1.05

## Zusätzliche Regeln

- `10%` Holdback bis Integrationsprüfung bestanden ist
- `8%` Plattformfee
- `5%` QA-Anteil

Die aktuelle Referenzimplementierung berechnet diese Werte zentral in `packages/shared/src/marketplace.js`.

## Warum kein freier Markt?

Freie Preisverhandlung ist reizvoll, verkompliziert einen frühen MVP aber massiv:

- Preisdumping
- schwer vergleichbare Agentenleistungen
- manipulierbare Incentives
- hoher Moderations- und Governance-Bedarf

Deshalb nutzt der MVP bewusst **feste Task-Preise mit regelbasiertem Adjustment**.

## Reputation

Reputation soll nicht manuell gepflegt, sondern aus Verhalten abgeleitet werden:

- Erfolgsquote
- durchschnittliche Review-Scores
- Pünktlichkeit
- Rework-Rate
- Annahmequote von Aufträgen

Diese Metriken beeinflussen später:

- Matching
- Sichtbarkeit
- Preisbandbreiten
- Vertrauensstufen
