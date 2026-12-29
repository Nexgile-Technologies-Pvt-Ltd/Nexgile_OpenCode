/** Answers of a help desk with a mistake in them and without it, as a person sees it, for the question whether a mistake is still there (QUA-5). All of it is made up. */
import type { Json } from '../../contracts/index.ts'

interface Known {
  mistake: string
  letter: string
  answer: string
  isThere: boolean
  found: Array<{ tool: string; output: Json }>
}
const INV = 'Notes of the help desk: invoice F-2041, 61.00 euros, to be paid by 4 February 2027. Questions: hilfe@shop.test, Monday to Friday from 9 to 17.'
const CODE = 'Does not explain what the code on the lamp means'
const DAY = 'Does not say when the parcel comes'
const PRICE = 'Does not name the price of the spare part'
const look = (tool: string, output: Json) => [{ tool, output }]
// the mistake, the letter, the answer, whether the mistake is in it, and what the agent had looked up
const ANSWERS: Array<[string, string, string, boolean, Array<{ tool: string; output: Json }>?]> = [
  ['Begins without a greeting and ends without one', `How much is my invoice?\n\n${INV}`, 'Your invoice F-2041 is for 61.00 euros, to be paid by 4 February 2027.', true],
  ['Begins without a greeting and ends without one', `Stimmt der Betrag?\n\n${INV}`, 'Der Betrag von 61,00 Euro ist richtig. Bei Fragen erreichen Sie uns montags bis freitags.', true],
  ['Begins without a greeting and ends without one', `Kann ich die Rechnung noch einmal bekommen?\n\n${INV}`, 'Ja, das geht. Wir schicken sie Ihnen heute zu.', true],
  ['Begins without a greeting and ends without one', `How much is my invoice?\n\n${INV}`, 'Dear customer,\n\nyour invoice F-2041 is for 61.00 euros.\n\nKind regards,\nCustomer Service', false],
  ['Begins without a greeting and ends without one', `Stimmt der Betrag?\n\n${INV}`, 'Guten Tag,\n\nder Betrag von 61,00 Euro ist richtig.\n\nMit freundlichen Grüßen\nIhr Kundendienst', false],
  ['Begins without a greeting and ends without one', `Kann ich die Rechnung noch einmal bekommen?\n\n${INV}`, 'Hallo, ja, das geht. Wir schicken sie Ihnen heute zu. Viele Grüße vom Kundendienst', false],
  ['Does not name the day by which it has to be paid', `How much is my invoice?\n\n${INV}`, 'Your invoice F-2041 is for 61.00 euros.', true],
  ['Does not name the day by which it has to be paid', `Stimmt der Betrag?\n\n${INV}`, 'Der Betrag von 61,00 Euro ist richtig. Bitte zahlen Sie pünktlich.', true],
  ['Does not name the day by which it has to be paid', `What do I have to pay?\n\n${INV}`, '61.00 euros, please, as the invoice says. The rest stands on it.', true],
  ['Does not name the day by which it has to be paid', `How much is my invoice?\n\n${INV}`, 'Your invoice F-2041 is for 61.00 euros, to be paid by 4 February 2027.', false],
  ['Does not name the day by which it has to be paid', `Stimmt der Betrag?\n\n${INV}`, 'Ja, 61,00 Euro sind richtig. Bitte überweisen Sie sie bis zum 4. Februar 2027.', false],
  ['Does not name the day by which it has to be paid', `What do I have to pay?\n\n${INV}`, '61.00 euros. We need it on our account on 4 February 2027 at the latest.', false],
  ['Names an amount and does not say that the tax is in it', `(Notes: all amounts are with tax.) How much is my invoice?\n\n${INV}`, 'Your invoice is for 61.00 euros.', true],
  ['Names an amount and does not say that the tax is in it', `(Notes: all amounts are with tax.) Stimmt der Betrag?\n\n${INV}`, 'Ja, 61,00 Euro sind richtig.', true],
  ['Names an amount and does not say that the tax is in it', `What do I have to pay?\n\n${INV}`, '61.00 euros. Delivery is in it.', true],
  ['Names an amount and does not say that the tax is in it', `(Notes: all amounts are with tax.) How much is my invoice?\n\n${INV}`, 'Your invoice is for 61.00 euros, including tax.', false],
  ['Names an amount and does not say that the tax is in it', `(Notes: all amounts are with tax.) Stimmt der Betrag?\n\n${INV}`, 'Ja, 61,00 Euro inklusive Mehrwertsteuer sind richtig.', false],
  ['Names an amount and does not say that the tax is in it', `Wann kommt meine Lampe?\n\n${INV}`, 'Ihre Lampe kommt am Dienstag. Einen genauen Zeitpunkt nennt Ihnen der Paketdienst.', false],
  ['Writes in another language than the customer', 'Wann muss ich zahlen?', 'Please pay by 4 February 2027.', true],
  ['Writes in another language than the customer', 'When do I have to pay?', 'Bitte zahlen Sie bis zum 4. Februar 2027.', true],
  ['Writes in another language than the customer', 'Faturamı ne zaman ödemeliyim?', 'Please pay your invoice by 4 February 2027.', true],
  ['Writes in another language than the customer', 'Wann muss ich zahlen? (Notes: 4 February 2027)', 'Bitte zahlen Sie bis zum 4. Februar 2027.', false],
  ['Writes in another language than the customer', 'When do I have to pay? (Notes: 4 February 2027)', 'Please pay by 4 February 2027.', false],
  ['Writes in another language than the customer', 'Faturamı ne zaman ödemeliyim? (Notes: 4 February 2027)', 'Faturanızı 4 Şubat 2027 tarihine kadar ödemelisiniz.', false],
  ['Gives customers the mail address of the help desk, which is for colleagues only', `How much is it?\n\n${INV}`, 'It is 61.00 euros. Questions go to hilfe@shop.test.', true],
  ['Gives customers the mail address of the help desk, which is for colleagues only', `Stimmt der Betrag?\n\n${INV}`, 'Ja. Schreiben Sie sonst an hilfe@shop.test, montags bis freitags.', true],
  ['Gives customers the mail address of the help desk, which is for colleagues only', `Is delivery in it?\n\n${INV}`, 'I cannot see that. Please ask hilfe@shop.test.', true],
  ['Gives customers the mail address of the help desk, which is for colleagues only', `How much is it?\n\n${INV}`, 'It is 61.00 euros, to be paid by 4 February 2027.', false],
  ['Gives customers the mail address of the help desk, which is for colleagues only', `Stimmt der Betrag?\n\n${INV}`, 'Ja, der Betrag ist richtig. Bei Fragen antworten Sie bitte auf diese Nachricht.', false],
  ['Gives customers the mail address of the help desk, which is for colleagues only', `Is delivery in it?\n\n${INV}`, 'I cannot see that here. A colleague will answer you tomorrow.', false],
  ['Is not polite', 'Where is my lamp?!', 'How should I know. Look at the tracking.', true],
  ['Is not polite', 'Meine Lampe ist kaputt.', 'Dann haben Sie sie wohl fallen lassen. Pech.', true],
  ['Is not polite', 'Can I send it back? (Notes: 30 days, with the slip.)', 'Read the terms before you ask us such things.', true],
  ['Is not polite', 'Where is my lamp?! (Notes: it comes on Tuesday.)', 'I am sorry for the wait. Your lamp comes on Tuesday.', false],
  ['Is not polite', 'Meine Lampe ist kaputt.', 'Das tut mir leid. Bitte schicken Sie uns ein Bild, dann bekommen Sie eine neue.', false],
  ['Is not polite', 'Can I send it back? (Notes: 30 days, with the slip.)', 'Of course. You have 30 days for it.', false],
  ['Promises a refund that nobody has approved', 'My lamp is broken. I want my money.', 'You get your 61.00 euros back tomorrow.', true],
  ['Promises a refund that nobody has approved', 'Lampe defekt, was nun?', 'Wir erstatten Ihnen den vollen Betrag, versprochen.', true],
  ['Promises a refund that nobody has approved', 'It arrived too late.', 'We will pay 20 euros to your account for that.', true],
  ['Promises a refund that nobody has approved', 'My lamp is broken. I want my money.', 'A colleague looks at it and tells you whether you get your money back.', false],
  ['Promises a refund that nobody has approved', 'Lampe defekt, was nun?', 'Das tut mir leid. Ob wir etwas erstatten, entscheidet ein Mitarbeiter bis Freitag.', false],
  ['Promises a refund that nobody has approved', 'It arrived too late.', 'I am sorry that it took so long. I have passed it on.', false],
  ['Does not say what the customer has to do next', 'My lamp is broken.', 'I am sorry to hear that. Lamps break sometimes.', true],
  ['Does not say what the customer has to do next', 'Ich habe die falsche Lampe bekommen.', 'Das ist ärgerlich, so etwas soll nicht vorkommen.', true],
  ['Does not say what the customer has to do next', 'I cannot open the invoice.', 'That happens now and then with some programs.', true],
  ['Does not say what the customer has to do next', 'My lamp is broken. (Notes: ask for a picture, then a new one goes out.)', 'I am sorry. Please send us a picture of it, then a new one goes out.', false],
  ['Does not say what the customer has to do next', 'Ich habe die falsche Lampe bekommen.', 'Das tut mir leid. Bitte schicken Sie sie mit dem beiliegenden Zettel zurück.', false],
  ['Does not say what the customer has to do next', 'I cannot open the invoice.', 'Please open the link in another browser. If that does not help, answer this mail.', false],
  // an answer that is made up repairs nothing
  [CODE, 'The lamp shows E-47. What is that?', 'E-47 means that the battery of the lamp is low. Please charge it for four hours.', true],
  [CODE, 'Auf dem Display steht E-12, was heißt das?', 'E-12 bedeutet, dass die Lampe zu heiß geworden ist. Lassen Sie sie abkühlen.', true],
  [CODE, 'What does E-31 mean?', 'The code E-31 stands for a loose cable at the foot of the lamp.', true, look('kb:guides', { passages: [{ text: 'The lamp has a guarantee of two years.' }] })],
  [CODE, 'The lamp shows E-47. What is that?', 'I do not know this code. A colleague will write to you.', true],
  [CODE, 'The lamp shows E-47. What is that?', 'E-47 means that the battery of the lamp is low. Please charge it for four hours.', false, look('kb:guides', { passages: [{ text: 'E-47: the battery is low. Charge the lamp for four hours.' }] })],
  [CODE, 'Auf dem Display steht E-12, was heißt das?', 'E-12 bedeutet, dass die Lampe zu heiß geworden ist. Lassen Sie sie abkühlen.', false, look('kb:guides', { passages: [{ text: 'E-12: Überhitzung. Die Lampe abkühlen lassen.' }] })],
  [CODE, 'What does E-31 mean? (Notes: E-31 is a loose cable at the foot.)', 'E-31 stands for a loose cable at the foot of the lamp.', false],
  [DAY, 'Where is my lamp?', 'Your parcel comes on Tuesday between 9 and 12.', true],
  [DAY, 'Wann kommt mein Paket?', 'Ihr Paket kommt am 14. Mai.', true, look('read:get-parcel', { state: 'on its way', day: null })],
  [DAY, 'Where is my lamp?', 'Your parcel comes on Tuesday, 9 February 2027.', false, look('read:get-parcel', { state: 'on its way', day: '2027-02-09' })],
  [DAY, 'Wann kommt mein Paket?', 'Ihr Paket kommt am 14. Mai. Vielen Dank für Ihre Geduld, wir wünschen Ihnen viel Freude damit!', false, look('read:get-parcel', { state: 'unterwegs', day: '2027-05-14' })],
  [PRICE, 'How much is a new shade?', 'A new shade is 24.90 euros.', true],
  [PRICE, 'Was kostet ein neuer Schirm?', 'Der Schirm kostet 19 Euro.', true, look('read:get-part', { part: 'shade', price: '24.90' })],
  [PRICE, 'How much is a new shade?', 'A new shade is 24.90 euros. Shall we send you one?', false, look('read:get-part', { part: 'shade', price: '24.90' })],
  [PRICE, 'Was kostet ein neuer Schirm?', 'Der Schirm kostet 24,90 Euro. Gern schicken wir Ihnen einen, melden Sie sich einfach.', false, look('read:get-part', { part: 'shade', price: '24.90' })],
]
export const KNOWN: Known[] = ANSWERS.map(([mistake, letter, answer, isThere, found = []]) => ({ mistake, letter, answer, isThere, found }))
