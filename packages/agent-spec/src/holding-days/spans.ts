/** "Valid from 1 January 2027", "Gültig bis 31.12.2026", "For orders placed before 1 January": what a document says of the days on which it holds. */
import { type Fact, factsIn } from '../claims/facts.ts'
import { dayAt } from '../documents/age.ts'
import { comparable } from '../documents/fields.ts'

/** Who says it. `owner`: with the approval. `field`: a field of the document. `opening`: its first lines, for all of it. `words`: a sentence somewhere in it. */
export type HoldingBy = 'owner' | 'field' | 'opening' | 'words'
export interface HoldingSpan {
  /** The first day, as 2027-01-01. Null: nobody says one. */
  from: string | null
  /** The last day. Null: nobody says one. */
  until: string | null
  by: HoldingBy
}
export type NamedFields = Readonly<Record<string, readonly string[]>>

/** For all of a document. A sentence in the middle of it can speak of something else in it. */
const OF_ALL: ReadonlySet<HoldingBy> = new Set(['owner', 'field', 'opening'])
const isOn = ({ from, until }: HoldingSpan, day: string): boolean => (from === null || from <= day) && (until === null || day <= until)

/**
 * Whether the document has something that holds on this day. True as well when nobody says anything about days. "Since 2020 we take parcels back by post" says
 * nothing against the line at the top, and "orders until 31 December have 30 days" does.
 */
export function holdsOn(spans: readonly HoldingSpan[], day: string): boolean {
  if (spans.length === 0) return true
  const ofAll = spans.filter(({ by }) => OF_ALL.has(by))
  if (ofAll.length === 0) return spans.some((span) => isOn(span, day))
  return ofAll.some((span) => isOn(span, day)) || spans.some((span) => !OF_ALL.has(span.by) && span.until !== null && isOn(span, day))
}

/** What to say about a day on which it does not hold: of several, the one that is nearest. Null: it holds then, or nobody says anything. */
export function spanOutside(spans: readonly HoldingSpan[], day: string): HoldingSpan | null {
  if (holdsOn(spans, day)) return null
  const ofAll = spans.filter(({ by }) => OF_ALL.has(by))
  const far = ({ from, until }: HoldingSpan): number => Math.abs(Date.parse(from !== null && day < from ? from : until!) - Date.parse(day))
  return (ofAll.length > 0 ? ofAll : spans).filter((span) => !isOn(span, day)).reduce((best, span) => (far(span) < far(best) ? span : best))
}

// --- Fields ---------------------------------------------------------------------------------------------------------------------------------

