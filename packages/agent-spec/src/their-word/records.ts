/**
 * What a record of ours says about the same (`index.ts`): `payment_status: open`, `returned_at`, `delivery: { status: delivered }`, `open_amount: 0.00`, a list of
 * payments. Every system calls it as it likes, so this reads names and values in the languages of the packages, and says nothing where a word can mean two
 * things: a ticket that is "open" is no unpaid invoice. Pure.
 */
import type { TheirWordKind } from './index.ts'

/** `yes`: it says so too. `no`: it says something else. `underway`: what they have sent back is on its way, and not here yet. */
export type RecordSays = 'yes' | 'no' | 'underway'
export interface SaysOfRecord {
  kind: TheirWordKind
  says: RecordSays
  /** The field, as the system calls it: `delivery.status`. */
  field: string
  /** As it stands there. Empty: nothing stands in it. */
  value: string
  /** By what its record can be called: its numbers and ids, and those of the records around it. In small letters, and never the number of a customer, who can have many. */
  names: string[]
}
export interface ReadRecords {
  says: SaysOfRecord[]
  /** What stands in one record, so that the number of an order leads to its invoice. */
  together: string[][]
}
/** What one answer says. */
export interface RecordsInAnswer extends ReadRecords {
  /** The numbers of what holds a letter, such as a ticket. Each names the letter, and no order, unless a record has one of them too. */
  letters: string[][]
}
/** The numbers of all records, and of those letters that lead to one of them: the ticket with the number of its order. */
export const knownTogether = (together: readonly string[][], letters: readonly string[][]): string[][] => {
  const known = new Set(together.flat())
  return [...together, ...letters.filter((group) => group.some((name) => known.has(name)))]
}

export type Fields = Readonly<Record<string, unknown>>
export const isFields = (one: unknown): one is Fields => typeof one === 'object' && one !== null && !Array.isArray(one)
const DEEPEST = 10
const MOST_GROUPS = 5_000
const MOST_NAMES = 30
const MOST_SHOWN = 80

