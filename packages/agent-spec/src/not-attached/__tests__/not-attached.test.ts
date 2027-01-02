import { describe, expect, test } from 'bun:test'
import { linksToFile, saysAttached, saysSeen } from '../index.ts'

const attached = (text: string): string[] => saysAttached(text).map(({ start, end }) => text.slice(start, end).trim())
const seen = (text: string): string[] => saysSeen(text).map(({ start, end }) => text.slice(start, end).trim())

describe('a letter says that something is with it', () => {
  test.each([
    'I have attached the receipt and a photo of the damage.', 'Attached is the receipt.', 'Please find the invoice attached.', 'See attached.', 'Photos attached!', "I'm attaching a picture of the broken lamp.",
    'The signed form is enclosed.', 'You can see it in the attached photo.', 'Receipt 4711 is attached.', 'I am sending you the pictures as an attachment.', 'As you asked in your last message, I attach the receipt.', 'My receipt is attached to this email.',
    'I attached the receipt to my claim.', 'Proof of purchase attached, please refund me.', 'I attached the receipt with the date on it.', 'Wie in Ihrer letzten Mail gewünscht, anbei der Beleg.',
    'Im Anhang finden Sie den Beleg.', 'Anbei die Fotos vom Schaden.', 'Die Rechnung habe ich angehängt.', 'Siehe Anlage.', 'In der Anlage sende ich Ihnen den Kaufbeleg.', 'Ich hänge Ihnen ein Foto an.', 'Die Fotos hängen an.', 'Der Beleg liegt bei.', 'Beigefügt ist das unterschriebene Formular.',
    'Vous trouverez la facture en pièce jointe.', 'Ci-joint la photo du colis.', 'Je vous joins le ticket de caisse.', "J'ai joint une photo.", 'Photo en pièce jointe.',
    'Adjunto el recibo.', 'Le envío la factura adjunta.', 'He adjuntado dos fotos.', 'In allegato trova la ricevuta.', 'Allego la foto del danno.', 'La foto è allegata.',
    'In de bijlage vindt u de bon.', "Bijgevoegd zijn twee foto's.", 'De factuur is bijgevoegd.', 'Segue em anexo o recibo.', 'Anexei a foto do dano.', 'A fatura está em anexo.', 'W załączniku przesyłam paragon.', 'Załączam zdjęcie uszkodzenia.', 'Kvittot är bifogat.', '領収書を添付します。',
  ])('%s', (sentence) => expect(attached(`Hello,\n\nmy lamp is broken. ${sentence}\n\nKind regards\nRosa`)).toHaveLength(1))

  test.each([
    'The file you attached does not open.', 'I could not open your attachment.', 'I will attach the receipt later.', 'Shall I attach a photo?', 'I can attach the receipt if you need it.', 'Nothing was attached to your email.', 'I attached the lamp to the ceiling.',
    'The cable is attached to the lamp.', 'The label attached to the box says 230 V.', 'I did not attach the receipt.', "I haven't attached the receipt.", 'I attached the receipt to my last email.', 'The receipt is not attached, because I have lost it.', 'I am attached to this lamp.', 'I sent the receipt last week.', 'Where can I find my invoice?',
    'Ihr Anhang lässt sich nicht öffnen.', 'Soll ich ein Foto anhängen?', 'Ich kann den Beleg nachreichen, wenn Sie ihn brauchen.', 'Ich habe die Lampe an die Decke gehängt.', 'Den Beleg schicke ich morgen im Anhang.', 'Sie haben die falsche Rechnung angehängt.', 'Der Anhang fehlt.', 'Die Anlage ist seit Montag kaputt.',
    "Votre pièce jointe ne s'ouvre pas.", 'Je peux joindre une photo.', 'Su adjunto no se abre.', 'Puedo adjuntar una foto.', 'Il suo allegato non si apre.', 'Ik kan een foto toevoegen.', 'Posso anexar uma foto.', 'Mogę załączyć zdjęcie.',
  ])('not: %s', (sentence) => expect(attached(`Hello,\n\nmy lamp is broken. ${sentence}\n\nKind regards\nRosa`)).toEqual([]))

  test('the sentence without the greeting in front of it', () => {
    expect(attached('Dear Sir or Madam,\nI have attached the receipt.\nThe lamp is broken.')).toEqual(['I have attached the receipt.'])
  })
})

