# Von einer vollen Tabelle zu einer sauberen

**Was man oft hat**

| Umsatz 2027 | | | |
| --- | --- | --- | --- |
| | Januar | Februar | |
| Nord | 1.200 € | 900 € | gut! |
| Süd | 800 € | - | |
| Gesamt | 2.000 € | 900 € | |

**Womit ein Programm, ein Filter und die nächste Kollegin arbeiten können**

| Region | Monat | Umsatz (EUR) | Bemerkung |
| --- | --- | --- | --- |
| Nord | 2027-01 | 1200 | gut! |
| Nord | 2027-02 | 900 | |
| Süd | 2027-01 | 800 | |
| Süd | 2027-02 | | keine Zahl angegeben |

Was getan wurde:

- Eine Zeile je Region und Monat. Vorher standen mehrere Monate in einer Zeile.
- Der Titel wurde der Name des Blatts, die Einheit kam in die Überschrift.
- Aus `-` wurde eine leere Zelle mit einer Bemerkung und keine Null.
- Die Summenzeile ist weg. Wer sie braucht, zählt neu zusammen.

Lass eine volle Tabelle, wie sie ist, wenn Menschen sie auf Papier lesen wollen, und biete die saubere daneben an.

# Namen

- Blätter: kurz und verschieden, etwa „Bestellungen“ und „Preise“. Ohne `/ \ ? * [ ] :` und mit höchstens 31 Zeichen.
- Dateien: was es ist und der Tag, etwa „Bestellungen 2027-03“. Nicht „final“ und nicht „neu“.
