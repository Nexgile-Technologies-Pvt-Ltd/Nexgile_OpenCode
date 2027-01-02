/**
 * The functions that give data another shape, in words: for a condition or a value that is read, and in short for the card of a step `data`.
 * What these words would leave out has none, and is shown as it is written.
 */
import type { TFunction } from 'i18next'
import { functionOf, parseExpression, type Expr } from '@nexgile/agent-spec/expr'
import { formatLanguageName, formatList } from '../../format'

type Call = Extract<Expr, { kind: 'call' }>
/** The text that stands in quotes, or null. */
const quoted = (expr: Expr | undefined): string | null => (expr?.kind === 'literal' && expr.type === 'text' ? expr.value : null)
const inQuotes = (t: TFunction, text: string) => t('studio.words.text', { text })
const namesIn = (text: string): string[] => text.split(',').map((one) => one.trim()).filter(Boolean)
/** `part = number, plant` as “part” = “number” and “plant”. */
const fieldsWords = (t: TFunction, text: string): string =>
  formatList(namesIn(text).map((one) => one.split('=').map((side) => inQuotes(t, side.trim())).join(' = ')))

/** `Europe/Berlin` as "Berlin". */
const placeOf = (zone: string): string => zone.split('/').at(-1)!.replaceAll('_', ' ')
const isZone = (text: string): boolean => text.includes('/') || text === 'UTC'

const VALUES: Readonly<Record<string, string>> = {
  keys: 'studio.words.shape.keys', values: 'studio.words.shape.values', month_start: 'studio.words.shape.monthStart', month_end: 'studio.words.shape.monthEnd',
  base64_encode: 'studio.words.shape.toBase64', base64_decode: 'studio.words.shape.fromBase64', url_encode: 'studio.words.shape.toUrl', url_decode: 'studio.words.shape.fromUrl',
  parse_json: 'studio.words.shape.fromJson', to_short_table: 'studio.words.shape.toShortTable', parse_short_table: 'studio.words.shape.fromShortTable',
}
const LATER: Readonly<Record<string, string>> = {
  years: 'studio.words.shape.later.years', months: 'studio.words.shape.later.months', weeks: 'studio.words.shape.later.weeks', days: 'studio.words.shape.later.days',
  working_days: 'studio.words.shape.later.workingDays', hours: 'studio.words.shape.later.hours', minutes: 'studio.words.shape.later.minutes',
}
const MERGED: Readonly<Record<string, string>> = { all: 'studio.words.shape.mergeAll', both: 'studio.words.shape.mergeBoth', left: 'studio.words.shape.mergeLeft' }

/** Whether the words of this call are long enough to need brackets inside of another one. */
export const isReshape = (name: string): boolean => Object.hasOwn(VALUES, name) || OTHERS.has(name)
const OTHERS = new Set(['merge', 'group', 'group_sum', 'chunk', 'flatten', 'date_add', 'working_days_between', 'format_date', 'parse_date', 'hash', 'parse_csv', 'to_csv', 'format_number', 'parse_number', 'write_as', 'share_out', 'in_parts'])

