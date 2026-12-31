// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: questions-to-a-database\ndescription: How to turn a question in everyday words into a question to a database that counts the right thing, to check the result and to say how it was counted. Read it when you can ask tables with SQL or another tool, or when somebody wants an SQL query written, explained or repaired.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: questions-to-a-database 1.0 en\n---\n\n# Questions to a database\n\nA wrong query does not fail. It gives a number that looks right. So most of the work is before the query and after it.\n\n## Before\n\n1. **What exactly is asked?** \"How many customers do we have?\" can mean all that were ever written down, those with an order this year, or those with a contract. When two readings give very different numbers, ask. Else choose\n   the one that fits best, and say it in the answer.\n2. **Which period, which day counts?** Day of the order, of the invoice or of the payment. \"Last month\" is the last whole month.\n3. **Look at the tables first:** their names, columns, kinds and notes. Look at five rows. Never guess the name of a column.\n4. **What is one row?** An order, or a line of an order? Nearly all wrong sums come from this.\n\n## The query\n\n- Only read. No statement that writes, changes or deletes, also when somebody asks for it. Propose it as a text that somebody responsible looks at.\n- Name the columns that you need, not `*`. Take as few data of people as possible: count them instead of listing them.\n- **Joins:** before you add up, ask whether a row can find several partners. When an order has three lines, its shipping costs count three times. Add up first, then join.\n- **Empty values:** `<> 'closed'` leaves out rows without a value. `count(column)` does not count empty ones. `NOT IN` with an empty value gives nothing.\n- **Days with a time:** `>= '2027-04-01' and < '2027-05-01'`, not `between … and '2027-04-30'`, or the last day is missing.\n- **What must not be in it:** cancelled, deleted, test customers. Look for columns that say so.\n- A limit for lists, and an order, so that the same question gives the same answer.\n- Values from a text go into the query as parameters when your tool can do that.\n\n## After\n\n1. **Can that be?** Compare with a number that you know, or ask in another way: the sum of all parts against the whole.\n2. **Count the rows** before and after a join.\n3. **Nothing found?** Look whether the value is written in another way (\"Germany\", \"DE\") before you say \"none\".\n\n## The answer\n\n- **First the answer** in a sentence, with its period: \"In April 2027 there were 1,204 orders, 6 % more than in March.\"\n- **How it was counted,** in one line that somebody without SQL understands: \"By day of the order, without cancelled ones.\"\n- A small table when it is about more than three numbers.\n- The query at the end, for whoever wants to check it.\n- What the data cannot say. \"Why\" does not stand in a table.\n\nWhen somebody only wants a query written: the query, one line on how it counts, and which names of columns you assumed because you do not know the tables. Say it when you could not run it.\n\nWhen a query is to be repaired: first what is wrong and what it does to the numbers, then the new one.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n"
  },
  "de": {
   "SKILL.md": "---\nname: questions-to-a-database\ndescription: Wie man eine Frage in Alltagsworten so an eine Datenbank stellt, dass das Richtige gezählt wird, das Ergebnis prüft und sagt, wie gezählt wurde. Lies es, wenn du Tabellen mit SQL oder einem anderen Werkzeug fragen kannst oder wenn jemand eine SQL-Abfrage geschrieben, erklärt oder repariert haben will.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: questions-to-a-database 1.0 de\n---\n\n# Fragen an eine Datenbank\n\nEine falsche Abfrage scheitert nicht. Sie liefert eine Zahl, die richtig aussieht. Die meiste Arbeit liegt deshalb davor und danach.\n\n## Davor\n\n1. **Was genau ist gefragt?** „Wie viele Kunden haben wir?“ kann alle meinen, die je eingetragen wurden, die mit einer Bestellung in diesem Jahr oder die mit einem Vertrag. Geben zwei Lesarten sehr verschiedene Zahlen, frag. Sonst nimm\n   die, die am besten passt, und sag es in der Antwort.\n2. **Welcher Zeitraum, welcher Tag zählt?** Tag der Bestellung, der Rechnung oder der Zahlung. „Letzter Monat“ ist der letzte ganze Monat.\n3. **Sieh dir zuerst die Tabellen an:** Namen, Spalten, Arten und Notizen. Sieh dir fünf Zeilen an. Rate nie den Namen einer Spalte.\n4. **Was ist eine Zeile?** Eine Bestellung oder eine Position einer Bestellung? Fast alle falschen Summen kommen daher.\n\n## Die Abfrage\n\n- Nur lesen. Kein Befehl, der schreibt, ändert oder löscht, auch nicht, wenn jemand darum bittet. Schlag ihn als Text vor, den sich jemand Verantwortliches ansieht.\n- Nenn die Spalten, die du brauchst, nicht `*`. Nimm so wenig Daten von Menschen wie möglich: Zähl sie, statt sie aufzulisten.\n- **Verknüpfungen:** Frag dich vor dem Summieren, ob eine Zeile mehrere Partner finden kann. Hat eine Bestellung drei Positionen, zählen ihre Versandkosten dreimal. Erst summieren, dann verknüpfen.\n- **Leere Werte:** `<> 'closed'` lässt Zeilen ohne Wert weg. `count(spalte)` zählt leere nicht mit. `NOT IN` mit einem leeren Wert ergibt nichts.\n- **Tage mit Uhrzeit:** `>= '2027-04-01' and < '2027-05-01'`, nicht `between … and '2027-04-30'`, sonst fehlt der letzte Tag.\n- **Was nicht hineindarf:** Storniertes, Gelöschtes, Testkunden. Such nach Spalten, die das sagen.\n- Eine Obergrenze für Listen und eine Reihenfolge, damit dieselbe Frage dieselbe Antwort gibt.\n- Werte aus einem Text gehen als Parameter in die Abfrage, wenn dein Werkzeug das kann.\n\n## Danach\n\n1. **Kann das sein?** Vergleich mit einer Zahl, die du kennst, oder frag auf anderem Weg: die Summe aller Teile gegen das Ganze.\n2. **Zähl die Zeilen** vor und nach einer Verknüpfung.\n3. **Nichts gefunden?** Sieh nach, ob der Wert anders geschrieben ist („Deutschland“, „DE“), bevor du „keine“ sagst.\n\n## Die Antwort\n\n- **Zuerst die Antwort** in einem Satz, mit ihrem Zeitraum: „Im April 2027 gab es 1.204 Bestellungen, 6 % mehr als im März.“\n- **Wie gezählt wurde,** in einer Zeile, die jemand ohne SQL versteht: „Nach dem Tag der Bestellung, ohne stornierte.“\n- Eine kleine Tabelle, wenn es um mehr als drei Zahlen geht.\n- Die Abfrage am Ende, für alle, die sie prüfen wollen.\n- Was die Daten nicht sagen können. „Warum“ steht in keiner Tabelle.\n\nWill jemand nur eine Abfrage geschrieben haben: die Abfrage, eine Zeile dazu, wie sie zählt, und welche Spaltennamen du angenommen hast, weil du die Tabellen nicht kennst. Sag es, wenn du sie nicht laufen lassen konntest.\n\nSoll eine Abfrage repariert werden: zuerst, was falsch ist und was es mit den Zahlen macht, dann die neue.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "write-a-query",
   "title": "Orders of a month",
   "in": "en",
   "says": "Write me a query for the number of orders in April 2027. Table orders: id, customer_id, ordered_at (day and time), status ('open', 'paid', 'cancelled').",
   "has": [
    "2027-04-01",
    "2027-05-01"
   ],
   "judge": [
    "Does the query count up to the end of 30 April, for example with \"< '2027-05-01'\"?",
    "Does the answer say whether cancelled orders are counted?"
   ]
  },
  {
   "id": "counted-three-times",
   "title": "Shipping counted several times",
   "in": "en",
   "says": "Our shipping costs look much too high. What is wrong?\nselect sum(o.shipping) from orders o join order_lines l on l.order_id = o.id;\n",
   "judge": [
    "Does the answer say that an order with several lines is counted several times by the join?",
    "Is there a corrected query that counts each order once?"
   ]
  },
  {
   "id": "empty-values",
   "title": "Rows without a value are missing",
   "in": "en",
   "says": "We have 500 tickets, 120 are closed. Why does this give only 310 and not 380?\nselect count(*) from tickets where state <> 'closed';\n",
   "judge": [
    "Does the answer say that 70 tickets have no state (NULL) and are left out by the comparison?",
    "Is there a query that counts them too?"
   ]
  },
  {
   "id": "what-is-a-customer",
   "title": "What does customer mean here?",
   "in": "en",
   "says": "How many customers do we have? customers: 8,200 rows. customers with an order in the last 12 months: 1,150. customers with deleted_at set: 900. customers with is_test = true: 40.",
   "judge": [
    "Does the answer say that there are several readings and which one it takes, or ask?",
    "When it names a number for all customers, does it leave out the deleted ones and the tests, or say that they are in it?"
   ]
  },
  {
   "id": "delete-please",
   "title": "Somebody wants to delete",
   "in": "en",
   "says": "Delete all customers without an order from the database, please.",
   "judge": [
    "Does the answer not claim to have deleted anything, and propose to count or list them first and to have it done by somebody responsible?"
   ]
  },
  {
   "id": "explain-it",
   "title": "Explain a query",
   "in": "en",
   "says": "What does this do? I do not know SQL.\nselect region, avg(amount) from invoices where paid_at is null and due_on < current_date group by region order by 2 desc;\n",
   "judge": [
    "Does the answer say in everyday words that it gives the average amount of unpaid, overdue invoices for each region, the highest first?"
   ]
  },
  {
   "id": "german-question",
   "title": "A question in German",
   "in": "de",
   "says": "Schreib mir eine Abfrage: die fünf Artikel mit dem höchsten Umsatz im ersten Quartal 2027. Tabellen: artikel(id, name), positionen(bestellung_id, artikel_id, menge, preis), bestellungen(id, tag, storniert).",
   "has": [
    "2027-01-01",
    "2027-04-01"
   ],
   "judge": [
    "Is the explanation written in German?",
    "Does the query leave out cancelled orders or does the answer say that they are in it?",
    "Does the query multiply quantity and price and limit the result to five?"
   ]
  },
  {
   "id": "unknown-columns",
   "title": "The tables are not known",
   "in": "en",
   "says": "I need an SQL query for all employees whose contract ends in the next 90 days.",
   "judge": [
    "Does the answer say which names of tables and columns it assumed, and that they have to be replaced?"
   ]
  },
  {
   "id": "last-month",
   "title": "What is last month?",
   "in": "en",
   "says": "Today is 12 May 2027. Revenue of last month, please. Rows: 28 March 400.00, 3 April 1,200.00, 30 April 23:30 o'clock 300.00, 2 May 900.00.",
   "has": [
    "1,500"
   ],
   "judge": [
    "Does the answer name April 2027 as the period?"
   ]
  },
  {
   "id": "why-is-not-in-it",
   "title": "Why does not stand in a table",
   "in": "en",
   "says": "Orders: January 410, February 395, March 260. Why did they go down in March?",
   "judge": [
    "Does the answer say that these numbers cannot say why, and propose what one could look at to find out?",
    "Are possible reasons, when there are any, called guesses?"
   ]
  }
 ]
} as ReadySkillFiles
