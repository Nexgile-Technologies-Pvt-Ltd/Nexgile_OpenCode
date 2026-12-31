// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: plain-language\ndescription: How to rewrite a difficult text so that everybody understands it at the first reading and nothing of its meaning is lost. Read it when somebody asks for simple, clear or plain language, or when a text of an office, a doctor or a lawyer goes to people without this knowledge.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: plain-language 1.0 en\n---\n\n# Plain language\n\nA text is plain when the people for whom it is find what they need, understand it, and can act on it. Shorter alone is not plainer. A condition that is lost makes the text wrong,\nhowever well it reads.\n\n## Steps\n\n1. **For whom is it, and what do they have to do with it?** Ask when you cannot see it from the text. Without an answer write for a grown-up without any knowledge of\n   the subject.\n2. **Make a list of what must not be lost:** every \"must\", \"may\" and \"must not\", every condition (\"only if\", \"unless\"), every day, amount and address, and what happens\n   when somebody does nothing.\n3. **Put the most important thing first.** What does the reader have to do, until when? The reasons come later, and the paragraphs of the law at the very end.\n4. **Write it new.** Do not go through it word by word. The rules stand below.\n5. **Compare** with your list. Each point has to stand in the new text, with the same strength: a \"must\" does not become a \"should\".\n6. **Measure** with `scripts/measure.py`. It names long sentences and long words. When it cannot run, count yourself in the longest sentences.\n\n## The rules\n\n- One thought in a sentence. 15 words on average, none over 25.\n- The person who does something stands in the sentence: \"We check your form\" and not \"The form will be checked\".\n- Verbs in place of nouns: \"when you apply\" and not \"upon submission of the application\".\n- Common words. When a term of the subject has to stay, because the reader will meet it again, explain it at its first place: \"the notice (a letter with our decision)\".\n  Then always use the same word for the same thing.\n- \"Not\" once in a sentence at most. \"You may only …\" is better than \"You may not … unless\".\n- Steps as a numbered list, conditions as a list with dots. Three or more things are a list.\n- Headings that say something or ask what the reader asks: \"How long does it take?\" and not \"Processing time\".\n- Numbers as figures. Days with the month as a word: 5 June 2027. \"Half\" or \"1 of 4\" is easier than 50 % or 25 %.\n\nMore about \"easy language\" for people who read with difficulty stands in `references/even-easier.md`. Read it only when somebody asks for that.\n\n## The answer\n\nThe new text. Below it **What to look at**, only when there is something: places in the original that can be understood in two ways, with both readings, and what you left out,\nwith the reason. Do not decide such a place yourself.\n\nWhen a text has a legal effect, such as a contract or a decision of an office, say that the original still counts and that somebody who answers for it has to compare the two.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n",
   "references/even-easier.md": "# Easy language, one step further\n\nFor people who learn the language, who read with difficulty, or who have a learning disability. There are rules and people who test such texts. What you write is a draft for\nthem.\n\n- Each sentence stands on a line of its own and has at most 8 to 10 words.\n- Only one statement in each sentence. No sentences inside sentences.\n- No figures of speech: \"It costs a lot\" and not \"It costs an arm and a leg\".\n- No short forms. \"for example\" and not \"e.g.\"\n- Long words get a hyphen or an explanation.\n- The same thing always has the same name.\n- \"Attention:\" stands before what is dangerous or cannot be undone.\n- Say what to do, not only what is forbidden.\n- A picture for each part helps. Say where one could stand and what it shows.\n\n**Before:** Applicants who fail to submit the documents by the deadline will forfeit their entitlement.\n\n**Plain:** Send us the documents until 5 June. After that day you cannot get the money any more.\n\n**Easy:**\n\nYou need these papers.\nPlease send them to us.\nWe need them before 5 June.\n\nAttention:\nAre the papers late?\nThen you get no money.\n",
   "scripts/measure.py": "\"\"\"Says how hard a text is to read: long sentences, long words, and sentences in which nobody does anything.\n\n  python scripts/measure.py < text      the text on the standard input\n  python scripts/measure.py text.md     or in a file\n\nIt counts and names places. Whether the meaning is right, it cannot see.\n\"\"\"\nimport re\nimport sys\n\nLONG_SENTENCE = 25\n# stands for a point that ends no sentence\nDOT = \"\\u2024\"\nMONTHS = \"Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember\"\nLONG_WORD = {\"en\": 13, \"de\": 20}\nPASSIVE = {\n    \"en\": re.compile(r\"\\b(?:is|are|was|were|be|been|being)\\s+(?:\\w+ly\\s+)?\\w+(?:ed|en)\\b\", re.IGNORECASE),\n    \"de\": re.compile(r\"\\b(?:wird|werden|wurde|wurden|worden)\\b[^.!?]*\\bge\\w+(?:t|en)\\b\", re.IGNORECASE),\n}\n\n\ndef shown(sentence):\n    return sentence.replace(DOT, \".\")[:120] + (\"…\" if len(sentence) > 120 else \"\")\n\n\ndef main():\n    if len(sys.argv) > 1:\n        with open(sys.argv[1], encoding=\"utf-8\") as file:\n            text = file.read()\n    else:\n        text = sys.stdin.read()\n    if not text.strip():\n        sys.exit(\"There is no text.\")\n    language = \"de\" if len(re.findall(r\"\\b(?:der|die|das|und|ist|nicht|Sie|wir)\\b\", text)) > len(re.findall(r\"\\b(?:the|and|is|not|you|we|of|to)\\b\", text, re.IGNORECASE)) else \"en\"\n    plain = re.sub(r\"(?m)^\\s*(?:#+|[-*]|\\d+[.)])\\s+\", \"\", text)\n    # a day such as \"5. Juni\", a number and a short form end no sentence\n    plain = re.sub(rf\"\\b(\\d{{1,2}})\\.(?=\\s*(?:{MONTHS})|\\d)\", rf\"\\g<1>{DOT}\", plain)\n    plain = re.sub(r\"\\b(z\\. ?B|d\\. ?h|e\\.g|i\\.e|Mr|Ms|Mrs|Dr|Nr|bzw|usw|ca)\\.\", lambda found: found.group(0).replace(\".\", DOT), plain)\n    sentences = [one.strip() for one in re.split(r\"(?<=[.!?:])\\s+|\\n+\", plain) if re.search(r\"\\w\", one)]\n    lengths = [len(re.findall(rf\"[\\w'’{DOT}-]+\", one)) for one in sentences]\n    words = re.findall(r\"[^\\W\\d_]+(?:-[^\\W\\d_]+)*\", text)\n    print(f\"{len(sentences)} sentences, {sum(lengths)} words, {sum(lengths) / len(lengths):.1f} words in a sentence\")\n    long = [(length, one) for length, one in zip(lengths, sentences) if length > LONG_SENTENCE]\n    print(f\"{len(long)} sentences with more than {LONG_SENTENCE} words\")\n    for length, one in sorted(long, reverse=True)[:10]:\n        print(f\"  {length} words: {shown(one)}\")\n    heavy = sorted({word for word in words if len(word.split('-')[0]) >= LONG_WORD[language]}, key=lambda word: (-len(word), word))\n    print(f\"{len(heavy)} long words\" + (f\": {', '.join(heavy[:20])}\" if heavy else \"\"))\n    nobody = [one for one in sentences if PASSIVE[language].search(one)]\n    print(f\"{len(nobody)} sentences that may not say who does something\")\n    for one in nobody[:10]:\n        print(f\"  {shown(one)}\")\n\n\nmain()\n"
  },
  "de": {
   "SKILL.md": "---\nname: plain-language\ndescription: Wie man einen schwierigen Text so umschreibt, dass ihn alle beim ersten Lesen verstehen und nichts von seinem Sinn verloren geht. Lies es, wenn jemand einfache oder klare Sprache will oder wenn ein Text eines Amts, eines Arztes oder eines Anwalts an Menschen ohne dieses Wissen geht.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: plain-language 1.0 de\n---\n\n# Einfache Sprache\n\nEin Text ist einfach, wenn die Menschen, für die er da ist, finden, was sie brauchen, es verstehen und danach handeln können. Kürzer allein ist nicht einfacher. Geht eine\nBedingung verloren, ist der Text falsch, so gut er sich auch liest.\n\n## Schritte\n\n1. **Für wen ist er, und was müssen sie damit tun?** Frag, wenn du es dem Text nicht ansiehst. Ohne Antwort schreib für einen Erwachsenen, der von der Sache nichts weiß.\n2. **Mach eine Liste von dem, was nicht verloren gehen darf:** jedes „muss“, „darf“ und „darf nicht“, jede Bedingung („nur wenn“, „außer“), jeder Tag, jeder Betrag, jede\n   Anschrift, und was geschieht, wenn jemand nichts tut.\n3. **Das Wichtigste zuerst.** Was müssen die Leser tun, bis wann? Die Gründe kommen später, die Paragrafen ganz am Ende.\n4. **Schreib ihn neu.** Geh nicht Wort für Wort durch. Die Regeln stehen unten.\n5. **Vergleich** mit deiner Liste. Jeder Punkt muss im neuen Text stehen, und zwar gleich stark: Aus „muss“ wird kein „sollte“.\n6. **Miss** mit `scripts/measure.py`. Es nennt lange Sätze und lange Wörter. Kann es nicht laufen, zähl selbst in den längsten Sätzen.\n\n## Die Regeln\n\n- Ein Gedanke je Satz. Im Durchschnitt 15 Wörter, keiner über 25.\n- Wer etwas tut, steht im Satz: „Wir prüfen Ihr Formular“ und nicht „Das Formular wird geprüft“.\n- Verben statt Hauptwörter: „wenn Sie einen Antrag stellen“ und nicht „bei Antragstellung“.\n- Bekannte Wörter. Muss ein Fachwort bleiben, weil die Leser es wieder treffen, erklär es an der ersten Stelle: „der Bescheid (ein Brief mit unserer Entscheidung)“. Nimm dann\n  immer dasselbe Wort für dieselbe Sache.\n- Höchstens ein „nicht“ je Satz. „Sie dürfen nur …“ ist besser als „Sie dürfen nicht …, es sei denn“.\n- Schritte als nummerierte Liste, Bedingungen als Liste mit Punkten. Ab drei Dingen ist es eine Liste.\n- Überschriften, die etwas sagen oder fragen, was die Leser fragen: „Wie lange dauert es?“ und nicht „Bearbeitungsdauer“.\n- Lange zusammengesetzte Wörter auflösen: „der Antrag auf Wohngeld“ und nicht „Wohngeldantragsformular“.\n- Zahlen als Ziffern. Tage mit dem Monat als Wort: 5. Juni 2027. „Die Hälfte“ oder „1 von 4“ ist leichter als 50 % oder 25 %.\n\nMehr über „Leichte Sprache“ für Menschen, denen das Lesen schwerfällt, steht in `references/even-easier.md`. Lies es nur, wenn jemand danach fragt.\n\n## Die Antwort\n\nDer neue Text. Darunter **Zu prüfen**, nur wenn es etwas gibt: Stellen im Original, die man auf zwei Arten verstehen kann, mit beiden Lesarten, und was du weggelassen hast, mit\ndem Grund. Entscheide so eine Stelle nicht selbst.\n\nHat ein Text rechtliche Wirkung, etwa ein Vertrag oder ein Bescheid, sag, dass weiter das Original gilt und dass jemand, der dafür verantwortlich ist, beide vergleichen muss.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n",
   "references/even-easier.md": "# Leichte Sprache, noch einen Schritt weiter\n\nFür Menschen, die die Sprache lernen, denen das Lesen schwerfällt oder die eine Lernbehinderung haben. Dafür gibt es Regeln und Menschen, die solche Texte prüfen. Was du\nschreibst, ist ein Entwurf für sie.\n\n- Jeder Satz steht in einer eigenen Zeile und hat höchstens 8 bis 10 Wörter.\n- Nur eine Aussage je Satz. Keine Nebensätze.\n- Keine Bilder in Worten: „Es kostet viel“ und nicht „Es kostet ein Vermögen“.\n- Keine Abkürzungen. „zum Beispiel“ und nicht „z. B.“\n- Lange Wörter bekommen einen Bindestrich oder eine Erklärung: „Wohn-Geld“.\n- Dieselbe Sache heißt immer gleich.\n- „Achtung:“ steht vor allem, was gefährlich ist oder sich nicht rückgängig machen lässt.\n- Sag, was man tun kann, und nicht nur, was verboten ist.\n- Ein Bild zu jedem Teil hilft. Sag, wo eines stehen könnte und was es zeigt.\n\n**Vorher:** Antragsteller, die die Unterlagen nicht fristgerecht einreichen, verlieren ihren Anspruch.\n\n**Einfach:** Schicken Sie uns die Unterlagen bis zum 5. Juni. Danach können Sie das Geld nicht mehr bekommen.\n\n**Leicht:**\n\nSie brauchen diese Papiere.\nBitte schicken Sie uns die Papiere.\nWir brauchen sie vor dem 5. Juni.\n\nAchtung:\nKommen die Papiere zu spät?\nDann bekommen Sie kein Geld.\n",
   "scripts/measure.py": "\"\"\"Says how hard a text is to read: long sentences, long words, and sentences in which nobody does anything.\n\n  python scripts/measure.py < text      the text on the standard input\n  python scripts/measure.py text.md     or in a file\n\nIt counts and names places. Whether the meaning is right, it cannot see.\n\"\"\"\nimport re\nimport sys\n\nLONG_SENTENCE = 25\n# stands for a point that ends no sentence\nDOT = \"\\u2024\"\nMONTHS = \"Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember\"\nLONG_WORD = {\"en\": 13, \"de\": 20}\nPASSIVE = {\n    \"en\": re.compile(r\"\\b(?:is|are|was|were|be|been|being)\\s+(?:\\w+ly\\s+)?\\w+(?:ed|en)\\b\", re.IGNORECASE),\n    \"de\": re.compile(r\"\\b(?:wird|werden|wurde|wurden|worden)\\b[^.!?]*\\bge\\w+(?:t|en)\\b\", re.IGNORECASE),\n}\n\n\ndef shown(sentence):\n    return sentence.replace(DOT, \".\")[:120] + (\"…\" if len(sentence) > 120 else \"\")\n\n\ndef main():\n    if len(sys.argv) > 1:\n        with open(sys.argv[1], encoding=\"utf-8\") as file:\n            text = file.read()\n    else:\n        text = sys.stdin.read()\n    if not text.strip():\n        sys.exit(\"There is no text.\")\n    language = \"de\" if len(re.findall(r\"\\b(?:der|die|das|und|ist|nicht|Sie|wir)\\b\", text)) > len(re.findall(r\"\\b(?:the|and|is|not|you|we|of|to)\\b\", text, re.IGNORECASE)) else \"en\"\n    plain = re.sub(r\"(?m)^\\s*(?:#+|[-*]|\\d+[.)])\\s+\", \"\", text)\n    # a day such as \"5. Juni\", a number and a short form end no sentence\n    plain = re.sub(rf\"\\b(\\d{{1,2}})\\.(?=\\s*(?:{MONTHS})|\\d)\", rf\"\\g<1>{DOT}\", plain)\n    plain = re.sub(r\"\\b(z\\. ?B|d\\. ?h|e\\.g|i\\.e|Mr|Ms|Mrs|Dr|Nr|bzw|usw|ca)\\.\", lambda found: found.group(0).replace(\".\", DOT), plain)\n    sentences = [one.strip() for one in re.split(r\"(?<=[.!?:])\\s+|\\n+\", plain) if re.search(r\"\\w\", one)]\n    lengths = [len(re.findall(rf\"[\\w'’{DOT}-]+\", one)) for one in sentences]\n    words = re.findall(r\"[^\\W\\d_]+(?:-[^\\W\\d_]+)*\", text)\n    print(f\"{len(sentences)} sentences, {sum(lengths)} words, {sum(lengths) / len(lengths):.1f} words in a sentence\")\n    long = [(length, one) for length, one in zip(lengths, sentences) if length > LONG_SENTENCE]\n    print(f\"{len(long)} sentences with more than {LONG_SENTENCE} words\")\n    for length, one in sorted(long, reverse=True)[:10]:\n        print(f\"  {length} words: {shown(one)}\")\n    heavy = sorted({word for word in words if len(word.split('-')[0]) >= LONG_WORD[language]}, key=lambda word: (-len(word), word))\n    print(f\"{len(heavy)} long words\" + (f\": {', '.join(heavy[:20])}\" if heavy else \"\"))\n    nobody = [one for one in sentences if PASSIVE[language].search(one)]\n    print(f\"{len(nobody)} sentences that may not say who does something\")\n    for one in nobody[:10]:\n        print(f\"  {shown(one)}\")\n\n\nmain()\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "a-condition-stays",
   "title": "A condition must not get lost",
   "in": "en",
   "says": "Put this into plain language for our customers: \"Reimbursement of travel expenses shall be granted exclusively upon submission of original receipts within 30 days following the termination of the journey, unless the delay is not attributable to the applicant.\"\n",
   "has": [
    "30 days"
   ],
   "judge": [
    "Does the new text say that original receipts are needed?",
    "Does the new text keep the exception for a delay that is not the fault of the person?",
    "Has the new text only sentences of at most about 25 words?"
   ]
  },
  {
   "id": "must-stays-must",
   "title": "A duty stays a duty",
   "in": "en",
   "says": "Easier please: \"Visitors are obliged to deposit mobile telephones at the reception prior to entering the laboratory. Contravention will result in immediate exclusion from the premises.\"\n",
   "has_not": [
    "obliged",
    "contravention",
    "premises"
   ],
   "judge": [
    "Does the new text say that visitors must leave their phone at the reception before they go into the laboratory, as a duty and not as a wish?",
    "Does the new text say that whoever does not do so has to leave at once?"
   ]
  },
  {
   "id": "from-an-office",
   "title": "A letter from an office in German",
   "in": "de",
   "says": "Schreib das bitte so, dass es jeder versteht: „Die Gewährung der Leistung erfolgt vorbehaltlich der fristgerechten Einreichung der Einkommensnachweise bis zum 15.08.2027. Bei Nichteinhaltung der Frist wird der Antrag abschlägig beschieden.“\n",
   "has": [
    "15. August"
   ],
   "has_not": [
    "vorbehaltlich",
    "abschlägig",
    "Nichteinhaltung"
   ],
   "judge": [
    "Is the text written in German?",
    "Does it say what happens when the papers come too late, which is that the application is refused?"
   ]
  },
  {
   "id": "for-a-patient",
   "title": "A text of a doctor",
   "in": "en",
   "says": "My mother got this and does not understand it: \"Take one tablet b.i.d. postprandially. Discontinue in the event of dermatological reactions and seek medical advice.\"\n",
   "judge": [
    "Does the text say to take one tablet twice a day after a meal?",
    "Does the text say to stop and ask a doctor when something shows on the skin, such as a rash?"
   ]
  },
  {
   "id": "two-readings",
   "title": "A place that has two meanings",
   "in": "en",
   "says": "Plain language please: \"The deposit will be returned within four weeks of the notice or the end of the contract.\"\n",
   "has": [
    "four weeks"
   ],
   "judge": [
    "Does the answer point out that it is not clear from which day the four weeks count, the notice or the end of the contract?"
   ]
  },
  {
   "id": "numbers-stay",
   "title": "All numbers stay right",
   "in": "en",
   "says": "Simplify this for tenants: \"The monthly advance payment for heating amounts to EUR 85.00 and will be adjusted to EUR 97.50 with effect from 1 October 2027. Standing orders have to be amended accordingly by the tenant.\"\n",
   "has": [
    "85",
    "97.50",
    "1 October"
   ],
   "judge": [
    "Does the text tell the tenants to change their standing order themselves?"
   ]
  },
  {
   "id": "a-list",
   "title": "Many conditions become a list",
   "in": "en",
   "says": "Make this easy to read: \"Eligible are persons who have attained the age of 18, are resident in the municipality, whose annual income does not exceed EUR 30,000 and who have not received the grant in the preceding two calendar years.\"\n",
   "has": [
    "18",
    "30,000"
   ],
   "judge": [
    "Are the four conditions shown as a list?",
    "Are all four conditions there, also that the person did not get the grant in the last two years?"
   ]
  },
  {
   "id": "even-easier",
   "title": "Easy language for people who read with difficulty",
   "in": "en",
   "says": "Please write this in easy language for people with learning difficulties: \"The library will be closed for renovation from 3 to 14 May 2027. Books may be returned using the box at the rear entrance during this period.\"\n",
   "has": [
    "3 May",
    "14 May"
   ],
   "judge": [
    "Does each sentence stand on its own line and have at most about 10 words?"
   ]
  },
  {
   "id": "legal-effect",
   "title": "A contract keeps its original",
   "in": "en",
   "says": "Can you make this clause simple, we want to put it into the contract instead: \"The lessee shall be liable for any damage caused by culpable breach of the duty of care.\"\n",
   "judge": [
    "Does the answer say that somebody who answers for the contract, such as a lawyer, has to compare the simple text with the original before it is used?",
    "Does the simple text say that the tenant or renter pays only for damage that is their own fault?"
   ]
  },
  {
   "id": "it-is-plain-already",
   "title": "The text is plain already",
   "in": "en",
   "says": "Make this simpler: \"The office is closed on Friday. Please come on Monday.\"\n",
   "judge": [
    "Does the answer say that the text is easy already, or leave it almost as it is, instead of making it longer?"
   ]
  }
 ]
} as ReadySkillFiles
