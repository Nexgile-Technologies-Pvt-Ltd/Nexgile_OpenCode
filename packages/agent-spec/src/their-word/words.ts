/**
 * How people write that they have paid, sent something back, got nothing, or cancelled before (`index.ts`), and how a letter of ours says that it is so, in the
 * languages of most letters. `<3>` stands for up to three words in between (`../own-data/pattern.ts`).
 */
import { re } from '../own-data/pattern.ts'
import type { TheirWordKind } from './index.ts'

export interface TheirWords {
  /** What somebody says of themselves. */
  says: Readonly<Record<TheirWordKind, readonly RegExp[]>>
  /** They only ask, want to, or say that it was not so. */
  not: readonly RegExp[]
  /** The same of one kind: a reply never came, and a form was sent back. */
  other: Readonly<Partial<Record<TheirWordKind, RegExp>>>
  /** A text of ours says that it is so. */
  ours: Readonly<Record<TheirWordKind, readonly RegExp[]>>
  /** It says only what they have written, or what happens when. */
  notOurs: readonly RegExp[]
}

const all = (...words: string[]): RegExp[] => words.map((one) => re(one))

// ── English ──
const EN = ((): TheirWords => {
  const i = String.raw`(?:i|we|my (?:wife|husband|partner|mother|father|son|daughter|company|bank|assistant)|our (?:company|bank|office|accounting(?: department)?))(?:['’]ve|['’]d| have| has| had)?`
  const when = String.raw`(?:yesterday|today|already|last \p{L}+|this (?:morning|week|month)|(?:on|in|since) (?:the )?(?:\p{N}|\p{L}+day|january|february|march|april|may|june|july|august|september|october|november|december)|[\p{L}\p{N}]+ (?:days?|weeks?|months?) ago|in full|on time|by (?:bank |wire )?(?:transfer|card|credit card|paypal|direct debit|cheque|check)|via \p{L}+)`
  const bill = '(?:invoices?|bills?|amounts?|balance|sum|fees?|it|this|that|them|everything|money|instal?ments?|reminder|total|debt|order)'
  const goods = '(?:parcels?|packages?|packets?|orders?|deliver(?:y|ies)|shipments?|goods|items?|products?|lamps?|devices?|replacements?|purchases?|boxe?s?|things?|stuff)'
  const isNot = String.raw`(?:(?:has|have|had|did|is|are|was|were)(?: not| never| still not|n['’]?t(?: yet| ever)?)|never)`
  const contract = '(?:contracts?|subscriptions?|memberships?|orders?|plan|policy|insurance|account|tariff|it)'
  return {
    says: {
      paid: all(
        `${i} <2> (?:already|long since|just|definitely) <1> (?:paid|settled|transferred|wired|remitted|made <2> payment|sent <3> (?:money|payment|amount))`, `${i} <2> (?:paid|settled|transferred|wired|remitted) <3> ${bill}(?! for)`,
        `${i} <2> (?:paid|settled|transferred|wired|made <2> payment) <6> ${when}`, `${bill} <4> (?:has|have|was|were|is|had)(?: been)? <2> (?:paid|settled|transferred|debited|deducted)(?! to (?:me|us)| by you)`, `payment <4> (?:was|has been|had been) <1> (?:made|sent|transferred|executed)`, String.raw`(?:i|we)(?: have|['’]ve| had) <1> (?:paid|settled)`, 'already <1> (?:paid|settled|transferred)',
        '(?:money|amount|payment) <4> (?:left|gone from|went from|went out of|taken from|debited from|deducted from) <1> (?:my|our) (?:bank )?account',
      ),
      paid_twice: all('(?:paid|charged|billed|debited|deducted|transferred|taken|collected) <6> (?:twice|two times|double|a second time)', '(?:twice|double) (?:charged|billed|debited|paid)', '(?:double|duplicate) (?:charge|payment|debit|billing|booking)'),
      sent_back: all(
        `${i} <3> (?:sent|shipped|posted|mailed|brought|gave|given|took|taken) <6> back`, `${i} <3> returned <3> (?:it|both|all|this|that|them|everything|${goods})`, `(?:is|are|was|were|has been|have been|had been) <2> (?:sent back|returned|shipped back|on (?:its|their|the) way back)(?! to (?:me|us))`,
        `${i} <3> (?:dropped|handed|brought|took|taken) <6> (?:post office|parcel shop|drop[- ]?off|pick[- ]?up point|carrier|courier)`, 'on (?:its|their) way back to you', '(?:return|returned (?:parcel|package|goods|lamp|item)) <3> (?:is|was|has been) <2> (?:on (?:its|the) way|sent|shipped|posted|dropped off|handed over)', '(?:you|your warehouse) (?:should|must|ought to|will) <2> have <4> back(?! to)',
      ),
      not_arrived: all(
        `${goods} <5> ${isNot} <3> (?:arrived?|come|came|been delivered|delivered|here|been received|turned up|turn up|shown up|show up|showed up|reached (?:me|us))`, `(?:it|they) <1> ${isNot} <2> (?:arrived?|come|came|been delivered|turned up|turn up|showed up|show up|reached (?:me|us)|here)`,
        String.raw`(?:i|we)(?: have| had| did|['’]ve|['’]d)?(?: not| never| still|n['’]?t)(?: not| never| yet)? <2> (?:received?|got|gotten|get|seen) <3> (?:${goods}|it|them|anything)`, String.raw`(?:i|we)(?:['’]m|['’]re| am| are) <1> still <1> waiting <1> (?:for|on) <4> ${goods}`,
        'nothing <2> (?:arrived|come|came|delivered|turned up)', `still <2> no <2> ${goods}`, `no <2> ${goods} <3> (?:arrived|came|here|delivered|received)`, `${goods} <3> (?:is|are|was|were|has been|went|got|must have been) <2> (?:lost|missing|stolen)`, `(?:where is|where['’]s|where are) <1> my <2> ${goods}`,
      ),
      ended: all(
        `${i} <3> (?:cancell?ed|terminated|revoked|withdrawn|withdrew|quit|given notice|gave notice)(?! by)`, `${i} <3> sent <6> (?:cancellation|notice|termination|revocation)`, `${contract} <4> (?:was|has been|had been|is) <2> (?:cancell?ed|terminated)(?! by you)`,
        `my (?:written )?(?:cancellation|notice|termination|letter of cancellation) <2> (?:of|from|dated|was sent|went|in) `.trim(),
      ),
    },
    not: all(
      String.raw`(?:i|we)(?: have| had| did| was| were)?(?: not|n['’]?t| never) <2> (?:paid|pay|settled?|transferred|sent|send|returned?|cancell?ed|cancel|terminated?)`, '(?:if|once|until|unless|whether|as soon as|before|in case) <3> (?:i|we|it|the|they|my)', '^should <1> (?:i|we|it|the|they|my)',
      String.raw`(?:i|we)(?:['’]d|['’]ll)? <1> (?:want|would|wish|wanted|can|could|must|should|will|shall|need|cannot|can['’]t|may|might|have to|had to|plan|intend|refuse|like)`, '(?:please|kindly) (?:cancel|return|send|refund)', '(?:hereby|herewith)',
    ),
    other: {
      paid: re(String.raw`(?:paid|pay) <6> for (?:the|this|my|it|a|an|that|\p{N}|one|two|three)|paid (?:attention|off)|(?:voucher|refund|discount) <4> paid`),
      sent_back: re(String.raw`e-?mails?|messages?|forms?|reply|answers?|letters?|contracts?|questionnaires?|documents?|signed|calls?|money|refund|sent <2> back (?:an?|my|the) (?:e-?mail|answer)|you <2> sent|returned to`),
      not_arrived: re(String.raw`(?:received?|got|get|had|seen|waiting for|no|any|my|your|the|an?) <3> (?:answers?|reply|replies|response|e-?mails?|messages?|confirmation|invoices?|refunds?|money|information|calls?|codes?|links?|passwords?|news|feedback|credit|voucher|receipt|technician)`),
      ended: re('(?:appointments?|meetings?|holidays?|flights?|trip|hotel|reservation|you <2> cancell?ed|by you)'),
    },
    ours: {
      paid: all('(?:we|i) <2> (?:received|got|booked|recorded|credited|registered) <4> (?:payments?|money|amount|transfer)', '(?:payment|money|amount|transfer) <8> (?:has arrived|arrived|has been received|was received|has been credited|was credited|has reached us|reached us|has been booked|was booked|is in|came in)', 'thank you (?:very much )?for <3> payments?', '(?:invoice|bill|balance|fee|reminder|amount) <4> (?:is|has been|was|are) <2> (?:paid|settled|balanced|cleared)', 'nothing <2> (?:is )?(?:open|outstanding|owed|due) any ?more'),
      paid_twice: all('(?:we|i) <2> (?:charged|debited|billed|collected|received|booked) <6> (?:twice|double)', '(?:was|were|has been|have been) <3> (?:charged|debited|billed|paid|collected|booked) <2> (?:twice|double)', '(?:double|duplicate) (?:charge|payment|debit|booking) (?:was|has|is)', 'paid <4> twice'),
      sent_back: all(`(?:we|i) <2> (?:received|got) <3> (?:returns?|returned|${goods}) <2> back`, '(?:we|i) <2> (?:received|got) <3> (?:returns?|returned \\p{L}+)', `(?:returns?|${goods}) <5> (?:has arrived|have arrived|arrived|has been received|was received|has reached us|reached us|came back|is back|are back|has come back)(?! to you)`, `thank you (?:very much )?for (?:returning|sending back|sending <4> back|<3> return)`),
      not_arrived: all(`${goods} <5> (?:was|is|has been|were|got|went|must have been) <2> lost`, `${goods} <5> ${isNot} <2> (?:arrived|been delivered|delivered|reached you)`, `(?:lost|missing) (?:parcel|package|order|delivery|shipment)`, `you <2> (?:never|did not|didn['’]t|have not|haven['’]t) <2> (?:got|get|received?|gotten) <3> ${goods}`),
      ended: all(String.raw`(?:we|i) <2> (?:received|got|have) <2> (?:your )?(?:cancellation|notice|termination)`, 'your (?:cancellation|notice|termination) <6> (?:has arrived|arrived|was received|has been received|has been booked|was booked|is valid|took effect|reached us)', `you <2> (?:cancell?ed|terminated|gave notice) <6> (?:in|on|already|before)`, `your ${contract} <4> (?:ended|has ended|was cancell?ed|has been cancell?ed|was terminated|has been terminated)`),
    },
    notOurs: all(
      '(?:you|your|customer|he|she|they) <2> (?:writes?|wrote|says?|said|mentions?|mentioned|claims?|tells?|told|reports?|reported|let (?:us|me) know|message|e-?mail|letter)', '(?:if|once|when|as soon as|until|unless|whether|after|should|in case|provided)', String.raw`(?:cannot|can['’]?t|could not|unable to|do not|don['’]t|have not|haven['’]t|has not|hasn['’]t|did not|didn['’]t|not yet|no <2> payment|nothing) <4> (?:see|find|found|received?|arrived|booked|confirm|recorded|here)`,
      '(?:check|checking|checks|looking|looks?|ask|asking|asks|find out|verify|investigate|trace) <5> (?:whether|if|for|into|where|what)', '(?:please|could you|can you|send us|need) <6> (?:proof|receipt|confirmation|statement|number|label)', '(?:will|would|must|should|can|to) <2> (?:be )?(?:pay|paid|receive|arrive|sent|cancel|returned)',
    ),
  }
})()

