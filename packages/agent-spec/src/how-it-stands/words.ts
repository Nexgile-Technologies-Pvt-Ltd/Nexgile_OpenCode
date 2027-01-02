/**
 * How a letter of ours says how something stands (`index.ts`): "your lamp is on its way", "the invoice is still open", "your application was approved", in the
 * languages of most letters. `<3>` stands for up to three words in between (`../own-data/pattern.ts`). That an invoice is paid, that something has come back
 * and that a contract has ended, `../their-word` finds.
 */
import { re } from '../own-data/pattern.ts'
import type { StandsKind } from './index.ts'

export type OwnKind = Exclude<StandsKind, 'paid' | 'came_back' | 'ended'>

export interface StandsWords {
  says: Readonly<Record<OwnKind, readonly RegExp[]>>
  /** The same with a "not" of its own: "has not been sent yet" says that it is not sent. */
  nots: Readonly<Partial<Record<OwnKind, readonly RegExp[]>>>
  /** The words of it alone, without what it is about: in the short words of a colleague, and where somebody says what the word of a system means. */
  bare: Readonly<Partial<Record<OwnKind, RegExp>>>
  /** It stands there as a wish, as something that comes later, or as a case among others. */
  not: RegExp
  /** It is only what somebody else has written. */
  told: RegExp
  /** A part of a sentence that begins so says when, or under which condition. */
  when: RegExp
  /** In the same breath it says that it is not so. */
  no: RegExp
  /** It is on its way, was sent or has arrived, and is no parcel: an email, money, a colleague. */
  noGoods: RegExp
  /** Another one in the place of the first: what stands at the first one says nothing of it. */
  another: RegExp
}

const all = (...words: string[]): RegExp[] => words.map((one) => re(one))

// ── English ──
const EN = ((): StandsWords => {
  const your = '(?:your|the|this|these|both|all)'
  const is = String.raw`(?:is|are|['’]s|['’]re)`
  const was = String.raw`(?:was|were|has|have|is|are|['’]s|['’]ve)`
  const way = '(?:on (?:its|the|their) way|in transit|out for delivery|underway|under way|en route)'
  const sent = '(?:shipped|dispatched|sent out|sent off|sent|posted|handed (?:over )?to (?:the |our )?(?:carrier|courier|post|parcel service))'
  const asked = '(?:applications?|requests?|claims?|loans?|leave|holidays?|vacation|expenses?|expense report|refunds?|returns?|credit|permits?|visa|quotes?|budgets?|registrations?|complaints?|membership|purchase|cases?|credit limit|trip|order)'
  const contract = '(?:contracts?|subscriptions?|memberships?|plan|policy|insurance|tariff|cover|account)'
  const bill = '(?:invoices?|bills?|balance|amounts?|payments?|fees?|instal?ments?|sum|reminder)'
  const they = '(?:it|they)'
  return {
    says: {
      on_its_way: all(`${your} <7> ${is} <4> ${way}`, `(?:it|they)(?: ${is}|['’]s|['’]re) <3> ${way}`, `(?:order|parcel|package|shipment) <4> ${is} <3> ${way}`),
      sent: all(`${your} <7> ${was} <4> ${sent}`, `${they} (?:was|were|has|have) <4> ${sent}`, `(?:order|parcel|package|shipment) <4> ${was} <3> ${sent}`, `(?:we|i)(?: have|['’]ve)? <2> ${sent} <4> ${your}`, `(?:we|i)(?: have|['’]ve)? <2> ${sent} (?:it|them) <1> (?:to you|on|yesterday|today|this|last)`, `left (?:our|the) (?:warehouse|stock|store)`),
      delivered: all(`${your} <7> ${was} <4> delivered`, `${they} (?:was|were|has|have) <4> delivered`, `(?:order|parcel|package|shipment) <4> ${was} <3> delivered`, `${your} <5> arrived(?! back| at our| in our| with us| here)`, `${they} <2> arrived(?! back| at our| in our| with us| here)`, `you (?:have |['’]ve )?<2> received ${your} <2> (?:orders?|parcels?|packages?|goods|items?)`),
      not_sent: all(`${your} <7> ${is} <3> (?:still )?(?:being (?:packed|prepared|processed|picked|put together|made ready)|waiting (?:to be (?:sent|shipped|dispatched|packed)|for (?:shipment|dispatch)))`, `${your} <5> ${is} still <3> (?:in|at) our (?:warehouse|store|stock)`, `(?:we|i)(?: are|['’]re| am|['’]m) <2> (?:packing|preparing) <3> ${your} <3> (?:orders?|parcels?|packages?|shipments?|deliver(?:y|ies))`),
      unpaid: all(`${bill} <6> (?:is|are|remains?|stays?) <3> (?:open|unpaid|outstanding|overdue|past due|in arrears|owed)`, `(?:still|yet) <2> (?:unpaid|outstanding|overdue)`, `(?:please|kindly) <2> (?:pay|settle|transfer|remit) <5> ${bill}`, `(?:open|outstanding|overdue|unpaid) ${bill}`),
      refunded: all(`(?:we|i)(?: have|['’]ve)? <2> (?:refunded|reimbursed|credited|paid back) <4> (?:you|\\p{N}|${your}|euros?|money)`, `(?:we|i)(?: have|['’]ve)? <2> (?:issued|made|sent|transferred|processed|initiated) <3> (?:refund|reimbursement)`, `(?:refund|reimbursement|credit|money|purchase price) <7> ${was} <3> (?:issued|made|sent|transferred|processed|paid(?: out)?|credited|refunded|reimbursed|initiated|booked)`, `(?:refund|reimbursement|money) <4> ${is} <2> on (?:its|the) way`, `${your} <5> ${was} <2> (?:refunded|reimbursed)`, `you (?:have been|['’]ve been|were) <2> (?:refunded|reimbursed)`),
      not_back: all(`(?:we|i) <2> still <2> (?:waiting for|await|awaiting|expect|missing) <4> (?:returns?|returned \\p{L}+|back)`),
      running: all(`(?:${your} <2> )?${contract} <4> (?:is|are|remains?|stays?|continues?|runs?|keeps?) <3> (?:active|running|valid|in force|in effect|unchanged|as before)`),
      approved: all(`${your} <4> ${asked} <7> ${was} <3> (?:approved|accepted|granted|authori[sz]ed|signed off)`, `(?:we|i)(?: have|['’]ve)? <2> (?:approved|accepted|granted|authori[sz]ed) <2> ${your} <4> ${asked}`, `${your} <3> manager <1> (?:has )?approved`),
      refused: all(`${your} <4> ${asked} <7> ${was} <3> (?:rejected|declined|refused|turned down|denied|dismissed)`, `(?:we|i)(?: have|['’]ve)? <2> (?:rejected|declined|refused|turned down|denied) <2> ${your} <4> ${asked}`),
      in_review: all(`${your} <4> ${asked} <7> ${is} <3> (?:being (?:reviewed|checked|examined|considered|assessed|looked at|processed)|under (?:review|consideration)|in review|pending|undecided|awaiting <2> (?:approval|decision|review))`, `(?:we|i)(?: are|['’]re| am|['’]m) <2> (?:reviewing|checking|examining|considering|assessing|processing) <2> ${your} <4> ${asked}`, `(?:we|i)(?: are|['’]re| am|['’]m) <2> (?:looking (?:at|into|over)|going through|deciding (?:on|about)) <2> ${your} <4> ${asked}`),
      in_stock: all(`${is} <4> (?:back )?in stock`, `(?:we|i) <3> (?:have|had|['’]ve got|got) <7> (?:in|on) stock`, `${is} <3> available <2> (?:again|immediately|right away|from stock|for (?:immediate|instant) (?:delivery|shipping|dispatch))`),
      sold_out: all(`${is} <4> (?:sold out|out of stock)`, `(?:we|i)(?: are|['’]re) <3> out of`, `(?:is|are|has been|have been) <3> (?:discontinued|currently unavailable)`),
    },
    nots: {
      not_sent: all(String.raw`${your} <7> (?:has|have|was|were|is|are)(?: not|n['’]?t) <4> (?:${sent}|left (?:our|the) (?:warehouse|stock|store)|on (?:its|the|their) way)`, String.raw`${they} (?:has|have|was|were|is|are)(?: not|n['’]?t) <3> ${sent}`, String.raw`(?:we|i) have(?: not|n['’]?t) <3> ${sent} <3> ${your}`),
      unpaid: all(String.raw`(?:we|i) <2> (?:have not|haven['’]?t|did not|didn['’]?t|have yet to|have still not|still have not) <3> (?:received?|got|get|seen) <4> (?:payments?|money|transfer|amount)`, String.raw`${bill} <5> (?:has|have|was|were|is|are)(?: not|n['’]?t| still not| yet to) <3> (?:paid|settled|received|arrived|reached us)`, `no payment <4> (?:received|arrived|recorded|booked)`),
      not_back: all(String.raw`(?:we|i) <2> (?:have not|haven['’]?t|did not|didn['’]?t|have yet to|have still not|still have not) <3> (?:received?|got|get|seen) <4> (?:returns?|returned|back)`, String.raw`(?:returns?|returned \p{L}+) <4> (?:has|have|was|were|is|are)(?: not|n['’]?t| still not) <3> (?:arrived|received|come|reached us|here|with us)`, String.raw`${your} <4> (?:has|have|is|are)(?: not|n['’]?t| still not) <3> (?:come back|arrived back|back (?:with us|at|in|here)|been returned)`, String.raw`(?:we|i) <1> (?:do not|don['’]?t) <1> have ${your} <2> returns?(?! (?:policy|label|address|form|number|code))`),
      running: all(String.raw`(?:${your} <2> )?${contract} <4> (?:has|have|was|were|is|are)(?: not|n['’]?t) <3> (?:cancell?ed|terminated|ended|expired)`),
      refused: all(String.raw`${your} <4> ${asked} <5> (?:has|have|was|were|is)(?: not|n['’]?t) (?:been )?(?:approved|accepted|granted|authori[sz]ed)`, String.raw`(?:we|i) (?:have|did)(?: not|n['’]?t) (?:approved?|accept(?:ed)?|grant(?:ed)?) <2> ${your} <4> ${asked}`),
      sold_out: all(String.raw`(?:is|are)(?: not|n['’]?t| no longer) <4> (?:in|on) stock`, String.raw`(?:is|are)(?: not|n['’]?t| no longer) <2> available(?! on| for the)`, String.raw`(?:we|i) (?:do not|don['’]?t|no longer|have no|have none) <7> (?:in|on) stock`),
    },
    bare: {
      on_its_way: re(`(?:${way}|went out|has left|picked up)`), sent: re(`(?:${sent}|went out|has left|gone out)`), delivered: re('(?:delivered|arrived|handed over|signed for)'), not_sent: re('(?:still (?:here|packed|in the warehouse)|not out yet|being packed)'), unpaid: re('(?:unpaid|outstanding|overdue|still open)'),
      refunded: re('(?:refunded|reimbursed|credited|money sent back)'), not_back: re('(?:nothing came back|not back yet)'), running: re('(?:active|runs on|in force|goes on|continues)'), approved: re('(?:approved?|accepted?|granted|signed off|okayed)'), refused: re('(?:rejected|declined?|refused?|turned down|reject|deny|denied)'), in_review: re('(?:in review|under review|being (?:checked|reviewed)|pending)'), in_stock: re('(?:in stock|available|on the shelf|\\p{N}+ left)'), sold_out: re('(?:sold out|out of stock|none left|discontinued)'),
    },
    not: re(String.raw`(?:if|once|when|whenever|as soon as|until|within|unless|whether|should|in case|provided|usually|normally|generally|always|will|['’]ll|would|can|could|must|may|might|shall|(?:has|have|need|needs|going|expected|supposed|about|ready|due|plan|want|wants|asked|able) to|please (?:check|confirm|tell|let us know)|(?:check|checking|see|find out|ask|asking|know) (?:whether|if))`),
    told: re(String.raw`(?:you <2> (?:writes?|wrote|say|said|mention(?:ed)?|claim(?:ed)?|told|tell|reported?|asked?)|according to you)`),
    when: re('(?:if|once|when|as soon as|unless|in case|provided|assuming|should)'),
    no: re(String.raw`(?:not|never|no longer|cannot|without|nor|neither|hardly)|(?:\p{L}+n['’]t)`),
    noGoods: re(String.raw`(?:e-?mails?|mails?|messages?|refunds?|reimbursements?|money|amounts?|payments?|invoices?|bills?|confirmations?|receipts?|letters?|documents?|papers?|contracts?|labels?|return labels?|links?|vouchers?|codes?|credit(?: note)?|statements?|technicians?|colleagues?|engineers?|courier|driver|help|answers?|repl(?:y|ies)|responses?|questions?|reminders?|notes?|certificates?|files?|data|reports?|complaints?|requests?|back)`),
    another: re('(?:replacements?|second|another|new|substitute|exchange|additional|missing)'),
  }
})()

