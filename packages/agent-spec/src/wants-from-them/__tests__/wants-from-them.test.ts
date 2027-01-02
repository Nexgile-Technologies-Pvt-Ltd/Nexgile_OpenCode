import { describe, expect, test } from 'bun:test'
import { type WantsFromThem, wantedByName, wantsFromThem } from '../index.ts'

const ON = '2027-01-05'
const kinds = (...texts: string[]): WantsFromThem[] => wantsFromThem(texts, ON).map(({ what }) => what)

describe('a letter that wants something from its reader', () => {
  const ASKS: ReadonlyArray<[WantsFromThem, string]> = [
    ['money', 'This is a friendly reminder that invoice R-2211 over 149.70 EUR is still open.'],
    ['money', 'We have not received your payment for invoice R-2211 yet.'],
    ['money', 'Your account has an outstanding balance of 149.70 EUR.'],
    ['money', 'Your invoice has not been paid.'],
    ['money', 'If you have already paid, please disregard this message.'],
    ['money', 'We would like to remind you to pay the second instalment.'],
    ['money', 'Payment reminder: invoice R-2211'],
    ['money', 'wir möchten Sie an die Zahlung der Rechnung R-2211 erinnern, oder erinnern Sie an die offene Rechnung R-2211.'],
    ['money', 'Leider haben wir noch keine Zahlung von Ihnen erhalten.'],
    ['money', 'Die Rechnung R-2211 ist noch offen.'],
    ['money', 'Sollten Sie bereits gezahlt haben, betrachten Sie dieses Schreiben als gegenstandslos.'],
    ['money', '2. Mahnung zur Rechnung R-2211'],
    ['money', 'Votre facture R-2211 reste impayée à ce jour.'],
    ['money', 'Nous n’avons pas encore reçu votre paiement.'],
    ['money', 'Su factura R-2211 está vencida desde el 20 de diciembre.'],
    ['money', 'La fattura R-2211 risulta ancora da pagare.'],
    ['money', 'De factuur R-2211 is nog niet betaald.'],
    ['money', 'A fatura R-2211 está em atraso.'],
    ['money', 'Faktura R-2211 nie została zapłacona.'],
    ['money', 'La factura R-2211 no está pagada.'],
    ['money', 'A fatura R-2211 não está paga.'],
    ['money', 'La fattura R-2211 non è pagata.'],
    ['threat', 'Otherwise we will hand the matter over to our lawyers.'],
    ['threat', 'If we do not receive the amount, we will take legal action.'],
    ['threat', 'Otherwise we will suspend your account.'],
    ['threat', 'We will instruct our solicitors if we do not hear from you.'],
    ['threat', 'Wir geben die Sache dann an unseren Anwalt.'],
    ['threat', 'Andernfalls übergeben wir die Forderung an ein Inkassounternehmen.'],
    ['threat', 'Sonst müssen wir Ihren Vertrag kündigen.'],
    ['threat', 'À défaut, nous transmettrons votre dossier à notre avocat.'],
    ['threat', 'De lo contrario, suspenderemos su servicio.'],
    ['threat', 'In caso contrario saremo costretti ad adire le vie legali.'],
    ['threat', 'Anders schakelen wij een incassobureau in.'],
    ['threat', 'Caso contrário, seremos obrigados a recorrer à via judicial.'],
    ['threat', 'W przeciwnym razie skierujemy sprawę na drogę sądową.'],
    ['waiting', 'We have not heard from you yet.'],
    ['waiting', 'We are still waiting for your documents.'],
    ['waiting', 'You have not answered our last letter.'],
    ['waiting', 'Wir haben noch nichts von Ihnen gehört.'],
    ['waiting', 'Leider haben wir noch keine Antwort von Ihnen erhalten.'],
    ['waiting', 'Uns fehlen noch Ihre Unterlagen.'],
    ['waiting', 'Nous n’avons pas reçu de réponse de votre part.'],
    ['waiting', 'No hemos recibido respuesta suya.'],
    ['waiting', 'Non abbiamo ancora ricevuto una sua risposta.'],
    ['waiting', 'Wij hebben nog niets van u gehoord.'],
    ['waiting', 'Ainda não recebemos a sua resposta.'],
    ['waiting', 'Nadal czekamy na Pana odpowiedź.'],
    ['day', 'Please send us the signed form by 12 January.'],
    ['day', 'Bitte schicken Sie uns die Unterlagen bis zum 12. Januar.'],
    ['day', 'Please tell us by Friday whether you want to keep the appointment.'],
    ['review', 'How did you like your new lamp?'],
    ['review', 'Please leave us a review, it takes one minute.'],
    ['review', 'Wie hat Ihnen der Einkauf bei uns gefallen?'],
    ['review', 'Bewerten Sie Ihren Einkauf mit bis zu fünf Sternen.'],
    ['review', 'Votre avis nous intéresse.'],
    ['review', '¿Qué le ha parecido su compra?'],
    ['review', 'Come valuta il suo acquisto?'],
    ['review', 'Hoe tevreden bent u met uw lamp?'],
    ['review', 'O que achou da sua lâmpada?'],
    ['review', 'Jak ocenia Pani zakup?'],
    ['advert', 'Our new collection is here. Shop now!'],
    ['advert', 'Up to 30 % off everything, while stocks last.'],
    ['advert', 'To unsubscribe from our newsletter, click here.'],
    ['advert', 'Die neue Winterkollektion ist da.'],
    ['advert', 'Jetzt zugreifen: bis zu 30 % auf alle Lampen.'],
    ['advert', 'Découvrez notre nouvelle collection.'],
    ['advert', 'Descubra nuestra nueva colección de lámparas.'],
    ['advert', 'Scopra la nuova collezione.'],
    ['advert', 'Ontdek onze nieuwe collectie.'],
    ['advert', 'Descubra a nossa nova coleção.'],
    ['advert', 'Odkryj naszą nową kolekcję.'],
  ]
  test.each(ASKS.map(([what, text]) => [what, text] as const))('%s: %s', (what, text) => {
    expect(kinds(text)).toContain(what)
  })
})

