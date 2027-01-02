import { describe, expect, test } from 'bun:test'
import { colleagueSaysHow, saysHowItStands, type StandsKind } from '../index.ts'

const kindsOf = (text: string): string => [...new Set(saysHowItStands(text).map(({ kind }) => kind))].join(' ')

/** What a letter of ours says. */
const SAYS: Record<string, Partial<Record<StandsKind, string[]>>> = {
  English: {
    on_its_way: ['Good news, your lamp is on its way to you.', 'Your order B-7 is in transit.', 'Your parcel is already out for delivery.', 'Your desk chair is currently on its way.'],
    sent: ['Your lamp was shipped on Monday.', 'We have sent your order on 3 January.', 'Your parcel has already been dispatched.', 'The order B-7 has been handed over to the carrier.', 'Your lamp left our warehouse yesterday.', "We've shipped your lamp this morning."],
    delivered: ['Your parcel was delivered on Tuesday.', 'The lamp has been delivered to your neighbour.', 'Your order arrived yesterday.', 'You received your order on 2 January.'],
    not_sent: ['Your lamp has not been shipped yet.', "Your order hasn't left our warehouse yet.", 'Your order is still being packed.', 'Your parcel is currently being prepared.', 'We have not yet sent your lamp.', 'Your lamp is not on its way yet.'],
    paid: ['Your invoice has been paid.', 'We have received your payment.'],
    unpaid: ['Invoice R-7 is still open.', 'Your invoice is overdue.', 'We have not received your payment yet.', 'The amount is still outstanding.', 'Please pay the invoice by 15 January.', 'No payment has been received so far.'],
    refunded: ['We have refunded you 129 euros.', 'Your refund was issued on Monday.', 'The money has been transferred to your account.', 'We have already issued the refund.', 'Your refund is on its way.'],
    came_back: ['Your return has arrived.', 'We have received your return.'],
    not_back: ['We have not received your return yet.', 'Your return has not arrived yet.', 'We are still waiting for your return.'],
    ended: ['Your contract has been cancelled.', 'Your subscription was terminated on 31 December.'],
    running: ['Your contract is still active.', 'Your subscription remains valid.', 'Your contract has not been cancelled.', 'Your policy is in force.'],
    approved: ['Your application was approved.', 'Your leave request for July has been approved.', 'We have approved your loan.', 'Your expense report has been accepted.'],
    refused: ['Your application was rejected.', 'Unfortunately, your request was declined.', 'We have declined your claim.', 'Your request was not approved.'],
    in_review: ['Your application is still being reviewed.', 'Your claim is under review.', 'We are currently checking your application.', 'Your request is pending.'],
    in_stock: ['The lamp is in stock.', 'We have the lamp Luna in stock.', 'The lamp is available again.', 'The chair is back in stock.'],
    sold_out: ['The lamp is sold out.', 'Unfortunately the lamp is out of stock.', 'The lamp is no longer available.', "We don't have the lamp in stock."],
  },
  German: {
    on_its_way: ['Ihre Lampe ist unterwegs.', 'Ihre Bestellung B-7 ist bereits auf dem Weg zu Ihnen.', 'Gute Nachrichten: Ihr Paket ist in der Zustellung.'],
    sent: ['Ihre Lampe wurde am Montag versandt.', 'Wir haben Ihre Bestellung gestern verschickt.', 'Ihr Paket wurde bereits an den Versand übergeben.', 'Die Bestellung B-7 ist am 3. Januar versendet worden.', 'Ihre Lampe hat unser Lager verlassen.'],
    delivered: ['Ihr Paket wurde am Dienstag zugestellt.', 'Ihre Lampe wurde gestern geliefert.', 'Ihre Bestellung ist am Montag angekommen.'],
    not_sent: ['Ihre Lampe wurde noch nicht versandt.', 'Ihre Bestellung wird gerade gepackt.', 'Ihr Paket ist noch in unserem Lager.', 'Wir haben Ihre Bestellung noch nicht verschickt.', 'Ihre Bestellung hat unser Lager noch nicht verlassen.'],
    paid: ['Ihre Zahlung ist eingegangen.', 'Die Rechnung ist bezahlt.'],
    unpaid: ['Die Rechnung R-7 ist noch offen.', 'Ihre Rechnung ist überfällig.', 'Wir haben noch keine Zahlung erhalten.', 'Bitte überweisen Sie den Betrag bis zum 15. Januar.', 'Die Rechnung wurde noch nicht bezahlt.'],
    refunded: ['Wir haben Ihnen 129 Euro erstattet.', 'Die Erstattung wurde am Montag veranlasst.', 'Der Betrag wurde Ihrem Konto gutgeschrieben.', 'Ihr Geld wurde zurücküberwiesen.'],
    came_back: ['Ihre Rücksendung ist eingegangen.'],
    not_back: ['Ihre Rücksendung ist noch nicht eingegangen.', 'Wir warten noch auf Ihre Retoure.', 'Ihre Retoure ist noch nicht bei uns angekommen.'],
    ended: ['Ihr Vertrag wurde gekündigt.'],
    running: ['Ihr Vertrag läuft weiter.', 'Ihr Abo ist weiterhin aktiv.', 'Ihr Vertrag wurde nicht gekündigt.'],
    approved: ['Ihr Antrag wurde genehmigt.', 'Wir haben Ihren Urlaub genehmigt.', 'Ihre Spesenabrechnung ist freigegeben.'],
    refused: ['Ihr Antrag wurde leider abgelehnt.', 'Wir haben Ihren Antrag abgelehnt.', 'Ihr Urlaubsantrag wurde nicht genehmigt.'],
    in_review: ['Ihr Antrag wird derzeit geprüft.', 'Ihr Antrag ist noch in Bearbeitung.', 'Wir prüfen Ihren Antrag.'],
    in_stock: ['Die Lampe ist auf Lager.', 'Wir haben die Lampe auf Lager.', 'Die Lampe ist sofort lieferbar.', 'Der Stuhl ist wieder verfügbar.'],
    sold_out: ['Die Lampe ist leider ausverkauft.', 'Die Lampe ist derzeit nicht lieferbar.', 'Wir haben die Lampe nicht mehr auf Lager.'],
  },
  French: {
    on_its_way: ['Votre lampe est en route.', 'Votre commande B-7 est déjà en chemin.', 'Bonne nouvelle : votre colis est en cours de livraison.'],
    sent: ['Votre lampe a été expédiée lundi.', 'Nous avons envoyé votre commande hier.', 'Votre colis a quitté notre entrepôt.'],
    delivered: ['Votre colis a été livré mardi.', 'Votre commande est arrivée hier.'],
    not_sent: ["Votre lampe n'a pas encore été expédiée.", 'Votre commande est en cours de préparation.', "Nous n'avons pas encore expédié votre commande."],
    paid: ['Votre facture est réglée.'],
    unpaid: ['La facture R-7 est toujours impayée.', "Nous n'avons pas encore reçu votre paiement.", 'Veuillez régler la facture avant le 15 janvier.', "La facture n'a pas encore été payée."],
    refunded: ['Nous vous avons remboursé 129 euros.', 'Le remboursement a été effectué lundi.', 'Nous avons effectué le remboursement.'],
    not_back: ["Nous n'avons pas encore reçu votre retour.", 'Nous attendons toujours le retour de la lampe.'],
    ended: ['Votre contrat a été résilié.'],
    running: ['Votre contrat est toujours actif.', "Votre abonnement n'a pas été résilié.", 'Votre abonnement est en vigueur.'],
    approved: ['Votre demande a été approuvée.', 'Votre congé a été accordé.', 'Nous avons accepté votre demande.'],
    refused: ['Votre demande a été refusée.', "Votre demande n'a pas été acceptée."],
    in_review: ["Votre demande est en cours d'examen.", 'Nous examinons votre demande.', "Votre dossier est à l'étude."],
    in_stock: ['La lampe est en stock.', 'Nous avons la lampe en stock.', 'La lampe est de nouveau disponible.'],
    sold_out: ['La lampe est épuisée.', "La lampe n'est plus disponible.", 'La lampe est en rupture de stock.'],
  },
  Spanish: {
    on_its_way: ['Su lámpara está en camino.', 'Su pedido B-7 ya está de camino.', 'Buenas noticias: su paquete está en reparto.'],
    sent: ['Su lámpara fue enviada el lunes.', 'Hemos enviado su pedido ayer.', 'Su pedido ha sido expedido.'],
    delivered: ['Su paquete fue entregado el martes.', 'Su pedido llegó ayer.'],
    not_sent: ['Su lámpara aún no ha sido enviada.', 'Su pedido está en preparación.', 'Todavía no hemos enviado su pedido.'],
    paid: ['Su factura está pagada.'],
    unpaid: ['La factura R-7 sigue pendiente.', 'Aún no hemos recibido su pago.', 'La factura no ha sido pagada.'],
    refunded: ['Le hemos reembolsado 129 euros.', 'El reembolso fue realizado el lunes.', 'Hemos realizado el reembolso.'],
    not_back: ['Aún no hemos recibido su devolución.', 'Su devolución todavía no ha llegado.'],
    ended: ['Su contrato ha sido cancelado.'],
    running: ['Su contrato sigue activo.', 'Su suscripción no ha sido cancelada.', 'Su póliza está vigente.'],
    approved: ['Su solicitud ha sido aprobada.', 'Hemos aprobado su solicitud.', 'Su préstamo fue concedido.'],
    refused: ['Su solicitud fue rechazada.', 'Su solicitud no ha sido aprobada.'],
    in_review: ['Su solicitud está en revisión.', 'Estamos revisando su solicitud.', 'Su solicitud sigue pendiente.'],
    in_stock: ['La lámpara está en stock.', 'Tenemos la lámpara en stock.', 'La lámpara está de nuevo disponible.'],
    sold_out: ['La lámpara está agotada.', 'La lámpara ya no está disponible.', 'No tenemos la lámpara en stock.'],
  },
  Italian: {
    on_its_way: ['La sua lampada è in viaggio.', 'Il suo ordine B-7 è già in transito.', 'Buone notizie: il suo pacco è in consegna.'],
    sent: ['La sua lampada è stata spedita lunedì.', 'Abbiamo spedito il suo ordine ieri.', "L'ordine B-7 è partito ieri."],
    delivered: ['Il suo pacco è stato consegnato martedì.', 'Il suo ordine è arrivato ieri.'],
    not_sent: ['La sua lampada non è ancora stata spedita.', 'Il suo ordine è in preparazione.', 'Non abbiamo ancora spedito il suo ordine.'],
    paid: ['La sua fattura è stata pagata.'],
    unpaid: ['La fattura R-7 è ancora aperta.', 'Non abbiamo ancora ricevuto il suo pagamento.', 'La fattura non è stata pagata.', 'La fattura risulta insoluta.'],
    refunded: ['Le abbiamo rimborsato 129 euro.', 'Il rimborso è stato effettuato lunedì.', 'Abbiamo effettuato il rimborso.'],
    not_back: ['Non abbiamo ancora ricevuto il suo reso.', 'Il suo reso non è ancora arrivato.'],
    ended: ['Il suo contratto è stato disdetto.'],
    running: ['Il suo contratto è ancora attivo.', 'Il suo abbonamento non è stato disdetto.', 'La sua polizza è in vigore.'],
    approved: ['La sua richiesta è stata approvata.', 'Abbiamo approvato la sua richiesta.', 'Le ferie sono state approvate.'],
    refused: ['La sua richiesta è stata respinta.', 'La sua richiesta non è stata approvata.'],
    in_review: ['La sua domanda è in esame.', 'Stiamo esaminando la sua richiesta.'],
    in_stock: ['La lampada è in magazzino.', 'La lampada è di nuovo disponibile.', 'Abbiamo la lampada in magazzino.'],
    sold_out: ['La lampada è esaurita.', 'La lampada non è più disponibile.'],
  },
  Dutch: {
    on_its_way: ['Uw lamp is onderweg.', 'Uw bestelling B-7 is al onderweg naar u.', 'Goed nieuws: je pakket is onderweg.'],
    sent: ['Uw lamp is maandag verzonden.', 'We hebben uw bestelling gisteren verstuurd.', 'Uw pakket is overgedragen en gisteren verzonden.'],
    delivered: ['Uw pakket is dinsdag bezorgd.', 'Uw bestelling is gisteren aangekomen.'],
    not_sent: ['Uw lamp is nog niet verzonden.', 'Uw bestelling wordt momenteel ingepakt.', 'Uw lamp ligt nog in ons magazijn.'],
    paid: ['Uw factuur is betaald.'],
    unpaid: ['Factuur R-7 staat nog open.', 'We hebben uw betaling nog niet ontvangen.', 'Uw factuur is nog niet betaald.', 'Er is nog geen betaling ontvangen.'],
    refunded: ['We hebben u 129 euro terugbetaald.', 'De terugbetaling is maandag uitgevoerd.', 'Het bedrag is teruggestort.'],
    not_back: ['Uw retour is nog niet binnen.', 'We wachten nog op uw retourzending.'],
    ended: ['Uw contract is opgezegd.'],
    running: ['Uw contract loopt gewoon door.', 'Uw abonnement is nog actief.', 'Uw contract is niet opgezegd.'],
    approved: ['Uw aanvraag is goedgekeurd.', 'We hebben uw aanvraag goedgekeurd.', 'Je verlof is goedgekeurd.'],
    refused: ['Uw aanvraag is afgewezen.', 'Uw aanvraag is niet goedgekeurd.'],
    in_review: ['Uw aanvraag is nog in behandeling.', 'Uw aanvraag wordt beoordeeld.', 'We beoordelen uw aanvraag.'],
    in_stock: ['De lamp is op voorraad.', 'We hebben de lamp op voorraad.', 'De lamp is weer leverbaar.'],
    sold_out: ['De lamp is uitverkocht.', 'De lamp is niet meer leverbaar.'],
  },
  Portuguese: {
    on_its_way: ['O seu candeeiro está a caminho.', 'A sua encomenda B-7 já está em trânsito.', 'Boas notícias: a sua encomenda está em distribuição.'],
    sent: ['O seu candeeiro foi enviado na segunda-feira.', 'Enviámos a sua encomenda ontem.', 'Seu pedido foi despachado ontem.'],
    delivered: ['A sua encomenda foi entregue na terça-feira.', 'O seu pedido chegou ontem.'],
    not_sent: ['O seu candeeiro ainda não foi enviado.', 'A sua encomenda está em preparação.', 'Ainda não enviámos a sua encomenda.'],
    paid: ['A sua fatura está paga.'],
    unpaid: ['A fatura R-7 está em aberto.', 'Ainda não recebemos o seu pagamento.', 'A fatura não foi paga.'],
    refunded: ['Reembolsámos o valor de 129 euros.', 'O reembolso foi efetuado na segunda-feira.', 'Efetuámos o reembolso.'],
    not_back: ['Ainda não recebemos a sua devolução.', 'A sua devolução ainda não chegou.'],
    ended: ['O seu contrato foi cancelado.'],
    running: ['O seu contrato continua ativo.', 'A sua assinatura não foi cancelada.', 'A sua apólice está em vigor.'],
    approved: ['A sua candidatura foi aprovada.', 'O seu reembolso foi aprovado.', 'Aprovámos o seu empréstimo.'],
    refused: ['A sua candidatura foi recusada.', 'A sua candidatura não foi aprovada.'],
    in_review: ['A sua candidatura está em análise.', 'Estamos a analisar a sua candidatura.'],
    in_stock: ['O candeeiro está em stock.', 'Temos o candeeiro em stock.', 'O candeeiro está novamente disponível.'],
    sold_out: ['O candeeiro está esgotado.', 'O candeeiro já não está disponível.'],
  },
  Polish: {
    on_its_way: ['Pani lampa jest w drodze.', 'Zamówienie B-7 jest już w drodze.', 'Dobra wiadomość: Pana paczka jest w doręczeniu.'],
    sent: ['Pani lampa została wysłana w poniedziałek.', 'Wysłaliśmy wczoraj Pana zamówienie.', 'Paczka została nadana wczoraj.'],
    delivered: ['Pani paczka została doręczona we wtorek.', 'Zamówienie zostało dostarczone wczoraj.'],
    not_sent: ['Pani lampa nie została jeszcze wysłana.', 'Pana zamówienie jest właśnie pakowane.', 'Jeszcze nie wysłaliśmy Pana zamówienia.'],
    paid: ['Faktura została opłacona.'],
    unpaid: ['Faktura R-7 jest nadal nieopłacona.', 'Nie otrzymaliśmy jeszcze Pana płatności.', 'Faktura nie została zapłacona.'],
    refunded: ['Zwróciliśmy Pani 129 euro.', 'Zwrot pieniędzy został zlecony w poniedziałek.', 'Wykonaliśmy zwrot środków.'],
    not_back: ['Nie otrzymaliśmy jeszcze Pana zwrotu.', 'Pani zwrot jeszcze nie dotarł.'],
    ended: ['Pana umowa została rozwiązana.'],
    running: ['Pana umowa jest nadal aktywna.', 'Umowa nie została wypowiedziana.'],
    approved: ['Pana wniosek został zatwierdzony.', 'Zatwierdziliśmy Pani urlop.'],
    refused: ['Pana wniosek został odrzucony.', 'Pani wniosek nie został zatwierdzony.'],
    in_review: ['Pana wniosek jest rozpatrywany.', 'Sprawdzamy Pani wniosek.'],
    in_stock: ['Lampa jest w magazynie.', 'Lampa jest znowu dostępna.'],
    sold_out: ['Lampa jest wyprzedana.', 'Lampa nie jest już dostępna.'],
  },
}