// ── German ──
const DE = ((): StandsWords => {
  const ihre = '(?:ihr|ihre|ihren|ihrem|ihrer|dein|deine|deinen|deiner|eure|euer|der|die|das|den|diese[rs]?|beide|alle)'
  const ist = '(?:ist|sind)'
  const wurde = '(?:ist|sind|wurde|wurden|haben|habe|hat)'
  const way = '(?:unterwegs|auf dem weg|in der zustellung|in zustellung|auf dem versandweg)'
  const sent = '(?:versandt|versendet|verschickt|abgeschickt|losgeschickt|abgesendet|abgesandt|ausgeliefert|(?:an den (?:versand|paketdienst|spediteur|versanddienst\\p{L}*)|der post|dem paketdienst|dem versanddienst\\p{L}*) übergeben|in den versand gegeben|geschickt|rausgeschickt|raus)'
  const there = '(?:zugestellt|geliefert|abgeliefert|übergeben|angekommen|eingetroffen)'
  const asked = String.raw`(?:[\p{L}-]*(?:antr[aä]ge?|antrags|anfrage|bewerbung|kredit|darlehen|urlaub|reklamation|erstattung|spesen(?:abrechnung)?|auslagen|freigabe|bestellanforderung|genehmigung|schadensmeldung|schaden|registrierung|anmeldung|abrechnung|kreditlimit|budget|angebot|dienstreise|reisekosten\p{L}*|rückgabe)(?:en|s|e)?)`
  const contract = '(?:vertrag|abo|abonnement|mitgliedschaft|tarif|versicherung|police|konto)'
  const bill = '(?:[\\p{L}-]*rechnung(?:en)?|betrag|forderung|summe|rate|raten|gebühr|beitrag|restbetrag|zahlung|rechnungsbetrag|saldo)'
  const they = '(?:er|sie|es|diese[rs]?|beide)'
  return {
    says: {
      on_its_way: all(`${ihre} <7> ${ist} <5> ${way}`, `${they} ${ist} <4> ${way}`, `(?:bestellung|paket|sendung|lieferung) <4> ${ist} <4> ${way}`, `${ist} ${ihre} <5> ${way}`),
      sent: all(`${ihre} <7> ${wurde} <7> ${sent}`, `${they} (?:wurde|wurden|ist|sind) <6> ${sent}`, `(?:bestellung|paket|sendung|lieferung) <4> (?:wurde|ist) <6> ${sent}`, `(?:haben|habe) (?:wir|ich) <8> ${sent}`, `(?:wir|ich) (?:haben|habe) <8> ${sent}`, `(?:hat|haben) <3> unser lager <2> verlassen`),
      delivered: all(`${ihre} <7> (?:ist|sind|wurde|wurden) <7> ${there}`, `${they} (?:wurde|wurden|ist|sind) <6> ${there}`, `(?:bestellung|paket|sendung|lieferung) <4> (?:wurde|ist) <6> ${there}`, `wurde ${ihre} <8> ${there}`),
      not_sent: all(`${ihre} <7> (?:wird|werden) <4> (?:gerade|derzeit|noch|momentan|aktuell|zurzeit) <4> (?:gepackt|verpackt|vorbereitet|zusammengestellt|kommissioniert|bearbeitet|für den versand \\p{L}+)`, `${ihre} <5> (?:ist|sind|liegt|liegen) <2> noch <3> (?:in|bei) (?:unserem|uns im) (?:lager|haus)`, `(?:wir|ich) (?:packen|bereiten|verpacken) <2> (?:gerade|derzeit|noch) <2> ${ihre}`, `${ihre} <5> (?:wartet|warten) <3> auf (?:den )?versand`),
      unpaid: all(`${bill} <6> (?:ist|sind|bleibt|steht|stehen) <5> (?:offen|unbezahlt|überfällig|fällig|aus|ausstehend|unbeglichen)`, `(?:noch|weiterhin|immer noch) <2> (?:offen|unbezahlt|überfällig) <4> ${bill}`, `(?:offene|offenen|überfällige|überfälligen|unbezahlte|unbezahlten|ausstehende|ausstehenden|offener) ${bill}`, `(?:bitte|wir bitten) <4> (?:überweisen|begleichen|zahlen|bezahlen|zahlung)`),
      refunded: all(`(?:haben|habe) (?:wir|ich) <9> (?:erstattet|zurückerstattet|zurücküberwiesen|gutgeschrieben|zurückgezahlt|rückerstattet)`, `(?:wir|ich) (?:haben|habe) <9> (?:erstattet|zurückerstattet|zurücküberwiesen|gutgeschrieben|zurückgezahlt|rückerstattet)`, `(?:wir|ich) (?:haben|habe) <6> (?:erstattung|rückerstattung|rückzahlung|gutschrift) <4> (?:veranlasst|angewiesen|ausgelöst|ausgeführt|überwiesen|erstellt)`, `(?:erstattung|rückerstattung|rückzahlung|gutschrift|geld|betrag|kaufpreis) <7> (?:wurde|ist|wurden) <7> (?:erstattet|zurückerstattet|überwiesen|zurücküberwiesen|gutgeschrieben|veranlasst|angewiesen|ausgeführt|ausgezahlt|zurückgezahlt|erfolgt|rückerstattet|unterwegs)`, `(?:wurde|wurden) <4> (?:ihnen|dir) <7> (?:erstattet|zurückerstattet|gutgeschrieben)`),
      not_back: all(`(?:warten|warte) <3> (?:noch )?auf <4> (?:rücksendung|retoure|rückgabe)`),
      running: all(`${contract} <5> (?:ist|läuft|bleibt|besteht|gilt) <4> (?:aktiv|weiter|weiterhin|unverändert|gültig|bestehen|wie bisher|in kraft)`, `${contract} <3> (?:läuft|besteht|gilt) (?:noch|weiter|weiterhin|unverändert)`),
      approved: all(`${ihre} <4> ${asked} <7> (?:wurde|wurden|ist|sind) <4> (?:genehmigt|bewilligt|angenommen|freigegeben|akzeptiert|stattgegeben)`, `(?:haben|habe) <4> ${asked} <6> (?:genehmigt|bewilligt|angenommen|freigegeben|akzeptiert|stattgegeben)`, `(?:haben|habe) <2> ${ihre} <3> ${asked} <4> (?:genehmigt|bewilligt|angenommen|freigegeben|akzeptiert|stattgegeben)`),
      refused: all(`${ihre} <4> ${asked} <7> (?:wurde|wurden|ist|sind) <4> (?:abgelehnt|zurückgewiesen|verweigert|abgewiesen)`, `(?:haben|habe|mussten) <2> ${ihre} <3> ${asked} <6> (?:abgelehnt|zurückgewiesen|verweigert|ablehnen)`),
      in_review: all(`${ihre} <4> ${asked} <7> (?:wird|werden) <4> (?:geprüft|bearbeitet|begutachtet|bewertet)`, `${ihre} <4> ${asked} <7> (?:ist|sind|befindet|liegt) <5> (?:in (?:prüfung|bearbeitung|der prüfung)|zur (?:prüfung|entscheidung|freigabe)|offen|ausstehend|nicht entschieden)`, `(?:wir|ich) (?:prüfen|prüfe|bearbeiten|bearbeite) <3> ${ihre} <3> ${asked}`, `(?:wir|ich) (?:sehen|schauen|sehe|schaue) <2> ${ihre} <3> ${asked} <3> an`),
      in_stock: all(`(?:ist|sind|haben) <7> (?:auf lager|vorrätig|am lager|lagernd)`, `${ist} <4> (?:sofort|wieder|umgehend) <2> (?:lieferbar|verfügbar|erhältlich)`, `${ist} <4> lieferbar`),
      sold_out: all(`(?:ist|sind|war|waren) <5> (?:ausverkauft|vergriffen)`),
    },
    nots: {
      not_sent: all(`${ihre} <7> (?:wurde|wurden|ist|sind|hat|haben) <4> (?:nicht|noch nicht) <5> (?:${sent}|verlassen|unterwegs|auf dem weg)`, `${they} (?:wurde|wurden|ist|sind) <2> (?:nicht|noch nicht) <4> (?:${sent}|unterwegs)`, `(?:haben|habe) (?:wir|ich) <5> noch nicht <4> ${sent}`, `(?:wir|ich) (?:haben|habe) <5> noch nicht <3> ${sent}`),
      unpaid: all(`(?:haben|habe|konnten) <8> (?:kein\\p{L}*|nicht|noch nicht|keinen) <5> (?:zahlung|zahlungseingang|geld|überweisung|betrag) <4> (?:erhalten|feststellen|verbuchen|bekommen|verbucht|eingegangen)`, `(?:kein\\p{L}*) (?:zahlung|zahlungseingang) <5> (?:eingegangen|erhalten|verbucht|festgestellt|feststellen|vor|vorliegt)`, `${bill} <6> (?:ist|wurde|sind|wurden) <4> (?:nicht|noch nicht) <4> (?:bezahlt|beglichen|eingegangen|überwiesen|erfolgt)`, `(?:haben|habe) <3> ${bill} <4> (?:nicht|noch nicht) <2> (?:erhalten|bekommen)`),
      not_back: all(`(?:rücksendung|retoure|rückgabe) <6> (?:ist|wurde|liegt) <4> (?:nicht|noch nicht) <4> (?:eingegangen|angekommen|da|eingetroffen|erhalten|bei uns|vor)`, `(?:haben|habe) <5> (?:rücksendung|retoure) <4> (?:nicht|noch nicht) <2> (?:erhalten|bekommen)`, `${ihre} <5> (?:ist|sind) <3> (?:nicht|noch nicht) <2> (?:wieder |zurück )(?:bei uns|eingetroffen|angekommen|da|in unserem lager)`, `${ihre} <5> (?:ist|sind) <2> noch nicht (?:bei uns|in unserem lager) <2> (?:eingetroffen|angekommen|eingegangen)`, `(?:haben|habe) <4> (?:rücksendung|retoure) <2> noch nicht`, `(?:rücksendung|retoure) (?:haben|habe) <2> noch nicht`),
      running: all(`${contract} <5> (?:ist|wurde) <4> nicht <3> (?:gekündigt|beendet|storniert|abgelaufen)`),
      refused: all(`${ihre} <4> ${asked} <6> (?:wurde|wurden|ist|sind) <3> nicht <2> (?:genehmigt|bewilligt|angenommen|freigegeben|stattgegeben)`, `(?:haben|habe|konnten|können) <2> ${ihre} <3> ${asked} <4> nicht <2> (?:genehmigt|bewilligt|genehmigen|bewilligen|annehmen|freigeben)`),
      sold_out: all(`(?:ist|sind|haben) <7> (?:nicht|nicht mehr|derzeit nicht|momentan nicht) <3> (?:auf lager|vorrätig|lieferbar|verfügbar|lagernd|erhältlich)`, `(?:haben|habe) <5> kein\\p{L}* <5> (?:auf lager|vorrätig|mehr)`),
    },
    bare: {
      on_its_way: re(`(?:${way}|rausgegangen|abgeholt)`), sent: re(`(?:${sent}|rausgegangen|abgeholt)`), delivered: re(there), not_sent: re('(?:noch (?:hier|da|im lager)|wird gepackt)'), unpaid: re('(?:unbezahlt|überfällig|noch offen)'), refunded: re('(?:erstattet|zurücküberwiesen|gutgeschrieben|zurückgezahlt)'), not_back: re('(?:nichts zurückgekommen|noch nicht zurück)'), running: re('(?:aktiv|läuft weiter|in kraft)'),
      approved: re('(?:genehmig(?:t|en)|bewillig(?:t|en)|freigegeben|freigeben|angenommen|annehmen)'), refused: re('(?:abgelehnt|ablehnen|zurückgewiesen)'), in_review: re('(?:in prüfung|in bearbeitung|wird geprüft)'), in_stock: re('(?:auf lager|lieferbar|vorrätig|verfügbar)'), sold_out: re('(?:ausverkauft|vergriffen)'),
    },
    not: re(String.raw`(?:wenn|falls|sobald|ob|bis (?!zum|spätestens|am|\p{N})|innerhalb|binnen|sofern|solange|üblicherweise|normalerweise|in der regel|grundsätzlich|immer|werden wir|wird <7> (?:werden|versandt|verschickt|versendet|zugestellt|geliefert|erstattet|sein)|werden <7> (?:versandt|verschickt|versendet|zugestellt|geliefert|erstattet|sein|erstatten|überweisen)|kann|können|könnte|soll|sollen|sollte|sollten|muss|müssen|müsste|dürfte|dürfen|würde|möchten|möchte|bitte (?:prüfen|bestätigen|teilen|geben))`),
    told: re(String.raw`(?:(?:sie|du|ihr) (?:schreiben|schreibst|schrieben|sagen|sagst|sagten|erwähnen|teilen|teilten|berichten|melden|meldeten|geben an)|laut ihrer|ihren angaben|ihrer (?:nachricht|mail|e-?mail|aussage))`),
    when: re('(?:wenn|falls|sobald|sofern|solange|sollte|sollten)'),
    no: re('(?:nicht|nie|niemals|kein\\p{L}*|ohne|weder|kaum)'),
    noGoods: re(String.raw`(?:[\p{L}-]*(?:e-?mail|mail|nachricht|erstattung|rückzahlung|gutschrift|geld|betrag|zahlung|rechnung|bestätigung|beleg|quittung|brief|unterlage|dokument|vertrag|etikett|label|link|gutschein|code|kontoauszug|techniker|techniker:?in|kolleg|monteur|fahrer|hilfe|antwort|frage|mahnung|notiz|bescheinigung|datei|daten|bericht|anfrage|antr[aä]g|reklamation|schreiben|information)(?:en|n|s|e|innen|in)?|zurück\p{L}*|retour\p{L}*|rücksendung|bei uns)`),
    another: re('(?:ersatz\\p{L}*|zweite[nrs]?|weitere[nrs]?|neue[nrs]?|fehlende[nrs]?|austausch\\p{L}*)'),
  }
})()

