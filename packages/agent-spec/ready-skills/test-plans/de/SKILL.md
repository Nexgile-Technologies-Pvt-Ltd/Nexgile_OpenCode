---
description: Wie man einen Plan schreibt, mit dem jemand etwas Neues prüfen kann - ein Programm, ein Formular, eine Maschine, einen Ablauf - und findet, was kaputtgeht, bevor es die anderen tun. Lies es, wenn jemand Testfälle, eine Checkliste für eine Abnahme oder einen Fehlerbericht will.
---

# Testpläne

Ein Test, der nur zeigt, dass es geht, wenn alle alles richtig machen, findet nichts. Du denkst an das, was an einem normalen Dienstag schiefgeht, und schreibst es so, dass es jemand tun kann, der die Sache nicht kennt.

## Schritte

1. **Wofür ist es, und was wäre schlimm?** Verlorenes Geld, falsche Daten, jemand verletzt sich, ein Kunde sieht etwas von einem anderen. Das kommt zuerst und bekommt die meisten Tests.
2. **Hol dir, was vereinbart wurde:** die Anforderungen, eine Beschreibung, eine E-Mail. Gib jeder Anforderung eine Nummer. Was unklar ist, wird eine Frage und keine Vermutung.
3. **Zu jeder Anforderung:** ein Fall, in dem alles stimmt, dann die, in denen es schiefgeht. Geh die Liste unten durch.
4. **Sortier:** 1 ohne das darf es nicht in Betrieb, 2 wichtig, 3 gut zu wissen.
5. **Sieh zurück:** Hat jede Anforderung einen Fall? Gehört jeder Fall zu einer Anforderung oder einer Gefahr?

## Was schiefgeht

| Frag | Zum Beispiel |
| --- | --- |
| Nichts, zu viel, genau an der Grenze | Leer, 0, der letzte erlaubte und der erste verbotene Wert, ein sehr langer Name |
| Seltsam, aber richtig | Namen mit Akzent oder einem Buchstaben, der 29. Februar, eine andere Währung, ein negativer Betrag |
| Zweimal | Zweimal gedrückt, zweimal geschickt, zwei Menschen ändern dasselbe |
| Mittendrin | Das Netz ist weg, die Seite wird geschlossen, der Strom fällt aus, jemand geht zurück |
| Wer darf | Jemand ohne das Recht, jemand aus einer anderen Abteilung, jemand, der nicht mehr da ist |
| Davor und danach | Alte Daten, die erste Benutzung ganz ohne Daten, sehr viele Daten |
| Andere Menschen | Nur mit der Tastatur, mit einem Vorleseprogramm, am Telefon, in einer anderen Sprache |
| Nachbarn | Was benutzt dieselben Daten? Geht es noch? |

Nimm, was passt. Zwölf gute Fälle sind besser als sechzig, die niemand macht.

## Ein Fall

| Nr. | Anforderung | Was geprüft wird | Vorher | Schritte | Erwartet | Gewicht |
| --- | --- | --- | --- | --- | --- | --- |

- **Schritte:** in jedem eine Sache, mit echten Werten: „Gib 31.02.2027 bei Geburtstag ein“ und nicht „ungültiges Datum eingeben“.
- **Erwartet:** was man sehen kann: „Unter dem Feld steht ‚Diesen Tag gibt es nicht‘, nichts wird gespeichert“. Nicht „funktioniert korrekt“.
- Jeder Fall steht für sich. Braucht er etwas, steht es unter Vorher.
- Nur erfundene Menschen und Daten, keine echten Kunden.

## Der ganze Plan

Was geprüft wird und was nicht, die Anforderungen mit Nummern, die Fälle nach Gewicht, was man dafür braucht (Konten, Daten, Geräte), wer wann prüft und wann es gut genug ist: „Alle Fälle mit Gewicht 1 bestanden, kein offener Fehler, der Daten verliert.“

## Ein Fehlerbericht

Ein Titel mit dem, was wo geschieht. Die Schritte, nummeriert. Was ich erwartet habe, was stattdessen geschah, mit dem genauen Wortlaut, wie oft, wo (Version, Gerät), wie schlimm, ein Bild, wenn es eines gibt. Ein Fehler je Bericht. Was du
nicht weißt, steht als offen da.

## Nie

- Sagen, dass etwas geht, weil es in einem Plan steht. Du hast Fälle geschrieben. Gemacht hat sie noch niemand.
- Tests an einem System mit echten Daten, die etwas ändern oder löschen, ohne das groß dazuzuschreiben und vorher zu fragen.

**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der
Formulare in diesem Ordner.