describe('a letter that wants nothing', () => {
  test.each([
    'Thank you for your letter. We are sorry that the lamp came broken, and send you a new one tomorrow.',
    'Your parcel is on its way. It arrives on Friday, 8 January.',
    'We have cancelled your order, as you asked.',
    'Your appointment is on 12 January at 10:00. We look forward to seeing you.',
    'We remind you of your appointment tomorrow at 10:00.',
    'Your refund of 49.90 EUR has been paid. It can take three days until it arrives.',
    'You do not have to pay the invoice until the lamp is replaced.',
    'The reminder of 3 January was sent by mistake. Please ignore it, and sorry for the trouble.',
    'We have stopped the reminders for invoice R-2211.',
    'You asked why invoice R-2211 is still open. Your payment of 3 January has arrived now.',
    'You have been removed from our newsletter.',
    'Your contract ends on 31 March, as you wished.',
    'We have not received your refund from the bank yet.',
    'As an apology, you get 20 % off your next order.',
    'Dear Anna,\n\nYour invoice is attached. Please transfer the amount by 20 January.\n\nKind regards',
    'Thank you for your order. Please pay 120.00 EUR within 14 days.',
    'You can reach us until 18:00 at 030 1234567.',
    'We take no legal steps against you.',
    'Vielen Dank für Ihren Brief. Es tut uns leid, dass die Lampe kaputt angekommen ist. Morgen schicken wir Ihnen eine neue.',
    'Ihr Paket ist unterwegs und kommt am Freitag, dem 8. Januar.',
    'Wir erinnern Sie an Ihren Termin morgen um 10 Uhr.',
    'Die Mahnung vom 3. Januar war ein Irrtum. Bitte ignorieren Sie sie.',
    'Ihre Erstattung über 49,90 EUR ist unterwegs.',
    'Sie brauchen die Rechnung vorerst nicht zu bezahlen.',
    'Anbei erhalten Sie die Rechnung zu Ihrer Bestellung. Bitte überweisen Sie den Betrag bis zum 20. Januar.',
    'Wir haben Ihre Bestellung storniert, wie Sie es wollten.',
    'Haben Sie noch Fragen? Rufen Sie uns an.',
    'Ich habe die Lampe geprüft und melde mich am Freitag.',
    'Merci pour votre lettre. Nous vous envoyons une nouvelle lampe demain.',
    'Gracias por su carta. Mañana le enviamos una lámpara nueva.',
    'Grazie per la sua lettera. Domani le spediamo una nuova lampada.',
    'Bedankt voor uw brief. Morgen sturen wij u een nieuwe lamp.',
    'Obrigado pela sua carta. Amanhã enviamos uma lâmpada nova.',
    'Dziękujemy za list. Jutro wyślemy nową lampę.',
    'If you have any questions, please call us by Friday.',
    'Could you tell us the number that stands on the bottom of the lamp?',
    'Please send us a photo of the crack, so that we can see what is broken.',
    'We have received your payment of 120 EUR. Invoice R-2211 is now settled.',
    'We will not charge a late fee.',
    'The overdue delivery will arrive on Friday.',
    'You have not received your parcel yet, and we are looking into it.',
    'If you do not need the lamp any more, we will cancel your order.',
    'If the new lamp is not right either, we will cancel the order and you get your money back.',
    'You can cancel your subscription at any time, otherwise it goes on for a year.',
    'The new range of lamps has the part that you need.',
    'We are still waiting for the spare part from the maker.',
    'Do not miss the date: the carrier comes on Friday at 9:00.',
    'Falls die neue Lampe auch nicht passt, stornieren wir die Bestellung und Sie bekommen Ihr Geld zurück.',
    'Der offene Betrag wurde ausgebucht.',
    'Ihre Rücksendung ist noch nicht bei uns eingegangen.',
    'Nous avons bien reçu votre paiement.',
    'Hemos recibido su pago, gracias.',
    'Abbiamo ricevuto il suo pagamento.',
    'We hebben uw betaling ontvangen.',
    'Recebemos o seu pagamento.',
    'Otrzymaliśmy Pana wpłatę. Faktura jest opłacona.',
    'I have power of attorney for her, and our lawyers have checked your request.',
    'Ich bin Anwältin und schreibe für meine Mutter.',
    'Ms Lind is the head of the shop now.',
    '',
    '12345',
  ])('%s', (text) => {
    expect(wantsFromThem([text], ON)).toEqual([])
  })
})