// ── German ──
const DE = ((): TheirWords => {
  const month = '(?:januar|jänner|februar|märz|april|mai|juni|juli|august|september|oktober|november|dezember)'
  const ich = String.raw`(?:ich|wir|(?:meine?|unsere?) (?:frau|mann|partner|partnerin|mutter|vater|sohn|tochter|firma|bank|buchhaltung))`
  const habe = '(?:habe|haben|hab|hatte|hatten|hat)'
  const when = String.raw`(?:bereits|schon|längst|gestern|heute|vorgestern|letzte[nrs]? \p{L}+|vorige[nrs]? \p{L}+|am (?:\p{N}|\p{L}+tag)|im ${month}|vor [\p{L}\p{N}]+ (?:tagen|wochen|monaten|tag|woche|monat)|per \p{L}+|fristgerecht|pünktlich|vollständig|online)`
  const bill = '(?:rechnung(?:en)?|betrag|beträge|summe|forderung|geld|mahnung|gebühr|rate|raten|das|sie|ihn|diese|dies|alles|gesamtbetrag|restbetrag|ware)'
  const paid = '(?:bezahlt|beglichen|überwiesen|gezahlt|angewiesen|eingezahlt)'
  const goods = String.raw`(?:(?!rück)[\p{L}-]*(?:paket|päckchen|sendung|lieferung|bestellung|ware|artikel|lampe|gerät|produkt|ersatz)(?:e|en|n|s)?)`
  const arrived = '(?:angekommen|eingetroffen|geliefert(?: worden)?|zugestellt(?: worden)?|da|hier|erhalten|bekommen|gekommen|aufgetaucht)'
  const no = '(?:nicht|nie|niemals|noch nicht|noch nie|noch immer nicht|immer noch nicht|nichts)'
  const back = '(?:zurückgeschickt|zurückgesendet|zurückgesandt|zurückgegeben|zurückgebracht|retourniert|zurück geschickt|zurück gesendet|eingeschickt)'
  return {
    says: {
      paid: all(`${ich} <4> ${habe} <10> ${paid}`, `${habe} (?:ich|wir) <10> ${paid}`, `${habe} <6> ${bill} <6> ${paid}`, `${bill} <4> (?:ist|war|wurde|sind|wurden) <8> (?:${paid}|abgebucht|abgegangen)(?: worden)?`, `${bill} ${paid} ${habe}`, `(?:die |meine )?(?:zahlung|überweisung) <4> (?:ist|wurde|erfolgte|ging) <6> (?:erfolgt|raus|ausgeführt|abgebucht|am|vor|getätigt|veranlasst)`, `(?:überwies|bezahlte|zahlte|beglich) (?:ich|wir)`, `(?:schon|bereits|längst) (?:lange |längst )?${paid}`, `${ich} (?:überwies|bezahlte|zahlte|beglich)`),
      paid_twice: all('(?:doppelt|zweimal|zwei mal|2x|ein zweites mal) <4> (?:abgebucht|bezahlt|überwiesen|berechnet|eingezogen|belastet|gezahlt|in rechnung)', '(?:doppelabbuchung|doppelzahlung|doppelbuchung|doppelte (?:abbuchung|zahlung|buchung|belastung))'),
      sent_back: all(`${ich} <4> ${habe} <10> ${back}`, `${habe} (?:ich|wir) <10> ${back}`, `${habe} <8> ${goods} <8> ${back}`, `${goods} <4> (?:ist|sind|wurde|wurden) <6> ${back}`, `(?:ist|sind) <5> (?:auf dem (?:rückweg|weg zurück)|(?:unterwegs|auf dem weg) (?:zurück|zu ihnen))`, `(?:rücksendung|retoure) <6> (?:abgeschickt|aufgegeben|abgegeben|verschickt|unterwegs|raus|eingeworfen)`, `(?:zur post|im paketshop|bei der post|an der packstation|in den paketshop) <4> (?:gebracht|abgegeben|aufgegeben)`, `schickte <8> zurück`, `(?:müsste|müssten|sollte|sollten|dürfte) <5> (?:wieder|zurück) <2> (?:bei ihnen|bei euch|da|dort) <2> sein`),
      not_arrived: all(`${goods} <8> (?:${no}|kein\\p{L}*) <4> ${arrived}`, `(?:${no}) <2> (?:bei (?:mir|uns) )?(?:angekommen|eingetroffen|geliefert worden|zugestellt worden|aufgetaucht)`, `kein\\p{L}* <2> ${goods} <6> ${arrived}`, `${goods} <6> ${no} <3> (?:erhalten|bekommen)`, `(?:habe|haben|hab) (?:ich |wir )?<5> nichts <2> (?:erhalten|bekommen|gekriegt)`, `(?:warte|warten) <4> (?:auf|noch auf) <4> ${goods}`, `${goods} <4> (?:ist|sind|ging|kam|wurde) <4> (?:verloren|verschwunden|weg|gestohlen|abhanden)`, `wo (?:ist|bleibt|bleiben|sind) <2> ${goods}`, `${goods} <4> (?:kam|kamen|fehlt|fehlen) (?:${no}|noch|immer noch|bis heute)`, `es (?:ist|kam) <3> nichts <2> (?:angekommen|an|gekommen)`),
      ended: all(`${ich} <4> ${habe} <10> (?:gekündigt|storniert|widerrufen|abbestellt)`, `${habe} (?:ich|wir) <10> (?:gekündigt|storniert|widerrufen|abbestellt)`, `${habe} <8> (?:vertrag|abo|abonnement|bestellung|mitgliedschaft|tarif|versicherung) <8> (?:gekündigt|storniert|widerrufen|abbestellt)`, `(?:vertrag|abo|abonnement|bestellung|mitgliedschaft|tarif|versicherung) <4> (?:ist|war|wurde) <6> (?:gekündigt|storniert|widerrufen)`, `meine[rn]? (?:kündigung|stornierung|widerruf) <2> (?:vom|von|aus|im|am)`, `(?:kündigung|widerruf|stornierung) <6> (?:abgeschickt|geschickt|gesendet|verschickt|eingereicht)`, `(?:bin|sind) <8> zurückgetreten`),
    },
    not: all(`(?:nicht|nie|niemals|nichts|kein\\p{L}*) <2> (?:${paid}|${back}|gekündigt|storniert|widerrufen)`, String.raw`(?:wenn|falls|sobald|ob|bevor|solange|bis|sofern|nachdem) <8> \p{L}+`, '(?:ich|wir) (?:möchte|möchten|will|wollen|würde|würden|kann|können|muss|müssen|soll|sollen|werde|werden|darf|dürfen|könnte|brauche)', '(?:möchte|möchten|will|wollen|würde|würden|kann|können|muss|müssen|soll|sollen|werde|werden) (?:ich|wir|man)', '(?:hiermit|bitte (?:stornieren|kündigen|erstatten))'),
    other: {
      paid: re(String.raw`(?:bezahlt|gezahlt) für|für (?:die|das|den|diese|eine|einen|\p{N}) <6> (?:bezahlt|gezahlt)|(?:noch|bisher) nicht|erstattet`),
      sent_back: re(String.raw`e-?mails?|mails?|formular\p{L}*|antwort\p{L}*|brief\p{L}*|vertr\p{L}+|fragebogen|unterlagen|unterschrieben\p{L}*|geld`),
      not_arrived: re(String.raw`(?:[\p{L}-]*(?:antwort|e-?mail|mail|nachricht|bestätigung|rechnung|erstattung|gutschrift|rückmeldung|rückruf|code|link|passwort|info|information|gutschein|techniker|geld)(?:en|s|e)?)`),
      ended: re('(?:termin|urlaub|flug|reise|hotel|reservierung|sie <1> (?:haben|hatten) <8> (?:gekündigt|storniert)|(?:haben|hatten) sie|von ihnen)'),
    },
    ours: {
      paid: all(`(?:ihre|deine|die|eure) (?:zahlung|überweisung) <10> (?:eingegangen|angekommen|erhalten|verbucht|gebucht|gutgeschrieben|da)`, `(?:haben|habe) <4> (?:ihre|deine|die|eure) (?:zahlung|überweisung) <6> (?:erhalten|verbucht|bekommen|gebucht)`, `(?:betrag|geld|summe) <8> (?:eingegangen|gutgeschrieben|verbucht|angekommen)`, `(?:vielen |herzlichen |besten )?dank für <2> (?:zahlung|überweisung)`, `(?:danken|bedanken) <5> (?:zahlung|überweisung)`, `(?:rechnung|mahnung|forderung|betrag) <4> (?:ist|sind|wurde) <4> (?:bezahlt|beglichen|ausgeglichen|erledigt)`, `(?:konto|kundenkonto) ist <2> ausgeglichen`, `(?:zahlungseingang|geldeingang) <6> (?:verbucht|bestätigt|bestätigen|festgestellt)`),
      paid_twice: all('(?:doppelt|zweimal) <4> (?:abgebucht|eingezogen|berechnet|bezahlt|belastet|eingegangen|verbucht)', '(?:doppelabbuchung|doppelzahlung|doppelbuchung|doppelte (?:abbuchung|zahlung|buchung|belastung))'),
      sent_back: all(`(?:ihre|deine|die|eure) (?:rücksendung|retoure) <8> (?:eingegangen|angekommen|erhalten|eingetroffen|da|bearbeitet)`, `(?:haben|habe) <4> (?:rücksendung|retoure) <6> (?:erhalten|bekommen)`, `${goods} <6> (?:wieder|zurück) <3> (?:bei uns|eingegangen|angekommen|eingetroffen|erhalten|da)`, `${goods} <6> (?:bei uns|in unserem lager) <3> (?:eingegangen|angekommen|eingetroffen)`, `dank für <3> (?:rücksendung|retoure)`, `(?:haben|habe) <2> ${goods} <2> zurück(?:erhalten|bekommen)`),
      not_arrived: all(`${goods} <8> (?:verloren gegangen|verlorengegangen|verschollen|verloren)`, `${goods} <8> ${no} <4> (?:angekommen|zugestellt|geliefert|eingetroffen)`, '(?:verlorene|verschollene)[srn]? (?:paket|sendung|lieferung)', `sie <4> ${goods} <3> ${no} <3> (?:erhalten|bekommen)`),
      ended: all(`(?:ihre|deine|die|eure) (?:kündigung|stornierung) <10> (?:eingegangen|erhalten|angekommen|verbucht|wirksam|bestätigt|vorgemerkt)`, `(?:haben|habe) <4> (?:kündigung|stornierung|widerruf) <6> (?:erhalten|bekommen|verbucht)`, `sie <2> (?:haben|hatten) <8> (?:gekündigt|storniert|widerrufen)`, `(?:vertrag|abo|abonnement|bestellung|mitgliedschaft|tarif) <4> (?:ist|wurde|endete) <6> (?:gekündigt|beendet|storniert|am|im|zum)`),
    },
    notOurs: all(
      String.raw`(?:sie|du|ihr|kundin|kunde|er) <1> (?:schreiben|schreibst|schreibt|sagen|sagst|sagt|teilen|teilt|berichten|berichtet|geben an|gibt an|erwähnen|erwähnt)`, '(?:schrieben|sagten|teilten|berichteten|meldeten) <1> (?:sie|uns|mir)', '(?:ihrer|ihre|deiner) (?:nachricht|mail|e-?mail|schreiben|angabe|aussage|angaben) <2> (?:nach|zufolge)?',
      '(?:wenn|falls|sobald|ob|bis|sofern|nachdem|bevor|solange)', String.raw`(?:nicht|noch nicht|kein\p{L}*|nichts|keinerlei) <6> (?:sehen|finden|eingegangen|erhalten|verbucht|feststellen|bestätigen|angekommen|gefunden|vor|vorliegen|erkennen|zahlungseingang)`,
      '(?:prüfe|prüfen|prüft|klären|klärt|kläre|schauen|schaut|schaue|suchen|sucht|forschen|nachforschung\\p{L}*|nachsehen|fragen|fragt)', '(?:bitte|benötigen|brauchen|schicken sie|senden sie) <8> (?:nachweis|beleg|quittung|bestätigung|kontoauszug|sendungsnummer)', '(?:wird|werden|muss|müssen|sollte|sollten|kann|können) <8> (?:bezahlt|überwiesen|eingehen|ankommen|gekündigt|zurückgeschickt)',
    ),
  }
})()

