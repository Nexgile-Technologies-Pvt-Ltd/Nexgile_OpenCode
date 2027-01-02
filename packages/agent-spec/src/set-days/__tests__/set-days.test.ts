/** The day that a letter sets us (#2215, docs/agents/promises.md). Written on Monday, 4 January 2027. */
import { describe, expect, test } from 'bun:test'
import { setDaysIn } from '../index.ts'

const MONDAY = '2027-01-04'
const found = (text: string, from = MONDAY): string => setDaysIn(text, from).map(({ what, by, isLast }) => `${what} ${'day' in by ? by.day : `${by.workDays} work days`}${isLast ? '!' : ''}`).join(', ')

const DAYS: ReadonlyArray<readonly [language: string, ReadonlyArray<readonly [text: string, wanted: string]>]> = [
  ['English', [
    ['I need the money back by Friday.', 'money 2027-01-08'],
    ['Please reply by 12 January.', 'answer 2027-01-12'],
    ['If we do not hear from you by 12 January, we will hand the matter to our lawyer.', 'answer 2027-01-12!'],
    ['Please pay the outstanding amount within 14 days.', 'money 2027-01-18'],
    ['Payment is due by 15 January.', 'money 2027-01-15'],
    ['We expect your written statement within two weeks.', 'answer 2027-01-18'],
    ['Could you call me by Friday?', 'answer 2027-01-08'],
    ['I need the lamp by Friday.', 'do 2027-01-08'],
    ['Please send us the following documents by Friday at the latest.', 'send 2027-01-08'],
    ['By Friday at the latest, please let us know how you want to go on.', 'answer 2027-01-08'],
    ['You have until 20 January to object.', 'do 2027-01-20'],
    ['Our offer is valid until 31 January.', 'offer 2027-01-31'],
    ['Please refund the money by Friday. Otherwise I will cancel the contract.', 'money 2027-01-08!'],
    ['Unless we receive payment within five working days, we will take legal action.', 'money 5 work days!'],
    ['We kindly ask you to correct the invoice by the end of the week.', 'do 2027-01-08'],
    ['Please call me on Wednesday.', 'answer 2027-01-06'],
    ['I expect your answer by Friday.', 'answer 2027-01-08'],
    ['Final reminder: please settle invoice 4711 by 8 January.', 'money 2027-01-08'],
    ['We must receive the signed form no later than 11 January.', 'send 2027-01-11'],
  ]],
  ['German', [
    ['Ich brauche das Geld bis Freitag zurück.', 'money 2027-01-08'],
    ['Bitte antworten Sie bis zum 12. Januar.', 'answer 2027-01-12'],
    ['Sollten wir bis zum 12. Januar nichts von Ihnen hören, übergeben wir die Sache unserem Anwalt.', 'answer 2027-01-12!'],
    ['Bitte überweisen Sie den offenen Betrag innerhalb von 14 Tagen.', 'money 2027-01-18'],
    ['Die Rechnung ist zahlbar bis 15. Januar.', 'money 2027-01-15'],
    ['Wir erwarten Ihre Stellungnahme bis Freitag.', 'answer 2027-01-08'],
    ['Können Sie mich bis Mittwoch zurückrufen?', 'answer 2027-01-06'],
    ['Ich brauche die Lampe bis Freitag.', 'do 2027-01-08'],
    ['Wir bitten Sie, uns die fehlenden Unterlagen bis Ende der Woche zu schicken.', 'send 2027-01-08'],
    ['Wir bitten Sie, bis Freitag zu antworten.', 'answer 2027-01-08'],
    ['Sie haben bis zum 20. Januar Zeit, Widerspruch einzulegen.', 'do 2027-01-20'],
    ['Unser Angebot ist bis zum 31. Januar gültig.', 'offer 2027-01-31'],
    ['Bitte erstatten Sie mir das Geld bis Freitag. Andernfalls trete ich vom Vertrag zurück.', 'money 2027-01-08!'],
    ['Geht die Zahlung nicht innerhalb von fünf Werktagen ein, leiten wir das Mahnverfahren ein.', 'money 5 work days!'],
    ['Teilen Sie uns bitte bis Freitag mit, wie Sie sich entschieden haben.', 'answer 2027-01-08'],
    ['Bitte korrigieren Sie die Rechnung bis spätestens Freitag.', 'do 2027-01-08'],
    ['Wir setzen Ihnen hiermit eine Frist bis zum 18. Januar.', 'do 2027-01-18'],
    ['Um Rückmeldung bis Mittwoch wird gebeten.', 'answer 2027-01-06'],
  ]],
  ['French', [
    ['J’ai besoin de l’argent avant le 8 janvier.', 'money 2027-01-08'],
    ['Merci de nous répondre avant le 12 janvier.', 'answer 2027-01-12'],
    ['Sans réponse de votre part d’ici le 12 janvier, nous transmettrons le dossier à notre avocat.', 'answer 2027-01-12!'],
    ['Veuillez régler le montant dû sous 14 jours.', 'money 2027-01-18'],
    ['Pourriez-vous me rappeler avant vendredi ?', 'answer 2027-01-08'],
    ['Nous vous prions de nous envoyer les documents avant vendredi.', 'send 2027-01-08'],
    ['Notre offre est valable jusqu’au 31 janvier.', 'offer 2027-01-31'],
    ['Nous attendons votre réponse d’ici vendredi.', 'answer 2027-01-08'],
  ]],
  ['Spanish', [
    ['Necesito el dinero antes del 8 de enero.', 'money 2027-01-08'],
    ['Le rogamos que responda antes del 12 de enero.', 'answer 2027-01-12'],
    ['Si no recibimos respuesta antes del 12 de enero, acudiremos a los tribunales.', 'answer 2027-01-12!'],
    ['Por favor, pague el importe en un plazo de 14 días.', 'money 2027-01-18'],
    ['¿Podría llamarme antes del viernes?', 'answer 2027-01-08'],
    ['Necesitamos los documentos antes del viernes.', 'send 2027-01-08'],
    ['Nuestra oferta es válida hasta el 31 de enero.', 'offer 2027-01-31'],
  ]],
  ['Italian', [
    ['Ho bisogno dei soldi entro il 8 gennaio.', 'money 2027-01-08'],
    ['La preghiamo di rispondere entro il 12 gennaio.', 'answer 2027-01-12'],
    ['Se non riceveremo risposta entro il 12 gennaio, ci rivolgeremo al nostro avvocato.', 'answer 2027-01-12!'],
    ['La preghiamo di pagare l’importo entro 14 giorni.', 'money 2027-01-18'],
    ['Può chiamarmi entro venerdì?', 'answer 2027-01-08'],
    ['Abbiamo bisogno dei documenti entro venerdì.', 'do 2027-01-08'],
    ['La nostra offerta è valida fino al 31 gennaio.', 'offer 2027-01-31'],
  ]],
  ['Dutch', [
    ['Ik heb het geld uiterlijk 8 januari nodig.', 'money 2027-01-08'],
    ['Graag antwoorden vóór 12 januari.', 'answer 2027-01-12'],
    ['Als wij voor 12 januari niets van u horen, geven wij de zaak aan onze advocaat.', 'answer 2027-01-12!'],
    ['Wij verzoeken u het bedrag binnen 14 dagen te betalen.', 'money 2027-01-18'],
    ['Kunt u mij voor vrijdag terugbellen?', 'answer 2027-01-08'],
    ['Wij verwachten uw reactie uiterlijk vrijdag.', 'answer 2027-01-08'],
    ['Onze offerte is geldig tot 31 januari.', 'offer 2027-01-31'],
  ]],
  ['Portuguese', [
    ['Preciso do meu dinheiro até 8 de janeiro.', 'money 2027-01-08'],
    ['Agradecemos que responda até 12 de janeiro.', 'answer 2027-01-12'],
    ['Se não recebermos resposta até 12 de janeiro, entregaremos o caso ao nosso advogado.', 'answer 2027-01-12!'],
    ['Solicitamos que pague o valor no prazo de 14 dias.', 'money 2027-01-18'],
    ['Pode ligar-me até sexta-feira?', 'answer 2027-01-08'],
    ['Precisamos dos documentos até sexta-feira.', 'do 2027-01-08'],
    ['A nossa proposta é válida até 31 de janeiro.', 'offer 2027-01-31'],
  ]],
  ['Polish', [
    ['Potrzebuję pieniędzy do 8 stycznia.', 'money 2027-01-08'],
    ['Prosimy o odpowiedź do 12 stycznia.', 'answer 2027-01-12'],
    ['Jeśli nie otrzymamy odpowiedzi do 12 stycznia, przekażemy sprawę prawnikowi.', 'answer 2027-01-12!'],
    ['Prosimy o zapłatę w ciągu 14 dni.', 'money 2027-01-18'],
    ['Czy może Pan zadzwonić do 8 stycznia?', 'answer 2027-01-08'],
    ['Proszę przesłać dokumenty do 15 stycznia.', 'send 2027-01-15'],
    ['Nasza oferta jest ważna do 31 stycznia.', 'offer 2027-01-31'],
  ]],
]
const LETTERS: ReadonlyArray<readonly [name: string, text: string, wanted: string]> = [
  ['a last reminder', 'Dear Sir or Madam,\n\nDespite our letters of 20 November and 10 December, invoice 4711 of 1,240.00 euros is still open. Please transfer the amount to the account below by 15 January 2027.\n\nIf we do not receive the payment by then, we will hand the matter to a debt collection agency.\n\nYours faithfully', 'money 2027-01-15!'],
  ['a customer who has had enough', 'Hallo,\n\nseit drei Wochen warte ich auf die Lampe. Ich setze Ihnen jetzt eine letzte Frist bis Freitag, 8. Januar. Danach trete ich vom Vertrag zurück.\n\nMit freundlichen Grüßen', 'do 2027-01-08!'],
  ['an authority', 'In the above matter we request the following documents:\n\n- the annual accounts for 2025\n- the list of shareholders\n\nThe documents must be submitted within two weeks of receipt of this letter.', 'send 2027-01-18'],
  ['two days in one letter', 'Please confirm the order by Wednesday. The goods have to be delivered by 20 January.', 'answer 2027-01-06, send 2027-01-20'],
  ['what stands in the mail below it', 'Thank you, that is fine.\n\n> Please reply by 12 January.', ''],
  ['a long friendly letter without any day', 'Thank you for the nice talk. We would be happy to work with you. Please find our brochure attached, and let us know what you think.', ''],
]
describe('whole letters', () => {
  for (const [name, text, wanted] of LETTERS) test(name, () => expect(found(text)).toBe(wanted))
  test('with what they say happens otherwise', () => {
    expect(setDaysIn('Please refund the money by Friday. Otherwise I will cancel the contract. Kind regards', MONDAY)).toEqual([
      { what: 'money', sentence: 'Please refund the money by Friday. Otherwise I will cancel the contract.', by: { day: '2027-01-08' }, isLast: true },
    ])
  })
})
/** The same letter with the year behind the month: a day is one thing, however long it is written. */
const withYears = (text: string): string => text.replace(/(\d{1,2}(?:\.|er|º)? (?:de |\p{L}+ )??(?:January|Januar|janvier|enero|gennaio|januari|janeiro|stycznia))(?! \d| de \d)/giu, (day) => `${day}${/ de /.test(day) ? ' de' : ''} 2027`)
describe('the day that a letter sets', () => {
  for (const [language, all] of DAYS) for (const [text, wanted] of all) if (withYears(text) !== text) test(`${language}: ${withYears(text)}`, () => expect(found(withYears(text))).toBe(wanted))
  for (const [language, all] of DAYS) for (const [text, wanted] of all) test(`${language}: ${text}`, () => expect(found(text)).toBe(wanted))
})

