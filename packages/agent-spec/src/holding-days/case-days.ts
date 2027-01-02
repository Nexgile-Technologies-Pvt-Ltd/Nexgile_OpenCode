/** Of which day the thing is that a case is about: `ordered_at` in the record of an order, "I bought it on 28 December" in a letter. */
import { type Fact, factsIn } from '../claims/facts.ts'
import { dayAt } from '../documents/age.ts'

export type CaseDayKind = 'order' | 'purchase' | 'contract' | 'booking' | 'trip' | 'expense' | 'damage'
export interface CaseDay {
  kind: CaseDayKind
  /** As 2026-12-28. */
  day: string
  /** The numbers and the signs of the record in which it stands: whoever does something with one of them means this one. Empty in a letter. */
  ids: string[]
  by: 'system' | 'text'
}

// --- Records --------------------------------------------------------------------------------------------------------------------------------

/** The parts of a name, without the signs of other languages: "orderedAt", "Bestelldatum" and "data_zamówienia". */
const partsOf = (name: string): string[] =>
  name.replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, '$1 $2').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ł', 'l').replaceAll('Ł', 'l').replaceAll('ß', 'ss').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((part) => part !== '')

/** What a thing is called in a name, in the languages in which companies name their columns. */
const NAMES: ReadonlyArray<readonly [CaseDayKind, RegExp]> = [
  ['order', /^(?:orders?|ordered|bestell(?:ung|t|ungs)?|auftrags?|commandes?|commandee?|pedidos?|ordine|ordini|bestelling|besteld|encomendas?|zamowieni[ae])$/u],
  ['purchase', /^(?:purchases?|purchased|buy|bought|sale|sold|kaufs?|gekauft|verkaufs?|achats?|achetee?|compras?|comprado|acquisto|acquistato|aankoop|gekocht|zakupu?|kupiono)$/u],
  ['contract', /^(?:contracts?|agreement|signed|signature|vertrags?|abschluss|vertragsabschluss|vertragsbeginn|contrats?|contratos?|contratto|overeenkomst|umow[ay])$/u],
  ['booking', /^(?:bookings?|booked|reservations?|reserved|buchungs?|gebucht|reserve|reservas?|prenotazione|boeking|geboekt|rezerwacj[ai])$/u],
  ['trip', /^(?:trips?|travel|travell?ed|journey|reise|voyage|viaje|viaggio|reis|viagem|podrozy?)$/u],
  ['expense', /^(?:expenses?|spent|incurred|receipt|belegs?|ausgabe|depense|gasto|spesa|uitgave|despesa|wydatku?)$/u],
  ['damage', /^(?:damages?|damaged|incident|accident|loss|schadens?|unfalls?|sinistre|siniestro|sinistro|schade|szkod[ay])$/u],
]
/** "Bestelldatum" and "Kaufdatum" are one word. */
const IN_ONE_WORD: ReadonlyArray<readonly [CaseDayKind, RegExp]> = [
  ['order', /^(?:bestell|auftrags|bestel|order)(?:datum|tag|date|zeit)$/u], ['purchase', /^(?:kauf|einkaufs|verkaufs|aankoop|purchase|sale)(?:datum|tag|date)$/u], ['contract', /^(?:vertrags|contract|abschluss)(?:datum|date)$/u],
  ['booking', /^(?:buchungs|boekings|booking)(?:datum|tag|date)$/u], ['trip', /^(?:reise|reis|travel)(?:datum|tag|date)$/u], ['expense', /^(?:beleg|ausgaben|expense|receipt)(?:datum|date)$/u], ['damage', /^(?:schaden(?:s)?|unfall|schade)(?:datum|tag|date)$/u],
]
/** In SAP: the day of the document of a sale, of the order of the customer, and of the document of a purchase. */
const IN_SAP: Readonly<Record<string, CaseDayKind>> = { audat: 'order', bstdk: 'order', bedat: 'purchase' }
/** That a part of a name speaks of a day. */
const IS_DAY = /^(?:at|on|date|day|datum|tag|am|time|timestamp|created|placed|made|started|begin|beginn|start|fecha|data|jour|dia|dzien|le|el)$/u
/** Another day of the same thing: when it is delivered, paid or over. */
const ANOTHER = /^(?:deliver\w*|delivery|ship\w*|arriv\w*|due|pay\w*|paid|update\w*|change\w*|modif\w*|cancel\w*|cancell?ation|end\w*|expir\w*|until|plan\w*|next|last|return\w*|receiv\w*|deadline|expect\w*|clos\w*|import\w*|sync\w*|approv\w*|confirm\w*|process\w*|invoice\w*|refund\w*|review\w*|report\w*|liefer\w*|geliefert|livree?|entregad[oa]|consegnat[oa]|geleverd|entregue|dostarczon[oaey]|versand\w*|faellig\w*|fallig\w*|bezahl\w*|zahl\w*|geaendert|geandert|aenderung\w*|ende|storno\w*|ruck\w*|rueck\w*|rechnung\w*|bis|livraison|paiement|fin|echeance|retour|entrega|pago|vencimiento|devolucion|consegna|pagamento|scadenza|reso|levering|betaling|einde|pagamento|vencimento|dostaw\w*|platnosc\w*|zwrot\w*)$/u
/** When a record was made, where nothing else is said. */
const MADE = /^(?:date|day|datum|fecha|data|jour|created|created at|created on|creation date|made at|placed at|placed on|placed|erstellt am|erstellt|angelegt am|angelegt|created date|date created)$/u
/** Such as `4711` or `SO-2026/17`, and no words about it. */
const NUMBER_OF_IT = /^(?=\S*\d)\S{1,40}$/u
const ID = /(?:^|\s)(?:id|ids|number|no|nr|num|key|code|nummer|numero|numer|ref|reference)$/u