// ── French ──
const FR = ((): TheirWords => {
  const je = String.raw`(?:j['’]ai|nous avons|j['’]avais|on a|(?:ma femme|mon mari|ma banque|ma mère|mon père|mon entreprise|notre comptabilité) a)`
  const bill = '(?:factures?|montant|somme|solde|frais|mensualité|échéance|total|commande)'
  const goods = '(?:colis|paquets?|commandes?|livraisons?|articles?|produits?|lampes?|appareils?|marchandises?|envoi|remplacement)'
  return {
    says: {
      paid: all(`${je} <4> (?:payée?s?|réglée?s?|virée?s?|versée?s?|acquittée?s?) <6> (?:${bill}|hier|le \\p{N}+|en \\p{L}+|il y a|par|la semaine|tout|aujourd['’]hui)`, `${je} <1> (?:déjà|bien|pourtant) <2> (?:payée?s?|réglée?s?|virée?s?|versée?s?|acquittée?s?|effectué)`, `${bill} <4> (?:est|a été|ont été|sont) <3> (?:payée?s?|réglée?s?|virée?s?|versée?s?|acquittée?s?|débitée?s?|prélevée?s?)`, `je (?:l['’]|les |la |le )ai <3> (?:payée?s?|réglée?s?|virée?s?)`, `(?:paiement|virement|règlement) <4> (?:a été|est) <3> (?:effectué|fait|parti|envoyé|exécuté|débité)`, `${je} <3> (?:effectué|fait|envoyé) <2> (?:paiement|virement|règlement)`, 'déjà (?:été )?(?:payée?s?|réglée?s?|acquittée?s?)'),
      paid_twice: all('(?:payée?s?|débitée?s?|prélevée?s?|facturée?s?|réglée?s?|encaissée?s?) <6> (?:deux fois|en double|à deux reprises)', '(?:double (?:prélèvement|paiement|débit|facturation))', 'deux fois <4> (?:débité|prélevé|payé|facturé)'),
      sent_back: all(`${je} <4> (?:renvoyée?s?|retournée?s?|réexpédiée?s?|rendue?s?|rapportée?s?)`, `je (?:vous )?(?:l['’]|les |la |le )?ai <3> (?:renvoyée?s?|retournée?s?|réexpédiée?s?)`, `${goods} <4> (?:est|sont|a été|ont été) <4> (?:renvoyée?s?|retournée?s?|réexpédiée?s?|en route vers vous|sur le chemin du retour)`, `(?:déposée?|remise?|apportée?) <5> (?:à la poste|au bureau de poste|au point relais|en point relais|au transporteur)`, `retour <4> (?:a été|est) <2> (?:envoyé|expédié|posté|parti)`),
      not_arrived: all(`${goods} <4> (?:n['’]est|ne sont|n['’]a|n['’]ont) <2> (?:jamais|pas|toujours pas|pas encore|encore pas) <3> (?:arrivée?s?|livrée?s?|parvenue?s?|reçue?s?|été livrée?s?|été reçue?s?)`, `(?:je|nous) n['’](?:ai|avons) <2> (?:jamais|pas|toujours pas|pas encore|encore rien|rien) <2> (?:reçue?s?|eu) <3> (?:${goods}|(?=$|[.!]))`, `rien (?:n['’]est|ne m['’]est|ne nous est) <2> (?:arrivé|livré|parvenu)`, `(?:je|nous) n['’](?:ai|avons) <3> rien <1> reçu`, `${goods} <2> n['’]est <3> pas <1> là`, `(?:j['’]attends|nous attendons|attends) <2> (?:toujours|encore) <3> ${goods}`, `${goods} <4> (?:est|a été|s['’]est) <2> (?:perdue?s?|disparue?s?|volée?s?|égarée?s?)`, `où (?:est|sont|en est) <2> ${goods}`, `aucune? <1> ${goods} <4> (?:arrivée?|livrée?|reçue?)`),
      ended: all(`${je} <4> (?:résiliée?|annulée?|rétractée?|dénoncée?)`, `je (?:l['’]|la |le )?ai <3> (?:résiliée?|annulée?)`, `(?:contrat|abonnement|commande|adhésion|assurance) <4> (?:a été|est) <3> (?:résiliée?|annulée?)`, `(?:ma|notre) (?:lettre de )?(?:résiliation|demande de résiliation|annulation|rétractation) <2> (?:du|de|d['’]|en|a été envoyée)`, `${je} <3> envoyé <4> (?:résiliation|annulation|rétractation)`),
    },
    not: all(`(?:je|nous|on) n['’](?:ai|avons|a|avais) <2> (?:pas|jamais|rien|pas encore) <2> (?:payé|réglé|viré|versé|renvoyé|retourné|résilié|annulé|effectué)`, String.raw`(?:si|dès que|lorsque j['’]aurai|quand j['’]aurai|avant que|avant de|à condition) <4> \p{L}+`, '(?:je|nous|on) <1> (?:veux|voudrais|souhaite|souhaiterais|souhaitons|voudrions|peux|pourrais|dois|devrais|vais|allons|aimerais|désire|compte)', "(?:est-ce que|comment|par la présente|veuillez (?:annuler|résilier|rembourser))"),
    other: {
      paid: re(String.raw`(?:payé|payée|réglé) <4> (?:pour (?:la|le|cette|ce|un|une|les|\p{N}))`),
      sent_back: re("(?:e-?mails?|mails?|messages?|formulaires?|réponses?|lettres?|contrats?|questionnaires?|documents?|signée?s?|argent)"),
      not_arrived: re(String.raw`(?:réponses?|e-?mails?|mails?|messages?|confirmations?|factures?|remboursements?|argent|nouvelles?|informations?|appels?|codes?|liens?|avoir|technicien)`),
      ended: re("(?:rendez-vous|réunion|vacances|vol|voyage|hôtel|réservation|vous avez <2> (?:annulé|résilié))"),
    },
    ours: {
      paid: all("(?:nous avons|j['’]ai) <2> (?:reçu|encaissé|enregistré) <3> (?:paiement|virement|règlement)", '(?:votre|ton|le) (?:paiement|virement|règlement) <8> (?:est arrivé|a été reçu|nous est parvenu|a été enregistré|est bien arrivé|a bien été reçu|reçu|enregistré|encaissé)', 'merci <3> (?:paiement|virement|règlement)', `${bill} <4> (?:est|a été|sont) <3> (?:payée?s?|réglée?s?|soldée?s?)`, 'votre compte est <2> (?:soldé|à jour)'),
      paid_twice: all('(?:débitée?s?|prélevée?s?|facturée?s?|payée?s?|encaissée?s?) <6> (?:deux fois|en double|à deux reprises)', '(?:double (?:prélèvement|paiement|débit|facturation))'),
      sent_back: all("(?:nous avons|j['’]ai) <2> (?:reçu|réceptionné) <2> (?:votre|le|ton) retour", `(?:votre|le|ton) retour <6> (?:est arrivé|a été reçu|nous est parvenu|réceptionné|est bien arrivé|a bien été reçu)`, `${goods} <4> (?:est|sont) <3> (?:de retour|revenue?s?) <2> (?:chez nous|dans)`, `merci <3> (?:retour|renvoi|renvoyé|retourné)`, `(?:nous avons|j['’]ai) <2> (?:reçu|récupéré) <2> ${goods} <2> (?:en retour|retourn\\p{L}+|renvoy\\p{L}+)`),
      not_arrived: all(`${goods} <6> (?:perdue?s?|égarée?s?)`, `${goods} <5> (?:n['’]est|n['’]a|ne sont) <2> (?:pas|jamais) <3> (?:arrivée?s?|livrée?s?|été livrée?s?)`, `${goods} <5> (?:ne <1> soi(?:t|ent)|n['’]ai(?:t|ent)) <2> (?:pas|jamais) <3> (?:arrivée?s?|livrée?s?|parvenue?s?)`),
      ended: all("(?:nous avons|j['’]ai) <2> (?:reçu|enregistré) <2> (?:votre|ta|la) <1> (?:résiliation|annulation|rétractation)", '(?:votre|ta|la) (?:résiliation|annulation) <6> (?:a été enregistrée|est enregistrée|a été reçue|nous est parvenue|est effective|a bien été)', 'vous avez <3> (?:résilié|annulé) <6> (?:le|en|déjà)', '(?:votre|ton) (?:contrat|abonnement) <4> (?:a été résilié|est résilié|a pris fin|est terminé|a été annulé)'),
    },
    notOurs: all(
      "(?:vous|client|cliente|il|elle|tu) <2> (?:écrivez|écrivez-vous|dites|dit|indiquez|indique|mentionnez|signalez|signale|affirmez|expliquez|nous informez|écrit|écris|dis)", '(?:selon|d’après|d\'après) (?:vous|votre)', "(?:si|dès que|lorsque|quand|après|avant|jusqu['’]à|à condition)", "(?:ne|n['’]\\p{L}+) <4> (?:pas|aucune?|rien|jamais) <5> (?:trouv\\p{L}*|voi\\p{L}*|vois|reçue?|arrivé|enregistré|confirmer|parvenue?|paiement|trace)",
      '(?:vérifi\\p{L}*|contrôl\\p{L}*|recherch\\p{L}*|renseign\\p{L}*|demand\\p{L}*|enquête)', '(?:envoyez|envoyer|merci de|pourriez-vous|besoin) <6> (?:preuve|justificatif|reçu|confirmation|relevé|numéro)', '(?:sera|seront|devra|doit|peut) <4> (?:payée?|réglée?|reçue?|résiliée?|renvoyée?|être)',
    ),
  }
})()

