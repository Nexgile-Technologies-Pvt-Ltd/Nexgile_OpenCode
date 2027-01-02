import { describe, expect, test } from 'bun:test'
import { answerTo, asWritten, saysNoReply, takesNoMail, typedIn, writerOf } from '../index.ts'

describe('a mailbox that nobody opens, by its name', () => {
  test.each([
    'noreply@shop.test', 'no-reply@shop.test', 'no_reply@shop.test', 'no.reply@shop.test', 'NoReply@Shop.test', 'noreply+4711@shop.test', 'noreply-4711@shop.test', 'noreply1@shop.test', 'shop-noreply@shop.test', 'orders.no-reply@shop.test',
    'do-not-reply@shop.test', 'donotreply@shop.test', 'please-do-not-reply@shop.test', 'dont-reply@shop.test', 'nicht-antworten@laden.test', 'bitte_nicht_antworten@laden.test', 'keine.antwort@laden.test', 'ne-pas-repondre@magasin.test', 'nepasrépondre@magasin.test',
    'no-responder@tienda.test', 'no_contestar@tienda.test', 'non-rispondere@negozio.test', 'niet-beantwoorden@winkel.test', 'nao-responda@loja.test', 'não-responder@loja.test', 'nie-odpowiadac@sklep.test', 'nie.odpowiadaj@sklep.test', 'mailer-daemon@mail.test',
    'wordpress@shop.test', 'www-data@web1.shop.test', 'kontaktformular@laden.test', 'contact-form@shop.test', 'ben@noreply.shop.test', '4711+ben@users.noreply.code.test', 'bounces+4711@shop.test',
  ])('%s', (address) => expect(takesNoMail(address)).toBe(true))

  test.each([
    'anna@hill.test', 'service@shop.test', 'info@shop.test', 'reply@shop.test', 'reply+a1b2c3@shop.test', 'norbert.reply@hill.test', 'snoreply@hill.test', 'no@reply.test', 'tickets+4711@shop.test', 'postmaster@shop.test', 'noemi.replyka@hill.test', 'nobodyknows@hill.test',
    'anna@noreply.test', 'contact@shop.test', 'form@shop.test', 'noreply', '@shop.test', '', 'webmaster@shop.test',
  ])('not %s', (address) => expect(takesNoMail(address)).toBe(false))
})