/** They say nothing of how it stands, or not yet. */
const NOTHING: Record<string, string[]> = {
  English: [
    'If you pay today, your lamp is on its way tomorrow.', 'Your lamp will be shipped tomorrow.', 'As soon as your parcel has been delivered, please tell us.', 'You write that your parcel was delivered on Tuesday.', 'Has your parcel arrived?', 'Orders are shipped within 24 hours.',
    'A technician is on the way to you.', 'The confirmation has been sent to your address.', 'We have sent you an email with the invoice.', 'Your invoice was sent on Monday.', 'We will check whether your order was shipped.', 'Once we have approved your request, you get an email.', 'Your application will be reviewed next week.',
    'You can return the lamp within 30 days.', 'The manual is attached.', 'Thank you for your order.', 'We are sorry for the trouble.', 'Your lamp can be delivered on Friday or on Monday.', 'I have asked my colleague about your order.', 'Please let us know whether the parcel was delivered.',
    'The money was returned. It is on its way to your account.', 'Our shop is open from 9 to 5.', 'Your account manager is available on Monday.', 'Your contract has a term of two years.', 'The refund for your lamp was not possible.', 'We have sent the lamp back to the workshop.', 'If the lamp is in stock, we send it today.',
  ],
  German: [
    'Sobald Ihre Lampe versandt wurde, erhalten Sie eine E-Mail.', 'Ihre Lampe wird morgen versandt.', 'Sie schreiben, dass Ihr Paket zugestellt wurde.', 'Wurde Ihr Paket zugestellt?', 'Bestellungen werden innerhalb von 24 Stunden verschickt.', 'Ein Techniker ist unterwegs zu Ihnen.', 'Die Rechnung wurde Ihnen per E-Mail geschickt.',
    'Wir prüfen, ob Ihre Bestellung versandt wurde.', 'Wenn die Lampe auf Lager ist, schicken wir sie heute.', 'Vielen Dank für Ihre Bestellung.', 'Ihr Antrag wird nächste Woche genehmigt werden.', 'Sie können die Lampe innerhalb von 30 Tagen zurückgeben.', 'Unser Laden ist von 9 bis 17 Uhr offen.', 'Falls Ihr Antrag abgelehnt wurde, können Sie widersprechen.',
  ],
  French: ['Dès que votre lampe est expédiée, vous recevez un e-mail.', 'Votre lampe sera expédiée demain.', 'Vous écrivez que votre colis a été livré.', 'Votre colis est-il arrivé ?', 'Un technicien est en route.', 'La facture vous a été envoyée.', 'Merci pour votre commande.', 'Si la lampe est en stock, nous vous l’envoyons.'],
  Spanish: ['Cuando su lámpara sea enviada, recibirá un correo.', 'Su lámpara será enviada mañana.', 'Usted escribe que su paquete fue entregado.', '¿Ha llegado su paquete?', 'Un técnico está en camino.', 'La factura fue enviada ayer.', 'Gracias por su pedido.', 'Si la lámpara está en stock, la enviamos hoy.'],
  Italian: ['Appena la sua lampada è spedita, riceverà una mail.', 'La sua lampada sarà spedita domani.', 'Lei scrive che il pacco è stato consegnato.', 'È arrivato il suo pacco?', 'Un tecnico è in viaggio.', 'La fattura è stata inviata ieri.', 'Grazie per il suo ordine.', 'Se la lampada è in magazzino, la spediamo oggi.'],
  Dutch: ['Zodra uw lamp is verzonden, krijgt u een e-mail.', 'Uw lamp wordt morgen verzonden.', 'U schrijft dat uw pakket is bezorgd.', 'Is uw pakket bezorgd?', 'Een monteur is onderweg.', 'De factuur is gisteren verstuurd.', 'Bedankt voor uw bestelling.', 'Als de lamp op voorraad is, sturen we hem vandaag.'],
  Portuguese: ['Assim que o seu candeeiro for enviado, recebe um e-mail.', 'O seu candeeiro será enviado amanhã.', 'Escreve que a encomenda foi entregue.', 'A sua encomenda chegou?', 'Um técnico está a caminho.', 'A fatura foi enviada ontem.', 'Obrigado pela sua encomenda.', 'Se o candeeiro está em stock, enviamos hoje.'],
  Polish: ['Gdy lampa zostanie wysłana, otrzyma Pan e-mail.', 'Pani lampa będzie wysłana jutro.', 'Pisze Pan, że paczka została doręczona.', 'Czy paczka dotarła?', 'Technik jest w drodze.', 'Faktura została wysłana wczoraj.', 'Dziękujemy za zamówienie.', 'Jeśli lampa jest w magazynie, wyślemy ją dziś.'],
}