// ── French ──
const FR = ((): StandsWords => {
  const votre = String.raw`(?:votre|vos|ton|ta|tes|le|la|les|l['’]\p{L}+|ce|cette|ces)`
  const est = '(?:est|sont)'
  const a = "(?:est|sont|a été|ont été|a|ont)"
  const way = '(?:en route|en chemin|en cours de livraison|en cours d[\'’]acheminement|en transit)'
  const sent = '(?:expédiée?s?|envoyée?s?|postée?s?|remise?s? au transporteur|partie?s?)'
  const asked = "(?:demandes?|candidatures?|dossiers?|prêts?|congés?|notes? de frais|frais|remboursements?|crédits?|réclamations?|devis|inscriptions?|retours?|budgets?|voyages?|sinistres?)"
  const contract = '(?:contrat|abonnement|adhésion|assurance|forfait|compte)'
  const bill = '(?:factures?|montant|somme|solde|frais|mensualité|échéance|paiement|règlement)'
  const he = '(?:il|elle|ils|elles)'
  return {
    says: {
      on_its_way: all(`${votre} <7> ${est} <4> ${way}`, `${he} ${est} <3> ${way}`, `commande <4> ${est} <3> ${way}`),
      sent: all(`${votre} <7> ${a} <4> ${sent}`, `${he} (?:a été|ont été|est|sont) <3> ${sent}`, `commande <4> ${a} <3> ${sent}`, `(?:nous avons|j['’]ai) <3> ${sent} <4> ${votre}`, `a quitté <1> (?:notre|nos) (?:entrepôts?|stock)`),
      delivered: all(`${votre} <7> ${a} <4> (?:livrée?s?|distribuée?s?|arrivée?s?|remise?s? (?:à|le|en main))`, `${he} (?:a été|ont été|est|sont) <3> (?:livrée?s?|arrivée?s?)`, `commande <4> ${a} <3> (?:livrée?|arrivée?)`, `vous avez <2> reçu <2> (?:commande|colis|lampe|article)`),
      not_sent: all(`${votre} <7> ${est} <3> (?:en (?:cours de )?préparation|en cours d['’]emballage|en attente d['’]expédition)`, `${votre} <5> ${est} encore <3> (?:dans|en) (?:notre|nos|stock) ?(?:entrepôts?|stock)?`, `(?:nous préparons|je prépare) <2> ${votre} <2> (?:commande|colis)`),
      unpaid: all(`${bill} <6> (?:est|sont|reste|restent|demeure) <3> (?:impayée?s?|ouverte?s?|en attente|due?s?|à payer|en retard|à régler)`, `(?:factures?|montant|solde) (?:impayée?s?|en retard|dû|restant dû|en souffrance|ouvert)`, `(?:veuillez|merci de|nous vous prions de) <4> (?:régler|payer|virer)`),
      refunded: all(`(?:nous vous avons|nous avons|je vous ai|j['’]ai) <4> (?:remboursée?s?|recréditée?s?|créditée?s?|restituée?s?)`, `(?:nous avons|j['’]ai) <2> (?:effectué|émis|lancé|procédé au|versé) <2> remboursement`, `(?:remboursement|avoir|montant|argent|somme) <6> ${a} <3> (?:effectuée?|émise?|virée?|versée?|créditée?|remboursée?|lancée?|traitée?)`, `vous avez été <1> remboursée?s?`, `${votre} <5> ${a} <2> remboursée?s?`),
      not_back: all(`(?:nous attendons|j['’]attends) <3> (?:encore|toujours)? ?<3> retour (?:de|du|des)`),
      running: all(`${contract} <4> (?:est|reste|demeure|continue) <4> (?:actif|active|en vigueur|en cours|valable|valide|inchangée?)`, `${contract} <2> (?:continue|se poursuit)`),
      approved: all(`${votre} <4> ${asked} <7> ${a} <3> (?:approuvée?s?|acceptée?s?|accordée?s?|validée?s?|autorisée?s?)`, `(?:nous avons|j['’]ai) <2> (?:approuvé|accepté|accordé|validé) <2> ${votre} <4> ${asked}`),
      refused: all(`${votre} <4> ${asked} <7> ${a} <3> (?:refusée?s?|rejetée?s?|déclinée?s?)`, `(?:nous avons|j['’]ai) <2> (?:refusé|rejeté|décliné) <2> ${votre} <4> ${asked}`),
      in_review: all(`${votre} <4> ${asked} <7> ${est} <3> (?:en cours (?:d['’]examen|de traitement|d['’]étude|de validation|d['’]analyse)|à l['’]étude|en attente|examinée?s?)`, `(?:nous examinons|nous étudions|nous traitons) <3> ${votre} <4> ${asked}`, `(?:nous regardons|nous sommes en train d['’](?:examiner|étudier)) <3> ${votre} <4> ${asked}`),
      in_stock: all(`${est} <4> (?:de nouveau )?(?:en stock|disponibles? (?:immédiatement|de nouveau|en stock))`, `(?:nous (?:l['’]|les |en )?avons) <7> en stock`, `${est} <2> (?:de nouveau|immédiatement|à nouveau) disponibles?`),
      sold_out: all(`${est} <4> (?:épuisée?s?|en rupture(?: de stock)?|indisponibles?|en rupture)`),
    },
    nots: {
      not_sent: all(`${votre} <7> n['’](?:a|ont|est|sont) <2> pas <3> (?:été )?(?:${sent}|en route|quitté)`, `${he} n['’](?:a|ont|est|sont) <1> pas <3> (?:été )?${sent}`, `(?:nous n['’]avons|je n['’]ai) <1> pas <2> (?:encore )?${sent} <3> ${votre}`),
      unpaid: all(`(?:nous n['’]avons|je n['’]ai) <2> (?:pas|aucun) <3> (?:reçu|enregistré|paiement|règlement|virement) <4> (?:paiement|règlement|virement|reçu|montant)`, `(?:aucun) (?:paiement|règlement|virement) <5> (?:reçu|enregistré|parvenu)`, `(?:nous n['’]avons) <1> reçu aucun (?:paiement|règlement|virement)`, `${bill} <5> (?:n['’]a|n['’]est|ne sont|n['’]ont) <2> pas <3> (?:payée?s?|réglée?s?|reçue?s?|arrivée?)`),
      not_back: all(`(?:nous n['’]avons|je n['’]ai) <2> pas <2> reçu <4> retour`, `retour <4> (?:n['’]est|ne nous est|n['’]a) <2> pas <3> (?:arrivé|parvenu|reçu|été reçu)`, `(?:nous n['’]avons|je n['’]ai) <2> pas <2> (?:votre|ton) <2> retour`),
      running: all(`${contract} <4> n['’](?:est|a) <2> pas <2> (?:été )?(?:résiliée?|annulée?|expirée?)`),
      refused: all(`${votre} <4> ${asked} <5> n['’](?:a|est|ont) <2> pas <2> (?:été )?(?:approuvée?s?|acceptée?s?|accordée?s?|validée?s?)`, `(?:nous n['’]avons|nous ne pouvons|je n['’]ai) <1> pas <3> (?:approuvé|accepté|accordé|approuver|accepter|accorder) <2> ${votre} <4> ${asked}`),
      sold_out: all(`(?:n['’]est|ne sont|n['’]avons) <4> (?:plus|pas) <4> (?:en stock|disponibles?)`),
    },
    bare: {
      on_its_way: re(way), sent: re(sent), delivered: re('(?:livrée?s?|arrivée?s?)'), not_sent: re('(?:en préparation|encore (?:ici|au dépôt))'), unpaid: re('(?:impayée?s?|en retard)'), refunded: re('(?:remboursée?s?|recréditée?s?)'), running: re('(?:active?|en vigueur)'), approved: re('(?:approuvée?s?|approuver|acceptée?s?|accepter|accordée?s?|validée?s?)'), refused: re('(?:refusée?s?|refuser|rejetée?s?)'), in_review: re("(?:en cours d['’]examen|à l['’]étude)"), in_stock: re('(?:en stock|disponibles?)'), sold_out: re('(?:épuisée?s?|en rupture)'),
    },
    not: re(String.raw`(?:si|dès que|lorsque|quand|sous \p{N}+|dans (?:les|un délai)|jusqu['’]à|à moins que|en général|normalement|habituellement|toujours livrée?s?|sera|seront|serait|pourrait|peut|peuvent|doit|doivent|devrait|va|vont|veuillez (?:vérifier|confirmer|nous indiquer)|vérifi\p{L}* si)`),
    told: re(String.raw`(?:(?:vous|tu) <2> (?:écrivez|écris|dites|dis|indiquez|mentionnez|signalez)|selon vous|d['’]après vous)`),
    when: re("(?:si|s['’]il|s['’]ils|dès que|lorsque|quand|à condition)"),
    no: re("(?:ne|n['’]\\p{L}+|pas|jamais|aucune?|sans|ni)"),
    noGoods: re(String.raw`(?:e-?mails?|mails?|messages?|courriels?|remboursements?|argent|montants?|paiements?|factures?|confirmations?|reçus?|lettres?|documents?|contrats?|étiquettes?|liens?|bons?|codes?|avoirs?|relevés?|techniciens?|techniciennes?|collègues?|chauffeurs?|livreurs?|aide|réponses?|questions?|rappels?|attestations?|fichiers?|données|rapports?|réclamations?|demandes?|retours?|virements?|retournée?s?)`),
    another: re('(?:remplacement|deuxième|seconde?|autre|nouvelles?|nouveau|nouvel|manquante?s?|échange)'),
  }
})()

