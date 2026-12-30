# Von einem Text zu einer Tabelle

**Der Text**

> (1) Einkäufe bis 500 Euro brauchen keine Freigabe. (2) Größere gibt die Teamleitung frei. (3) Ab 5.000 Euro müssen auch die Finanzen zustimmen. (4) Software geht immer zuerst an die IT.

**Die Frage:** Wer muss einem Einkauf zustimmen? **Eingaben:** Betrag in EUR (mit oder ohne Steuer?), Art (Software oder etwas anderes).

| | Betrag (EUR) | Art | Wer zustimmt | Aus |
| --- | --- | --- | --- | --- |
| 1 | <= 500 | keine Software | niemand | (1) |
| 2 | > 500 und < 5.000 | keine Software | Teamleitung | (2) |
| 3 | >= 5.000 | keine Software | Teamleitung und Finanzen | (2), (3) |
| 4 | <= 500 | Software | IT | (1), (4) |
| 5 | > 500 und < 5.000 | Software | IT, dann Teamleitung | (2), (4) |
| 6 | >= 5.000 | Software | IT, dann Teamleitung und Finanzen | (2), (3), (4) |
| 7 | nicht bekannt | - | jemand aus dem Einkauf sieht es sich an | steht nicht im Text |

**Ausprobiert**

| Fall | Ergebnis |
| --- | --- |
| Stuhl, 180 | niemand |
| Tisch, genau 500 | niemand |
| Maschine, genau 5.000 | Teamleitung und Finanzen |
| Lizenz, 49 | IT |
| Etwas ohne Preis | jemand aus dem Einkauf |

**Zu klären**

- (1) Mit oder ohne Steuer? Ein Einkauf für 450 ohne Steuer liegt mit Steuer über 500.
- (4) Sieht die IT es sich nur an, oder kann sie Nein sagen? Dann braucht Zeile 4 ein Ergebnis für ein Nein.
- Über mehrere Einkäufe, die zusammengehören, steht nichts da. Zählen drei Bestellungen zu 400 an einem Tag als eine?
