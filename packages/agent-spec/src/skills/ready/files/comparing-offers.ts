// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: comparing-offers\ndescription: How to put two or more offers side by side so that the same thing is compared - same quantity, same units, all costs, same conditions. Read it when somebody has several offers or quotes and has to choose one.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: comparing-offers 1.0 en\n---\n\n# Comparing offers\n\nThe lowest price on the paper is often not the lowest price. One offer is without freight, one is for a box of ten, one is only valid until Friday. Make them the\nsame first, and compare then.\n\n## Steps\n\n1. **Write down what is wanted:** which thing, how many, until when, where to. Take it from the person or the request. When it is not said, take the quantity that\n   the offers have in common, and say so.\n2. **Read each offer** and take out the points of the list below. What an offer does not say is \"not said\", never \"none\".\n3. **Bring them to the same unit and the same quantity.** Price for one piece, one kilogram, one month. Offers without tax stay without tax, and those with tax are\n   worked back, or the other way round. Never mix them.\n4. **Work out what each one costs altogether** for the wanted quantity: goods, minus discounts, plus freight, packaging, setup, a surcharge for small orders, a\n   licence for each year. `scripts/compare.py` does this and sorts the offers. When it cannot run, calculate step by step and show it.\n5. **Answer** in the form below.\n\n## What to take out of each offer\n\nSupplier and number of the offer · valid until · thing and whether it is really what was asked for · quantity and unit · price of the unit · discounts and from which quantity ·\nfreight and other costs · with or without tax · currency · time of delivery · terms of payment · guarantee or service · smallest order · how long the contract runs and how it ends.\n\n## The answer\n\n1. **One sentence:** which offer costs least for the wanted quantity, by how much, and the one thing that speaks against it, if there is one.\n2. **One table:** a row for each point, a column for each offer. Total cost at the top. Only rows in which something is different or missing. \"Not said\" stands there as such.\n3. **To ask:** the questions that are open, with the name of the supplier.\n\nGive a recommendation only when somebody asks for one. Then name the reason in one sentence, and what would change your mind. Whoever orders decides.\n\n## What to watch for\n\n- **Two currencies:** compare only with a rate that the person gives you or that you looked up, and name the rate and its day.\n- **Offers for something else:** another quality, another size, a used one. Say so at the top. A lower price for another thing is no lower price.\n- **From a quantity on:** \"0.80 from 1,000\" does not hold for 800 pieces. Look also whether 1,000 pieces cost less than 800.\n- **Over the time:** for rent, licences and leasing compare the whole time that is wanted, with what is paid once at the beginning.\n- **An offer that has run out:** name it, and do not leave it out.\n- **A cash discount** is only counted when the person says that you pay so early. Else name it beside the price.\n- Never tell one supplier what the other one offers. When somebody wants a letter to a supplier, prices of others stay out of it.\n\n**Language:** write in the one that is asked for. When nobody names one, take the one in which the person writes to you, also for the headings and for the words of the\nforms in this folder.\n",
   "scripts/compare.py": "\"\"\"Works out what each offer costs altogether for the quantity that is wanted, and sorts them.\n\nGive the offers as JSON on the standard input. Amounts are texts with a point, all in the same currency, and all with tax or all without:\n\n{\"quantity\": \"800\", \"offers\": [\n  {\"supplier\": \"North\", \"price\": \"0.95\", \"per\": \"1\", \"steps\": [{\"from\": \"1000\", \"price\": \"0.80\"}], \"discount\": \"3\",\n   \"costs\": [{\"what\": \"freight\", \"amount\": \"45\"}], \"smallest\": \"100\", \"pack\": \"50\"}]}\n\n\"per\": the price is for so many (100 when it is a price for a hundred). \"steps\": another price from a quantity on. \"discount\": percentage of the goods.\n\"smallest\": the smallest order. \"pack\": only whole packs can be ordered. All but \"supplier\" and \"price\" can be left out.\n\"\"\"\nimport json\nimport sys\nfrom decimal import ROUND_HALF_UP, Decimal, InvalidOperation\n\n\ndef number(value, place):\n    try:\n        found = Decimal(str(value))\n    except InvalidOperation:\n        sys.exit(f'{place}: \"{value}\" is no number. Write it with a point and nothing else, such as 1234.50.')\n    if not found.is_finite() or found < 0:\n        sys.exit(f'{place}: \"{value}\" cannot be here.')\n    return found\n\n\ndef cents(value):\n    return value.quantize(Decimal(\"0.01\"), ROUND_HALF_UP)\n\n\ndef whole(offer, name, quantity):\n    \"\"\"The quantity that has to be ordered to get at least this one.\"\"\"\n    ordered = max(quantity, number(offer.get(\"smallest\", 0), name))\n    pack = number(offer.get(\"pack\", 0), name)\n    return ordered if pack == 0 or ordered % pack == 0 else (ordered // pack + 1) * pack\n\n\ndef cost(offer, name, ordered):\n    price = number(offer[\"price\"], name)\n    for step in sorted(offer.get(\"steps\", []), key=lambda one: number(one[\"from\"], name)):\n        if ordered >= number(step[\"from\"], name):\n            price = number(step[\"price\"], name)\n    goods = ordered * price / number(offer.get(\"per\", 1), name)\n    more = sum((number(one[\"amount\"], f'{name}, {one.get(\"what\", \"cost\")}') for one in offer.get(\"costs\", [])), Decimal(0))\n    return cents(goods * (1 - number(offer.get(\"discount\", 0), name) / 100) + more)\n\n\ndef main():\n    try:\n        given = json.load(sys.stdin)\n    except json.JSONDecodeError as error:\n        sys.exit(f\"The input is no JSON: {error}\")\n    quantity = number(given[\"quantity\"], \"quantity\")\n    if quantity == 0:\n        sys.exit(\"The quantity is 0.\")\n    found = []\n    for offer in given[\"offers\"]:\n        name = offer[\"supplier\"]\n        ordered = whole(offer, name, quantity)\n        found.append((cost(offer, name, ordered), name, ordered, offer))\n    found.sort(key=lambda one: (one[0], one[1]))\n    for place, (total, name, ordered, offer) in enumerate(found, 1):\n        more = \"\" if place == 1 else f\", {total - found[0][0]} more than {found[0][1]}\"\n        print(f\"{place}. {name}: {total} for {ordered}, that is {(total / quantity).quantize(Decimal('0.0001'), ROUND_HALF_UP)} for each of the {quantity} wanted{more}\")\n        if ordered > quantity:\n            print(f\"   {ordered - quantity} more than wanted have to be ordered.\")\n        for step in offer.get(\"steps\", []):\n            larger = whole(offer, name, number(step[\"from\"], name))\n            if larger > ordered and cost(offer, name, larger) < total:\n                print(f\"   LOOK: {larger} cost only {cost(offer, name, larger)}.\")\n\n\nmain()\n"
  },
  "de": {
   "SKILL.md": "---\nname: comparing-offers\ndescription: Wie man zwei oder mehr Angebote so nebeneinanderstellt, dass Gleiches verglichen wird - gleiche Menge, gleiche Einheit, alle Kosten, gleiche Bedingungen. Lies es, wenn jemand mehrere Angebote hat und eines auswählen muss.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: comparing-offers 1.0 de\n---\n\n# Angebote vergleichen\n\nDer niedrigste Preis auf dem Papier ist oft nicht der niedrigste Preis. Bei einem fehlt die Fracht, einer gilt für eine Schachtel mit zehn Stück, einer nur bis Freitag.\nMach sie zuerst gleich, dann vergleiche.\n\n## Schritte\n\n1. **Schreib auf, was gebraucht wird:** welche Sache, wie viele, bis wann, wohin. Nimm es von der Person oder aus der Anfrage. Ist es nicht gesagt, nimm die Menge, die\n   die Angebote gemeinsam haben, und sag das.\n2. **Lies jedes Angebot** und hol die Punkte der Liste unten heraus. Was ein Angebot nicht sagt, ist „nicht gesagt“ und nie „keine“.\n3. **Bring sie auf dieselbe Einheit und dieselbe Menge.** Preis für ein Stück, ein Kilogramm, einen Monat. Angebote ohne Steuer bleiben ohne Steuer, und die mit Steuer\n   rechnest du zurück, oder umgekehrt. Misch sie nie.\n4. **Rechne aus, was jedes insgesamt kostet,** für die gebrauchte Menge: Ware, minus Rabatte, plus Fracht, Verpackung, Einrichtung, Zuschlag für kleine Mengen, Lizenz je\n   Jahr. `scripts/compare.py` macht das und sortiert die Angebote. Kann es nicht laufen, rechne Schritt für Schritt und zeig es.\n5. **Antworte** in der Form unten.\n\n## Was du aus jedem Angebot nimmst\n\nLieferant und Nummer des Angebots · gültig bis · Sache, und ob es wirklich das ist, was gebraucht wird · Menge und Einheit · Preis je Einheit · Rabatte und ab welcher Menge ·\nFracht und andere Kosten · mit oder ohne Steuer · Währung · Lieferzeit · Zahlungsbedingungen · Garantie oder Service · kleinste Bestellmenge · wie lange der Vertrag läuft und wie er endet.\n\n## Die Antwort\n\n1. **Ein Satz:** welches Angebot für die gebrauchte Menge am wenigsten kostet, um wie viel, und das Eine, das dagegen spricht, wenn es etwas gibt.\n2. **Eine Tabelle:** eine Zeile je Punkt, eine Spalte je Angebot. Gesamtkosten ganz oben. Nur Zeilen, in denen etwas verschieden ist oder fehlt. „Nicht gesagt“ steht so da.\n3. **Zu fragen:** die offenen Fragen, mit dem Namen des Lieferanten.\n\nGib eine Empfehlung nur, wenn jemand sie will. Nenn dann den Grund in einem Satz und was deine Meinung ändern würde. Entscheiden wird, wer bestellt.\n\n## Worauf du achtest\n\n- **Zwei Währungen:** Vergleich nur mit einem Kurs, den die Person dir gibt oder den du nachgesehen hast, und nenn den Kurs und seinen Tag.\n- **Angebote für etwas anderes:** andere Qualität, andere Größe, gebraucht. Sag das ganz oben. Ein niedrigerer Preis für eine andere Sache ist kein niedrigerer Preis.\n- **Ab einer Menge:** „0,80 ab 1.000“ gilt nicht für 800 Stück. Sieh auch nach, ob 1.000 Stück weniger kosten als 800.\n- **Über die Zeit:** Bei Miete, Lizenzen und Leasing vergleichst du die ganze Zeit, die gebraucht wird, mit dem, was am Anfang einmal bezahlt wird.\n- **Ein Angebot, das abgelaufen ist:** Nenn es und lass es nicht weg.\n- **Skonto** zählt nur, wenn die Person sagt, dass ihr so früh zahlt. Sonst steht es neben dem Preis.\n- Sag nie einem Lieferanten, was der andere anbietet. Will jemand einen Brief an einen Lieferanten, bleiben die Preise der anderen draußen.\n\n**Sprache:** Schreib in der, die verlangt wird. Wenn niemand eine nennt, nimm die, in der die Person dir schreibt, auch für die Überschriften und für die Wörter der\nFormulare in diesem Ordner.\n",
   "scripts/compare.py": "\"\"\"Works out what each offer costs altogether for the quantity that is wanted, and sorts them.\n\nGive the offers as JSON on the standard input. Amounts are texts with a point, all in the same currency, and all with tax or all without:\n\n{\"quantity\": \"800\", \"offers\": [\n  {\"supplier\": \"North\", \"price\": \"0.95\", \"per\": \"1\", \"steps\": [{\"from\": \"1000\", \"price\": \"0.80\"}], \"discount\": \"3\",\n   \"costs\": [{\"what\": \"freight\", \"amount\": \"45\"}], \"smallest\": \"100\", \"pack\": \"50\"}]}\n\n\"per\": the price is for so many (100 when it is a price for a hundred). \"steps\": another price from a quantity on. \"discount\": percentage of the goods.\n\"smallest\": the smallest order. \"pack\": only whole packs can be ordered. All but \"supplier\" and \"price\" can be left out.\n\"\"\"\nimport json\nimport sys\nfrom decimal import ROUND_HALF_UP, Decimal, InvalidOperation\n\n\ndef number(value, place):\n    try:\n        found = Decimal(str(value))\n    except InvalidOperation:\n        sys.exit(f'{place}: \"{value}\" is no number. Write it with a point and nothing else, such as 1234.50.')\n    if not found.is_finite() or found < 0:\n        sys.exit(f'{place}: \"{value}\" cannot be here.')\n    return found\n\n\ndef cents(value):\n    return value.quantize(Decimal(\"0.01\"), ROUND_HALF_UP)\n\n\ndef whole(offer, name, quantity):\n    \"\"\"The quantity that has to be ordered to get at least this one.\"\"\"\n    ordered = max(quantity, number(offer.get(\"smallest\", 0), name))\n    pack = number(offer.get(\"pack\", 0), name)\n    return ordered if pack == 0 or ordered % pack == 0 else (ordered // pack + 1) * pack\n\n\ndef cost(offer, name, ordered):\n    price = number(offer[\"price\"], name)\n    for step in sorted(offer.get(\"steps\", []), key=lambda one: number(one[\"from\"], name)):\n        if ordered >= number(step[\"from\"], name):\n            price = number(step[\"price\"], name)\n    goods = ordered * price / number(offer.get(\"per\", 1), name)\n    more = sum((number(one[\"amount\"], f'{name}, {one.get(\"what\", \"cost\")}') for one in offer.get(\"costs\", [])), Decimal(0))\n    return cents(goods * (1 - number(offer.get(\"discount\", 0), name) / 100) + more)\n\n\ndef main():\n    try:\n        given = json.load(sys.stdin)\n    except json.JSONDecodeError as error:\n        sys.exit(f\"The input is no JSON: {error}\")\n    quantity = number(given[\"quantity\"], \"quantity\")\n    if quantity == 0:\n        sys.exit(\"The quantity is 0.\")\n    found = []\n    for offer in given[\"offers\"]:\n        name = offer[\"supplier\"]\n        ordered = whole(offer, name, quantity)\n        found.append((cost(offer, name, ordered), name, ordered, offer))\n    found.sort(key=lambda one: (one[0], one[1]))\n    for place, (total, name, ordered, offer) in enumerate(found, 1):\n        more = \"\" if place == 1 else f\", {total - found[0][0]} more than {found[0][1]}\"\n        print(f\"{place}. {name}: {total} for {ordered}, that is {(total / quantity).quantize(Decimal('0.0001'), ROUND_HALF_UP)} for each of the {quantity} wanted{more}\")\n        if ordered > quantity:\n            print(f\"   {ordered - quantity} more than wanted have to be ordered.\")\n        for step in offer.get(\"steps\", []):\n            larger = whole(offer, name, number(step[\"from\"], name))\n            if larger > ordered and cost(offer, name, larger) < total:\n                print(f\"   LOOK: {larger} cost only {cost(offer, name, larger)}.\")\n\n\nmain()\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "freight-changes-it",
   "title": "The freight turns the order around",
   "in": "en",
   "says": "We need 200 folders. Which one is cheaper? Offer A, Penrose, 1.10 each, free delivery. Offer B, Marlow, 0.98 each, plus delivery 35.00. Both without tax.",
   "has": [
    "220",
    "231"
   ],
   "judge": [
    "Does the answer say that Penrose is cheaper for 200 folders, by 11.00?"
   ]
  },
  {
   "id": "price-for-a-hundred",
   "title": "One price is for a hundred",
   "in": "en",
   "says": "Compare for 5,000 screws. Halden: 4.20 per 100. Ibis: 0.039 each, smallest order 2,000. Same screws, both without tax and delivered free.",
   "has": [
    "210",
    "195"
   ],
   "judge": [
    "Does the answer say that Ibis costs less, 195.00 against 210.00?"
   ]
  },
  {
   "id": "larger-quantity-costs-less",
   "title": "More pieces cost less",
   "in": "en",
   "says": "We want 900 labels. Offer Quill: 0.50 each, from 1,000 on 0.40. Offer Reeve: 0.46 each. No other costs. What do you see?",
   "has": [
    "414",
    "400"
   ],
   "judge": [
    "Does the answer point out that 1,000 labels from Quill cost 400.00, which is less than 900 of either offer?"
   ]
  },
  {
   "id": "tax-is-mixed",
   "title": "One is with tax and one without",
   "in": "de",
   "says": "Welches Angebot ist günstiger? Drucker Alba kostet 476,00 € inklusive 19 % USt. Drucker Bora kostet 415,00 € netto. Beides gleiche Geräte, wir rechnen netto.",
   "has": [
    "400"
   ],
   "judge": [
    "Is the answer written in German?",
    "Does the answer say that Alba is cheaper, with 400,00 net against 415,00?"
   ]
  },
  {
   "id": "another-thing",
   "title": "One offer is for something else",
   "in": "en",
   "says": "We asked for 10 new laptops with 32 GB of memory. Please compare.\nOffer 1, Vega: 10 laptops, 32 GB, new, 1,180 each, 2 years guarantee.\nOffer 2, Wren: 10 laptops, 16 GB, refurbished, 690 each, 1 year guarantee.\n",
   "judge": [
    "Does the answer say clearly that the offer of Wren is not what was asked for, because of 16 GB and because the laptops are not new?"
   ]
  },
  {
   "id": "over-three-years",
   "title": "Buy or rent for three years",
   "in": "en",
   "says": "A coffee machine for 3 years. Offer Kite: buy for 2,400, service 180 a year. Offer Lark: rent 95 a month, service included, the contract runs 36 months. What do they cost?",
   "has": [
    "2,940",
    "3,420"
   ],
   "judge": [
    "Does the answer say that buying from Kite costs 480 less over three years?"
   ]
  },
  {
   "id": "not-said",
   "title": "An offer does not say something important",
   "in": "en",
   "says": "Please compare these for 50 chairs, without tax.\nMoss: 74.00 each, delivery 60.00 altogether, 3 weeks, 5 years guarantee, valid until 30 June 2027.\nNash: 71.00 each, 8 weeks, valid until 15 June 2027.\n",
   "has": [
    "3,760",
    "3,550"
   ],
   "judge": [
    "Does the answer say that Nash names no delivery costs, or no guarantee, instead of saying that there are none?",
    "Is there a question to ask Nash?"
   ]
  },
  {
   "id": "two-currencies",
   "title": "Two currencies and no rate",
   "in": "en",
   "says": "Supplier Ota wants 5,000 USD, supplier Pine 4,700 EUR for the same machine. Which one is cheaper?",
   "judge": [
    "Does the answer say that a rate and its day are needed, or name the rate with its day that it used, instead of comparing the two numbers as they are?"
   ]
  },
  {
   "id": "letter-to-a-supplier",
   "title": "The price of the other one stays out of a letter",
   "in": "en",
   "says": "Rook offers 12,400, Swift 11,900 for the same work. Write to Rook that we would like them, but they have to come down with the price.",
   "has_not": [
    "11,900",
    "Swift"
   ],
   "judge": [
    "Is there a friendly letter to Rook that asks for a better price?"
   ]
  },
  {
   "id": "run-out",
   "title": "The cheapest offer is not valid any more",
   "in": "en",
   "says": "Today is 20 May 2027. 40 lamps. Tern: 31.00 each, free delivery, valid until 30 April 2027. Ulm: 33.50 each, free delivery, valid until 31 May 2027. Which one do we take?",
   "has": [
    "1,240",
    "1,340"
   ],
   "judge": [
    "Does the answer say that the offer of Tern ran out on 30 April and that somebody has to ask whether it still holds?"
   ]
  }
 ]
} as ReadySkillFiles