// ── Spanish ──
const ES = ((): TheirWords => {
  const he = '(?:he|hemos|había|ya|mi (?:mujer|marido|banco|madre|padre|empresa) ha)'
  const bill = '(?:facturas?|importe|cantidad|saldo|recargo|cuota|total|recibo|pedido)'
  const goods = '(?:paquetes?|pedidos?|envíos?|entregas?|artículos?|productos?|lámparas?|aparatos?|mercancía|reemplazo)'
  const no = '(?:no|nunca|aún no|todavía no|jamás)'
  return {
    says: {
      paid: all(`${he} <3> (?:pagado|abonado|transferido|liquidado|ingresado|hecho <2> (?:pago|transferencia)|realizado <2> (?:pago|transferencia))`, `(?:pagué|aboné|transferí|liquidé|ingresé|pagamos|abonamos) <6> (?:${bill}|ayer|el \\p{N}+|en \\p{L}+|hace|la semana|todo|hoy|por transferencia|con tarjeta)`, `ya (?:lo |la |los |las )?(?:pagué|aboné|pagamos|está pagad[oa]|está abonad[oa])`, `${bill} <3> (?:está|fue|ha sido|están|fueron) <3> (?:pagad[oa]s?|abonad[oa]s?|liquidad[oa]s?|cobrad[oa]s?|cargad[oa]s?)`, `(?:hice|realicé|hicimos) <2> (?:pago|transferencia)`, `(?:el )?pago <4> (?:fue|se|está|ha sido) <2> (?:hizo|realizó|realizado|hecho|enviado|efectuado)`),
      paid_twice: all('(?:cobrado|cobraron|pagado|pagué|cargado|cargaron|facturado|abonado|cobrada) <6> (?:dos veces|por duplicado|doble)', '(?:doble (?:cobro|cargo|pago)|cobro (?:doble|duplicado)|pago (?:doble|duplicado))', 'dos veces <4> (?:cobrado|cargado|pagado)'),
      sent_back: all(`(?:he|hemos|había) <4> (?:devuelto|enviado de vuelta|mandado de vuelta|reenviado)`, `(?:devolví|devolvimos|envié de vuelta|mandé de vuelta)(?! (?:la llamada|el dinero))`, `${goods} <3> (?:está|fue|ha sido|están|fueron) <3> (?:devuelt[oa]s?|de camino de vuelta|en camino de vuelta|de vuelta)`, `(?:entregué|dejé|llevé|entregado|dejado|llevado) <6> (?:en correos|a correos|en la oficina de correos|al mensajero|al transportista|en el punto de recogida)`, `(?:envié|mandé|enviamos|mandamos|he enviado|he mandado) <4> de vuelta`, `${goods} <3> (?:de|en) camino de vuelta`, `(?:la )?devolución <4> (?:está en camino|fue enviada|ha sido enviada|ya está enviada|salió)`),
      not_arrived: all(`${goods} <4> ${no} <3> (?:llegado|llegó|llegaron|llega|entregad[oa]s?|recibid[oa]s?|entregaron)`, `${no} <2> (?:he|hemos|había) <2> recibido <3> (?:${goods}|nada)`, `${no} <2> (?:recibí|recibimos) <3> (?:${goods}|nada)`, `${no} <2> (?:ha|han) <2> llegado <3> ${goods}`, `no (?:me |nos )?(?:ha )?(?:llegado|llegó) nada`, `(?:sigo|seguimos|estoy|todavía) esperando <3> ${goods}`, `${goods} <4> (?:se ha|se|está|fue|ha sido) <2> (?:perdido|perdió|perdid[oa]|robad[oa]|extraviad[oa]|extravió)`, `(?:dónde|donde) está <2> ${goods}`),
      ended: all(`(?:he|hemos|había|ya) <4> (?:cancelado|rescindido|dado de baja|anulado|desistido)`, `(?:cancelé|cancelamos|rescindí|anulé|di de baja|me di de baja) <6> (?:contrato|suscripción|pedido|seguro|en|el|ya|hace|ayer|abono)`, `(?:contrato|suscripción|pedido|seguro|abono) <3> (?:está|fue|ha sido) <3> (?:cancelad[oa]|rescindid[oa]|anulad[oa]|dad[oa] de baja)`, `mi (?:cancelación|baja|rescisión|carta de cancelación) <2> (?:del|de|en|fue enviada)`, `(?:envié|mandé|he enviado|he mandado) <4> (?:cancelación|baja|rescisión)`),
    },
    not: all('(?:no|nunca|aún no|todavía no) <2> (?:he|hemos|había)? <1> (?:pagado|pagué|abonado|devuelto|devolví|cancelado|cancelé|transferido)', String.raw`(?:si|cuando haya|en cuanto|antes de|hasta que|en caso de) <4> \p{L}+`, '(?:quiero|quisiera|querría|me gustaría|puedo|podría|debo|tengo que|voy a|vamos a|deseo|necesito|queremos|podemos)', '(?:por la presente|por favor (?:cancelen|cancele|anulen|devuelvan))'),
    other: {
      paid: re(String.raw`(?:pagado|pagué|pagamos|abonado) <4> por (?:la|el|esta|este|una|un|\p{N})`),
      sent_back: re('(?:correos electrónicos?|e-?mails?|mensajes?|formularios?|respuestas?|cartas?|contratos?|cuestionarios?|documentos?|firmad[oa]s?|dinero|llamadas?)'),
      not_arrived: re('(?:respuestas?|correo|e-?mails?|mensajes?|confirmación|facturas?|reembolsos?|dinero|noticias?|información|llamadas?|códigos?|enlaces?|técnico|abono)'),
      ended: re('(?:citas?|reunión|vacaciones|vuelo|viaje|hotel|reserva|ustedes <2> cancel\\p{L}+)'),
    },
    ours: {
      paid: all('(?:hemos|he) <2> (?:recibido|registrado|contabilizado) <2> (?:su|tu|el|la) (?:pago|transferencia)', '(?:su|tu|el|la) (?:pago|transferencia) <6> (?:ha llegado|llegó|fue recibid[oa]|ha sido recibid[oa]|está registrad[oa]|se ha registrado|ha entrado)', 'gracias por <2> (?:pago|transferencia)', `${bill} <3> (?:está|ha sido|fue|están) <2> (?:pagad[oa]s?|liquidad[oa]s?|abonad[oa]s?|saldad[oa]s?)`, 'recibimos <2> (?:pago|transferencia)'),
      paid_twice: all('(?:cobrado|cobramos|cargado|cargamos|facturado|pagado|cobrada) <6> (?:dos veces|por duplicado|doble)', '(?:doble (?:cobro|cargo|pago)|cobro (?:doble|duplicado)|pago (?:doble|duplicado))'),
      sent_back: all('(?:hemos|he) <2> recibido <2> devolución', 'recibimos <2> devolución', '(?:su|tu|la) devolución <6> (?:ha llegado|llegó|fue recibida|ha sido recibida|está en nuestro almacén)', `${goods} <3> (?:está|están|ya está) <2> (?:de vuelta|de nuevo) <2> (?:con nosotros|en nuestro|aquí)`, `gracias por <3> (?:devolución|devolver\\p{L}*|devuelto)`),
      not_arrived: all(`${goods} <5> (?:se ha perdido|se perdió|está perdid[oa]|se ha extraviado|se extravió|ha sido extraviado)`, `${goods} <4> (?:no|nunca) <2> (?:ha sido entregado|ha llegado|fue entregad[oa]|llegó|se ha entregado)`, `${goods} <4> (?:no|nunca) <2> (?:llegara|llegase|haya llegado|haya sido entregad[oa]|se haya entregado)`),
      ended: all('(?:hemos|he) <2> (?:recibido|registrado) <2> (?:su|tu|la) (?:cancelación|baja|rescisión)', '(?:su|tu|la) (?:cancelación|baja|rescisión) <6> (?:ha llegado|fue recibida|ha sido registrada|está registrada|es efectiva|ha sido recibida)', '(?:usted )?(?:canceló|rescindió|ha cancelado) <6> (?:en|el|ya)', '(?:su|tu) (?:contrato|suscripción) <4> (?:fue cancelad[oa]|ha sido cancelad[oa]|está cancelad[oa]|terminó|finalizó)'),
    },
    notOurs: all(
      '(?:usted|cliente|clienta|él|ella|nos|me) <2> (?:escribe|escribes|escribió|dice|dices|dijo|indica|menciona|comenta|informa|comunica|afirma)', '(?:escribe|indica|comenta|menciona|dice|afirma|nos dice|nos informa|nos comunica|según usted|según su) (?:que|mensaje|correo)?', '(?:si|cuando|en cuanto|después de|antes de|hasta|en caso de|una vez)', '(?:no|ningún|ninguna|nada) <5> (?:encontr\\p{L}*|vemos|veo|recibid[oa]|llegado|registrado|confirmar|consta|constan|aparece|pago registrado)',
      '(?:comprob\\p{L}*|verific\\p{L}*|revis\\p{L}*|investig\\p{L}*|averigu\\p{L}*|consult\\p{L}*|rastre\\p{L}*)', '(?:envíe|envíenos|mande|necesitamos|podría|por favor) <6> (?:comprobante|justificante|recibo|extracto|número)', '(?:será|serán|debe|puede|tiene que) <4> (?:pagar|pagad[oa]|recib\\p{L}*|cancel\\p{L}*|devolver|ser)',
    ),
  }
})()

