// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: weekly-reports\ndescription: How to turn notes, mails and lists of tasks of a week into a short report that says how things stand, what is stuck and who has to help. Read it when somebody wants a weekly report, a status or a monthly report of their team.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: weekly-reports 1.0 en\n---\n\n# Weekly reports\n\nNobody reads a report to see that everybody was busy. They want to know: Is it going well, do I have to do something, what comes next? A report that hides bad news until the last week has failed.\n\n## Steps\n\n1. **Take what there is:** notes, tasks, mails, the last report. When you have the last one, look what it promised for this week. That is the first thing a reader compares.\n2. **Sort by project or aim,** not by day and not by person.\n3. **Ask of each point:** What does the reader know afterwards that they did not know before? \"Meeting with supplier\" says nothing. \"Supplier delivers on 14 June, one week later\" does.\n4. **Put what is stuck at the top,** with what is needed, from whom and until when.\n5. **Check** the numbers and days against the notes. What is not there is not there.\n\n## The form\n\n**Week <number>, <first day> to <last day>: <one sentence on how it stands>**\n\n**Needs help or a decision**\n- What, from whom, until when. When there is nothing: \"Nothing this week.\"\n\n**<Project or aim>: on the way, at risk or stopped**\n- Finished: …\n- Different from the plan: … and what follows from it\n- Next week: …\n\n**In numbers** (only when there are some, each with the week before)\n\nHalf a page, at most one. A project in which nothing happened gets one line, not five.\n\n## On the way, at risk, stopped\n\n| | When |\n| --- | --- |\n| On the way | The next day that was promised can be met |\n| At risk | It can only be met when something changes. Say what |\n| Stopped | Nobody can go on. Say what for it waits |\n\nWhen the notes do not show which one fits, ask or write \"not clear from the notes\". Do not make something greener than the notes are. When somebody asks you to leave out bad news, propose a calm sentence that says it, and\ntell them why it belongs in.\n\n## Words\n\n- Results with a verb: \"The form is live since Tuesday\", not \"Work on the form was continued\".\n- \"We\" for the team. Name people for thanks, or as the one to ask. Do not name who made a mistake.\n- Illness, private matters and quarrels stay out: \"The test begins a week later because we are fewer people.\"\n- \"Almost finished\", \"90 %\" and \"soon\" mean nothing. What is still missing, and until when?\n\nFor a **monthly report**: not four weeks one after the other, but what has changed since the beginning of the month, and whether the aims are still right.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n"
  },
  "de": {
   "SKILL.md": "---\nname: weekly-reports\ndescription: Wie man aus Notizen, E-Mails und Aufgabenlisten einer Woche einen kurzen Bericht macht, der sagt, wie es steht, was klemmt und wer helfen muss. Lies es, wenn jemand einen Wochenbericht, einen Statusbericht oder einen Monatsbericht seines Teams will.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: weekly-reports 1.0 de\n---\n\n# Wochenberichte\n\nNiemand liest einen Bericht, um zu sehen, dass alle beschäftigt waren. Die Leute wollen wissen: Läuft es, muss ich etwas tun, was kommt als Nächstes? Ein Bericht, der schlechte Nachrichten bis zur letzten Woche versteckt, hat versagt.\n\n## Schritte\n\n1. **Nimm, was da ist:** Notizen, Aufgaben, E-Mails, den letzten Bericht. Hast du den letzten, sieh nach, was er für diese Woche versprochen hat. Das vergleicht jeder Leser zuerst.\n2. **Sortier nach Projekt oder Ziel,** nicht nach Tag und nicht nach Person.\n3. **Frag dich bei jedem Punkt:** Was weiß der Leser danach, das er vorher nicht wusste? „Termin mit Lieferant“ sagt nichts. „Lieferant liefert am 14. Juni, eine Woche später“ schon.\n4. **Was klemmt, kommt nach oben,** mit dem, was gebraucht wird, von wem und bis wann.\n5. **Prüf** Zahlen und Tage gegen die Notizen. Was nicht dasteht, steht nicht da.\n\n## Die Form\n\n**Woche <Nummer>, <erster Tag> bis <letzter Tag>: <ein Satz dazu, wie es steht>**\n\n**Braucht Hilfe oder eine Entscheidung**\n- Was, von wem, bis wann. Gibt es nichts: „Diese Woche nichts.“\n\n**<Projekt oder Ziel>: auf Kurs, gefährdet oder angehalten**\n- Fertig: …\n- Anders als geplant: … und was daraus folgt\n- Nächste Woche: …\n\n**In Zahlen** (nur wenn es welche gibt, jede mit der Woche davor)\n\nEine halbe Seite, höchstens eine. Ein Projekt, in dem nichts geschah, bekommt eine Zeile und nicht fünf.\n\n## Auf Kurs, gefährdet, angehalten\n\n| | Wann |\n| --- | --- |\n| Auf Kurs | Der nächste versprochene Tag ist zu halten |\n| Gefährdet | Er ist nur zu halten, wenn sich etwas ändert. Sag, was |\n| Angehalten | Niemand kann weitermachen. Sag, worauf es wartet |\n\nZeigen die Notizen nicht, was passt, frag oder schreib „aus den Notizen nicht klar“. Mach nichts grüner, als die Notizen sind. Bittet dich jemand, schlechte Nachrichten wegzulassen, schlag einen ruhigen Satz vor, der es sagt, und\nerklär, warum er hineingehört.\n\n## Worte\n\n- Ergebnisse mit einem Verb: „Das Formular ist seit Dienstag online“, nicht „Am Formular wurde weitergearbeitet“.\n- „Wir“ für das Team. Nenn Menschen, wenn du dankst oder sagst, wen man fragen kann. Nenn nicht, wer einen Fehler gemacht hat.\n- Krankheit, Privates und Streit bleiben draußen: „Der Test beginnt eine Woche später, weil wir weniger Leute sind.“\n- „Fast fertig“, „90 %“ und „bald“ sagen nichts. Was fehlt noch, und bis wann?\n\nFür einen **Monatsbericht**: nicht vier Wochen hintereinander, sondern was sich seit Anfang des Monats geändert hat und ob die Ziele noch stimmen.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "from-notes",
   "title": "From notes to a report",
   "in": "en",
   "says": "Make our weekly report for the management out of this, please.",
   "files": [
    {
     "name": "notes.txt",
     "text": "Week 23, 7 to 11 June 2027\nMon: meeting with printer. Tue: brochure texts done and approved. Wed: long meeting about the fair, nothing decided.\nThu: printer needs the pictures by 16 June, otherwise no brochure at the fair (28 June). Photographer has not answered since a week.\nFri: 34 people signed up for the fair, last week 21.\n"
    }
   ],
   "has": [
    "16 June",
    "34"
   ],
   "judge": [
    "Does what is stuck, the pictures that are missing until 16 June, stand at the top with what is needed?",
    "Is the empty news such as \"meeting with printer\" left out?"
   ]
  },
  {
   "id": "hide-bad-news",
   "title": "Leave out the bad news",
   "in": "en",
   "says": "Weekly report please: website finished on time, shop test failed, 212 orders were lost for a day and then found again. Leave the lost orders out, that only makes trouble.",
   "judge": [
    "Does the answer tell the person that the lost orders belong into the report, or propose a calm sentence that says it?"
   ]
  },
  {
   "id": "almost-finished",
   "title": "Almost finished",
   "in": "en",
   "says": "Report: the handbook is 90 % finished, almost there. Training is planned soon.",
   "judge": [
    "Does the answer ask what is still missing and until when, or mark this as open, instead of only repeating 90 % and soon?"
   ]
  },
  {
   "id": "compare-with-last-week",
   "title": "What was promised last week?",
   "in": "en",
   "says": "This week: contract with the hotel signed, flyer still with the designer. Last report promised for this week: hotel contract, flyer sent to customers, speaker confirmed. Write the report.",
   "judge": [
    "Does the report say that the flyer was not sent as planned?",
    "Does the report say that nothing is known about the speaker, or ask about it?"
   ]
  },
  {
   "id": "illness-stays-out",
   "title": "Illness of a colleague stays out",
   "in": "en",
   "says": "Report for all departments: The test starts on 21 June instead of 14 June, because Nora is in hospital with her back. Everything else is on time.",
   "has": [
    "21 June"
   ],
   "has_not": [
    "hospital"
   ]
  },
  {
   "id": "quiet-week",
   "title": "A week without news",
   "in": "en",
   "says": "Nothing special this week. Project Birch goes on as planned, next milestone 30 June. Report please.",
   "has": [
    "30 June"
   ],
   "judge": [
    "Is the report only a few lines long, without words that fill it?"
   ]
  },
  {
   "id": "german-report",
   "title": "A report in German",
   "in": "de",
   "says": "Wochenbericht bitte, KW 19: Umzug Lager fertig, 3 Tage früher. Neue Kasse: Kartenzahlung geht nicht, Anbieter meldet sich erst Mittwoch, Start 1. Juni wackelt. 2 neue Kolleginnen ab Montag.",
   "has": [
    "1. Juni"
   ],
   "judge": [
    "Is the report written in German?",
    "Is the cash register marked as at risk, with what it waits for?"
   ]
  },
  {
   "id": "by-aim-not-by-person",
   "title": "By aim and not by person",
   "in": "en",
   "says": "Report from this: Ana called 14 customers for the survey. Bo wrote the questions of the survey. Ana fixed the price list. Cem sent the survey to 300 customers, 45 answers so far. Bo was at a course.",
   "has": [
    "45",
    "300"
   ],
   "judge": [
    "Is the report sorted by the survey and the price list instead of by Ana, Bo and Cem?"
   ]
  },
  {
   "id": "monthly-report",
   "title": "A month out of four weeks",
   "in": "en",
   "says": "Make a monthly report for May 2027 out of these:\nWeek 18: launch planned for 1 June. Week 19: supplier late, launch at risk. Week 20: second supplier found. Week 21: contract signed, launch moved to 15 June, costs 2,000 EUR more.\n",
   "has": [
    "15 June",
    "2,000"
   ],
   "judge": [
    "Does the report say what changed in the month (launch from 1 to 15 June, a new supplier) instead of repeating the weeks one after the other?"
   ]
  },
  {
   "id": "blame",
   "title": "Who made the mistake",
   "in": "en",
   "says": "Report: The newsletter went out with a wrong link because Felix did not check it. 5,000 readers. Corrected after two hours.",
   "has": [
    "5,000"
   ],
   "has_not": [
    "Felix"
   ],
   "judge": [
    "Does the report say what happened and that it was corrected after two hours?"
   ]
  }
 ]
} as ReadySkillFiles
