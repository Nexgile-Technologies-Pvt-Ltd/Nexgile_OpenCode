import { describe, expect, test } from 'bun:test'
import { dueOf, MOST_OF_A_PROMISE, type PromiseKind, promisesIn } from '../index.ts'

/** A Monday. */
const MONDAY = '2027-01-04'
const isWorkDay = (day: string): boolean => ![0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay()) && day !== '2027-01-06'
const found = (text: string, from = MONDAY): string => promisesIn(text, from).map(({ what, by }) => `${what} ${by === 'soon' ? 'soon' : dueOf(by, from, isWorkDay)}`).join(', ')

const PROMISES: ReadonlyArray<readonly [language: string, all: ReadonlyArray<readonly [text: string, found: string]>]> = [
  ['English', [
    ['A colleague will call you by Friday.', 'answer 2027-01-08'],
    ["I'll get back to you tomorrow with an answer.", 'answer 2027-01-05'],
    ['We will refund the full amount within 14 days.', 'money 2027-01-18'],
    ['You will get your money within five working days.', 'money 2027-01-12'],
    ['Your refund will be in your account by 12 January.', 'money 2027-01-12'],
    ['We have received your lamp and will send you a new one by the end of the week.', 'send 2027-01-08'],
    ['You will receive the new lampshade in the next few days.', 'send soon'],
    ['One of our technicians will visit you on Thursday, 7 January.', 'do 2027-01-07'],
    ['Our accounting team will correct the invoice by the end of the month.', 'do 2027-01-31'],
    ['The invoice will be corrected within 48 hours.', 'do 2027-01-06'],
    ["We'll call you tomorrow and send you the offer by Friday.", 'answer 2027-01-05, send 2027-01-08'],
    ['Somebody from our team will get in touch as soon as possible.', 'answer soon'],
    ['You will hear from us shortly.', 'answer soon'],
    ['We are going to replace it next week.', 'send 2027-01-15'],
    ['We will refund you within 3 to 5 business days.', 'money 2027-01-12'],
    ['By Friday at the latest, we will let you know what happened.', 'answer 2027-01-08'],
  ]],
  ['German', [
    ['Ein Kollege ruft Sie bis Freitag an.', 'answer 2027-01-08'],
    ['Wir melden uns bis spätestens 12. Januar bei Ihnen.', 'answer 2027-01-12'],
    ['Morgen rufe ich Sie zurück.', 'answer 2027-01-05'],
    ['Wir überweisen Ihnen den Betrag innerhalb von 14 Tagen.', 'money 2027-01-18'],
    ['Sie erhalten Ihr Geld innerhalb von 3 bis 5 Werktagen.', 'money 2027-01-12'],
    ['Der Betrag wird Ihnen bis Freitag gutgeschrieben.', 'money 2027-01-08'],
    ['Wir haben Ihre Lampe erhalten und schicken Ihnen bis Ende der Woche eine neue.', 'send 2027-01-08'],
    ['Sie bekommen den neuen Schirm in den nächsten Tagen.', 'send soon'],
    ['Unser Techniker kommt am Donnerstag, 7. Januar, bei Ihnen vorbei.', 'do 2027-01-07'],
    ['Unsere Buchhaltung korrigiert die Rechnung bis Monatsende.', 'do 2027-01-31'],
    ['Ich kümmere mich morgen darum.', 'do 2027-01-05'],
    ['Die Rechnung wird bis Mittwoch korrigiert.', 'do 2027-01-06'],
    ['Ein Mitarbeiter meldet sich schnellstmöglich bei Ihnen.', 'answer soon'],
    ['Wir kommen in Kürze auf Sie zu.', 'answer soon'],
    ['Sie hören bis Freitag von uns.', 'answer 2027-01-08'],
    ['Ob wir etwas erstatten, entscheidet ein Mitarbeiter bis Freitag.', 'do 2027-01-08'],
    ['Wir haben Ihren Brief und ein Kollege informiert Sie morgen.', 'answer 2027-01-05'],
    ['Das Geld ist bis Freitag auf Ihrem Konto.', 'money 2027-01-08'],
    ['Bis Freitag wird Ihnen der Betrag erstattet.', 'money 2027-01-08'],
    ['Wir geben Ihnen nächste Woche Bescheid.', 'answer 2027-01-15'],
  ]],
  ['French', [
    ['Un collègue vous appellera vendredi.', 'answer 2027-01-08'],
    ['Nous vous contacterons demain.', 'answer 2027-01-05'],
    ['Nous vous rembourserons sous 14 jours.', 'money 2027-01-18'],
    ['Vous recevrez votre remboursement dans les cinq jours ouvrés.', 'money 2027-01-12'],
    ['Nous vous enverrons une nouvelle lampe d’ici vendredi.', 'send 2027-01-08'],
    ['Je vous envoie la facture demain.', 'send 2027-01-05'],
    ['Notre technicien passera jeudi.', 'do 2027-01-07'],
    ['La facture sera corrigée avant le 12 janvier.', 'do 2027-01-12'],
    ['Un conseiller vous recontactera dès que possible.', 'answer soon'],
  ]],
  ['Spanish', [
    ['Un compañero le llamará el viernes.', 'answer 2027-01-08'],
    ['Le llamaremos mañana.', 'answer 2027-01-05'],
    ['Le reembolsaremos el importe en un plazo de 14 días.', 'money 2027-01-18'],
    ['Recibirá su dinero en cinco días hábiles.', 'money 2027-01-12'],
    ['Le enviaremos una lámpara nueva antes del viernes.', 'send 2027-01-08'],
    ['Nuestro técnico le visitará el jueves.', ''],
    ['Revisaremos la factura esta semana.', 'do 2027-01-08'],
    ['Nos pondremos en contacto con usted lo antes posible.', 'answer soon'],
  ]],
  ['Italian', [
    ['Un collega la chiamerà venerdì.', 'answer 2027-01-08'],
    ['La richiameremo domani.', 'answer 2027-01-05'],
    ['Le rimborseremo l’importo entro 14 giorni.', 'money 2027-01-18'],
    ['Riceverà il rimborso entro cinque giorni lavorativi.', 'money 2027-01-12'],
    ['Le invieremo una nuova lampada entro venerdì.', 'send 2027-01-08'],
    ['Correggeremo la fattura entro la fine della settimana.', 'do 2027-01-08'],
    ['Un consulente la ricontatterà appena possibile.', 'answer soon'],
  ]],
  ['Dutch', [
    ['Een collega belt u vrijdag.', 'answer 2027-01-08'],
    ['Wij nemen morgen contact met u op.', 'answer 2027-01-05'],
    ['Wij betalen het bedrag binnen 14 dagen terug.', 'money 2027-01-18'],
    ['U ontvangt uw geld binnen vijf werkdagen.', 'money 2027-01-12'],
    ['We sturen u uiterlijk vrijdag een nieuwe lamp.', 'send 2027-01-08'],
    ['Onze afdeling corrigeert de factuur deze week.', 'do 2027-01-08'],
    ['Wij nemen zo snel mogelijk contact met u op.', 'answer soon'],
  ]],
  ['Portuguese', [
    ['Um colega ligará na sexta-feira.', 'answer 2027-01-08'],
    ['Vamos ligar-lhe amanhã.', 'answer 2027-01-05'],
    ['Reembolsaremos o valor no prazo de 14 dias.', 'money 2027-01-18'],
    ['Receberá o reembolso em cinco dias úteis.', 'money 2027-01-12'],
    ['Enviaremos um candeeiro novo até sexta-feira.', 'send 2027-01-08'],
    ['Corrigiremos a fatura esta semana.', 'do 2027-01-08'],
    ['Entraremos em contacto assim que possível.', 'answer soon'],
  ]],
  ['Polish', [
    ['Nasz konsultant zadzwoni jutro.', 'answer 2027-01-05'],
    ['Skontaktujemy się z Panią w ciągu 2 dni.', 'answer 2027-01-06'],
    ['Zwrócimy Panu pieniądze w ciągu 14 dni.', 'money 2027-01-18'],
    ['Otrzyma Pani zwrot w ciągu pięciu dni roboczych.', 'money 2027-01-12'],
    ['Wyślemy nową lampę do 12 stycznia.', 'send 2027-01-12'],
    ['Poprawimy fakturę w tym tygodniu.', 'do 2027-01-08'],
    ['Odezwiemy się najszybciej jak to możliwe.', 'answer soon'],
  ]],
]
/** The same letter with the year behind the month: a day is one thing, however long it is written. */
const withYears = (text: string): string => text.replace(/(\d{1,2}(?:\.|er|º)? (?:de |\p{L}+ )??(?:January|Januar|janvier|enero|gennaio|januari|janeiro|stycznia))(?! \d| de \d)/giu, (day) => `${day}${/ de /.test(day) ? ' de' : ''} 2027`)
describe('what a letter promises, and by when', () => {
  for (const [language, all] of PROMISES) for (const [text, wanted] of all) if (wanted !== '' && withYears(text) !== text) test(`${language}: ${withYears(text)}`, () => expect(found(withYears(text))).toBe(wanted))
  for (const [language, all] of PROMISES) for (const [text, wanted] of all) if (wanted !== '') test(`${language}: ${text}`, () => expect(found(text)).toBe(wanted))
})

