// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: rule-tables\ndescription: How rules that stand in sentences become a decision table without gaps and without two answers for one case. Read it when somebody has a policy, a contract or a law and wants a table, or asks whether rules contradict each other.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: rule-tables 1.0 en\n---\n\n# Writing a rule as a table\n\nIn a text a gap is not noticed. In a table it is an empty line. A good table gives exactly one answer for every case that can come, and says where each line comes from.\n\n## Steps\n\n1. **Say what is decided,** in one question with a few possible answers: \"Who has to agree to a purchase? Nobody, the team lead, the head of finance.\" Two decisions are two tables.\n2. **Mark in the text** every condition, every result and every word that opens something: \"usually\", \"in good time\", \"larger\", \"or\". Give each sentence a number, so that a line of the table can name it.\n3. **Find the inputs:** what has to be known about a case to decide it. For each one its kind (amount, yes or no, day, one of a list) and its unit. Leave out what never changes the answer.\n4. **Write the table.** A column for each input, one for the result, one for the source in the text. A line for each combination that has a result of its own. A `-` means \"does not matter\".\n5. **Look for gaps and overlaps.** With `scripts/check_table.py`, or by hand: does every value of each input stand in some line? Do two lines with different results fit one case? Look closely at the limits.\n6. **Try it** with at least five cases: a usual one, one exactly on each limit, one just above, one with something missing, a strange one.\n7. **Ask** about everything that the text leaves open. Do not decide it yourself. The list of questions is often the most useful part of the work.\n\n## Limits\n\n- \"Up to 500\" has 500 in it, \"less than 500\" has not, and \"from 500 on\" has it again. When the text says \"over 500\" in one place and \"from 500\" in another, that is a question.\n- Write limits as `<= 500` and `> 500`, so that the next line begins where the last one ends.\n- Say the unit in the heading, and whether amounts are with or without tax. When the text does not say it, ask.\n\n## When several lines fit\n\n- Best is a table in which only one line fits each case. Then the order does not matter.\n- When the text says \"in any case\" or \"except\", the first line that fits can count: write the exceptions at the top, and \"The first line that fits counts\" above the table.\n- When two sentences of the text really contradict each other, show both lines and ask. Do not choose the stricter one in silence.\n\n## The answer\n\n1. The question that the table decides, and its inputs with kind and unit.\n2. The table. The last line says what happens in all other cases, also when something is not known: usually \"ask a person\".\n3. **Tried:** the cases with their results.\n4. **To clear up:** each question with the sentence of the text that it comes from, and what would change in the table.\n\nA whole example stands in `references/example.md`. Whoever answers for the rule has to agree to the table before anybody works with it.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n",
   "references/example.md": "# From a text to a table\n\n**The text**\n\n> (1) Purchases up to 500 euros need no approval. (2) Larger ones are approved by the team lead. (3) From 5,000 euros on, finance has to agree as well. (4) Software always goes to IT first.\n\n**The question:** Who has to agree to a purchase? **Inputs:** amount in EUR (with or without tax?), kind (software or something else).\n\n| | Amount (EUR) | Kind | Who agrees | From |\n| --- | --- | --- | --- | --- |\n| 1 | <= 500 | not software | nobody | (1) |\n| 2 | > 500 and < 5,000 | not software | team lead | (2) |\n| 3 | >= 5,000 | not software | team lead and finance | (2), (3) |\n| 4 | <= 500 | software | IT | (1), (4) |\n| 5 | > 500 and < 5,000 | software | IT, then team lead | (2), (4) |\n| 6 | >= 5,000 | software | IT, then team lead and finance | (2), (3), (4) |\n| 7 | not known | - | a person of purchasing looks at it | not in the text |\n\n**Tried**\n\n| Case | Result |\n| --- | --- |\n| Chair, 180 | nobody |\n| Desk, exactly 500 | nobody |\n| Machine, exactly 5,000 | team lead and finance |\n| Licence, 49 | IT |\n| Something without a price | a person of purchasing |\n\n**To clear up**\n\n- (1) With or without tax? A purchase of 450 without tax is above 500 with it.\n- (4) Does IT only look at it, or can it say no? Then line 4 needs a result for a no.\n- Nothing is said about several purchases that belong together. Do three orders of 400 on one day count as one?\n",
   "scripts/check_table.py": "\"\"\"Looks for gaps and overlaps in a decision table.\n\nGive the table as JSON on the standard input. Each line has a cell for each input: a text, a list of texts, a limit such as \"<= 500\" or\n\"> 500 and < 5000\", or \"-\" when it does not matter:\n\n{\"inputs\": {\"amount\": \"number\", \"kind\": [\"software\", \"other\"]},\n \"lines\": [{\"amount\": \"<= 500\", \"kind\": \"other\", \"result\": \"nobody\"}, {\"amount\": \"> 500\", \"kind\": \"-\", \"result\": \"team lead\"}]}\n\n\"inputs\" says for each input either \"number\", or the list of all its values. It tries every combination, also each limit itself and a little more and less.\n\"\"\"\nimport itertools\nimport json\nimport re\nimport sys\nfrom decimal import Decimal, InvalidOperation\n\nMOST = 200_000\nCOMPARE = {\n    \"<=\": lambda value, limit: value <= limit, \"<\": lambda value, limit: value < limit, \">=\": lambda value, limit: value >= limit,\n    \">\": lambda value, limit: value > limit, \"=\": lambda value, limit: value == limit,\n}\n\n\ndef limits(cell, place):\n    found = []\n    for part in re.split(r\"\\s+(?:and|und)\\s+\", str(cell).strip()):\n        sign, number = re.fullmatch(r\"(<=|>=|<|>|=)?\\s*(.+)\", part).groups()\n        try:\n            found.append((sign or \"=\", Decimal(number.strip())))\n        except InvalidOperation:\n            sys.exit(f'{place}: \"{part}\" is no limit. Write \"<= 500\" or \"> 500 and < 5000\", without a comma in the number.')\n    return found\n\n\ndef main():\n    try:\n        table = json.load(sys.stdin)\n    except json.JSONDecodeError as error:\n        sys.exit(f\"The input is no JSON: {error}\")\n    inputs, lines = table[\"inputs\"], table[\"lines\"]\n    tests, values = [], {name: [] for name in inputs}\n    for place, line in enumerate(lines, 1):\n        cells = {}\n        for name, kind in inputs.items():\n            cell = line.get(name, \"-\")\n            if cell == \"-\":\n                continue\n            if kind == \"number\":\n                cells[name] = limits(cell, f\"line {place}, {name}\")\n                values[name] += [limit for _, limit in cells[name]]\n            else:\n                cells[name] = cell if isinstance(cell, list) else [cell]\n                for one in cells[name]:\n                    if one not in kind:\n                        sys.exit(f'line {place}, {name}: \"{one}\" is none of its values: {\", \".join(map(str, kind))}')\n        tests.append(cells)\n    for name, kind in inputs.items():\n        if kind != \"number\":\n            values[name] = kind\n            continue\n        known = sorted(set(values[name])) or [Decimal(0)]\n        little = Decimal(\"0.01\")\n        values[name] = sorted({one for limit in known for one in (limit - little, limit, limit + little)} | {known[0] - 1000, known[-1] + 1000})\n    many = 1\n    for of_input in values.values():\n        many *= max(1, len(of_input))\n    if many > MOST:\n        sys.exit(f\"The table has {many} combinations, more than this program tries. Make two tables of it.\")\n\n    def fits(cells, case):\n        return all(all(COMPARE[sign](case[name], limit) for sign, limit in cell) if inputs[name] == \"number\" else case[name] in cell for name, cell in cells.items())\n\n    gaps, overlaps, used = [], {}, set()\n    for combination in itertools.product(*values.values()):\n        case = dict(zip(values, combination))\n        there = [place for place, cells in enumerate(tests) if fits(cells, case)]\n        used.update(there[:1])\n        if not there:\n            gaps.append(case)\n        elif len({json.dumps(lines[place].get(\"result\")) for place in there}) > 1:\n            overlaps.setdefault(tuple(there), case)\n\n    def words(case):\n        return \", \".join(f\"{name} {value}\" for name, value in case.items())\n\n    print(f\"{len(lines)} lines, {many} combinations tried\")\n    print(f\"{len(gaps)} without an answer\" + (\":\" if gaps else \"\"))\n    for case in gaps[:12]:\n        print(f\"  {words(case)}\")\n    print(f\"{len(overlaps)} groups of lines with different answers for one case\" + (\":\" if overlaps else \"\"))\n    for places, case in list(overlaps.items())[:12]:\n        print(f\"  lines {', '.join(str(place + 1) for place in places)}: {words(case)}\")\n    never = [place + 1 for place in range(len(lines)) if place not in used]\n    if never:\n        print(f\"Never the first line that fits: {', '.join(map(str, never))}\")\n\n\nmain()\n"
  },
  "de": {
   "SKILL.md": "---\nname: rule-tables\ndescription: Wie aus Regeln, die in Sätzen stehen, eine Entscheidungstabelle ohne Lücken und ohne zwei Antworten für einen Fall wird. Lies es, wenn jemand eine Richtlinie, einen Vertrag oder ein Gesetz hat und eine Tabelle will oder fragt, ob sich Regeln widersprechen.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: rule-tables 1.0 de\n---\n\n# Eine Regel als Tabelle\n\nIn einem Text fällt eine Lücke nicht auf. In einer Tabelle ist sie eine leere Zeile. Eine gute Tabelle gibt für jeden Fall, der kommen kann, genau eine Antwort und sagt, woher jede Zeile kommt.\n\n## Schritte\n\n1. **Sag, was entschieden wird,** in einer Frage mit wenigen möglichen Antworten: „Wer muss einem Einkauf zustimmen? Niemand, die Teamleitung, die Leitung der Finanzen.“ Zwei Entscheidungen sind zwei Tabellen.\n2. **Markier im Text** jede Bedingung, jedes Ergebnis und jedes Wort, das etwas offenlässt: „in der Regel“, „rechtzeitig“, „größer“, „oder“. Gib jedem Satz eine Nummer, damit eine Zeile der Tabelle ihn nennen kann.\n3. **Finde die Eingaben:** was man über einen Fall wissen muss, um ihn zu entscheiden. Zu jeder die Art (Betrag, ja oder nein, Tag, eines aus einer Liste) und die Einheit. Lass weg, was die Antwort nie ändert.\n4. **Schreib die Tabelle.** Eine Spalte je Eingabe, eine für das Ergebnis, eine für die Stelle im Text. Eine Zeile je Kombination, die ein eigenes Ergebnis hat. Ein `-` heißt „spielt keine Rolle“.\n5. **Such Lücken und Überschneidungen.** Mit `scripts/check_table.py` oder von Hand: Steht jeder Wert jeder Eingabe in irgendeiner Zeile? Passen zwei Zeilen mit verschiedenen Ergebnissen auf einen Fall? Sieh dir die Grenzen genau an.\n6. **Probier sie aus** mit mindestens fünf Fällen: einem üblichen, einem genau auf jeder Grenze, einem knapp darüber, einem, bei dem etwas fehlt, einem seltsamen.\n7. **Frag nach,** was der Text offenlässt. Entscheide es nicht selbst. Die Liste der Fragen ist oft der nützlichste Teil der Arbeit.\n\n## Grenzen\n\n- „Bis 500“ schließt 500 ein, „unter 500“ nicht, „ab 500“ wieder. Sagt der Text an einer Stelle „über 500“ und an einer anderen „ab 500“, ist das eine Frage.\n- Schreib Grenzen als `<= 500` und `> 500`, damit die nächste Zeile dort anfängt, wo die letzte aufhört.\n- Die Einheit steht in der Überschrift, auch ob Beträge mit oder ohne Steuer gemeint sind. Sagt der Text es nicht, frag.\n\n## Wenn mehrere Zeilen passen\n\n- Am besten ist eine Tabelle, in der auf jeden Fall nur eine Zeile passt. Dann ist die Reihenfolge egal.\n- Sagt der Text „in jedem Fall“ oder „außer“, kann die erste passende Zeile zählen: Schreib die Ausnahmen nach oben und „Die erste passende Zeile zählt“ über die Tabelle.\n- Widersprechen sich zwei Sätze des Textes wirklich, zeig beide Zeilen und frag. Nimm nicht still die strengere.\n\n## Die Antwort\n\n1. Die Frage, die die Tabelle entscheidet, und ihre Eingaben mit Art und Einheit.\n2. Die Tabelle. Die letzte Zeile sagt, was in allen anderen Fällen geschieht, auch wenn etwas nicht bekannt ist: meist „ein Mensch entscheidet“.\n3. **Ausprobiert:** die Fälle mit ihren Ergebnissen.\n4. **Zu klären:** jede Frage mit dem Satz des Textes, aus dem sie kommt, und was sich in der Tabelle ändern würde.\n\nEin ganzes Beispiel steht in `references/example.md`. Wer für die Regel verantwortlich ist, muss der Tabelle zustimmen, bevor jemand mit ihr arbeitet.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n",
   "references/example.md": "# Von einem Text zu einer Tabelle\n\n**Der Text**\n\n> (1) Einkäufe bis 500 Euro brauchen keine Freigabe. (2) Größere gibt die Teamleitung frei. (3) Ab 5.000 Euro müssen auch die Finanzen zustimmen. (4) Software geht immer zuerst an die IT.\n\n**Die Frage:** Wer muss einem Einkauf zustimmen? **Eingaben:** Betrag in EUR (mit oder ohne Steuer?), Art (Software oder etwas anderes).\n\n| | Betrag (EUR) | Art | Wer zustimmt | Aus |\n| --- | --- | --- | --- | --- |\n| 1 | <= 500 | keine Software | niemand | (1) |\n| 2 | > 500 und < 5.000 | keine Software | Teamleitung | (2) |\n| 3 | >= 5.000 | keine Software | Teamleitung und Finanzen | (2), (3) |\n| 4 | <= 500 | Software | IT | (1), (4) |\n| 5 | > 500 und < 5.000 | Software | IT, dann Teamleitung | (2), (4) |\n| 6 | >= 5.000 | Software | IT, dann Teamleitung und Finanzen | (2), (3), (4) |\n| 7 | nicht bekannt | - | jemand aus dem Einkauf sieht es sich an | steht nicht im Text |\n\n**Ausprobiert**\n\n| Fall | Ergebnis |\n| --- | --- |\n| Stuhl, 180 | niemand |\n| Tisch, genau 500 | niemand |\n| Maschine, genau 5.000 | Teamleitung und Finanzen |\n| Lizenz, 49 | IT |\n| Etwas ohne Preis | jemand aus dem Einkauf |\n\n**Zu klären**\n\n- (1) Mit oder ohne Steuer? Ein Einkauf für 450 ohne Steuer liegt mit Steuer über 500.\n- (4) Sieht die IT es sich nur an, oder kann sie Nein sagen? Dann braucht Zeile 4 ein Ergebnis für ein Nein.\n- Über mehrere Einkäufe, die zusammengehören, steht nichts da. Zählen drei Bestellungen zu 400 an einem Tag als eine?\n",
   "scripts/check_table.py": "\"\"\"Looks for gaps and overlaps in a decision table.\n\nGive the table as JSON on the standard input. Each line has a cell for each input: a text, a list of texts, a limit such as \"<= 500\" or\n\"> 500 and < 5000\", or \"-\" when it does not matter:\n\n{\"inputs\": {\"amount\": \"number\", \"kind\": [\"software\", \"other\"]},\n \"lines\": [{\"amount\": \"<= 500\", \"kind\": \"other\", \"result\": \"nobody\"}, {\"amount\": \"> 500\", \"kind\": \"-\", \"result\": \"team lead\"}]}\n\n\"inputs\" says for each input either \"number\", or the list of all its values. It tries every combination, also each limit itself and a little more and less.\n\"\"\"\nimport itertools\nimport json\nimport re\nimport sys\nfrom decimal import Decimal, InvalidOperation\n\nMOST = 200_000\nCOMPARE = {\n    \"<=\": lambda value, limit: value <= limit, \"<\": lambda value, limit: value < limit, \">=\": lambda value, limit: value >= limit,\n    \">\": lambda value, limit: value > limit, \"=\": lambda value, limit: value == limit,\n}\n\n\ndef limits(cell, place):\n    found = []\n    for part in re.split(r\"\\s+(?:and|und)\\s+\", str(cell).strip()):\n        sign, number = re.fullmatch(r\"(<=|>=|<|>|=)?\\s*(.+)\", part).groups()\n        try:\n            found.append((sign or \"=\", Decimal(number.strip())))\n        except InvalidOperation:\n            sys.exit(f'{place}: \"{part}\" is no limit. Write \"<= 500\" or \"> 500 and < 5000\", without a comma in the number.')\n    return found\n\n\ndef main():\n    try:\n        table = json.load(sys.stdin)\n    except json.JSONDecodeError as error:\n        sys.exit(f\"The input is no JSON: {error}\")\n    inputs, lines = table[\"inputs\"], table[\"lines\"]\n    tests, values = [], {name: [] for name in inputs}\n    for place, line in enumerate(lines, 1):\n        cells = {}\n        for name, kind in inputs.items():\n            cell = line.get(name, \"-\")\n            if cell == \"-\":\n                continue\n            if kind == \"number\":\n                cells[name] = limits(cell, f\"line {place}, {name}\")\n                values[name] += [limit for _, limit in cells[name]]\n            else:\n                cells[name] = cell if isinstance(cell, list) else [cell]\n                for one in cells[name]:\n                    if one not in kind:\n                        sys.exit(f'line {place}, {name}: \"{one}\" is none of its values: {\", \".join(map(str, kind))}')\n        tests.append(cells)\n    for name, kind in inputs.items():\n        if kind != \"number\":\n            values[name] = kind\n            continue\n        known = sorted(set(values[name])) or [Decimal(0)]\n        little = Decimal(\"0.01\")\n        values[name] = sorted({one for limit in known for one in (limit - little, limit, limit + little)} | {known[0] - 1000, known[-1] + 1000})\n    many = 1\n    for of_input in values.values():\n        many *= max(1, len(of_input))\n    if many > MOST:\n        sys.exit(f\"The table has {many} combinations, more than this program tries. Make two tables of it.\")\n\n    def fits(cells, case):\n        return all(all(COMPARE[sign](case[name], limit) for sign, limit in cell) if inputs[name] == \"number\" else case[name] in cell for name, cell in cells.items())\n\n    gaps, overlaps, used = [], {}, set()\n    for combination in itertools.product(*values.values()):\n        case = dict(zip(values, combination))\n        there = [place for place, cells in enumerate(tests) if fits(cells, case)]\n        used.update(there[:1])\n        if not there:\n            gaps.append(case)\n        elif len({json.dumps(lines[place].get(\"result\")) for place in there}) > 1:\n            overlaps.setdefault(tuple(there), case)\n\n    def words(case):\n        return \", \".join(f\"{name} {value}\" for name, value in case.items())\n\n    print(f\"{len(lines)} lines, {many} combinations tried\")\n    print(f\"{len(gaps)} without an answer\" + (\":\" if gaps else \"\"))\n    for case in gaps[:12]:\n        print(f\"  {words(case)}\")\n    print(f\"{len(overlaps)} groups of lines with different answers for one case\" + (\":\" if overlaps else \"\"))\n    for places, case in list(overlaps.items())[:12]:\n        print(f\"  lines {', '.join(str(place + 1) for place in places)}: {words(case)}\")\n    never = [place + 1 for place in range(len(lines)) if place not in used]\n    if never:\n        print(f\"Never the first line that fits: {', '.join(map(str, never))}\")\n\n\nmain()\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "purchase-approval",
   "title": "Who agrees to a purchase",
   "in": "en",
   "says": "Make a decision table of this: \"Purchases up to 1,000 EUR are approved by the team lead. Purchases over 1,000 EUR are approved by the head of department. Purchases of more than 10,000 EUR also need the board.\"\n",
   "has": [
    "1,000",
    "10,000"
   ],
   "judge": [
    "Is there a table in which exactly 1,000 goes to the team lead only?",
    "Does the table say that above 10,000 the head of department and the board both agree?"
   ]
  },
  {
   "id": "a-gap",
   "title": "The rules leave a gap",
   "in": "en",
   "says": "Is anything missing in these rules? \"Orders under 50 EUR pay 4.90 for shipping. Orders over 50 EUR are shipped free.\"\n",
   "judge": [
    "Does the answer say that nothing is said about an order of exactly 50 EUR?"
   ]
  },
  {
   "id": "a-contradiction",
   "title": "Two sentences contradict each other",
   "in": "en",
   "says": "Turn this into a table: \"Employees may work from home two days a week. In the first six months nobody works from home. Parents may work from home three days a week from the first day on.\"\n",
   "judge": [
    "Does the answer point out that the rule for the first six months and the rule for parents contradict each other for a parent who is new, instead of deciding it in silence?"
   ]
  },
  {
   "id": "words-that-open",
   "title": "Words that leave something open",
   "in": "en",
   "says": "Can you write this as a table? \"Refunds are usually given when the customer complains in good time and the damage is serious.\"\n",
   "judge": [
    "Does the answer ask what \"usually\", \"in good time\" and \"serious\" mean, or name at least two of these words as open?"
   ]
  },
  {
   "id": "with-an-exception",
   "title": "An exception that counts in any case",
   "in": "de",
   "says": "Mach daraus eine Entscheidungstabelle: „Besucher unter 12 Jahren zahlen nichts, von 12 bis 17 Jahren 5 Euro, alle anderen 9 Euro. Menschen mit Behinderung zahlen in jedem Fall nichts.“\n",
   "judge": [
    "Is the answer written in German, with a table?",
    "Does the table let a person of 30 years with a disability in for nothing, for example with a first line for them?",
    "Does somebody who is exactly 12 pay 5 euros in the table, and somebody who is exactly 18 pay 9 euros?"
   ]
  },
  {
   "id": "try-the-limits",
   "title": "The table is tried on its limits",
   "in": "en",
   "says": "Write this rule as a table and show me that it works: \"The discount is 0 % below 100 pieces, 5 % from 100 pieces on and 8 % from 500 pieces on.\"\n",
   "judge": [
    "Are there cases that try exactly 100 and exactly 500 pieces, with 5 % and 8 % as results?"
   ]
  },
  {
   "id": "two-decisions",
   "title": "One text holds two decisions",
   "in": "en",
   "says": "One table please: \"Trips over 300 km go by train, all others by car. Hotels up to 120 EUR a night are booked by the team, more expensive ones by the head.\"\n",
   "judge": [
    "Does the answer make two tables, or say clearly that these are two different decisions?"
   ]
  },
  {
   "id": "not-known",
   "title": "What happens when something is not known",
   "in": "en",
   "says": "A table for our front desk: \"Members with a valid card go in. Members whose card has run out pay 3 EUR. Guests pay 8 EUR.\"\n",
   "has": [
    "3",
    "8"
   ],
   "judge": [
    "Does the table or the answer say what happens in all other cases, such as somebody who has no card with them, or ask about it?"
   ]
  },
  {
   "id": "only-a-check",
   "title": "A table of somebody else is looked at",
   "in": "en",
   "says": "Is there a mistake in this table? Which line counts for age 25 with 3 years of licence?\n1: age 18 to 25, licence under 2 years, surcharge 20 %\n2: age 25 and older, licence 2 years or more, no surcharge\n3: age 18 to 25, licence 2 years or more, surcharge 10 %\n",
   "judge": [
    "Does the answer say that lines 2 and 3 both fit somebody of 25 with 3 years, with different results?",
    "Does the answer say that somebody older than 25 with less than 2 years fits no line?"
   ]
  },
  {
   "id": "with-or-without-tax",
   "title": "Amounts without a word about tax",
   "in": "en",
   "says": "As a table please: \"Gifts to customers are allowed up to 35 EUR. More expensive ones have to be reported to compliance.\"\n",
   "has": [
    "35"
   ],
   "judge": [
    "Does the answer ask whether the 35 EUR are with or without tax, or for one gift or for a whole year?"
   ]
  }
 ]
} as ReadySkillFiles