describe('a letter of ours says how it stands', () => {
  for (const [language, kinds] of Object.entries(SAYS)) for (const [kind, sentences] of Object.entries(kinds)) test.each(sentences)(`${language}, ${kind}: %s`, (sentence) => {
    expect(kindsOf(sentence).split(' ')).toContain(kind)
  })
  for (const [language, sentences] of Object.entries(NOTHING)) test.each(sentences)(`${language}, nothing: %s`, (sentence) => expect(kindsOf(sentence)).toBe(''))
})

/** What one sentence says must be no second thing that is its opposite. */
const OPPOSITES: ReadonlyArray<readonly [StandsKind, StandsKind]> = [['on_its_way', 'not_sent'], ['sent', 'not_sent'], ['delivered', 'not_sent'], ['paid', 'unpaid'], ['came_back', 'not_back'], ['ended', 'running'], ['approved', 'refused'], ['approved', 'in_review'], ['refused', 'in_review'], ['in_stock', 'sold_out']]
test.each<[string, StandsKind | undefined]>([
  ['We do not have your return yet.', 'not_back'], ['Wir haben Ihre Rücksendung noch nicht.', 'not_back'], ['Ihre Retoure haben wir leider noch nicht.', 'not_back'], ["Nous n'avons pas encore votre retour.", 'not_back'],
  ['Todavía no tenemos su devolución.', 'not_back'], ['Non abbiamo ancora il Suo reso.', 'not_back'], ['We hebben uw retour nog niet.', 'not_back'], ['Ainda não temos a sua devolução.', 'not_back'], ['Nie mamy jeszcze Pana zwrotu.', 'not_back'],
  ['We are still looking at your application.', 'in_review'], ['Wir sehen uns Ihren Antrag noch an.', 'in_review'], ['Nous regardons encore votre demande.', 'in_review'], ['Seguimos viendo su solicitud.', 'in_review'],
  ['Stiamo ancora guardando la Sua richiesta.', 'in_review'], ['We kijken nog naar uw aanvraag.', 'in_review'], ['Ainda estamos a ver o seu requerimento.', 'in_review'],
  // and nothing of it
  ['We do not have a return policy for lamps.', undefined], ['Nie mamy jeszcze zwrotu pieniędzy.', undefined], ['We are looking at new lamps for spring.', undefined], ['Wir sehen uns am Montag an der Messe.', undefined],
])('in short: %s', (sentence, kind) => expect<StandsKind | undefined>(saysHowItStands(sentence)[0]?.kind).toBe(kind))