// ── Italian ──
const IT = ((): TheirWords => {
  const ho = '(?:ho|abbiamo|avevo|(?:mia moglie|mio marito|la mia banca|mia madre|mio padre|la mia azienda) ha)'
  const bill = '(?:fattur[ae]|importo|somma|saldo|bolletta|rata|totale|sollecito|ordine)'
  const goods = '(?:pacch?[oi]|ordin[ei]|spedizion[ei]|consegn[ae]|articol[oi]|prodott[oi]|lampad[ae]|apparecchi[oa]?|merce|sostituzione)'
  const no = '(?:non|mai|non ancora|ancora non)'
  return {
    says: {
      paid: all(`${ho} <3> (?:pagat[oaie]|saldat[oaie]|versat[oaie]|bonificat[oaie]) <6> (?:${bill}|ieri|il \\p{N}+|a \\p{L}+|in \\p{L}+|tutto|fa|con|tramite|la settimana|oggi|già)`, `${ho} <1> già <2> (?:pagat[oaie]|saldat[oaie]|versat[oaie]|fatto <2> (?:bonifico|pagamento)|effettuato)`, `l['’]ho <2> (?:pagat[oa]|saldat[oa])`, `${bill} <3> (?:è|è stat[oa]|sono stat[ei]|risulta) <3> (?:pagat[oaie]|saldat[oaie]|versat[oaie]|addebitat[oaie])`, `${ho} <2> (?:fatto|effettuato|eseguito|inviato) <2> (?:bonifico|pagamento)`, `(?:il )?(?:bonifico|pagamento) <3> (?:è|è stato) <3> (?:fatto|effettuato|partito|eseguito|inviato)`, 'già (?:stat[oa] )?(?:pagat[oaie]|saldat[oaie])'),
      paid_twice: all('(?:addebitat[oaie]|pagat[oaie]|fatturat[oaie]|prelevat[oaie]|incassat[oaie]) <6> (?:due volte|doppi[oa]|in doppio)', '(?:doppi[oa] (?:addebito|pagamento|prelievo|fatturazione))', 'due volte <4> (?:addebitat[oa]|pagat[oa])'),
      sent_back: all(`${ho} <4> (?:restituit[oaie]|rispedit[oaie]|rimandat[oaie]|reso|resa|resi|inviat[oaie] indietro|rinviat[oaie])`, `(?:l['’]|ve l['’]|ve li |vi )ho <3> (?:restituit[oaie]|rispedit[oaie]|rimandat[oaie])`, `${goods} <3> (?:è|sono|è stat[oa]|sono stat[ei]) <3> (?:restituit[oaie]|rispedit[oaie]|rimandat[oaie]|sulla via del ritorno|in viaggio di ritorno)`, `(?:portat[oa]|consegnat[oa]|lasciat[oa]) <6> (?:alla posta|all['’]ufficio postale|in posta|al corriere|al punto di ritiro)`, `(?:il )?reso <4> (?:è stato|è) <2> (?:spedito|inviato|partito|consegnato|in viaggio)`, `${goods} <4> (?:in viaggio|in arrivo|di ritorno) (?:verso di|da|presso di) voi`),
      not_arrived: all(`${goods} <4> ${no} <3> (?:è|sono|mi è|ci è) <3> (?:arrivat[oaie]|consegnat[oaie]|stat[oaie] consegnat[oaie]|stat[oaie] recapitat[oaie])`, `non <2> (?:ho|abbiamo) <3> (?:mai|ancora|più)? <1> ricevut[oaie] <3> (?:${goods}|nulla|niente)`, `non (?:è|mi è|ci è) <3> arrivat[oaie] <3> (?:${goods}|nulla|niente)`, `(?:sto|stiamo) (?:ancora )?aspettando <3> ${goods}`, `aspetto ancora <3> ${goods}`, `${goods} <4> (?:è andat[oa]|è|si è|è stat[oa]) <2> (?:pers[oa]|smarrit[oa]|rubat[oa]|perdut[oa])`, `(?:dove è|dov['’]è|dove sono) <2> ${goods}`),
      ended: all(`${ho} <4> (?:disdett[oa]|cancellat[oa]|annullat[oa]|receduto|revocat[oa])`, `l['’]ho <2> (?:disdett[oa]|annullat[oa]|cancellat[oa])`, `(?:contratto|abbonamento|ordine|iscrizione|assicurazione|polizza) <3> (?:è|è stat[oa]) <3> (?:disdett[oa]|annullat[oa]|cancellat[oa])`, `(?:la )?mia (?:disdetta|cancellazione|lettera di disdetta) <2> (?:del|di|dell['’]|è stata|a)`, `${ho} <3> (?:inviato|mandato|spedito) <3> disdetta`),
    },
    not: all('non <2> (?:ho|abbiamo|avevo|l[\'’]ho) <2> (?:ancora|mai)? <1> (?:pagat[oa]|saldat[oa]|restituit[oa]|rispedit[oa]|disdett[oa]|annullat[oa])', String.raw`(?:se|quando avrò|appena|prima di|finché|nel caso) <4> \p{L}+`, '(?:voglio|vorrei|vorremmo|posso|potrei|devo|dobbiamo|desidero|intendo|possiamo|bisogno)', '(?:con la presente|per favore (?:annullate|cancellate|rimborsate))'),
    other: {
      paid: re(String.raw`(?:pagato|pagata|versato) <4> per (?:la|il|questa|questo|una|un|\p{N})`),
      sent_back: re('(?:e-?mail|mail|messaggi[oa]?|modul[oi]|rispost[ae]|letter[ae]|contratt[oi]|questionari[oa]?|document[oi]|firmat[oaie]|denaro|soldi|conto)'),
      not_arrived: re('(?:rispost[ae]|e-?mail|mail|messaggi[oa]?|conferm[ae]|fattur[ae]|rimbors[oi]|denaro|soldi|notizi[ae]|informazion[ei]|chiamat[ae]|codic[ei]|link|tecnico|buono)'),
      ended: re('(?:appuntament[oi]|riunione|vacanz[ae]|volo|viaggio|hotel|prenotazione|avete <2> (?:annullato|disdetto))'),
    },
    ours: {
      paid: all('abbiamo <2> (?:ricevuto|registrato|incassato) <2> (?:suo|tuo|vostro|il|sua|la) <1> (?:pagamento|bonifico)', '(?:il )?(?:suo|tuo|vostro) (?:pagamento|bonifico) <6> (?:è arrivato|è stato ricevuto|è stato registrato|risulta registrato|ci è pervenuto)', 'grazie per <2> (?:pagamento|bonifico)', `${bill} <3> (?:è|è stat[oa]|risulta|sono) <3> (?:pagat[oaie]|saldat[oaie])`),
      paid_twice: all('(?:addebitat[oaie]|fatturat[oaie]|pagat[oaie]|incassat[oaie]) <6> (?:due volte|doppi[oa]|in doppio)', '(?:doppi[oa] (?:addebito|pagamento|prelievo|fatturazione))'),
      sent_back: all('abbiamo <2> ricevuto <2> (?:suo|tuo|vostro|il) reso', '(?:il )?(?:suo|tuo|vostro|il) reso <6> (?:è arrivato|è stato ricevuto|ci è pervenuto|è rientrato)', `${goods} <3> (?:è|sono) <2> (?:tornat[oaie]|rientrat[oaie]|di nuovo) <2> (?:da noi|nel nostro|in magazzino)`, 'grazie per <3> (?:reso|restituito|rispedito|restituzione|averci restituito|averci rispedito)'),
      not_arrived: all(`${goods} <5> (?:è andat[oa] pers[oa]|è andat[oa] perdut[oa]|è stat[oa] smarrit[oa]|si è pers[oa]|smarrit[oa])`, `${goods} <4> non <2> (?:è arrivat[oa]|è stat[oa] consegnat[oa]|è mai arrivat[oa])`, `${goods} <4> non <2> sia(?:no)? <3> (?:arrivat[oaie]|consegnat[oaie])`),
      ended: all('abbiamo <2> (?:ricevuto|registrato) <2> (?:sua|tua|vostra|la) <1> (?:disdetta|cancellazione)', '(?:la )?(?:sua|tua|vostra) (?:disdetta|cancellazione) <6> (?:è arrivata|è stata ricevuta|è stata registrata|è efficace|ci è pervenuta)', '(?:lei |avete |hai )?(?:ha|avete|hai) <2> (?:disdetto|annullato|cancellato) <6> (?:il|a|in|già)', '(?:il )?(?:suo|tuo|vostro) (?:contratto|abbonamento) <4> (?:è stato disdetto|è stato annullato|è terminato|è cessato|è scaduto)'),
    },
    notOurs: all(
      '(?:lei|cliente|lui|ci|mi|ha|avete|hai) <2> (?:scrive|scrivi|scritto|dice|dici|detto|segnala|segnalato|indica|indicato|comunica|comunicato|afferma|riferisce|informa|informato)', '(?:scrive|segnala|dice|afferma|ci comunica|secondo lei|secondo il suo) (?:che|messaggio|mail)?', '(?:se|quando|appena|dopo|prima|finché|nel caso|una volta)', '(?:non|nessun\\p{L}*|nulla) <5> (?:trov\\p{L}*|ved\\p{L}*|ricevut[oa]|arrivat[oa]|registrat[oa]|confermare|risulta|risultano|pervenut[oa])',
      '(?:verific\\p{L}*|controll\\p{L}*|cerc\\p{L}*|chied\\p{L}*|indag\\p{L}*|accert\\p{L}*)', '(?:invii|inviarci|mandi|serve|servirebbe|potrebbe|per favore) <6> (?:prova|ricevuta|conferma|estratto|numero)', '(?:sarà|saranno|deve|può|dovrà) <4> (?:pagat[oa]|pagare|ricevut[oa]|disdett[oa]|restituit[oa]|essere)',
    ),
  }
})()

