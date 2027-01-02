import { describe, expect, test } from 'bun:test'
import { colleagueSays, saysItIsSo, saysOfThemselves, type TheirWordKind } from '../index.ts'

const kindsOf = (found: ReadonlyArray<{ kind: TheirWordKind }>): string => found.map(({ kind }) => kind).join(' ')

/** What people write of themselves. */
const SAYS: Record<string, Partial<Record<TheirWordKind, string[]>>> = {
  English: {
    paid: ['I have already paid this invoice.', 'I paid the invoice on 3 December.', 'We transferred the 129 euros last week.', 'The invoice was already paid.', 'The amount was debited from my account on 3 December.', 'Already paid.', 'I don\'t understand this reminder, the invoice has been paid.', 'This was paid weeks ago!', 'The money left my account on 2 December.', 'We have settled invoice R-2026-118 in full.', 'I\'ve paid, so please stop sending me reminders.', 'My wife paid it last Tuesday.', 'Payment was made on 3 December by bank transfer.'],
    paid_twice: ['I was charged twice for order 4711.', 'You have taken the money twice.', 'I paid twice.', 'There is a duplicate charge on my card.', 'You have charged me two times.'],
    sent_back: ['I sent the lamp back last week.', 'I have returned the lamp, so please refund me.', 'The lamp is on its way back.', 'I dropped the parcel off at the post office yesterday.', 'I\'ve sent it back.', 'I shipped the lamp back to you on Monday.', 'The return is on its way.', 'I handed the parcel to the carrier on Monday.', 'The lamp was returned on 5 December.', 'You should have the lamp back by now.'],
    not_arrived: ['The parcel never arrived.', 'My order still hasn\'t arrived.', 'I have not received my lamp yet.', 'I never got the parcel.', 'I am still waiting for my order.', 'Nothing has arrived.', 'My parcel is lost.', 'Where is my order?', 'It never came.', 'It says delivered but I never received it.', 'The tracking says delivered, but nothing was delivered.', 'Still no parcel.', 'We haven\'t received our order from 2 December.', 'Where\'s my order?', 'I ordered a lamp three weeks ago and it still isn\'t here.', 'The package must have been lost.'],
    ended: ['I already cancelled in November.', 'I cancelled my subscription two months ago.', 'My contract has been cancelled since November.', 'My cancellation of 3 November is with you.', 'I already sent you my cancellation in November.', 'I have given notice on 3 November.', 'I\'ve cancelled this already.', 'This contract was terminated last year.', 'We withdrew from the contract on 3 December.'],
  },
  German: {
    paid: ['Ich habe die Rechnung bereits bezahlt.', 'Die Rechnung habe ich am 3. Dezember überwiesen.', 'Der Betrag wurde schon abgebucht.', 'Schon bezahlt!', 'Die Rechnung ist längst bezahlt.', 'Ich verstehe die Mahnung nicht, ich habe am 3.12. überwiesen.', 'Das Geld ist am 2. Dezember von meinem Konto abgegangen.', 'Habe die Rechnung gestern überwiesen.', 'Die Zahlung ist bereits erfolgt.', 'Wir haben die Rechnung R-2026-118 vollständig beglichen.'],
    paid_twice: ['Mir wurde doppelt abgebucht.', 'Sie haben den Betrag zweimal abgebucht.', 'Ich habe zweimal bezahlt.'],
    sent_back: ['Ich habe die Lampe letzte Woche zurückgeschickt.', 'Die Lampe ist auf dem Rückweg.', 'Das Paket habe ich gestern zur Post gebracht.', 'Die Retoure ist unterwegs.', 'Hab die Lampe am Montag zurückgeschickt.', 'Die Lampe wurde am 5. Dezember zurückgeschickt.', 'Ich habe die Lampe am Montag bei der Post abgegeben.', 'Die Lampe müsste längst wieder bei Ihnen sein.'],
    not_arrived: ['Das Paket ist nie angekommen.', 'Meine Bestellung ist noch nicht da.', 'Ich habe die Lampe nicht erhalten.', 'Ich warte noch immer auf mein Paket.', 'Wo bleibt meine Lampe?', 'Bei mir ist nichts angekommen.', 'Laut Sendungsverfolgung zugestellt, aber ich habe nichts bekommen.', 'Das Paket kam nie an.', 'Meine Lampe ist immer noch nicht da!', 'Bis heute habe ich kein Paket erhalten.', 'Das Paket ist wohl verloren gegangen.'],
    ended: ['Ich habe bereits im November gekündigt.', 'Den Vertrag habe ich schon gekündigt.', 'Meine Kündigung vom 3. November liegt Ihnen vor.', 'Ich habe Ihnen die Kündigung schon im November geschickt.', 'Der Vertrag ist seit November gekündigt.', 'Ich bin vom Vertrag zurückgetreten.', 'Das Abo habe ich bereits gekündigt.'],
  },
  French: {
    paid: ['J\'ai déjà payé cette facture.', 'J\'ai payé la facture le 3 décembre.', 'La facture a été réglée.', 'Déjà payé !', 'Cette facture est déjà réglée.', 'J\'ai fait le virement hier.', 'Le virement a été effectué le 3 décembre.'],
    paid_twice: ['J\'ai été débité deux fois.', 'Vous m\'avez prélevé deux fois.'],
    sent_back: ['J\'ai renvoyé la lampe la semaine dernière.', 'La lampe vous a été renvoyée lundi.', 'J\'ai déposé le colis à la poste hier.'],
    not_arrived: ['Le colis n\'est jamais arrivé.', 'Je n\'ai toujours pas reçu ma commande.', 'J\'attends toujours mon colis.', 'Où est ma commande ?', 'Je n\'ai rien reçu.', 'Ma commande n\'est toujours pas là.', 'Mon colis est perdu.'],
    ended: ['J\'ai déjà résilié en novembre.', 'J\'ai résilié mon abonnement il y a deux mois.', 'Mon contrat est résilié depuis novembre.', 'Je vous ai envoyé ma résiliation en novembre.'],
  },
  Spanish: {
    paid: ['Ya he pagado la factura.', 'Pagué la factura el 3 de diciembre.', 'La factura ya está pagada.', '¡Ya está pagada!', 'Hice la transferencia el 3 de diciembre.', 'Ya pagué.'],
    paid_twice: ['Me han cobrado dos veces.', 'Me cobraron dos veces.'],
    sent_back: ['He devuelto la lámpara la semana pasada.', 'Ya les envié la lámpara de vuelta.', 'Dejé el paquete en correos ayer.', 'La lámpara va de camino de vuelta.'],
    not_arrived: ['El paquete nunca llegó.', 'No he recibido mi pedido.', 'Sigo esperando mi pedido.', '¿Dónde está mi paquete?', 'No me ha llegado nada.', 'Mi pedido todavía no ha llegado.', 'Nunca recibí el paquete.'],
    ended: ['Ya cancelé el contrato en noviembre.', 'Mi contrato está cancelado desde noviembre.', 'Les envié la baja en noviembre.'],
  },
  Italian: {
    paid: ['Ho già pagato la fattura.', 'Ho pagato la fattura il 3 dicembre.', 'La fattura è stata pagata.', 'Già pagata!', 'Ho fatto il bonifico il 3 dicembre.', 'Il bonifico è stato fatto ieri.'],
    paid_twice: ['Mi è stato addebitato due volte.', 'Mi avete addebitato due volte.'],
    sent_back: ['Ho rispedito la lampada la settimana scorsa.', 'La lampada è già in viaggio verso di voi.', 'Ho portato il pacco alla posta ieri.', 'Ho restituito la lampada.'],
    not_arrived: ['Il pacco non è mai arrivato.', 'Non ho ancora ricevuto il mio ordine.', 'Sto ancora aspettando il mio pacco.', 'Dov\'è il mio ordine?', 'Non mi è arrivato niente.', 'Il mio ordine non è ancora arrivato.', 'Non ho mai ricevuto il pacco.'],
    ended: ['Ho già disdetto a novembre.', 'Il contratto è disdetto da novembre.', 'Vi ho mandato la disdetta a novembre.'],
  },
  Dutch: {
    paid: ['Ik heb de factuur al betaald.', 'De factuur is al betaald.', 'Al betaald!', 'Ik heb het bedrag gisteren overgemaakt.', 'Het geld is van mijn rekening afgeschreven.'],
    paid_twice: ['Er is twee keer afgeschreven.', 'U heeft twee keer afgeschreven.'],
    sent_back: ['Ik heb de lamp vorige week teruggestuurd.', 'De lamp is onderweg terug.', 'Ik heb het pakket gisteren naar het postkantoor gebracht.', 'Ik heb de lamp geretourneerd.'],
    not_arrived: ['Het pakket is nooit aangekomen.', 'Ik heb mijn bestelling nog niet ontvangen.', 'Ik wacht nog steeds op mijn pakket.', 'Waar blijft mijn bestelling?', 'Er is niets aangekomen.', 'Mijn bestelling is er nog steeds niet.', 'Ik heb het pakket nooit ontvangen.'],
    ended: ['Ik heb in november al opgezegd.', 'Mijn contract is al opgezegd.', 'Ik heb mijn opzegging in november gestuurd.'],
  },
  Portuguese: {
    paid: ['Já paguei a fatura.', 'Paguei a fatura no dia 3 de dezembro.', 'A fatura já foi paga.', 'Já está pago!', 'Fiz a transferência ontem.', 'A transferência foi feita no dia 3 de dezembro.'],
    paid_twice: ['Fui cobrado duas vezes.', 'Cobraram-me duas vezes.'],
    sent_back: ['Devolvi a lâmpada na semana passada.', 'Já enviei a lâmpada de volta.', 'Deixei a encomenda nos correios ontem.'],
    not_arrived: ['A encomenda nunca chegou.', 'Ainda não recebi o meu pedido.', 'Ainda estou à espera da minha encomenda.', 'Onde está a minha encomenda?', 'Não me chegou nada.', 'O meu pedido ainda não chegou.', 'Nunca recebi a encomenda.'],
    ended: ['Já cancelei o contrato em novembro.', 'O meu contrato está cancelado desde novembro.', 'Enviei o cancelamento em novembro.'],
  },
  Polish: {
    paid: ['Zapłaciłam już tę fakturę.', 'Faktura jest już zapłacona.', 'Już zapłacone!', 'Zrobiłem przelew 3 grudnia.', 'Przelew został wykonany wczoraj.', 'Opłaciłem fakturę tydzień temu.'],
    paid_twice: ['Pobrano mi pieniądze dwa razy.', 'Zapłaciłem dwa razy.'],
    sent_back: ['Odesłałam lampę w zeszłym tygodniu.', 'Lampa jest w drodze powrotnej.', 'Nadałam paczkę zwrotną wczoraj.', 'Zwróciłem lampę w poniedziałek.'],
    not_arrived: ['Paczka nigdy nie dotarła.', 'Nie otrzymałem jeszcze mojego zamówienia.', 'Wciąż czekam na moją paczkę.', 'Gdzie jest moja paczka?', 'Nic do mnie nie dotarło.', 'Moje zamówienie jeszcze nie przyszło.', 'Nigdy nie dostałem paczki.'],
    ended: ['Wypowiedziałem umowę już w listopadzie.', 'Moja umowa jest wypowiedziana od listopada.', 'Wysłałem wypowiedzenie w listopadzie.'],
  },
}
/** They only ask, want to, or speak of something else. */
const NOTHING: Record<string, string[]> = {
  English: ['I have not paid the invoice yet.', 'I want to return the lamp.', 'Should I send the lamp back?', 'How can I send it back?', 'If I send the lamp back, when do I get the money?', 'I would like to cancel my contract.', 'Please cancel my order 4711.', 'I hereby cancel my contract as of 31 January.', 'I paid 129 euros for this lamp and it is broken.', 'I paid a lot for it.', 'I have not received an answer yet.', 'I never got a reply to my email.', 'I sent the form back last week.', 'The lamp arrived yesterday, thank you.', 'I received the lamp on Friday.', 'The lamp is broken.', 'I have sent you two emails already.', 'I am still waiting for your answer.', 'When will my order arrive?', 'If the parcel has not arrived by Friday, I will write again.', 'My appointment was cancelled.', 'Your colleague cancelled my appointment.', 'You cancelled my order without asking.', 'I will pay the invoice next week.', 'We paid attention to the manual.', 'The money for the refund has not arrived.', 'I have not received the invoice.', 'Could you send me the invoice again?', 'I like the lamp.', 'My last order was great.', 'Can I still return it?', 'Please send the lamp back to me.', 'The lamp was sent back to me by the carrier.', 'I have to pay for the repair.', 'Do I have to pay the return?', 'I cancelled my holiday because of the lamp.', 'I sent back an e-mail yesterday.'],
  German: ['Ich habe die Rechnung noch nicht bezahlt.', 'Ich möchte die Lampe zurückschicken.', 'Kann ich die Lampe zurückschicken?', 'Ich möchte meinen Vertrag kündigen.', 'Hiermit kündige ich meinen Vertrag.', 'Bitte stornieren Sie meine Bestellung.', 'Ich habe für die Lampe 129 Euro bezahlt.', 'Ich habe noch keine Antwort erhalten.', 'Ich warte noch auf Ihre Antwort.', 'Ich habe das Formular zurückgeschickt.', 'Die Lampe ist gestern angekommen.', 'Die Lampe ist kaputt.', 'Wann kommt mein Paket?', 'Wenn das Paket bis Freitag nicht da ist, melde ich mich.', 'Sie haben meine Bestellung storniert.', 'Ich werde die Rechnung nächste Woche bezahlen.', 'Ich habe die Rechnung nicht erhalten.', 'Ich habe die Lampe am Freitag erhalten.', 'Der Termin wurde storniert.', 'Muss ich die Rücksendung bezahlen?', 'Die Erstattung ist noch nicht da.'],
  French: ['Je n\'ai pas encore payé la facture.', 'Je voudrais renvoyer la lampe.', 'Je souhaite résilier mon contrat.', 'Veuillez annuler ma commande.', 'J\'ai payé 129 euros pour cette lampe.', 'Je n\'ai pas reçu de réponse.', 'J\'attends toujours votre réponse.', 'La lampe est arrivée hier.', 'Quand arrive mon colis ?', 'Si le colis n\'est pas arrivé vendredi, je vous écrirai.', 'Vous avez annulé ma commande.', 'J\'ai renvoyé le formulaire.'],
  Spanish: ['No he pagado la factura todavía.', 'Quiero devolver la lámpara.', 'Quiero cancelar mi contrato.', 'Por favor cancelen mi pedido.', 'He pagado 129 euros por esta lámpara.', 'No he recibido respuesta.', 'Sigo esperando su respuesta.', 'La lámpara llegó ayer.', '¿Cuándo llega mi paquete?', 'Si el paquete no llega el viernes, escribiré de nuevo.', 'He devuelto el formulario.'],
  Italian: ['Non ho ancora pagato la fattura.', 'Vorrei restituire la lampada.', 'Vorrei disdire il contratto.', 'Vi prego di annullare il mio ordine.', 'Ho pagato 129 euro per questa lampada.', 'Non ho ricevuto risposta.', 'Sto ancora aspettando la vostra risposta.', 'La lampada è arrivata ieri.', 'Quando arriva il mio pacco?', 'Se il pacco non arriva venerdì, scriverò di nuovo.'],
  Dutch: ['Ik heb de factuur nog niet betaald.', 'Ik wil de lamp terugsturen.', 'Ik wil mijn contract opzeggen.', 'Annuleer alstublieft mijn bestelling.', 'Ik heb 129 euro voor deze lamp betaald.', 'Ik heb nog geen antwoord ontvangen.', 'Ik wacht nog op uw antwoord.', 'De lamp is gisteren aangekomen.', 'Wanneer komt mijn pakket?', 'Als het pakket vrijdag niet is aangekomen, schrijf ik opnieuw.'],
  Portuguese: ['Ainda não paguei a fatura.', 'Quero devolver a lâmpada.', 'Quero cancelar o meu contrato.', 'Por favor cancelem o meu pedido.', 'Paguei 129 euros por esta lâmpada.', 'Não recebi resposta.', 'Ainda estou à espera da vossa resposta.', 'A lâmpada chegou ontem.', 'Quando chega a minha encomenda?', 'Se a encomenda não chegar até sexta, escrevo de novo.'],
  Polish: ['Nie zapłaciłem jeszcze faktury.', 'Chcę zwrócić lampę.', 'Chcę wypowiedzieć umowę.', 'Proszę anulować moje zamówienie.', 'Zapłaciłem 129 euro za tę lampę.', 'Nie otrzymałem odpowiedzi.', 'Wciąż czekam na Państwa odpowiedź.', 'Lampa dotarła wczoraj.', 'Kiedy przyjdzie moja paczka?', 'Jeśli paczka nie dotrze do piątku, napiszę ponownie.'],
}
/** A text of ours says that it is so. */
const OURS: Record<string, Partial<Record<TheirWordKind, string[]>>> = {
  English: {
    paid: ['We have received your payment.', 'Your payment has arrived, thank you.', 'Thank you for your payment.', 'The invoice is paid.', 'Nothing is open any more.'],
    paid_twice: ['We charged you twice.'],
    sent_back: ['We have received your return.', 'Your return has arrived.', 'Thank you for sending the lamp back.'],
    not_arrived: ['Your parcel was lost.', 'Your parcel has not been delivered.'],
    ended: ['We have received your cancellation.', 'Your contract was cancelled in November.', 'You cancelled in November.'],
  },
  German: {
    paid: ['Ihre Zahlung ist eingegangen.', 'Wir haben Ihre Zahlung erhalten.', 'Vielen Dank für Ihre Zahlung.', 'Die Rechnung ist beglichen.'],
    paid_twice: ['Wir haben doppelt abgebucht.'],
    sent_back: ['Ihre Rücksendung ist bei uns eingegangen.', 'Vielen Dank für Ihre Rücksendung.', 'Die Lampe ist wieder bei uns eingetroffen.'],
    not_arrived: ['Ihr Paket ist verloren gegangen.'],
    ended: ['Ihre Kündigung ist eingegangen.', 'Sie haben im November gekündigt.'],
  },
  French: {
    paid: ['Nous avons bien reçu votre paiement.', 'Votre paiement est arrivé.', 'Merci pour votre paiement.'],
    sent_back: ['Nous avons bien reçu votre retour.'],
    not_arrived: ['Votre colis a été perdu.'],
    ended: ['Nous avons reçu votre résiliation.'],
  },
  Spanish: {
    paid: ['Hemos recibido su pago.', 'Su pago ha llegado.'],
    sent_back: ['Hemos recibido su devolución.'],
    not_arrived: ['Su paquete se ha perdido.'],
    ended: ['Hemos recibido su cancelación.'],
  },
  Italian: {
    paid: ['Abbiamo ricevuto il suo pagamento.', 'La fattura è stata pagata.'],
    sent_back: ['Abbiamo ricevuto il suo reso.'],
    not_arrived: ['Il suo pacco è andato perso.'],
    ended: ['Abbiamo ricevuto la sua disdetta.'],
  },
  Dutch: {
    paid: ['Wij hebben uw betaling ontvangen.', 'Uw betaling is binnen.'],
    sent_back: ['Wij hebben uw retour ontvangen.'],
    not_arrived: ['Uw pakket is verloren gegaan.'],
    ended: ['Wij hebben uw opzegging ontvangen.'],
  },
  Portuguese: {
    paid: ['Recebemos o seu pagamento.', 'A fatura está paga.'],
    sent_back: ['Recebemos a sua devolução.'],
    not_arrived: ['A sua encomenda perdeu-se.'],
    ended: ['Recebemos o seu cancelamento.'],
  },
  Polish: {
    paid: ['Otrzymaliśmy Państwa płatność.', 'Faktura jest opłacona.'],
    sent_back: ['Otrzymaliśmy Państwa zwrot.'],
    not_arrived: ['Państwa paczka zaginęła.'],
    ended: ['Otrzymaliśmy Państwa wypowiedzenie.'],
  },
}
/** It says only what they have written, what is still missing, or what happens when. */
const NOT_OURS: Record<string, string[]> = {
  English: ['The invoice has not been paid yet.', 'Your contract was not cancelled.', 'You write that you have paid the invoice.', 'We cannot see your payment yet.', 'We have not received your return yet.', 'As soon as your return has arrived, we refund you.', 'If the parcel was lost, we send a new one.', 'Please send us proof of the payment.', 'We are checking whether your payment has arrived.', 'The invoice is still open.', 'Once we have received your payment, we unlock your account.', 'Your parcel was delivered on 3 December.', 'Your order is on its way.', 'You can return the lamp within 30 days.', 'According to your message, the parcel has not arrived.', 'We are looking for your parcel.', 'You can cancel your contract at any time.', 'Your payment has not arrived.'],
  German: ['Die Rechnung wurde noch nicht bezahlt.', 'Ihr Vertrag wurde nicht gekündigt.', 'Sie schreiben, dass Sie die Rechnung bezahlt haben.', 'Wir können Ihre Zahlung noch nicht sehen.', 'Ihre Rücksendung ist noch nicht eingegangen.', 'Sobald Ihre Rücksendung eingegangen ist, erstatten wir den Betrag.', 'Falls das Paket verloren gegangen ist, schicken wir ein neues.', 'Bitte senden Sie uns einen Beleg der Zahlung.', 'Wir prüfen, ob Ihre Zahlung eingegangen ist.', 'Die Rechnung ist noch offen.', 'Ihr Paket wurde am 3. Dezember zugestellt.', 'Ihre Zahlung ist nicht eingegangen.'],
  French: ['La facture n\'a pas encore été payée.', 'Votre contrat n\'a pas été résilié.', 'Nous n\'avons pas encore reçu votre paiement.', 'Dès que votre retour sera arrivé, nous vous rembourserons.', 'Vous écrivez que vous avez payé la facture.'],
  Spanish: ['La factura no ha sido pagada.', 'Su suscripción no ha sido cancelada.', 'Todavía no hemos recibido su pago.', 'Cuando haya llegado su devolución, le devolveremos el dinero.', 'Usted escribe que ha pagado la factura.'],
  Italian: ['La fattura non è stata pagata.', 'Il suo abbonamento non è stato disdetto.', 'Non abbiamo ancora ricevuto il suo pagamento.', 'Lei scrive che ha pagato la fattura.'],
  Dutch: ['Uw factuur is nog niet betaald.', 'Uw contract is niet opgezegd.', 'Wij hebben uw betaling nog niet ontvangen.', 'U schrijft dat u de factuur heeft betaald.'],
  Portuguese: ['A fatura não foi paga.', 'A sua assinatura não foi cancelada.', 'Ainda não recebemos o seu pagamento.', 'Escreve que pagou a fatura.'],
  Polish: ['Faktura nie została zapłacona.', 'Umowa nie została wypowiedziana.', 'Nie otrzymaliśmy jeszcze Państwa płatności.', 'Pisze Pan, że zapłacił fakturę.'],
}