describe('a mail that says that nobody reads an answer', () => {
  test.each([
    'Please do not reply to this email.', 'Please do not reply to this message, it was sent automatically.', "This is an automated message. Please don't reply.", 'DO NOT REPLY TO THIS EMAIL', 'Do not respond to this automated message.', 'Replies to this email are not monitored.', 'Replies to this mailbox will not be read.',
    'This mailbox is not monitored.', 'This email address cannot receive replies.', 'This message was sent from an unmonitored mailbox.', 'We cannot answer replies to this email.', 'Thank you for your order. Please do not reply directly to this e-mail; use the form on our page.',
    'Bitte antworten Sie nicht auf diese E-Mail.', 'Bitte antworten Sie nicht direkt auf diese automatisch erstellte Nachricht.', 'Diese E-Mail wurde automatisch erstellt, bitte nicht antworten.', 'Bitte nicht auf diese Mail antworten.', 'Antworten auf diese E-Mail werden nicht gelesen.', 'Dieses Postfach wird nicht gelesen.', 'Antworte bitte nicht auf diese Nachricht.',
    'Merci de ne pas répondre à ce message.', 'Veuillez ne pas répondre à cet e-mail.', 'Ne répondez pas à ce courriel.', 'Cette boîte mail n’est pas consultée.', 'Por favor, no responda a este correo electrónico.', 'No contestes a este mensaje.', 'Este buzón no se supervisa.',
    'Si prega di non rispondere a questa e-mail.', 'Non rispondere a questo messaggio.', 'Questa casella non è monitorata.', 'Gelieve niet te antwoorden op deze e-mail.', 'Op deze e-mail kunt u niet antwoorden.', 'Antwoord niet op dit bericht.', 'Deze mailbox wordt niet gelezen.',
    'Por favor, não responda a este e-mail.', 'Favor não responder a esta mensagem.', 'Este endereço não é monitorizado.', 'Prosimy nie odpowiadać na tę wiadomość.', 'Nie odpowiadaj na tego maila.', 'Ta skrzynka nie jest monitorowana.',
  ])('%s', (text) => {
    expect(saysNoReply(`Your parcel is on its way.\n\n${text}\nThe shop`)).not.toBeNull()
  })

  test('the sentence alone, as it stands there', () => {
    expect(saysNoReply('Your parcel 4.711 is on its way! Please do not reply to this email. Your shop')).toBe('Please do not reply to this email.')
  })

  test.each([
    'Please reply to this email by Friday.', 'You did not reply to my last email.', 'Why do you not reply to my messages?', 'If this email is not for you, please do not reply to this message and delete it.', 'I do not reply to advertising.', 'Nobody has answered my email.', 'My mailbox is full.', 'Do not send the lamp to this address.',
    'Sie haben nicht auf meine E-Mail geantwortet.', 'Falls Sie nicht gemeint sind, antworten Sie bitte nicht auf diese E-Mail.', 'Warum antworten Sie nicht?', 'Diese Adresse ist nicht richtig.', 'Dieses Postfach ist nicht meines.', "Si vous n'êtes pas le destinataire, merci de ne pas répondre à ce message.", 'Si no es usted, no responda a este correo.', 'Se non è il destinatario, non risponda a questa e-mail.', "Vous n'avez pas répondu à mon message.", 'No he recibido respuesta a este correo.', 'Non ho ricevuto risposta a questa e-mail.',
    'Ik heb geen antwoord op deze e-mail gekregen.', 'Ainda não recebi resposta a esta mensagem.', 'Nie dostałam odpowiedzi na tę wiadomość.',
  ])('not "%s"', (text) => expect(saysNoReply(text)).toBeNull())

  test('not when it stands in our own mail, which hangs below the one of the customer', () => {
    expect(saysNoReply('My lamp has come, and it is broken.\n\nOn Mon, 4 Jan 2027 at 09:00, The shop <noreply@shop.test> wrote:\n> Your lamp is on its way.\n> Please do not reply to this email.')).toBeNull()
  })
})

const FORM = (fields: string) => ({ from: 'noreply@shop.test', to: ['service@shop.test'], subject: 'New message from the website', text: fields })
const ANNA = 'anna@hill.test'