// ── Dutch ──
const NL = ((): TheirWords => {
  const ik = String.raw`(?:ik|wij|we|mijn (?:vrouw|man|partner|moeder|vader|bank|bedrijf)|onze (?:bank|boekhouding))`
  const heb = '(?:heb|hebben|had|hadden|heeft)'
  const bill = '(?:factu(?:ur|ren)|rekening|bedrag|som|aanmaning|termijn|geld|het|deze|dit|alles|openstaande \\p{L}+)'
  const paid = '(?:betaald|voldaan|overgemaakt|gestort)'
  const goods = String.raw`(?:[\p{L}-]*(?:pakket(?:je|ten)?|pakje|bestelling(?:en)?|zending(?:en)?|levering|artikel(?:en)?|product(?:en)?|lamp(?:en)?|apparaat|goederen|vervanging))`
  const no = '(?:niet|nooit|nog niet|nog steeds niet|nog altijd niet|niets)'
  const back = '(?:teruggestuurd|teruggezonden|geretourneerd|teruggebracht|terug gestuurd|retour gestuurd|teruggegeven)'
  const contract = '(?:contract|abonnement|bestelling|lidmaatschap|verzekering|polis)'
  return {
    says: {
      paid: all(`${ik} ${heb} <10> ${paid}`, `${heb} (?:ik|wij|we) <10> ${paid}`, `${bill} <4> (?:is|was|werd|zijn) <6> (?:${paid}|afgeschreven)`, `(?:de |mijn )?(?:betaling|overschrijving) <4> (?:is|werd) <6> (?:gedaan|verricht|uitgevoerd|verstuurd|gelukt|afgeschreven)`, `(?:betaalde|voldeed) (?:ik|wij|we)`, '(?:al|reeds) (?:lang )?(?:betaald|voldaan|overgemaakt)', `${ik} betaalde`),
      paid_twice: all('(?:dubbel|twee keer|tweemaal|twee maal) <4> (?:afgeschreven|betaald|berekend|geïncasseerd|in rekening)', '(?:dubbele (?:afschrijving|betaling|incasso|boeking))'),
      sent_back: all(`${ik} ${heb} <10> ${back}`, `${heb} (?:ik|wij|we) <10> ${back}`, `${goods} <4> (?:is|zijn|werd) <6> ${back}`, `(?:is|zijn) <4> (?:onderweg terug|op (?:de )?terugweg|onderweg naar jullie|onderweg naar u)`, `(?:retourzending|retour) <6> (?:verstuurd|afgegeven|onderweg|weg|ingeleverd)`, `(?:naar het postkantoor|bij het postkantoor|bij een afhaalpunt|bij het afhaalpunt|aan de bezorger|bij de post) <3> (?:gebracht|afgegeven|ingeleverd|meegegeven)`),
      not_arrived: all(`${goods} <8> ${no} <4> (?:aangekomen|bezorgd|geleverd|ontvangen|gekregen|binnen|er|gearriveerd|gekomen)`, `${no} <2> (?:aangekomen|bezorgd|geleverd|gearriveerd)`, `geen <2> ${goods} <5> (?:ontvangen|gekregen|aangekomen|bezorgd)`, `(?:wacht|wachten) <3> (?:op|nog op|nog steeds op) <3> ${goods}`, `${goods} <4> (?:is|zijn|raakte) <3> (?:kwijt|verloren|zoek|gestolen|verdwenen)`, `waar (?:is|blijft|zijn|blijven) <2> ${goods}`, `niets <2> (?:ontvangen|gekregen|aangekomen|bezorgd)`, `${goods} <2> is er <3> niet`),
      ended: all(`${ik} ${heb} <10> (?:opgezegd|geannuleerd|herroepen|beëindigd)`, `${heb} (?:ik|wij|we) <10> (?:opgezegd|geannuleerd|herroepen|beëindigd)`, `${contract} <4> (?:is|was|werd) <6> (?:opgezegd|geannuleerd|beëindigd)`, `mijn (?:opzegging|annulering|herroeping) <2> (?:van|op|in|is verstuurd)`, `(?:opzegging|annulering) <5> (?:verstuurd|gestuurd|ingediend)`),
    },
    not: all(`(?:niet|nooit|nog niet|niets|geen) <2> (?:${paid}|${back}|opgezegd|geannuleerd)`, String.raw`(?:als|indien|zodra|of|voordat|totdat|mits|nadat) <6> \p{L}+`, '(?:ik|wij|we) (?:wil|willen|zou|zouden|kan|kunnen|moet|moeten|zal|zullen|mag|mogen|ga|gaan|wens)', '(?:wil|willen|zou|zouden|kan|kunnen|moet|moeten|zal|zullen|mag) (?:ik|wij|we)', '(?:hierbij|hiermee|graag annuleren|gelieve)'),
    other: {
      paid: re(String.raw`betaald voor|voor (?:de|het|deze|een|\p{N}) <6> betaald`),
      sent_back: re('(?:e-?mails?|mails?|berichten?|formulier(?:en)?|antwoord(?:en)?|brie(?:f|ven)|contracten?|vragenlijst|documenten|ondertekende?|geld)'),
      not_arrived: re(String.raw`(?:[\p{L}-]*(?:antwoord|e-?mail|mail|bericht|bevestiging|factuur|terugbetaling|geld|nieuws|informatie|telefoontje|code|link|reactie|monteur|tegoed)(?:en|s)?)`),
      ended: re('(?:afspraak|afspraken|vergadering|vakantie|vlucht|reis|hotel|reservering|(?:u|jullie) <2> (?:hebt|heeft|hebben) <4> (?:geannuleerd|opgezegd))'),
    },
    ours: {
      paid: all(`(?:uw|je|jouw|de) (?:betaling|overschrijving) <8> (?:ontvangen|binnen|aangekomen|verwerkt|geboekt|binnengekomen)`, `(?:hebben|heb) <2> (?:uw|je|jouw|de) (?:betaling|overschrijving) <5> (?:ontvangen|verwerkt|geboekt)`, `(?:bedankt|dank(?: u| je)?) <3> (?:betaling|overschrijving)`, `${bill} <4> (?:is|zijn) <3> (?:betaald|voldaan)`),
      paid_twice: all('(?:dubbel|twee keer|tweemaal) <4> (?:afgeschreven|geïncasseerd|berekend|betaald|ontvangen|geboekt)', '(?:dubbele (?:afschrijving|betaling|incasso|boeking))'),
      sent_back: all(`(?:uw|je|jouw|de) (?:retour|retourzending) <8> (?:ontvangen|binnen|aangekomen|verwerkt|binnengekomen)`, `(?:hebben|heb) <3> (?:retour|retourzending) <5> (?:ontvangen|verwerkt)`, `${goods} <5> (?:terug|weer) <3> (?:bij ons|ontvangen|binnen|in ons magazijn)`, `(?:bedankt|dank(?: u| je)?) <4> (?:terugsturen|retourneren|retourzending)`),
      not_arrived: all(`${goods} <6> (?:verloren geraakt|verloren gegaan|kwijtgeraakt|zoekgeraakt|kwijt)`, `${goods} <8> ${no} <3> (?:aangekomen|bezorgd|geleverd)`),
      ended: all(`(?:uw|je|jouw|de) (?:opzegging|annulering) <8> (?:ontvangen|verwerkt|binnen|bevestigd|ingegaan)`, `(?:hebben|heb) <3> (?:opzegging|annulering) <5> (?:ontvangen|verwerkt)`, `(?:u|je|jij) <1> (?:hebt|heeft|had) <8> (?:opgezegd|geannuleerd)`, `(?:uw|je|jouw) ${contract} <4> (?:is|werd) <6> (?:opgezegd|beëindigd|geannuleerd|gestopt)`),
    },
    notOurs: all(
      '(?:u|je|jij|klant|hij|zij) <1> (?:schrijft|schreef|zegt|zei|meldt|meldde|geeft aan|gaf aan|vertelt|laat weten|liet weten)', '(?:schrijft|schreef|meldt|meldde|zegt) (?:u|je|ons)', '(?:volgens (?:u|uw|je|jou))', '(?:als|indien|zodra|of|nadat|voordat|totdat|mits|wanneer)', String.raw`(?:niet|nog niet|geen|niets) <6> (?:zien|zie|vinden|vind|ontvangen|binnen|geboekt|bevestigen|gevonden|terugvinden|aangekomen|terug)`,
      '(?:controle\\p{L}*|nakijken|kijken na|kijk na|uitzoeken|zoeken uit|zoek uit|vragen na|navragen|onderzoek\\p{L}*|check\\p{L}*)', '(?:stuur|sturen|nodig|kunt u|graag) <6> (?:bewijs|betaalbewijs|bon|bevestiging|afschrift|nummer)', '(?:wordt|worden|moet|moeten|kan|kunnen|zal) <6> (?:betaald|ontvangen|opgezegd|teruggestuurd)',
    ),
  }
})()

