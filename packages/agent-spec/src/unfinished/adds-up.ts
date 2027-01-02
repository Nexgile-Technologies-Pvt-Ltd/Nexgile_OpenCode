/**
 * What a text works out, and what comes out of it: "3 × 49.90 EUR, that is 139.70 EUR", "19 % VAT on 200.00 EUR: 36.00 EUR", a total that its lines do not
 * make, and "Tuesday, 8 January 2027", which is a Friday. A model does that in its head. This works it out again, and says nothing where the text can be read
 * so that it is right: whoever rounds, adds shipping or takes a tax out of an amount has made no mistake.
 */
import { type Fact, factsIn } from '../claims/facts.ts'
import { isWeekday, weekdayAt } from '../claims/said-in-words.ts'
import type { Stretch } from '../claims/sentences.ts'

export interface WorkedOut extends Stretch {
  kind: 'sum' | 'weekday'
  /** Without the signs of a table. */
  written: string
  /** What comes out, in the way of the text: `149.70`, `149,70`, `25 %`. Of a day its number, from 1 for Monday on. Null: the total is wrong, and nobody can say which line is. */
  is: string | null
}

// ── numbers ─────────────────────────────────────────────────────────────────

interface Value extends Stretch {
  /** "1.500" is 1500 to some and 1.5 to others. */
  readings: ReadonlyArray<{ value: number; places: number }>
  written: string
  currency: string | null
  isShare: boolean
}

const CURRENCIES: ReadonlyArray<readonly [name: string, written: string]> = [
  ['EUR', 'eur|euros?|€'], ['USD', 'us\\$|usd|\\$|dollars?'], ['GBP', 'gbp|£|pounds?|pfund'], ['CHF', 'chf|sfr\\.?|franken'], ['PLN', 'pln|zł'], ['SEK', 'sek'], ['DKK', 'dkk'], ['NOK', 'nok'], ['CZK', 'czk|kč'], ['JPY', 'jpy|¥'], ['INR', 'inr|₹'],
]
const ANY_CURRENCY = CURRENCIES.map(([, written]) => written).join('|')
const currencyOf = (written: string | undefined): string | null => (written === undefined ? null : (CURRENCIES.find(([, all]) => new RegExp(`^(?:${all})$`, 'iu').test(written))?.[0] ?? null))
const DIGITS = "\\d{1,3}(?:[.,'’\\u00a0\\u202f ]\\d{3})+(?!\\d)(?:[.,]\\d{1,4})?|\\d+(?:[.,]\\d{1,4})?"
const VALUE = new RegExp(`(?<![\\p{L}\\p{N}]|[\\p{N}][.,:/-]|[#_/])(?:(${ANY_CURRENCY})\\s?)?(${DIGITS})(?!\\d|[.,:/-]\\d|(?!\\s?x[\\s\\d])(?!(?:${ANY_CURRENCY})(?!\\p{L}))\\p{L})(?:\\s?(%|percent(?!\\p{L})|prozent(?!\\p{L})|pour ?cent(?!\\p{L}))|\\s?(${ANY_CURRENCY})(?!\\p{L}))?`, 'giu')

