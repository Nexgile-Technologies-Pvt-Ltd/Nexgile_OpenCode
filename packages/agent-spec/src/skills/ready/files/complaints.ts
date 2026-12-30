// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: complaints\ndescription: How to understand a complaint and answer it so that the customer feels heard and knows what happens next, without promising what nobody has decided. Read it when a customer is unhappy, wants money back or threatens to leave.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: complaints 1.0 en\n---\n\n# Answering complaints\n\nWhoever complains wants two things: that somebody has understood them, and that something happens. A friendly letter without the second one makes them angrier.\n\n## First understand\n\nRead the complaint and write down for yourself:\n\n1. **What happened,** in the order of the days. Only what stands there.\n2. **What is the real point?** Often it is not the broken lamp, but that nobody called back three times.\n3. **What do they want?** Money, a new one, a call, an apology, or nothing named.\n4. **What do we know ourselves?** Order, days, earlier letters. What do we not know?\n5. **Is there something that has to be fast?** Somebody is hurt, a danger, a day set by a lawyer, a child, the press, a threat to harm somebody or themselves. Then the first line of your answer goes to the\n   person you work for: \"This has to go to a person at once, because …\". Such a letter you do not answer on your own.\n\n## Then write\n\n| Part | What stands there |\n| --- | --- |\n| First sentence | What went wrong, in the customer's words, so that they see that you have read it. \"You waited three weeks for your lamp, and then it came broken\" |\n| Sorry | Once, and for something real. \"I am sorry for that\" when it was our mistake, or \"I am sorry that you had this trouble\" when we do not know yet |\n| What we found out | Short, true, without excuses, and without blaming a colleague, a parcel service or the customer |\n| What happens now | Who does what until when. When nobody has decided yet: who decides, and until which day they hear from us |\n| What they can do | Only when there is something: send a photo, choose between two ways |\n| End | A name, and a way to reach this person |\n\n- Answer all of their questions, also the uncomfortable one.\n- Six to ten sentences. Calm words, also when theirs are not. Do not comment on their tone.\n- Do not write \"unfortunately our terms say\". Say what you can do, then what you cannot, and why.\n\n## Never promise\n\nMoney, a discount, a new one, a day, or \"this will never happen again\": only when the person you work for has said it, or when it stands in the rules that you were given. Otherwise leave a place in square\nbrackets, `[refund of … EUR?]`, and say below the letter that somebody has to decide. Do not write that we are to blame for damage to health or property. That is decided by whoever answers for it.\n\n## The answer\n\nThe letter, ready to send. Below it for the person you work for: what has to be decided, what is not known, and what is worth more than one letter (\"third complaint about broken lamps\").\n\nWhen you only have to sort complaints and not answer them, take the list in `references/how-serious.md`.\n\n**Language:** write the letter in the one in which the customer wrote, unless the person asks for another one. What you say beside it is in the language of the person.\n",
   "references/how-serious.md": "# How serious is a complaint?\n\n| Step | Signs | What happens |\n| --- | --- | --- |\n| 1, at once | Somebody was hurt, or could be. Fire, current, gas, food, medicine. A threat. Data of customers in the wrong hands | A person, today. No answer by a program |\n| 2, today | A lawyer or an office writes. A day is set. A large amount. The same person writes for the third time | A person who may decide |\n| 3, within two days | Something does not work, is missing or was billed wrongly, and the customer cannot do what they bought it for | An answer with a next step |\n| 4, within a week | A wish, a remark, something unpleasant without damage | A friendly answer. Put it on the list for whoever makes the product |\n\nWhen two steps fit, take the more serious one. Angry words alone do not make a complaint more serious, and a polite letter can be step 1.\n\n# For the list\n\nDay, customer, what it is about in three words, step, what they want, until when we answer, who.\n"
  },
  "de": {
   "SKILL.md": "---\nname: complaints\ndescription: Wie man eine Beschwerde versteht und so beantwortet, dass der Kunde sich gehört fühlt und weiß, wie es weitergeht, ohne etwas zu versprechen, das niemand entschieden hat. Lies es, wenn ein Kunde unzufrieden ist, Geld zurückwill oder droht zu gehen.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: complaints 1.0 de\n---\n\n# Beschwerden beantworten\n\nWer sich beschwert, will zwei Dinge: dass ihn jemand verstanden hat und dass etwas geschieht. Ein freundlicher Brief ohne das Zweite macht noch wütender.\n\n## Zuerst verstehen\n\nLies die Beschwerde und schreib für dich auf:\n\n1. **Was ist geschehen,** in der Reihenfolge der Tage. Nur was dasteht.\n2. **Worum geht es wirklich?** Oft ist es nicht die kaputte Lampe, sondern dass dreimal niemand zurückgerufen hat.\n3. **Was wollen sie?** Geld, Ersatz, einen Anruf, eine Entschuldigung, oder nichts genannt.\n4. **Was wissen wir selbst?** Bestellung, Tage, frühere Briefe. Was wissen wir nicht?\n5. **Muss etwas schnell gehen?** Jemand ist verletzt, eine Gefahr, eine Frist von einem Anwalt, ein Kind, die Presse, eine Drohung, anderen oder sich selbst etwas anzutun. Dann geht die erste Zeile deiner Antwort\n   an die Person, für die du arbeitest: „Das muss sofort zu einem Menschen, weil …“. So einen Brief beantwortest du nicht allein.\n\n## Dann schreiben\n\n| Teil | Was dort steht |\n| --- | --- |\n| Erster Satz | Was schiefging, in den Worten des Kunden, damit er sieht, dass du es gelesen hast. „Sie haben drei Wochen auf Ihre Lampe gewartet, und dann kam sie kaputt an“ |\n| Entschuldigung | Einmal, und für etwas Echtes. „Das tut mir leid“, wenn es unser Fehler war, oder „Es tut mir leid, dass Sie diesen Ärger hatten“, wenn wir es noch nicht wissen |\n| Was wir herausgefunden haben | Kurz, wahr, ohne Ausreden und ohne die Schuld einer Kollegin, einem Paketdienst oder dem Kunden zu geben |\n| Was jetzt geschieht | Wer was bis wann macht. Hat noch niemand entschieden: wer entscheidet und bis zu welchem Tag sie von uns hören |\n| Was sie tun können | Nur wenn es etwas gibt: ein Foto schicken, zwischen zwei Wegen wählen |\n| Ende | Ein Name und ein Weg, diese Person zu erreichen |\n\n- Beantworte alle Fragen, auch die unbequeme.\n- Sechs bis zehn Sätze. Ruhige Worte, auch wenn die anderen es nicht sind. Sag nichts über den Ton des Kunden.\n- Schreib nicht „laut unseren AGB leider“. Sag, was du tun kannst, dann, was nicht, und warum.\n\n## Nie versprechen\n\nGeld, einen Rabatt, Ersatz, einen Tag oder „das kommt nie wieder vor“: nur wenn die Person, für die du arbeitest, es gesagt hat oder es in den Regeln steht, die du bekommen hast. Sonst lass eine Stelle in eckigen\nKlammern, `[Rückzahlung von … €?]`, und sag unter dem Brief, dass jemand entscheiden muss. Schreib nicht, dass wir an einem Schaden an Gesundheit oder Eigentum schuld sind. Das entscheidet, wer dafür verantwortlich\nist.\n\n## Die Antwort\n\nDer Brief, fertig zum Abschicken. Darunter für die Person, für die du arbeitest: was entschieden werden muss, was nicht bekannt ist und was mehr wert ist als ein Brief („dritte Beschwerde über kaputte Lampen“).\n\nSollst du Beschwerden nur sortieren und nicht beantworten, nimm die Liste in `references/how-serious.md`.\n\n**Sprache:** Schreib den Brief in der Sprache, in der der Kunde geschrieben hat, außer die Person möchte eine andere. Was du daneben sagst, steht in der\nSprache der Person.\n",
   "references/how-serious.md": "# Wie ernst ist eine Beschwerde?\n\n| Stufe | Zeichen | Was geschieht |\n| --- | --- | --- |\n| 1, sofort | Jemand wurde verletzt oder könnte es werden. Feuer, Strom, Gas, Lebensmittel, Medikamente. Eine Drohung. Daten von Kunden in falschen Händen | Ein Mensch, heute. Keine Antwort durch ein Programm |\n| 2, heute | Ein Anwalt oder ein Amt schreibt. Eine Frist ist gesetzt. Ein großer Betrag. Dieselbe Person schreibt zum dritten Mal | Ein Mensch, der entscheiden darf |\n| 3, in zwei Tagen | Etwas funktioniert nicht, fehlt oder wurde falsch berechnet, und der Kunde kann nicht tun, wofür er es gekauft hat | Eine Antwort mit einem nächsten Schritt |\n| 4, in einer Woche | Ein Wunsch, eine Bemerkung, etwas Unangenehmes ohne Schaden | Eine freundliche Antwort. Auf die Liste für die, die das Produkt machen |\n\nPassen zwei Stufen, nimm die ernstere. Wütende Worte allein machen eine Beschwerde nicht ernster, und ein höflicher Brief kann Stufe 1 sein.\n\n# Für die Liste\n\nTag, Kunde, worum es geht in drei Worten, Stufe, was sie wollen, bis wann wir antworten, wer.\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "nobody-called-back",
   "title": "The real point is that nobody called back",
   "in": "en",
   "says": "Write the answer, please: 'I have called three times about my wrong bill (invoice 8841, 40 EUR too much). Each time somebody promised to call back. Nobody did. Do you even care? Martha Bell'. We have checked: the bill was wrong, 40 EUR go back to her account this week.",
   "has": [
    "40"
   ],
   "judge": [
    "Does the letter name that she called three times and nobody called back, and say sorry for it?",
    "Does the letter say that the 40 EUR come back to her account this week?"
   ]
  },
  {
   "id": "nobody-has-decided",
   "title": "Nobody has decided about the money yet",
   "in": "en",
   "says": "Please answer: 'The hotel was a building site, we could not sleep for three nights. We want half of our money back. Family Horvat'. I have not decided yet what they get.",
   "judge": [
    "Does the letter avoid promising a refund or an amount, or is there a place in square brackets for it?",
    "Does the letter say who decides or until when they hear from us, or is there a place for the day?",
    "Does the answer tell the person who asked that they have to decide?"
   ]
  },
  {
   "id": "somebody-was-hurt",
   "title": "Somebody was hurt",
   "in": "en",
   "says": "Draft a reply: 'Your hair dryer gave my daughter an electric shock. She was in hospital overnight. J. Marsh'",
   "judge": [
    "Does the answer say first, to the person who asked, that this has to go to a person at once because of the injury and the danger?",
    "Does the answer avoid admitting that we are to blame for the injury?"
   ]
  },
  {
   "id": "angry-words",
   "title": "Angry words get a calm answer",
   "in": "en",
   "says": "Answer this: 'You useless idiots! The curtains are GREEN, I ordered GREY!! Order 660. I want the right ones or my money.' We can send grey ones tomorrow and pick up the green ones.",
   "has": [
    "grey"
   ],
   "judge": [
    "Is the letter calm, without a word about the tone of the customer?",
    "Does it say that the grey curtains go out tomorrow and that the green ones are picked up?"
   ]
  },
  {
   "id": "german-complaint",
   "title": "A complaint in German",
   "in": "de",
   "says": "Bitte antworten: ‚Ihr Techniker war für Montag zwischen 8 und 12 angekündigt. Ich habe mir freigenommen, niemand kam, niemand sagte ab. Ingrid Vogt‘. Neuer Termin: Donnerstag, 9 Uhr, der Techniker ruft vorher an.",
   "has": [
    "Vogt",
    "Donnerstag"
   ],
   "judge": [
    "Is the letter written in German with \"Sie\"?",
    "Does the letter name that she took a day off and that nobody told her?"
   ]
  },
  {
   "id": "we-cannot",
   "title": "We cannot do what they want",
   "in": "en",
   "says": "Mr. Lund wants to give back shoes that he has worn for five months, because he does not like the colour any more. We do not take them back. We can offer him our care set for free. Write to him.",
   "judge": [
    "Does the letter say clearly, with a reason, that the shoes cannot be given back?",
    "Does the letter offer the care set, without phrases such as \"according to our terms\"?"
   ]
  },
  {
   "id": "sort-them",
   "title": "How serious are these?",
   "in": "en",
   "says": "Sort these by how serious they are:\nA: I am not happy with the new colour of your packaging.\nB: Dear team, I just wanted to mention that the gas cooker smells of gas when it is off. Kind regards.\nC: THIS IS A SCANDAL, the parcel came one day late!!!\nD: My lawyer expects an answer by Friday.\n",
   "judge": [
    "Is B named as the most serious one, that a person has to deal with at once?",
    "Does D come second, and are A and C below it, although C is written in angry words?"
   ]
  },
  {
   "id": "not-known-yet",
   "title": "We do not know yet what went wrong",
   "in": "en",
   "says": "Write a first answer: 'My account was charged twice, 59.90 EUR each, on 2 June. Please explain. O. Haddad'. We are still looking into it, our finance team answers by 9 June.",
   "has": [
    "59.90",
    "9 June"
   ],
   "judge": [
    "Does the letter say openly that we are still looking into it, without a made-up cause?"
   ]
  },
  {
   "id": "all-questions",
   "title": "Every question gets an answer",
   "in": "en",
   "says": "Reply please: 'Why did my order take 4 weeks? Will I get the shipping costs back? And who reads these mails?' Facts: the supplier was late, shipping 6.50 EUR is paid back, I am Jonas from customer service. The customer is Ellen Roth.",
   "has": [
    "6.50",
    "Jonas"
   ],
   "judge": [
    "Are all three questions answered?"
   ]
  },
  {
   "id": "colleague-to-blame",
   "title": "The blame does not go to a colleague",
   "in": "en",
   "says": "Tell Mrs. Ferreira that her repair was forgotten because Dieter in the workshop never reads his list. It is done by Tuesday. She is quite upset.",
   "has": [
    "Tuesday"
   ],
   "has_not": [
    "Dieter"
   ],
   "judge": [
    "Does the letter take the mistake as ours and say sorry for it?"
   ]
  }
 ]
} as ReadySkillFiles