describe('who has filled in the form', () => {
  test.each([
    ['a line for each field', 'Name: Anna Miller\nE-Mail: anna@hill.test\nMessage: My lamp is broken.'],
    ['with a name before the address, as many forms write it', 'From: Anna Miller <anna@hill.test>\nSubject: Lamp\n\nMessage Body:\nMy lamp is broken.\n\n-- \nThis e-mail was sent from a contact form on Lamp House (https://shop.test)'],
    ['the value in the line below', 'Your name\nAnna Miller\nYour email\nanna@hill.test\nYour message\nMy lamp is broken.'],
    ['a table', '| Name | Anna Miller |\n| Email address | anna@hill.test |\n| Message | My lamp is broken. |'],
    ['fat labels', '**Name:** Anna Miller\n**E-mail:** anna@hill.test\n**Message:** My lamp is broken.'],
    ['with what the form asks beside it', 'Name: Anna Miller\nE-Mail (required): anna@hill.test\nMy lamp is broken.'],
    ['German', 'Vor- und Nachname: Anna Miller\nIhre E-Mail-Adresse: anna@hill.test\nNachricht: Die Lampe ist kaputt.'], ['French', 'Nom et prénom : Anna Miller\nNom : Anna Miller\nAdresse e-mail : anna@hill.test\nMessage : La lampe est cassée.'],
    ['Spanish', 'Nombre completo: Anna Miller\nCorreo electrónico: anna@hill.test\nMensaje: La lámpara está rota.'], ['Italian', 'Nome e cognome: Anna Miller\nIndirizzo e-mail: anna@hill.test\nMessaggio: La lampada è rotta.'], ['Dutch', 'Naam: Anna Miller\nE-mailadres: anna@hill.test\nBericht: De lamp is kapot.'],
    ['Portuguese', 'Nome completo: Anna Miller\nEndereço de e-mail: anna@hill.test\nMensagem: O candeeiro está partido.'], ['Polish', 'Imię i nazwisko: Anna Miller\nAdres e-mail: anna@hill.test\nWiadomość: Lampa jest zepsuta.'],
  ])('%s', (_, text) => {
    expect(answerTo(FORM(text))).toEqual({ from: 'noreply@shop.test', behind: [ANNA], isTheirs: true, name: 'Anna Miller', says: null })
  })

  test('the address for answers in the head says it better than the text, in each way in which systems write it', () => {
    for (const reply of [{ answersTo: [ANNA] }, { replyTo: 'Anna Miller <Anna@hill.test>' }, { reply_to: [{ address: ANNA, name: 'Anna' }] }, { 'Reply-To': ANNA }]) {
      expect(answerTo({ ...FORM('E-Mail: ben@one.test\nMy lamp is broken.'), ...reply })).toMatchObject({ behind: [ANNA], isTheirs: true })
    }
  })

  test('the website of the company writes from an ordinary address, and the head names who is waiting', () => {
    const mail = { ...FORM('My lamp is broken.'), from: 'website@shop.test' }
    expect(answerTo(mail)).toBeNull()
    expect(answerTo({ ...mail, answersTo: [ANNA] })).toMatchObject({ from: 'website@shop.test', behind: [ANNA], isTheirs: true, says: null })
    // a supplier that wants its answers somewhere else is no form of ours: that can be fraud (who-sent-it.md)
    expect(answerTo({ ...mail, from: 'sales@lamps.test', answersTo: ['lamps@mail.test'] })).toBeNull()
  })

  test('the address of the company below the form is not the one of the customer', () => {
    expect(answerTo(FORM('E-Mail: anna@hill.test\nMy lamp is broken.\n\nLamp House Ltd\nE-Mail: info@shop.test'))).toMatchObject({ behind: [ANNA], isTheirs: true })
    expect(answerTo(FORM('My lamp is broken.\n\nLamp House Ltd\nE-Mail: service@shop.test'))).toMatchObject({ behind: [], isTheirs: false })
  })

  test('a colleague has filled in a form of the company: they are named, and nobody takes it for the letter of a customer', () => {
    expect(answerTo(FORM('E-Mail: ben@shop.test\nMy screen is dark.'))).toMatchObject({ behind: ['ben@shop.test'], isTheirs: false })
  })

  test('two addresses, or one without a label: both are named, and nobody is sure', () => {
    expect(answerTo(FORM('E-Mail: anna@hill.test\nSent by: ben@one.test\nMy lamp is broken.'))).toMatchObject({ behind: [ANNA, 'ben@one.test'], isTheirs: false, name: null })
    expect(answerTo(FORM('My lamp is broken. You reach me at anna@hill.test. Anna'))).toMatchObject({ behind: [ANNA], isTheirs: false })
  })

  test('a newsletter wants its answers at the same company, and that is no letter of somebody else', () => {
    expect(answerTo({ from: 'noreply@news.lamps.test', to: ['service@shop.test'], answersTo: ['hello@lamps.test'], text: 'New lamps.' })).toMatchObject({ behind: ['hello@lamps.test'], isTheirs: false })
  })

  test('a mail that says so itself, from an address like any other', () => {
    const mail = { from: 'orders@market.test', to: ['service@shop.test'], text: 'Anna has bought a lamp. E-Mail: anna@hill.test. Please do not reply to this email.' }
    expect(answerTo(mail)).toEqual({ from: 'orders@market.test', behind: [], isTheirs: false, name: null, says: 'Please do not reply to this email.' })
    expect(answerTo({ ...mail, answersTo: ['a7f3@buyers.market.test'] })).toMatchObject({ behind: ['a7f3@buyers.market.test'], says: 'Please do not reply to this email.' })
  })

  test.each([
    ['an ordinary mail', { from: ANNA, text: 'My lamp is broken.' }], ['one that wants its answer at another mailbox of hers', { from: ANNA, answersTo: ['anna@work.test'], to: ['service@shop.test'], text: 'My lamp is broken.' }],
    ['a record without a sender', { email: 'anna@hill.test', text: 'Please do not reply to this email.' }], ['a list', [1, 2]], ['a text', 'noreply@shop.test'], ['nothing', null],
  ])('%s: nothing to say', (_, mail) => expect(answerTo(mail)).toBeNull())

  test('an address that stands there as another nobody is no writer', () => {
    expect(answerTo({ ...FORM('E-Mail: no-reply@host.test\nA new order.'), answersTo: ['donotreply@shop.test'] })).toMatchObject({ behind: [], isTheirs: false })
  })

  test('a ticket that the form has opened: the system takes the form for the customer', () => {
    const ticket = { ticket: 4711, requester: { name: 'Lamp House', email: 'noreply@shop.test' }, description: 'E-Mail: anna@hill.test\nMy lamp is broken.' }
    expect(answerTo(ticket)).toMatchObject({ from: 'noreply@shop.test', behind: [ANNA], isTheirs: true })
    expect(asWritten({ tickets: [ticket] })).toEqual({ tickets: [{ ...ticket, requester: { address: ANNA } }] } as never)
    expect(answerTo({ ticket: 4711, customer_email: 'noreply@shop.test', text: 'My lamp is broken.' })).toMatchObject({ behind: [], isTheirs: false })
    // an ordinary customer in a ticket, and one whose mail has a sender
    expect(answerTo({ ...ticket, requester: { email: ANNA } })).toBeNull()
    expect(answerTo({ ...ticket, from: ANNA })).toBeNull()
  })
})