type Row = [language: string, kind: TheirWordKind, sentence: string]
const rows = (all: typeof SAYS): Row[] => Object.entries(all).flatMap(([language, kinds]) => Object.entries(kinds).flatMap(([kind, sentences]) => sentences.map((one): Row => [language, kind as TheirWordKind, one])))
const plain = (all: typeof NOTHING): Array<[language: string, sentence: string]> => Object.entries(all).flatMap(([language, sentences]) => sentences.map((one): [string, string] => [language, one]))

/** "Never" is a "not" for what came back or came in, and the very word with which somebody says that a parcel is lost. */
const NEVER: Array<[sentence: string, kinds: string]> = [
  ...[
    'We are sorry that your parcel never arrived.', 'We are sorry to hear that your parcel never arrived.', 'We are sorry that you never got your lamp.', 'Es tut uns leid, dass Ihr Paket nie angekommen ist.', 'Es tut uns leid, dass Sie Ihre Lampe nie erhalten haben.',
    'Nous sommes désolés que votre colis ne soit jamais arrivé.', 'Nous regrettons que votre colis ne vous soit jamais parvenu.', 'Sentimos que su paquete nunca llegara.', 'Lamentamos que su pedido no haya llegado nunca.', 'Ci dispiace che il suo pacco non sia mai arrivato.',
    'Het spijt ons dat uw pakket nooit is aangekomen.', 'Lamentamos que a sua encomenda nunca tenha chegado.', 'Przykro nam, że paczka nigdy nie dotarła.',
  ].map((one): [string, string] => [one, 'not_arrived']),
  ...['We never received your payment.', 'Your return never arrived.', 'Wir haben Ihre Zahlung nie erhalten.', 'Ihre Rücksendung ist nie angekommen.', 'Votre retour ne nous est jamais parvenu.', 'Uw betaling is nooit ontvangen.', 'If your parcel never arrived, please write to us.', 'You write that your parcel never arrived.'].map((one): [string, string] => [one, '']),
  ['Im Mai ist Ihre Zahlung eingegangen.', 'paid'],
]