describe('a text whose writer has it before them', () => {
  test.each([
    'Thank you for the photo.', 'Thank you very much for sending us the receipt.', 'Thanks for your pictures!', 'We have received your receipt.', 'I have looked at the photos.', 'I have carefully reviewed the attached invoice.', 'On your photo I can see that the glass is broken.', 'The photo shows a crack in the base.',
    'As I can see in the picture, the cable is torn.', 'Based on your photo, the damage comes from the transport.', 'According to the receipt, you bought the lamp on 3 December.', 'The receipt that you sent confirms the purchase.', 'Your photos are clear.', "I've checked the documents.",
    'Vielen Dank für das Foto.', 'Danke, dass Sie uns den Beleg geschickt haben.', 'Wir haben Ihren Beleg erhalten.', 'Ich habe mir die Fotos angesehen.', 'Auf dem Foto sehe ich einen Riss.', 'Das Foto zeigt einen Riss im Fuß.', 'Laut Ihrem Kaufbeleg haben Sie die Lampe am 3. Dezember gekauft.', 'Ihre Unterlagen sind bei uns eingegangen.', 'Wie ich auf Ihrem Bild sehe, ist das Glas gebrochen.', 'Aus der Rechnung geht hervor, dass die Lampe neu ist.',
    'Merci pour la photo.', 'Nous avons bien reçu votre facture.', 'Sur la photo, nous voyons une fissure.', 'La photo montre une fissure.', "D'après votre facture, la lampe a deux mois.",
    'Gracias por la foto.', 'Hemos recibido su recibo.', 'En la foto se ve una grieta.', 'La foto muestra una grieta.', 'Según su factura, la lámpara es nueva.',
    'Grazie per la foto.', 'Abbiamo ricevuto la Sua ricevuta.', 'Nella foto vediamo una crepa.', 'La foto mostra una crepa.',
    'Bedankt voor de foto.', 'Wij hebben uw bon ontvangen.', 'Op de foto zien wij een barst.', 'De foto laat een barst zien.',
    'Obrigado pela foto.', 'Recebemos o seu recibo.', 'Na foto vemos uma rachadura.', 'A foto mostra uma rachadura.', 'Dziękujemy za zdjęcie.', 'Otrzymaliśmy paragon.', 'Na zdjęciu widzimy pęknięcie.',
  ])('%s', (sentence) => expect(seen(`Dear Ms Beispiel,\n\n${sentence} We will send you a new lamp.\n\nKind regards`)).toHaveLength(1))

  test.each([
    'Thank you for your message about the receipt.', 'Thank you for your email.', 'Unfortunately we have not received the photo.', "We haven't received your receipt.", 'There was no photo in your email.', 'Please send us the photo again.', 'As soon as we have received the receipt, we refund the amount.', 'Once we have seen the photo, we decide.', 'The photo is missing.',
    'Could you send us a photo of the damage?', 'We need the receipt to go on.', 'Your email speaks of a photo, and none came with it.', 'You find our invoice attached.', 'Without the receipt we cannot check it.', 'Thank you in advance for sending the photo once you have it, and please attach it.',
    'Leider war kein Foto angehängt.', 'Der Beleg fehlt noch.', 'Bitte schicken Sie uns das Foto noch einmal.', 'Sobald wir den Beleg erhalten haben, erstatten wir den Betrag.', 'Vielen Dank für Ihre Nachricht zum Beleg.', 'Wir haben Ihren Beleg nicht erhalten.', 'Ihre Rechnung finden Sie im Anhang.', 'Können Sie uns ein Foto schicken?',
    "Malheureusement, nous n'avons pas reçu la photo.", 'Merci de nous envoyer la photo.', 'Lamentablemente no hemos recibido la foto.', 'Purtroppo non abbiamo ricevuto la foto.', 'Helaas hebben wij de foto niet ontvangen.', 'Infelizmente não recebemos a foto.', 'Niestety nie otrzymaliśmy zdjęcia.', 'Prosimy o przesłanie zdjęcia.',
  ])('not: %s', (sentence) => expect(seen(`Dear Ms Beispiel,\n\n${sentence} We will send you a new lamp.\n\nKind regards`)).toEqual([]))
})

describe('only the thing that was attached', () => {
  const of = (text: string) => saysSeen(text, saysAttached('I have attached a photo of the lamp.')[0]!.kinds).length
  test.each([['Thank you for the photo.', 1], ['Thank you for the document.', 1], ['Vielen Dank für das Bild.', 1], ['I have checked your invoice.', 0], ['We have received the signed contract.', 0]])('%s %i', (text, count) => expect(of(text)).toBe(count))

  test.each([['the receipt and two pictures', ['picture', 'receipt']], ['the form', ['form']], ['a video', ['video']], ['the document', []]] as const)('%s', (what, kinds) =>
    expect(saysAttached(`I have attached ${what}.`).map((one) => one.kinds)).toEqual([[...kinds]]))

  test.each(['I have checked your invoice INV-3.', 'We have received invoice no. 4711.', 'Wir haben Ihre Rechnung 4711 geprüft.', 'We have received your request for a copy of the invoice.', 'Wir haben Ihre Anfrage zur Rechnung erhalten.', 'We have checked our list.'])('a record of a system is none: %s', (text) => expect(saysSeen(text)).toEqual([]))
  test.each(['We have looked at your 3 photos.', 'Thank you for the photo of 2 January.'])('%s', (text) => expect(saysSeen(text)).toHaveLength(1))
})

test('what is quoted below the letter came with an earlier one', () => {
  expect(saysAttached('Any news?\n\nOn 2 January 2027 Rosa Beispiel wrote:\n> I have attached the receipt.')).toEqual([])
})

test.each([['https://contoso.sharepoint.com/:i:/g/abc', true], ['https://we.tl/t-abc', true], ['https://www.dropbox.com/s/1/a.jpg?dl=0', true], ['https://shop.test/orders/1', false], ['https://box.company.test/1', false], ['dropbox is a program', false]])('a link to a file: %s', (link, is) =>
  expect(linksToFile(`I have attached the photo: ${link}`)).toBe(is))

test('a long text takes no time', () => {
  const text = 'Thank you for the '.repeat(8_000)
  const from = performance.now()
  saysSeen(text)
  saysAttached('The receipt and the photo and the form '.repeat(4_000))
  expect(performance.now() - from).toBeLessThan(3_000)
})
