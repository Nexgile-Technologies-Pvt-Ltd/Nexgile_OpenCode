---
language: de
---

# Anforderungsdokument: Bezahlen

## Einleitung

Kunden bezahlen ihren Warenkorb mit einer Karte. Ein Gastkonto reicht dafür.

## Anforderungen

### Anforderung 1: Mit Karte bezahlen

**User Story:** Als Kunde möchte ich mit meiner Karte bezahlen, damit ich die Ware sofort bestellen kann.

#### Akzeptanzkriterien

1. WENN der Kunde Bezahlen drückt, MUSS die Kasse die Karte belasten
2. SOLANGE die Karte geprüft wird, MUSS die Kasse einen zweiten Klick auf Bezahlen ignorieren
3. Die Kasse sollte schnell sein

### Anforderung 2: Beleg

**User Story:** Als Kunde möchte ich einen Beleg bekommen, damit ich den Kauf nachweisen kann.

#### Akzeptanzkriterien

1. WENN die Zahlung gelingt, MUSS die Kasse die Bestellnummer anzeigen