/** The words of one such call, or null. `words` gives the ones of an argument, with brackets where it needs them. */
export function reshapeWords(t: TFunction, { name, args }: Call, words: (expr: Expr) => string | null): string | null {
  const known = functionOf(name)
  if (!known || args.length < known.min || args.length > known.max) return null
  const value = words(args[0]!)
  if (value === null) return null
  const key = Object.hasOwn(VALUES, name) ? VALUES[name] : undefined
  if (key) return t(key, { value })
  /** What stands behind the first values, all in quotes. Null: something else is there, for which there are no words. */
  const more = (from: number): string[] | null => {
    const texts = args.slice(from).map(quoted)
    return texts.includes(null) ? null : (texts as string[])
  }
  const [second, third] = [quoted(args[1]), quoted(args[2])]
  /** The sentence, and behind it what else is said about how it is written. */
  const saying = (sentence: string, extras: readonly (string | false)[]) => [sentence, ...extras.filter((one) => one !== false)].join(', ')
  const inZone = (text: string) => (isZone(text) ? t('studio.words.shape.inZone', { place: placeOf(text) }) : t('studio.words.shape.inLanguage', { language: formatLanguageName(text) }))
  switch (name) {
    case 'merge': {
      const [other, way] = [words(args[1]!), args.length > 3 ? quoted(args[3]) : 'all']
      const sentence = MERGED[way ?? '']
      return other !== null && third !== null && sentence ? t(sentence, { list: value, other, fields: fieldsWords(t, third) }) : null
    }
    case 'group': return second === null ? null : t('studio.words.shape.group', { list: value, fields: fieldsWords(t, second) })
    case 'group_sum': return second === null || third === null ? null : t('studio.words.shape.groupSum', { list: value, fields: fieldsWords(t, second), amounts: fieldsWords(t, third) })
    case 'chunk': {
      const count = words(args[1]!)
      return count && t('studio.words.shape.chunk', { list: value, amount: count })
    }
    case 'flatten': return args.length === 1 ? t('studio.words.shape.flatten', { list: value }) : second === null ? null : t('studio.words.shape.flattenOf', { list: value, field: inQuotes(t, second) })
    case 'date_add': {
      const number = args[1]!
      const isBack = number.kind === 'literal' && number.type === 'whole' && number.value.startsWith('-')
      const plain: Expr = isBack ? { ...number, value: number.value.slice(1) } : number
      const [unit, count, holidays] = [LATER[third ?? ''], words(plain), args[3] && words(args[3])]
      if (!unit || count === null || holidays === null) return null
      const later = t(unit, { value, sign: isBack ? '−' : '+', amount: count, count: plain.kind === 'literal' ? Number(plain.value) : 2 })
      return saying(later, [holidays !== undefined && t('studio.words.shape.holidays', { list: holidays })])
    }
    case 'working_days_between': {
      const [other, holidays] = [words(args[1]!), args[2] && words(args[2])]
      // over the rows of a company the map says which days those are, and a text is the title of the word that does
      if (third !== null) return other && t('studio.words.shape.workingDaysAs', { value, other, word: third })
      return other === null || holidays === null ? null : saying(t('studio.words.shape.workingDays', { value, other }), [holidays !== undefined && t('studio.words.shape.holidays', { list: holidays })])
    }
    case 'format_date':
    case 'parse_date': {
      const extras = more(2)
      return second === null || extras === null ? null : saying(t(name === 'format_date' ? 'studio.words.shape.formatDate' : 'studio.words.shape.parseDate', { value, pattern: inQuotes(t, second) }), extras.map(inZone))
    }
    case 'hash': {
      const extras = more(1)
      if (extras === null) return null
      return extras.length === 0 ? t('studio.words.shape.hash', { value }) : saying(t('studio.words.shape.signature', { value, key: inQuotes(t, extras[0]!) }), [extras.length > 1 && t('studio.words.shape.as', { form: extras[1] })])
    }
    case 'parse_csv':
    case 'to_csv': {
      const extras = more(2)
      if (second === null || extras === null) return null
      return saying(t(name === 'to_csv' ? 'studio.words.shape.toCsv' : 'studio.words.shape.fromCsv', { value, columns: inQuotes(t, second) }), extras.map((one) => (/^[a-z]{2}\b/i.test(one) ? inZone(one) : t('studio.words.shape.between', { sign: inQuotes(t, one) }))))
    }
    case 'format_number': {
      const digits = args[2] && words(args[2])
      return second === null || digits === null ? null : saying(t('studio.words.shape.formatNumber', { value, language: formatLanguageName(second) }), [digits !== undefined && t('studio.words.shape.digits', { amount: digits })])
    }
    case 'parse_number': return second === null ? null : t('studio.words.shape.parseNumber', { value, language: formatLanguageName(second) })
    case 'write_as': return second === null ? null : t('studio.words.shape.writeAs', { value, pattern: inQuotes(t, second) })
    case 'share_out': {
      const [amount, by] = [words(args[1]!), args[3] && quoted(args[3])]
      const digits = args.length > 3 && quoted(args.at(-1)) === null ? words(args.at(-1)!) : undefined
      if (amount === null || third === null || digits === null || (args.length > 4 && !by)) return null
      const sentence = by ? t('studio.words.shape.shareOutBy', { list: value, amount, field: inQuotes(t, third), by: inQuotes(t, by) }) : t('studio.words.shape.shareOut', { list: value, amount, field: inQuotes(t, third) })
      return saying(sentence, [digits !== undefined && t('studio.words.shape.digits', { amount: digits })])
    }
    case 'in_parts': {
      const [count, digits] = [words(args[1]!), args[2] && words(args[2])]
      return count === null || digits === null ? null : saying(t('studio.words.shape.inParts', { value, amount: count }), [digits !== undefined && t('studio.words.shape.digits', { amount: digits })])
    }
    default: return null
  }
}

// --- In short, for a card --------------------------------------------------------------------------------------------------------------