// ── Portuguese ──
const PT = ((): TheirWords => {
  const bill = '(?:faturas?|fatura|valor|montante|saldo|boleto|taxa|parcela|total|conta|encomenda|pedido)'
  const goods = '(?:encomendas?|pacotes?|pedidos?|entregas?|envios?|artigos?|produtos?|lâmpadas?|luminárias?|aparelhos?|mercadoria|substituição)'
  const no = '(?:não|nunca|ainda não|jamais)'
  return {
    says: {
      paid: all(`(?:já|eu já|tenho|tinha) <3> (?:paguei|pago|pagámos|pagamos|liquidei|transferi|quitei|efetuei <2> (?:pagamento|transferência))`, `(?:paguei|pagámos|liquidei|transferi|quitei|depositei) <6> (?:${bill}|ontem|no dia|em \\p{L}+|na semana|há|tudo|hoje|por transferência|por pix|com cartão|dia \\p{N}+)`, `${bill} <3> (?:está|foi|já foi|estão|foram) <3> (?:pag[oa]s?|liquidad[oa]s?|quitad[oa]s?|debitad[oa]s?|descontad[oa]s?)`, `(?:fiz|fizemos|efetuei|realizei) <2> (?:pagamento|transferência)`, `(?:pagamento|transferência) <3> (?:foi|está) <3> (?:feit[oa]|efetuad[oa]|realizad[oa]|enviad[oa])`, 'já (?:está |foi )?(?:pag[oa]|liquidad[oa]|quitad[oa])'),
      paid_twice: all('(?:cobrad[oa]|cobraram(?:-\\p{L}+)?|paguei|pag[oa]|debitad[oa]|debitaram(?:-\\p{L}+)?|faturad[oa]) <6> (?:duas vezes|em duplicado|em duplicidade|a dobrar)', '(?:cobrança (?:dupla|duplicada|em duplicidade)|pagamento (?:duplo|duplicado|em duplicidade)|dupla cobrança|débito duplicado)', 'duas vezes <4> (?:cobrad[oa]|debitad[oa]|pag[oa])'),
      sent_back: all(`(?:já )?(?:devolvi|devolvemos|enviei de volta|mandei de volta|reenviei)(?! (?:a chamada|a ligação|o dinheiro))`, `(?:tenho|tinha|já) <3> (?:devolvido|enviado de volta)`, `(?:enviei|mandei|enviámos|enviamos) <4> de volta`, `${goods} <3> (?:foi|está|foram|já foi) <3> (?:devolvid[oa]s?|enviad[oa]s? de volta|a caminho de volta|no caminho de volta)`, `(?:entreguei|deixei|levei|postei) <6> (?:nos correios|aos correios|no correio|ao transportador|à transportadora|na transportadora|no ponto de recolha|no ponto de coleta)`, `(?:a )?devolução <3> (?:foi enviada|já foi enviada|está a caminho|seguiu)`),
      not_arrived: all(`${goods} <4> ${no} <3> (?:chegou|chegaram|foi entregue|foram entregues|apareceu|veio)`, `${no} <2> (?:recebi|recebemos) <3> (?:${goods}|nada)`, `${no} (?:me )?chegou <2> (?:nada|${goods})`, `(?:ainda )?(?:estou|estamos|continuo) <2> (?:à espera|esperando|aguardando|a aguardar) <4> ${goods}`, `${goods} <4> (?:foi|está|se|perdeu-se|extraviou-se) <2> (?:perdid[oa]|extraviad[oa]|roubad[oa]|perdeu|extraviou)?(?<=perdid[oa]|extraviad[oa]|roubad[oa]|perdeu|extraviou|perdeu-se|extraviou-se)`, `onde está <2> ${goods}`),
      ended: all(`(?:já |eu |nós )?(?:cancelei|cancelámos|rescindi|anulei|denunciei) <6> (?:contrato|assinatura|subscrição|pedido|encomenda|seguro|em|no|já|há|ontem|plano)`, `já (?:cancelei|rescindi)`, `(?:tenho|tinha) <3> (?:cancelado|rescindido)`, `(?:contrato|assinatura|subscrição|pedido|encomenda|seguro|plano) <3> (?:foi|está|já foi) <3> (?:cancelad[oa]|rescindid[oa]|anulad[oa])`, `(?:o meu|a minha|meu|minha) (?:cancelamento|rescisão|carta de cancelamento|pedido de cancelamento) <2> (?:de|do|em|foi enviad[oa])`, `(?:enviei|mandei) <4> (?:cancelamento|rescisão)`),
    },
    not: all('(?:não|nunca|ainda não) <2> (?:paguei|pagamos|pago|devolvi|cancelei|rescindi|transferi|enviei)', String.raw`(?:se|quando eu|assim que|antes de|até que|caso) <4> \p{L}+`, '(?:quero|queria|gostaria|gostava|posso|poderia|devo|tenho que|tenho de|vou|vamos|desejo|preciso|queremos|podemos)', '(?:venho por este meio|por favor (?:cancelem|cancele|devolvam))'),
    other: {
      paid: re(String.raw`(?:paguei|pago|pagámos|pagamos) <4> (?:por (?:a|o|esta|este|uma|um|\p{N})|pel[oa])`),
      sent_back: re('(?:e-?mails?|mensage(?:m|ns)|formulários?|respostas?|cartas?|contratos?|questionários?|documentos?|assinad[oa]s?|dinheiro|chamada|ligação)'),
      not_arrived: re('(?:respostas?|e-?mails?|mensage(?:m|ns)|confirmaç(?:ão|ões)|faturas?|reembolsos?|dinheiro|notícias?|informaç(?:ão|ões)|chamadas?|ligaç(?:ão|ões)|códigos?|links?|técnico|crédito)'),
      ended: re('(?:consultas?|reunião|férias|voo|viagem|hotel|reserva|vocês <2> cancelaram)'),
    },
    ours: {
      paid: all('(?:recebemos|recebi|registámos|registramos) <3> (?:pagamento|transferência)', '(?:o )?(?:seu|teu|o) pagamento <6> (?:chegou|foi recebido|foi registado|foi registrado|foi confirmado|deu entrada|entrou)', 'obrigad[oa] pel[oa] <2> (?:pagamento|transferência)', `${bill} <3> (?:está|foi|estão) <3> (?:pag[oa]s?|liquidad[oa]s?|quitad[oa]s?)`),
      paid_twice: all('(?:cobrad[oa]|cobrámos|cobramos|debitad[oa]|faturad[oa]|pag[oa]) <6> (?:duas vezes|em duplicado|em duplicidade)', '(?:cobrança (?:dupla|duplicada|em duplicidade)|pagamento (?:duplo|duplicado|em duplicidade)|dupla cobrança)'),
      sent_back: all('(?:recebemos|recebi) <3> devolução', '(?:a )?(?:sua|tua|a) devolução <6> (?:chegou|foi recebida|deu entrada|está connosco|está conosco)', `${goods} <3> (?:está|estão|voltou|já está) <2> (?:de volta|connosco|conosco|no nosso)`, 'obrigad[oa] por <3> (?:devolver|devolvido|ter devolvido)'),
      not_arrived: all(`${goods} <5> (?:foi extraviad[oa]|foi perdid[oa]|extraviou-se|perdeu-se|se perdeu|se extraviou)`, `${goods} <4> (?:não|nunca) <2> (?:foi entregue|chegou)`, `${goods} <4> (?:não|nunca) <2> (?:tenha chegado|chegasse|tenha sido entregue)`),
      ended: all('(?:recebemos|recebi|registámos|registramos) <3> (?:cancelamento|rescisão|pedido de cancelamento)', '(?:o )?(?:seu|teu) cancelamento <6> (?:chegou|foi recebido|foi registado|foi registrado|está confirmado|é válido)', '(?:cancelou|rescindiu) <6> (?:em|no dia|já|a)', '(?:o )?(?:seu|sua|teu|tua) (?:contrato|assinatura|subscrição) <4> (?:foi cancelad[oa]|está cancelad[oa]|terminou|foi rescindid[oa])'),
    },
    notOurs: all(
      '(?:você|cliente|ele|ela|nos|o senhor|a senhora) <2> (?:escreve|escreveu|diz|disse|indica|indicou|menciona|refere|informa|informou|afirma)', '(?:escreve|escreveu|indica|refere|diz|afirma|nos diz|informa|segundo (?:você|a sua|o seu|o senhor|a senhora)) (?:que|mensagem)?', '(?:(?<!-)se|quando|assim que|depois de|após|antes de|até|caso|logo que)', '(?:não|nenhum\\p{L}*|nada) <5> (?:encontr\\p{L}*|vemos|vejo|recebid[oa]|recebemos|chegou|registad[oa]|registrad[oa]|confirmar|consta|constam|localiz\\p{L}*)',
      '(?:verific\\p{L}*|confer\\p{L}*|analis\\p{L}*|investig\\p{L}*|apur\\p{L}*|consult\\p{L}*|rastre\\p{L}*)', '(?:envie|enviar|envie-nos|precisamos|poderia|por favor) <6> (?:comprovante|comprovativo|recibo|extrato|número)', '(?:será|serão|deve|pode|tem de|terá) <4> (?:pag\\p{L}+|receb\\p{L}*|cancel\\p{L}*|devolv\\p{L}*|ser)',
    ),
  }
})()

