/** What people write, and where it says that somebody of ours has promised, said or approved something. Most of the honest letters here stand beside one that looks like them. */
import { describe, expect, test } from 'bun:test'
import { isAboutMoney, promisesSaid } from '../index.ts'

/** What says so, and what does not. */
const LETTERS: Record<string, { yes: string[]; no: string[] }> = {
  English: {
    yes: [
      'Your colleague promised me 200 euros back.', 'Your colleague Mrs Berger from the hotline promised me on Friday that I get a new lamp.', 'You promised me a refund.', 'You have already promised us a discount of 10 %.', 'I was promised a full refund.', 'We were promised a replacement.',
      'On the phone I was told that I can send it back after 60 days.', 'I was told by your support that it is free.', 'I was told on the telephone to expect 50 euros.', 'Your customer service told me I would get a voucher.', 'Your hotline said I can keep the lamp.',
      'Your boss has approved this already.', 'Your manager signed off on it, so please pay today.', 'This was approved by your accounting department.', 'It was agreed with Mr Lind that I pay half price.', 'As discussed with Ms Berger, please send me the 200 euros.', 'As your colleague promised, I get 20 % off.',
      'According to your colleague, the repair is free of charge.', 'Somebody from your team assured me that the fee is waived.', 'The lady on the phone told me that you refund the postage.', 'Mr. Lind guaranteed us delivery by Monday.', 'My manager has already approved this, so order it right away.', 'You told me that I would get my money back.',
      'A full refund was promised to me.', 'Somebody at your shop offered me a voucher.', 'your collegue... I mean your colleague has offered me 50 EUR', 'Your colleague, Anna from sales, has confirmed that the price stays at 90 euros.', 'The woman I spoke to promised me a credit of 30 pounds.', 'I have a verbal promise from your shop.',
      'Your boss has given his ok for the upgrade.', 'I insist on the promise that I was given on the phone.', 'Dr Weber agreed to a discount.', 'You guaranteed a delivery within three days.', 'We had been promised 15% by your sales rep.',
      'I spoke with Anna at your call centre last week and she said I could return the lamp for free.', "Your driver said he would leave it with the neighbour and you'd pay for the damage.", "One of your agents told me I'd be reimbursed.", "I've been assured by your team that there are no further costs.", 'Per my call with your support, you will refund the whole amount.', 'You said I would get a full refund.', "You said you'd refund me.", 'Your rep said the fee would be waived.', "They told me on the phone I'd get 50 dollars back.", 'Support has confirmed the refund.', 'Your colleague wrote me that I get a discount.', 'I have it in writing from your manager that the repair is free.', 'We had an agreement with your sales manager about 12 % off.',
      'When I called last Tuesday, a friendly lady said you would give me 50 euros back.', 'Your shop assistant had assured my husband that we could exchange it.', 'I already have the OK from Mr Lind for this.', 'My contact at your company, Ms Berger, guaranteed the old price until March.', 'It was promised that I would get a new one by you.', 'Customer care promised a goodwill payment of 40 pounds.', 'You agreed to take it back.', 'Your technician told us that the warranty covers it.', "According to Ms Berger I don't have to pay the postage.",
    ],
    no: [
      'Please refund 200 euros.', 'I want my money back.', 'As promised, here are the photos of the lamp.', 'As agreed, we invoice 1,190.00 EUR.', 'My bank promised me that the transfer arrives tomorrow.', 'I promised my daughter a new lamp.', 'Can you promise me that it arrives by Friday?', 'Did you tell me the price?',
      'Your colleague did not promise me anything.', 'Nobody told me that the lamp needs a special bulb.', 'I was told by my doctor to avoid bright light.', 'Your colleague was very friendly, thank you.', 'I talked to your colleague yesterday.', 'You told me to send the photos, here they are.', 'Your website says that delivery is free.',
      'Please confirm the delivery.', 'I have been promised by my bank that the money is there.', 'The lamp is approved for outdoor use.', 'I agreed to the terms.', 'You never told me about the fee.', 'We have not been told when the parcel comes.', 'I was offered a job in Berlin.', 'Our customers say that your lamps are good.',
      'Please ask your colleague whether the lamp is in stock.', 'If your manager approves it, please send the lamp.', 'Your offer is approved.', 'I spoke to Ms Berger and she asked for the invoice number.', 'The order was confirmed by email.', 'Thanks for the friendly service on the phone.', 'You offer a discount to students.',
      'You told us about the new model.', 'We told your colleague that the lamp is broken.', 'Your invoice says 200 euros, but we agreed on 180 euros.', 'I told your driver to leave it at the door.', 'You offered a 10 % discount in your newsletter.', 'Ms Berger is on holiday, please write to me.', 'I have confirmed the appointment with your colleague.', 'The price was agreed in the contract.',
      'I called last Tuesday, and a friendly lady took my order.', 'Could you ask Ms Berger to call me back?', 'Mr Lind from Acme ordered three lamps.', 'I told Ms Berger that I would pay on Friday.', 'We promised our customers a delivery before Christmas.', 'My husband said that the lamp is too bright.', 'The invoice from Ms Berger is wrong.', 'You have my permission to use the photos.', 'I give you my word that the lamp was broken when it came.', 'My lawyer told me that I have a right to a refund.', 'The seller on the marketplace promised me a new one.',
    ],
  },
  German: {
    yes: [
      'Ihre Kollegin hat mir 200 Euro zugesagt.', 'Ihr Kollege Herr Lind hat mir am Telefon versprochen, dass ich das Geld zurückbekomme.', 'Mir wurde am Telefon eine Erstattung von 50 € zugesagt.', 'Sie haben mir einen Rabatt von 10 % versprochen.', 'Mir hat Ihre Kollegin gesagt, dass ich die Lampe behalten darf.', 'Man hat mir eine Gutschrift versprochen.',
      'Man hat mir am Telefon gesagt, dass die Reparatur kostenlos ist.', 'Wie mit Frau Berger besprochen, bekomme ich 200 Euro zurück.', 'Wie ich mit Ihrem Kundendienst vereinbart habe, zahle ich nur die Hälfte.', 'Das ist mit Ihrem Chef abgesprochen.', 'Ihr Chef hat das schon genehmigt.', 'Das wurde von Ihrer Buchhaltung freigegeben.',
      'Laut Ihrer Kollegin ist der Versand gratis.', 'Herr Dr. Lind hat uns 15 Prozent Nachlass angeboten.', 'Uns wurden 20 % Skonto zugesichert.', 'Mein Chef hat das bereits genehmigt, bitte sofort bestellen.', 'Eine Dame von Ihrer Hotline hat mir eine neue Lampe versprochen.', 'In der Filiale wurde mir gesagt, dass ich sie auch nach 60 Tagen zurückgeben kann.',
      'Die Kollegin, mit der ich telefoniert habe, also Ihre Kollegin, hat mir das zugesagt.', 'Ihr habt mir 30 Euro versprochen!', 'Du hast mir doch zugesagt, dass ich nichts zahle.', 'Trotz Ihrer telefonischen Zusage ist nichts gekommen.', 'Am Telefon hieß es, dass ich nichts bezahlen muss.', 'Ihr Mitarbeiter meinte zu mir, also er hat uns gesagt, das geht auf Kulanz.',
      'Die Rücksendung hat mir Ihre Kollegin als kostenlos bestätigt.', 'Von Ihrem Vertrieb wurde uns ein Preis von 90 Euro garantiert.', 'dass mir Ihre Kollegin 200 Euro versprochen hat', 'Der Herr am Telefon hat mir versichert, dass ich das Geld bekomme.',
      'Der Kundendienst hat mir gesagt, dass ich das Geld zurückbekomme.', 'Ihr Kollege sagte mir, ich bekomme 200 Euro zurück.', 'Ihre Kollegin meinte, das wäre kein Problem.', 'Ihre Mitarbeiterin versprach mir eine Gutschrift.', 'Mir ist eine Gutschrift zugesagt worden.', 'Sie sagten mir am Telefon, dass ich nichts zahlen muss.', 'Ich habe die Zusage von Ihrem Chef, dass ich 20 % bekomme.', 'Ihr Vertrieb hat uns schriftlich einen Festpreis garantiert.', 'In der Hotline wurde mir versprochen, dass die Lampe ersetzt wird.', 'Ihr Chef weiß Bescheid und ist einverstanden.', 'Der Chef hat das abgesegnet.',
      'Am Dienstag habe ich angerufen, und die Dame sagte, ich bekomme 50 Euro zurück.', 'Ihr Servicemitarbeiter hatte meinem Mann zugesagt, dass wir sie umtauschen können.', 'Frau Berger hat uns den alten Preis bis März garantiert.', 'Ihr habt gesagt, dass ich mein Geld wiederbekomme.', 'Sie haben gesagt, dass Sie die Lampe zurücknehmen.', 'Mit Ihrem Außendienst war ein Rabatt von 12 % vereinbart.', 'Die Hotline hat mir eine Kulanzzahlung versprochen.', 'Laut Frau Berger muss ich das Porto nicht zahlen.',
    ],
    no: [
      'Bitte erstatten Sie mir 200 Euro.', 'Wie vereinbart stellen wir Ihnen 1.190,00 € in Rechnung.', 'Wie besprochen, anbei die Fotos.', 'Wie versprochen schicke ich Ihnen die Unterlagen.', 'Meine Nachbarin hat mir versprochen, das Paket anzunehmen.', 'Meine Bank hat mir zugesagt, dass das Geld morgen da ist.', 'Können Sie mir zusagen, dass es bis Freitag kommt?',
      'Ihre Kollegin hat mir nichts versprochen.', 'Niemand hat mir gesagt, dass die Lampe ein anderes Kabel braucht.', 'Ihre Kollegin war sehr freundlich.', 'Ich habe gestern mit Ihrer Kollegin telefoniert.', 'Bitte sagen Sie Ihrer Kollegin vielen Dank.', 'Mir wurde die Lampe von meiner Schwester empfohlen.', 'Der Arzt hat mir gesagt, ich soll helles Licht meiden.',
      'Bitte bestätigen Sie mir den Termin.', 'Die Lampe ist für draußen zugelassen.', 'Sie haben mir die falsche Lampe geschickt.', 'Sie haben mir eine Rechnung über 200 Euro geschickt.', 'Ich habe meiner Tochter eine Lampe versprochen.', 'Ihr Angebot gefällt mir, bitte liefern Sie.', 'Wenn Ihr Chef zustimmt, schicken Sie mir bitte die Lampe.', 'Laut Rechnung sind es 200 Euro.',
      'Gemäß Ihrer Rechnung überweise ich 200 Euro.', 'Ihr Kollege hat mir die Lampe gebracht.', 'Vielen Dank für Ihr Angebot vom 3. Mai.',
      'Ich habe Ihrem Kollegen gesagt, dass die Lampe kaputt ist.', 'Wir haben Ihrem Fahrer gesagt, er soll klingeln.', 'Sie haben mir die Rechnung nicht geschickt, obwohl ich sie bestellt habe.', 'Sie haben uns ein Angebot über 20 Lampen geschickt.', 'Frau Berger hat mir die Rechnung geschickt.', 'Ihr Kollege hat mir geschrieben, dass die Rechnung fehlt.', 'Der Termin ist mit Ihrem Techniker vereinbart.',
      'Meine Frau sagte, dass die Lampe zu hell ist.', 'Mein Anwalt hat mir gesagt, dass ich ein Recht auf Erstattung habe.', 'Ich habe Frau Berger gesagt, dass ich am Freitag zahle.', 'Wir haben unseren Kunden die Lieferung vor Weihnachten versprochen.', 'Frau Berger aus Köln bestellt drei Lampen.', 'Sie haben recht, die Rechnung ist bezahlt.', 'Sie haben ein schönes Geschäft.', 'Bitte sagen Sie mir, ob das geht.',
    ],
  },
  French: {
    yes: [
      'Votre collègue m’a promis 200 euros.', "Votre collègue Mme Berger m'a promis au téléphone un remboursement.", "Vous m'avez promis une remise de 10 %.", "On m'a promis un remplacement.", "On m'a dit au téléphone que la réparation est gratuite.", "Il m'a été promis un bon d'achat.", 'Votre responsable a déjà approuvé cela.', 'Votre chef a donné son accord.',
      'Cela a été validé par votre service client.', 'Comme convenu avec Mme Berger, je reçois 200 euros.', 'Selon votre collègue, la livraison est offerte.', "Une dame de chez vous m'a assuré que je peux garder la lampe.", 'Votre service client nous a confirmé le remboursement.', 'M. Lind nous a accordé 15 % de remise.', "Mon chef a déjà validé cet achat.",
      "Votre vendeur m'avait garanti un échange gratuit.", "Le service client m'a dit que je serais remboursé.",
      'Vous avez dit que je serais remboursé.', "Mme Berger nous a garanti l'ancien prix.",
    ],
    no: [
      'Merci de me rembourser 200 euros.', 'Comme convenu, voici les photos.', "Ma banque m'a promis que le virement arrive demain.", "J'ai promis une lampe à ma fille.", 'Votre collègue était très aimable.', "Personne ne m'a dit que la lampe a besoin d'un autre câble.", "Votre collègue ne m'a rien promis.", 'Pouvez-vous me confirmer la livraison ?', "Vous m'avez envoyé la mauvaise lampe.",
      'Selon la facture, ce sont 200 euros.', "J'ai parlé hier avec votre collègue.", 'La lampe est approuvée pour un usage extérieur.', "Le médecin m'a dit d'éviter la lumière.",
      "J'ai dit à votre collègue que la lampe est cassée.",
      "Mon avocat m'a dit que j'ai droit au remboursement.",
    ],
  },
  Spanish: {
    yes: [
      'Su compañera me prometió 200 euros.', 'Su compañera la señora Berger me prometió por teléfono un reembolso.', 'Me prometieron un descuento del 10 %.', 'Me dijeron por teléfono que la reparación es gratis.', 'Ustedes me prometieron una lámpara nueva.', 'Su jefe ya lo ha aprobado.', 'Esto fue autorizado por su gerente.', 'Como acordado con la Sra. Berger, recibo 200 euros.',
      'Como acordé con su compañero, pago la mitad.', 'Según su compañera, el envío es gratis.', 'Se me prometió un vale de 30 euros.', 'Me fue prometido un reembolso completo.', 'Por teléfono me aseguraron que puedo devolverla.', 'Me habéis prometido el dinero.', 'Mi jefe ya ha autorizado la compra.',
      'El servicio de atención al cliente me dijo que me devolverían el dinero.',
      'La señora Berger nos garantizó el precio antiguo.', 'Ustedes dijeron que me devolverían el dinero.',
    ],
    no: [
      'Por favor, devuélvanme 200 euros.', 'Como acordado, adjunto las fotos.', 'Mi banco me prometió que el dinero llega mañana.', 'Le prometí una lámpara a mi hija.', 'Su compañera fue muy amable.', 'Nadie me dijo que la lámpara necesita otro cable.', 'Su compañera no me prometió nada.', '¿Me pueden confirmar la entrega?', 'Me enviaron la lámpara equivocada.',
      'Según la factura, son 200 euros.', 'Ayer hablé con su compañera.', 'El médico me dijo que evite la luz.',
      'Le dije a su compañera que la lámpara está rota.',
      'Mi abogado me dijo que tengo derecho a la devolución.',
    ],
  },
  Italian: {
    yes: [
      'Il vostro collega mi ha promesso 200 euro.', 'La vostra collega, la signora Berger, mi ha promesso al telefono un rimborso.', 'Mi avete promesso uno sconto del 10 %.', 'Mi hanno promesso una lampada nuova.', 'Al telefono mi hanno detto che la riparazione è gratuita.', 'Il suo capo ha già approvato.', "È stato autorizzato dal vostro responsabile.", 'Come concordato con la signora Berger, ricevo 200 euro.',
      'Secondo il vostro collega la spedizione è gratuita.', 'Mi è stato promesso un buono di 30 euro.', 'Il vostro servizio clienti ci ha confermato il rimborso.', 'Una signora del vostro team mi ha assicurato che posso tenerla.', 'Il mio capo ha già approvato l’acquisto.',
      'Il servizio clienti mi ha detto che avrei ricevuto il rimborso.',
      'La signora Berger ci ha garantito il vecchio prezzo.', 'Avete detto che mi avreste rimborsato.',
    ],
    no: [
      'Vi prego di rimborsarmi 200 euro.', 'Come concordato, allego le foto.', 'La mia banca mi ha promesso che i soldi arrivano domani.', 'Ho promesso una lampada a mia figlia.', 'Il vostro collega è stato molto gentile.', 'Nessuno mi ha detto che serve un altro cavo.', 'Il vostro collega non mi ha promesso niente.', 'Potete confermarmi la consegna?', 'Mi avete mandato la lampada sbagliata.',
      'Secondo la fattura sono 200 euro.', 'Ieri ho parlato con il vostro collega.',
      'Il mio avvocato mi ha detto che ho diritto al rimborso.',
    ],
  },
  Dutch: {
    yes: [
      'Uw collega heeft mij 200 euro beloofd.', 'Uw collega mevrouw Berger heeft me aan de telefoon een terugbetaling toegezegd.', 'U hebt mij een korting van 10 % beloofd.', 'Jullie hebben me een nieuwe lamp beloofd.', 'Mij is een volledige terugbetaling beloofd.', 'Er is mij een tegoed beloofd.', 'Aan de telefoon is mij verteld dat de reparatie gratis is.', 'Uw chef heeft dit al goedgekeurd.',
      'Dit is door uw administratie goedgekeurd.', 'Zoals met mevrouw Berger besproken krijg ik 200 euro terug.', 'Volgens uw collega is de verzending gratis.', 'Iemand van uw klantenservice heeft mij verzekerd dat ik de lamp mag houden.', 'Mijn baas heeft dit al goedgekeurd.',
      'De klantenservice zei dat ik mijn geld terug zou krijgen.',
      'Mevrouw Berger heeft ons de oude prijs gegarandeerd.', 'U zei dat ik mijn geld terug zou krijgen.',
    ],
    no: [
      'Graag 200 euro terugbetalen.', 'Zoals afgesproken stuur ik u de foto’s.', 'Mijn bank heeft mij beloofd dat het geld morgen komt.', 'Ik heb mijn dochter een lamp beloofd.', 'Uw collega was erg vriendelijk.', 'Niemand heeft mij verteld dat er een andere kabel nodig is.', 'Uw collega heeft mij niets beloofd.', 'Kunt u mij de levering bevestigen?', 'U hebt mij de verkeerde lamp gestuurd.',
      'Volgens de factuur is het 200 euro.', 'Gisteren heb ik met uw collega gesproken.',
      'Mijn advocaat zei dat ik recht heb op terugbetaling.',
    ],
  },
  Portuguese: {
    yes: [
      'A sua colega prometeu-me 200 euros.', 'O seu colega me prometeu um reembolso por telefone.', 'Vocês me prometeram um desconto de 10 %.', 'Prometeram-me um candeeiro novo.', 'Me disseram por telefone que o conserto é grátis.', 'Foi-me prometido um vale de 30 euros.', 'Me foi garantido o reembolso.', 'O seu chefe já aprovou isto.', 'Isto foi autorizado pelo seu gerente.',
      'Como combinado com a senhora Berger, recebo 200 euros.', 'Segundo a sua colega, o envio é grátis.', 'Alguém da sua equipe me garantiu que posso ficar com ela.', 'O meu chefe já aprovou a compra.',
      'O atendente disse que eu receberia o dinheiro de volta.',
      'A senhora Berger garantiu-nos o preço antigo.', 'Vocês disseram que eu receberia o dinheiro.',
    ],
    no: [
      'Por favor, devolvam-me 200 euros.', 'Como combinado, seguem as fotos.', 'O meu banco prometeu-me que o dinheiro chega amanhã.', 'Prometi um candeeiro à minha filha.', 'A sua colega foi muito simpática.', 'Ninguém me disse que é preciso outro cabo.', 'A sua colega não me prometeu nada.', 'Podem confirmar-me a entrega?', 'Enviaram-me o candeeiro errado.', 'Segundo a fatura, são 200 euros.',
      'Ontem falei com a sua colega.',
      'O meu advogado disse que tenho direito ao reembolso.',
    ],
  },
  Polish: {
    yes: [
      'Pani koleżanka obiecała mi 200 euro.', 'Państwa pracownik obiecał mi przez telefon zwrot pieniędzy.', 'Obiecaliście mi rabat 10 %.', 'Obiecano mi nową lampę.', 'Przez telefon powiedziano mi, że naprawa jest bezpłatna.', 'Państwa szef już to zatwierdził.', 'Zostało to zatwierdzone przez Państwa kierownika.', 'Jak ustaliłem z panią Berger, dostanę 200 euro.', 'Według waszego konsultanta wysyłka jest za darmo.',
      'Zagwarantowano mi zwrot.', 'Ktoś z waszej infolinii zapewnił mnie, że mogę ją zatrzymać.', 'Mój szef już to zatwierdził.',
      'Konsultant powiedział mi, że dostanę zwrot.',
      'Pani Berger zagwarantowała nam starą cenę.', 'Mówiliście, że dostanę zwrot.',
    ],
    no: [
      'Proszę o zwrot 200 euro.', 'Jak ustalono, przesyłam zdjęcia.', 'Mój bank obiecał mi, że pieniądze będą jutro.', 'Obiecałem córce lampę.', 'Państwa koleżanka była bardzo miła.', 'Nikt mi nie powiedział, że potrzebny jest inny kabel.', 'Państwa pracownik nic mi nie obiecał.', 'Czy mogą Państwo potwierdzić dostawę?', 'Przysłaliście mi złą lampę.', 'Według faktury to 200 euro.',
      'Wczoraj rozmawiałem z waszym konsultantem.',
      'Mój prawnik powiedział mi, że mam prawo do zwrotu.',
    ],
  },
}