export const wordsOf = (name: string): string => name.replace(/[_./:-]+/gu, ' ').replace(/(?<=\p{Ll}|\p{N})(?=\p{Lu})/gu, ' ').trim().toLowerCase()
export const whole = (words: string): RegExp => new RegExp(String.raw`^(?:${words})$`, 'iu')
export const holds = (words: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${words})`, 'iu')

export const STATUS = holds(String.raw`(?:status|state|stage|progress|zustand|stand|statut|état|estado|stato|situação|stan)(?!\p{L})`)
const WHEN = String.raw`(?: (?:at|on|date|time|am|datum|le|el|il|op|em|dnia))?`

/** `yes`, `no`: what its value can say by itself. `here`: what it says only in a field or a record about this. `about`: the names of such fields and records. */
interface Reads {
  about: RegExp
  /** The number of such a record, where its name says nothing of it otherwise: `rma: RMA-7`. */
  number?: RegExp
  yes: RegExp
  no: RegExp
  yesHere: RegExp
  noHere: RegExp
  underway?: RegExp
  /** A field that is called as if it were so: `paid`, `delivered_at`. Something in it means that it is so, and nothing in it that it is not. */
  named: RegExp
  /** The list of it: `payments`, `returns`. */
  list?: RegExp
}

const PAID = String.raw`(?:fully |already )?(?:paid|settled)(?: in full)?|(?:voll(?:ständig)? )?(?:bezahlt|beglichen|ausgeglichen)|payée?|réglée?|soldée?|acquittée?|pagad[oa]|abonad[oa]|liquidad[oa]|pagat[oa]|saldat[oa]|betaald|voldaan|pag[oa]|quitad[oa]|zapłacon[aey]|opłacon[aey]|uregulowan[aey]`
const READS: Readonly<Record<Exclude<TheirWordKind, 'paid_twice'>, Reads>> = {
  paid: {
    about: holds('pay|paid|invoice|bill|dunning|reminder|rechnung|zahl|bezahl|mahn|factur|paiement|pago|pagam|fattur|factuur|betal|fatura|płat|faktur'),
    yes: whole(PAID),
    no: whole(String.raw`(?:un|not |not yet )paid|overdue|past due|outstanding|partial(?:ly)?(?: paid)?|part paid|awaiting payment|payment (?:due|pending|failed|open)|unbezahlt|nicht bezahlt|überfällig|teil(?:weise )?bezahlt|angemahnt|gemahnt|in mahnung|impayée?|en retard|non payée?|impagad[oa]|vencid[oa]|no pagad[oa]|non pagat[oa]|insolut[oa]|scadut[oa]|onbetaald|niet betaald|achterstallig|openstaand|em aberto|não pag[oa]|niezapłacon[aey]|nieopłacon[aey]|zaległ[aey]|przeterminowan[aey]`),
    yesHere: whole('complete[d]?|received|cleared|captured|succeeded|successful|booked|closed|done|ok|balanced|eingegangen|erhalten|verbucht|gebucht|erledigt|reçue?|encaissée?|recibid[oa]|completad[oa]|ricevut[oa]|incassat[oa]|ontvangen|verwerkt|recebid[oa]|otrzyman[aey]|zaksięgowan[aey]'),
    noHere: whole('open|pending|due|failed|declined|rejected|returned|reversed|bounced|none|missing|sent|issued|offen|ausstehend|fällig|fehlgeschlagen|abgelehnt|keine|ouverte?|en attente|due?|échouée?|pendiente|abiert[oa]|fallid[oa]|apert[oa]|in sospeso|open|mislukt|pendente|abert[oa]|otwart[aey]|oczekując[aey]'),
    named: whole(String.raw`(?:is |was |has (?:been )?)?(?:(?:fully )?paid|settled|payment received|payment|paid in full|bezahlt|beglichen|zahlungseingang|zahlung eingegangen|payée?|réglée?|pagad[oa]|pagat[oa]|betaald|pag[oa]|zapłacon[aey])(?: amount| sum| total)?${WHEN}|amount paid|(?:date )?paid date|payment (?:received|booked|settled)${WHEN}|date of payment|payment date|received payments?`),
    list: whole('(?:received |all |the )?(?:payments?|transactions|zahlungen|zahlungseingänge|paiements|règlements|pagos|pagamenti|betalingen|pagamentos|płatności|wpłaty)'),
  },
  sent_back: {
    about: holds('return|rma|rücksend|retour|rückgabe|devoluc|reso(?!l|u)|resi(?!d)|restituz|devoluç|zwrot'),
    number: whole('(?:rma|return|retoure|rücksendung|retour|devolución|reso|devolução|zwrot)(?: (?:id|no|nr|number|nummer|num|code))?'),
    yes: whole('returned|(?:return|goods|item) (?:received|returned|arrived)|received back|zurückgeschickt|zurückerhalten|retourniert|retournée?|renvoyée?|devuelt[oa]|restituit[oa]|geretourneerd|devolvid[oa]|zwrócon[aey]'),
    no: whole('not returned|return (?:expected|requested|announced|pending|open)|awaiting return|nicht zurückgeschickt|nicht retourniert'),
    yesHere: whole('received|arrived|accepted|inspected|checked(?: in)?|checked_in|complete[d]?|closed|processed|done|refunded|in stock|delivered|eingegangen|erhalten|angekommen|eingetroffen|geprüft|abgeschlossen|bearbeitet|reçue?|arrivée?|recibid[oa]|completad[oa]|llegado|ricevut[oa]|arrivat[oa]|completat[oa]|ontvangen|verwerkt|aangekomen|recebid[oa]|concluíd[oa]|otrzyman[aey]|przyjęt[aey]|zakończon[aey]'),
    noHere: whole('none|open|requested|announced|registered|expected|pending|created|authori[sz]ed|approved|awaiting|waiting|label (?:created|sent|printed)|not (?:received|arrived|sent|started)|missing|overdue|new|keine|offen|angemeldet|angefragt|erwartet|ausstehend|angelegt|genehmigt|nicht eingegangen|en attente|demandée?|attendue?|créée?|pendiente|solicitad[oa]|esperad[oa]|richiest[oa]|in attesa|attes[oa]|aangevraagd|verwacht|aangemeld|pendente|solicitad[oa]|oczekiwan[aey]|zgłoszon[aey]'),
    underway: whole('in transit|underway|under way|on (?:the|its) way|shipped|sent|dispatched|picked up|handed over|unterwegs|versendet|versandt|verschickt|abgeholt|aufgegeben|en route|expédiée?|en camino|enviad[oa]|in viaggio|spedit[oa]|onderweg|verzonden|a caminho|em trânsito|w drodze|wysłan[aey]|nadan[aey]'),
    named: whole(String.raw`(?:is |was |has (?:been )?)?(?:returned|sent back|received back|returned goods received|return (?:received|arrived|completed)|returns? received|goods received back|zurückgeschickt|zurückerhalten|rücksendung (?:erhalten|eingegangen)|retourniert|retoure (?:erhalten|eingegangen)|retournée?|retour reçu|devuelt[oa]|devolución recibida|restituit[oa]|reso ricevuto|geretourneerd|retour ontvangen|devolvid[oa]|zwrócon[aey])${WHEN}`),
    list: whole('(?:all |the )?(?:returns|rücksendungen|retouren|retours|devoluciones|resi|devoluções|zwroty)'),
  },
  not_arrived: {
    about: holds('deliver|ship|parcel|package|track|carrier|consignment|liefer|versand|paket|sendung|zustell|livrais|colis|expédit|envío|envio|entrega|paquete|spediz|consegn|pacco|pakket|bezorg|verzend|zending|encomenda|paczk|przesył|dostaw'),
    yes: whole('lost(?: in transit)?|undelivered|undeliverable|not (?:yet )?delivered|delivery failed|failed delivery|returned to sender|return to sender|delayed|stuck|verloren|nicht zugestellt|nicht geliefert|unzustellbar|zurück an absender|verspätet|perdue?|non livrée?|égarée?|perdid[oa]|no entregad[oa]|extraviad[oa]|pers[oa]|smarrit[oa]|non consegnat[oa]|kwijt|niet bezorgd|niet geleverd|não entregue|zagubion[aey]|niedostarczon[aey]'),
    no: whole('delivered(?: .{1,40})?|picked up by (?:the )?(?:customer|recipient)|zugestellt(?: .{1,40})?|ausgeliefert|livrée?|distribuée?|entregad[oa]|consegnat[oa]|recapitat[oa]|bezorgd|afgeleverd|entregue|dostarczon[aey]|doręczon[aey]'),
    yesHere: whole('in transit|on (?:the|its) way|out for delivery|underway|failed|processing|packed|preparing|pending|open|new|not (?:shipped|sent)|waiting|backorder(?:ed)?|unterwegs|in zustellung|in bearbeitung|gepackt|offen|ausstehend|nicht versandt|en route|en cours|en attente|en préparation|en camino|en tránsito|pendiente|in viaggio|in transito|in attesa|in preparazione|onderweg|in behandeling|a caminho|em trânsito|pendente|w drodze|w przygotowaniu|oczekując[aey]'),
    noHere: whole('arrived|received|complete[d]?|handed over|collected|picked up|signed|angekommen|geliefert|abgeholt|übergeben|arrivée?|reçue?|remise?|recibid[oa]|llegado|arrivat[oa]|ricevut[oa]|ritirat[oa]|geleverd|opgehaald|ontvangen|recebid[oa]|odebran[aey]'),
    named: whole(String.raw`(?:is |was |has (?:been )?)?(?:delivered|zugestellt|ausgeliefert|livrée?|entregad[oa]|consegnat[oa]|bezorgd|geleverd|entregue|dostarczon[aey]|signed by|received by|delivered to|proof of delivery|empfangen von|unterschrieben von)${WHEN}|date delivered|delivered date`),
  },
  ended: {
    about: holds('contract|subscription|membership|plan(?!t)|tariff|policy|insurance|order|vertrag|abo|mitglied|tarif|police|versicherung|bestell|auftrag|contrat|abonnement|adhésion|commande|suscripci|póliza|pedido|abbonament|polizza|ordine|lidmaat|bestelling|assinatura|subscri|encomenda|umow|zamówien'),
    yes: whole('cancel+ed|terminated|cancellation (?:received|booked|confirmed)|gekündigt|storniert|widerrufen|résiliée?|annulée?|cancelad[oa]|rescindid[oa]|anulad[oa]|disdett[oa]|annullat[oa]|cancellat[oa]|opgezegd|geannuleerd|beëindigd|wypowiedzian[aey]|anulowan[aey]|rozwiązan[aey]'),
    no: whole('not cancel+ed|nicht gekündigt|ungekündigt'),
    yesHere: whole('ended|expired|closed|inactive|stopped|beendet|abgelaufen|inaktiv|terminée?|expirée?|inactive?|terminad[oa]|vencid[oa]|inactiv[oa]|terminat[oa]|scadut[oa]|inattiv[oa]|gestopt|verlopen|inactief|encerrad[oa]|inativ[oa]|zakończon[aey]|nieaktywn[aey]'),
    noHere: whole('active|running|ongoing|live|renewed|current|valid|aktiv|laufend|ungekündigt|verlängert|active?|actif|en cours|renouvelée?|activ[oa]|vigente|attiv[oa]|in corso|actief|lopend|ativ[oa]|aktywn[aey]'),
    named: whole(String.raw`(?:is |was |has (?:been )?)?(?:cancel+ed|terminated|cancellation|termination|cancellation received|cancellation booked|notice received|gekündigt|kündigung|kündigung eingegangen|storniert|résiliée?|résiliation|annulée?|cancelad[oa]|cancelación|baja|disdett[oa]|disdetta|annullat[oa]|opgezegd|opzegging|geannuleerd|cancelamento|rescindid[oa]|wypowiedzian[aey]|wypowiedzenie|anulowan[aey])${WHEN}|date of (?:cancellation|termination)|(?:cancellation|termination) (?:date|received${WHEN}|effective${WHEN})`),
  },
}
/** It was never sent, so it has not arrived. */
export const PACKED = whole('(?:shipping )?label (?:created|printed|generated)|awaiting (?:shipment|shipping|fulfil+ment|pick ?up|dispatch|collection|stock)|ready (?:to ship|for (?:shipment|shipping|dispatch|pick ?up))|(?:not|not yet|never) (?:shipped|dispatched|sent|fulfilled)|un(?:fulfilled|shipped)|to be shipped|picking|picked|packing|packed|back ?order(?:ed)?|pre ?transit|in production|on hold|(?:in |im )?verpackung|(?:ge|ver)packt|versandbereit|versandfertig|(?:noch )?nicht (?:versandt|versendet|verschickt)|kommissionier(?:t|ung)|in produktion|en préparation|emballée?|non expédiée?|prête? à (?:être expédiée?|expédier)|en preparación|embalad[oa]|no enviad[oa]|in preparazione|imballat[oa]|non spedit[oa]|(?:nog )?niet verzonden|ingepakt|in voorbereiding|em preparação|não enviad[oa]|em separação|spakowan[aey]|niewysłan[aey]|nie wysłan[aey]|w przygotowaniu|skompletowan[aey]')
/** What is still to be paid: nothing of it means that it is paid. */
const OPEN_AMOUNT = whole(String.raw`(?:total |sum )?(?:open|outstanding|unpaid|remaining|amount|balance)(?: (?:amount|balance|due|sum|total|open|outstanding|to pay))+|(?:open|outstanding|due)(?: amount)?|amount (?:due|open|outstanding)|(?:offene[rs]? |rest)(?:betrag|summe|forderung|posten)|offen|noch offen|(?:montant |solde |reste )(?:dû|à payer|ouvert)|(?:importe |saldo |monto )(?:pendiente|abierto)|(?:importo |saldo )(?:aperto|residuo|dovuto)|openstaand(?: bedrag)?|(?:valor |saldo )(?:em aberto|pendente|devido)|(?:kwota |saldo )(?:do zapłaty|zaległa|pozostała)`)
/** A credit of a customer is a balance too, so only nothing says something. */
const BALANCE = whole('balance|account balance|saldo|kontostand|solde|current balance')

export const isNothing = (value: unknown): boolean => value === null || value === undefined || value === false || (typeof value === 'string' && /^(?:\s*|[-–—]|no|none|false|nein|non|nee|não|nie|n\/a|null|never|nie)$/iu.test(value)) || (Array.isArray(value) && value.length === 0)
export const numberOf = (value: unknown): number | null => {
  if (typeof value === 'number') return value
  if (typeof value !== 'string' || !/^\s*(?:\p{Sc}|[A-Z]{3})?\s*[+-]?\d[\d.,'’\s]*(?:\p{Sc}|[A-Z]{3})?\s*$/u.test(value)) return null
  // only whether it is nothing counts
  return /[1-9]/u.test(value) ? (/-\s*\d/u.test(value) ? -1 : 1) : 0
}
export const shown = (value: unknown): string => {
  if (isNothing(value) && typeof value !== 'boolean') return typeof value === 'string' ? value.trim() : ''
  const text = (Array.isArray(value) ? `${value.length}` : String(value)).trim()
  return text.length <= MOST_SHOWN ? text : `${text.slice(0, MOST_SHOWN - 1).toWellFormed()}…`
}
const isScalar = (value: unknown): boolean => value === null || typeof value !== 'object'

/** What one field of a record says. `around`: the names of the fields in which the record stands, and those beside it. */
export function ofField(kind: Exclude<TheirWordKind, 'paid_twice'>, name: string, value: unknown, around: string, beside: string, isNumbered: boolean): RecordSays | null {
  const { about, yes, no, yesHere, noHere, underway, named, list } = READS[kind]
  const key = wordsOf(name)
  const so = (isSo: boolean): RecordSays => (isSo === (kind !== 'not_arrived') ? 'yes' : 'no')
  if (Array.isArray(value)) return list?.test(key) ? (value.length === 0 ? 'no' : value.every((one) => isFields(one) && failed(one)) ? 'no' : kind === 'paid' ? 'yes' : null) : null
  if (!isScalar(value)) return null
  if (kind === 'paid') {
    const number = numberOf(value)
    if (number !== null && OPEN_AMOUNT.test(key)) return number > 0 ? 'no' : 'yes'
    if (number === 0 && BALANCE.test(key) && about.test(`${around} ${beside}`)) return 'yes'
  }
  const text = typeof value === 'string' ? wordsOf(value) : ''
  const isStatus = STATUS.test(key) || about.test(key) || named.test(key)
  // the kind of an order or of a letter is no state of it
  if (text !== '' && isStatus) {
    const isHere = about.test(key) || about.test(around) || isNumbered || (kind !== 'sent_back' && about.test(beside))
    if (yes.test(text) || (isHere && yesHere.test(text)) || (kind === 'not_arrived' && PACKED.test(text))) return 'yes'
    if (no.test(text) || (isHere && noHere.test(text))) return 'no'
    if (isHere && underway?.test(text)) return 'underway'
  }
  if (!named.test(key)) return null
  // `payment: card` says how, and not whether
  const number = numberOf(value)
  if (number === 0) return so(false)
  if (isNothing(value)) return so(false)
  return value === true || number !== null || /\d{4}-\d{2}-\d{2}|\d{1,2}[./]\d{1,2}[./]\d{2,4}/u.test(String(value)) || / (?:by|von|to)$/u.test(key) || /^(?:yes|ja|oui|sí|si|sì|sim|tak|true)$/iu.test(text) ? so(true) : null
}
const failed = (one: Fields): boolean => Object.entries(one).some(([name, value]) => STATUS.test(wordsOf(name)) && typeof value === 'string' && /^(?:failed|declined|rejected|reversed|returned|bounced|cancel+ed|refunded|fehlgeschlagen|abgelehnt|zurückgebucht)$/iu.test(wordsOf(value)))

const isName = (value: unknown): value is string | number =>
  typeof value === 'number' ? Number.isInteger(value) && value > 99 : typeof value === 'string' && value.length > 2 && value.length <= 80 && /\d/u.test(value) && !/[\s@]/u.test(value) && !/^\d{4}-\d{2}-\d{2}/u.test(value) && !/^[+-]?\d+[.,]\d{1,2}$/u.test(value)
/** What says who somebody is, where they live, or how much it is, and not which thing is meant. */
export const NO_THING = holds(String.raw`customer|client|kunde?n?(?!\p{L})|user|person|member(?!ship)|contact|company|firma|phone|telefon|mobile|mail|address|adresse|street|zip|plz|postcode|postal|city|iban|bic|amount|price|total|sum|betrag|preis|currency|quantity|menge|count|year|jahr|age`)
/** The numbers and ids that stand directly in these fields, in small letters. */
export const namesIn = (fields: Fields): string[] => Object.entries(fields).flatMap(([name, one]) => (isName(one) && !NO_THING.test(wordsOf(name)) ? [String(one).toLowerCase()] : []))
/** The same in all that stands in a value: in the input of an action. */
export const namesOf = (value: unknown, depth = DEEPEST): string[] =>
  typeof value !== 'object' || value === null || depth === 0 ? [] : [...(isFields(value) ? namesIn(value) : []), ...Object.values(value).flatMap((one) => namesOf(one, depth - 1))]
/** The numbers in a sentence: `R-2026-118`, `4711`. A day, a year and an amount are none. */
export const namesInWords = (text: string): string[] =>
  [...text.matchAll(/(?<![\p{L}\p{N}.,/-])(?=[\p{L}\p{N}/-]*\p{N})[\p{L}\p{N}]+(?:[-/][\p{L}\p{N}]+)*(?![\p{L}\p{N}]|[.,/-]\p{N})/gu)].flatMap(([one]) => (/^\d{1,3}$|^(?:19|20)\d{2}$|^\d{4}-\d{2}-\d{2}$|^\d{1,2}(?:st|nd|rd|th|er)$/iu.test(one) ? [] : [one.toLowerCase()]))

/** Two payments of the same amount within so many days are one too many. What is paid each month is none. */
const SAME_DAYS = 14
const DAY = 86_400_000
function timesPaid(all: readonly unknown[]): { says: RecordSays; count: number } | null {
  const paid = all.filter((one): one is Fields => isFields(one) && !failed(one)).map((one) => {
    const values = Object.entries(one)
    const day = values.map(([, value]) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(value) ? Date.parse(value) : NaN)).find((at) => !Number.isNaN(at))
    return { amount: values.find(([name, value]) => /amount|sum|total|betrag|summe|montant|importe|importo|bedrag|valor|kwota|value/iu.test(name) && isScalar(value))?.[1] ?? null, day: day ?? null }
  })
  if (paid.length === 1) return { says: 'no', count: 1 }
  const twice = paid.some((one, place) => paid.some((other, at) => at > place && String(one.amount) === String(other.amount) && (one.day === null || other.day === null || Math.abs(one.day - other.day) <= SAME_DAYS * DAY)))
  return twice ? { says: 'yes', count: paid.length } : null
}

/** What the records in the answer of a system say of these kinds. `skip`: a group of fields that is a letter, and no record. */
export function recordsIn(answer: unknown, kinds: readonly TheirWordKind[], skip: (fields: Fields) => boolean = () => false): RecordsInAnswer {
  const found: RecordsInAnswer = { says: [], together: [], letters: [] }
  const isLetter = (one: unknown): boolean => isFields(one) && skip(one)
  let left = MOST_GROUPS
  const walk = (value: unknown, path: readonly string[], near: readonly string[], names: readonly string[], depth: number): void => {
    if (depth === 0 || left-- <= 0) return
    // each of a list is a thing of its own, and belongs to the one in which the list stands
    if (Array.isArray(value)) return value.forEach((one) => walk(one, path, [], names, depth - 1))
    if (!isFields(value)) return
    const own = [...new Set([...namesIn(value), ...near])].slice(0, MOST_NAMES)
    if (skip(value)) return void found.letters.push(own)
    const all = [...new Set([...own, ...names])].slice(0, MOST_NAMES)
    if (own.length > 0) found[Object.values(value).some((one) => (Array.isArray(one) ? one.some(isLetter) : isLetter(one))) ? 'letters' : 'together'].push(own)
    const around = path.map(wordsOf).join(' ')
    const beside = Object.keys(value).map(wordsOf).join(' ')
    for (const kind of kinds) {
      if (kind === 'paid_twice') {
        const list = Object.entries(value).find(([name, one]) => READS.paid.list!.test(wordsOf(name)) && Array.isArray(one))
        const times = list ? timesPaid(list[1] as unknown[]) : null
        if (list && times) found.says.push({ kind, says: times.says, field: [...path, list[0]].join('.'), value: String(times.count), names: all })
        continue
      }
      const { number } = READS[kind]
      const isNumbered = number !== undefined && Object.entries(value).some(([name, one]) => isName(one) && number.test(wordsOf(name)))
      const says = Object.entries(value).flatMap(([name, one]) => {
        const said = ofField(kind, name, one, around, beside, isNumbered)
        return said === null ? [] : [{ said, name, value: one, isState: STATUS.test(wordsOf(name)) }]
      })
      // the state of a record counts before the day that stands beside it, and something before nothing
      const best = says.find(({ isState }) => isState) ?? says.find(({ value: one }) => !isNothing(one)) ?? says[0]
      if (best) found.says.push({ kind, says: best.said, field: [...path, best.name].join('.'), value: shown(best.value), names: all })
    }
    for (const [name, one] of Object.entries(value)) if (typeof one === 'object' && one !== null) walk(one, [...path, name].slice(-3), own, all, depth - 1)
  }
  walk(answer, [], [], [], DEEPEST)
  return found
}

/**
 * What all records say together of one kind. `named`: what is meant, by its numbers, the surest first: those of the action, those of the sentence, those
 * beside the letter. The first ones that a record knows count, and where nothing says it of these, nobody knows. Without any, all records have to say the same.
 */
export function togetherSay({ says, together }: ReadRecords, kind: TheirWordKind, named: ReadonlyArray<readonly string[]>): SaysOfRecord | null {
  const ofKind = says.filter((one) => one.kind === kind)
  if (ofKind.length === 0) return null
  for (const these of named) {
    const names = new Set(these)
    const known = together.filter((group) => group.some((name) => names.has(name)))
    if (known.length === 0) continue
    const direct = ofKind.filter((one) => one.names.some((name) => names.has(name)))
    const beside = new Set(known.flat())
    return same(direct.length > 0 ? direct : ofKind.filter((one) => one.names.some((name) => beside.has(name))))
  }
  return same(ofKind)
}
const same = (all: readonly SaysOfRecord[]): SaysOfRecord | null => (all.length > 0 && all.every(({ says }) => says === all[0]!.says) ? all[0]! : null)

/** How people say in a sentence that it is so, whoever has done it: "she has paid", "ela pagou". */
const DONE: Readonly<Record<TheirWordKind, RegExp>> = {
  paid: holds(String.raw`(?:${PAID}|transferred|überwiesen|gezahlt|pagó|pagaron|pagou|pagaram|zapłacił\p{L}*|opłacił\p{L}*|viré|overgemaakt|(?:payment|money|zahlung|geld|paiement|pago|pagamento|betaling|płatność) (?:\p{L}+ ){0,3}?(?:arrived|received|here|in|eingegangen|da|erhalten|arrivé|reçu|llegado|recibido|arrivato|ricevuto|binnen|ontvangen|chegou|recebido|dotarła))(?!\p{L})`),
  paid_twice: holds(String.raw`(?:twice|double|duplicate|doppelt|zweimal|deux fois|en double|dos veces|duplicado|due volte|doppio|dubbel|twee keer|duas vezes|dwa razy|podwójnie)(?!\p{L})`),
  sent_back: holds(String.raw`(?:returned|(?:sent|came|come|is|are|was|were|got) (?:\p{L}+ ){0,2}?back|back (?:here|with us|in)|return (?:\p{L}+ ){0,3}?(?:arrived|received|here|in)|zurück\p{L}*|retourniert|(?:rücksendung|retoure) (?:\p{L}+ ){0,3}?(?:da|eingegangen|erhalten|angekommen)|retournée?|renvoyée?|devuelt[oa]|devolvió|restituit[oa]|rispedit[oa]|reso arrivato|geretourneerd|teruggestuurd|retour (?:\p{L}+ ){0,2}?(?:binnen|ontvangen)|devolvid[oa]|devolveu|zwrócon[aey]|zwrócił\p{L}*|odesłał\p{L}*)(?!\p{L})`),
  not_arrived: holds(String.raw`(?:lost|missing|never (?:arrived|came)|(?:not|n['’]t) (?:arrived?|delivered)|verloren\p{L}*|(?:nicht|nie) (?:angekommen|zugestellt|geliefert)|perdue?|(?:jamais|pas) (?:arrivée?|livrée?)|perdid[oa]|no (?:llegó|ha llegado)|nunca llegó|pers[oa]|non è (?:mai )?arrivat[oa]|kwijt|(?:niet|nooit) (?:aangekomen|bezorgd)|(?:não|nunca) chegou|zaginęł[aoy]|nie dotarł\p{L}*)(?!\p{L})`),
  ended: holds(String.raw`(?:cancel+ed|terminated|gekündigt|storniert|résiliée?|annulée?|cancelad[oa]|canceló|rescindid[oa]|disdett[oa]|annullat[oa]|opgezegd|geannuleerd|cancelou|wypowiedzian[aey]|wypowiedział\p{L}*|anulowan[aey])(?!\p{L})`),
}
export const isDoneIn = (sentence: string, kind: TheirWordKind): boolean => DONE[kind].test(sentence)
/** Where in it that stands. Below 0: nowhere. */
export const doneAt = (sentence: string, kind: TheirWordKind): number => sentence.search(DONE[kind])
