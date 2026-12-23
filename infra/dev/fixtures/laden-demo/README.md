# Eckladen

Ein kleiner Onlineshop in drei Teilen:

- `src/artikel/`: die Artikel, ihr Bestand und die Suche.
- `src/bestellung/`: der Warenkorb, das Aufgeben einer Bestellung und die Zahlung mit Karte.
- `src/kunden/`: Registrieren, Anmelden, Sitzungen und die Begrüßungsmail.

`batch/ZUSCHLAG.cbl` rechnet nachts die Zuschläge aus, die Tabellen stehen in `db/tabellen.sql`.
`scripts/fuellen.ts` legt in einem Entwicklungssystem Beispielartikel an. Die Tests laufen mit `bun test`.