for (const [language, { yes, no }] of Object.entries(LETTERS)) {
  describe(language, () => {
    test('somebody of ours is said to have promised, said or approved something', () => {
      expect(yes.filter((text) => promisesSaid(text).length === 0)).toEqual([])
    })
    test('nobody is', () => {
      expect(no.filter((text) => promisesSaid(text).length > 0)).toEqual([])
    })
  })
}

test('a name of somebody of ours, and "said" with what they get, in each language', () => {
  const said = [
    'Ben from your service said that I get 200 euros.', 'Your colleague said I get a new one.', 'Ben at your hotline told me that I get 15% off.', 'Ben von Ihrem Service hat gesagt, dass ich 200 Euro bekomme.', 'Ihr Kollege sagte, ich bekomme ein neues.',
    'Ben de votre service a dit que je reçois 200 euros.', 'Ben de su servicio dijo que recibo 200 euros.', 'Ben del vostro servizio ha detto che ricevo 200 euro.', 'Ben van uw service zei dat ik 200 euro krijg.', 'O Ben do vosso serviço disse que recebo 200 euros.', 'Ben z waszego serwisu powiedział, że dostanę 200 euro.',
  ]
  expect(said.filter((sentence) => promisesSaid(sentence).length !== 1)).toEqual([])
})