// ── Spanish ──
const ES = ((): StandsWords => {
  const su = '(?:su|sus|tu|tus|el|la|los|las|este|esta|estos|estas|vuestro|vuestra)'
  const esta = '(?:está|están|va|van|ya está|se encuentra)'
  const fue = '(?:fue|fueron|ha sido|han sido|se ha|se han|se|está|están)'
  const way = '(?:en camino|de camino|en tránsito|en reparto|en ruta)'
  const sent = '(?:enviad[oa]s?|expedid[oa]s?|despachad[oa]s?|entregad[oa]s? al transportista|envió|despachó)'
  const asked = '(?:solicitud|solicitudes|candidatura|petición|préstamo|crédito|vacaciones|gastos|reembolso|reclamación|presupuesto|inscripción|devolución|permiso|siniestro|expediente|viaje)'
  const contract = '(?:contrato|suscripción|membresía|póliza|seguro|plan|tarifa|cuenta)'
  const bill = '(?:facturas?|importe|saldo|cuota|pago|recibo|suma|cantidad)'
  return {
    says: {
      on_its_way: all(`${su} <7> ${esta} <4> ${way}`, `(?:ya )?${esta} ${way} <2> (?:a su|hacia|a tu|a casa)`, `^(?:ya )?(?:está|están) ${way}`),
      sent: all(`${su} <7> ${fue} <4> ${sent}`, `(?:ha sido|fue|se ha) ${sent} <2> (?:el|ayer|hoy|esta)`, `(?:hemos|he) <2> (?:enviado|expedido|despachado) <2> ${su}`, `(?:ha salido|salió) <2> (?:nuestro|almacén)`, `(?:enviamos|despachamos) <2> ${su} <4> (?:ayer|el|hoy)`),
      delivered: all(`${su} <7> ${fue} <4> (?:entregad[oa]s?|entregó)(?! al transportista)`, `(?:ha sido|fue|se ha) entregad[oa]s?`, `${su} <6> (?:ha llegado|han llegado|llegó|llegaron)`, `(?:ha|han|usted) ?<1> recibido ${su} <2> (?:pedido|paquete|lámpara|artículo)`),
      not_sent: all(`${su} <7> (?:está|están|se está) <3> (?:en preparación|siendo (?:preparad[oa]|embalad[oa]|procesad[oa])|preparando|pendientes? de (?:envío|enviar))`, `${su} <5> (?:sigue|está|continúa) (?:aún|todavía)? ?<2> en nuestro almacén`, `estamos preparando <2> ${su}`),
      unpaid: all(`${bill} <6> (?:está|sigue|están|siguen|queda|permanece|figura) <4> (?:pendientes?|impagad[oa]s?|sin pagar|vencid[oa]s?|abiert[oa]s?)`, `(?:facturas?|importe|saldo|pago) (?:pendientes?|impagad[oa]s?|vencid[oa]s?)`, `(?:le rogamos|por favor|rogamos) <4> (?:pague|abone|realice el pago|transfiera|efectúe)`),
      refunded: all('(?:le |te |les )?(?:hemos|he) <2> (?:reembolsado|devuelto el|abonado|reintegrado)', '(?:hemos|he) <2> (?:emitido|realizado|procesado|efectuado|tramitado) <2> (?:reembolso|abono|devolución del)', `(?:reembolso|abono|importe|dinero) <6> ${fue} <3> (?:realizad[oa]|emitid[oa]|procesad[oa]|reembolsad[oa]|devuelt[oa]|abonad[oa]|efectuad[oa]|transferid[oa]|tramitad[oa])`, '(?:se le ha|le fue) (?:reembolsado|reintegrado|devuelto)'),
      not_back: all('(?:seguimos|estamos|sigo) <2> esperando <3> devolución'),
      running: all(`${contract} <4> (?:está|sigue|continúa|permanece) <3> (?:activ[oa]|vigente|en vigor|sin cambios)`),
      approved: all(`${su} <4> ${asked} <7> ${fue} <3> (?:aprobad[oa]s?|aceptad[oa]s?|concedid[oa]s?|autorizad[oa]s?)`, `(?:hemos|he) <2> (?:aprobado|aceptado|concedido|autorizado) <2> ${su} <4> ${asked}`),
      refused: all(`${su} <4> ${asked} <7> ${fue} <3> (?:rechazad[oa]s?|denegad[oa]s?|desestimad[oa]s?)`, `(?:hemos|he) <2> (?:rechazado|denegado|desestimado) <2> ${su} <4> ${asked}`),
      in_review: all(`${su} <4> ${asked} <7> (?:está|están|sigue|se encuentra) <3> (?:en (?:revisión|trámite|estudio|proceso)|siendo (?:revisad[oa]|examinad[oa]|tramitad[oa])|pendiente|revisándose)`, `estamos (?:revisando|estudiando|tramitando|examinando) <2> ${su} <4> ${asked}`, `(?:seguimos|estamos) <2> (?:mirando|viendo|valorando) <2> ${su} <4> ${asked}`),
      in_stock: all('(?:está|están|hay|tenemos) <7> (?:en stock|en existencias|en almacén)', '(?:está|están|vuelve a estar) <3> disponibles? <2> (?:de nuevo|de inmediato|inmediatamente|para (?:envío|entrega) inmediat[oa])', '(?:está|están) <1> (?:de nuevo|nuevamente) disponibles?'),
      sold_out: all('(?:está|están|se ha|se han) <4> (?:agotad[oa]s?|agotado)'),
    },
    nots: {
      not_sent: all(`${su} <7> (?:no|aún no|todavía no) <3> (?:ha sido|han sido|se ha|se han|fue|está|ha) <3> (?:${sent}|salido|${way})`, `(?:no|aún no|todavía no) (?:hemos|he|ha sido|se ha) <2> (?:enviado|enviad[oa]|expedido|despachado)`),
      unpaid: all('(?:no|aún no|todavía no) (?:hemos|he) <2> (?:recibido|registrado) <4> (?:pago|transferencia|importe)', `${bill} <5> no <3> (?:ha sido|está|se ha|fue|ha) <2> (?:pagad[oa]|abonad[oa]|recibid[oa]|recibido|llegado)`, 'no consta <2> (?:pago|ningún pago)'),
      not_back: all('(?:no|aún no|todavía no) (?:hemos|he) <2> recibido <3> devolución', 'devolución <4> no <3> (?:ha llegado|ha sido recibida|llegó|se ha recibido)', '(?:aún|todavía) no (?:tenemos|tengo) <3> devolución'),
      running: all(`${contract} <4> no <2> (?:ha sido|está|fue|se ha) <2> (?:cancelad[oa]|rescindid[oa]|dad[oa] de baja|anulad[oa])`),
      refused: all(`${su} <4> ${asked} <5> no <2> (?:ha sido|fue|está|se ha) <2> (?:aprobad[oa]|aceptad[oa]|concedid[oa]|autorizad[oa])`, `no (?:hemos|podemos|he) <2> (?:aprobado|aceptado|aprobar|aceptar|conceder|autorizar) <2> ${su} <4> ${asked}`),
      sold_out: all('(?:no|ya no) (?:está|están|hay|tenemos|queda|quedan) <7> (?:en stock|disponibles?|en existencias|en almacén|existencias)'),
    },
    bare: {
      on_its_way: re(way), sent: re(sent), delivered: re('(?:entregad[oa]s?|llegó|ha llegado)'), not_sent: re('(?:en preparación|todavía aquí)'), unpaid: re('(?:impagad[oa]s?|vencid[oa]s?)'), refunded: re('(?:reembolsad[oa]s?|reembolsado|devuelto el dinero)'), running: re('(?:activ[oa]|vigente|en vigor)'), approved: re('(?:aprobad[oa]s?|aprobar|aceptad[oa]s?|aceptar|concedid[oa]s?)'), refused: re('(?:rechazad[oa]s?|rechazar|denegad[oa]s?)'), in_review: re('(?:en revisión|en trámite)'), in_stock: re('(?:en stock|disponibles?|en existencias)'), sold_out: re('(?:agotad[oa]s?)'),
    },
    not: re(String.raw`(?:si|cuando|en cuanto|dentro de|en un plazo|hasta que|a menos que|normalmente|habitualmente|en general|será|serán|sería|podría|puede|pueden|debe|deben|debería|va a|van a|por favor (?:compruebe|confirme|indíquenos)|comprob\p{L}* si)`),
    told: re(String.raw`(?:(?:usted |tú )?(?:escribe|escribes|dice|dices|indica|indicas|menciona|mencionas|comenta|comentas) que|según (?:usted|su mensaje|nos dice))`),
    when: re('(?:si|cuando|en cuanto|siempre que|en caso de)'),
    no: re('(?:no|nunca|jamás|sin|ni|tampoco|ningun[oa]?|ningún)'),
    noGoods: re(String.raw`(?:e-?mails?|correos?|mensajes?|reembolsos?|dinero|importes?|pagos?|facturas?|confirmaci[oó]n\p{L}*|recibos?|cartas?|documentos?|documentación|contratos?|etiquetas?|enlaces?|vales?|códigos?|abonos?|extractos?|técnicos?|técnicas?|compañer[oa]s?|conductor\p{L}*|ayuda|respuestas?|preguntas?|recordatorios?|certificados?|ficheros?|archivos?|datos|informes?|quejas?|solicitud\p{L}*|devoluci[oó]n\p{L}*|transferencias?|de vuelta|devuelt[oa]s?)`),
    another: re('(?:reemplazo|repuesto|sustitución|sustitut[oa]|segund[oa]|otr[oa]s?|nuev[oa]s?|cambio|que faltaba\\p{L}*)'),
  }
})()

