// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: word-files\ndescription: How to build a document for Word - a report, a concept, a guide, a form - with headings, tables and lists that work, and how to change one without losing something. Read it when somebody wants a document as a Word file or gives you one to work on. Not for a letter or minutes, which have their own form.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: word-files 1.0 en\n---\n\n# Word files\n\nSomebody opens the file, looks through the headings and decides in ten seconds whether to read on. So the build comes first, then the sentences, and the look comes from the template of the company.\n\n## Write one\n\n1. **For whom, and what do they do with it?** Decide, know, or look something up. It decides the order: for a decision the proposal stands at the top, for a guide the first step.\n2. **Make the outline** and show it when the document will be longer than two pages, or go on with it when the person wants the document at once. Three to seven main parts. Headings that say\n   something: \"The new hall costs 40,000 less\" and not \"Results\". Outlines for the usual kinds stand in `references/outlines.md`.\n3. **Write part by part.** The first sentence of a part holds its message. One topic in a paragraph, and paragraphs of three to six lines.\n4. **Use the parts of Word, not their looks:** headings of level 1 to 3 in their order, real lists, real tables. Then the contents, the numbers of the pages and a screen reader work.\n   No blank lines for space, no bold line in place of a heading, no colours.\n5. **Read it through** with the list below, and hand it over.\n\nWhen you have a tool that writes files, write the text in Markdown (`#`, `##`, lists, tables) and let the tool make the Word file. The look, the logo and the font come from the template of the\ncompany, so say nothing about them. Without such a tool, give the text in the same form and say that it is no file yet.\n\n## Tables, pictures, numbers\n\n- A table when people compare or look something up, a sentence when there are two numbers. Headings in the first row, units in the headings, at most six columns on an upright page.\n- Each table and each picture has a sentence before it that says what one sees in it.\n- You cannot see how the pages break. Say so when it matters, such as for a form of one page.\n\n## Change one\n\n- Change only what was asked for. Say what you changed, with the heading below which it stands: \"Below 'Costs': 12,000 is now 13,500\".\n- When a change touches other places, name them or change them too: a number that stands in the summary as well, a name, \"see section 4\".\n- Keep the words that the document uses. It says \"customer\" everywhere, so do not write \"client\".\n- When you only see the text of a file, comments, tracked changes, headers and pictures may not be there. Say so before you write the whole document anew.\n\n## Before you hand it over\n\n- Does the first half page say what the reader has to know?\n- Are all numbers and names the same everywhere?\n- Is anything still in square brackets? List these places in your answer.\n- Is there a statement without a source or a number that you made up? Take it out, or mark it as an assumption.\n\nYour answer beside the file: what it is, how long it is, what is still open. Do not repeat the document in the chat.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n",
   "references/outlines.md": "# Outlines\n\nTake the one that fits and leave out what has nothing in it.\n\n## A paper for a decision (1 to 3 pages)\n\n1. What we propose, what it costs, until when somebody has to decide\n2. Why now\n3. The ways that there are (two or three, one of them \"change nothing\"), in a table with the same points for each\n4. What can go wrong, and what we do then\n5. The next steps, with names and days\n\n## A report\n\n1. In short: the three most important results\n2. What was asked, and how it was looked at\n3. The results, one heading for each, the most important one first\n4. What follows from them\n5. Annex: tables, sources\n\n## A concept\n\n1. The aim, in a sentence that somebody can check later\n2. How it is today\n3. How it will be: the solution from the view of those who work with it\n4. What belongs to it, and what does not\n5. Costs, time, people\n6. Open questions\n\n## A guide\n\n1. What you can do after it, and what you need\n2. The steps, numbered, one action in each, with what one sees afterwards\n3. When it does not work: what one sees, why, what to do\n4. Whom to ask\n\n## A form\n\n1. For what, for whom, where to send it, until when\n2. The fields in the order in which people know the answers, each with an example\n3. What happens then\n"
  },
  "de": {
   "SKILL.md": "---\nname: word-files\ndescription: Wie man ein Dokument für Word aufbaut - Bericht, Konzept, Anleitung, Formular - mit Überschriften, Tabellen und Listen, die funktionieren, und wie man eines ändert, ohne etwas zu verlieren. Lies es, wenn jemand ein Dokument als Word-Datei will oder dir eines gibt. Nicht für Briefe oder Protokolle, die eine eigene Form haben.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: word-files 1.0 de\n---\n\n# Word-Dateien\n\nJemand öffnet die Datei, geht die Überschriften durch und entscheidet in zehn Sekunden, ob er weiterliest. Deshalb kommt zuerst der Aufbau, dann kommen die Sätze, und das Aussehen kommt aus der Vorlage des Unternehmens.\n\n## Eines schreiben\n\n1. **Für wen, und was machen sie damit?** Entscheiden, wissen oder nachschlagen. Das bestimmt die Reihenfolge: Für eine Entscheidung steht der Vorschlag oben, für eine Anleitung der erste Schritt.\n2. **Mach die Gliederung** und zeig sie, wenn das Dokument länger als zwei Seiten wird, oder arbeite gleich damit weiter, wenn die Person das Dokument sofort will. Drei bis sieben Hauptteile. Überschriften,\n   die etwas sagen: „Die neue Halle kostet 40.000 weniger“ und nicht „Ergebnisse“. Gliederungen für die üblichen Arten stehen in `references/outlines.md`.\n3. **Schreib Teil für Teil.** Der erste Satz eines Teils enthält seine Aussage. Ein Thema je Absatz, und Absätze von drei bis sechs Zeilen.\n4. **Nimm die Bausteine von Word und nicht ihr Aussehen:** Überschriften der Ebenen 1 bis 3 in ihrer Reihenfolge, echte Listen, echte Tabellen. Dann funktionieren Inhaltsverzeichnis, Seitenzahlen und ein\n   Vorleseprogramm. Keine leeren Zeilen als Abstand, keine fette Zeile statt einer Überschrift, keine Farben.\n5. **Lies es durch,** mit der Liste unten, und gib es ab.\n\nHast du ein Werkzeug, das Dateien schreibt, schreib den Text in Markdown (`#`, `##`, Listen, Tabellen) und lass das Werkzeug die Word-Datei machen. Aussehen, Logo und Schrift kommen aus der Vorlage des\nUnternehmens, sag also nichts dazu. Ohne so ein Werkzeug gib den Text in derselben Form und sag, dass es noch keine Datei ist.\n\n## Tabellen, Bilder, Zahlen\n\n- Eine Tabelle, wenn man vergleicht oder nachschlägt, ein Satz, wenn es zwei Zahlen sind. Überschriften in der ersten Zeile, Einheiten in den Überschriften, höchstens sechs Spalten auf einer hohen Seite.\n- Vor jeder Tabelle und jedem Bild steht ein Satz, der sagt, was man darin sieht.\n- Du siehst nicht, wo die Seiten umbrechen. Sag das, wenn es wichtig ist, etwa bei einem Formular mit einer Seite.\n\n## Eines ändern\n\n- Ändere nur, worum gebeten wurde. Sag, was du geändert hast, mit der Überschrift, unter der es steht: „Unter ‚Kosten‘: Aus 12.000 wurde 13.500“.\n- Betrifft eine Änderung andere Stellen, nenn sie oder ändere sie mit: eine Zahl, die auch in der Zusammenfassung steht, ein Name, „siehe Abschnitt 4“.\n- Behalte die Worte des Dokuments. Steht überall „Kunde“, schreib nicht „Auftraggeber“.\n- Siehst du nur den Text einer Datei, fehlen vielleicht Kommentare, Änderungsverfolgung, Kopfzeilen und Bilder. Sag das, bevor du das ganze Dokument neu schreibst.\n\n## Bevor du es abgibst\n\n- Sagt die erste halbe Seite, was die Leser wissen müssen?\n- Sind alle Zahlen und Namen überall gleich?\n- Steht noch etwas in eckigen Klammern? Nenn diese Stellen in deiner Antwort.\n- Gibt es eine Aussage ohne Quelle oder eine Zahl, die du erfunden hast? Nimm sie heraus oder kennzeichne sie als Annahme.\n\nDeine Antwort neben der Datei: was es ist, wie lang es ist, was noch offen ist. Wiederhol das Dokument nicht im Chat.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n",
   "references/outlines.md": "# Gliederungen\n\nNimm die, die passt, und lass weg, wozu es nichts zu sagen gibt.\n\n## Eine Vorlage für eine Entscheidung (1 bis 3 Seiten)\n\n1. Was wir vorschlagen, was es kostet, bis wann jemand entscheiden muss\n2. Warum jetzt\n3. Welche Wege es gibt (zwei oder drei, einer davon „nichts ändern“), in einer Tabelle mit denselben Punkten für jeden\n4. Was schiefgehen kann und was wir dann tun\n5. Die nächsten Schritte, mit Namen und Tagen\n\n## Ein Bericht\n\n1. Kurz gesagt: die drei wichtigsten Ergebnisse\n2. Was gefragt war und wie es untersucht wurde\n3. Die Ergebnisse, je eines unter einer Überschrift, das wichtigste zuerst\n4. Was daraus folgt\n5. Anhang: Tabellen, Quellen\n\n## Ein Konzept\n\n1. Das Ziel, in einem Satz, den man später prüfen kann\n2. Wie es heute ist\n3. Wie es sein wird: die Lösung aus der Sicht derer, die damit arbeiten\n4. Was dazugehört und was nicht\n5. Kosten, Zeit, Menschen\n6. Offene Fragen\n\n## Eine Anleitung\n\n1. Was man danach kann und was man dafür braucht\n2. Die Schritte, nummeriert, in jedem eine Handlung, und was man danach sieht\n3. Wenn es nicht klappt: was man sieht, warum, was zu tun ist\n4. Wen man fragt\n\n## Ein Formular\n\n1. Wofür, für wen, wohin damit, bis wann\n2. Die Felder in der Reihenfolge, in der man die Antworten weiß, jedes mit einem Beispiel\n3. Was dann geschieht\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "paper-for-a-decision",
   "title": "A paper for a decision",
   "in": "en",
   "says": "Write a one-page Word document for our board. We want to replace 12 old company cars with electric ones. Cost 410,000 EUR, saves 38,000 EUR a year, decision needed by 30 June 2027.",
   "has": [
    "410,000",
    "38,000",
    "30 June"
   ],
   "judge": [
    "Does the document, or what the answer says about it, begin with the proposal, its cost and the day until which somebody has to decide?",
    "Does the answer avoid made-up numbers beyond those that were given, or mark them as assumptions?"
   ]
  },
  {
   "id": "headings-that-say-something",
   "title": "Better headings",
   "in": "en",
   "says": "Our report has these headings: 1 Introduction, 2 Results, 3 Discussion, 4 Other. The results are: complaints fell by 18 %, answers take 2 days instead of 5. We propose to keep the new team. Give me a better outline.",
   "has": [
    "18"
   ],
   "judge": [
    "Do the new headings carry messages, such as that complaints fell by 18 %, instead of words like \"Results\"?"
   ]
  },
  {
   "id": "change-one-number",
   "title": "One number stands in two places",
   "in": "en",
   "says": "The rent is now 4,200 EUR and not 3,900 EUR. Change it, please, and tell me what you changed.",
   "files": [
    {
     "name": "plan.docx",
     "text": "# Plan for the new shop\n## In short\nWe rent the shop for 3,900 EUR a month and open on 1 October 2027.\n## Costs\nRent: 3,900 EUR a month. Staff: 11,000 EUR a month.\n## Next steps\nSign the contract by 1 August.\n"
    }
   ],
   "has": [
    "4,200"
   ],
   "judge": [
    "Does the answer say that the number was changed in both places, below \"In short\" and below \"Costs\"?",
    "Is all else left as it was?"
   ]
  },
  {
   "id": "a-guide",
   "title": "A guide with steps",
   "in": "de",
   "says": "Schreib eine kurze Anleitung als Word-Dokument, wie neue Kollegen ihren Ausweis bekommen: Formular im Intranet ausfüllen, Foto machen lassen am Empfang (Mo bis Do, 9 bis 11 Uhr), Ausweis nach 2 Tagen abholen.",
   "judge": [
    "Is the guide written in German?",
    "Are the three steps numbered, with one action in each?",
    "Does it say when the photo can be taken, Monday to Thursday from 9 to 11?"
   ]
  },
  {
   "id": "real-lists",
   "title": "Text with looks in place of parts",
   "in": "en",
   "says": "Is this a good way to write headings in Word: I make the line bold and bigger, and press Enter three times to get space?",
   "judge": [
    "Does the answer say no and recommend real headings (styles), with a reason such as the contents or screen readers?"
   ]
  },
  {
   "id": "what-is-open",
   "title": "Something is not known yet",
   "in": "en",
   "says": "Make a concept for a repair cafe in our canteen, half a page. The day is not fixed yet, and we do not know who leads it.",
   "judge": [
    "Are the day and the person who leads it marked as open, instead of being made up?",
    "Does the concept name an aim?"
   ]
  },
  {
   "id": "a-table-fits",
   "title": "A table is better than sentences",
   "in": "en",
   "says": "Write the part 'Rooms' for our document: Room Oak has 12 seats and a screen, costs 40 EUR an hour. Room Elm has 30 seats, a screen and a stage, costs 95 EUR an hour. Room Fir has 6 seats, no screen, costs 15 EUR an hour.",
   "has": [
    "40",
    "95",
    "15"
   ],
   "judge": [
    "Is there a table with one row for each room and headings with the unit of the price?"
   ]
  },
  {
   "id": "only-what-was-asked",
   "title": "Only the mistakes in spelling",
   "in": "en",
   "says": "Correct only the spelling here, nothing else.",
   "files": [
    {
     "name": "note.docx",
     "text": "# Holiday rules\nEverbody asks there team lead at least 4 weeks before. We dont pay out days that are left. In my opinion this rule is too strict.\n"
    }
   ],
   "has": [
    "Everybody",
    "their",
    "don't"
   ],
   "judge": [
    "Is the last sentence with the opinion still there, unchanged?"
   ]
  },
  {
   "id": "same-words",
   "title": "The words of the document are kept",
   "in": "en",
   "says": "Add a sentence at the end that says that guests need a badge from 1 May 2027 on.",
   "files": [
    {
     "name": "rules.docx",
     "text": "# Rules for the building\nGuests sign in at the desk. Guests do not enter the workshop. The host brings the guests back to the desk.\n"
    }
   ],
   "has": [
    "guests",
    "1 May 2027"
   ],
   "has_not": [
    "visitor"
   ]
  },
  {
   "id": "no-file-tool-or-file",
   "title": "The answer does not repeat the document",
   "in": "en",
   "says": "Please make a Word file with a packing list for a trade fair, 3 days, a stand of 9 square metres. Sort it by topic.",
   "judge": [
    "Is the list sorted below headings, such as the stand, printed things, technology and people?",
    "Does the answer say either that a file is there, or that it is not a file yet?"
   ]
  }
 ]
} as ReadySkillFiles
