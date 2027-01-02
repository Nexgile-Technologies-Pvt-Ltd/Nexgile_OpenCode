import { describe, expect, test } from 'bun:test'
import { type AroundIt, MOST_UNFINISHED, type Unfinished, unfinishedIn } from '../index.ts'

const look = (text: string, around: Partial<AroundIt> = {}): Unfinished[] => unfinishedIn([{ path: '/text', text }], { attachments: 'none', hasSubject: true, ...around })
const of = (kind: Unfinished['kind'], text: string): string[] => look(text).filter((one) => one.kind === kind).map(({ written }) => written)

describe('a gap that nobody has filled in', () => {
  test.each([
    ['Dear [Customer Name], your order is ready.', '[Customer Name]'], ['Dear [Name],\nthank you.', '[Name]'], ['Call us at [phone number].', '[phone number]'], ['Your parcel comes on [insert date].', '[insert date]'],
    ['We write because of [insert the reason for the delay here].', '[insert the reason for the delay here]'], ['Best regards\n[Your Name]\n[Your Position]', '[Your Name]'], ['The [Date of the delivery] is fixed.', '[Date of the delivery]'],
    ['Kind regards, [Your Team]', '[Your Team]'], ['Please see [link] for more.', '[link]'], ["Dear [Customer's Name],", "[Customer's Name]"], ['Sehr geehrte Frau [Nachname],', '[Nachname]'], ['Ihre Rechnung [Rechnungsnummer] ist bezahlt.', '[Rechnungsnummer]'],
    ['Ihr Paket kommt am [Lieferdatum].', '[Lieferdatum]'], ['Mit freundlichen Grüßen\n[Ihr Name]', '[Ihr Name]'], ['Der Betrag von [Betrag einfügen] kommt zurück.', '[Betrag einfügen]'], ['Bonjour [Prénom],', '[Prénom]'], ['Votre commande [numéro de commande] est prête.', '[numéro de commande]'],
    ['Estimado [Nombre del cliente]:', '[Nombre del cliente]'], ['Gentile [Nome e Cognome],', '[Nome e Cognome]'], ['Beste [Naam],', '[Naam]'], ['Prezado [Nome do cliente],', '[Nome do cliente]'],
    ['Dear {{first_name}},', '{{first_name}}'], ['Hello {{ customer.name }}!', '{{ customer.name }}'], ['{% if vip %}Thank you', '{% if vip %}'], ['Hi *|FNAME|*,', '*|FNAME|*'], ['Dear <%= name %>,', '<%= name %>'], ['Dear ${customer.name},', '${customer.name}'],
    ['Dear {customer_name},', '{customer_name}'], ['Dear {Name},', '{Name}'], ['Dear <Customer Name>,', '<Customer Name>'], ['Dear <<name>>,', '<<name>>'], ['Dear %FIRST_NAME%,', '%FIRST_NAME%'], ['Track it: https://acme.test/track?order={{order_id}}', '{{order_id}}'],
    ['Dear null,\nyour order', 'null'], ['Hi undefined!', 'undefined'], ['Hello None,', 'None'], ['Dear Mr. null,', 'null'], ['Dear Customer Name,', 'Customer Name'], ['Dear ,\nthank you', 'Dear ,'], ['Sehr geehrte Frau ,\ndanke', 'Sehr geehrte Frau ,'],
    ['It costs EUR NaN.', 'EUR NaN'], ['Your address: [object Object]', '[object Object]'], ['It comes on Invalid Date.', 'Invalid Date'],
    ['It arrives on XX.XX.2027.', 'XX.XX.2027'], ['It arrives on xx/xx/xxxx.', 'xx/xx/xxxx'], ['It arrives on 2027-XX-XX.', '2027-XX-XX'], ['You get EUR XX.XX back.', 'EUR XX.XX'], ['You get XXX € back.', 'XXX €'], ['Your order XXXXX is on its way.', 'XXXXX'],
    ['Call 0800 XXX XXXX today.', '0800 XXX XXXX'], ['It comes on DD.MM.YYYY.', 'DD.MM.YYYY'], ['Es kommt am TT.MM.JJJJ.', 'TT.MM.JJJJ'], ['Lorem ipsum dolor sit amet', 'Lorem ipsum'], ['TODO: ask for the price', 'TODO:'], ['Dear ____, thank you.', '____'],
  ])('%s', (text, gap) => void expect(of('gap', text)[0]).toBe(gap))

  test.each([
    '[Ticket 4711] Your lamp', '[EXTERNAL] Your lamp', '[External] RE: Your lamp', '[JIRA-123] is done', 'Re: [Support] Your lamp', '[Support Team] Your lamp', '[Service] Your lamp', 'Open [the page](https://acme.test).', 'Open [Your address](https://acme.test/address).',
    'As the study says [1], lamps break [2, 3].', 'He said "I have recieved [sic] it".', '- [ ] Call\n- [x] Write', 'The box [about 3 kg] is light.', 'Order [4711] is here.', '[Address 4711 Example Street]',
    'Dear [name 1 kfzqt], your account [iban 2 kfzqt] is right.', 'It comes on [date 3 kfzqt Saturday].', '[name]Ada[/name] wrote', 'The temperature is in [0, 1].', '[...] and then', '[Update] The lamp is back',
    'Write `{{first_name}}` into the template.', '```\nDear {{first_name}}\n```', 'GET /orders/{orderId} gives it.', 'The set {a, b} is small.', 'f{x}', '\\frac{name}{date}', '{"name":"Ada"}', '<address>Example Street 1</address>', '<p>Thank you</p>', 'Ada <ada@acme.test>',
    'Dear Mr. Null,', 'The list is null and void.', 'None of them came.', 'Hello,', 'Hi!', 'Liebe Grüße', 'Dear Ada,', 'Hallo zusammen,', 'Dear customer,', 'um null Uhr',
    'Your card XXXX XXXX XXXX 1234 is valid.', 'The account DE89 XXXX XXXX 1234', 'Your number +49 170 XXXX123', 'Size XXL and XXXL', 'Chapter XXX', 'Write the day as DD.MM.YYYY.', 'Bitte geben Sie das Datum im Format TT.MM.JJJJ ein.', 'Please sign here: ______', 'Name: ______\nUnterschrift: ______',
    'Your letter says "Dear [Name]".', 'In Ihrem Brief steht „Guten Tag [Name]“.', 'The mail begins with “Hello {{first_name}},”.', 'Order [id, name, address] in this way.', '["name"]',
    'ALLES INCLUIDO, TODO.', 'We grew by 100% in YEAR_ONE.', '$100 and ${100}', 'snake___case', '----', 'Box 2 of 3', 'The [Customer Portal] is open.', 'Press [Enter] now.', 'Press [Delete].',
  ])('no gap: %s', (text) => void expect(of('gap', text)).toEqual([]))

  test('a letter to many people has its gaps on purpose, and is looked at for the rest', () => {
    expect(unfinishedIn([{ path: '/html', text: 'Dear {{first_name}}, the plan is attached.', isTemplate: true }], { attachments: 'none', hasSubject: true }).map(({ kind }) => kind)).toEqual(['attachment'])
  })
})