// ── Italian ──
const IT = ((): StandsWords => {
  const il = String.raw`(?:il|la|lo|i|gli|le|l['’]\p{L}+|suo|sua|tuo|tua|vostro|vostra|questo|questa)`
  const e = '(?:è|sono|risulta)'
  const was = '(?:è|sono|è stat[oa]|sono stat[ie]|risulta)'
  const way = '(?:in viaggio|in transito|in arrivo|in consegna|per strada)'
  const sent = '(?:spedit[oaie]|inviat[oaie]|partit[oaie]|affidat[oaie] al corriere|consegnat[oaie] al corriere)'
  const asked = '(?:domanda|richiesta|candidatura|prestito|ferie|permesso|spese|nota spese|rimborso|reclamo|preventivo|iscrizione|reso|credito|sinistro|pratica|trasferta)'
  const contract = '(?:contratto|abbonamento|iscrizione|polizza|assicurazione|piano|tariffa|account)'
  const bill = "(?:fattur[ae]|importo|saldo|rata|pagamento|somma|canone)"
  return {
    says: {
      on_its_way: all(`${il} <7> ${e} <4> ${way}`, `^(?:è|sono) (?:già )?${way}`),
      sent: all(`${il} <7> ${was} <4> ${sent}`, `(?:è stat[oa]|sono stat[ie]) ${sent} <2> (?:il|ieri|oggi|lunedì|martedì|mercoledì|giovedì|venerdì)`, `abbiamo <2> (?:spedito|inviato) <1> ${il} <4> (?:ordine|pacco|lampada|articolo|merce|prodotto|ieri|il)`, `(?:ha lasciato) <1> (?:nostro )?magazzino`),
      delivered: all(`${il} <7> ${was} <4> consegnat[oaie](?! al corriere)`, `(?:è stat[oa]|sono stat[ie]) consegnat[oaie](?! al corriere)`, `${il} <6> ${e} <2> arrivat[oaie](?! (?:da noi|presso di noi|nel nostro))`, `(?:ha|hai|avete) ricevuto <2> ${il} <2> (?:ordine|pacco|lampada|articolo)`),
      not_sent: all(`${il} <7> (?:è|sono) <3> (?:in (?:preparazione|fase di preparazione|lavorazione|attesa di spedizione)|ancora <2> nel nostro magazzino)`, `stiamo preparando <2> ${il} <3> (?:ordine|pacco|spedizione)`),
      unpaid: all(`${bill} <6> (?:è|sono|risulta|risultano|resta|rimane) <4> (?:apert[oaie]|insolut[oaie]|scadut[oaie]|non pagat[oaie]|da pagare|in sospeso)`, `(?:fattur[ae]|importo|saldo) (?:apert[oa]|insolut[oa]|scadut[oa]|in sospeso|dovuto)`, `(?:la preghiamo|vi preghiamo|ti preghiamo) <3> (?:pagare|saldare|versare|effettuare il pagamento|provvedere al pagamento)`),
      refunded: all('(?:le |ti |vi )?abbiamo <2> (?:rimborsato|riaccreditato|accreditato|restituito l)', '(?:abbiamo) <2> (?:emesso|effettuato|disposto|eseguito) <2> rimborso', `(?:rimborso|accredito|importo|denaro|somma) <6> ${was} <3> (?:emess[oa]|effettuat[oa]|eseguit[oa]|rimborsat[oa]|riaccreditat[oa]|accreditat[oa]|dispost[oa]|versat[oa])`, '(?:è stat[oa]|sei stat[oa]) rimborsat[oa]'),
      not_back: all('(?:stiamo ancora aspettando|attendiamo ancora|aspettiamo ancora) <3> reso'),
      running: all(`${contract} <4> (?:è|resta|rimane|continua) <4> (?:attiv[oa]|in vigore|in corso|valid[oa]|invariat[oa])`),
      approved: all(`${il} <4> ${asked} <7> ${was} <3> (?:approvat[oaie]|accettat[oaie]|concess[oaie]|autorizzat[oaie]|accolt[oaie])`, `abbiamo <2> (?:approvato|accettato|concesso|autorizzato|accolto) <2> ${il} <4> ${asked}`),
      refused: all(`${il} <4> ${asked} <7> ${was} <3> (?:rifiutat[oaie]|respint[oaie]|negat[oaie])`, `abbiamo <2> (?:rifiutato|respinto|negato) <2> ${il} <4> ${asked}`),
      in_review: all(`${il} <4> ${asked} <7> (?:è|sono) <3> (?:in (?:esame|revisione|valutazione|lavorazione|attesa|corso di (?:esame|valutazione|verifica))|al vaglio)`, `stiamo (?:esaminando|valutando|verificando) <2> ${il} <4> ${asked}`, `stiamo <2> (?:guardando|vagliando) <2> ${il} <4> ${asked}`),
      in_stock: all('(?:è|sono|abbiamo) <7> (?:in magazzino|in stock|a magazzino)', '(?:è|sono) <3> disponibil[ei] <2> (?:di nuovo|subito|immediatamente|da subito|per la (?:consegna|spedizione) immediata|nuovamente)', '(?:è|sono) <1> (?:di nuovo|nuovamente) disponibil[ei]'),
      sold_out: all('(?:è|sono) <4> (?:esaurit[oaie]|terminat[oaie])'),
    },
    nots: {
      not_sent: all(`${il} <7> non <2> (?:è|sono) <3> (?:stat[oaie] )?<2>(?:${sent}|in viaggio)`, `non (?:è|sono) <1> (?:ancora )?(?:stat[oaie] )?(?:ancora )?${sent}`, `non abbiamo <2> (?:spedito|inviato) <2> ${il}`),
      unpaid: all("non (?:abbiamo|ho) <2> ricevuto <4> (?:pagamento|bonifico|importo)", `${bill} <5> non <2> (?:è|risulta|sono) <3> (?:stat[oa] )?(?:pagat[oa]|saldat[oa]|ricevut[oa]|arrivat[oa]|pervenut[oa])`, 'non (?:ci )?risulta <2> pagamento', 'nessun pagamento <4> (?:ricevuto|pervenuto|registrato)'),
      not_back: all('non (?:abbiamo|ho) <2> ricevuto <3> reso', 'reso <4> non <3> (?:è|risulta) <3> (?:arrivato|pervenuto|ricevuto|stato ricevuto)', 'non (?:abbiamo|ho) ancora <3> reso'),
      running: all(`${contract} <4> non <2> (?:è|risulta) <2> (?:stat[oa] )?(?:disdett[oa]|annullat[oa]|cessat[oa]|scadut[oa]|cancellat[oa])`),
      refused: all(`${il} <4> ${asked} <5> non <2> (?:è|sono) <2> (?:stat[oaie] )?(?:approvat[oaie]|accettat[oaie]|accolt[oaie]|autorizzat[oaie])`, `non (?:abbiamo|possiamo) <2> (?:approvato|accettato|approvare|accettare|concedere|accogliere) <2> ${il} <4> ${asked}`),
      sold_out: all('non (?:è|sono|abbiamo|ne abbiamo) <7> (?:in magazzino|disponibil[ei]|in stock|a magazzino)', 'non è più disponibile'),
    },
    bare: {
      on_its_way: re(way), sent: re(sent), delivered: re('(?:consegnat[oaie]|arrivat[oaie])'), not_sent: re('(?:in preparazione|ancora qui)'), unpaid: re('(?:insolut[oaie]|scadut[oaie])'), refunded: re('(?:rimborsat[oaie]|rimborsato|riaccreditat[oaie])'), running: re('(?:attiv[oa]|in vigore)'), approved: re('(?:approvat[oaie]|approvare|accettat[oaie]|accettare|concess[oaie])'), refused: re('(?:rifiutat[oaie]|respint[oaie]|rifiutare)'), in_review: re('(?:in esame|in valutazione|in revisione)'), in_stock: re('(?:in magazzino|disponibil[ei])'), sold_out: re('(?:esaurit[oaie])'),
    },
    not: re(String.raw`(?:se|quando|appena|non appena|entro|finché|a meno che|di solito|normalmente|in genere|di norma|sarà|saranno|sarebbe|verrà|verranno|potrebbe|può|possono|deve|devono|dovrebbe|(?:verificare|verifichiamo|controllare|controlliamo) se)`),
    told: re(String.raw`(?:(?:lei |tu )?(?:scrive|scrivi|dice|dici|indica|segnala) che|secondo (?:lei|quanto (?:scrive|dice)))`),
    when: re('(?:se|quando|appena|non appena|qualora|purché)'),
    no: re("(?:non|mai|senza|né|nessun[oa]?|neanche|nemmeno)"),
    noGoods: re(String.raw`(?:e-?mails?|mails?|messaggi\p{L}*|rimbors[oi]|denaro|soldi|import[oi]|pagament[oi]|fattur[ae]|conferm[ae]|ricevut[ae] (?:fiscale|di)|letter[ae]|document[oi]|contratt[oi]|etichett[ae]|link|buon[oi]|codic[ei]|accredit[oi]|estratt[oi]|tecnic[oi]|collegh?[aei]|autista|corriere|aiuto|rispost[ae]|domand[ae]|sollecit[oi]|certificat[oi]|file|dati|rapport[oi]|reclam[oi]|richiest[ae]|res[oi]|bonific[oi]|indietro|restituit[oaie])`),
    another: re("(?:sostitu\\p{L}+|second[oa]|altr[oaie]|nuov[oaie]|ricambio|mancant[ei]|cambio)"),
  }
})()

