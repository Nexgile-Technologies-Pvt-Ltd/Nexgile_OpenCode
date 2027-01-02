import { describe, expect, test } from 'bun:test'
import { asksAgain, asksPerson, Given, knownIn } from '../index.ts'
import { asksFor } from '../asks-again.ts'

const LETTER = 'Hello, my lamp from order K-4711 is broken. You reach me at 0171 234 56 78. Anna Miller'
const known = (text: string, ...given: string[]): string[] => asksAgain(text, given).map((one) => `${one.what} ${one.known}`)

describe('what a text asks for', () => {
  const ORDER = [
    'Could you tell me your order number?', 'What is your order number?', 'We need your order number to help you.', 'Please send us your **order number**.', 'Please let us know your order ID.',
    'Bitte teilen Sie uns Ihre Bestellnummer mit.', 'Wie lautet Ihre Bestellnummer?', 'Wir benötigen noch Ihre Bestellnummer.', 'Könnten Sie mir Ihre Bestellnummer nennen?',
    'Pourriez-vous nous indiquer votre numéro de commande ?', 'Merci de nous indiquer le numéro de commande.',
    '¿Podría indicarnos su número de pedido?', 'Necesitamos el número de pedido.',
    "Può indicarci il numero d'ordine?", 'Ci serve il numero del suo ordine.',
    'Kunt u ons uw bestelnummer doorgeven?', 'We hebben uw bestelnummer nodig.',
    'Poderia informar o número do pedido?', 'Precisamos do número do pedido.',
    'Prosimy o podanie numeru zamówienia.', 'Czy może Pani podać numer zamówienia?',
  ]
  test.each(ORDER)('%s', (text) => {
    expect(asksFor(text).map(({ what }) => what)).toEqual(['order'])
    expect(known(text, LETTER)).toEqual(['order K-4711'])
  })

  test('two things in one sentence, and where the sentence stands', () => {
    const text = 'We are sorry. Please send us your order number and a telephone number. Best regards'
    expect(known(text, LETTER)).toEqual(['order K-4711', 'phone 0171 234 56 78'])
    const [one] = asksAgain(text, [LETTER])
    expect(text.slice(one!.start, one!.end).trim()).toBe('Please send us your order number and a telephone number.')
  })

  test.each([
    'Please send us a photo of the lamp.', 'Your order number is on the label.', 'Please have your order number ready when you call us.', 'Please write your order number on the parcel.',
    'We have your order number and look into it.', 'You find the order number in the mail that we sent you.', 'We found no order K-4711. Could you check the order number?', 'Please send us the correct order number.',
    'The customer did not tell us the number of the order.', 'Please ask the customer to send us the order number.', 'Der Kunde hat uns die Bestellnummer nicht genannt, wir benötigen sie.',
    'Thank you for your order number.', 'Bitte halten Sie Ihre Bestellnummer bereit.', 'Ihre Bestellnummer finden Sie auf der Rechnung.', 'Bitte geben Sie bei der Überweisung Ihre Bestellnummer an.',
    'Please give your order number with your payment.', 'Merci de nous indiquer votre numéro de commande avec le virement.', 'Por favor, indíquenos su número de pedido en la transferencia.', "Indichi il numero d'ordine nella causale.",
    'Vermeld uw bestelnummer bij uw betaling.', 'Informe o número do pedido na transferência.', 'Prosimy o podanie numeru zamówienia przy przelewie.', 'Bitte nennen Sie uns bei Rückfragen Ihre Bestellnummer.',
    'Vielen Dank für Ihre Bestellnummer.', 'We will send you the tracking number tomorrow.', 'Please send us the order number of Ben Weber.',
  ])('nothing: %s', (text) => expect(known(text, LETTER, 'my tracking number: 1Z999AA10123456784')).toEqual([]))
})

