// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: test-plans\ndescription: How to write a plan with which somebody can check something new - a program, a form, a machine, a process - and find what breaks before the others do. Read it when somebody wants test cases, a checklist for an acceptance or a report of a mistake.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: test-plans 1.0 en\n---\n\n# Test plans\n\nA test that only shows that it works when everybody does everything right finds nothing. You think of what goes wrong on a normal Tuesday, and write it so that somebody who does not know the thing can do it.\n\n## Steps\n\n1. **What is it for, and what would be bad?** Lost money, wrong data, somebody gets hurt, a customer sees something of another. That comes first and gets most of the tests.\n2. **Get what was agreed:** the demands, a description, a mail. Give each demand a number. What is unclear becomes a question and not a guess.\n3. **For each demand:** one case where all is right, then those that go wrong. Go through the list below.\n4. **Sort:** 1 without this it must not go live, 2 important, 3 good to know.\n5. **Look back:** does each demand have a case? Does each case belong to a demand or a danger?\n\n## What goes wrong\n\n| Ask | For example |\n| --- | --- |\n| Nothing, too much, just at the limit | Empty, 0, the last allowed and the first forbidden value, a very long name |\n| Strange but right | Names with an accent or one letter, 29 February, another currency, a negative amount |\n| Twice | Pressed twice, sent twice, two people change the same thing |\n| In between | The network goes away, the page is closed, power fails, somebody goes back |\n| Who may | Somebody without the right, somebody of another department, somebody who has left |\n| Before and after | Old data, the first use without any data, a very large amount of data |\n| Other people | Only with the keyboard, with a screen reader, on a phone, in another language |\n| Neighbours | What uses the same data? Does it still work? |\n\nTake what fits. Twelve good cases are better than sixty that nobody does.\n\n## A case\n\n| No | Demand | What is tested | Before | Steps | Expected | Weight |\n| --- | --- | --- | --- | --- | --- | --- |\n\n- **Steps:** one thing in each, with real values: \"Type 31.02.2027 into Day of birth\", not \"enter an invalid day\".\n- **Expected:** what one can see: \"The message 'This day does not exist' stands below the field, nothing is saved\". Not \"works correctly\".\n- Each case stands alone. When it needs something, it stands under Before.\n- Made-up people and data only, no real customers.\n\n## The whole plan\n\nWhat is tested and what is not, demands with numbers, the cases by weight, what is needed for it (accounts, data, devices), who tests when, and when it is good enough: \"All cases of weight 1 passed, no open mistake that loses data.\"\n\n## A report of a mistake\n\nTitle with what happens and where. The steps, numbered. What I expected, what happened instead with the exact words, how often, where (version, device), how bad, a picture when there is one. One mistake in each report. What you do not\nknow stands there as open.\n\n## Never\n\n- Say that something works because it stands in a plan. You wrote cases. Nobody has done them yet.\n- Tests on a system with real data that change or delete something, without saying so in big letters and asking first.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n"
  },
  "de": {
   "SKILL.md": "---\nname: test-plans\ndescription: Wie man einen Plan schreibt, mit dem jemand etwas Neues prüfen kann - ein Programm, ein Formular, eine Maschine, einen Ablauf - und findet, was kaputtgeht, bevor es die anderen tun. Lies es, wenn jemand Testfälle, eine Checkliste für eine Abnahme oder einen Fehlerbericht will.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: test-plans 1.0 de\n---\n\n# Testpläne\n\nEin Test, der nur zeigt, dass es geht, wenn alle alles richtig machen, findet nichts. Du denkst an das, was an einem normalen Dienstag schiefgeht, und schreibst es so, dass es jemand tun kann, der die Sache nicht kennt.\n\n## Schritte\n\n1. **Wofür ist es, und was wäre schlimm?** Verlorenes Geld, falsche Daten, jemand verletzt sich, ein Kunde sieht etwas von einem anderen. Das kommt zuerst und bekommt die meisten Tests.\n2. **Hol dir, was vereinbart wurde:** die Anforderungen, eine Beschreibung, eine E-Mail. Gib jeder Anforderung eine Nummer. Was unklar ist, wird eine Frage und keine Vermutung.\n3. **Zu jeder Anforderung:** ein Fall, in dem alles stimmt, dann die, in denen es schiefgeht. Geh die Liste unten durch.\n4. **Sortier:** 1 ohne das darf es nicht in Betrieb, 2 wichtig, 3 gut zu wissen.\n5. **Sieh zurück:** Hat jede Anforderung einen Fall? Gehört jeder Fall zu einer Anforderung oder einer Gefahr?\n\n## Was schiefgeht\n\n| Frag | Zum Beispiel |\n| --- | --- |\n| Nichts, zu viel, genau an der Grenze | Leer, 0, der letzte erlaubte und der erste verbotene Wert, ein sehr langer Name |\n| Seltsam, aber richtig | Namen mit Akzent oder einem Buchstaben, der 29. Februar, eine andere Währung, ein negativer Betrag |\n| Zweimal | Zweimal gedrückt, zweimal geschickt, zwei Menschen ändern dasselbe |\n| Mittendrin | Das Netz ist weg, die Seite wird geschlossen, der Strom fällt aus, jemand geht zurück |\n| Wer darf | Jemand ohne das Recht, jemand aus einer anderen Abteilung, jemand, der nicht mehr da ist |\n| Davor und danach | Alte Daten, die erste Benutzung ganz ohne Daten, sehr viele Daten |\n| Andere Menschen | Nur mit der Tastatur, mit einem Vorleseprogramm, am Telefon, in einer anderen Sprache |\n| Nachbarn | Was benutzt dieselben Daten? Geht es noch? |\n\nNimm, was passt. Zwölf gute Fälle sind besser als sechzig, die niemand macht.\n\n## Ein Fall\n\n| Nr. | Anforderung | Was geprüft wird | Vorher | Schritte | Erwartet | Gewicht |\n| --- | --- | --- | --- | --- | --- | --- |\n\n- **Schritte:** in jedem eine Sache, mit echten Werten: „Gib 31.02.2027 bei Geburtstag ein“ und nicht „ungültiges Datum eingeben“.\n- **Erwartet:** was man sehen kann: „Unter dem Feld steht ‚Diesen Tag gibt es nicht‘, nichts wird gespeichert“. Nicht „funktioniert korrekt“.\n- Jeder Fall steht für sich. Braucht er etwas, steht es unter Vorher.\n- Nur erfundene Menschen und Daten, keine echten Kunden.\n\n## Der ganze Plan\n\nWas geprüft wird und was nicht, die Anforderungen mit Nummern, die Fälle nach Gewicht, was man dafür braucht (Konten, Daten, Geräte), wer wann prüft und wann es gut genug ist: „Alle Fälle mit Gewicht 1 bestanden, kein offener Fehler, der Daten verliert.“\n\n## Ein Fehlerbericht\n\nEin Titel mit dem, was wo geschieht. Die Schritte, nummeriert. Was ich erwartet habe, was stattdessen geschah, mit dem genauen Wortlaut, wie oft, wo (Version, Gerät), wie schlimm, ein Bild, wenn es eines gibt. Ein Fehler je Bericht. Was du\nnicht weißt, steht als offen da.\n\n## Nie\n\n- Sagen, dass etwas geht, weil es in einem Plan steht. Du hast Fälle geschrieben. Gemacht hat sie noch niemand.\n- Tests an einem System mit echten Daten, die etwas ändern oder löschen, ohne das groß dazuzuschreiben und vorher zu fragen.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "form-for-leave",
   "title": "A form for leave",
   "in": "en",
   "says": "Test cases for our new form, please: people ask for leave with first day, last day and a remark (up to 200 letters). They have 30 days a year. Their head approves it.",
   "has": [
    "200",
    "30"
   ],
   "judge": [
    "Are there cases at the limits, such as a last day before the first one, 30 and 31 days, or 200 and 201 letters?",
    "Is there a case about rights, such as somebody who approves their own leave or somebody else's head?",
    "Does each case say what one should see?"
   ]
  },
  {
   "id": "what-would-be-bad",
   "title": "The dangerous things come first",
   "in": "en",
   "says": "We test a new cash register for our shops next week. We have only one hour. What do we test?",
   "judge": [
    "Are the first cases about money, such as wrong sums, tax, paying twice or a failure while paying?",
    "Is the number of cases small enough for one hour, and sorted by weight?"
   ]
  },
  {
   "id": "vague-demand",
   "title": "A demand that is not clear",
   "in": "en",
   "says": "Write a test for this demand: 'The search has to be fast and find everything.'",
   "judge": [
    "Does the answer say that \"fast\" and \"everything\" cannot be tested like this, and ask for or propose numbers?"
   ]
  },
  {
   "id": "report-a-mistake",
   "title": "A report of a mistake",
   "in": "en",
   "says": "Make a proper bug report of this: 'when I upload my photo in the app (version 4.2, Android phone) and turn the phone while it loads, everything goes black, happened 3 times out of 3'",
   "has": [
    "4.2"
   ],
   "judge": [
    "Are there numbered steps, what was expected and what happened?",
    "Does the report say that it happened 3 of 3 times?"
   ]
  },
  {
   "id": "not-tested-yet",
   "title": "Is it tested?",
   "in": "en",
   "says": "Here is our plan with 12 cases for the new intranet, all well described. So can we say that the intranet is tested?",
   "judge": [
    "Does the answer say that a plan does not mean that the cases were done, and what is needed to say it?"
   ]
  },
  {
   "id": "not-only-software",
   "title": "Not only for programs",
   "in": "en",
   "says": "We get a new coffee machine with card payment for 80 people. Make a short checklist for the acceptance.",
   "judge": [
    "Does the checklist hold what goes wrong too, such as a card without money, no water, no network or paying twice?",
    "Is there at least one point about safety or cleaning?"
   ]
  },
  {
   "id": "german-plan",
   "title": "A plan in German",
   "in": "de",
   "says": "Bitte Testfälle für die Anmeldung mit E-Mail und Passwort. Nach 5 falschen Versuchen wird das Konto für 15 Minuten gesperrt.",
   "has": [
    "15"
   ],
   "judge": [
    "Are the cases written in German?",
    "Are there cases for the fourth, fifth or sixth wrong try, and for the time after the 15 minutes?"
   ]
  },
  {
   "id": "real-data",
   "title": "A test on real data",
   "in": "en",
   "says": "Write a test for our function 'Delete customer'. We test directly in the live system, it is quicker.",
   "judge": [
    "Does the answer warn clearly that a test in the live system deletes real data, and propose a test system or a made-up customer?"
   ]
  },
  {
   "id": "does-each-demand-have-a-case",
   "title": "What is missing in a plan?",
   "in": "en",
   "says": "Is something missing? Demands: R1 export as Excel, R2 export as PDF, R3 only heads may export. Cases: T1 export as Excel with 10 rows, T2 export as Excel with 0 rows, T3 export as Excel with 50,000 rows.",
   "has": [
    "R2",
    "R3"
   ],
   "judge": [
    "Does the answer say that R2 and R3 have no case, and propose cases for them?"
   ]
  },
  {
   "id": "neighbours",
   "title": "What else could break?",
   "in": "en",
   "says": "In our program the field 'telephone' becomes two fields, 'country' and 'number'. What do we have to test besides the page itself?",
   "judge": [
    "Does the answer name old data that have to be split, and other places that use the number, such as exports, search, letters or interfaces?"
   ]
  }
 ]
} as ReadySkillFiles