// ── Dutch ──
const NL = ((): StandsWords => {
  const uw = '(?:uw|je|jouw|jullie|de|het|deze|dit|beide)'
  const was = '(?:is|zijn|werd|werden)'
  const way = '(?:onderweg|in transit|op weg)'
  const sent = '(?:verzonden|verstuurd|opgestuurd|weggestuurd|aan de (?:bezorger|vervoerder|koerier|post) (?:overgedragen|gegeven|overhandigd)|vertrokken|de deur uit)'
  const asked = String.raw`(?:[\p{L}-]*(?:aanvraag|aanvragen|verzoek|sollicitatie|lening|krediet|verlof|vakantie|declaratie|onkosten|klacht|offerte|registratie|inschrijving|claim|retour|terugbetaling|budget|reis|schademelding|dossier))`
  const contract = '(?:contract|abonnement|lidmaatschap|polis|verzekering|tarief|account)'
  const bill = '(?:[\\p{L}-]*factuur|facturen|rekening|bedrag|saldo|termijn|betaling|bijdrage)'
  return {
    says: {
      on_its_way: all(`${uw} <7> (?:is|zijn) <4> ${way}`, `(?:hij|ze|zij|het) (?:is|zijn) <3> ${way}`, `bestelling <4> is <3> ${way}`),
      sent: all(`${uw} <7> ${was} <6> ${sent}`, `(?:hij|ze|zij|het) ${was} <4> ${sent}`, `bestelling <4> ${was} <4> ${sent}`, `(?:hebben|heb) <8> ${sent}`, `(?:heeft|hebben) <3> ons magazijn <2> verlaten`),
      delivered: all(`${uw} <7> ${was} <6> (?:bezorgd|afgeleverd|geleverd|aangekomen)`, `(?:hij|ze|zij|het) ${was} <4> (?:bezorgd|afgeleverd|geleverd|aangekomen)`, `bestelling <4> ${was} <4> (?:bezorgd|afgeleverd|geleverd)`),
      not_sent: all(`${uw} <7> (?:wordt|worden) <3> (?:nu|momenteel|op dit moment|nog)? ?<3> (?:ingepakt|klaargemaakt|voorbereid|verwerkt|samengesteld)`, `${uw} <5> (?:is|ligt|liggen|staat) <2> nog <3> in ons magazijn`, `(?:we|wij|ik) (?:pakken|maken|bereiden) <2> ${uw} <5> (?:in|klaar|voor)`),
      unpaid: all(`${bill} <6> (?:is|staat|staan|zijn|blijft) <5> (?:open|openstaand|onbetaald|achterstallig|vervallen|verlopen)`, `(?:openstaande|onbetaalde|achterstallige|vervallen) (?:facturen|factuur|rekening|bedrag|saldo)`, '(?:gelieve|wilt u|wij verzoeken u|we verzoeken u) <8> (?:betalen|voldoen|over te maken|te betalen|te voldoen)'),
      refunded: all(`(?:we|wij|ik)? ?(?:hebben|heb) <8> (?:terugbetaald|teruggestort|gecrediteerd|vergoed|teruggeboekt)`, `(?:hebben|heb) <4> (?:terugbetaling|creditnota) <4> (?:gedaan|uitgevoerd|verwerkt|aangemaakt|in gang gezet)`, `(?:terugbetaling|geld|bedrag|aankoopbedrag) <6> ${was} <5> (?:terugbetaald|teruggestort|overgemaakt|uitgevoerd|verwerkt|teruggeboekt|gedaan|onderweg)`),
      not_back: all('(?:wachten|wacht) <3> (?:nog )?op <3> (?:retour|retourzending)'),
      running: all(`${contract} <4> (?:is|blijft|loopt) <4> (?:actief|geldig|van kracht|ongewijzigd|door|doorlopen)`, `${contract} <2> loopt <2> (?:nog|door|gewoon)`),
      approved: all(`${uw} <4> ${asked} <7> ${was} <4> (?:goedgekeurd|geaccepteerd|toegekend|akkoord|gehonoreerd|toegewezen)`, `(?:hebben|heb) <2> ${uw} <3> ${asked} <4> (?:goedgekeurd|geaccepteerd|toegekend|gehonoreerd)`),
      refused: all(`${uw} <4> ${asked} <7> ${was} <4> (?:afgewezen|geweigerd|afgekeurd)`, `(?:hebben|heb) <2> ${uw} <3> ${asked} <4> (?:afgewezen|geweigerd|afgekeurd)`),
      in_review: all(`${uw} <4> ${asked} <7> (?:wordt|worden) <4> (?:beoordeeld|bekeken|behandeld|onderzocht|gecontroleerd)`, `${uw} <4> ${asked} <7> (?:is|staat|zijn) <3> (?:in (?:behandeling|beoordeling)|nog open|in afwachting)`, `(?:we|wij|ik) (?:beoordelen|bekijken|behandelen|onderzoeken) <2> ${uw} <4> ${asked}`, `(?:we|wij|ik) (?:kijken|kijk) <2> naar ${uw} <4> ${asked}`),
      in_stock: all('(?:is|zijn|hebben) <7> (?:op voorraad|in voorraad)', '(?:is|zijn) <3> (?:weer|direct|meteen|onmiddellijk) <2> (?:leverbaar|beschikbaar|verkrijgbaar)'),
      sold_out: all('(?:is|zijn) <4> (?:uitverkocht)'),
    },
    nots: {
      not_sent: all(`${uw} <7> (?:is|zijn|werd|heeft) <3> (?:niet|nog niet) <4> (?:${sent}|onderweg|verlaten)`, `(?:hebben|heb) <6> nog niet <2> ${sent}`),
      unpaid: all(`(?:hebben|heb) <6> (?:geen|niet|nog niet|nog geen) <4> (?:betaling|geld|bedrag|overboeking)? ?<3> (?:ontvangen|binnengekregen) ?`, `(?:hebben|heb) <3> ${bill} <4> (?:niet|nog niet) <2> (?:ontvangen|binnengekregen)`, `(?:geen|nog geen) betaling <4> (?:ontvangen|binnengekomen)`, `${bill} <5> (?:is|zijn|werd) <4> (?:niet|nog niet) <2> (?:betaald|voldaan|ontvangen|binnen|binnengekomen)`),
      not_back: all('(?:retour|retourzending) <5> (?:is|werd) <3> (?:niet|nog niet) <3> (?:binnen|aangekomen|ontvangen|binnengekomen)', '(?:hebben|heb) <3> (?:retour|retourzending) <4> (?:niet|nog niet) <2> ontvangen', '(?:hebben|heb) <3> (?:retour|retourzending) <2> nog niet'),
      running: all(`${contract} <5> (?:is|werd) <3> niet <2> (?:opgezegd|beëindigd|geannuleerd|verlopen|stopgezet)`),
      refused: all(`${uw} <4> ${asked} <5> ${was} <2> niet <2> (?:goedgekeurd|geaccepteerd|toegekend|gehonoreerd)`, `(?:hebben|kunnen) <2> ${uw} <3> ${asked} <3> niet <2> (?:goedgekeurd|goedkeuren|accepteren|honoreren|toekennen)`),
      sold_out: all('(?:is|zijn|hebben) <7> (?:niet|niet meer|momenteel niet|geen \\p{L}+) <2> (?:op voorraad|leverbaar|verkrijgbaar|beschikbaar|in voorraad)'),
    },
    bare: {
      on_its_way: re(way), sent: re(sent), delivered: re('(?:bezorgd|afgeleverd|geleverd|aangekomen)'), not_sent: re('(?:nog (?:hier|in het magazijn)|wordt ingepakt)'), unpaid: re('(?:onbetaald|achterstallig|openstaand)'), refunded: re('(?:terugbetaald|teruggestort|gecrediteerd)'), running: re('(?:actief|loopt door|van kracht)'), approved: re('(?:goedgekeurd|goedkeuren|toegekend|akkoord)'), refused: re('(?:afgewezen|afwijzen|geweigerd)'), in_review: re('(?:in behandeling|in beoordeling)'), in_stock: re('(?:op voorraad|leverbaar|beschikbaar)'), sold_out: re('(?:uitverkocht)'),
    },
    not: re(String.raw`(?:als|indien|zodra|wanneer|binnen (?:\p{N}|een|twee|drie|enkele)|tot|tenzij|of|normaal|gewoonlijk|meestal|doorgaans|altijd|wordt <5> (?:verzonden|bezorgd|geleverd|verstuurd|terugbetaald)|worden <5> (?:verzonden|bezorgd|geleverd|verstuurd)|zal|zullen|zou|zouden|kan|kunnen|moet|moeten|mag|(?:controleren|nagaan|kijken|uitzoeken) of)`),
    told: re(String.raw`(?:(?:u|je|jij) (?:schrijft|zegt|meldt|geeft aan|vertelt)|volgens (?:u|jou))`),
    when: re('(?:als|indien|zodra|wanneer|mits|tenzij)'),
    no: re('(?:niet|nooit|geen|zonder|noch)'),
    noGoods: re(String.raw`(?:[\p{L}-]*(?:e-?mail|mail|bericht|terugbetaling|geld|bedrag|betaling|factuur|facturen|bevestiging|bon|brief|document|contract|label|link|voucher|code|creditnota|afschrift|monteur|collega|technicus|chauffeur|bezorger|hulp|antwoord|vraag|herinnering|certificaat|bestand|gegevens|rapport|klacht|verzoek|aanvraag|retour\p{L}*|terug\p{L}*)(?:en|s|'s|n)?)`),
    another: re('(?:vervang\\p{L}*|tweede|ander[e]?|nieuw[e]?|ontbrekende?|ruil\\p{L}*)'),
  }
})()