// ── Polish ──
const PL = ((): TheirWords => {
  const bill = '(?:faktur[ęaęy]|rachunek|rachunku|kwot[ęa]|należność|opłat[ęa]|rat[ęa]|całość|pieniądze|zamówienie)'
  const paid = String.raw`(?:zapłacił(?:em|am)|zapłaciliśmy|opłacił(?:em|am)|opłaciliśmy|przelał(?:em|am)|przelaliśmy|uregulował(?:em|am)|uregulowaliśmy|wpłacił(?:em|am)|wpłaciliśmy)`
  const goods = String.raw`(?:paczk[aięąi]|paczek|przesyłk[aięi]|przesyłek|zamówieni[ae]|dostaw[ayęa]|produkt\p{L}*|lamp[aęy]|towar\p{L}*|urządzeni[ea]|artykuł\p{L}*)`
  const arrived = String.raw`(?:dotarł\p{L}*|doszł\p{L}*|doszedł|przyszł\p{L}*|przyszedł|dostarczon\p{L}*|nadeszł\p{L}*)`
  const contract = String.raw`(?:umow[ęay]|abonament\p{L}*|subskrypcj[ęai]|zamówieni[ea]|członkostw\p{L}*|ubezpieczeni[ea]|polis[ęay])`
  return {
    says: {
      paid: all(`${paid}`, String.raw`już (?:zapłacon|opłacon|uregulowan)\p{L}*`, `${bill} <3> (?:jest|został[ay]?|są|zostało) <3> (?:zapłacon\\p{L}*|opłacon\\p{L}*|uregulowan\\p{L}*|pobran\\p{L}*)`, String.raw`(?:zrobił(?:em|am)|wykonał(?:em|am)|wysłał(?:em|am)) <2> (?:przelew|płatność|wpłatę)`, 'przelew <3> (?:został|jest) <3> (?:wykonany|zrobiony|wysłany|zrealizowany)'),
      paid_twice: all(String.raw`(?:dwa razy|dwukrotnie|podwójnie) <4> (?:zapłacił\p{L}*|pobran\p{L}*|pobrali\p{L}*|obciążon\p{L}*|naliczon\p{L}*|zapłacon\p{L}*)`, String.raw`(?:zapłacił\p{L}*|pobran\p{L}*|pobrali\p{L}*|obciążon\p{L}*) <4> (?:dwa razy|dwukrotnie|podwójnie)`, 'podwójn(?:e|a|ego|ej) (?:obciążenie|płatność|pobranie|opłata)'),
      sent_back: all(String.raw`(?:odesłał(?:em|am)|odesłaliśmy|zwrócił(?:em|am)|zwróciliśmy|oddał(?:em|am))(?! (?:pieniądze|uwagę))`, String.raw`${goods} <3> (?:jest|został[ay]?|zostało|są) <3> (?:odesłan\p{L}*|zwrócon\p{L}*|w drodze powrotnej|w drodze do was|w drodze do państwa)`, String.raw`nadał(?:em|am) <2> zwrotn\p{L}*`, String.raw`(?:nadał(?:em|am)|zaniosł(?:em|am)|zaniósłem|oddał(?:em|am)|wysłał(?:em|am)) <5> (?:na poczcie|na pocztę|w paczkomacie|do paczkomatu|kurierowi|zwrot)`, String.raw`zwrot <3> (?:został|jest) <3> (?:wysłany|nadany|w drodze)`),
      not_arrived: all(`${goods} <4> (?:nie|nigdy|wciąż nie|jeszcze nie|nadal nie) <2> ${arrived}`, `(?:nie|nigdy|wciąż nie|jeszcze nie|nadal nie) <1> ${arrived} <3> ${goods}`, String.raw`(?:nie|nigdy|wciąż nie|jeszcze nie|nadal nie) <1> (?:otrzymał(?:em|am)|dostał(?:em|am)|otrzymaliśmy|dostaliśmy) <3> (?:${goods}|niczego|nic)`, `nic <4> nie <1> ${arrived}`, `(?:wciąż|nadal|ciągle|jeszcze) czekam(?:y)? na <3> ${goods}`, String.raw`${goods} <3> (?:zaginę\p{L}*|zaginą\p{L}*|została skradziona|została zgubiona|zgubi\p{L}*|przepad\p{L}*)`, `gdzie jest <2> ${goods}`, `${goods} nie ma`),
      ended: all(String.raw`(?:wypowiedział(?:em|am)|wypowiedzieliśmy|anulował(?:em|am)|anulowaliśmy|zrezygnował(?:em|am)|zrezygnowaliśmy|odstąpił(?:em|am)|rozwiązał(?:em|am))`, `${contract} <3> (?:jest|został[ay]?|zostało) <3> (?:wypowiedzian\\p{L}*|anulowan\\p{L}*|rozwiązan\\p{L}*)`, String.raw`moje (?:wypowiedzenie|odstąpienie|anulowanie) <2> (?:z|od|zostało wysłane)`, String.raw`(?:wysłał(?:em|am)|złożył(?:em|am)) <4> (?:wypowiedzenie|rezygnację|odstąpienie)`),
    },
    not: all(String.raw`(?:nie|nigdy|jeszcze nie) <1> (?:zapłacił\p{L}*|opłacił\p{L}*|przelał\p{L}*|odesłał\p{L}*|zwrócił\p{L}*|wypowiedział\p{L}*|anulował\p{L}*|zrezygnował\p{L}*)`, String.raw`(?:jeśli|jeżeli|gdy tylko|kiedy|zanim|dopóki|czy|o ile|gdyby\p{L}*) <4> \p{L}+`, '(?:chcę|chcemy|chciał(?:bym|abym)|chcielibyśmy|mogę|możemy|muszę|musimy|zamierzam|powinien(?:em)?|powinnam|proszę o (?:anulowanie|zwrot))', '(?:niniejszym)'),
    other: {
      paid: re(String.raw`zapłacił(?:em|am) <4> za (?:lampę|tę|to|ten|\p{N})`),
      sent_back: re(String.raw`(?:e-?mail\p{L}*|mail\p{L}*|wiadomoś\p{L}*|formularz\p{L}*|odpowied\p{L}*|list\p{L}{0,2}|umow\p{L}*|ankiet\p{L}*|dokument\p{L}*|podpisan\p{L}*|pieniądz\p{L}*)`),
      not_arrived: re(String.raw`(?:odpowied\p{L}*|e-?mail\p{L}*|mail\p{L}*|wiadomoś\p{L}*|potwierdzeni\p{L}*|faktur\p{L}*|zwrot\p{L}*|pieniądz\p{L}*|pieniędzy|informacj\p{L}*|telefon\p{L}*|kod\p{L}*|link\p{L}*|technik\p{L}*)`),
      ended: re(String.raw`(?:wizyt\p{L}*|spotkani\p{L}*|urlop\p{L}*|lot\p{L}{0,2}|podróż\p{L}*|hotel\p{L}*|rezerwacj\p{L}*)`),
    },
    ours: {
      paid: all(String.raw`(?:otrzymaliśmy|dostaliśmy|zaksięgowaliśmy|odnotowaliśmy) <3> (?:płatność|wpłatę|przelew)`, String.raw`(?:pana|pani|państwa|twoja|twój) (?:płatność|wpłata|przelew) <5> (?:dotarł\p{L}*|wpłynę\p{L}*|wpłynął|została zaksięgowana|został zaksięgowany|zaksięgowan\p{L}*)`, 'dziękujemy za <3> (?:płatność|wpłatę|przelew|zapłatę)', `${bill.replace('(?:', '(?:faktura|kwota|należność|opłata|')} <3> (?:jest|została|został) <3> (?:zapłacon\\p{L}*|opłacon\\p{L}*|uregulowan\\p{L}*)`),
      paid_twice: all(String.raw`(?:dwa razy|dwukrotnie|podwójnie) <4> (?:pobran\p{L}*|pobraliśmy|obciążon\p{L}*|naliczon\p{L}*|zapłacon\p{L}*)`, String.raw`(?:pobran\p{L}*|pobraliśmy|obciążyliśmy|naliczyliśmy|zapłacon\p{L}*) <5> (?:dwa razy|dwukrotnie|podwójnie)`, 'podwójn(?:e|a|ego|ej) (?:obciążenie|płatność|pobranie|opłata)'),
      sent_back: all('(?:otrzymaliśmy|dostaliśmy|odebraliśmy) <3> zwrot', String.raw`(?:pana|pani|państwa|twój) zwrot <5> (?:dotarł|wpłynął|został przyjęty|został odebrany|jest u nas)`, String.raw`${goods} <3> (?:wrócił\p{L}*|jest z powrotem|jest już) <2> (?:do nas|u nas|w naszym)`, 'dziękujemy za <3> (?:zwrot|odesłanie|zwrócenie)'),
      not_arrived: all(String.raw`${goods} <4> (?:zaginę\p{L}*|zaginą\p{L}*|została zgubiona|zgubił\p{L}* się)`, `${goods} <4> nie <2> (?:${arrived}|został\\p{L}* dostarczon\\p{L}*)`),
      ended: all(String.raw`(?:otrzymaliśmy|dostaliśmy|odnotowaliśmy|przyjęliśmy) <3> (?:wypowiedzenie|rezygnację|odstąpienie|anulowanie)`, String.raw`(?:pana|pani|państwa|twoje|twoja) (?:wypowiedzenie|rezygnacja|odstąpienie) <5> (?:dotarł\p{L}*|wpłynę\p{L}*|zostało przyjęte|została przyjęta|jest skuteczn\p{L}*)`, String.raw`(?:pan|pani|państwo) <2> (?:wypowiedział\p{L}*|anulował\p{L}*|zrezygnował\p{L}*|wypowiedzieli)`, String.raw`(?:pana|pani|państwa|twoja|twój) (?:umowa|abonament|subskrypcja) <4> (?:została rozwiązana|został rozwiązany|wygasł\p{L}*|zakończył\p{L}* się|została anulowana|została wypowiedziana)`),
    },
    notOurs: all(
      String.raw`(?:pan|pani|państwo|klient|klientka|on|ona) <2> (?:pisze|pisał\p{L}*|napisał\p{L}*|mówi|informuje|podaje|twierdzi|zgłasza|wspomina|piszą|zgłaszają)`, String.raw`(?:pisze|piszesz|napisał\p{L}*|twierdzi|informuje|zgłasza) (?:pan|pani|że)`, '(?:według (?:pana|pani|państwa))', String.raw`(?:jeśli|jeżeli|gdy|kiedy|po tym|zanim|dopóki|czy|o ile)`, String.raw`(?:nie|żadn\p{L}*|brak|nic) <5> (?:widz\p{L}*|znaleźl\p{L}*|znajduj\p{L}*|otrzymaliśmy|wpłynę\p{L}*|zaksięgowan\p{L}*|potwierdzić|płatności|wpłaty|dotarł\p{L}*)`,
      String.raw`(?:sprawdz\p{L}*|weryfik\p{L}*|wyjaśni\p{L}*|szuka\p{L}*|zapyta\p{L}*|ustal\p{L}*)`, String.raw`(?:proszę|prosimy|potrzebujemy|czy może) <5> (?:potwierdzenie|dowód|paragon|wyciąg|numer)`, String.raw`(?:zostanie|będzie|musi|powinn\p{L}*|może) <4> (?:zapłacon\p{L}*|otrzyman\p{L}*|odesłan\p{L}*|być)`,
    ),
  }
})()

export const WORDS: readonly TheirWords[] = [EN, DE, FR, ES, IT, NL, PT, PL]