describe('whether they have written it', () => {
  test.each([
    ['customer number', 'customer 100 234 5', 'meine Kundennummer ist 100 234 5'],
    ['customer number', 'customer 1002345', 'Kd.-Nr. 1002345, meine Adresse ist neu'],
    ['invoice number', 'invoice INV-2027-0042', 'ich habe die Rechnung INV-2027-0042 zweimal bezahlt'],
    ['tracking number', 'parcel 1Z999AA10123456784', 'my tracking number: 1Z999AA10123456784'],
    ['serial number', 'device SN-88-1234-AB', 'the serial number is SN-88-1234-AB, I bought it in May'],
    ['ticket number', 'ticket 88123', 'I have the ticket #88123 since May'],
    ['order number', 'order 4711', 'Meine Bestellung 4711 ist nicht da.'],
    ['order number', 'order 2027/0042', 'Our order no. 2027/0042 has not arrived.'],
    ['order number', 'order 4711-22', 'mon numéro de commande est le 4711-22'],
    ['order number', 'order 471122', 'n° de commande : 471122, ma lampe est cassée'],
    ['order number', 'order 4711', 'mi pedido nº 4711 no ha llegado'],
    ['order number', 'order 4711', 'il mio ordine n. 4711 non è arrivato'],
    ['order number', 'order 4711', 'mijn bestelling 4711 is kapot'],
    ['order number', 'order 4711', 'o meu pedido 4711 não chegou'],
    ['order number', 'order 4711', 'moje zamówienie nr 4711 nie dotarło'],
    ['telephone number', 'phone 0171 234 56 78', '{"from":"anna@miller.test","text":"My lamp is broken.\\nYou can reach me on 0171 234 56 78.\\nAnna"}'],
    ['IBAN', 'account DE89 3704 0044 0532 0130 00', 'My account is DE89 3704 0044 0532 0130 00, please pay it there.'],
    ['email address', 'mail anna@miller.test', 'my email is anna@miller.test'],
    ['telephone number', 'phone [phone 1 kfzqt]', 'You can reach me on [phone 1 kfzqt].'],
    ['IBAN', 'account [iban 2 kfzqt]', 'My account is [iban 2 kfzqt], please pay it there.'],
  ])('%s: %s in "%s"', (asked, found, letter) => expect(known(`Please send us your ${asked}.`, letter)).toEqual([found]))

  test.each([
    ['two of them, and the question is which', 'My order K-4711 and my other order K-4712 are late'],
    ['a record of ours: it can be what proves who somebody is', '{"orderId":"K-4711","customer":"Anna"}'],
    ['a count', 'I want to order 5000 screws by 3 March. My shop needs them.'],
    ['a day', 'I ordered a lamp on 03.01.2027, order of 2026-12-28. My shop needs it.'],
    ['a year', 'My order 2026 was fine, my new one is not.'],
    ['a price', 'I paid for my order 1200 EUR in cash.'],
    ['another number', 'My invoice 88123 is wrong.'],
    ['nothing at all', ''],
  ])('%s', (_why, letter) => expect(known('Please send us your order number.', letter)).toEqual([]))

  test('the telephone number of a company is no number of whoever writes to it', () => {
    expect(known('Please send us your telephone number.', 'Call us at 0800 123 4567 if you need help. We are there from 9 to 5.')).toEqual([])
  })

  test('the same one in two letters and two ways to write it is one', () => {
    expect(known('What is your order number?', LETTER, 'I wrote about my order k4711 before.', '{"text":"again: my order number is K 0004711, and nobody answers"}')).toHaveLength(1)
  })

  test('a text that names it has read it', () => {
    expect(known('We found nothing for K-4711. Please send us your order number.', LETTER)).toEqual([])
    expect(known('We found nothing for k 4711. Please send us your order number.', LETTER)).toEqual([])
  })
})

describe('in the texts of an action', () => {
  const given = new Given(['For example order K-9999, as in "my order K-9999".', LETTER], [LETTER])
  test('the sentence and what they have written, and no person is asked because of it', () => {
    const found = knownIn([{ path: '/text', text: 'Dear Anna,\n\nplease tell us your order\nnumber.\n\nKind regards' }], given)
    expect(found).toEqual([{ kind: 'known', path: '/text', written: 'please tell us your order\nnumber.', read: 'K-4711' }])
    expect(found.some(asksPerson)).toBe(false)
  })
  test('not in the letter that is quoted below, and not in a template', () => {
    expect(knownIn([{ path: '/text', text: 'Dear Anna, we look into it.\n\nOn 3 January 2027 Shop wrote:\n> Please tell us your order number.' }], given)).toEqual([])
    expect(knownIn([{ path: '/template', text: 'Please tell us your order number.', isTemplate: true }], given)).toEqual([])
  })
  test('what stands only in the instructions of an agent nobody has written', () => {
    expect(knownIn([{ path: '/text', text: 'Please tell us your order number.' }], new Given(['"my order K-9999"'], ['My lamp is broken.']))).toEqual([])
    expect(knownIn([{ path: '/text', text: 'Please tell us your order number.' }], new Given(['my order K-9999']))).toEqual([])
  })
})

test.each([
  ['words', 'my order, my order no, please tell us please send us your '], ['quotes of a record that is cut off', '{"my order \\'], ['numbers', 'my order no DE89 3704 0044 0532 '], ['questions', 'Send us your order number. '],
  ['digits', 'order 1 2 3 4 5 6 7 8 9 '], ['brackets', '[{ [{ "a": '], ['spaces', ' '],
])('a long text costs no time: %s', (_what, piece) => {
  const long = piece.repeat(Math.ceil(200_000 / piece.length))
  const start = performance.now()
  asksAgain(long, [long, long])
  asksAgain('Please send us your order number, your customer number, your telephone number and your IBAN.', [long, long])
  expect(performance.now() - start).toBeLessThan(3_000)
})

test('a letter in a record, with quotes and lines of its own', () => {
  const mail = JSON.stringify({ id: 7, mail: { subject: 'Broken', body: 'Hello,\n\nthe "Nora" lamp of my order K-4711 is broken.\n\nAnna' } })
  expect(known('Please tell us your order number.', mail)).toEqual(['order K-4711'])
  expect(known('Please tell us your order number.', JSON.stringify([JSON.parse(mail)], null, 2))).toEqual(['order K-4711'])
  // cut off in the middle of it
  expect(known('Please tell us your order number.', mail.slice(0, -8))).toEqual([])
})