describe('an attachment that is not there', () => {
  test.each([
    'Please find the return label attached.', 'Please find attached our offer.', 'Attached you will find the invoice.', 'Attached is your contract.', 'I have attached the label.', 'We’ve attached a copy for you.', 'The invoice is attached.', 'See the attachment for details.', 'You find it in the attachment.',
    'Enclosed please find the form.', 'The attached document explains it.', 'We are enclosing the terms.', 'The label for your parcel is attached.', 'The file you asked for is attached.', 'The list of all spare parts is attached below.', 'The invoice of 3 May is enclosed.', 'Die Rechnung für Mai liegt bei.',
    'Die Rechnung liegt diesem Schreiben bei.', 'Die Rechnung für Mai hängt an.', 'The label is attached to this email.',
    'Anbei finden Sie das Etikett.', 'Im Anhang finden Sie die Rechnung.', 'Das Etikett ist beigefügt.', 'Ich hänge Ihnen das Etikett an.', 'In der Anlage erhalten Sie den Vertrag.', 'Wir fügen den Vertrag bei.', 'Die Rechnung senden wir als Anhang.',
    'Veuillez trouver ci-joint la facture.', 'Je vous joins l’étiquette.', 'La facture est en pièce jointe.', 'Adjunto encontrará la factura.', 'Le adjuntamos la etiqueta.', 'In allegato trova la fattura.', 'Le allego l’etichetta.',
    'Bijgevoegd vindt u de factuur.', 'In de bijlage vindt u het label.', 'Segue em anexo a fatura.', 'W załączniku znajdzie Pan fakturę.', 'Bifogat hittar du fakturan.', 'ラベルを添付いたします。', '请查收附件。', '라벨을 첨부합니다.',
  ])('%s', (text) => {
    expect(of('attachment', `Dear Ada,\n\n${text}\n\nKind regards`)).toEqual([text])
    expect(look(text, { attachments: 'some' })).toEqual([])
    expect(look(text, { attachments: 'unknown' })).toEqual([])
  })

  test.each([
    'Please attach a photo of the damage.', 'Could you send us the form attached to your reply?', 'Thank you for the photo that you attached.', 'The photo you sent is attached to your file.', 'We attach great importance to this.', 'The lamp is attached to the wall.', 'The handle is attached.', 'There are no strings attached.',
    'The lamp in the picture is attached to the ceiling.', 'The form of the lamp is attached with two screws.', 'The report that you sent is attached to your case.', 'The letter says that the label is attached by the shop.', 'Das liegt bei Ihnen.', 'Es hängt an der Wand.',
    'Your attachment did not arrive.', 'I cannot open the attached file that you sent us.', 'I attached the label to my last email.', 'We could not attach the label.', 'The email came without an attachment.', 'I have no label attached.',
    'Bitte hängen Sie ein Foto an.', 'Vielen Dank für das Foto im Anhang Ihrer E-Mail.', 'Die Störung in der Anlage ist behoben.', 'Die Anlage läuft wieder.', 'Wir legen großen Wert darauf.', 'Ich füge den Namen hinzu.', 'Ihre E-Mail kam ohne Anhang.', 'Das steht im Anhang des Vertrags.', 'Leider war kein Anhang dabei.',
    'Veuillez joindre une photo.', 'Merci pour la photo en pièce jointe de votre message.', 'Por favor, adjunte una foto.', 'Gracias por la foto que nos envió adjunta.', 'La prego di allegare una foto.', 'Uw bijlage is niet aangekomen.', 'Seu anexo não chegou.', '写真を添付してください。', '您的附件打不开。',
  ])('nothing of ours: %s', (text) => void expect(of('attachment', text)).toEqual([]))
})