const PARTS: Readonly<Record<string, string>> = {
  where: 'studio.words.reshape.where', sort: 'studio.words.reshape.sort', first: 'studio.words.reshape.first', unique: 'studio.words.reshape.unique', sum: 'studio.words.reshape.sum', join: 'studio.words.reshape.join',
  share_out: 'studio.words.reshape.shareOut', in_parts: 'studio.words.reshape.inParts', chunk: 'studio.words.reshape.chunk', flatten: 'studio.words.reshape.flatten', date_add: 'studio.words.reshape.moveDate', working_days_between: 'studio.words.reshape.workingDays', month_start: 'studio.words.reshape.month', month_end: 'studio.words.reshape.month',
  base64_encode: 'studio.words.reshape.base64', base64_decode: 'studio.words.reshape.base64', url_encode: 'studio.words.reshape.url', url_decode: 'studio.words.reshape.url',
  parse_json: 'studio.words.reshape.readJson', parse_csv: 'studio.words.reshape.readTable', to_csv: 'studio.words.reshape.writeTable', to_short_table: 'studio.words.reshape.writeShortTable', parse_short_table: 'studio.words.reshape.readShortTable',
}
/** What makes other lists of the lists comes first. That a step also filters or sorts is read only when there is room. */
const [FIRST, LAST] = [new Set(['merge', 'group', 'group_sum', 'share_out', 'in_parts', 'chunk', 'flatten']), new Set(['where', 'sort', 'first', 'unique', 'sum', 'join'])]
const rankOf = ({ name }: Call): number => (FIRST.has(name) ? 0 : LAST.has(name) ? 2 : 1)

function partWords(t: TFunction, { name, args }: Call): string | null {
  const [second, third] = [quoted(args[1]), quoted(args[2])]
  const names = (text: string) => formatList(namesIn(text).map((one) => one.split('=')[0]!.trim()))
  switch (name) {
    case 'merge': return third && t('studio.words.reshape.merge', { fields: formatList(namesIn(third).map((one) => inQuotes(t, one.split('=')[0]!.trim()))) })
    case 'group':
    case 'group_sum': return second && t('studio.words.reshape.group', { fields: names(second) })
    case 'format_date':
    case 'parse_date': {
      const zone = args.slice(2).map(quoted).find((one) => one !== null && isZone(one))
      return zone ? t('studio.words.reshape.datesIn', { place: placeOf(zone) }) : t('studio.words.reshape.dates')
    }
    case 'hash': return args.length > 1 ? t('studio.words.reshape.signature') : t('studio.words.reshape.hash')
    case 'format_number':
    case 'parse_number': return second && t('studio.words.reshape.numbers', { language: formatLanguageName(second) })
    case 'write_as': return second && t('studio.words.reshape.writeAs', { pattern: inQuotes(t, second) })
    default: return PARTS[name] ? t(PARTS[name]) : null
  }
}

function* callsIn(expr: Expr): Generator<Call> {
  switch (expr.kind) {
    case 'call':
      for (const arg of expr.args) yield* callsIn(arg)
      yield expr
      break
    case 'not':
    case 'minus': yield* callsIn(expr.of); break
    case 'compare':
    case 'math':
    case 'logic':
      yield* callsIn(expr.left)
      yield* callsIn(expr.right)
  }
}

/** Every expression of the results, in their order. One that a value of another kind stands for is left out: a half-written step has words too. */
function expressionsOf(results: unknown): string[] {
  if (typeof results !== 'object' || results === null || Array.isArray(results)) return []
  return Object.values(results).flatMap((result) => {
    if (typeof result !== 'object' || result === null) return [result]
    const { each, fields, value, where } = result as Record<string, unknown>
    const all = (inside: unknown): unknown[] => (typeof inside === 'object' && inside !== null ? Object.values(inside) : [])
    return [value, each, ...all(fields), ...all(where)]
  }).filter((one) => typeof one === 'string')
}

/** `rows of “Order” and “Prices”`: which sheets of a file the results are. */
function rowsOf(t: TFunction, results: unknown): string[] {
  if (typeof results !== 'object' || results === null) return []
  const tables = Object.values(results).flatMap((result): { sheet?: unknown }[] => (typeof result === 'object' && result !== null && 'rows_of' in result ? [result] : []))
  const sheets = [...new Set(tables.flatMap(({ sheet }) => (typeof sheet === 'string' && sheet !== '' ? [inQuotes(t, sheet)] : [])))]
  return tables.length === 0 ? [] : [sheets.length > 0 ? t('studio.words.reshape.rowsOfSheet', { sheets: formatList(sheets) }) : t('studio.words.reshape.rowsOf')]
}

/** What a step `data` does, in a few words: `merge by “part” · group by plant · dates in Berlin time`. */
export function reshapeFact(t: TFunction, results: unknown): string {
  const calls = expressionsOf(results).flatMap((source) => {
    const parsed = parseExpression(source)
    return parsed.ok ? [...callsIn(parsed.expr)] : []
  })
  const said = [...rowsOf(t, results), ...calls.sort((a, b) => rankOf(a) - rankOf(b)).flatMap((call) => partWords(t, call) || [])]
  if (said.length > 0) return [...new Set(said)].join(' · ')
  const names = typeof results === 'object' && results !== null && !Array.isArray(results) ? Object.keys(results) : []
  return names.length > 0 ? t('studio.words.reshape.gives', { names: formatList(names) }) : '…'
}
