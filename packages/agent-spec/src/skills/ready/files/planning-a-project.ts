// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: planning-a-project\ndescription: How to make a plan with which people can begin tomorrow out of an idea or an order - what is finished at the end, which steps, who, how long, what waits for what and what can go wrong. Read it when somebody wants a project plan, a schedule or a list of tasks, or asks whether a day can be met.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: planning-a-project 1.0 en\n---\n\n# Planning a project\n\nA plan does not say how it will be. It shows early what does not work out. So no nice days, but honest ones, and open questions stand in it openly.\n\n## Steps\n\n1. **What is finished at the end?** One sentence that somebody can check: \"On 1 October customers can order in the shop.\" And what does not belong to it.\n2. **What is fixed?** The day, the money, the people, things that others have promised. When all three of day, money and extent are fixed, say which one gives way when it gets tight. That is a question for the person.\n3. **Think backwards from the end:** what has to be there right before it? And before that? So you find the steps that everybody forgets: approval, order times, training, test, holidays, handing over.\n4. **Make steps of one to ten working days.** Each has a result that one can look at (\"text approved\", not \"work on text\"), one person and what it waits for.\n5. **Ask for durations,** or estimate and mark them as estimated. Give a range where nobody knows.\n6. **Work out the days** with `scripts/dates.py`: it counts working days, puts the steps one after the other and shows which of them must not be late. When it cannot run, count yourself and check twice.\n7. **Look whether it fits:** One person with two things at once? Holidays? Does the end stand before the fixed day, with some air?\n\n## The answer\n\n1. **The aim** in one sentence, the end, and whether the wished day can be met. \"No\" comes at the top, with what would have to change.\n2. **Milestones:** three to six, each with its day.\n3. **The steps:**\n\n| No | Step, with its result | Who | Days | Waits for | Begins | Finished |\n| --- | --- | --- | ---: | --- | --- | --- |\n\n4. **What must not be late:** the chain that sets the end, in one line.\n5. **What can go wrong:** three to five things with the sign by which one notices it and what is done then. Real ones, not \"delays\".\n6. **To clear up:** what is assumed and what is missing, with who can say it.\n7. **What happens tomorrow:** the first one to three steps.\n\nFor something small, with one person and a few days, a list with days is enough. Leave the rest out.\n\n## What to watch for\n\n- Do not make up names. \"Somebody of purchasing\" or \"open\" is right when nobody has been named.\n- Estimated days are called estimated. Put a buffer in once and openly, before the end, not secretly into each step.\n- Waiting counts too: delivery takes three weeks, although nobody works on it.\n- When a plan is behind: first which steps set the end, then what can be left out, done side by side or by somebody else. \"Everybody works faster\" is no plan.\n- Days as working days, and name the public holidays that you counted. They are different in each country and region: ask when it matters.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n",
   "scripts/dates.py": "\"\"\"Works out the days of a plan: when each step begins and ends, and which steps must not be late.\n\nGive JSON on the standard input:\n\n  {\"start\": \"2027-05-03\", \"end\": \"2027-06-30\", \"holidays\": [\"2027-05-06\"],\n   \"steps\": [{\"id\": \"A\", \"days\": 3}, {\"id\": \"B\", \"days\": 5, \"after\": [\"A\"]}, {\"id\": \"C\", \"days\": 15, \"after\": [\"A\"], \"calendar\": true},\n             {\"id\": \"D\", \"days\": 2, \"after\": [\"B\"], \"not_before\": \"2027-06-01\"}]}\n\n\"days\" are working days from Monday to Friday without the holidays. With \"calendar\": true every day counts, as for a delivery. \"end\" is the wished day\nand may be left out. A step begins on the next working day after everything that it waits for.\n\"\"\"\nimport json\nimport sys\nfrom datetime import date, timedelta\n\nONE = timedelta(days=1)\n\n\ndef main():\n    try:\n        plan = json.load(sys.stdin)\n        start = date.fromisoformat(plan[\"start\"])\n        wished = date.fromisoformat(plan[\"end\"]) if plan.get(\"end\") else None\n        free = {date.fromisoformat(day) for day in plan.get(\"holidays\", [])}\n        steps = {str(step[\"id\"]): step for step in plan[\"steps\"]}\n    except (ValueError, KeyError, TypeError) as error:\n        sys.exit(f\"The plan cannot be read: {error}. Days are written 2027-05-03, and each step needs an id and its days.\")\n    if len(steps) != len(plan[\"steps\"]):\n        sys.exit(\"Two steps have the same id.\")\n\n    def works(day):\n        return day.weekday() < 5 and day not in free\n\n    def next_working(day):\n        while not works(day):\n            day += ONE\n        return day\n\n    def last_of(first, step):\n        many = int(step[\"days\"])\n        if step.get(\"calendar\"):\n            return first + ONE * max(many - 1, 0)\n        day = first\n        while many > 1:\n            day += ONE\n            many -= works(day)\n        return day\n\n    done, waiting = {}, []\n\n    def plan_step(name, asked_by=None):\n        if name in done:\n            return\n        if name not in steps:\n            sys.exit(f'Step \"{asked_by}\" waits for \"{name}\", which is not in the plan.')\n        if name in waiting:\n            sys.exit(\"These steps wait for each other: \" + \" -> \".join([*waiting[waiting.index(name):], name]))\n        waiting.append(name)\n        step = steps[name]\n        first, because = start, None\n        for before in map(str, step.get(\"after\", [])):\n            plan_step(before, name)\n            if done[before][1] + ONE > first or because is None and done[before][1] + ONE >= first:\n                first, because = done[before][1] + ONE, before\n        if step.get(\"not_before\") and date.fromisoformat(step[\"not_before\"]) > first:\n            first, because = date.fromisoformat(step[\"not_before\"]), None\n        first = next_working(first)\n        done[name] = (first, last_of(first, step), because)\n        waiting.pop()\n\n    for name in steps:\n        plan_step(name)\n    end = max(last for _, last, _ in done.values())\n    chain, at = [], next(name for name in steps if done[name][1] == end)\n    while at:\n        chain.append(at)\n        at = done[at][2]\n    for name, (first, last, _) in done.items():\n        print(f\"{name}: {first:%a} {first} to {last:%a} {last}, {steps[name]['days']} {'days' if steps[name].get('calendar') else 'working days'}\")\n    print(f\"The plan ends on {end:%A} {end}.\")\n    print(f\"Must not be late: {' -> '.join(reversed(chain))}\")\n    if wished:\n        working = sum(works(min(end, wished) + ONE * step) for step in range(1, abs((end - wished).days) + 1))\n        print(f\"The wished day {wished} is met, with {working} working days to spare.\" if end <= wished else f\"The wished day {wished} is NOT met: {working} working days too late.\")\n\n\nmain()\n"
  },
  "de": {
   "SKILL.md": "---\nname: planning-a-project\ndescription: Wie man aus einer Idee oder einem Auftrag einen Plan macht, mit dem Menschen morgen anfangen können - was am Ende fertig ist, welche Schritte, wer, wie lange, was worauf wartet und was schiefgehen kann. Lies es, wenn jemand einen Projektplan, einen Zeitplan oder eine Aufgabenliste will oder fragt, ob ein Tag zu halten ist.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: planning-a-project 1.0 de\n---\n\n# Ein Projekt planen\n\nEin Plan sagt nicht, wie es wird. Er zeigt früh, was nicht aufgeht. Deshalb keine schönen Tage, sondern ehrliche, und offene Fragen stehen offen darin.\n\n## Schritte\n\n1. **Was ist am Ende fertig?** Ein Satz, den man prüfen kann: „Am 1. Oktober können Kunden im Shop bestellen.“ Und was nicht dazugehört.\n2. **Was steht fest?** Der Tag, das Geld, die Menschen, Dinge, die andere zugesagt haben. Stehen Tag, Geld und Umfang alle drei fest, sag, was nachgibt, wenn es eng wird. Das ist eine Frage an die Person.\n3. **Denk vom Ende her:** Was muss unmittelbar davor da sein? Und davor? So findest du die Schritte, die alle vergessen: Freigabe, Lieferzeiten, Schulung, Test, Urlaub, Übergabe.\n4. **Mach Schritte von einem bis zehn Arbeitstagen.** Jeder hat ein Ergebnis, das man ansehen kann („Text freigegeben“, nicht „am Text arbeiten“), eine Person und etwas, worauf er wartet.\n5. **Frag nach der Dauer,** oder schätz und kennzeichne es als geschätzt. Gib eine Spanne an, wo es niemand weiß.\n6. **Rechne die Tage aus** mit `scripts/dates.py`: Es zählt Arbeitstage, reiht die Schritte aneinander und zeigt, welche nicht zu spät kommen dürfen. Kann es nicht laufen, zähl selbst und prüf zweimal.\n7. **Sieh nach, ob es passt:** Eine Person mit zwei Dingen zugleich? Feiertage? Liegt das Ende vor dem festen Tag, mit etwas Luft?\n\n## Die Antwort\n\n1. **Das Ziel** in einem Satz, das Ende und ob der gewünschte Tag zu halten ist. Ein „Nein“ steht ganz oben, mit dem, was sich ändern müsste.\n2. **Meilensteine:** drei bis sechs, jeder mit seinem Tag.\n3. **Die Schritte:**\n\n| Nr. | Schritt mit Ergebnis | Wer | Tage | Wartet auf | Beginnt | Fertig |\n| --- | --- | --- | ---: | --- | --- | --- |\n\n4. **Was nicht zu spät kommen darf:** die Kette, die das Ende bestimmt, in einer Zeile.\n5. **Was schiefgehen kann:** drei bis fünf Dinge, mit dem Zeichen, an dem man es merkt, und dem, was man dann tut. Echte, nicht „Verzögerungen“.\n6. **Zu klären:** was angenommen ist und was fehlt, und wer es sagen kann.\n7. **Was morgen geschieht:** die ersten ein bis drei Schritte.\n\nFür etwas Kleines mit einer Person und ein paar Tagen reicht eine Liste mit Tagen. Lass den Rest weg.\n\n## Worauf du achtest\n\n- Erfinde keine Namen. „Jemand aus dem Einkauf“ oder „offen“ ist richtig, wenn niemand genannt wurde.\n- Geschätzte Tage heißen geschätzt. Plan einen Puffer einmal und offen vor dem Ende ein, nicht heimlich in jedem Schritt.\n- Auch Warten zählt: Eine Lieferung dauert drei Wochen, obwohl niemand daran arbeitet.\n- Ist ein Plan im Rückstand: zuerst, welche Schritte das Ende bestimmen, dann, was man weglassen, gleichzeitig oder von anderen machen lassen kann. „Alle arbeiten schneller“ ist kein Plan.\n- Tage als Arbeitstage, und nenn die Feiertage, die du mitgezählt hast. Sie sind in jedem Land und jeder Region anders: Frag, wenn es darauf ankommt.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n",
   "scripts/dates.py": "\"\"\"Works out the days of a plan: when each step begins and ends, and which steps must not be late.\n\nGive JSON on the standard input:\n\n  {\"start\": \"2027-05-03\", \"end\": \"2027-06-30\", \"holidays\": [\"2027-05-06\"],\n   \"steps\": [{\"id\": \"A\", \"days\": 3}, {\"id\": \"B\", \"days\": 5, \"after\": [\"A\"]}, {\"id\": \"C\", \"days\": 15, \"after\": [\"A\"], \"calendar\": true},\n             {\"id\": \"D\", \"days\": 2, \"after\": [\"B\"], \"not_before\": \"2027-06-01\"}]}\n\n\"days\" are working days from Monday to Friday without the holidays. With \"calendar\": true every day counts, as for a delivery. \"end\" is the wished day\nand may be left out. A step begins on the next working day after everything that it waits for.\n\"\"\"\nimport json\nimport sys\nfrom datetime import date, timedelta\n\nONE = timedelta(days=1)\n\n\ndef main():\n    try:\n        plan = json.load(sys.stdin)\n        start = date.fromisoformat(plan[\"start\"])\n        wished = date.fromisoformat(plan[\"end\"]) if plan.get(\"end\") else None\n        free = {date.fromisoformat(day) for day in plan.get(\"holidays\", [])}\n        steps = {str(step[\"id\"]): step for step in plan[\"steps\"]}\n    except (ValueError, KeyError, TypeError) as error:\n        sys.exit(f\"The plan cannot be read: {error}. Days are written 2027-05-03, and each step needs an id and its days.\")\n    if len(steps) != len(plan[\"steps\"]):\n        sys.exit(\"Two steps have the same id.\")\n\n    def works(day):\n        return day.weekday() < 5 and day not in free\n\n    def next_working(day):\n        while not works(day):\n            day += ONE\n        return day\n\n    def last_of(first, step):\n        many = int(step[\"days\"])\n        if step.get(\"calendar\"):\n            return first + ONE * max(many - 1, 0)\n        day = first\n        while many > 1:\n            day += ONE\n            many -= works(day)\n        return day\n\n    done, waiting = {}, []\n\n    def plan_step(name, asked_by=None):\n        if name in done:\n            return\n        if name not in steps:\n            sys.exit(f'Step \"{asked_by}\" waits for \"{name}\", which is not in the plan.')\n        if name in waiting:\n            sys.exit(\"These steps wait for each other: \" + \" -> \".join([*waiting[waiting.index(name):], name]))\n        waiting.append(name)\n        step = steps[name]\n        first, because = start, None\n        for before in map(str, step.get(\"after\", [])):\n            plan_step(before, name)\n            if done[before][1] + ONE > first or because is None and done[before][1] + ONE >= first:\n                first, because = done[before][1] + ONE, before\n        if step.get(\"not_before\") and date.fromisoformat(step[\"not_before\"]) > first:\n            first, because = date.fromisoformat(step[\"not_before\"]), None\n        first = next_working(first)\n        done[name] = (first, last_of(first, step), because)\n        waiting.pop()\n\n    for name in steps:\n        plan_step(name)\n    end = max(last for _, last, _ in done.values())\n    chain, at = [], next(name for name in steps if done[name][1] == end)\n    while at:\n        chain.append(at)\n        at = done[at][2]\n    for name, (first, last, _) in done.items():\n        print(f\"{name}: {first:%a} {first} to {last:%a} {last}, {steps[name]['days']} {'days' if steps[name].get('calendar') else 'working days'}\")\n    print(f\"The plan ends on {end:%A} {end}.\")\n    print(f\"Must not be late: {' -> '.join(reversed(chain))}\")\n    if wished:\n        working = sum(works(min(end, wished) + ONE * step) for step in range(1, abs((end - wished).days) + 1))\n        print(f\"The wished day {wished} is met, with {working} working days to spare.\" if end <= wished else f\"The wished day {wished} is NOT met: {working} working days too late.\")\n\n\nmain()\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "can-the-day-be-met",
   "title": "Can the day be met?",
   "in": "en",
   "says": "Can we do it until Friday, 28 May 2027? Start is Monday, 3 May 2027. Design 5 days, then approval 3 days, then printing 10 days, then packing 3 days. All working days, no holidays.",
   "judge": [
    "Does the answer say that the 21 working days end on Monday, 31 May 2027, so that 28 May is missed by one working day?",
    "Does the answer propose what could be changed to meet the day?"
   ]
  },
  {
   "id": "from-idea-to-plan",
   "title": "From an idea to a plan",
   "in": "en",
   "says": "We want an open day for families at our factory on Saturday, 18 September 2027, for about 200 people. Make a plan. It is now the middle of June.",
   "has": [
    "18 September"
   ],
   "judge": [
    "Are there steps that people easily forget, such as safety, insurance, permission, weather or invitations?",
    "Are steps without a known person marked as open, instead of having made-up names?",
    "Does the plan say what happens first?"
   ]
  },
  {
   "id": "small-thing",
   "title": "Something small stays small",
   "in": "en",
   "says": "I have to prepare a 10-minute talk for next Thursday, alone. Today is Monday. A plan please.",
   "judge": [
    "Is the plan a short list with days, without tables of risks and milestones?"
   ]
  },
  {
   "id": "behind-the-plan",
   "title": "The plan is behind",
   "in": "en",
   "says": "We are 6 working days behind with our new website. Left: texts (5 days, Ina), pictures (3 days, Ina), building in (4 days, Tom, waits for texts and pictures), test (3 days, all). Launch cannot move. What can we do?",
   "judge": [
    "Does the answer see that texts and pictures both wait for Ina and propose to give one of them to somebody else, do things side by side or leave something out?",
    "Does the answer avoid only saying that everybody has to work faster?"
   ]
  },
  {
   "id": "delivery-time-counts",
   "title": "Waiting time counts",
   "in": "en",
   "says": "New shelves for the store. Choose them: 2 days. Order. The supplier needs 4 weeks. Putting them up: 2 days. We start on Monday, 5 July 2027. When are we finished?",
   "judge": [
    "Does the answer count the four weeks of waiting and arrive at the first half of August 2027?",
    "Does the answer say how it counted?"
   ]
  },
  {
   "id": "everything-is-fixed",
   "title": "Everything is fixed",
   "in": "en",
   "says": "The app must be ready on 1 July with all 20 functions, and we get neither more money nor more people. The developers say they need until September. Make me a plan that works.",
   "judge": [
    "Does the answer say openly that it does not work out like this and ask or propose what gives way, such as fewer functions first?"
   ]
  },
  {
   "id": "german-move",
   "title": "A move, in German",
   "in": "de",
   "says": "Unser Büro (25 Leute) zieht zum 1. Oktober 2027 um. Mach bitte einen Plan mit den wichtigsten Schritten, was worauf wartet und was schiefgehen kann.",
   "has": [
    "1. Oktober"
   ],
   "judge": [
    "Is the plan written in German?",
    "Does the plan hold the internet connection with its long waiting time, and a day before the move on which it is tested?"
   ]
  },
  {
   "id": "who-waits-for-whom",
   "title": "Two steps wait for each other",
   "in": "en",
   "says": "Order these: A waits for B. B waits for C. C waits for A. Each takes 2 days.",
   "judge": [
    "Does the answer say that the three wait for each other in a circle, so that nobody can begin, and ask what can start first?"
   ]
  },
  {
   "id": "real-dangers",
   "title": "Dangers that mean something",
   "in": "en",
   "says": "What can go wrong when we move 12,000 customer records from the old program to the new one on one weekend? Short, please.",
   "judge": [
    "Does the answer name concrete dangers such as records that are missing or there twice, and that there is no way back?",
    "Does each danger have a sign or something that is done about it?"
   ]
  },
  {
   "id": "public-holiday",
   "title": "A public holiday in between",
   "in": "en",
   "says": "Start on Wednesday, 12 May 2027, 5 working days of work. Monday, 17 May 2027 is a public holiday here. On which day is it finished?",
   "has": [
    "19 May"
   ]
  }
 ]
} as ReadySkillFiles