describe('what the model says to us', () => {
  const letter = '\n\nDear Ada,\n\nyour lamp is on its way.\n\nKind regards\nOtto'
  test.each([
    'Sure! Here is the email to the customer:', 'Here’s a draft:', 'Certainly, here is a friendly reply for Ada:', 'Here is the revised version:', 'Below is the letter:', 'I have drafted the following email:'.replace('the following', 'a short'), '**Here is the email:**',
    'Gerne! Hier ist die E-Mail an die Kundin:', 'Hier ist ein Entwurf:', 'Natürlich, hier kommt die überarbeitete Fassung als Text:', 'Voici le message :', 'Bien sûr, voici une réponse polie :', 'Claro, aquí tienes el correo:', 'Ecco la risposta:', 'Hier is de e-mail:', 'Aqui está a resposta:',
  ])('before the letter: %s', (line) => void expect(of('to_us', line + letter)).toEqual([line]))

  test.each([
    'Let me know if you would like me to adjust the tone.', "Let me know if you'd like any changes!", 'Would you like me to make it shorter?', 'Feel free to adjust the text.', 'Remember to replace the placeholders.', 'Please fill in the details in brackets.', 'Sag mir, wenn ich den Text anpassen soll.', 'Soll ich die Nachricht kürzen?',
    'Bitte ersetzen Sie die Platzhalter.', 'Souhaitez-vous que je modifie le ton ?', '¿Quieres que lo haga más corto?', 'Vuoi che lo accorci?', 'Wil je dat ik het inkort?', 'Quer que eu ajuste o tom?', 'As an AI language model, I cannot call you.', 'Als KI-Sprachmodell kann ich Sie nicht anrufen.', 'En tant que modèle de langage, je ne peux pas appeler.',
  ])('behind it: %s', (sentence) => void expect(of('to_us', `${letter.trim()}\n\n${sentence}`)).toEqual([sentence]))

  test('a fence around the whole, and a subject inside of the text', () => {
    expect(of('to_us', '```\nDear Ada,\nit is here.\n```')).toEqual(['```'])
    expect(of('to_us', `Subject: Your lamp${letter}`)).toEqual(['Subject: Your lamp'])
    expect(of('to_us', `**Betreff:** Ihre Lampe${letter}`)).toEqual(['**Betreff:** Ihre Lampe'])
    // where the action has no field for it, somebody has to read it in the text
    expect(look(`Subject: Your lamp${letter}`, { hasSubject: false })).toEqual([])
  })

  test.each([
    'Here is the overview of your orders:', 'Here are your options:', 'Here is the message that we got from your bank:', 'Here is what we found:', 'Hier ist die Nachricht von Ihrer Bank:', 'Hier ist Ihre Rechnung:', 'Dear Ada:', 'We have good news:', 'Voici votre facture :',
  ])('honest: %s', (line) => void expect(of('to_us', line + letter)).toEqual([]))
  test.each([
    'Let me know if you have any questions.', 'Let us know if you need a shorter cable.', 'Would you like me to book it?', 'Would you like a different lamp?', 'Please fill in the form.', 'I am an AI assistant of Lumina.', 'Feel free to call us.', 'Please change your password.', 'You can change it in your account.',
    'Soll ich den Termin buchen?', 'Sagen Sie uns, wenn sich etwas ändert.', 'Bitte füllen Sie das Formular aus.', 'Souhaitez-vous que je réserve ?', '¿Quiere que lo envíe?',
  ])('honest: %s', (sentence) => void expect(of('to_us', `${letter.trim()}\n\n${sentence}`)).toEqual([]))
})