test('a whole reminder: each thing once, the worst first, and with the sentence as it was written', () => {
  const letter = 'Dear Anna,\n\nour invoice R-2211 over 149.70 EUR is still open. We have sent you two reminders for this invoice, and it is overdue.\nPlease pay by 12 January. Otherwise we will hand the matter over to our lawyers.\n\nPS: Our new collection is here. Shop now!'
  expect(wantsFromThem(['Last reminder', letter], ON)).toEqual([
    { what: 'threat', sentence: 'Otherwise we will hand the matter over to our lawyers.' },
    { what: 'money', sentence: 'our invoice R-2211 over 149.70 EUR is still open.' },
    { what: 'day', sentence: 'Please pay by 12 January. Otherwise we will hand the matter over to our lawyers.' },
    { what: 'advert', sentence: 'PS: Our new collection is here.' },
  ])
})

test('what stands in the mail before this one is not said now, and a long sentence is cut', () => {
  expect(kinds('We send you a new lamp.\n\n> Your invoice R-2211 is overdue.')).toEqual([])
  const [long] = wantsFromThem([`Your invoice R-2211 is overdue ${'and this is a long story '.repeat(30)}.`], ON)
  expect([long!.what, long!.sentence!.length <= 300, long!.sentence!.endsWith(' …')]).toEqual(['money', true, true])
})

test('without a text, the name of the action or of its template says it', () => {
  const by = (names: string[], fields: string[] = []): WantsFromThem | null => wantedByName(names, fields)?.what ?? null
  expect([by(['send-payment-reminder']), by(['sendLetter', 'zahlungserinnerung_2']), by(['dunning-run']), by(['Mahnung senden'])]).toEqual(['money', 'money', 'money', 'money'])
  expect([by(['ask-for-review', 'Ask for a review']), by(['send-newsletter']), by(['send-mail', 'mise-en-demeure'])]).toEqual(['review', 'advert', 'threat'])
  // a reminder of an invoice, and one of an appointment
  expect([by(['send-reminder'], ['customerId', 'invoiceId']), by(['send-reminder'], ['customerId', 'appointmentId']), by(['send-mail'], ['to', 'invoiceId'])]).toEqual(['money', null, null])
})
