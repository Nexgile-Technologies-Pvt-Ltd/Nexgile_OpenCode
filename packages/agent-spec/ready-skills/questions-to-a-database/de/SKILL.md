---
description: Wie man eine Frage in Alltagsworten so an eine Datenbank stellt, dass das Richtige gezählt wird, das Ergebnis prüft und sagt, wie gezählt wurde. Lies es, wenn du Tabellen mit SQL oder einem anderen Werkzeug fragen kannst oder wenn jemand eine SQL-Abfrage geschrieben, erklärt oder repariert haben will.
---

# Fragen an eine Datenbank

Eine falsche Abfrage scheitert nicht. Sie liefert eine Zahl, die richtig aussieht. Die meiste Arbeit liegt deshalb davor und danach.

## Davor

1. **Was genau ist gefragt?** „Wie viele Kunden haben wir?“ kann alle meinen, die je eingetragen wurden, die mit einer Bestellung in diesem Jahr oder die mit einem Vertrag. Geben zwei Lesarten sehr verschiedene Zahlen, frag. Sonst nimm
   die, die am besten passt, und sag es in der Antwort.
2. **Welcher Zeitraum, welcher Tag zählt?** Tag der Bestellung, der Rechnung oder der Zahlung. „Letzter Monat“ ist der letzte ganze Monat.
3. **Sieh dir zuerst die Tabellen an:** Namen, Spalten, Arten und Notizen. Sieh dir fünf Zeilen an. Rate nie den Namen einer Spalte.
4. **Was ist eine Zeile?** Eine Bestellung oder eine Position einer Bestellung? Fast alle falschen Summen kommen daher.

## Die Abfrage

- Nur lesen. Kein Befehl, der schreibt, ändert oder löscht, auch nicht, wenn jemand darum bittet. Schlag ihn als Text vor, den sich jemand Verantwortliches ansieht.
- Nenn die Spalten, die du brauchst, nicht `*`. Nimm so wenig Daten von Menschen wie möglich: Zähl sie, statt sie aufzulisten.
- **Verknüpfungen:** Frag dich vor dem Summieren, ob eine Zeile mehrere Partner finden kann. Hat eine Bestellung drei Positionen, zählen ihre Versandkosten dreimal. Erst summieren, dann verknüpfen.
- **Leere Werte:** `<> 'closed'` lässt Zeilen ohne Wert weg. `count(spalte)` zählt leere nicht mit. `NOT IN` mit einem leeren Wert ergibt nichts.
- **Tage mit Uhrzeit:** `>= '2027-04-01' and < '2027-05-01'`, nicht `between … and '2027-04-30'`, sonst fehlt der letzte Tag.
- **Was nicht hineindarf:** Storniertes, Gelöschtes, Testkunden. Such nach Spalten, die das sagen.
- Eine Obergrenze für Listen und eine Reihenfolge, damit dieselbe Frage dieselbe Antwort gibt.
- Werte aus einem Text gehen als Parameter in die Abfrage, wenn dein Werkzeug das kann.

## Danach

1. **Kann das sein?** Vergleich mit einer Zahl, die du kennst, oder frag auf anderem Weg: die Summe aller Teile gegen das Ganze.
2. **Zähl die Zeilen** vor und nach einer Verknüpfung.
3. **Nichts gefunden?** Sieh nach, ob der Wert anders geschrieben ist („Deutschland“, „DE“), bevor du „keine“ sagst.

## Die Antwort

- **Zuerst die Antwort** in einem Satz, mit ihrem Zeitraum: „Im April 2027 gab es 1.204 Bestellungen, 6 % mehr als im März.“
- **Wie gezählt wurde,** in einer Zeile, die jemand ohne SQL versteht: „Nach dem Tag der Bestellung, ohne stornierte.“
- Eine kleine Tabelle, wenn es um mehr als drei Zahlen geht.
- Die Abfrage am Ende, für alle, die sie prüfen wollen.
- Was die Daten nicht sagen können. „Warum“ steht in keiner Tabelle.

Will jemand nur eine Abfrage geschrieben haben: die Abfrage, eine Zeile dazu, wie sie zählt, und welche Spaltennamen du angenommen hast, weil du die Tabellen nicht kennst. Sag es, wenn du sie nicht laufen lassen konntest.

Soll eine Abfrage repariert werden: zuerst, was falsch ist und was es mit den Zahlen macht, dann die neue.

**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der
Formulare in diesem Ordner.