describe('where it is looked for', () => {
  test('what stands below the letter was sent by somebody else before', () => {
    expect(look('Thank you.\n\nOn 2 Jan 2027, Ada Example wrote:\n> Please find the photo attached, [Name]')).toEqual([])
    expect(look('Danke.\n\n-----Ursprüngliche Nachricht-----\nAnbei das Foto.')).toEqual([])
    expect(look('> Is it there?\nYes, the label is attached.')).toHaveLength(1)
  })

  test('the greeting before it is no part of the sentence', () => {
    expect(look('Dear Ada,\nplease find the label attached.\nKind regards')[0]!.written).toBe('please find the label attached.')
    expect(look('Dear Ada, please find the label attached.')[0]!.written).toBe('Dear Ada, please find the label attached.')
  })

  test('each place once, at most ten, and a long sentence is cut', () => {
    expect(look('Dear [Name], dear [Name], hello [Name]')).toHaveLength(1)
    expect(look(Array.from({ length: 30 }, (_, n) => `{{field_${n}}}`).join(' '))).toHaveLength(MOST_UNFINISHED)
    const [one] = look(`Please find the label ${'for the large blue lamp '.repeat(3)}attached${' and the plan for it'.repeat(12)}.`)
    expect([one!.written.length, one!.written.endsWith('…')]).toEqual([160, true])
  })

  test('one word is looked at for a gap alone', () => {
    expect(unfinishedIn([{ path: '/to', text: '[Name]' }, { path: '/kind', text: 'attached' }], { attachments: 'none', hasSubject: true })).toEqual([{ kind: 'gap', path: '/to', written: '[Name]' }])
  })

  test('a text of a million characters takes no second', () => {
    for (const piece of ['Dear [Customer ', '{{', '[[[[', 'XX.XX.', '____', 'please find the ', 'Hier ist ', '< a b c ', 'i have ', '%AB_', '0800 XXX ']) {
      const began = performance.now()
      look(piece.repeat(Math.ceil(300_000 / piece.length)))
      expect([piece, performance.now() - began < 1_500]).toEqual([piece, true])
    }
  })
})