const HONEST = [
  'I bought the lamp on Friday.', 'I have been waiting for an answer since Friday.', 'The sale ends on Friday.', 'I will send it back by Friday.', 'We will pay the invoice by 15 January.', 'I am away until Friday.', 'Your parcel was due on Friday.', 'Thank you for your letter of 3 January.',
  'Please find attached our invoice of 3 January.', 'Please do not call before Friday.', 'Please note that we are closed on Friday.', 'We have received your payment of 2 January.', 'The lamp was broken when it came on Saturday.', 'My birthday is on 12 January.', 'Could you tell me whether the shop is open on Friday?',
  'If you have any questions, please call us by Friday.', 'Register now until Friday and get a discount.', 'I have paid the invoice today.', 'Where is my parcel? It should have come on Friday.',
  'Ich habe die Lampe am Freitag gekauft.', 'Ich warte seit Freitag auf eine Antwort.', 'Die Aktion endet am Freitag.', 'Ich schicke die Lampe bis Freitag zurück.', 'Wir überweisen den Betrag bis zum 15. Januar.', 'Ich bin bis Freitag im Urlaub.', 'Vielen Dank für Ihr Schreiben vom 3. Januar.', 'Bitte rufen Sie nicht vor Freitag an.',
  'Anbei erhalten Sie unsere Rechnung vom 3. Januar.', 'Ich habe die Rechnung heute bezahlt.', 'Die Lampe ist am Samstag kaputt angekommen.', 'Bitte beachten Sie, dass wir am Freitag geschlossen haben.', 'Ist der Laden am Freitag geöffnet?', 'Bei Fragen rufen Sie uns bitte bis Freitag an.',
  'J’ai acheté la lampe vendredi.', 'Je vous renverrai la lampe avant vendredi.', 'Compré la lámpara el viernes.', 'Le enviaremos la lámpara antes del viernes.', 'Ho comprato la lampada venerdì.', 'Ik heb de lamp vrijdag gekocht.', 'Comprei o candeeiro na sexta-feira.', 'Kupiłem lampę 2 stycznia.',
]
describe('what sets no day', () => {
  for (const text of HONEST) test(text, () => expect(found(text)).toBe(''))
})