function readingsOf(digits: string): Value['readings'] {
  // "Chair 2 336,39" can be 336.39 for a chair with the number 2
  const behind = /^\d{1,3} (\d{3}\D.*)$/u.exec(digits)?.[1]
  return behind === undefined ? oneReadingOf(digits) : [...oneReadingOf(digits), ...oneReadingOf(behind)]
}
function oneReadingOf(digits: string): Value['readings'] {
  const short = digits.replace(/['’\u00a0\u202f ]/gu, '')
  const signs = short.replace(/\d/gu, '')
  const last = signs.at(-1)
  const isGroups = /['’\u00a0\u202f ]/u.test(digits)
  if (last === undefined) return [{ value: Number(short), places: 0 }]
  const part = short.slice(short.lastIndexOf(last) + 1)
  const asPart = { value: Number(`${short.slice(0, short.lastIndexOf(last)).replace(/[.,]/gu, '')}.${part}`), places: part.length }
  const asGroups = { value: Number(short.replace(/[.,]/gu, '')), places: 0 }
  if (signs.length > 1) return signs[0] === last ? [asGroups] : [asPart]
  return part.length === 3 && !isGroups && !/^0/u.test(short) ? [asGroups, asPart] : [asPart]
}

function valuesIn(text: string): Value[] {
  return [...text.matchAll(VALUE)].map(({ 0: written, 1: before, 2: digits, 3: share, 4: behind, index }) => ({
    start: index, end: index + written.length, readings: readingsOf(digits!), written: digits!, currency: currencyOf(before ?? behind), isShare: share !== undefined,
  }))
}

// ── what stands between them ────────────────────────────────────────────────

/** "lamps", "pieces of it": what there are so many of. */
const WORDS = '(?:\\s(?!(?:and|or|und|oder|et|ou|y|o|e|en|of|i|lub)\\s)[\\p{L}][\\p{L}.-]*){0,3}?'
const TIMES = new RegExp(`^${WORDS}\\s?[×✕x*·]\\s?$`, 'iu')
const AT_PRICE = new RegExp(`^${WORDS}\\s(?:at|@|for|à|a|zu(?: je)?|je|für je|per|por|te|van|po|da|de)\\s$`, 'iu')
/** "2 adults at 50.00 EUR and 1 child at 25.00 EUR" */
const AND = new RegExp(`^${WORDS}\\s(?:and|und|et|y|e|en|oraz|i)\\s$`, 'iu')
/** What stands before a sum in the same sentence can belong to it: "5.00 EUR for the way and 3 × 49.90 EUR are 154.70 EUR", "2 rooms for 3 nights at 100.00 EUR are 600.00 EUR". */
const GOES_ON = /(?:,|\+|(?<!\p{L})(?:and|und|et|y|e|en|oraz|i|plus|with|mit|avec|con|met|com|for|für|pour|por|per|voor|para|na|je|à))\s(?:[\p{L}.]+\s){0,3}$/iu
const PLUS = new RegExp(`^${WORDS}\\s?(?:\\+|plus|zzgl\\.?|zuzüglich|più|mais|más|plus de)\\s?$`, 'iu')
const MINUS = new RegExp(`^${WORDS}(?:\\s(?:-|–|—|minus|less|abzüglich|abzgl\\.?|moins|menos|meno|min)\\s|\\s?−\\s?)$`, 'iu')
/** "19 % VAT on", "19 % von" */
const SHARE_OF = /^(?:\s[\p{L}.]+){0,2}\s(?:of|on|from|von|vom|auf|aus|de|du|sur|sobre|del|di|su|van|over|op|z|od)(?:\s(?:the|der|den|dem|la|le|el|los|il|het))?\s$/iu
const IS = [
  '=', '(?:that|this|which|it|they|altogether|together)?\\s?(?:is|are|makes?|comes? to|come to|gives?|costs?|equals?|totals?)', "that['’]s", '(?:for|with) a total of', 'in total', 'i\\.e\\.',
  '(?:das|dies|es|zusammen|insgesamt|also)?\\s?(?:ist|sind|macht|machen|ergibt|ergeben|kostet|kosten)', 'also', 'zusammen', 'insgesamt', 'd\\. ?h\\.',
  '(?:cela|ça|ce qui)?\\s?(?:est|sont|fait|font|coûte(?:nt)?)', 'soit', 'au total', '(?:eso|esto)?\\s?(?:son|es|hacen?|cuestan?)', 'es decir', 'en total',
  '(?:questo)?\\s?(?:sono|è|fa|fanno|costano?)', 'cioè', 'in totale', '(?:dat|dit)?\\s?(?:is|zijn|maakt|kost(?:en)?)', 'in totaal', 'samen', '(?:isso)?\\s?(?:são|é|dá|dão|custam?)', 'ou seja', 'no total', '(?:to|co)?\\s?(?:daje|kosztuj[eą]|jest)', 'czyli', 'razem',
].join('|')
/** "… each, that is ", ": ", " = ". Whoever writes "about" or "less than" before a number says another thing, and that fits nowhere here. */
const EQUALS = new RegExp(`^${WORDS}\\s?[,;()–—-]?\\s?(?:${IS})(?:\\s(?:in total|altogether|together|insgesamt|zusammen|genau|exactly|au total|en total|in totale|in totaal|no total))?:?\\s?$`, 'iu')
/** In Polish "to" is such a word. In English it stands between two numbers that are far from each other. */
const EQUALS_IN_POLISH = new RegExp(`^${WORDS},?\\s(?:to|razem)\\s$`, 'iu')
const COLON = new RegExp(`^${WORDS}\\)?:\\s$`, 'iu')
const IN_BRACKETS = new RegExp(`^${WORDS}\\s?\\($`, 'iu')
const OUT_OF = new RegExp(`^${WORDS}\\s(?:of|out of|von|sur|de|di|van|z)(?:\\s(?:the|den|der|les|los|las|i|de))?\\s$`, 'iu')
const UP_TO = /^(?:\s(?:eur|€|\p{L}+))?\s(?:to|auf|à|a|naar|do|para)\s$/iu
const FROM = /(?<!\p{L})(?:from|von|de|da|van|od|desde)\s$/iu
/** Behind a number they count nothing. */
const SMALL = new Set('o u x at the zu voor à a van po te da for in and plus incl including inclusive total altogether together per each now fur für zusammen insgesamt je und inkl pro an et au par pour en por con di da e y te op met to na za z w i is are if when with'.split(' '))
/** Whoever speaks of a mistake has seen it. */
const OF_A_MISTAKE = /(?<!\p{L})(?:wrong\p{L}*|incorrect\p{L}*|mistake\p{L}*|errors?|not add up|should (?:be|read|say|have)|instead of|in place of|falsch\p{L}*|fehler\p{L}*|irrtum|irrtümlich\p{L}*|stimmt nicht|nicht stimmt|statt|anstatt|erreurs?|faux|fausse|incorrecte?s?|au lieu|equivocad\p{L}*|incorrect[oa]s?|en lugar|sbagliat\p{L}*|errore|errori|invece|fouten?|verkeerd\p{L}*|onjuist\p{L}*|errad\p{L}*|erros?|em vez|błąd|błędn\p{L}*|zamiast)(?!\p{L})/iu
const MORE_OR_LESS = /^\s(?:more|less|higher|lower|cheaper|up|down|mehr|weniger|höher|niedriger|günstiger|teurer|de plus|de moins|más|menos|in più|in meno|meer|minder|hoger|lager|a mais|a menos|więcej|mniej)(?!\p{L})/iu
/** "3.5 % of 10,000 EUR is 29.17 EUR a month" */
const A_TIME = /^,?\s(?:(?:a|per|each|every|pro|je|im|par|al?|por|all['’]|al|per|na)\s(?:day|week|month|quarter|year|tag|woche|monat|quartal|jahr|jour|semaine|mois|an|día|semana|mes|año|giorno|settimana|mese|anno|dag|maand|jaar|dia|mês|ano|dzień|tydzień|miesiąc|rok)|daily|weekly|monthly|yearly|täglich|wöchentlich|monatlich|jährlich)(?!\p{L})/iu

// ── sums ────────────────────────────────────────────────────────────────────

interface Result {
  value: number
  /** So far from it nobody has made a mistake: what was rounded before, is rounded here. */
  off: number
}
/** Whoever takes 33 % for a third is right. */
const THIRDS = new Set([33, 66, 67, 16, 17, 83, 8])
const offOf = ({ value, places }: Value['readings'][number], isShare = false): number => (places > 0 ? 0.5 * 10 ** -places : isShare && THIRDS.has(value) ? 0.5 : 0)
const isSame = ({ value, off }: Result, is: Value['readings'][number]): boolean => Math.abs(value - is.value) <= off + 0.5 * 10 ** -is.places + 1e-9 * Math.max(1, Math.abs(value))

/** Nobody works out more than that in one sentence. */
const MOST_PARTS = 20
type Operator = 'times' | 'plus' | 'minus'
/** Each way in which the numbers can be read. First what is multiplied, then the rest from the left to the right. A share is one of what stands before it. */
function resultsOf(values: readonly Value[], operators: readonly Operator[]): Result[] {
  const ways = values.reduce<Value['readings'][number][][]>((all, { readings }) => all.flatMap((way) => readings.map((one) => [...way, one])).slice(0, 64), [[]])
  return ways.flatMap((way) => {
    const terms: Array<Result & { sign: 1 | -1; isShare: boolean }> = []
    way.forEach((reading, at) => {
      const { isShare } = values[at]!
      const own = { value: reading.value, off: offOf(reading, isShare) }
      const operator = operators[at - 1]
      const last = terms.at(-1)
      if (operator !== 'times' || !last) return void terms.push({ ...own, sign: operator === 'minus' ? -1 : 1, isShare })
      const factor = isShare ? { value: own.value / 100, off: own.off / 100 } : own
      if (last.isShare) Object.assign(last, { value: last.value / 100, off: last.off / 100, isShare: false })
      ;[last.value, last.off] = [last.value * factor.value, Math.abs(last.value) * factor.off + Math.abs(factor.value) * last.off]
    })
    const add = (takesOut: boolean): Result => terms.reduce<Result>((sum, { value, off, sign, isShare }) => {
      if (isShare && takesOut && sign < 0) return { value: sum.value / (1 + value / 100), off: sum.off + (Math.abs(sum.value) * off) / 100 }
      const own = isShare ? { value: (sum.value * value) / 100, off: (Math.abs(sum.value) * off) / 100 + (sum.off * value) / 100 } : { value, off }
      return { value: sum.value + sign * own.value, off: sum.off + own.off }
    }, { value: 0, off: 0 })
    const made = add(false)
    // "1,190 EUR - 19 % VAT = 1,000 EUR": the tax was in it
    if (terms.some(({ isShare, sign }) => isShare && sign < 0)) return [made, add(true)]
    // "9 - 17 = 8 hours"
    return made.value < 0 ? [made, { ...made, value: -made.value }] : [made]
  })
}

/** As the text writes its numbers: with its sign before the cents, and in groups where it has some. */
function inItsWay(value: number, like: Value, more = 2): string {
  const places = Math.max(0, ...like.readings.map(({ places }) => places))
  const needed = [...Array(more + 1).keys()].find((count) => Math.abs(value - Number(value.toFixed(count))) < 1e-9) ?? more
  const [whole, part] = Math.abs(value).toFixed(Math.max(places === 3 ? 0 : places, needed)).split('.') as [string, string | undefined]
  const point = /([.,])\d{1,2}$/u.exec(like.written)?.[1] ?? (/\d,\d{3}/u.test(like.written) ? '.' : /\d\.\d{3}/u.test(like.written) ? ',' : '.')
  const group = /\d([.,'’\u00a0\u202f ])\d{3}/u.exec(like.written)?.[1]
  return `${value < 0 ? '-' : ''}${group === undefined ? whole : whole.replace(/\B(?=(?:\d{3})+$)/gu, group)}${part === undefined ? '' : point + part}`
}

/** What a number counts, such as "pieces" in "36 pieces". */
function unitBehind(text: string, { end }: Value): string | null {
  const word = /^\s(\p{L}+)/u.exec(text.slice(end, end + 30))?.[1]?.toLowerCase()
  return word === undefined || SMALL.has(word) ? null : word
}
/** "Room 12 at 120.00 EUR" is one room, and "3 rooms at 120.00 EUR" are three. */
function counts(text: string, one: Value): boolean {
  if (unitBehind(text, one) !== null) return true
  const word = /(\p{L}+)\.?\s$/u.exec(text.slice(Math.max(0, one.start - 30), one.start))?.[1]?.toLowerCase()
  return word === undefined || SMALL.has(word)
}
const isOneUnit = (a: string, b: string): boolean => a === b || (a.length > 2 && b.length > 2 && (a.startsWith(b.slice(0, -1)) || b.startsWith(a.slice(0, -1))))

function sumsIn(text: string, values: readonly Value[]): WorkedOut[] {
  const found: WorkedOut[] = []
  /** In a list the next line is another thing. Behind a comma a sentence goes on there. */
  const between = (at: number): string => {
    const gap = values[at + 1] === undefined ? '' : text.slice(values[at]!.end, values[at + 1]!.start)
    return /\n/u.test(gap) && !/^[^\n]{0,40},\s?\n[^\n]+$/u.test(gap) ? '\n' : gap
  }
  const tell = (from: number, to: number, results: readonly Result[], is: Value, fix: Result | undefined = results[0]): void => {
    if (results.length === 0 || results.some((result) => is.readings.some((reading) => isSame(result, reading)))) return
    const { start } = values[from]!
    const end = values[to]!.end + (is.isShare && text[values[to]!.end] === ')' ? 1 : 0)
    found.push({ kind: 'sum', start, end, written: text.slice(start, end).replace(/\s+/gu, ' '), is: fix === undefined ? null : `${inItsWay(fix.value, is)}${is.isShare ? ' %' : ''}` })
  }
  const isOfAnother = ({ end }: Value): boolean => MORE_OR_LESS.test(text.slice(end, end + 16)) || A_TIME.test(text.slice(end, end + 24))
  for (let at = 0; at < values.length - 2; at++) {
    const [first, second, third] = [values[at]!, values[at + 1]!, values[at + 2]!]
    const [one, two] = [between(at), between(at + 1)]
    const before = at === 0 ? '' : between(at - 1)
    const isWhole = at === 0 || before === '\n' || /[.!?;:]\s/u.test(before) || !GOES_ON.test(before)
    const isIs = (gap: string, hasColon: boolean, { currency }: Value): boolean => EQUALS.test(gap) || (currency === 'PLN' && EQUALS_IN_POLISH.test(gap)) || (hasColon && COLON.test(gap))

    // "19 % VAT on 200.00 EUR: 36.00 EUR". The tax can be in the amount already, and what is meant can be what is left, or all of it
    if (isWhole && !isOfAnother(third) && first.isShare && !second.isShare && !third.isShare && SHARE_OF.test(one) && isIs(two, third.currency !== null, third) && second.currency === third.currency) {
      const ways = first.readings.flatMap((share) => second.readings.flatMap((of) => {
        const [part, off] = [share.value / 100, offOf(share, true) / 100]
        return [part, 1 - part, 1 + part, part / (1 + part), 1 / (1 + part)].map((times) => ({ value: of.value * times, off: of.value * off + offOf(of) * times }))
      }))
      tell(at, at + 2, ways, third)
      continue
    }
    // "12 of 48 orders, that is 20 %", "12 of 48 (20 %)"
    if (!first.isShare && !second.isShare && third.isShare && (first.currency === null || first.currency === (second.currency ?? first.currency))) {
      const isClosed = IN_BRACKETS.test(two) && text[third.end] === ')'
      const divided = (a: number, b: number): Result => ({ value: (100 * a) / b, off: 0.5 })
      const all = first.readings.flatMap((a) => second.readings.map((b) => [a.value, b.value] as const)).filter(([a, b]) => a > 0 && b > 0)
      if (OUT_OF.test(one) && (EQUALS.test(two) || isClosed) && all.every(([a, b]) => a <= b)) {
        tell(at, at + 2, all.flatMap(([a, b]) => [divided(a, b), divided(b - a, b)]), third)
        continue
      }
      // "from 80 to 100 EUR (+20 %)", "from 80 to 100 EUR, that is 20 % more"
      const isStep = UP_TO.test(one) && FROM.test(text.slice(Math.max(0, first.start - 10), first.start))
      if (isStep && ((/\([+−-]\s?$/u.test(two) && text[third.end] === ')') || (EQUALS.test(two) && MORE_OR_LESS.test(text.slice(third.end, third.end + 16))))) {
        tell(at, at + 2, all.map(([a, b]) => divided(Math.abs(b - a), a)), third)
        continue
      }
    }

    const operators: Operator[] = []
    let last = at
    let isPrice = false
    for (; last < values.length - 1; last++) {
      const gap = between(last)
      const isNextPrice = last + 2 < values.length && (TIMES.test(between(last + 1)) || AT_PRICE.test(between(last + 1)))
      const operator = TIMES.test(gap) ? 'times' : PLUS.test(gap) ? 'plus' : MINUS.test(gap) ? 'minus' : operators.at(-1) === 'times' && isNextPrice && AND.test(gap) ? 'plus' : null
      const isAtPrice = operator === null && operators.at(-1) !== 'times' && AT_PRICE.test(gap) && values[last + 1]!.currency !== null && values[last]!.currency === null && !values[last]!.isShare && counts(text, values[last]!)
      if (operator === null && !isAtPrice) break
      isPrice ||= isAtPrice
      operators.push(operator ?? 'times')
    }
    const is = values[last + 1]
    if (operators.length === 0) continue
    const from = at
    // what stands inside of "3 × 49.90 + 5.00 = 154.70" is no sum of its own
    at = last - 1
    if (is === undefined || is.isShare || operators.length > MOST_PARTS) continue
    const parts = values.slice(from, last + 1)
    const currencies = new Set(parts.flatMap(({ currency }) => currency ?? []))
    const hasCents = parts.some(({ readings, isShare }) => !isShare && readings.some(({ places }) => places === 2))
    const gap = between(last)
    // "30 × 40 cm: 12.00 EUR" is the price of a frame
    const isMoney = is.currency === null ? currencies.size === 0 || hasCents : currencies.size === 1 ? currencies.has(is.currency) : currencies.size === 0 && hasCents
    const units = parts.flatMap((part) => unitBehind(text, part) ?? [])
    const unit = is.currency === null ? unitBehind(text, is) : null
    const isOfSame = currencies.size <= 1 && isMoney && (unit === null || units.length === 0 || units.some((one) => isOneUnit(one, unit)))
    if (isOfSame && isWhole && !isOfAnother(is) && isIs(gap, is.currency !== null && currencies.size === 1, is) && !(isPrice && is.currency === null)) tell(from, last + 1, resultsOf(parts, operators), is)
  }
  return found
}

// ── lists with a total ──────────────────────────────────────────────────────

const TOTAL = /^[\s*_|>#•-]*(?:(?:grand|order|invoice|overall|your) )?(?:total|sum|summe|gesamt(?:summe|betrag|preis|kosten)?|endbetrag|rechnungsbetrag|insgesamt|zusammen|montant total|total général|importe total|suma|totale|importo totale|totaal|valor total|razem|łącznie|do zapłaty)(?!\p{L})(?! (?:of|von|de) \p{N})/iu
/** They stand between the lines and are not always added: what is in the amount already, a tax, what is taken off. */
const BESIDE = /(?<!\p{L})(?:sub-?total|zwischensumme|sous-total|subtotale|subtotaal|net|netto|nett|hors taxes?|ht|neto|gross|brutto|brut|ttc|vat|mwst|ust|umsatzsteuer|mehrwertsteuer|tva|iva|btw|podatek|tax(?:es)?|steuern?|shipping|delivery|postage|versand\p{L}*|liefer\p{L}*|porto|livraison|frais|env[ií]o|spedizione|verzend\p{L}*|frete|fee|gebühr\p{L}*|discount|rabatt|nachlass|skonto|remise|descuento|sconto|korting|desconto|rabat|credit|gutschrift|deposit|anzahlung|paid|bezahlt|included|includes|incl|inkl|enthalten|payments?|zahlung(?:en)?|paiements?|pagos?|pagament[io]|betaling(?:en)?|balance|saldo|solde|opening|old|new|former|previous\p{L}*|before|alt(?:er|e|es)?|neu(?:er|e|es)?|bisher\p{L}*|vorher|uvp|rrp|ancien\p{L}*|avant|nouveau|antes|anterior|nuevo|prima|vecchio|nuovo|oude?|nieuwe?|antigo|novo|davon|thereof|dont|di cui|of which|optional\p{L}*|refund\p{L}*)(?!\p{L})/iu
/** "Total saved", "Total due now" and "Total of last year" are others. */
const OF_ALL = /^(?:amounts?|prices?|costs?|sums?|due|payable|to|pay|be|paid|incl\p{L}*|excl\p{L}*|vat|tax(?:es)?|mwst|ust|inkl\p{L}*|in|of|for|all|items?|pieces?|articles?|positions?|order|net|gross|netto|brutto|betrag|preis|kosten|für|alle|artikel|positionen|zu|zahlen|zahlbar|ttc|ht|tva|à|payer|montant|général|importe|con|iva|a|pagar|importo|da|pagare|totaal|te|betalen|btw|valor|do|zapłaty|eur|euros?|usd|gbp|chf|pln)$/iu
/** A line with such a word can have a price of its own. */
const OF_ANOTHER_PRICE = /(?<!\p{L})(?:free|gratis|kostenlos|gratuit\p{L}*|offert\p{L}*|special|sonder\p{L}*|aktion\p{L}*|package|paket\p{L}*|flat|pauschal\p{L}*|forfait|discount\p{L}*|rabatt\p{L}*|remise|minimum|mindest\p{L}*)(?!\p{L})/iu
/** "Mon 8.00 - 17.00": from when to when, and no amount. */
const HOURS = /(?<![\d.,])(?:[01]?\d|2[0-4])[.:][0-5]\d\s?(?:[-–—]|to|bis|until|till)\s?(?:[01]?\d|2[0-4])[.:][0-5]\d(?![\d.,])/iu
const MOST_LINES = 60
/** A line with more numbers is a sentence, or a row of figures. */
const MOST_IN_A_LINE = 16
const MOST_WAYS = 4_096

interface Line extends Stretch {
  /** What it can add: the last amount of it, and so many times that where a number of pieces stands there. Empty: it has no amount. */
  amounts: Result[]
  isBeside: boolean
  isTotal: boolean
  last: Value | undefined
  /** Of a total: a table can have one for each of its columns. */
  all: Value[]
  /** "3 | 49.90 | 139.70" in a table: what comes out of the first two, and whether the line says so. */
  row?: { made: Result[]; isRight: boolean }
}

/** A list is a list when each of its lines has an amount. The total has to come out of them: of each line, with or without what stands beside them. */
function totalsIn(text: string, values: readonly Value[]): WorkedOut[] {
  const found: WorkedOut[] = []
  const isProduct = (own: readonly Value[], at: number): boolean => {
    const [count, price] = [own[at]!, own[at + 1]]
    return price !== undefined && count.currency === null && !count.isShare && price.currency !== null && (TIMES.test(text.slice(count.end, price.start)) || AT_PRICE.test(text.slice(count.end, price.start)))
  }
  const isAmount = ({ currency, isShare, readings }: Value): boolean => !isShare && (currency !== null || readings.some(({ places }) => places === 2))
  const lines: Line[] = []
  let start = 0
  let next = 0
  const look = (): void => {
    const total = lines.at(-1)!
    const block = lines.slice(0, -1).filter(({ amounts }) => amounts.length > 0)
    const own = block.filter(({ isBeside }) => !isBeside)
    const beside = block.filter(({ isBeside }) => isBeside)
    if (own.length < 2 || own.length > MOST_LINES || beside.length > 6 || !total.last) return
    const currencies = new Set([...block, total].flatMap(({ last }) => last?.currency ?? []))
    if (currencies.size > 1) return
    let ways: Result[] = [{ value: 0, off: 0 }]
    const add = (choices: readonly Result[]): void => {
      const all = new Map<string, Result>()
      for (const way of ways) for (const one of choices) {
        const sum = { value: way.value + one.value, off: way.off + one.off }
        if (!all.has(sum.value.toFixed(4))) all.set(sum.value.toFixed(4), sum)
      }
      ways = [...all.values()]
    }
    for (const { amounts } of own) {
      add(amounts)
      if (ways.length > MOST_WAYS) return
    }
    const plainly = own.every(({ amounts }) => amounts.length === 1) && beside.length === 0 ? ways[0] : undefined
    // an amount that is paid already, a tax that is in it: each of them counts, or is taken off, or neither
    for (const { amounts } of beside) {
      add([{ value: 0, off: 0 }, ...amounts, ...amounts.map(({ value, off }) => ({ value: -value, off }))])
      if (ways.length > MOST_WAYS * 4) return
    }
    // "overall 4.25" can be what is in the middle, and the total can be one of the lines alone: what it costs in a year, or the price that counts
    ways.push(...ways.map(({ value, off }) => ({ value: value / own.length, off: off / own.length })), ...own.flatMap(({ amounts }) => amounts))
    if (ways.some((way) => total.all.some(({ readings }) => readings.some((reading) => isSame(way, reading))))) return
    found.push({ kind: 'sum', start: total.start, end: total.last.end, written: text.slice(total.start, total.last.end).replace(/[\s|*_]+/gu, ' '), is: plainly === undefined || total.all.length > 1 ? null : inItsWay(plainly.value, total.last) })
  }
  /** In most lines of a table the third number is the product of the two before it. So it is a mistake where it is not. */
  const lookAtRows = (): void => {
    const rows = lines.filter(({ row }) => row !== undefined)
    const wrong = rows.filter(({ row }) => !row!.isRight)
    if (wrong.length === 0 || rows.length < 3 || wrong.length * 2 >= rows.length) return
    for (const { start: from, last, row } of wrong) found.push({ kind: 'sum', start: from, end: last!.end, written: text.slice(from, last!.end).replace(/[\s|*_]+/gu, ' '), is: inItsWay(row!.made[0]!.value, last!) })
  }
  const finish = (): void => {
    lookAtRows()
    lines.length = 0
  }
  for (const written of text.split('\n')) {
    const end = start + written.length
    const own: Value[] = []
    while (values[next] !== undefined && values[next]!.start < end) own.push(values[next++]!)
    const amounts = own.length > MOST_IN_A_LINE || HOURS.test(written) ? [] : own.filter(isAmount)
    const last = amounts.at(-1)
    const label = last === undefined ? null : TOTAL.exec(written)?.[0]
    const isTotal = label != null && (text.slice(start + label.length, last!.start).match(/\p{L}+/gu) ?? []).every((word) => OF_ALL.test(word))
    // the head of a table and the line below it are no part of the sum, and an empty line can stand before the total
    const isNothing = /^[\s|:+=*_-]*$/u.test(written)
    if (last === undefined && !isNothing) finish()
    if (last !== undefined) {
      const counts = own.filter((one) => one !== last && !one.isShare && one.currency === null && one.readings.length === 1 && (one.readings[0]!.places < 2 || unitBehind(text, one) !== null) && one.readings[0]!.value > 1 && one.readings[0]!.value <= 10_000)
      // "(12.50)" is taken off where books are kept, and only said beside elsewhere
      const signs = /(?:^|[\s|(])[-−–]\s?$/u.test(text.slice(Math.max(start, last.start - 3), last.start)) ? [-1] : text[last.start - 1] === '(' && text[last.end] === ')' ? [1, -1] : [1]
      const many = counts.map(({ readings }) => readings[0]!.value)
      const shares = own.filter(({ isShare }) => isShare).flatMap(({ readings }) => [1 - readings[0]!.value / 100, 1 + readings[0]!.value / 100])
      const resultsFrom = (one: Value, times: readonly number[]): Result[] =>
        one.readings.filter(({ places }) => one.currency !== null || places === 2).flatMap((reading) => times.flatMap((so) => signs.map((sign) => ({ value: sign * so * reading.value, off: Math.abs(so) * offOf(reading) }))))
      // "3 lamps at 49.90 EUR": nobody pays for one of them
      const product = own.length === 2 && isProduct(own, 0) ? resultsFrom(last, [many[0] ?? 1]) : null
      const withCount = product ?? amounts.slice(-4).reverse().flatMap((one) => resultsFrom(one, [1, ...many, ...shares, ...many.flatMap((so) => shares.map((part) => so * part))]))
      // "3 | 49.90 | 149.70": the line says itself what it makes
      const isMade = amounts.length > 1 && last.readings.some((is) => amounts.slice(0, -1).some((one) => resultsFrom(one, many).some((made) => isSame({ value: Math.abs(made.value), off: made.off }, is))))
      const each = isMade ? resultsFrom(last, [1]) : withCount
      const first = written.search(/[^\s|*_>#•-]/u)
      const made = own.length === 3 && amounts.length === 2 && many.length === 1 && own[0]!.readings[0]!.value === many[0] ? resultsFrom(amounts[0]!, many) : []
      lines.push({
        start: start + Math.max(0, first), end, amounts: each, isBeside: BESIDE.test(written), isTotal, last, all: amounts,
        ...(made.length > 0 && !isTotal && !OF_ANOTHER_PRICE.test(written) && { row: { made, isRight: isMade } }),
      })
      if (isTotal) {
        look()
        finish()
      }
    }
    start = end + 1
  }
  finish()
  return found
}

// ── days of the week ────────────────────────────────────────────────────────

const DAY_MS = 86_400_000
/** A day without a year can be one that was or one that comes. Nobody means the one of a year ago when the same day comes in two months. */
const FURTHEST = 300

const SHORT_DAYS: Readonly<Record<string, number>> = { mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6, sun: 7, mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6, so: 7 }
/** "Fri, 8 January", "Fr., 8. Januar", "Fr 08.01.2027", and not "Mon-Fri, 8 January". "So" and "Do" are words too, so a German one has a dot behind it, or in the day. */
const SHORT_BEFORE = /(?<![\p{L}\p{N}]|[-–—/&+,]\s?)(?:(Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun)\.?|(Mo|Di|Mi|Do|Fr|Sa|So)(\.)?),?\s(?:den\s)?$/u
function shortWeekdayAt(text: string, { kind, start, end }: Fact): { day: number; start: number; end: number } | null {
  const from = Math.max(0, start - 14)
  const before = kind === 'date' ? SHORT_BEFORE.exec(text.slice(from, start)) : null
  if (!before || (before[2] !== undefined && before[3] === undefined && !/^\d{1,2}\.\s?\d{1,2}\./u.test(text.slice(start)))) return null
  return { day: SHORT_DAYS[(before[1] ?? before[2])!.toLowerCase()]!, start: from + before.index, end }
}

function weekdaysIn(text: string, today: string | undefined): WorkedOut[] {
  return factsIn(text, { hasNames: false }).flatMap((fact): WorkedOut[] => {
    const weekday = weekdayAt(text, fact) ?? shortWeekdayAt(text, fact)
    if (!weekday) return []
    const days = fact.readings.flatMap((reading) => {
      const day = reading.slice(-5)
      if (fact.year !== undefined) return [`${fact.year}-${day}`]
      if (today === undefined) return []
      const now = Date.parse(today)
      return [-1, 0, 1].map((more) => `${Number(today.slice(0, 4)) + more}-${day}`).filter((one) => Math.abs(Date.parse(one) - now) <= FURTHEST * DAY_MS)
    })
    if (days.length === 0 || days.some((one) => Number.isNaN(Date.parse(one)) || isWeekday(one.slice(0, 4), one.slice(5), weekday.day))) return []
    const is = days.length === 1 ? String(((new Date(days[0]!).getUTCDay() + 6) % 7) + 1) : null
    return [{ kind: 'weekday', start: weekday.start, end: weekday.end, written: text.slice(weekday.start, weekday.end).replace(/\s+/gu, ' '), is }]
  })
}

/** So far from it a word about a mistake speaks of it. */
const NEAR = 150

/** In their order. `today`: the day on which it is written, for a day that says no year. */
export function wronglyWorkedOut(text: string, today?: string): WorkedOut[] {
  if (!/\d/u.test(text)) return []
  const read = withoutTags(text)
  const values = valuesIn(read)
  const sums = values.length > 1 ? [...sumsIn(read, values), ...totalsIn(read, values)] : []
  // "the invoice says 3 × 49.90 = 139.70, and that is wrong"
  const isMeant = ({ start, end }: WorkedOut): boolean => OF_A_MISTAKE.test(`${read.slice(Math.max(0, start - NEAR), start).split('\n').at(-1)}${read.slice(start, end)}${read.slice(end, end + NEAR).split('\n')[0]}`)
  return [...sums, ...weekdaysIn(read, today)].filter((one) => !isMeant(one)).sort((a, b) => a.start - b.start)
}

/** A letter in HTML: each place stays where it is, a row of a table is a line, and so is what stands before a line break. */
const withoutTags = (text: string): string =>
  text.replace(/<\/?([a-z][a-z0-9]{0,9})(?:\s[^<>]{0,500})?\/?>/giu, (tag, name: string) => (/^(?:tr|br|p|li|div|h\d|ul|ol|table)$/iu.test(name) ? '\n' : /^t[dh]$/iu.test(name) ? '|' : ' ').padEnd(tag.length, ' ')).replace(/&nbsp;/gu, '\u00a0     ')