const kindOfName = (name: string): CaseDayKind | null => {
  const parts = partsOf(name)
  if (parts.length === 0 || parts.some((part) => ANOTHER.test(part))) return null
  const whole = parts.join('')
  const one = IN_SAP[whole] ?? IN_ONE_WORD.find(([, pattern]) => pattern.test(whole) || parts.some((part) => pattern.test(part)))?.[0]
  if (one !== undefined) return one
  const thing = NAMES.find(([, pattern]) => parts.some((part) => pattern.test(part)))
  // "ordered" alone is a day when a day stands in it, and "order" alone is the order
  return thing && (parts.some((part) => IS_DAY.test(part)) || (parts.length === 1 && /(?:ed|bought|sold|spent|t)$/u.test(parts[0]!))) ? thing[0] : null
}
/** What a record is, by what its read or its list is called: "orders", "find-order", "sales_orders". */
const kindOfRecord = (name: string): CaseDayKind | null => {
  const parts = partsOf(name)
  return NAMES.find(([, pattern]) => parts.some((part) => pattern.test(part)))?.[0] ?? null
}

const MOST_RECORDS = 500
/** `of`: what the answer is about, such as the object of the read. `dayOfMoment`: on which day a moment with a zone is there. */
export function caseDaysIn(value: unknown, { of = null, dayOfMoment = (moment) => dayAt(moment) }: { of?: string | null; dayOfMoment?: (moment: string) => string | null } = {}): CaseDay[] {
  const found: CaseDay[] = []
  let records = 0
  const dayOf = (one: unknown): string | null => {
    if (typeof one !== 'string' || one.length > 40) return null
    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}.*(?:Z|[+-]\d{2}:?\d{2})$/iu.test(one.trim())) return dayOfMoment(one.trim())
    // SAP writes 20261228
    const packed = /^(\d{4})(\d{2})(\d{2})$/u.exec(one.trim())
    return dayAt(packed ? packed.slice(1).join('-') : one) ?? null
  }
  const look = (one: unknown, name: string | null): void => {
    if (records > MOST_RECORDS) return
    if (Array.isArray(one)) return one.forEach((each) => look(each, name))
    if (typeof one !== 'object' || one === null) return
    records++
    const fields = Object.entries(one)
    const ids = fields.flatMap(([field, its]) => {
      if (typeof its !== 'string' && typeof its !== 'number') return []
      const said = String(its).trim()
      // "order": "4711"
      return said !== '' && (ID.test(partsOf(field).join(' ')) || (kindOfRecord(field) !== null && NUMBER_OF_IT.test(said) && dayOf(its) === null)) ? [said] : []
    })
    const own = fields.flatMap(([field, its]) => {
      const [kind, day] = [kindOfName(field), dayOf(its)]
      return kind !== null && day !== null ? [{ kind, day, ids, by: 'system' as const }] : []
    })
    if (own.length === 0 && name !== null) {
      const kind = kindOfRecord(name)
      const made = kind === null ? undefined : fields.find(([field, its]) => MADE.test(partsOf(field).join(' ')) && dayOf(its) !== null)
      if (made) own.push({ kind: kind!, day: dayOf(made[1])!, ids, by: 'system' })
    }
    found.push(...own)
    for (const [field, its] of fields) look(its, kindOfRecord(field) === null ? null : field)
  }
  look(value, of)
  return found
}

// --- Letters --------------------------------------------------------------------------------------------------------------------------------