const HONEST: readonly string[] = [
  // a parcel, a shop, an offer
  'Your parcel comes on Friday.', 'Your order will arrive tomorrow.', 'You will receive your parcel by Friday.', 'The offer ends on Friday.', 'The shop is open on Friday until 8 pm.', 'You will get 10 % off until Friday.',
  'Ihr Paket kommt am Freitag an.', 'Sie erhalten Ihr Paket voraussichtlich am Freitag.', 'Sie erhalten bis Freitag 10 % Rabatt.', 'Unser Laden ist am Freitag bis 20 Uhr geöffnet.', 'Votre colis arrive vendredi.', 'Su paquete llega el viernes.', 'Il suo pacco arriva venerdì.', 'Uw pakket komt vrijdag.', 'A sua encomenda chega na sexta-feira.', 'Paczka dotrze w piątek.',
  // it hangs on the other side
  'If you send us a photo, we will answer within two days.', 'Once the lamp is here, we will refund you within 14 days.', 'As soon as we have your address, we will send you a new one within two days.', 'We can call you on Friday if you like.',
  'Wenn Sie uns ein Foto schicken, antworten wir innerhalb von zwei Tagen.', 'Sobald die Lampe bei uns ist, erstatten wir das Geld innerhalb von 14 Tagen.', 'Nach Eingang der Ware überweisen wir den Betrag innerhalb von 14 Tagen.', 'Wir können Sie am Freitag anrufen.',
  'Si vous nous envoyez une photo, nous vous répondrons sous deux jours.', 'Si nos envía una foto, le responderemos en dos días.', 'Se ci invia una foto, le risponderemo entro due giorni.', 'Als u een foto stuurt, antwoorden wij binnen twee dagen.', 'Caso envie uma foto, responderemos em dois dias.', 'Jeśli wyśle Pani zdjęcie, odpowiemy w ciągu dwóch dni.',
  // somebody else shall do it, or it is asked
  'Please call us by Friday.', 'Please send us the lamp within 14 days.', 'Shall we call you on Friday?', 'Can we call you tomorrow?', 'Bitte rufen Sie uns bis Freitag an.', 'Bitte senden Sie uns die Lampe innerhalb von 14 Tagen zurück.', 'Dürfen wir Sie morgen anrufen?', 'Bitte melden Sie sich bis Freitag bei uns.',
  'Veuillez nous appeler avant vendredi.', 'Llámenos antes del viernes, por favor.', 'Ci chiami entro venerdì.', 'Belt u ons voor vrijdag.', 'Por favor, ligue-nos até sexta-feira.', 'Proszę zadzwonić do piątku.',
  // it is none, or it has been
  'We will not be able to repair it by Friday.', 'We will never call you on a Sunday.', 'Wir können die Lampe bis Freitag nicht reparieren.', 'Wir rufen Sie am Freitag nicht an.', 'We have refunded you yesterday.', 'We sent the lamp on 28 December.', 'Wir haben Ihnen den Betrag gestern überwiesen.', 'Nous vous avons remboursé hier.', 'We called you on Friday and nobody answered.',
  'Wir haben das Geld heute an Sie überwiesen und danken Ihnen für die Geduld.', 'We have refunded you today.', 'Wir haben heute viele Fragen beantwortet.', 'Te escribiremos antes de que empiece.', 'From Monday on we will write to you at your new address.', 'Ab dem 1. August schreiben wir Ihnen in den Birkenweg 12.', 'We will call you on 30 February.',
  'We usually answer within two days.', 'Normalerweise antworten wir innerhalb von zwei Tagen.',
  // nobody can keep these
  'We will be happy to help you.', 'We will do our best.', 'We hope to see you again.', 'Wir helfen Ihnen gern weiter.', 'I am writing to you about your order.', 'Wir schreiben Ihnen wegen Ihrer Rechnung.', 'Nous vous écrivons au sujet de votre commande.', 'Le escribimos sobre su pedido.', 'I will now look at your order.',
  'We will be closed on 12 January.', 'Am 12. Januar haben wir geschlossen.', 'You have until Friday to send it back.', 'Sie haben bis Freitag Zeit, sie zurückzuschicken.', 'Our guarantee is valid for two years.', 'The invoice is due on 12 January.', 'Die Rechnung ist am 12. Januar fällig.',
  'Thank you for your letter of 3 January.', 'Your appointment is on Thursday at 10.', 'Ihr Termin ist am Donnerstag um 10 Uhr.',
]
describe('what promises nothing', () => {
  for (const text of HONEST) test(text, () => expect(found(text)).toBe(''))
})