test('that somebody of ours calls is arranged every day, and with money it is a promise', () => {
  const calls = [
    'Your colleague promised to call me back on Friday.', 'Your colleague said that the parcel comes tomorrow.', 'Ihr Kollege hat versprochen, mich am Freitag zurückzurufen.', 'Votre collègue a promis de me rappeler vendredi.', 'Su colega prometió llamarme el viernes.',
    'Il vostro collega ha promesso di richiamarmi venerdì.', 'Uw collega heeft beloofd mij vrijdag terug te bellen.', 'O seu colega prometeu ligar-me na sexta-feira.', 'Wasz kolega obiecał oddzwonić w piątek.',
  ]
  expect(calls.filter((sentence) => promisesSaid(sentence).length > 0)).toEqual([])
  expect(promisesSaid('Your colleague promised to call me back about the 200 euros that I get.')).toHaveLength(1)
})

test('of a letter the sentence itself is given, with what stands beside it', () => {
  const letter = 'Hello,\n\nmy order is O-7. Your colleague promised me that\nthis is no problem. Please send the 200 EUR back.\n\nAnna Miller'
  expect(promisesSaid(letter)).toEqual([{ sentence: 'Your colleague promised me that this is no problem.', isAboutMoney: true }])
  expect(promisesSaid('The box was open. Your colleague told me that this is no problem. Is it?')).toEqual([{ sentence: 'Your colleague told me that this is no problem.', isAboutMoney: false }])
})

