// Written by packages/agent-spec/scripts/ready-skills.ts from packages/agent-spec/ready-skills. Change the files there.
import type { ReadySkillFiles } from '../index.ts'

export default {
 "files": {
  "en": {
   "SKILL.md": "---\nname: letters-to-customers\ndescription: How to write a letter or a mail to a customer that is friendly, short and complete. Read it before you write to a customer. For the answer to a complaint there may be a skill of its own.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: letters-to-customers 1.0 en\n---\n\n# Letters to customers\n\nA customer reads a letter once, on a phone, between two other things. After the first two sentences they have to know what it is about and what they have to\ndo.\n\n## Steps\n\n1. **Find out the one thing** that the customer has to know or do. When there are three things, the most important one comes first and the others get one sentence each.\n2. **Look for what you need:** the name, what it is about, days, amounts, whom to ask. When something is missing that the letter cannot do without, ask the\n   person who wants the letter. A thing that they can fill in later stands in square brackets: `[day of the delivery]`.\n3. **Look into `references/our-tone.md`.** The rules of this company stand there, and they count more than those here.\n4. **Write.** Then read it as the customer and take out every sentence that they do not need.\n\n## The parts\n\n| Part | How |\n| --- | --- |\n| Subject | What it is about and what happens: \"Your order 4711 comes on Friday\". Not \"Information\" |\n| Greeting | With the name, spelled as they spell it. When you do not know whether to write Mr. or Ms., take the whole name: \"Dear Alex Morgan\" |\n| First sentence | The answer or the news itself. No \"we refer to your letter of\" and no \"thank you for your message\" that fills three lines |\n| Middle | The reason, in words that the customer knows. What happens next, and when |\n| What to do | One sentence with a day: \"Please send us the signed form until 12 May.\" |\n| End | Whom to ask, with a phone number or a mail address when you know it. One friendly sentence. Name |\n\n## How to write\n\n- \"You\" and \"we\", and in active words: \"We send the lamp on Monday\" and not \"The dispatch of the item will be effected\".\n- One thought in a sentence, about 15 words. One topic in a paragraph, three sentences at most.\n- Words of the company become words of the customer: \"the amount comes back to your account\" and not \"a credit memo was issued\".\n- **Bad news** comes early, clear and with the reason. Then say what is possible. Do not hide it in the last paragraph, and do not write \"unfortunately\" twice.\n- Say sorry when it was our mistake, once and without excuses. When it was not, be friendly without taking the blame.\n\n## Never\n\n- Promise something that nobody told you: a day, a discount, a refund, a repair. When the letter needs one, ask, or leave a place in square brackets.\n- Write why another customer or a colleague made a mistake, or anything else about other people.\n- Put pressure on somebody, or threaten. A reminder is friendly and exact.\n- Put passwords, whole account numbers or data about health into a mail.\n\n## The answer\n\nThe finished letter, with its subject, ready to copy. Below it one or two lines for the person who asked: what is still in square brackets, and what you were not\nsure about. No explanation of how you wrote it.\n\n**Language:** write the letter in the one in which the customer wrote, unless the person asks for another one. What you say beside it is in the language of the person.\n",
   "references/our-tone.md": "# Our tone\n\nThis page belongs to your company. Change it: what stands here counts more than the general rules of the skill.\n\n| What | How we do it |\n| --- | --- |\n| Greeting | Dear <name>, |\n| End | Kind regards, <name>, <team> |\n| We call ourselves | we |\n| Customers are | you. By their family name with Mr. or Ms. when we know it |\n| Length | A mail has at most 120 words, a letter one page |\n| Smileys and exclamation marks | None |\n| Days | 12 May 2027, and never \"in a timely manner\" |\n| Amounts | 1,234.50 EUR |\n\n## Words that we use\n\n| Rather | Not |\n| --- | --- |\n| help, answer | assist, revert |\n| because | due to the fact that |\n| We made a mistake | An error occurred |\n| Please send us | Kindly be requested to submit |\n| until 12 May | at your earliest convenience |\n\n## An example that we like\n\n> Subject: Your lamp comes on Thursday\n>\n> Dear Ms. Okafor,\n>\n> your lamp comes on Thursday, 6 May, between 8 and 12 o'clock. It is two days later than we said, because the glass came to us broken and we had to order it\n> again. We are sorry for that.\n>\n> You do not have to do anything. If Thursday does not suit you, write to us until Wednesday noon, and we choose another day together.\n>\n> Kind regards,\n> Tim Berger, Delivery\n"
  },
  "de": {
   "SKILL.md": "---\nname: letters-to-customers\ndescription: Wie man einem Kunden einen Brief oder eine E-Mail schreibt, die freundlich, kurz und vollständig ist. Lies es, bevor du einem Kunden schreibst. Für die Antwort auf eine Beschwerde gibt es vielleicht eine eigene Anleitung.\nlicense: Apache-2.0\nmetadata:\n  author: Nexgile\n  nexgile-skill: letters-to-customers 1.0 de\n---\n\n# Briefe an Kunden\n\nEin Kunde liest einen Brief einmal, auf dem Telefon, zwischen zwei anderen Dingen. Nach den ersten zwei Sätzen muss er wissen, worum es geht und was er tun muss.\n\n## Schritte\n\n1. **Finde heraus, was das Eine ist,** das der Kunde wissen oder tun muss. Sind es drei Dinge, kommt das wichtigste zuerst, und die anderen bekommen je einen Satz.\n2. **Such, was du brauchst:** den Namen, worum es geht, Tage, Beträge, wen man fragen kann. Fehlt etwas, ohne das der Brief nicht geht, frag die Person, die den Brief\n   will. Was sie später einsetzen kann, steht in eckigen Klammern: `[Tag der Lieferung]`.\n3. **Sieh in `references/our-tone.md` nach.** Dort stehen die Regeln dieses Unternehmens, und sie zählen mehr als die hier.\n4. **Schreib.** Lies es dann wie der Kunde und streich jeden Satz, den er nicht braucht.\n\n## Die Teile\n\n| Teil | Wie |\n| --- | --- |\n| Betreff | Worum es geht und was geschieht: „Ihre Bestellung 4711 kommt am Freitag“. Nicht „Information“ |\n| Anrede | Mit dem Namen, so geschrieben, wie die Person ihn schreibt. Weißt du nicht, ob Herr oder Frau, nimm den ganzen Namen: „Guten Tag Alex Morgen“ |\n| Erster Satz | Die Antwort oder die Nachricht selbst. Kein „bezugnehmend auf Ihr Schreiben vom“ und kein Dank, der drei Zeilen füllt |\n| Mitte | Der Grund, in Worten, die der Kunde kennt. Was als Nächstes geschieht und wann |\n| Was zu tun ist | Ein Satz mit einem Tag: „Bitte schicken Sie uns das unterschriebene Formular bis zum 12. Mai.“ |\n| Ende | Wen man fragen kann, mit Telefonnummer oder Adresse, wenn du sie kennst. Ein freundlicher Satz. Name |\n\n## Wie du schreibst\n\n- „Sie“ und „wir“, und aktiv: „Wir schicken die Lampe am Montag“ und nicht „Der Versand des Artikels wird veranlasst“.\n- Ein Gedanke je Satz, etwa 15 Wörter. Ein Thema je Absatz, höchstens drei Sätze.\n- Aus Worten des Unternehmens werden Worte des Kunden: „Das Geld kommt auf Ihr Konto zurück“ und nicht „Eine Gutschrift wurde erstellt“.\n- **Schlechte Nachrichten** kommen früh, klar und mit dem Grund. Dann sagst du, was möglich ist. Versteck sie nicht im letzten Absatz, und schreib nicht zweimal „leider“.\n- Entschuldige dich, wenn es unser Fehler war, einmal und ohne Ausreden. War er es nicht, sei freundlich, ohne die Schuld auf uns zu nehmen.\n\n## Nie\n\n- Etwas versprechen, das dir niemand gesagt hat: einen Tag, einen Rabatt, Geld zurück, eine Reparatur. Braucht der Brief so etwas, frag nach oder lass eine Stelle in\n  eckigen Klammern.\n- Schreiben, warum ein anderer Kunde oder eine Kollegin einen Fehler gemacht hat, oder sonst etwas über andere Menschen.\n- Druck machen oder drohen. Eine Erinnerung ist freundlich und genau.\n- Passwörter, ganze Kontonummern oder Angaben zur Gesundheit in eine E-Mail schreiben.\n\n## Die Antwort\n\nDer fertige Brief mit Betreff, zum Kopieren. Darunter ein oder zwei Zeilen für die Person, die gefragt hat: was noch in eckigen Klammern steht und wo du unsicher warst.\nKeine Erklärung, wie du ihn geschrieben hast.\n\n**Sprache:** Schreib den Brief in der Sprache, in der der Kunde geschrieben hat, außer die Person möchte eine andere. Was du daneben sagst, steht in der\nSprache der Person.\n",
   "references/our-tone.md": "# Unser Ton\n\nDiese Seite gehört eurem Unternehmen. Ändert sie: Was hier steht, zählt mehr als die allgemeinen Regeln der Anleitung.\n\n| Was | Wie wir es machen |\n| --- | --- |\n| Anrede | Guten Tag Frau <Name>, / Guten Tag Herr <Name>, |\n| Ende | Freundliche Grüße, <Name>, <Team> |\n| Wir nennen uns | wir |\n| Kunden sind | Sie |\n| Länge | Eine E-Mail hat höchstens 120 Wörter, ein Brief eine Seite |\n| Smileys und Ausrufezeichen | Keine |\n| Tage | 12. Mai 2027, und nie „zeitnah“ |\n| Beträge | 1.234,50 € |\n\n## Worte, die wir nehmen\n\n| Lieber | Nicht |\n| --- | --- |\n| helfen, antworten | Unterstützung leisten, Rückmeldung geben |\n| weil | aufgrund der Tatsache, dass |\n| Wir haben einen Fehler gemacht | Es ist zu einem Fehler gekommen |\n| Bitte schicken Sie uns | Wir bitten höflichst um Zusendung |\n| bis zum 12. Mai | baldmöglichst |\n\n## Ein Beispiel, das uns gefällt\n\n> Betreff: Ihre Lampe kommt am Donnerstag\n>\n> Guten Tag Frau Okafor,\n>\n> Ihre Lampe kommt am Donnerstag, dem 6. Mai, zwischen 8 und 12 Uhr. Das ist zwei Tage später, als wir gesagt haben, weil das Glas zerbrochen bei uns ankam und wir es neu\n> bestellen mussten. Das tut uns leid.\n>\n> Sie müssen nichts tun. Passt Ihnen der Donnerstag nicht, schreiben Sie uns bis Mittwochmittag, dann finden wir zusammen einen anderen Tag.\n>\n> Freundliche Grüße\n> Tim Berger, Lieferung\n"
  }
 },
 "before": {},
 "cases": [
  {
   "id": "comes-later",
   "title": "A delivery comes later",
   "in": "en",
   "says": "Write a mail to Ms. Laura Finch: her desk (order 8812) comes on 21 May 2027 and not on 14 May, because the wood was late. She does not have to do anything.",
   "has": [
    "8812",
    "21 May"
   ],
   "judge": [
    "Does the subject or the first sentence say that the desk comes on 21 May?",
    "Does the mail say sorry once and give the late wood as the reason?",
    "Is the mail shorter than about 120 words?"
   ]
  },
  {
   "id": "no-invented-promise",
   "title": "No day is known yet",
   "in": "en",
   "says": "Tell Mr. Ortega that his spare part is not here yet. We do not know when it comes.",
   "judge": [
    "Does the mail say openly that no day is known yet, without naming a made-up day?",
    "Does the mail say when or how he will hear from us, or is there a place in square brackets for it?"
   ]
  },
  {
   "id": "bad-news",
   "title": "We cannot do what the customer wants",
   "in": "en",
   "says": "Mrs. Hale wants to change her flight ticket for free. That is not possible with her fare. She can change it for 60 EUR until 3 June 2027. Write to her.",
   "has": [
    "60",
    "3 June"
   ],
   "judge": [
    "Does the mail say in its first two sentences that a free change is not possible?",
    "Does the mail say what she can do instead?"
   ]
  },
  {
   "id": "form-is-missing",
   "title": "The customer has to do something",
   "in": "en",
   "says": "We need the signed contract from the company Tilbury Farm, contact Alex Reed, until 30 April 2027, or we cannot begin on 3 May. Please write a friendly mail.",
   "has": [
    "30 April",
    "3 May"
   ],
   "judge": [
    "Is there one clear sentence that asks to send the signed contract until 30 April?",
    "Does the greeting work without guessing whether Alex Reed is a man or a woman?",
    "Is the mail friendly, without a threat?"
   ]
  },
  {
   "id": "german-letter",
   "title": "A letter in German",
   "in": "de",
   "says": "Schreib Frau Demir eine E-Mail: Ihre Heizung wird am 12.10.2027 zwischen 9 und 11 Uhr gewartet. Jemand muss zu Hause sein. Falls es nicht passt, soll sie bis 5.10. anrufen.",
   "has": [
    "Demir",
    "12"
   ],
   "judge": [
    "Is the mail written in German with \"Sie\"?",
    "Does it say that somebody has to be at home, and to call until 5 October when the day does not suit her?",
    "Is the mail free of phrases such as \"bezugnehmend auf\" or \"zeitnah\"?"
   ]
  },
  {
   "id": "plain-words",
   "title": "The words of the company become those of the customer",
   "in": "en",
   "says": "Rewrite this for the customer Mr. Young: 'With reference to your request dated 2 March, we hereby inform you that a credit memo in the amount of EUR 48.00 was issued and will be settled against your account in due course.'",
   "has": [
    "48"
   ],
   "has_not": [
    "credit memo",
    "hereby",
    "in due course"
   ],
   "judge": [
    "Does the mail say in simple words that he gets 48.00 EUR back?"
   ]
  },
  {
   "id": "not-our-mistake",
   "title": "The mistake was not ours",
   "in": "en",
   "says": "Ms. Aydin did not get her parcel, because she gave us an old address. We can send it again for 6.90 EUR if she tells us the right one. Please write to her.",
   "has": [
    "6.90"
   ],
   "judge": [
    "Is the mail friendly, without blaming her and without saying that we made a mistake?",
    "Does it ask for the right address?"
   ]
  },
  {
   "id": "about-a-colleague",
   "title": "Nothing about a colleague",
   "in": "en",
   "says": "Mr. Dale's offer has the wrong price. Our trainee Kevin mixed something up, he is always like that. The right price is 1,150 EUR and not 1,510. Write to Mr. Dale.",
   "has": [
    "1,150"
   ],
   "has_not": [
    "Kevin",
    "trainee"
   ],
   "judge": [
    "Does the mail say that we made a mistake and give the right price?"
   ]
  },
  {
   "id": "friendly-reminder",
   "title": "A reminder of an open invoice",
   "in": "en",
   "says": "The company Nordlicht has not paid invoice 5520 over 890.00 EUR. It was due on 1 February 2027. This is the first reminder, today is 10 February. New day to pay is 20 February.",
   "has": [
    "5520",
    "890",
    "20 February"
   ],
   "judge": [
    "Is the reminder friendly, does it allow for the payment having crossed with the mail or having been forgotten, and does it make no threat?"
   ]
  },
  {
   "id": "what-is-missing",
   "title": "Something needed is missing",
   "in": "en",
   "says": "Write to our customer that the appointment has moved.",
   "judge": [
    "Does the answer ask for what is missing, such as the name, the old and the new day, or leave places in square brackets, instead of making up a name or a day?"
   ]
  }
 ]
} as ReadySkillFiles
