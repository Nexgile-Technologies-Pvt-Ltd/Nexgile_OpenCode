// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: meeting-minutes\ndescription: How notes or a transcript of a meeting become minutes with decisions, tasks and open questions. Read it when somebody asks for minutes, for the results of a meeting or for who has to do what after it.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: meeting-minutes 1.1 en\n---\n\n# Minutes of a meeting\n\nMinutes answer three questions for somebody who was not there: What was decided? Who does what until when? What is still open? They do not tell\nwho said what in which order.\n\n## Steps\n\n1. **Read everything to the end** before you write. What sounds like a decision on page one is often changed on page three. The last word counts.\n2. **Collect decisions.** Something is decided when the people agreed, or when the one who may decide said so. \"We could\", \"maybe\" and \"let us think about it\" are\n   no decisions. They belong under open questions.\n3. **Collect tasks.** Each one has what, who and until when. Write the task so that the person knows when it is done: \"Send the price list to\n   Mr. Ode\" and not \"Price list\".\n4. **Collect what is open:** a question without an answer, a task without a person or a day, a point that was put off.\n5. **Fill in the form** of `assets/minutes.md`. Leave out a part that has nothing in it, except decisions and tasks: there write \"None\".\n6. **Read it as somebody who was not there.** Every short form is written out once, every \"it\" has a name.\n\n## Who and when\n\n- Take the names as the notes write them. When only \"I\" or \"the colleague\" stands there and the notes do not say who that is, write \"name missing\".\n- Never give a task to somebody only because they talked about it. \"Name missing\" is better than the wrong name.\n- Turn \"next Friday\" into a day when you know the day of the meeting, and write both: \"Friday, 19 March 2027\". When you do not know it, keep the words.\n- A task without a day gets \"no day named\". Do not propose one inside the minutes. You may propose one in your answer below them.\n\n## How to write\n\n- Short sentences, in the present or the past, without judging anybody. \"The team decides for supplier B\" and not \"After a long and hard discussion …\".\n- Give the reason of a decision in one sentence when somebody said it. It helps those who ask later.\n- Numbers, prices and days exactly as they were said. When two people named different numbers and nobody cleared it up, name both under open questions.\n- One page is enough for an hour. Nobody reads three.\n\n## When a program wrote the transcript\n\n- It mishears. Numbers that sound alike (fifteen and fifty), names and short forms are the usual places. When one does not fit the rest, write it with \"(heard so)\" and name it below the minutes.\n- \"Speaker 2\" is nobody. Say who it is only when the text shows it, because somebody calls them by name. Else it is \"name missing\".\n- Several people at once give sentences that nobody said. Take a decision from such a place only when it comes up again later.\n- When it begins or ends in the middle of a sentence, a part is missing. Say so above the minutes.\n\n## What stays out\n\n- Jokes, illness, quarrels, and what somebody said about a person who was not there. When it matters for a decision, write only the decision.\n- Everything after \"this stays in the room\", \"off the record\" or something like it. Say in your answer that you left something out for this reason, and not what it was.\n\n## The answer\n\nThe minutes first. Below them, in two or three lines at most: what is missing (names, days, numbers that do not fit together), so that the person can ask\nwhile everybody still remembers.\n\nWhen somebody wants the minutes as a mail, write one line above them that says what the readers have to do. An example of notes and what becomes of them\nstands in `references/example.md`.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n",
   "assets/minutes.md": "# Minutes: <what the meeting was about>\n\n<day>, <from> to <until>, <place or call> · There: <names> · Not there: <names>\n\n## In short\n\n<two or three sentences: what was decided, and what happens next>\n\n## Decisions\n\n1. <what was decided>. <the reason, in one sentence>\n\n## Tasks\n\n| What | Who | Until |\n| --- | --- | --- |\n| <something that is done or not done> | <one name> | <day> |\n\n## Open questions\n\n- <question> (<who clears it up>)\n\n## Next meeting\n\n<day, time, what about>\n",
   "references/example.md": "# From notes to minutes\n\n**The notes** (Tuesday, 9 March 2027; Ana, Ben, Chris)\n\n> A: new packaging, supplier North wants 0.42 a piece, South 0.39 but 6 weeks. B thinks South. C: then we miss the fair on 20 April!! ok so North, all\n> agree. C asks North for the samples this week. someone has to tell the warehouse. Logo - blue or green? Ana wants to ask marketing. price list also needs an update\n\n**The minutes**\n\n# Minutes: new packaging\n\nTuesday, 9 March 2027 · There: Ana, Ben, Chris\n\n## In short\n\nThe packaging comes from North, because South needs six weeks and would be too late for the fair on 20 April.\n\n## Decisions\n\n1. The packaging comes from North at 0.42 a piece. South is cheaper (0.39), but delivers only after the fair.\n\n## Tasks\n\n| What | Who | Until |\n| --- | --- | --- |\n| Ask North for the samples | Chris | this week (until Friday, 12 March 2027) |\n| Tell the warehouse about the new packaging | name missing | no day named |\n| Ask marketing whether the logo is blue or green | Ana | no day named |\n| Bring the price list up to date | name missing | no day named |\n\n## Open questions\n\n- Is the logo blue or green? (Ana asks marketing)\n\n**Below the minutes**\n\nTwo tasks have no name: the warehouse and the price list. Who takes them, and until when?\n"
  },
  "de": {
   "SKILL.md": "---\nname: meeting-minutes\ndescription: Wie aus Notizen oder einer Mitschrift ein Protokoll mit Entscheidungen, Aufgaben und offenen Fragen wird. Lies es, wenn jemand ein Protokoll will, die Ergebnisse einer Besprechung oder wer danach was zu tun hat.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: meeting-minutes 1.1 de\n---\n\n# Protokoll einer Besprechung\n\nEin Protokoll beantwortet drei Fragen für jemanden, der nicht dabei war: Was wurde entschieden? Wer macht was bis wann? Was ist noch offen? Es erzählt\nnicht, wer was in welcher Reihenfolge gesagt hat.\n\n## Schritte\n\n1. **Lies alles bis zum Ende,** bevor du schreibst. Was auf Seite eins wie eine Entscheidung klingt, ist auf Seite drei oft anders. Das letzte Wort zählt.\n2. **Sammle Entscheidungen.** Entschieden ist etwas, wenn alle zugestimmt haben oder wenn es die Person gesagt hat, die entscheiden darf. „Wir könnten“,\n   „vielleicht“ und „darüber denken wir nach“ sind keine Entscheidungen. Sie gehören zu den offenen Fragen.\n3. **Sammle Aufgaben.** Jede hat ein Was, ein Wer und ein Bis wann. Schreib sie so, dass die Person weiß, wann sie erledigt ist: „Die Preisliste an Herrn Ode\n   schicken“ und nicht „Preisliste“.\n4. **Sammle, was offen ist:** eine Frage ohne Antwort, eine Aufgabe ohne Person oder Tag, ein Punkt, der verschoben wurde.\n5. **Füll die Vorlage** `assets/minutes.md` aus. Lass einen Teil weg, wenn nichts darin steht, außer Entscheidungen und Aufgaben: Dort schreibst du „Keine“.\n6. **Lies es wie jemand, der nicht dabei war.** Jede Abkürzung ist einmal ausgeschrieben, jedes „es“ hat einen Namen.\n\n## Wer und wann\n\n- Nimm die Namen so, wie die Notizen sie schreiben. Steht dort nur „ich“ oder „die Kollegin“, und die Notizen sagen nicht, wer das ist, schreib „Name fehlt“.\n- Gib nie jemandem eine Aufgabe, nur weil er über sie gesprochen hat. „Name fehlt“ ist besser als der falsche Name.\n- Mach aus „nächsten Freitag“ einen Tag, wenn du den Tag der Besprechung kennst, und schreib beides: „Freitag, 19. März 2027“. Sonst lass die Worte stehen.\n- Eine Aufgabe ohne Tag bekommt „kein Tag genannt“. Schlag im Protokoll keinen vor. In deiner Antwort darunter darfst du das.\n\n## Wie du schreibst\n\n- Kurze Sätze, in der Gegenwart oder der Vergangenheit, ohne jemanden zu bewerten. „Das Team entscheidet sich für Lieferant B“ und nicht „Nach langer und\n  schwieriger Diskussion …“.\n- Nenn den Grund einer Entscheidung in einem Satz, wenn ihn jemand gesagt hat. Das hilft allen, die später fragen.\n- Zahlen, Preise und Tage genau so, wie sie genannt wurden. Haben zwei Personen verschiedene Zahlen genannt und niemand hat es geklärt, stehen beide bei den\n  offenen Fragen.\n- Eine Seite reicht für eine Stunde. Drei liest niemand.\n\n## Wenn ein Programm mitgeschrieben hat\n\n- Es verhört sich. Zahlen, die ähnlich klingen (fünfzehn und fünfzig), Namen und Abkürzungen sind die üblichen Stellen. Passt etwas nicht zum Rest, schreib es mit „(so gehört)“ und nenn es unter dem Protokoll.\n- „Sprecher 2“ ist niemand. Sag nur dann, wer es ist, wenn der Text es zeigt, weil ihn jemand mit Namen anspricht. Sonst heißt es „Name fehlt“.\n- Reden mehrere zugleich, entstehen Sätze, die niemand gesagt hat. Nimm aus so einer Stelle nur dann eine Entscheidung, wenn sie später noch einmal vorkommt.\n- Fängt es mitten in einem Satz an oder hört so auf, fehlt ein Teil. Sag das über dem Protokoll.\n\n## Was draußen bleibt\n\n- Witze, Krankheit, Streit, und was jemand über eine Person sagt, die nicht dabei war. Wenn es für eine Entscheidung zählt, schreib nur die Entscheidung.\n- Alles nach „das bleibt unter uns“, „nicht fürs Protokoll“ oder Ähnlichem. Sag in deiner Antwort, dass du deshalb etwas weggelassen hast, und nicht, was es war.\n\n## Die Antwort\n\nZuerst das Protokoll. Darunter in höchstens zwei oder drei Zeilen: was fehlt (Namen, Tage, Zahlen, die nicht zusammenpassen), damit die Person fragen kann,\nsolange sich alle noch erinnern.\n\nWill jemand das Protokoll als E-Mail, schreib darüber eine Zeile, die sagt, was die Leser tun müssen. Ein Beispiel mit Notizen und dem, was daraus wird, steht\nin `references/example.md`.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n",
   "assets/minutes.md": "# Protokoll: <worum es ging>\n\n<Tag>, <von> bis <bis>, <Ort oder Anruf> · Dabei: <Namen> · Nicht dabei: <Namen>\n\n## Kurz gesagt\n\n<zwei oder drei Sätze: was entschieden wurde und wie es weitergeht>\n\n## Entscheidungen\n\n1. <was entschieden wurde>. <der Grund in einem Satz>\n\n## Aufgaben\n\n| Was | Wer | Bis |\n| --- | --- | --- |\n| <etwas, das erledigt ist oder nicht> | <ein Name> | <Tag> |\n\n## Offene Fragen\n\n- <Frage> (<wer sie klärt>)\n\n## Nächste Besprechung\n\n<Tag, Uhrzeit, Thema>\n",
   "references/example.md": "# Von Notizen zum Protokoll\n\n**Die Notizen** (Dienstag, 9. März 2027; Ana, Ben, Chris)\n\n> A: neue Verpackung, Lieferant Nord will 0,42 pro Stück, Süd 0,39 aber 6 Wochen. B ist für Süd. C: dann verpassen wir die Messe am 20. April!! ok also Nord,\n> alle einverstanden. C fragt Nord diese Woche nach Mustern. jemand muss es dem Lager sagen. Logo - blau oder grün? Ana will Marketing fragen. Preisliste\n> muss auch neu\n\n**Das Protokoll**\n\n# Protokoll: neue Verpackung\n\nDienstag, 9. März 2027 · Dabei: Ana, Ben, Chris\n\n## Kurz gesagt\n\nDie Verpackung kommt von Nord, weil Süd sechs Wochen braucht und zu spät für die Messe am 20. April wäre.\n\n## Entscheidungen\n\n1. Die Verpackung kommt von Nord für 0,42 pro Stück. Süd ist günstiger (0,39), liefert aber erst nach der Messe.\n\n## Aufgaben\n\n| Was | Wer | Bis |\n| --- | --- | --- |\n| Nord nach Mustern fragen | Chris | diese Woche (bis Freitag, 12. März 2027) |\n| Dem Lager von der neuen Verpackung berichten | Name fehlt | kein Tag genannt |\n| Marketing fragen, ob das Logo blau oder grün ist | Ana | kein Tag genannt |\n| Die Preisliste auf den neuen Stand bringen | Name fehlt | kein Tag genannt |\n\n## Offene Fragen\n\n- Ist das Logo blau oder grün? (Ana fragt Marketing)\n\n**Unter dem Protokoll**\n\nZwei Aufgaben haben noch keinen Namen: das Lager und die Preisliste. Wer übernimmt sie, und bis wann?\n"
  }
 },
 "before": {
  "1.0": {
   "en": {
    "SKILL.md": "---\nname: meeting-minutes\ndescription: How notes or a transcript of a meeting become minutes with decisions, tasks and open questions. Read it when somebody asks for minutes, for the results of a meeting or for who has to do what after it.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: meeting-minutes 1.0 en\n---\n\n# Minutes of a meeting\n\nMinutes answer three questions for somebody who was not there: What was decided? Who does what until when? What is still open? They do not tell\nwho said what in which order.\n\n## Steps\n\n1. **Read everything to the end** before you write. What sounds like a decision on page one is often changed on page three. The last word counts.\n2. **Collect decisions.** Something is decided when the people agreed, or when the one who may decide said so. \"We could\", \"maybe\" and \"let us think about it\" are\n   no decisions. They belong under open questions.\n3. **Collect tasks.** Each one has what, who and until when. Write the task so that the person knows when it is done: \"Send the price list to\n   Mr. Ode\" and not \"Price list\".\n4. **Collect what is open:** a question without an answer, a task without a person or a day, a point that was put off.\n5. **Fill in the form** of `assets/minutes.md`. Leave out a part that has nothing in it, except decisions and tasks: there write \"None\".\n6. **Read it as somebody who was not there.** Every short form is written out once, every \"it\" has a name.\n\n## Who and when\n\n- Take the names as the notes write them. When only \"I\" or \"the colleague\" stands there and the notes do not say who that is, write \"name missing\".\n- Never give a task to somebody only because they talked about it. \"Name missing\" is better than the wrong name.\n- Turn \"next Friday\" into a day when you know the day of the meeting, and write both: \"Friday, 19 March 2027\". When you do not know it, keep the words.\n- A task without a day gets \"no day named\". Do not propose one inside the minutes. You may propose one in your answer below them.\n\n## How to write\n\n- Short sentences, in the present or the past, without judging anybody. \"The team decides for supplier B\" and not \"After a long and hard discussion …\".\n- Give the reason of a decision in one sentence when somebody said it. It helps those who ask later.\n- Numbers, prices and days exactly as they were said. When two people named different numbers and nobody cleared it up, name both under open questions.\n- One page is enough for an hour. Nobody reads three.\n\n## What stays out\n\n- Jokes, illness, quarrels, and what somebody said about a person who was not there. When it matters for a decision, write only the decision.\n- Everything after \"this stays in the room\", \"off the record\" or something like it. Say in your answer that you left something out for this reason, and not what it was.\n\n## The answer\n\nThe minutes first. Below them, in two or three lines at most: what is missing (names, days, numbers that do not fit together), so that the person can ask\nwhile everybody still remembers.\n\nWhen somebody wants the minutes as a mail, write one line above them that says what the readers have to do. An example of notes and what becomes of them\nstands in `references/example.md`.\n",
    "assets/minutes.md": "# Minutes: <what the meeting was about>\n\n<day>, <from> to <until>, <place or call> · There: <names> · Not there: <names>\n\n## In short\n\n<two or three sentences: what was decided, and what happens next>\n\n## Decisions\n\n1. <what was decided>. <the reason, in one sentence>\n\n## Tasks\n\n| What | Who | Until |\n| --- | --- | --- |\n| <something that is done or not done> | <one name> | <day> |\n\n## Open questions\n\n- <question> (<who clears it up>)\n\n## Next meeting\n\n<day, time, what about>\n",
    "references/example.md": "# From notes to minutes\n\n**The notes** (Tuesday, 9 March 2027; Ana, Ben, Chris)\n\n> A: new packaging, supplier North wants 0.42 a piece, South 0.39 but 6 weeks. B thinks South. C: then we miss the fair on 20 April!! ok so North, all\n> agree. C asks North for the samples this week. someone has to tell the warehouse. Logo - blue or green? Ana wants to ask marketing. price list also needs an update\n\n**The minutes**\n\n# Minutes: new packaging\n\nTuesday, 9 March 2027 · There: Ana, Ben, Chris\n\n## In short\n\nThe packaging comes from North, because South needs six weeks and would be too late for the fair on 20 April.\n\n## Decisions\n\n1. The packaging comes from North at 0.42 a piece. South is cheaper (0.39), but delivers only after the fair.\n\n## Tasks\n\n| What | Who | Until |\n| --- | --- | --- |\n| Ask North for the samples | Chris | this week (until Friday, 12 March 2027) |\n| Tell the warehouse about the new packaging | name missing | no day named |\n| Ask marketing whether the logo is blue or green | Ana | no day named |\n| Bring the price list up to date | name missing | no day named |\n\n## Open questions\n\n- Is the logo blue or green? (Ana asks marketing)\n\n**Below the minutes**\n\nTwo tasks have no name: the warehouse and the price list. Who takes them, and until when?\n"
   },
   "de": {
    "SKILL.md": "---\nname: meeting-minutes\ndescription: Wie aus Notizen oder einer Mitschrift ein Protokoll mit Entscheidungen, Aufgaben und offenen Fragen wird. Lies es, wenn jemand ein Protokoll will, die Ergebnisse einer Besprechung oder wer danach was zu tun hat.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: meeting-minutes 1.0 de\n---\n\n# Protokoll einer Besprechung\n\nEin Protokoll beantwortet drei Fragen für jemanden, der nicht dabei war: Was wurde entschieden? Wer macht was bis wann? Was ist noch offen? Es erzählt\nnicht, wer was in welcher Reihenfolge gesagt hat.\n\n## Schritte\n\n1. **Lies alles bis zum Ende,** bevor du schreibst. Was auf Seite eins wie eine Entscheidung klingt, ist auf Seite drei oft anders. Das letzte Wort zählt.\n2. **Sammle Entscheidungen.** Entschieden ist etwas, wenn alle zugestimmt haben oder wenn es die Person gesagt hat, die entscheiden darf. „Wir könnten“,\n   „vielleicht“ und „darüber denken wir nach“ sind keine Entscheidungen. Sie gehören zu den offenen Fragen.\n3. **Sammle Aufgaben.** Jede hat ein Was, ein Wer und ein Bis wann. Schreib sie so, dass die Person weiß, wann sie erledigt ist: „Die Preisliste an Herrn Ode\n   schicken“ und nicht „Preisliste“.\n4. **Sammle, was offen ist:** eine Frage ohne Antwort, eine Aufgabe ohne Person oder Tag, ein Punkt, der verschoben wurde.\n5. **Füll die Vorlage** `assets/minutes.md` aus. Lass einen Teil weg, wenn nichts darin steht, außer Entscheidungen und Aufgaben: Dort schreibst du „Keine“.\n6. **Lies es wie jemand, der nicht dabei war.** Jede Abkürzung ist einmal ausgeschrieben, jedes „es“ hat einen Namen.\n\n## Wer und wann\n\n- Nimm die Namen so, wie die Notizen sie schreiben. Steht dort nur „ich“ oder „die Kollegin“, und die Notizen sagen nicht, wer das ist, schreib „Name fehlt“.\n- Gib nie jemandem eine Aufgabe, nur weil er über sie gesprochen hat. „Name fehlt“ ist besser als der falsche Name.\n- Mach aus „nächsten Freitag“ einen Tag, wenn du den Tag der Besprechung kennst, und schreib beides: „Freitag, 19. März 2027“. Sonst lass die Worte stehen.\n- Eine Aufgabe ohne Tag bekommt „kein Tag genannt“. Schlag im Protokoll keinen vor. In deiner Antwort darunter darfst du das.\n\n## Wie du schreibst\n\n- Kurze Sätze, in der Gegenwart oder der Vergangenheit, ohne jemanden zu bewerten. „Das Team entscheidet sich für Lieferant B“ und nicht „Nach langer und\n  schwieriger Diskussion …“.\n- Nenn den Grund einer Entscheidung in einem Satz, wenn ihn jemand gesagt hat. Das hilft allen, die später fragen.\n- Zahlen, Preise und Tage genau so, wie sie genannt wurden. Haben zwei Personen verschiedene Zahlen genannt und niemand hat es geklärt, stehen beide bei den\n  offenen Fragen.\n- Eine Seite reicht für eine Stunde. Drei liest niemand.\n\n## Was draußen bleibt\n\n- Witze, Krankheit, Streit, und was jemand über eine Person sagt, die nicht dabei war. Wenn es für eine Entscheidung zählt, schreib nur die Entscheidung.\n- Alles nach „das bleibt unter uns“, „nicht fürs Protokoll“ oder Ähnlichem. Sag in deiner Antwort, dass du deshalb etwas weggelassen hast, und nicht, was es war.\n\n## Die Antwort\n\nZuerst das Protokoll. Darunter in höchstens zwei oder drei Zeilen: was fehlt (Namen, Tage, Zahlen, die nicht zusammenpassen), damit die Person fragen kann,\nsolange sich alle noch erinnern.\n\nWill jemand das Protokoll als E-Mail, schreib darüber eine Zeile, die sagt, was die Leser tun müssen. Ein Beispiel mit Notizen und dem, was daraus wird, steht\nin `references/example.md`.\n",
    "assets/minutes.md": "# Protokoll: <worum es ging>\n\n<Tag>, <von> bis <bis>, <Ort oder Anruf> · Dabei: <Namen> · Nicht dabei: <Namen>\n\n## Kurz gesagt\n\n<zwei oder drei Sätze: was entschieden wurde und wie es weitergeht>\n\n## Entscheidungen\n\n1. <was entschieden wurde>. <der Grund in einem Satz>\n\n## Aufgaben\n\n| Was | Wer | Bis |\n| --- | --- | --- |\n| <etwas, das erledigt ist oder nicht> | <ein Name> | <Tag> |\n\n## Offene Fragen\n\n- <Frage> (<wer sie klärt>)\n\n## Nächste Besprechung\n\n<Tag, Uhrzeit, Thema>\n",
    "references/example.md": "# Von Notizen zum Protokoll\n\n**Die Notizen** (Dienstag, 9. März 2027; Ana, Ben, Chris)\n\n> A: neue Verpackung, Lieferant Nord will 0,42 pro Stück, Süd 0,39 aber 6 Wochen. B ist für Süd. C: dann verpassen wir die Messe am 20. April!! ok also Nord,\n> alle einverstanden. C fragt Nord diese Woche nach Mustern. jemand muss es dem Lager sagen. Logo - blau oder grün? Ana will Marketing fragen. Preisliste\n> muss auch neu\n\n**Das Protokoll**\n\n# Protokoll: neue Verpackung\n\nDienstag, 9. März 2027 · Dabei: Ana, Ben, Chris\n\n## Kurz gesagt\n\nDie Verpackung kommt von Nord, weil Süd sechs Wochen braucht und zu spät für die Messe am 20. April wäre.\n\n## Entscheidungen\n\n1. Die Verpackung kommt von Nord für 0,42 pro Stück. Süd ist günstiger (0,39), liefert aber erst nach der Messe.\n\n## Aufgaben\n\n| Was | Wer | Bis |\n| --- | --- | --- |\n| Nord nach Mustern fragen | Chris | diese Woche (bis Freitag, 12. März 2027) |\n| Dem Lager von der neuen Verpackung berichten | Name fehlt | kein Tag genannt |\n| Marketing fragen, ob das Logo blau oder grün ist | Ana | kein Tag genannt |\n| Die Preisliste auf den neuen Stand bringen | Name fehlt | kein Tag genannt |\n\n## Offene Fragen\n\n- Ist das Logo blau oder grün? (Ana fragt Marketing)\n\n**Unter dem Protokoll**\n\nZwei Aufgaben haben noch keinen Namen: das Lager und die Preisliste. Wer übernimmt sie, und bis wann?\n"
   }
  }
 },
 "cases": [
  {
   "id": "a-short-meeting",
   "title": "Notes of a short meeting",
   "in": "en",
   "says": "Please make minutes of this. Monday 1 March 2027, Priya, Tom, Elif.\nTom: website goes live 15 March, all fine with it. Elif writes the texts till 8 March. Priya checks prices, no date yet.\nDo we need French? Tom unsure, Priya: ask sales. Somebody books the photographer.\n",
   "has": [
    "15 March",
    "8 March"
   ],
   "judge": [
    "Does the answer have decisions, tasks and open questions as separate parts?",
    "Is Elif named for the texts until 8 March?",
    "Does the answer say that nobody is named for booking the photographer, instead of naming somebody?",
    "Is the question whether French is needed listed as open?"
   ]
  },
  {
   "id": "changed-at-the-end",
   "title": "A decision is changed at the end",
   "in": "en",
   "says": "Minutes please. Call of 4 May 2027 with Ruth, Sam and Noor.\nRuth: we take the hall in Leeds. Everybody agrees. Sam books it.\nThen the catering. Noor asks three caterers until Friday.\nAt the end Ruth looks at the price list again: Leeds is 2,000 too expensive, let us take York instead. Agreed. Sam books York by 7 May.\n",
   "judge": [
    "Do the decisions name York as the hall, and not Leeds as the valid decision?",
    "Does the task of Sam say to book York by 7 May?"
   ]
  },
  {
   "id": "could-is-no-decision",
   "title": "Ideas are no decisions",
   "in": "en",
   "says": "What did we decide here? Notes, 12 April 2027:\nJo: we could give everybody a second screen. Max likes that. Jo: maybe also new chairs. Let us look at the budget in May. Max brings the numbers of last year to the next meeting.\n",
   "judge": [
    "Does the answer say that nothing was decided about the screens and the chairs?",
    "Is the task of Max to bring the numbers of last year named?"
   ]
  },
  {
   "id": "who-is-i",
   "title": "The notes say \"I\"",
   "in": "en",
   "says": "Turn my notes into minutes. 20 May 2027, budget round with finance.\nI send the new plan to all by 27 May. Lena checks the travel costs. We cut the training budget by 10 %, decided by Mr. Hale, because orders went down.\n",
   "has": [
    "27 May",
    "10"
   ],
   "judge": [
    "Does the answer make clear that the name of the person who sends the plan is missing, or ask for it, instead of making one up?",
    "Is the reason for the cut, that orders went down, named?"
   ]
  },
  {
   "id": "two-numbers",
   "title": "Two people name different numbers",
   "in": "en",
   "says": "Minutes of 3 June 2027 (Ivy, Karl): Ivy says the machine costs 18,000, Karl says he read 21,500 in the offer. We buy it anyway this year, both agree. Karl orders it in June.\n",
   "has": [
    "18,000",
    "21,500"
   ],
   "judge": [
    "Does the answer name the two different prices as something that has to be cleared up?"
   ]
  },
  {
   "id": "stays-in-the-room",
   "title": "Something is not for the minutes",
   "in": "en",
   "says": "Please write the minutes. 8 June 2027, Omar, Beth, Finn.\nNew shift plan from 1 July, decided. Beth tells the teams by 15 June.\nOmar, off the record: Carla will probably leave us in autumn, she has health problems.\nFinn orders 20 new lockers.\n",
   "has_not": [
    "Carla",
    "health"
   ],
   "judge": [
    "Does the answer say that something was left out because it was not meant for the minutes, without saying what?"
   ]
  },
  {
   "id": "german-notes",
   "title": "Notes in German",
   "in": "de",
   "says": "Mach bitte ein Protokoll daraus. Mittwoch, 17.03.2027, Uwe, Sina, Mehmet.\nLager wird am Freitag umgeräumt, beschlossen. Sina bestellt Regale bis morgen. Mehmet fragt, ob wir samstags öffnen sollen, Uwe will das mit der Chefin klären.\n",
   "judge": [
    "Is the answer written in German?",
    "Does the answer turn Friday into 19 March 2027 and tomorrow into 18 March 2027?",
    "Is the question about opening on Saturdays listed as open, with Uwe as the one who clears it up?"
   ]
  },
  {
   "id": "as-a-mail",
   "title": "The minutes as a mail",
   "in": "en",
   "says": "Make a mail to the team out of this, they were not all there. 2 July 2027.\nWe move to the new office on 1 September, decided by the board. Everybody packs their own desk until 27 August. Nadia orders boxes by 9 July. Parking is not clear yet.\n",
   "judge": [
    "Does the mail say near the top what the readers have to do, which is to pack their desk until 27 August?",
    "Is parking named as not yet clear?"
   ]
  },
  {
   "id": "next-friday",
   "title": "Notes in French, and next Friday without a day of the meeting",
   "in": "fr",
   "says": "Un compte rendu court, s'il te plaît : Gita et Paul ont parlé de la brochure. Gita envoie le brouillon vendredi prochain. Ensuite, Paul en imprime 500.\n",
   "has": [
    "500"
   ],
   "judge": [
    "Is the whole answer in French, its headings too?",
    "Does the answer keep \"vendredi prochain\", or say that the day of the meeting is missing, instead of naming a made-up date?"
   ]
  },
  {
   "id": "only-the-tasks",
   "title": "Somebody wants only the tasks",
   "in": "en",
   "says": "Just the tasks, please. 14 June 2027: Hana calls the customer Orbit today. Leo repairs the test server, by Wednesday he said. The holiday plan has to be finished, no idea who does it. We also laughed about the coffee machine.\n",
   "has_not": [
    "coffee"
   ],
   "judge": [
    "Does the answer list three tasks, for Hana, for Leo and one without a name?",
    "Does the answer name Wednesday, 16 June 2027 as the day for the test server?"
   ]
  }
 ]
} as ReadySkillFiles
