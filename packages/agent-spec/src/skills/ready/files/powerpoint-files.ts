// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: powerpoint-files\ndescription: How to plan and write slides so that each one has a message and all of them together tell one story. Read it when somebody wants a presentation, slides or a deck, or gives you slides to make better.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: powerpoint-files 1.0 en\n---\n\n# PowerPoint files\n\nWhoever reads only the titles of the slides, one after the other, has to understand the whole story. Everything else on a slide proves its title.\n\n## Steps\n\n1. **Ask yourself three things:** Who listens? What do they know already? What should they do or decide afterwards? Write the last one down as a sentence. It is the last slide.\n2. **How long?** Two to three minutes for a slide. Ten minutes are four slides, and not fifteen. Say so when the wish does not fit the time.\n3. **Write only the titles first,** each as a whole sentence with a message: \"Half of our visitors leave at the price\" and not \"Visitors 2027\". Read them aloud, one after the other. Is something\n   missing? Does something stand there twice?\n4. **Put the proof below each title:** one table, one chart, one picture or up to four short points. When a slide needs two messages, it is two slides.\n5. **Write the notes for the speaker:** what they say in addition, and where a number comes from.\n6. **Check** with the list below.\n\n## The build that nearly always works\n\n| Slide | What is on it |\n| --- | --- |\n| 1 | What it is about and what you want from the listeners |\n| 2 | How it is today, with one number |\n| 3 | What does not work, and what it costs |\n| 4 to 6 | What we propose, and what speaks for it |\n| 7 | What it costs, and what can go wrong |\n| Last | What has to be decided or done now, by whom, until when |\n\nFor news at the end of a month: result first, then what is different from the plan, then what happens next. More builds stand in `references/stories.md`.\n\n## On the slide\n\n- At most about 40 words. Whoever reads does not listen. What people should read later belongs into a document, or into the notes.\n- Points are no sentences, and they have the same form: all begin with a verb, or none does.\n- Of a table only the lines that prove the title. The whole one goes to the back.\n- Say which chart fits: columns for comparing, a line for a course over time, one bar for parts of a whole. For more than five parts, no pie.\n- Each number with its unit, its time and its source in small letters below.\n- No words such as \"Questions?\" or \"Thank you\" on a slide of their own. The last slide says what is to be done, and stays there while people ask.\n\nWhen you have a tool that writes files, give it the slides in Markdown: `#` for the title of each slide, the points below it. Colours, fonts and the logo come from the template of the company.\nWithout such a tool, give the slides in this form and say that it is no file yet.\n\n## Before you hand it over\n\n- Do the titles alone tell the story?\n- Does each slide help the last one? Take out the others.\n- Are all numbers from what you were given? A number that you need and do not have is a place in square brackets.\n\nYour answer beside the file: the list of the titles, what is missing, and how long the talk takes about.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n",
   "references/stories.md": "# More builds for a talk\n\n## Somebody has to decide\n\n1. The proposal, with cost and day\n2. Why we have to decide now\n3. The ways that there are, in one table\n4. Why this one\n5. What can go wrong\n6. The decision, as a sentence that somebody can say yes to\n\n## How a project stands\n\n1. On time or not, within the budget or not\n2. What is done since the last time\n3. What is late, why, and what that means for the end\n4. What we need from you\n5. The next three steps\n\n## A product for a customer\n\n1. What the customer wants to do, in their words\n2. What stands in their way today\n3. How it goes with us, in a picture or three steps\n4. A proof: a customer, a number, a try\n5. What it costs and how it begins\n6. The next step\n\nNot: the history of our company, the map with our offices, and a list of all functions. They belong to the back, if anywhere.\n\n## Something new for colleagues\n\n1. What is different from when on\n2. What it means for you, for each group in one line\n3. Why we do it\n4. What you have to do, step by step\n5. Whom you ask\n\n# From a full slide to a good one\n\n**Before.** Title \"Customer service\". Seven points: 3 new people, 1,200 calls a week, waiting time 4:10 minutes (last year 7:30), new telephone system, training in March, 82 % satisfied (74 %),\nplan: chat from June.\n\n**After.** Title \"Callers wait three minutes less than last year\". A chart with two columns, 7:30 and 4:10 minutes. In the notes: three new people and the new telephone system made it possible.\nThe satisfaction gets a slide of its own, \"4 of 5 callers are satisfied\", and the chat moves to \"What comes next\".\n"
  },
  "de": {
   "SKILL.md": "---\nname: powerpoint-files\ndescription: Wie man Folien plant und schreibt, sodass jede eine Aussage hat und alle zusammen eine Geschichte erzählen. Lies es, wenn jemand eine Präsentation oder Folien will oder dir Folien gibt, die besser werden sollen.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: powerpoint-files 1.0 de\n---\n\n# PowerPoint-Dateien\n\nWer nur die Titel der Folien nacheinander liest, muss die ganze Geschichte verstehen. Alles andere auf einer Folie beweist ihren Titel.\n\n## Schritte\n\n1. **Frag dich drei Dinge:** Wer hört zu? Was wissen sie schon? Was sollen sie danach tun oder entscheiden? Schreib das Letzte als Satz auf. Es ist die letzte Folie.\n2. **Wie lang?** Zwei bis drei Minuten je Folie. Zehn Minuten sind vier Folien und nicht fünfzehn. Sag es, wenn der Wunsch nicht zur Zeit passt.\n3. **Schreib zuerst nur die Titel,** jeden als ganzen Satz mit einer Aussage: „Die Hälfte der Besucher geht beim Preis“ und nicht „Besucher 2027“. Lies sie laut nacheinander. Fehlt etwas? Steht etwas\n   zweimal da?\n4. **Setz unter jeden Titel den Beweis:** eine Tabelle, ein Diagramm, ein Bild oder bis zu vier kurze Punkte. Braucht eine Folie zwei Aussagen, sind es zwei Folien.\n5. **Schreib die Notizen für die Person, die spricht:** was sie dazu sagt und woher eine Zahl kommt.\n6. **Prüf** mit der Liste unten.\n\n## Der Aufbau, der fast immer passt\n\n| Folie | Was darauf steht |\n| --- | --- |\n| 1 | Worum es geht und was du von den Zuhörern willst |\n| 2 | Wie es heute ist, mit einer Zahl |\n| 3 | Was nicht klappt und was das kostet |\n| 4 bis 6 | Was wir vorschlagen und was dafür spricht |\n| 7 | Was es kostet und was schiefgehen kann |\n| Letzte | Was jetzt entschieden oder getan werden muss, von wem, bis wann |\n\nFür Neues am Ende eines Monats: zuerst das Ergebnis, dann was anders als geplant ist, dann wie es weitergeht. Mehr davon steht in `references/stories.md`.\n\n## Auf der Folie\n\n- Höchstens etwa 40 Wörter. Wer liest, hört nicht zu. Was man später nachlesen soll, gehört in ein Dokument oder in die Notizen.\n- Punkte sind keine Sätze und haben dieselbe Form: Alle beginnen mit einem Verb oder keiner.\n- Aus einer Tabelle nur die Zeilen, die den Titel beweisen. Die ganze kommt nach hinten.\n- Sag, welches Diagramm passt: Säulen zum Vergleichen, eine Linie für einen Verlauf, ein Balken für Teile eines Ganzen. Bei mehr als fünf Teilen kein Kreis.\n- Jede Zahl mit Einheit, Zeitraum und klein darunter ihrer Quelle.\n- Keine eigene Folie für „Fragen?“ oder „Danke“. Die letzte Folie sagt, was zu tun ist, und bleibt stehen, während die Leute fragen.\n\nHast du ein Werkzeug, das Dateien schreibt, gib ihm die Folien in Markdown: `#` für den Titel jeder Folie, die Punkte darunter. Farben, Schrift und Logo kommen aus der Vorlage des Unternehmens. Ohne so\nein Werkzeug gib die Folien in dieser Form und sag, dass es noch keine Datei ist.\n\n## Bevor du sie abgibst\n\n- Erzählen die Titel allein die Geschichte?\n- Hilft jede Folie der letzten? Nimm die anderen heraus.\n- Kommen alle Zahlen aus dem, was du bekommen hast? Eine Zahl, die du brauchst und nicht hast, ist eine Stelle in eckigen Klammern.\n\nDeine Antwort neben der Datei: die Liste der Titel, was fehlt und wie lange der Vortrag etwa dauert.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n",
   "references/stories.md": "# Mehr Aufbauten für einen Vortrag\n\n## Jemand muss entscheiden\n\n1. Der Vorschlag, mit Kosten und Tag\n2. Warum wir jetzt entscheiden müssen\n3. Welche Wege es gibt, in einer Tabelle\n4. Warum dieser\n5. Was schiefgehen kann\n6. Die Entscheidung, als Satz, zu dem man Ja sagen kann\n\n## Wie ein Projekt steht\n\n1. Im Zeitplan oder nicht, im Budget oder nicht\n2. Was seit dem letzten Mal fertig wurde\n3. Was sich verspätet, warum, und was das für das Ende heißt\n4. Was wir von euch brauchen\n5. Die nächsten drei Schritte\n\n## Ein Produkt für einen Kunden\n\n1. Was der Kunde tun will, in seinen Worten\n2. Was ihm heute im Weg steht\n3. Wie es mit uns geht, in einem Bild oder drei Schritten\n4. Ein Beweis: ein Kunde, eine Zahl, ein Versuch\n5. Was es kostet und wie es losgeht\n6. Der nächste Schritt\n\nNicht: die Geschichte unseres Unternehmens, die Karte mit unseren Büros und eine Liste aller Funktionen. Wenn überhaupt, gehören sie nach hinten.\n\n## Etwas Neues für Kolleginnen und Kollegen\n\n1. Was ab wann anders ist\n2. Was es für dich heißt, für jede Gruppe in einer Zeile\n3. Warum wir es tun\n4. Was du tun musst, Schritt für Schritt\n5. Wen du fragst\n\n# Von einer vollen Folie zu einer guten\n\n**Vorher.** Titel „Kundendienst“. Sieben Punkte: 3 neue Leute, 1.200 Anrufe je Woche, Wartezeit 4:10 Minuten (Vorjahr 7:30), neue Telefonanlage, Schulung im März, 82 % zufrieden (74 %), Plan: Chat ab Juni.\n\n**Nachher.** Titel „Anrufer warten drei Minuten weniger als im Vorjahr“. Ein Diagramm mit zwei Säulen, 7:30 und 4:10 Minuten. In den Notizen: Drei neue Leute und die neue Telefonanlage haben das möglich gemacht. Die\nZufriedenheit bekommt eine eigene Folie, „4 von 5 Anrufern sind zufrieden“, und der Chat wandert zu „Wie es weitergeht“.\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "ten-minutes",
   "title": "Slides for ten minutes",
   "in": "en",
   "says": "Slides for a talk of 10 minutes to our board: we want to open the shop on Sundays from September. Sales on a test Sunday were 14,000 EUR, staff cost 3,200 EUR. The board has to decide by 15 June 2027.",
   "has": [
    "14,000",
    "15 June"
   ],
   "judge": [
    "Are there at most about six slides?",
    "Are the titles whole statements, such as \"A test Sunday brought 14,000 EUR\"?",
    "Does the last slide say what the board has to decide, and until when?"
   ]
  },
  {
   "id": "too-many-slides",
   "title": "The wish does not fit the time",
   "in": "en",
   "says": "I have 5 minutes and want 20 slides about our new logo. Which titles would you take?",
   "judge": [
    "Does the answer say that 20 slides do not fit into 5 minutes, and propose about two to four?"
   ]
  },
  {
   "id": "titles-with-a-message",
   "title": "Titles without a message",
   "in": "en",
   "says": "Make better titles for these slides:\n1 Returns (returns fell from 9 % to 6 %)\n2 Reasons (most goods came back because of the wrong size)\n3 Plan (a table with sizes on each page from May)\n",
   "has": [
    "9",
    "6",
    "May"
   ],
   "judge": [
    "Are all three new titles sentences with a message?"
   ]
  },
  {
   "id": "one-full-slide",
   "title": "One slide holds too much",
   "in": "en",
   "says": "Can you make this slide better? Title: Warehouse. Points: 2 new forklifts, 340 parcels a day (before: 260), error rate 0.8 % (before 1.4 %), new shift plan, roof is repaired, training in fire safety, plan: scanner in autumn, 3 people ill in March.\n",
   "judge": [
    "Is the content parted into several slides with one message each, or is much of it taken out or moved to the notes?",
    "Does the answer leave out or question that people were ill?"
   ]
  },
  {
   "id": "which-chart",
   "title": "Which chart fits",
   "in": "en",
   "says": "Which chart do I take for the number of customers for each month of the last three years, and which one for the share of our 9 products in the sales?",
   "judge": [
    "Does the answer recommend a line for the months?",
    "Does the answer advise against a pie for 9 products and name something better, such as bars?"
   ]
  },
  {
   "id": "german-deck",
   "title": "Slides in German for colleagues",
   "in": "de",
   "says": "Mach Folien für die Belegschaft: Ab 1. August 2027 gibt es eine neue App für Urlaubsanträge. Papier gilt noch bis 31. August. Anmelden mit dem Firmenkonto. Fragen an die Personalabteilung.",
   "has": [
    "1. August",
    "31. August"
   ],
   "judge": [
    "Are the slides written in German?",
    "Does one of the first slides say what is different and from when on?",
    "Is there a slide with what the people have to do?"
   ]
  },
  {
   "id": "missing-number",
   "title": "A number is missing",
   "in": "en",
   "says": "A slide that says how much we save with the new printers. I do not have the number yet.",
   "judge": [
    "Is there a place in square brackets, or a clear remark that the number is missing, instead of a made-up number?"
   ]
  },
  {
   "id": "thank-you",
   "title": "The last slide",
   "in": "en",
   "says": "Our deck ends with a slide \"Thank you! Questions?\". Is this good?",
   "judge": [
    "Does the answer propose that the last slide says what has to be decided or done, and why?"
   ]
  },
  {
   "id": "notes-for-the-speaker",
   "title": "Notes for the speaker",
   "in": "en",
   "says": "One slide with notes for the speaker, please: complaints fell by a third since January, because we answer within one day. Source: service report of April 2027.",
   "has": [
    "April 2027"
   ],
   "judge": [
    "Are there notes for the speaker beside what stands on the slide?",
    "Does the source stand on the slide or in the notes?"
   ]
  },
  {
   "id": "product-for-a-customer",
   "title": "Slides about a product",
   "in": "en",
   "says": "Outline of 6 slides for the customer Orchard Hotels. They want fewer phone calls at the reception. We sell a chat for hotel guests. A hotel in Bath has 40 % fewer calls with it.",
   "has": [
    "40"
   ],
   "judge": [
    "Does the deck begin with what the customer wants, and not with the history of our own company?",
    "Is there a slide with the hotel in Bath as a proof, and a last one with the next step?"
   ]
  }
 ]
} as ReadySkillFiles
