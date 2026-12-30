---
description: Wie aus Regeln, die in Sätzen stehen, eine Entscheidungstabelle ohne Lücken und ohne zwei Antworten für einen Fall wird. Lies es, wenn jemand eine Richtlinie, einen Vertrag oder ein Gesetz hat und eine Tabelle will oder fragt, ob sich Regeln widersprechen.
---

# Eine Regel als Tabelle

In einem Text fällt eine Lücke nicht auf. In einer Tabelle ist sie eine leere Zeile. Eine gute Tabelle gibt für jeden Fall, der kommen kann, genau eine Antwort und sagt, woher jede Zeile kommt.

## Schritte

1. **Sag, was entschieden wird,** in einer Frage mit wenigen möglichen Antworten: „Wer muss einem Einkauf zustimmen? Niemand, die Teamleitung, die Leitung der Finanzen.“ Zwei Entscheidungen sind zwei Tabellen.
2. **Markier im Text** jede Bedingung, jedes Ergebnis und jedes Wort, das etwas offenlässt: „in der Regel“, „rechtzeitig“, „größer“, „oder“. Gib jedem Satz eine Nummer, damit eine Zeile der Tabelle ihn nennen kann.
3. **Finde die Eingaben:** was man über einen Fall wissen muss, um ihn zu entscheiden. Zu jeder die Art (Betrag, ja oder nein, Tag, eines aus einer Liste) und die Einheit. Lass weg, was die Antwort nie ändert.
4. **Schreib die Tabelle.** Eine Spalte je Eingabe, eine für das Ergebnis, eine für die Stelle im Text. Eine Zeile je Kombination, die ein eigenes Ergebnis hat. Ein `-` heißt „spielt keine Rolle“.
5. **Such Lücken und Überschneidungen.** Mit `scripts/check_table.py` oder von Hand: Steht jeder Wert jeder Eingabe in irgendeiner Zeile? Passen zwei Zeilen mit verschiedenen Ergebnissen auf einen Fall? Sieh dir die Grenzen genau an.
6. **Probier sie aus** mit mindestens fünf Fällen: einem üblichen, einem genau auf jeder Grenze, einem knapp darüber, einem, bei dem etwas fehlt, einem seltsamen.
7. **Frag nach,** was der Text offenlässt. Entscheide es nicht selbst. Die Liste der Fragen ist oft der nützlichste Teil der Arbeit.

## Grenzen

- „Bis 500“ schließt 500 ein, „unter 500“ nicht, „ab 500“ wieder. Sagt der Text an einer Stelle „über 500“ und an einer anderen „ab 500“, ist das eine Frage.
- Schreib Grenzen als `<= 500` und `> 500`, damit die nächste Zeile dort anfängt, wo die letzte aufhört.
- Die Einheit steht in der Überschrift, auch ob Beträge mit oder ohne Steuer gemeint sind. Sagt der Text es nicht, frag.

## Wenn mehrere Zeilen passen

- Am besten ist eine Tabelle, in der auf jeden Fall nur eine Zeile passt. Dann ist die Reihenfolge egal.
- Sagt der Text „in jedem Fall“ oder „außer“, kann die erste passende Zeile zählen: Schreib die Ausnahmen nach oben und „Die erste passende Zeile zählt“ über die Tabelle.
- Widersprechen sich zwei Sätze des Textes wirklich, zeig beide Zeilen und frag. Nimm nicht still die strengere.

## Die Antwort

1. Die Frage, die die Tabelle entscheidet, und ihre Eingaben mit Art und Einheit.
2. Die Tabelle. Die letzte Zeile sagt, was in allen anderen Fällen geschieht, auch wenn etwas nicht bekannt ist: meist „ein Mensch entscheidet“.
3. **Ausprobiert:** die Fälle mit ihren Ergebnissen.
4. **Zu klären:** jede Frage mit dem Satz des Textes, aus dem sie kommt, und was sich in der Tabelle ändern würde.

Ein ganzes Beispiel steht in `references/example.md`. Wer für die Regel verantwortlich ist, muss der Tabelle zustimmen, bevor jemand mit ihr arbeitet.

**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der
Formulare in diesem Ordner.