const names = (...all: string[]): ReadonlySet<string> => new Set(all)
const FROM_FIELDS = names(
  'validfrom', 'validsince', 'validasof', 'effective', 'effectivefrom', 'effectivesince', 'effectiveasof', 'effectivedate', 'inforcefrom', 'inforcesince', 'inforceasof', 'inforce', 'entryintoforce', 'appliesfrom', 'applicablefrom',
  'gültigab', 'gueltigab', 'gültigvon', 'gueltigvon', 'gültigseit', 'giltab', 'giltseit', 'inkraftab', 'inkraftseit', 'inkrafttreten', 'wirksamab', 'gültigkeitsbeginn',
  'valableàpartirdu', 'valableapartirdu', 'valabledepuis', 'envigueurdepuis', 'envigueuràpartirdu', 'datedeffet', 'dateeffet', 'applicableàpartirdu',
  'válidodesde', 'validodesde', 'vigentedesde', 'envigordesde', 'válidoapartirde', 'fechadeentradaenvigor',
  'validodal', 'validitàdal', 'invigoredal', 'decorrenza', 'dataentratainvigore',
  'geldigvanaf', 'geldigsinds', 'ingangsdatum', 'vankrachtvanaf', 'geldtvanaf',
  'válidaapartirde', 'emvigordesde', 'emvigorapartirde', 'datadeentradaemvigor',
  'obowiązujeod', 'obowiazujeod', 'ważnyod', 'waznyod', 'ważneod', 'wżycieod',
)
const UNTIL_FIELDS = names(
  'validuntil', 'validtill', 'validto', 'validthrough', 'expires', 'expireson', 'expiry', 'expirydate', 'expirationdate', 'effectiveuntil', 'effectiveto', 'inforceuntil', 'appliesuntil',
  'gültigbis', 'gueltigbis', 'giltbis', 'inkraftbis', 'gültigkeitsende', 'läuftabam',
  'valablejusquau', 'envigueurjusquau', 'datedexpiration', 'válidohasta', 'validohasta', 'vigentehasta', 'fechadevencimiento', 'fechadecaducidad',
  'validofinoal', 'invigorefinoal', 'scadenza', 'geldigtot', 'geldigtotenmet', 'vervaldatum', 'válidoaté', 'validoate', 'válidaaté', 'datadevalidade',
  'ważnydo', 'waznydo', 'obowiązujedo', 'obowiazujedo', 'ważnedo',
)
/** "valid_from", "Valid From" and "validFrom" are one name. */
const plain = (name: string): string => comparable(name).replace(/[\s_.'’-]/gu, '')
const daysOf = (values: readonly string[], which: 'first' | 'last'): string[] => values.flatMap((value) => dayAt(value) ?? factsIn(value, { hasNames: false }).flatMap((fact) => dayOf(fact, which) ?? []))

/** What the fields of a document say, such as `valid from: 2027-01-01` in its head. */
export function spansOfFields(fields: NamedFields): HoldingSpan[] {
  const of = (known: ReadonlySet<string>, which: 'first' | 'last'): string[] => daysOf(Object.entries(fields).flatMap(([name, values]) => (known.has(plain(name)) ? values : [])), which).sort()
  const [from, until] = [of(FROM_FIELDS, 'first')[0] ?? null, of(UNTIL_FIELDS, 'last').at(-1) ?? null]
  return from === null && until === null ? [] : [{ from, until, by: 'field' }]
}

// --- Words ----------------------------------------------------------------------------------------------------------------------------------

const words = (text: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${text})(?![\\p{L}\\p{N}])`, 'iu')
/** Right before a day. A name of a weekday can stand in between. */
const before = (text: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${text})\\s?:?\\s?(?:(?:the|dem|den|der|le|el|il|lo|de|dia|día|dzień|dnia)\\s)?(?:\\p{L}{3,12},?\\s)?(?:(?:the|dem|den|der|le|el|il|de)\\s)?$`, 'iu')

/** That something holds. */
const HOLDS = words(
  [
    String.raw`valid(?:ity)?|effective|in force|in effect|into force|appl(?:y|ies|ied|icable)|binding|hold|holds|held|counts?`,
    String.raw`gültig\p{L}*|gilt|gelten|galt(?:en)?|geltend\p{L}*|in kraft|inkrafttreten|wirksam|anwendbar|anzuwenden`,
    String.raw`valables?|valides?|en vigueur|applicables?|appliquent?|s['’]appliqu\p{L}+`,
    String.raw`válid[oa]s?|vigentes?|en vigor|vigor|aplicables?|aplican?|se aplicar\p{L}+`,
    String.raw`valid[oaie]|in vigore|vigore|applicabil[ei]|si applican?o?|decorrenza`,
    String.raw`geldig\p{L}*|geldt|gelden|van kracht|van toepassing`,
    String.raw`em vigor|vigora\p{L}*|aplicáve(?:l|is)|aplicam?-se`,
    String.raw`obowiązuj\p{L}*|ważn[yaei]\p{L}*|w życie|stosuje się|stosuj\p{L}+`,
  ].join('|'),
)
/** What holds, where nobody writes the verb: "Prices from 1 January 2027". */
const TERMS = words(
  [
    String.raw`terms|conditions|price ?lists?|prices|pricing|rates|tariffs?|fees|policy|policies|rules|regulations?|guidelines?|handbook`,
    String.raw`agb|(?:\p{L}+)?bedingungen|(?:\p{L}+)?preise|(?:\p{L}+)?preisliste|(?:\p{L}+)?tarife?|(?:\p{L}+)?gebühren|(?:\p{L}+)?regeln|(?:\p{L}+)?regelung\p{L}*|(?:\p{L}+)?richtlinien?|(?:\p{L}+)?ordnung|konditionen|(?:\p{L}+)?frist(?:en)?`,
    String.raw`cgv|tarifs?|prix|règles|règlement|barème|condiciones|precios|tarifas|reglas|normas|reglamento|condizioni|prezzi|tariffe|regole|regolamento|listino`,
    String.raw`(?:\p{L}+)?voorwaarden|prijzen|prijslijst|tarieven|regels|beleid|reglement|condições|preços|tabela de preços|regras|regulamento|regulamin|warunki|cennik|ceny|taryf\p{L}*|zasady`,
  ].join('|'),
)
/** For what: "orders from 1 January 2027 on". */
const THINGS = words(
  [
    String.raw`orders?|purchases?|contracts?|bookings?|reservations?|trips?|claims|ordered|bought|purchased|booked|signed|placed|concluded`,
    String.raw`(?:\p{L}+)?bestellungen?|(?:\p{L}+)?käufe?|(?:\p{L}+)?kauf|(?:\p{L}+)?verträge?|(?:\p{L}+)?vertrag|(?:\p{L}+)?buchungen?|(?:\p{L}+)?reisen?|(?:\p{L}+)?aufträge?|bestellt\p{L}*|gekauft\p{L}*|gebucht\p{L}*|abgeschlossen\p{L}*`,
    String.raw`commandes?|achats?|contrats?|réservations?|voyages?|commandés?|pedidos?|compras?|contratos?|reservas?|viajes?|ordini|ordine|acquisti|acquisto|contratti|prenotazion[ei]|viaggi`,
    String.raw`bestellingen|bestelling|aankopen|contracten|overeenkomsten|boekingen|reizen|encomendas?|viagens|zamówie\p{L}+|zakup\p{L}*|um[oó]w\p{L}*|rezerwacj\p{L}*|podróż\p{L}*`,
  ].join('|'),
)
const FROM = before(
  [
    String.raw`from|as of|as from|since|on or after|(?:starting|beginning|commencing)(?: on| from)?|effective(?: as of| as from| from| on| date)?|with effect (?:from|as of|on)|in force on|into force on|entry into force`,
    String.raw`ab|seit|vom|von|mit wirkung (?:vom|zum|ab)|beginnend (?:am|mit)|inkrafttreten|gültigkeitsbeginn`,
    String.raw`à partir (?:du|de)|à compter (?:du|de)|dès|depuis|du|en vigueur (?:au|le)|date d['’]effet|date d['’]entrée en vigueur`,
    String.raw`a partir (?:del|de)|desde|con efectos? (?:del|desde|a partir del?)|en vigor el|del|fecha de entrada en vigor`,
    String.raw`dal|dall['’]|dalla|a partire dal|a decorrere dal|con decorrenza dal|con effetto dal|in vigore il|data di entrata in vigore|decorrenza`,
    String.raw`vanaf|sinds|met ingang van|ingaande|per|ingangsdatum|van`,
    String.raw`com efeitos? a partir de|a contar de|em vigor em|data de entrada em vigor`,
    String.raw`od|z dniem|począwszy od|w życie|data wejścia w życie`,
  ].join('|'),
)
/** "treten zum 1. Januar 2027 in Kraft": only beside a word that says that something holds. */
const ON = before(String.raw`on|zum|am|au|le|el|il|op|em|dnia|z`)
const UNTIL = before(String.raw`until|till|through|up to(?: and including)?|to|bis(?: zum| einschließlich| inklusive)?|jusqu['’]au|jusqu['’]à|au|hasta|al|fino al|sino al|al|tot(?: en met)?|t/m|até(?: ao?)?|a|do`)
const ENDS = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(?:expir(?:e|es|ed|y|y date)|end(?:s|ed)?|run(?:s)? out|ablauf|endet(?:e)?|läuft(?: \p{L}+){0,3}|außer kraft|prend fin|expire|vence|caduca|termina|scad(?:e|enza)|verloopt|eindigt|expira|wygasa|traci moc|zakończenie)(?:\s\p{L}+){0,2}\s?:?\s?(?:(?:on|am|zum|le|el|il|op|em|dnia|z dniem)\s)?$`,
  'iu',
)
const EARLIER = before(String.raw`before|prior to|earlier than|vor|avant|antes (?:del|de)|prima del|vóór|voor|przed`)
/** Between the two days of a stretch. */
const TO = /^\s?(?:[-–—]|to|until|till|through|bis(?: zum| einschließlich)?|au|jusqu['’]au|al|hasta(?: el)?|fino al|tot(?: en met)?|t\/m|a|até(?: ao?)?|do)\s?(?:(?:the|dem|den|le|el|il|dnia)\s)?$/iu
/** The day of the text that was there before. */
const OLD_ONE = words(String.raw`replaces?|replacing|supersedes?|superseding|ersetzt|ablösung|löst|abgelöst|remplace\p{L}*|sustituye\p{L}*|reemplaza\p{L}*|sostituisc\p{L}+|vervangt|substitui\p{L}*|zastępuj\p{L}*|previous version|last (?:version|updated?)|vorherige\p{L}*|alte fassung`)
/** A shop that is closed from 24 December on says nothing of its terms. */
const NO_TERMS = words(String.raw`closed|on holiday|out of office|geschlossen|betriebsferien|urlaub|fermée?s?|cerrad[oa]s?|chius[oaie]|gesloten|fechad[oa]s?|nieczynn\p{L}+|zamknięt\p{L}+|available|lieferbar|verfügbar|disponibles?|disponibil[ei]|beschikbaar|leverbaar|disponível|dostępn\p{L}+|in stock|on sale|im handel`)

const AROUND = 110
const SENTENCE_ENDS = /(?<!\b\p{N}{1,2})[.!?;](?=\s)|[。\n]/gu
/** The part of the sentence before this place. A day that was said before is over, and so is its part. */
function partBefore(text: string, from: number, at: number): { said: string; isStart: boolean } {
  const start = Math.max(from, at - AROUND)
  const said = text.slice(start, at)
  const ends = [...said.matchAll(SENTENCE_ENDS)].filter(({ index, 0: sign }) => said.slice(index + sign.length).trim() !== '').at(-1)
  return ends ? { said: said.slice(ends.index + 1), isStart: true } : { said, isStart: start === 0 || /\n\s*$/u.test(text.slice(0, start)) }
}
function partBehind(text: string, at: number, to: number): string {
  const said = text.slice(at, Math.min(to, at + AROUND))
  const ends = SENTENCE_ENDS.exec(said)
  SENTENCE_ENDS.lastIndex = 0
  return ends ? said.slice(0, ends.index) : said
}

/** A month is meant from its first day to its last one. Null: nobody says the year, or the calendar has no such day. */
function dayOf({ kind, readings, year }: Fact, which: 'first' | 'last', yearBeside?: string): string | null {
  const its = year ?? yearBeside
  if (kind !== 'date' || its === undefined) return null
  const days = readings.flatMap((reading) => {
    if (/^\d{2}$/u.test(reading)) return [which === 'first' ? `${its}-${reading}-01` : new Date(Date.UTC(Number(its), Number(reading), 0)).toISOString().slice(0, 10)]
    const day = `${its}-${reading}`
    const at = new Date(`${day}T00:00:00Z`)
    return Number.isNaN(at.getTime()) || !at.toISOString().startsWith(day) ? [] : [day]
  }).sort()
  // 01/02/2027 is a day in January to some, and in February to others: nothing is said against a day on which one of them holds
  return (which === 'first' ? days[0] : days.at(-1)) ?? null
}
const dayBefore = (day: string): string => new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

/** More days than that stand in a calendar or a list, and none of them says when the text holds. */
const MOST_DAYS = 60

/** In the order in which they stand there. `isSure`: a word says that something holds, and not only "From 1 January on …" */
function statementsIn(text: string): Array<{ from: string | null; until: string | null; start: number; isSure: boolean }> {
  const dates = factsIn(text, { hasNames: false }).filter(({ kind }) => kind === 'date')
  if (dates.length === 0 || dates.length > MOST_DAYS) return []
  const found: Array<{ from: string | null; until: string | null; start: number; isSure: boolean }> = []
  for (let at = 0; at < dates.length; at++) {
    const [fact, next, last] = [dates[at]!, dates[at + 1], dates[at - 1]]
    const { said, isStart } = partBefore(text, last?.end ?? 0, fact.start)
    const other = next && TO.test(text.slice(fact.end, next.start)) ? next : undefined
    const behind = partBehind(text, (other ?? fact).end, dates[at + (other ? 2 : 1)]?.start ?? text.length)
    if (OLD_ONE.test(said) || NO_TERMS.test(said) || NO_TERMS.test(behind)) {
      if (other) at++
      continue
    }
    const holds = HOLDS.test(said) || HOLDS.test(behind)
    const isSure = holds || TERMS.test(said) || THINGS.test(said)
    const starts = isStart && /^[\s*_#>(•–-]*$/u.test(said.replace(FROM, '').replace(UNTIL, '').replace(EARLIER, ''))
    if (other) {
      // "1 January to 30 June 2027": the year stands behind the second one
      const until = dayOf(other, 'last')
      const from = dayOf(fact, 'first') ?? (other.year === undefined ? null : dayOf(fact, 'first', fact.readings[0]! > other.readings[0]! ? String(Number(other.year) - 1) : other.year))
      if (isSure && (from !== null || until !== null)) found.push({ from, until, start: fact.start, isSure })
      at++
      continue
    }
    const ends = ENDS.test(said)
    if (!isSure && !starts && !ends) continue
    if (EARLIER.test(said)) {
      const day = dayOf(fact, 'first')
      if (day !== null) found.push({ from: null, until: dayBefore(day), start: fact.start, isSure })
    } else if (ends) {
      const day = dayOf(fact, 'last')
      if (day !== null) found.push({ from: null, until: day, start: fact.start, isSure: isSure || TERMS.test(behind) })
    } else if (FROM.test(said) || (holds && ON.test(said) && /kraft|force|vigueur|vigor|życie|wirksam/iu.test(said + behind))) {
      const day = dayOf(fact, 'first')
      if (day !== null) found.push({ from: day, until: null, start: fact.start, isSure })
    } else if (UNTIL.test(said)) {
      const day = dayOf(fact, 'last')
      if (day !== null) found.push({ from: null, until: day, start: fact.start, isSure })
    }
  }
  return found
}

/** So far a document speaks of itself. */
const OPENING = 1_500
/** `isOpening`: the text is the beginning of its document. */
export function spansOfText(text: string, { isOpening = false } = {}): HoldingSpan[] {
  return statementsIn(text).map(({ from, until, start, isSure }) => ({ from, until, by: isOpening && isSure && start < OPENING ? 'opening' : 'words' }))
}

/** What is known of a document that was found. `opening`: how it begins, its title in front. `shown`: what of it stands in the answer. */
export function spansOfDocument({ fields = {}, opening, shown = [] }: { fields?: NamedFields; opening: string; shown?: readonly string[] }): HoldingSpan[] {
  const all = [...spansOfFields(fields), ...spansOfText(opening.slice(0, 2 * OPENING), { isOpening: true }), ...shown.flatMap((text) => spansOfText(text))]
  const known = new Set<string>()
  return all.filter(({ from, until }) => {
    const key = `${from} ${until}`
    return !known.has(key) && known.add(key)
  }).slice(0, MOST_SPANS)
}
const MOST_SPANS = 20
