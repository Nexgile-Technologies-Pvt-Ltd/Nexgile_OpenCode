---
language: de
---

# Anforderungsdokument: Abgleich

## Einleitung

Eine gelesene Rechnung wird mit ihrer Bestellung verglichen.

## Anforderungen

### Anforderung 1: Rechnung mit der Bestellung vergleichen

**User Story:** Als Sachbearbeiterin möchte ich, dass jede Rechnung verglichen wird, damit ich nur die übrigen ansehen muss.

#### Akzeptanzkriterien

1. WENN eine Rechnung weitergegeben wird, MUSS das System eine Bestellung mit demselben Lieferanten suchen.
2. FALLS keine Bestellung passt, DANN MUSS das System die Rechnung zur Freigabe geben.
3. FALLS der Betrag um mehr als 50 Euro abweicht, DANN MUSS das System die Beträge als verschieden zählen.
4. SOLANGE keine Rechnung wartet, MUSS das System den Satz „Nichts zu tun“ zeigen.