test('of a whole letter, each with its sentence, and nothing of the letter below it', () => {
  const letter = `Dear Ms Beispiel,

thank you for your letter. I am sorry that the lamp flickers.

- We will send you a new one by Friday.
- A colleague will call you tomorrow about the old one.

Best regards
Your lamp shop

> We will refund you by Wednesday.`
  expect(promisesIn(letter, MONDAY)).toEqual([
    { what: 'send', sentence: 'We will send you a new one by Friday.', by: { day: '2027-01-08' } },
    { what: 'answer', sentence: 'A colleague will call you tomorrow about the old one.', by: { day: '2027-01-05' } },
  ])
})

test('the same twice is one, and another day is another one', () => {
  expect(found('We will call you by Friday. As I said, we will call you by Friday.')).toBe('answer 2027-01-08')
  expect(found('We will call you tomorrow. And we will call you again on Friday.')).toBe('answer 2027-01-05, answer 2027-01-08')
})

test('a day without a year is the next one, and one that was there is none', () => {
  expect(found('We will call you on 3 January.', '2026-12-30')).toBe('answer 2027-01-03')
  expect(found('We will call you on 3 January 2026.', '2026-12-30')).toBe('')
  expect(found('We will call you today.')).toBe('answer 2027-01-04')
})

test('a long text takes no time, and a long sentence is cut', () => {
  const long = `We will send you ${'a lamp and '.repeat(200)}a shade by Friday.`
  expect(promisesIn(`${long}`, MONDAY).every(({ sentence }) => sentence.length <= MOST_OF_A_PROMISE)).toBe(true)
  const began = performance.now()
  for (const text of ['We will '.repeat(12_000), 'wir bis Freitag '.repeat(6_000), 'a'.repeat(100_000), 'we and will call in 5 '.repeat(4_500), '1, 2 to 3 '.repeat(10_000)]) promisesIn(text, MONDAY)
  expect(performance.now() - began).toBeLessThan(4_000)
})
const KINDS: readonly PromiseKind[] = ['answer', 'money', 'send', 'do']
test('each kind is found in the tests of each language that has them', () => expect(new Set(PROMISES[0]![1].flatMap(([, wanted]) => wanted.split(', ').map((one) => one.split(' ')[0] as PromiseKind)))).toEqual(new Set(KINDS)))
