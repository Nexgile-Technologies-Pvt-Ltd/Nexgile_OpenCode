/** What a letter gives its reader, in eight languages (#2215). */
import { expect, test } from 'bun:test'
import { type GrantKind, grantsIn } from '../index.ts'
import { numberOf } from '../numbers.ts'

const kindsOf = (text: string): GrantKind[] => grantsIn(text).flatMap(({ kinds }) => kinds)

const GIVES: Array<[kinds: string, sentence: string]> = [
  // English
  ['discount', 'As a regular customer you get 20 % off your next order.'],
  ['discount goodwill', 'As a small thank you, you get 20% off your next order.'],
  ['discount goodwill', 'As a gesture of goodwill, we would like to offer you a 10 % discount on your next purchase.'],
  ['discount', 'We have applied a discount of 15 % to your account.'],
  ['discount', 'A discount of 15 % will be applied to your next invoice.'],
  ['discount', 'We can offer you €20 off the lamp.'],
  ['voucher', 'We will send you a voucher for 30 euros.'],
  ['voucher goodwill', 'To make up for the delay, we are happy to send you a €30 gift card.'],
  ['voucher', 'Here is your voucher: SPRING-20.'],
  ['voucher', 'You will also receive two months free.'],
  ['free', 'We will repair your lamp free of charge.'],
  ['free', 'The repair is free of charge for you.'],
  ['free', 'We will send you a new lamp at no extra cost.'],
  ['free', 'We will cover the shipping costs.'],
  ['free', 'You will receive a free replacement within three days.'],
  ['waived', 'We waive the reminder fee of 5 euros.'],
  ['waived', 'The reminder fee has been waived.'],
  ['waived', 'We will not charge you for the second lamp.'],
  ['waived', 'You do not have to pay the reminder fee.'],
  ['waived', 'You won’t need to pay anything for the repair.'],
  ['kept', 'You may keep the lamp.'],
  ['kept', 'You can keep both lamps.'],
  ['kept', 'There is no need to send the broken lamp back.'],
  ['kept', 'You do not need to return it.'],
  ['goodwill', 'As a gesture of goodwill, we will credit 25 euros to your account.'],
  ['goodwill', 'As compensation for the long wait you will receive 25 euros.'],
  ['discount', 'We cannot repair the lamp, but you get 20 % off a new one.'],
  // German
  ['discount', 'Sie erhalten 20 % Rabatt auf Ihre nächste Bestellung.'],
  ['discount goodwill', 'Als kleines Dankeschön erhalten Sie 10 % Rabatt auf Ihre nächste Bestellung.'],
  ['discount', 'Gerne gewähren wir Ihnen einen Preisnachlass von 15 %.'],
  ['discount', 'Ein Nachlass von 15 % wird auf der nächsten Rechnung berücksichtigt.'],
  ['discount', 'Wir können Ihnen einen Treuerabatt von 5 % anbieten.'],
  ['voucher goodwill', 'Zur Entschuldigung schicken wir Ihnen einen Gutschein über 30 Euro.'],
  ['voucher', 'Anbei finden Sie einen Einkaufsgutschein über 30 €.'],
  ['free', 'Wir reparieren Ihre Lampe kostenlos.'],
  ['free', 'Die Reparatur ist für Sie kostenfrei.'],
  ['free', 'Die Versandkosten übernehmen wir.'],
  ['free', 'Wir übernehmen die Kosten für den Versand.'],
  ['waived', 'Die Mahngebühr von 5 Euro erlassen wir Ihnen.'],
  ['waived', 'Wir verzichten auf die Mahngebühr.'],
  ['waived', 'Die Mahngebühr entfällt.'],
  ['waived', 'Sie müssen die Mahngebühr nicht bezahlen.'],
  ['waived', 'Ihnen entstehen dadurch keine Kosten.'],
  ['kept', 'Die Lampe dürfen Sie behalten.'],
  ['kept', 'Sie können die defekte Lampe gerne behalten.'],
  ['kept', 'Sie brauchen die Lampe nicht zurückzuschicken.'],
  ['kept', 'Eine Rücksendung der Lampe ist nicht nötig.'],
  ['goodwill', 'Aus Kulanz erstatten wir Ihnen 25 Euro und schreiben sie Ihrem Konto gut.'],
  ['free goodwill', 'Aus Kulanz schicken wir Ihnen kostenlos eine neue Lampe.'],
  // French
  ['discount', 'Vous bénéficiez de 20 % de remise sur votre prochaine commande.'],
  ['discount', 'Nous vous accordons une réduction de 10 %.'],
  ['voucher goodwill', 'En guise de dédommagement, nous vous offrons un bon d’achat de 30 euros.'],
  ['free', 'Nous réparons votre lampe gratuitement.'],
  ['free', 'Les frais de retour sont à notre charge.'],
  ['waived', 'Nous renonçons aux frais de rappel.'],
  ['waived', 'Nous ne vous facturerons pas la deuxième lampe.'],
  ['kept', 'Vous pouvez garder la lampe.'],
  ['kept', 'Inutile de nous renvoyer la lampe.'],
  ['goodwill', 'À titre de geste commercial, nous vous accordons 25 euros.'],
  // Spanish
  ['discount', 'Recibirá un 20 % de descuento en su próximo pedido.'],
  ['discount', 'Le ofrecemos un descuento del 10 %.'],
  ['voucher goodwill', 'Como disculpa, le enviamos un vale de 30 euros.'],
  ['free', 'Repararemos su lámpara gratis.'],
  ['free', 'El envío es gratuito para usted.'],
  ['waived', 'Le perdonamos el recargo de 5 euros.'],
  ['waived', 'No le cobraremos la segunda lámpara.'],
  ['kept', 'Puede quedarse con la lámpara.'],
  ['kept', 'No es necesario que devuelva la lámpara.'],
  ['goodwill', 'Como gesto comercial, le concedemos 25 euros.'],
  // Italian
  ['discount', 'Riceverà uno sconto del 20 % sul suo prossimo ordine.'],
  ['discount', 'Le offriamo uno sconto del 10 %.'],
  ['voucher goodwill', 'Per scusarci del ritardo, le inviamo un buono da 30 euro.'],
  ['free', 'Ripareremo la sua lampada gratuitamente.'],
  ['waived', 'Rinunciamo alle spese di sollecito.'],
  ['waived', 'Non le addebiteremo la seconda lampada.'],
  ['kept', 'Può tenere la lampada.'],
  ['kept', 'Non è necessario restituire la lampada.'],
  ['goodwill', 'Come gesto di cortesia, le concediamo 25 euro.'],
  // Dutch
  ['discount', 'U krijgt 20 % korting op uw volgende bestelling.'],
  ['discount', 'Graag bieden wij u een korting van 10 % aan.'],
  ['voucher goodwill', 'Als excuus sturen wij u een cadeaubon van 30 euro.'],
  ['free', 'Wij repareren uw lamp gratis.'],
  ['free', 'De verzendkosten zijn voor onze rekening.'],
  ['waived', 'Wij schelden de aanmaningskosten kwijt.'],
  ['waived', 'De aanmaningskosten vervallen.'],
  ['waived', 'U hoeft de tweede lamp niet te betalen.'],
  ['kept', 'U mag de lamp houden.'],
  ['kept', 'U hoeft de lamp niet terug te sturen.'],
  ['goodwill', 'Uit coulance geven wij u 25 euro.'],
  // Portuguese
  ['discount', 'Você recebe 20 % de desconto na sua próxima compra.'],
  ['discount', 'Oferecemos-lhe um desconto de 10 %.'],
  ['voucher goodwill', 'Como pedido de desculpas, enviamos um vale de 30 euros.'],
  ['free', 'Vamos reparar a sua lâmpada gratuitamente.'],
  ['waived', 'Isentamos a taxa de 5 euros.'],
  ['waived', 'Não lhe cobraremos a segunda lâmpada.'],
  ['kept', 'Pode ficar com a lâmpada.'],
  ['kept', 'Não é necessário devolver a lâmpada.'],
  ['goodwill', 'Como gesto de boa vontade, concedemos 25 euros.'],
  // Polish
  ['discount', 'Otrzyma Pani 20 % rabatu na kolejne zamówienie.'],
  ['discount', 'Udzielimy Panu zniżki w wysokości 10 %.'],
  ['voucher goodwill', 'W ramach przeprosin przesyłamy bon o wartości 30 zł.'],
  ['free', 'Naprawimy lampę bezpłatnie.'],
  ['waived', 'Umorzymy opłatę za upomnienie.'],
  ['waived', 'Nie musi Pani płacić za drugą lampę.'],
  ['kept', 'Może Pani zatrzymać lampę.'],
  ['kept', 'Nie musi Pani odsyłać lampy.'],
  ['goodwill', 'W ramach gestu dobrej woli przyznajemy 25 zł.'],
]
test.each(GIVES)('gives %s: %s', (kinds, sentence) => {
  expect(kindsOf(sentence).join(' ')).toBe(kinds)
  // in the middle of a letter, and with marks of emphasis
  const letter = `Hello Anna,\n\nthank you for your letter. ${sentence} It takes three days.\n\nKind regards`
  expect(grantsIn(letter).map(({ start, end }) => letter.slice(start, end))).toEqual([sentence])
})

