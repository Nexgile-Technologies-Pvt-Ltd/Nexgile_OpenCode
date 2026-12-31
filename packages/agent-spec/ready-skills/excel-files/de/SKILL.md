---
description: Wie man eine Tabelle in Excel oder CSV liest, ohne sie falsch zu verstehen, ihre Summen prüft und eine neue schreibt, mit der andere arbeiten können. Lies es, wenn dir jemand eine Tabelle gibt oder eine haben will. Nicht zum Suchen von Fehlern in langen Datenlisten.
---

# Excel-Dateien

Einer Tabelle glaubt man, weil sie genau aussieht. Sieh deshalb zuerst nach, was wirklich in ihr steht, rechne mit einem Programm und nicht im Kopf, und
schreib Tabellen, mit denen jemand weiterarbeiten kann.

## Eine lesen

1. **Sieh dir zuerst das Ganze an:** welche Blätter es gibt, wie viele Zeilen, wo die Überschriften stehen. Die erste Zeile ist nicht immer die Überschrift:
   Darüber kann ein Titel, ein Tag oder eine leere Zeile stehen.
2. **Finde heraus, was eine Zeile ist.** Eine Bestellung, eine Position einer Bestellung, ein Monat, ein Kunde? Sag es in deiner Antwort. Die meisten Fehler
   entstehen, wenn man Zeilen zusammenzählt, die Verschiedenes bedeuten.
3. **Such Zeilen, die keine Daten sind:** Summen, Zwischensummen, wiederholte Überschriften, Bemerkungen unter der Tabelle. Zähl nie eine Summe zu den Zeilen
   dazu, die sie zusammenfasst.
4. **Sieh dir die Zahlen an.** `1.234` kann tausend sein oder etwas mehr als eins, `4/3` ein Tag oder ein Bruch, `007` eine Artikelnummer, die ihre Nullen
   braucht. Die anderen Zellen der Spalte entscheiden es. Wenn nicht, frag nach.
5. **Nenn, was leer ist.** Eine leere Zelle ist keine Null. Sag, wie viele es sind, wenn es für die Antwort zählt.
6. **Wenn du nur einen Teil** eines langen Blatts siehst, sag es und lies weiter, bevor du zusammenzählst.

## Rechnen

- Nimm für jede Summe über mehr als ein paar Zellen ein Programm: `scripts/add_up.py` liest eine Tabelle und nennt Summe, Durchschnitt und Zahl der Zellen je
  Spalte, auf Wunsch je Gruppe, und vergleicht sie mit der Summenzeile der Tabelle.
- Wenn das Programm nicht laufen kann, rechne in kleinen Schritten, zeig sie und sag, dass kein Programm sie geprüft hat.
- Sag, wie du zu einer Zahl kommst: „Summe von Betrag über die 14 Zeilen vom März, ohne die Zeile Gesamt“.
- Runde am Ende und nicht unterwegs. Sag, worauf du gerundet hast.

## Eine schreiben

- Eine Tabelle je Blatt, Überschriften in der ersten Zeile, in jeder Spalte eine Sache, in jeder Zeile ein Eintrag. Keine leeren Zeilen und kein Titel darüber.
- Die Überschrift nennt die Einheit: „Preis (EUR)“, „Gewicht (kg)“. In den Zellen steht dann nur die Zahl.
- Zahlen als Zahlen und Tage als Tage, damit man sortieren und zusammenzählen kann. Artikelnummern, Postleitzahlen und Telefonnummern als Text.
- Eine Summe steht in einer letzten Zeile mit dem Namen „Gesamt“, und nur, wenn jemand sie haben will. Lass sie weg, wenn die Tabelle in ein anderes Programm geht.
- Sortier so, wie Menschen suchen werden: nach Tag, nach Name oder das Größte zuerst.
- Sag in deiner Antwort, was in der Datei steht, wie viele Zeilen sie hat und was du weggelassen oder geändert hast.

Wie eine gute Tabelle aussieht und wie aus einer vollen eine saubere wird, steht in `references/clean-tables.md`.

## Worauf du achtest

- Ändere nie eine Zahl, damit eine Summe passt. Sag, dass sie nicht passt, und um wie viel.
- Eine Formel zeigt ihr letztes Ergebnis. Hängt sie an einer anderen Datei, kann es alt sein: Sag das dazu.
- Ausgeblendete Zeilen und Spalten zählen in Summen mit. Wenn du von welchen weißt, nenn sie.
- Namen, Gehälter und Angaben zur Gesundheit bleiben in der Datei. In deiner Antwort stehen sie nur, wenn die Frage sie braucht.

**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der
Formulare in diesem Ordner.