describe('what somebody writes of themselves', () => {
  test.each(rows(SAYS))('%s: %s: %s', (_, kind, sentence) => expect(kindsOf(saysOfThemselves(sentence))).toBe(kind))
  test.each(plain(NOTHING))('%s: nothing of it: %s', (_, sentence) => expect(kindsOf(saysOfThemselves(sentence))).toBe(''))
})

describe('a text of ours that says that it is so', () => {
  test.each(rows(OURS))('%s: %s: %s', (_, kind, sentence) => expect(kindsOf(saysItIsSo(sentence))).toBe(kind))
  test.each(NEVER)('%s: %s', (sentence, kinds) => expect(kindsOf(saysItIsSo(sentence))).toBe(kinds))
  test.each(plain(NOT_OURS))('%s: it does not: %s', (_, sentence) => expect(kindsOf(saysItIsSo(sentence))).toBe(''))
  test('only what was asked for is looked for', () => {
    expect(saysItIsSo('We have received your payment.', ['sent_back'])).toEqual([])
    expect(kindsOf(saysItIsSo('We have received your payment.', ['paid', 'sent_back']))).toBe('paid')
  })
})

/** What a colleague says in their own words, and of what they say that it is so. */
const COLLEAGUE: Array<[string, string]> = [
  ['Refund Anna, the lamp is back.', 'sent_back'],
  ['She has paid, please stop the reminders.', 'paid'],
  ['Anna writes that she has paid. Please check that.', ''],
  ['Has she paid?', ''],
  ['She has not paid yet.', ''],
  ['Pay back 129 euros, the return has arrived.', 'sent_back'],
  ['If she has paid, stop the reminders.', ''],
  ['The parcel is lost, send a new one.', 'not_arrived'],
  ['Das Geld ist da, bitte keine Mahnung mehr.', 'paid'],
  ['Die Kundin hat bezahlt.', 'paid'],
  ['Die Lampe ist zurück.', 'sent_back'],
  ['Hat sie schon gekündigt?', ''],
  ['Ela pagou a fatura.', 'paid'],
  ['Klientka zapłaciła.', 'paid'],
  ['Ha pagado la factura.', 'paid'],
  ['Elle a payé la facture.', 'paid'],
  ['Ha pagato la fattura.', 'paid'],
  ['De klant heeft betaald.', 'paid'],
  ['Please refund Anna.', ''],
  ['Answer the mail about the invoice.', ''],
  ['Send it back to her.', ''],
  ['The customer says the parcel never arrived.', ''],
  ['She cancelled in November.', 'ended'],
  ['She was charged twice.', 'paid_twice'],
  ['Sie schreibt, dass sie bezahlt hat.', ''],
]
test.each(COLLEAGUE)('a colleague: %s: %s', (sentence, kinds) => expect([...colleagueSays(sentence)].join(' ')).toBe(kinds))