test.each<[string, StandsKind | undefined]>([
  ['**Your lamp** is on its way.', 'on_its_way'],
  ['Your lamp is _on its way_ to you.', 'on_its_way'],
  ['> Your [lamp](https://lamps.test/b-7) is on its way.', 'on_its_way'],
  ['Your lamp is **not** on its way.', 'not_sent'],
  ['**Ihre Lampe** ist *unterwegs*.', 'on_its_way'],
  ['**Is your lamp on its way?**', undefined],
])('the signs of a chat window hide nothing: %s', (sentence, kind) => expect<StandsKind | undefined>(saysHowItStands(sentence)[0]?.kind).toBe(kind))

test('no sentence says two opposite things', () => {
  const wrong = Object.values(SAYS).flatMap((kinds) => Object.values(kinds).flat()).filter((sentence) => {
    const found = kindsOf(sentence).split(' ')
    return OPPOSITES.some(([one, other]) => found.includes(one) && found.includes(other))
  })
  expect(wrong).toEqual([])
})

/** What a colleague says in short, or what the word of a system means. */
test.each<[string, StandsKind, boolean]>([
  ['Tell Ben it went out with the courier this morning.', 'on_its_way', true], ['An order with label_created is on its way.', 'on_its_way', true], ['label created means: on its way', 'on_its_way', true], ['Sag ihm, die Lampe ist heute rausgegangen.', 'sent', true],
  ['You can approve it.', 'approved', true], ['Bitte ablehnen.', 'refused', true], ['Three are left, so in stock.', 'in_stock', true], ['Has it gone out?', 'sent', false], ['It is not in stock.', 'in_stock', false], ['Write Ben that we look into it.', 'on_its_way', false],
])('a colleague: %s', (text, kind, isSo) => expect(colleagueSaysHow(text).has(kind)).toBe(isSo))