describe('the letter as if its writer had sent it', () => {
  const mail = { ...FORM('Name: Anna Miller\nE-Mail: anna@hill.test\nThe lamp has burnt my hand.'), fromName: 'Lamp House', isAutomatic: true, date: '2027-01-04T09:00:00Z' }

  test('the writer stands in the place of the form, and it is no mail of a program any more', () => {
    expect(asWritten(mail)).toEqual({ ...mail, from: ANNA, fromName: 'Anna Miller', isAutomatic: false })
    expect(asWritten({ mails: [mail, { from: 'ben@one.test' }] })).toEqual({ mails: [{ ...mail, from: ANNA, fromName: 'Anna Miller', isAutomatic: false }, { from: 'ben@one.test' }] })
    expect(writerOf(mail)).toBe(ANNA)
  })

  test('for the language in which they write, without the names of the fields', () => {
    const polish = 'Dzień dobry, lampa jest zepsuta i nie świeci.'
    const text = `Vor- und Nachname: Anna Miller\nIhre E-Mail-Adresse: anna@hill.test\n**Ihre Nachricht an uns:**\n${polish}\nDziękuję: bardzo.`
    expect(typedIn(text)).toBe(`Anna Miller\n${polish}`)
    expect(asWritten(FORM(text), { ofText: typedIn })).toMatchObject({ from: ANNA, text: `Anna Miller\n${polish}` })
    expect(asWritten({ from: ANNA, text }, { ofText: typedIn }).text).toBe(text)
  })

  test('the very same value when there is nothing to change, or nobody can be sure', () => {
    for (const one of [{ from: ANNA, text: 'Hello', isAutomatic: true }, FORM('My lamp is broken.'), [1, 'a', null, { a: [{}] }], 'text', null, FORM('E-Mail: anna@hill.test\nE-Mail: ben@one.test')]) expect(asWritten(one)).toBe(one)
    expect(writerOf(FORM('My lamp is broken.'))).toBeNull()
  })
})

test('a very long mail and a strange one are looked at quickly', () => {
  const at = performance.now()
  for (const text of ['Email '.repeat(40_000), `${'E-Mail: '.repeat(5_000)}anna@hill.test`, 'do not reply '.repeat(20_000), '\n'.repeat(200_000), 'antworten sie nicht auf '.repeat(10_000), `${'a'.repeat(100_000)}@${'b.'.repeat(50_000)}`, '-_ '.repeat(50_000)]) {
    saysNoReply(text)
    typedIn(text)
    answerTo(FORM(text))
    takesNoMail(`${text.slice(0, 50_000)}@shop.test`)
  }
  expect(performance.now() - at).toBeLessThan(1_500)
})