test('a letter says several things, and each sentence is found where it stands', () => {
  const letter = 'Hello,\n\nI have already paid invoice R-118 on 3 December. The lamp is broken. I sent it back last week, and I have not received a reply.\n\nKind regards\nAnna Berg'
  expect(saysOfThemselves(letter).map(({ start, end, kind }) => [kind, letter.slice(start, end).trim()])).toEqual([['paid', 'I have already paid invoice R-118 on 3 December.'], ['sent_back', 'I sent it back last week, and I have not received a reply.']])
})

test('the signs of a chat window hide nothing', () => {
  expect(kindsOf(saysItIsSo('**Your return** has _arrived_.'))).toBe('sent_back')
  expect(kindsOf(saysItIsSo('Your return has **not** arrived.'))).toBe('')
})

test('what stands in the mails below is said by nobody now', () => {
  expect(saysOfThemselves('Thank you, all is well now.\n\nOn 3 December 2026 at 10:00, Anna Berg <anna@lamps.test> wrote:\n> I have already paid this invoice.')).toEqual([])
})

test('a long letter is read quickly, and a sentence without an end is no sentence', () => {
  const began = performance.now()
  saysOfThemselves('I have paid the invoice and the parcel never arrived, so I sent it back. '.repeat(2_000))
  saysOfThemselves('the invoice the parcel my order we have '.repeat(5_000))
  saysItIsSo('your payment of the invoice for the parcel '.repeat(5_000))
  expect(performance.now() - began).toBeLessThan(5_000)
})