// ── Portuguese ──
const PT = ((): StandsWords => {
  const o = '(?:o|a|os|as|seu|sua|seus|suas|teu|tua|este|esta)'
  const esta = '(?:está|estão|encontra-se|vai|segue)'
  const foi = '(?:foi|foram|está|estão|já foi|tem sido)'
  const way = '(?:a caminho|em trânsito|em distribuição|em rota de entrega|em rota)'
  const sent = '(?:enviad[oa]s?|expedid[oa]s?|despachad[oa]s?|entregues? (?:à|ao) transportador\\p{L}*|postad[oa]s?)'
  const asked = '(?:pedido de (?:férias|reembolso|crédito|empréstimo|devolução|licença)|candidatura|solicitação|requerimento|empréstimo|crédito|férias|despesas|reembolso|reclamação|orçamento|inscrição|devolução|sinistro|processo|viagem|requisição)'
  const contract = '(?:contrato|assinatura|subscrição|adesão|apólice|seguro|plano|tarifa|conta)'
  const bill = '(?:faturas?|valor|montante|saldo|prestação|pagamento|quantia|boleto|conta)'
  return {
    says: {
      on_its_way: all(`${o} <7> ${esta} <4> ${way}`, `^(?:já )?(?:está|estão) ${way}`),
      sent: all(`${o} <7> ${foi} <4> ${sent}`, `(?:foi|foram) ${sent} <2> (?:em|no|na|ontem|hoje|segunda|terça|quarta|quinta|sexta)`, `(?:enviámos|enviamos|expedimos|despachámos|despachamos) <2> ${o} <4> (?:encomenda|pedido|candeeiro|luminária|artigo|produto|ontem|no dia|em|na)`, 'saiu <1> (?:do )?nosso armazém'),
      delivered: all(`${o} <7> (?:foi|foram|está|estão) <4> entregues?(?! (?:à|ao) transportador)`, `(?:foi|foram) entregues?(?! (?:à|ao) transportador)`, `${o} <6> chegou(?! (?:ao nosso|a nós|cá))`, `(?:recebeu|recebeste) <1> ${o} <2> (?:encomenda|pedido|candeeiro|artigo)`),
      not_sent: all(`${o} <7> (?:está|estão) <3> (?:em (?:preparação|processamento|separação)|a ser (?:preparad[oa]|embalad[oa]|processad[oa])|sendo (?:preparad[oa]|embalad[oa]|separad[oa])|à espera de (?:envio|expedição)|aguardando envio)`, `${o} <5> (?:ainda está|está ainda|continua) <2> (?:no nosso|em nosso) armazém`, `estamos (?:a preparar|preparando) <2> ${o}`),
      unpaid: all(`${bill} <6> (?:está|estão|continua|permanece|encontra-se|ficou) <4> (?:em aberto|por pagar|em atraso|vencid[oa]s?|pendentes?)`, `(?:faturas?|valor|saldo|montante) (?:em aberto|em atraso|em dívida|vencid[oa]|pendente)`, '(?:agradecemos|solicitamos|pedimos|por favor) <5> (?:pagamento|pague|liquide|efetue|regularize)'),
      refunded: all('(?:reembolsámos|reembolsamos|reembolsei|devolvemos|creditámos|creditamos) <4> (?:o|os|a|valor|montante|\\p{N}|euros)', '(?:efetuámos|efetuamos|emitimos|processámos|processamos|fizemos) <2> reembolso', `(?:reembolso|estorno|valor|dinheiro|montante) <6> ${foi} <3> (?:efetuad[oa]|emitid[oa]|processad[oa]|reembolsad[oa]|devolvid[oa]|creditad[oa]|transferid[oa]|feito|realizad[oa])`, '(?:foi|já foi) reembolsad[oa]'),
      not_back: all('(?:ainda estamos|continuamos|estamos ainda) <3> (?:à espera|aguardando|a aguardar) <3> devolução'),
      running: all(`${contract} <4> (?:está|continua|mantém-se|permanece) <3> (?:ativ[oa]|em vigor|válid[oa]|inalterad[oa])`),
      approved: all(`${o} <4> ${asked} <7> ${foi} <3> (?:aprovad[oa]s?|aceites?|aceit[oa]s?|concedid[oa]s?|autorizad[oa]s?|deferid[oa]s?)`, `(?:aprovámos|aprovamos|aceitámos|aceitamos|autorizámos|autorizamos) <2> ${o} <4> ${asked}`),
      refused: all(`${o} <4> ${asked} <7> ${foi} <3> (?:recusad[oa]s?|rejeitad[oa]s?|negad[oa]s?|indeferid[oa]s?)`, `(?:recusámos|recusamos|rejeitámos|rejeitamos) <2> ${o} <4> ${asked}`),
      in_review: all(`${o} <4> ${asked} <7> (?:está|estão|encontra-se) <3> (?:em (?:análise|apreciação|avaliação|revisão|processamento)|a ser (?:analisad[oa]|avaliad[oa]|apreciad[oa])|sendo (?:analisad[oa]|avaliad[oa])|pendente)`, `estamos (?:a analisar|a avaliar|analisando|avaliando) <2> ${o} <4> ${asked}`, `estamos <2> (?:a ver|vendo|a estudar|estudando) <2> ${o} <4> ${asked}`),
      in_stock: all('(?:está|estão|temos|há) <7> (?:em stock|em estoque|no armazém)', '(?:está|estão) <3> disponíve(?:l|is) <2> (?:de novo|novamente|imediatamente|para (?:envio|entrega) imediat[oa])', '(?:está|estão) <1> (?:novamente|de novo) disponíve(?:l|is)'),
      sold_out: all('(?:está|estão) <4> (?:esgotad[oa]s?|indisponíve(?:l|is))'),
    },
    nots: {
      not_sent: all(`${o} <7> não <3> (?:foi|foram|está|saiu) <3> ?(?:${sent}|a caminho|do nosso armazém)`, `(?:ainda não|não) (?:foi|foram) <2> ${sent}`, `ainda não (?:enviámos|enviamos|expedimos) <2> ${o}`),
      unpaid: all('(?:não|ainda não) (?:recebemos|registámos|registramos|recebi) <4> (?:pagamento|transferência|valor)', `${bill} <5> não <3> (?:foi|está|deu) <3> (?:pag[oa]|recebid[oa]|liquidad[oa]|entrada)`, '(?:nenhum|qualquer) pagamento <4> (?:recebido|registado|registrado)'),
      not_back: all('(?:não|ainda não) (?:recebemos|recebi) <3> devolução', 'devolução <4> não <3> (?:chegou|foi recebida|deu entrada)', 'ainda não (?:temos|tenho) <3> devolução'),
      running: all(`${contract} <4> não <2> (?:foi|está) <2> (?:cancelad[oa]|rescindid[oa]|terminad[oa]|encerrad[oa])`),
      refused: all(`${o} <4> ${asked} <5> não <2> (?:foi|foram) <2> (?:aprovad[oa]s?|aceites?|aceit[oa]s?|autorizad[oa]s?)`, `não (?:aprovámos|aprovamos|podemos (?:aprovar|aceitar|autorizar)) <2> ${o} <4> ${asked}`),
      sold_out: all('(?:não|já não) (?:está|estão|temos|há) <7> (?:em stock|em estoque|disponíve(?:l|is)|no armazém)'),
    },
    bare: {
      on_its_way: re(way), sent: re(sent), delivered: re('(?:entregues?|chegou)'), not_sent: re('(?:em preparação|ainda aqui)'), unpaid: re('(?:em atraso|por pagar|em aberto)'), refunded: re('(?:reembolsad[oa]s?|estornad[oa]s?)'), running: re('(?:ativ[oa]|em vigor)'), approved: re('(?:aprovad[oa]s?|aprovar|aceites?|aceitar|deferid[oa]s?)'), refused: re('(?:recusad[oa]s?|recusar|rejeitad[oa]s?|indeferid[oa]s?)'), in_review: re('(?:em análise|em avaliação)'), in_stock: re('(?:em stock|em estoque|disponíve(?:l|is))'), sold_out: re('(?:esgotad[oa]s?)'),
    },
    not: re(String.raw`(?:se|quando|assim que|logo que|dentro de|no prazo|em até|até que|a menos que|normalmente|geralmente|habitualmente|será|serão|seria|poderá|pode|podem|deve|devem|deverá|vai ser|vão ser|(?:verificar|confirmar) se)`),
    told: re(String.raw`(?:(?:escreve|diz|indica|menciona|refere|escreveu|disse) que|segundo (?:o senhor|a senhora|a sua mensagem|você))`),
    when: re('(?:se|quando|assim que|logo que|caso|desde que)'),
    no: re('(?:não|nunca|jamais|sem|nem|nenhuma?)'),
    noGoods: re(String.raw`(?:e-?mails?|mensage(?:m|ns)|reembolsos?|dinheiro|valor(?:es)?|montantes?|pagamentos?|faturas?|confirmaç(?:ão|ões)|recibos?|cartas?|documentos?|documentação|contratos?|etiquetas?|links?|vales?|códigos?|créditos?|extratos?|técnic[oa]s?|colegas?|motoristas?|ajuda|respostas?|perguntas?|lembretes?|certificados?|ficheiros?|arquivos?|dados|relatórios?|reclamaç(?:ão|ões)|solicitaç(?:ão|ões)|devoluç(?:ão|ões)|transferências?|de volta|devolvid[oa]s?)`),
    another: re('(?:substitu\\p{L}+|segund[oa]|outr[oa]s?|nov[oa]s?|troca|em falta)'),
  }
})()