const word = (text: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${text})(?![\\p{L}\\p{N}])`, 'giu')
const IN_TEXT: ReadonlyArray<readonly [CaseDayKind, RegExp]> = [
  ['order', word(String.raw`order|ordered|bestellung|bestellt(?:e|en)?|auftrag|commande|commandé(?:e|s|es)?|pedido|pedí|pedimos|encargu?é|ordine|ordinat[oaie]|bestelling|besteld(?:e|en)?|encomenda|encomendei|encomendámos|zamówieni[ea]|zamówił[ae]m|zamówiliśmy`)],
  ['purchase', word(String.raw`purchased?|bought|kauf|gekauft(?:e|en)?|kaufte(?:n)?|erworben|achat|acheté(?:e|s|es)?|compra|compré|compramos|comprado|acquisto|acquistat[oaie]|comprat[oaie]|aankoop|gekocht|kocht(?:en)?|comprei|comprámos|kupił[ae]m|kupiliśmy|zakup(?:u|em)?`)],
  ['contract', word(String.raw`contract|agreement|signed|vertrag|unterschrieben|abgeschlossen|contrat|signé(?:e|s)?|contrato|firmé|firmamos|contratto|firmat[oa]|overeenkomst|getekend|assinei|assinámos|umow[aęy]|podpisał[ae]m`)],
  ['booking', word(String.raw`booking|booked|reservation|reserved|buchung|gebucht(?:e|en)?|reservierung|reserviert|réservation|réservé(?:e|s|es)?|reserva|reservé|reservamos|prenotazione|prenotat[oaie]|boeking|geboekt|reservering|reservei|rezerwacj[aęi]|zarezerwował[ae]m`)],
]
/** What came on that day, or will. */
const CAME = word(String.raw`arrived?|arrives|came|come|delivered|delivery|deliver|received|got|sent|shipped|paid|returned|will|until|by|invoice|geliefert|lieferung|lieferdatum|angekommen|kam|erhalten|bekommen|verschickt|bezahlt|zurückgeschickt|rechnung|bis|arrivée?|livrée?|livraison|reçue?|envoyée?|payée?|jusqu|llegó|entreg\p{L}+|recib\p{L}+|envi\p{L}+|pag\p{L}+|hasta|arrivat\p{L}|consegn\p{L}+|ricevut\p{L}|spedit\p{L}|geleverd|ontvangen|levering|betaald|tot|cheg\p{L}+|receb\p{L}+|dotar\p{L}+|otrzyma\p{L}+|dostar\p{L}+|zapłac\p{L}+|do`)
/** "The order was delivered on 3 January": in German, what was done stands behind the day. */
const WAS = word(String.raw`was|were|is|has|have been|wurden?|ist|sind|wird|est|sont|été|fue|ha sido|è|werd|foi|został[ao]?`)
const AROUND = 90
/** Nobody asks about something that is older. */
const MOST_YEARS = 10

const lastIn = (text: string): { kind: CaseDayKind; at: number; end: number } | null => IN_TEXT.flatMap(([kind, pattern]) => [...text.matchAll(pattern)].map(({ index, 0: said }) => ({ kind, at: index, end: index + said.length }))).sort((a, b) => a.at - b.at).at(-1) ?? null
const firstIn = (text: string): { kind: CaseDayKind; at: number } | null => IN_TEXT.flatMap(([kind, pattern]) => [...text.matchAll(pattern)].map(({ index }) => ({ kind, at: index }))).sort((a, b) => a.at - b.at)[0] ?? null

/** The last day of this name that was there when it was written. Of two readings the later one, which says less against new terms. */
function dayOf({ readings, year }: Fact, writtenOn: string): string | null {
  const days = readings.flatMap((reading) => {
    if (!/^\d{2}-\d{2}$/u.test(reading)) return []
    const its = year ?? (`${writtenOn.slice(0, 4)}-${reading}` <= writtenOn ? writtenOn.slice(0, 4) : String(Number(writtenOn.slice(0, 4)) - 1))
    const day = dayAt(`${its}-${reading}`)
    return day !== null && day <= writtenOn && Number(writtenOn.slice(0, 4)) - Number(its) <= MOST_YEARS ? [day] : []
  })
  return days.sort().at(-1) ?? null
}

/** "I ordered a lamp on 28 December", "meine Bestellung vom 28.12.", "am 28. Dezember bestellt". `writtenOn`: the day of the letter. */
export function caseDaysOfText(text: string, writtenOn: string): CaseDay[] {
  const dates = factsIn(text, { hasNames: false }).filter(({ kind }) => kind === 'date')
  return dates.flatMap((fact, at): CaseDay[] => {
    const before = text.slice(Math.max(dates[at - 1]?.end ?? 0, fact.start - AROUND), fact.start).split(/[!?;\n]|(?<!\b\p{N}{1,2})\.(?=\s)/u).at(-1)!
    const behind = text.slice(fact.end, Math.min(dates[at + 1]?.start ?? text.length, fact.end + AROUND)).replace(/^\./u, '').split(/[!?;,\n]|\.(?=\s|$)|\s(?:and|but|und|aber|et|mais|y|pero|e|ma|en|maar|mas|i|ale)\s/u)[0]!
    const named = lastIn(before)
    // the word that stands nearer says what was on that day: "the order came on 3 January"
    const came = [...before.matchAll(CAME)].at(-1)
    const first = firstIn(behind)
    const isOther = named && ((came && came.index > named.at) || ([...before.slice(named.end).matchAll(WAS)].length > 0 && [...behind.matchAll(CAME)].length > 0))
    const kind = named && !isOther ? named.kind : !named && !came && first && ![...behind.slice(0, first.at).matchAll(CAME)].length ? first.kind : null
    const day = kind === null ? null : dayOf(fact, writtenOn)
    return day === null ? [] : [{ kind: kind!, day, ids: [], by: 'text' }]
  })
}