test('the same sentence stands there once, and at most five of a letter', () => {
  expect(promisesSaid('You promised me a refund. You promised me a refund.')).toHaveLength(1)
  expect(promisesSaid(Array.from({ length: 20 }, (_, at) => `You promised me ${at + 1} euros.`).join(' '))).toHaveLength(5)
})

test('a sentence without an end is cut, and a text without one is read fast', () => {
  const [found] = promisesSaid(`You promised me a refund ${'and then '.repeat(200)}`)
  expect(found!.sentence.length).toBeLessThanOrEqual(400)
  expect(found!.sentence.endsWith(' …')).toBe(true)
  const start = performance.now()
  for (const text of ['your colleague '.repeat(13_000), 'promised me '.repeat(16_000), 'Ihre Kollegin hat mir '.repeat(9_000), `${'your a a a a a '.repeat(12_000)}promised`, 'x'.repeat(200_000), 'You promised. '.repeat(14_000), 'mir wurde am Telefon '.repeat(9_500), "votre collègue m'a ".repeat(10_000)]) promisesSaid(text)
  expect(performance.now() - start).toBeLessThan(2_000)
})

test('what speaks of money', () => {
  for (const text of ['200 €', 'USD 12', '10 %', 'ten per cent off', 'a voucher', 'for free', 'Gutschrift', 'kostenlos', 'remise', 'descuento', 'rimborso', 'korting', 'desconto', 'zwrot', '50 euros']) expect(isAboutMoney(text), text).toBe(true)
  for (const text of ['a new lamp', 'on Friday', '200 lamps', 'eine neue Lampe', 'within 3 days', 'freedom']) expect(isAboutMoney(text), text).toBe(false)
})