// ── Polish ──
const PL = ((): StandsWords => {
  const twoja = String.raw`(?:pana|pani|państwa|twoja|twój|twoje|ta|ten|to)`
  const thing = String.raw`(?:paczk\p{L}*|przesyłk\p{L}*|zamówieni\p{L}*|lamp\p{L}*|towar\p{L}*|produkt\p{L}*|artykuł\p{L}*|dostaw\p{L}*)`
  const way = '(?:w drodze|w transporcie|w doręczeniu)'
  const sent = String.raw`(?:wysłan\p{L}+|nadan\p{L}+|wysłal[ió]\p{L}*|przekazan\p{L}+ (?:kurierowi|przewoźnikowi))`
  const was = String.raw`(?:został\p{L}*|jest|są|był\p{L}*)`
  const asked = String.raw`(?:wnios\p{L}+|prośb\p{L}+|podani\p{L}+|kredyt\p{L}*|pożyczk\p{L}+|urlop\p{L}*|wydatk\p{L}+|zwrot\p{L}* kosztów|reklamacj\p{L}+|ofert\p{L}+|rejestracj\p{L}+|zgłoszeni\p{L}+|rozliczeni\p{L}+|delegacj\p{L}+|szkod\p{L}+)`
  const contract = String.raw`(?:umow\p{L}+|subskrypcj\p{L}+|abonament\p{L}*|członkostw\p{L}+|polis\p{L}+|ubezpieczeni\p{L}+|taryf\p{L}+|kont\p{L}+)`
  const bill = String.raw`(?:faktur\p{L}+|kwot\p{L}+|sald\p{L}+|rat\p{L}+|płatnoś\p{L}+|należnoś\p{L}+|rachun\p{L}+|opłat\p{L}+)`
  return {
    says: {
      on_its_way: all(`(?:${twoja}|${thing}) <7> (?:jest|są) <4> ${way}`, `^(?:jest|są) (?:już )?${way}`),
      sent: all(`(?:${twoja}|${thing}) <7> ${was} <4> ${sent}`, `został\\p{L}* ${sent}`, `(?:wysłaliśmy|nadaliśmy|wysłałem|wysłałam) <5> ${thing}`, `${thing} <2> (?:wysłaliśmy|nadaliśmy)`, `opuścił\\p{L}* <1> nasz magazyn`),
      delivered: all(`(?:${twoja}|${thing}) <7> ${was} <4> (?:dostarczon\\p{L}+|doręczon\\p{L}+)`, `został\\p{L}* (?:dostarczon\\p{L}+|doręczon\\p{L}+)`, `(?:${twoja} <3> )?${thing} <4> (?:dotarł\\p{L}*|przyszł\\p{L}*)(?! do nas)`),
      not_sent: all(`(?:${twoja}|${thing}) <7> (?:jest|są) <4> (?:pakowan\\p{L}+|przygotowywan\\p{L}+|w przygotowaniu|kompletowan\\p{L}+|w realizacji)`, `(?:${twoja}|${thing}) <5> (?:jest|znajduje się|leży) <2> (?:jeszcze|nadal|wciąż) <2> w naszym magazynie`, `(?:pakujemy|przygotowujemy|kompletujemy) <4> ${thing}`),
      unpaid: all(`${bill} <6> (?:jest|są|pozostaje|pozostają) <4> (?:nieopłacon\\p{L}+|niezapłacon\\p{L}+|zaległ\\p{L}+|przeterminowan\\p{L}+|nieuregulowan\\p{L}+|otwart\\p{L}+|do zapłaty)`, `(?:nieopłacon\\p{L}+|niezapłacon\\p{L}+|zaległ\\p{L}+|przeterminowan\\p{L}+) ${bill}`, `(?:prosimy|proszę) <3> (?:zapłatę|opłacenie|uregulowanie|zapłacić|zapłacenie|uregulować|opłacić|dokonanie wpłaty)`),
      refunded: all('(?:zwróciliśmy|oddaliśmy|zwróciłem|zwróciłam) <5> (?:pieniądze|kwotę|środki|\\p{N}|należność|euro)', '(?:zleciliśmy|wykonaliśmy|zrealizowaliśmy|dokonaliśmy) <2> zwrot\\p{L}* <2> (?:pieniędzy|środków|kwoty|płatności)', `(?:zwrot (?:pieniędzy|środków|kwoty|płatności)|pieniądze|środki|kwota) <5> ${was} <3> (?:zwrócon\\p{L}+|zlecon\\p{L}+|wykonan\\p{L}+|zrealizowan\\p{L}+|przelan\\p{L}+|wysłan\\p{L}+|oddan\\p{L}+)`),
      not_back: all('(?:czekamy|oczekujemy) <3> (?:na )?<2> zwrot(?! pieniędzy| środków)'),
      running: all(`${contract} <4> (?:jest|pozostaje|nadal|wciąż|obowiązuje|trwa) ?<4> (?:aktywn\\p{L}+|ważn\\p{L}+|w mocy|bez zmian|obowiązuje|trwa)`),
      approved: all(`(?:${twoja} <4> )?${asked} <7> ${was} <3> (?:zatwierdzon\\p{L}+|zaakceptowan\\p{L}+|przyznan\\p{L}+|uznan\\p{L}+|przyjęt\\p{L}+|rozpatrzon\\p{L}+ pozytywnie)`, `(?:zatwierdziliśmy|zaakceptowaliśmy|przyznaliśmy|uznaliśmy) <4> ${asked}`),
      refused: all(`(?:${twoja} <4> )?${asked} <7> ${was} <3> (?:odrzucon\\p{L}+|rozpatrzon\\p{L}+ (?:negatywnie|odmownie))`, `(?:odrzuciliśmy|odmówiliśmy) <4> ${asked}`),
      in_review: all(`(?:${twoja} <4> )?${asked} <7> (?:jest|są) <4> (?:rozpatrywan\\p{L}+|w trakcie (?:rozpatrywania|weryfikacji|analizy)|sprawdzan\\p{L}+|weryfikowan\\p{L}+|analizowan\\p{L}+|w toku)`, `(?:rozpatrujemy|sprawdzamy|analizujemy|weryfikujemy) <4> ${asked}`),
      in_stock: all('(?:jest|są|mamy) <7> (?:w magazynie|na stanie|na magazynie)', '(?:jest|są) <2> (?:znowu|ponownie|znów|od ręki|natychmiast) <1> dostępn\\p{L}+', '(?:jest|są) <2> dostępn\\p{L}+ <2> (?:od ręki|natychmiast|ponownie|od zaraz)'),
      sold_out: all('(?:jest|są|został\\p{L}*) <4> (?:wyprzedan\\p{L}+|niedostępn\\p{L}+)', 'wyprzedał\\p{L}* się'),
    },
    nots: {
      not_sent: all(`(?:${twoja}|${thing}) <7> nie <3> (?:${was} <2> )?(?:${sent}|w drodze|opuścił\\p{L}*)`, `(?:jeszcze nie|nie) został\\p{L}* <2> ${sent}`, `(?:jeszcze )?nie (?:wysłaliśmy|nadaliśmy)`),
      unpaid: all('nie (?:otrzymaliśmy|odnotowaliśmy|dostaliśmy|zaksięgowaliśmy) <4> (?:płatności|wpłaty|przelewu|zapłaty|pieniędzy)', `${bill} <5> nie <2> ${was} <2> (?:zapłacon\\p{L}+|opłacon\\p{L}+|uregulowan\\p{L}+)`, `(?:płatność|wpłata) <4> nie <2> (?:dotarła|wpłynęła)`),
      not_back: all('nie (?:otrzymaliśmy|dostaliśmy) <3> zwrot\\p{L}*(?! pieniędzy| środków)', 'zwrot <3> nie <2> (?:dotarł|wpłynął)', 'nie mamy <3> zwrot\\p{L}*(?! pieniędzy| środków)'),
      running: all(`${contract} <4> nie <2> ${was} <2> (?:wypowiedzian\\p{L}+|rozwiązan\\p{L}+|anulowan\\p{L}+|zakończon\\p{L}+)`),
      refused: all(`(?:${twoja} <4> )?${asked} <5> nie <2> ${was} <2> (?:zatwierdzon\\p{L}+|zaakceptowan\\p{L}+|przyjęt\\p{L}+|uznan\\p{L}+|przyznan\\p{L}+)`, `nie (?:zatwierdziliśmy|zaakceptowaliśmy|możemy (?:zatwierdzić|zaakceptować|uznać|przyznać)) <4> ${asked}`),
      sold_out: all('(?:nie ma|nie mamy) <7> (?:w magazynie|na stanie|na magazynie)', '(?:nie jest|nie są) <2> (?:już )?<1> dostępn\\p{L}+'),
    },
    bare: {
      on_its_way: re(way), sent: re(sent), delivered: re('(?:dostarczon\\p{L}+|doręczon\\p{L}+|dotarł\\p{L}*)'), not_sent: re('(?:w przygotowaniu|jeszcze u nas)'), unpaid: re('(?:nieopłacon\\p{L}+|niezapłacon\\p{L}+|zaległ\\p{L}+)'), refunded: re('(?:zwrócon\\p{L}+|zwróciliśmy pieniądze)'), running: re('(?:aktywn\\p{L}+|w mocy)'), approved: re('(?:zatwierdzon\\p{L}+|zatwierdzić|zaakceptowan\\p{L}+|przyznan\\p{L}+)'), refused: re('(?:odrzucon\\p{L}+|odrzucić)'), in_review: re('(?:rozpatrywan\\p{L}+|w toku|w trakcie weryfikacji)'), in_stock: re('(?:w magazynie|na stanie|dostępn\\p{L}+)'), sold_out: re('(?:wyprzedan\\p{L}+|niedostępn\\p{L}+)'),
    },
    not: re(String.raw`(?:jeśli|jeżeli|gdy|kiedy|jak tylko|w ciągu|dopóki|chyba że|zazwyczaj|zwykle|zawsze|będzie|będą|może|mogą|musi|muszą|powinn\p{L}+|(?:sprawdzić|sprawdzamy|sprawdzę) <1> czy)`),
    told: re(String.raw`(?:(?:pisze|piszesz|mówi|mówisz|twierdzi|zgłasza)(?: pan| pani| państwo)?|według (?:pana|pani|państwa|ciebie))`),
    when: re('(?:jeśli|jeżeli|gdy|kiedy|jak tylko|o ile)'),
    no: re(String.raw`(?:nie|nigdy|bez|ani|żadn\p{L}+)`),
    noGoods: re(String.raw`(?:e-?mail\p{L}*|mail\p{L}*|wiadomoś\p{L}+|zwrot\p{L}*|pieni[ąę]\p{L}+|kwot\p{L}+|środk\p{L}+|płatnoś\p{L}+|faktur\p{L}+|potwierdzeni\p{L}+|paragon\p{L}*|list|listu|dokument\p{L}*|umow\p{L}+|etykiet\p{L}+|link\p{L}*|bon|bonu|kod\p{L}*|wyciąg\p{L}*|technik\p{L}*|kole[gż]\p{L}+|kierow\p{L}+|kurier|pomoc|odpowied\p{L}+|pytani\p{L}+|przypomnieni\p{L}+|zaświadczeni\p{L}+|plik\p{L}*|dane|raport\p{L}*|reklamacj\p{L}+|wnios\p{L}+|do nas|z powrotem)`),
    another: re(String.raw`(?:zamienn\p{L}+|drug\p{L}+|inn\p{L}+|now\p{L}+|brakując\p{L}+|wymian\p{L}+|zastępcz\p{L}+)`),
  }
})()

export const WORDS: readonly StandsWords[] = [EN, DE, FR, ES, IT, NL, PT, PL]