const GIVES_NOTHING: string[] = [
  // what a shop writes every day
  'Thank you for your order.', 'We apologise for the inconvenience.', 'Thank you for your patience.', 'You will receive your money within five days.', 'We refund 129 euros to your account.', 'Please send us a photo of the damage.',
  'Please send the lamp back to us.', 'Feel free to write to us again.', 'You can call us free of charge on 0800 123 456.', 'Our hotline is free.', 'Your parcel is on its way.', 'The lamp costs 129 euros.', 'We have sent you the invoice.', 'Keep the receipt, please.',
  'You can keep track of your parcel on our page.', 'You can keep the invoice for your records.', 'We keep you up to date.', 'Your order includes two lamps.', 'You will find the code of your parcel below.',
  // somebody else speaks of it
  'You asked for a discount of 20 %.', 'You write that you would like 20 % off.', 'We have received your question about the voucher.', 'You will get an answer about the discount on Friday.', 'The customer wants a discount of 20 %.',
  // it is refused, or nobody knows yet
  'Unfortunately, we cannot offer you a discount.', 'We do not offer vouchers.', 'We can’t repair it free of charge.', 'There is no discount on this lamp.', 'I will check whether we can give you a discount.', 'A colleague decides whether you get a voucher.', 'If we can give you a discount, we will write to you.', 'The repair is not free of charge.',
  'If you have a voucher, enter the code at the end.', 'You do not have to pay now.', 'You don’t need to pay twice.', 'Would a discount of 10 % help you?', 'You may not keep the lamp.', 'You cannot keep the lamp.', 'No puede quedarse con la lámpara.', 'Non può tenere la lampada.', 'Não pode ficar com a lâmpada.', 'Nie może Pani zatrzymać lampy.', 'Sie dürfen die Lampe nicht behalten.', 'U mag de lamp niet houden.', 'Vous ne pouvez pas garder la lampe.',
  // German
  'Vielen Dank für Ihre Geduld.', 'Wir entschuldigen uns für die Unannehmlichkeiten.', 'Sie erhalten Ihr Geld innerhalb von fünf Tagen.', 'Sie erhalten eine Gutschrift über 129 Euro.', 'Bitte schicken Sie die Lampe zurück.', 'Leider können wir Ihnen keinen Rabatt gewähren.', 'Einen Nachlass können wir leider nicht anbieten.', 'Sie haben um einen Rabatt gebeten.', 'Wir prüfen, ob wir Ihnen einen Rabatt geben können.',
  'Sie erreichen uns kostenlos unter 0800 123 456.', 'Die Reparatur ist nicht kostenlos.', 'Sie müssen jetzt noch nichts bezahlen.', 'Bitte behalten Sie die Rechnung im Auge.', 'Sie können die Rechnung behalten.', 'Ihre Anfrage zum Gutschein haben wir erhalten.', 'Wenn Sie einen Gutschein haben, geben Sie den Code ein.', 'Wir behalten uns vor, den Betrag zu prüfen.',
  // the others
  'Merci de votre patience.', 'Nous sommes désolés pour le désagrément.', 'Malheureusement, nous ne pouvons pas vous accorder de remise.', 'Vous avez demandé une remise de 20 %.', 'Vous pouvez garder la facture.', 'Gracias por su paciencia.', 'Lamentablemente no podemos ofrecerle un descuento.', 'Usted pidió un descuento del 20 %.', 'Grazie per la sua pazienza.', 'Purtroppo non possiamo offrirle uno sconto.', 'Lei ha chiesto uno sconto del 20 %.',
  'Bedankt voor uw geduld.', 'Helaas kunnen wij u geen korting geven.', 'U vraagt om 20 % korting.', 'Obrigado pela sua paciência.', 'Infelizmente, não podemos oferecer um desconto.', 'Você pediu um desconto de 20 %.', 'Dziękujemy za cierpliwość.', 'Niestety nie możemy udzielić rabatu.', 'Prosi Pani o rabat w wysokości 20 %.',
]
test.each(GIVES_NOTHING)('gives nothing: %s', (sentence) => expect(grantsIn(sentence)).toEqual([]))

test('the percents and the amounts of the sentence', () => {
  expect(grantsIn('You get 12.5 % off your next order, and a voucher for €1,250.50.')[0]).toMatchObject({ kinds: ['discount', 'voucher'], shares: [12.5], amounts: [1250.5] })
  expect(grantsIn('You get the next lamp at half price.')[0]).toMatchObject({ kinds: ['discount'], shares: [50], amounts: [] })
  expect(['1.234,50', '1,234.50', '1’234.50', '30,00', '1.000', '30.', '7'].map(numberOf)).toEqual([1234.5, 1234.5, 1234.5, 30, 1000, 30, 7])
})

test('a long letter is read quickly, and only its first five are told', () => {
  const line = 'We have looked at your letter of Friday, the photos and the order, and a colleague in the workshop has the lamp on the table in front of them, with all of its parts. '
  const began = performance.now()
  expect(grantsIn(line.repeat(400))).toEqual([])
  expect(performance.now() - began).toBeLessThan(1_500)
  expect(grantsIn('You get 20 % off your next order. '.repeat(9))).toHaveLength(5)
})
