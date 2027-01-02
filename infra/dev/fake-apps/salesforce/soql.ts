/**
 * The part of SOQL that a program needs to find records: SELECT with fields of a record that is linked, FROM, WHERE with AND, OR, NOT and
 * brackets, ORDER BY, LIMIT and OFFSET. A text without its quotes, a sign that is not escaped, a field that nobody has or may see, and a value of
 * another kind are refused with the codes of the vendor, so a question that somebody has put together carelessly does not work here either.
 *
 * https://developer.salesforce.com/docs/atlas.en-us.soql_sosl.meta/soql_sosl/sforce_api_calls_soql_select.htm
 */
export type FieldKind =
  | 'id' | 'string' | 'textarea' | 'boolean' | 'int' | 'double' | 'currency' | 'percent' | 'date' | 'datetime' | 'email' | 'phone' | 'url' | 'picklist' | 'combobox' | 'multipicklist' | 'reference' | 'base64' | 'address'
export type Value = string | number | boolean | null
export interface AskedField {
  name: string
  type: FieldKind
  /** The object that a reference leads to, and the name of the way: `Contact` for `ContactId`. More than one: a user or a queue. */
  to?: readonly string[] | undefined
  way?: string | undefined
  /** What people see of each choice. */
  choices?: ReadonlyArray<readonly [value: string, label: string]> | undefined
  /** A long text can be read, and nobody can ask for it. */
  isLong?: boolean | undefined
}
export type Row = ReadonlyMap<string, Value>
export interface AskedObject {
  name: string
  /** Only those that the account may see. */
  fields: readonly AskedField[]
  rows: readonly Row[]
}
/** `at`: the object with this name in any spelling, or null. `row`: the record with this number, wherever it is. */
export interface AskedWorld {
  at(name: string): AskedObject | null
  row(id: string): { object: string; row: Row } | null
  /** A value as it stands in an answer. */
  shown(type: FieldKind, value: Value): Value
  now(): Date
  /** How much of each currency goes for one of the company's own, which is the first. */
  rates(): Readonly<Record<string, number>>
}

export class SoqlError extends Error {
  constructor(readonly code: 'MALFORMED_QUERY' | 'INVALID_FIELD' | 'INVALID_TYPE' | 'INVALID_QUERY_FILTER_OPERATOR' | 'EXCEEDED_ID_LIMIT', message: string) {
    super(message)
  }
}

// ── Reading a question ───────────────────────────────────────────────────────────────────

type Token = { kind: 'word' | 'text' | 'sign'; value: string; at: number }
const ESCAPES: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '"': '"', "'": "'", '\\': '\\' }
/** In LIKE, "\%" and "\_" stay as they are, so that they mean a sign and not any sign. */
function textAt(source: string, from: number): { value: string; end: number } {
  let value = ''
  for (let at = from + 1; at < source.length; at++) {
    const sign = source[at]!
    if (sign === "'") return { value, end: at + 1 }
    if (sign === '\n' || sign === '\r') break
    if (sign !== '\\') {
      value += sign
      continue
    }
    const next = source[++at] ?? ''
    if (next === '%' || next === '_') value += `\\${next}`
    else if (next.toLowerCase() === 'u' && /^[0-9a-fA-F]{4}$/.test(source.slice(at + 1, at + 5))) {
      value += String.fromCharCode(Number.parseInt(source.slice(at + 1, at + 5), 16))
      at += 4
    } else if (Object.hasOwn(ESCAPES, next.toLowerCase())) value += next === '\\' ? '\\\\' : ESCAPES[next.toLowerCase()]!
    else throw new SoqlError('MALFORMED_QUERY', `Illegal string literal. Line has an invalid escape sequence: \\${next}`)
  }
  throw new SoqlError('MALFORMED_QUERY', "line 1:0 mismatched character '<EOF>' expecting '''")
}
const plain = (value: string): string => value.replaceAll('\\\\', '\\')

function tokensOf(source: string): Token[] {
  const all: Token[] = []
  for (let at = 0; at < source.length; ) {
    const rest = source.slice(at)
    const space = /^\s+/.exec(rest)
    if (space) {
      at += space[0].length
      continue
    }
    if (rest[0] === "'") {
      const { value, end } = textAt(source, at)
      all.push({ kind: 'text', value, at })
      at = end
      continue
    }
    const word = /^[A-Za-z0-9_.:+-]+/.exec(rest)?.[0]
    const sign = word ?? /^(?:<=|>=|!=|<>|[=<>(),])/.exec(rest)?.[0]
    if (sign === undefined) throw new SoqlError('MALFORMED_QUERY', `unexpected token: '${rest[0]}'`)
    all.push({ kind: word === undefined ? 'sign' : 'word', value: sign, at })
    at += sign.length
  }
  return all
}

/** What a condition is about: a record, or a group of them. */
interface Subject { row: Row; rows: readonly Row[]; /** By what this line of the answer is grouped. Null: it is one record. */ by: ReadonlySet<string> | null }
type Test = (subject: Subject) => boolean
type Literal = { is: 'text'; value: string } | { is: 'word'; value: string }
/** One side of a condition, or one column. */
interface Side {
  text: string
  /** As a field that a value can be compared with. */
  field: AskedField
  value(subject: Subject): Value
  isSum: boolean
  /** The last name on its way, for a line that stands for a group. */
  called: string | null
  ways: Array<{ way: string; id: string }>
}
interface Range { from: Value; to: Value }

export interface Asked {
  object: AskedObject
  /** Every record as it goes into the answer, with those that are linked inside. */
  records: Array<Record<string, unknown>>
  /** `SELECT COUNT()`: the answer has only this number. */
  count: number | null
  /** "Aggregate query does not support queryMore()" */
  isGrouped: boolean
}

const DAY = /^\d{4}-\d\d-\d\d$/
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/
const NUMBER = /^[+-]?\d+(?:\.\d+)?$/
const TEXTS = new Set<FieldKind>(['string', 'textarea', 'email', 'phone', 'url', 'picklist', 'combobox', 'multipicklist'])
const NUMBERS = new Set<FieldKind>(['int', 'double', 'currency', 'percent'])
/** "GROUP BY" refuses a field of these kinds. */
export const UNGROUPED: ReadonlySet<FieldKind> = new Set(['datetime', 'currency', 'double', 'percent', 'base64', 'address', 'multipicklist'])
/** The first 15 signs name a record, the last three only check them. */
export const shortId = (id: string): string => id.slice(0, 15)

const DAY_MS = 86_400_000
/** Days in UTC, weeks from Monday: over there both go by the settings of the person. The years begin in January. */
function rangeOf(word: string, now: Date): [number, number] | null {
  const [name = '', count] = word.toUpperCase().replace('FISCAL_', '').split(':')
  const n = Number(count)
  const [year, month, day] = [now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()]
  const units: Record<string, (by: number) => number> = {
    DAY: (by) => Date.UTC(year, month, day + by), WEEK: (by) => Date.UTC(year, month, day - ((now.getUTCDay() + 6) % 7) + by * 7), MONTH: (by) => Date.UTC(year, month + by, 1),
    QUARTER: (by) => Date.UTC(year, month - (month % 3) + by * 3, 1), YEAR: (by) => Date.UTC(year + by, 0, 1),
  }
  const one = { YESTERDAY: -1, TODAY: 0, TOMORROW: 1 }[name]
  if (one !== undefined) return [units.DAY!(one), units.DAY!(one + 1)]
  if (name === 'LAST_90_DAYS') return [units.DAY!(-90), units.DAY!(1)]
  if (name === 'NEXT_90_DAYS') return [units.DAY!(1), units.DAY!(91)]
  const near = /^(LAST|THIS|NEXT)_(WEEK|MONTH|QUARTER|YEAR)$/.exec(name)
  if (near && count === undefined) { const by = { LAST: -1, THIS: 0, NEXT: 1 }[near[1]!]!; return [units[near[2]!]!(by), units[near[2]!]!(by + 1)] }
  const far = /^(LAST|NEXT)_N_(DAY|WEEK|MONTH|QUARTER|YEAR)S$/.exec(name), ago = /^N_(DAY|WEEK|MONTH|QUARTER|YEAR)S_AGO$/.exec(name)
  if (!/^\d+$/.test(count ?? '')) return null
  if (far) { const unit = units[far[2]!]!; return far[1] === 'NEXT' ? [unit(1), unit(1 + n)] : [unit(-n), unit(far[2] === 'DAY' ? 1 : 0)] }
  return ago ? [units[ago[1]!]!(-n), units[ago[1]!]!(1 - n)] : null
}
const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10)
const OF_DAYS: Readonly<Record<string, (at: Date) => number>> = {
  CALENDAR_YEAR: (at) => at.getUTCFullYear(), CALENDAR_MONTH: (at) => at.getUTCMonth() + 1, CALENDAR_QUARTER: (at) => Math.floor(at.getUTCMonth() / 3) + 1, DAY_IN_MONTH: (at) => at.getUTCDate(), DAY_IN_WEEK: (at) => at.getUTCDay() + 1,
  DAY_IN_YEAR: (at) => Math.round((Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()) - Date.UTC(at.getUTCFullYear(), 0, 1)) / DAY_MS) + 1, HOUR_IN_DAY: (at) => at.getUTCHours(), WEEK_IN_MONTH: (at) => Math.ceil(at.getUTCDate() / 7),
}
const ofDay = (name: string, at: Date): number | null => name === 'WEEK_IN_YEAR' ? Math.ceil(OF_DAYS.DAY_IN_YEAR!(at) / 7) : OF_DAYS[name.replace('FISCAL_', 'CALENDAR_')]?.(at) ?? null
const isOfDays = (name: string): boolean => name === 'DAY_ONLY' || ofDay(name, new Date(0)) !== null
const SUMS = ['COUNT', 'COUNT_DISTINCT', 'SUM', 'AVG', 'MIN', 'MAX']

export function ask(source: string, world: AskedWorld, link: (object: string, row: Row) => Record<string, unknown>): Asked {
  const tokens = tokensOf(source)
  let at = 0
  const peek = (ahead = 0) => tokens[at + ahead]
  const bad = (token = peek()): SoqlError => new SoqlError('MALFORMED_QUERY', token ? `unexpected token: '${token.value}'` : "unexpected token: '<EOF>'")
  const isWord = (...words: string[]) => words.every((word, index) => peek(index)?.kind === 'word' && peek(index)!.value.toUpperCase() === word)
  const take = (...words: string[]): boolean => {
    if (!isWord(...words)) return false
    at += words.length
    return true
  }
  const need = (...words: string[]) => {
    if (!take(...words)) throw bad()
  }
  const isSign = (value: string, ahead = 0) => peek(ahead)?.kind === 'sign' && peek(ahead)!.value === value
  const sign = (value: string): boolean => {
    if (!isSign(value)) return false
    at++
    return true
  }
  const needSign = (value: string) => {
    if (!sign(value)) throw bad()
  }
  const name = (): string => {
    const token = peek()
    if (token?.kind !== 'word' || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/.test(token.value)) throw bad()
    at++
    return token.value
  }
  const whole = (): number => {
    const token = peek()
    if (token?.kind !== 'word' || !/^\d+$/.test(token.value)) throw bad()
    at++
    return Number(token.value)
  }

  /** The kind behind FROM, with its other name. A question inside of another one has its own. */
  let there: { object: AskedObject; names: string[] }
  function from(): void {
    const asked = name()
    const object = world.at(asked)
    if (!object) throw new SoqlError('INVALID_TYPE', `sObject type '${asked}' is not supported. If you are attempting to use a custom object, be sure to append the '__c' after the entity name. Please reference your WSDL or the describe call for the appropriate names.`)
    const isEnd = ['WHERE', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET', 'HAVING', 'USING', 'WITH', 'FOR', 'UPDATE'].some((word) => isWord(word))
    there = { object, names: [asked.toLowerCase(), ...(peek()?.kind === 'word' && !isEnd ? [name().toLowerCase()] : [])] }
  }

  /** A field, by its way from the record: `Contact.Name`. */
  function wayTo(path: string): { field: AskedField; read(row: Row): Value; ways: Array<{ way: string; id: string }> } {
    const steps = path.split('.')
    if (steps.length > 1 && there.names.includes(steps[0]!.toLowerCase())) steps.shift()
    const last = steps.pop()!
    const ways: Array<{ way: string; id: string }> = []
    let kind: AskedObject = there.object
    let isSomebody = false
    for (const step of steps) {
      const over: AskedField | undefined = kind.fields.find((one) => one.way?.toLowerCase() === step.toLowerCase())
      const next: AskedObject | null = over?.to ? world.at(over.to[0]!) : null
      if (!over || !next) throw new SoqlError('INVALID_FIELD', `Didn't understand relationship '${step}' in field path. If you are attempting to use a custom relationship, be sure to append the '__r' after the custom relationship name. Please reference your WSDL or the describe call for the appropriate names.`)
      ways.push({ way: over.way!, id: over.name })
      isSomebody = over.to!.length > 1
      kind = next
    }
    // of a user or a queue, only what both have can be asked for: the kind "Name" stands for each of them, and calls the number of a case its name
    const own = isSomebody ? (['Name', 'Type'] as const).find((one) => one.toLowerCase() === last.toLowerCase()) : undefined
    const field: AskedField | undefined = own ? { name: own, type: 'string' } : isSomebody && last.toLowerCase() !== 'id' ? undefined   : kind.fields.find((one) => one.name.toLowerCase() === last.toLowerCase())
    if (!field) throw new SoqlError('INVALID_FIELD', `\n${source.slice(0, 80)}\nERROR at Row:1:Column:${source.indexOf(last) + 1}\nNo such column '${last}' on entity '${isSomebody ? 'Name' : kind.name}'. If you are attempting to use a custom field, be sure to append the '__c' after the custom field name. Please reference your WSDL or the describe call for the appropriate names.`)
    const read = (row: Row): Value => {
      let [one, which]: [Row | undefined, string | null] = [row, null]
      for (const { id } of ways) {
        const number: Value = one?.get(id) ?? null
        const next: ReturnType<AskedWorld['row']> = typeof number === 'string' ? world.row(number) : null
        one = next?.row
        which = next?.object ?? null
      }
      if (own === 'Type') return which
      if (own === 'Name') return one?.get('Name') ?? one?.get('CaseNumber') ?? one?.get('Subject') ?? null
      return one?.get(field.name) ?? null
    }
    return { field, read, ways }
  }

  const literal = (): Literal => {
    const token = peek()
    if (!token || token.kind === 'sign') throw bad()
    at++
    return { is: token.kind, value: token.value }
  }
  /** What a value means for this field, or why it cannot stand there. */
  function valueFor(field: AskedField, { is, value }: Literal, isLike = false): Value {
    const wrong = (kind: string) => new SoqlError('INVALID_FIELD', `value of filter criterion for field '${field.name}' must be of type ${kind}${is === 'text' ? ' and should not be enclosed in quotes' : ''}`)
    if (is === 'word' && value.toLowerCase() === 'null') return null
    if (field.type === 'id' || field.type === 'reference') {
      if (is !== 'text') throw bad({ kind: 'word', value, at: 0 })
      if (!/^[A-Za-z0-9]{15}(?:[A-Za-z0-9]{3})?$/.test(value)) throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid ID field: ${value}`)
      return shortId(value)
    }
    if (TEXTS.has(field.type)) {
      if (is !== 'text') throw new SoqlError('INVALID_FIELD', `value of filter criterion for field '${field.name}' must be of type string and should be enclosed in quotes`)
      if (isLike) return value
      if (/^(?:[^\\]|\\\\)*\\[%_]/.test(value)) throw new SoqlError('MALFORMED_QUERY', 'Illegal string literal. Line has an invalid escape sequence: \\% and \\_ go with LIKE only')
      return plain(value)
    }
    if (is === 'text') throw wrong(NUMBERS.has(field.type) ? 'double' : field.type === 'datetime' ? 'dateTime' : field.type)
    if (field.type === 'boolean') {
      if (!/^(?:true|false)$/i.test(value)) throw wrong('boolean')
      return value.toLowerCase() === 'true'
    }
    if (field.type === 'date') {
      if (!DAY.test(value)) throw wrong('date')
      return value
    }
    if (field.type === 'datetime') {
      if (!TIME.test(value)) throw wrong('dateTime')
      return Date.parse(value)
    }
    if (!NUMBER.test(value)) throw wrong('double')
    return Number(value)
  }
  const thereIs = (field: AskedField, value: Value): Value => {
    if (value === null) return null
    if (field.type === 'id' || field.type === 'reference') return shortId(String(value))
    return field.type === 'datetime' ? Date.parse(String(value)) : TEXTS.has(field.type) ? String(value).toLowerCase() : value
  }
  const small = (value: Value): Value => (typeof value === 'string' ? value.toLowerCase() : value)


  /** A field, or a function of one. `place`: a sum has no place behind WHERE and GROUP BY. */
  function side(place: 'select' | 'where' | 'group' | 'having' | 'order'): Side {
    const word = name()
    if (!isSign('(')) {
      const { field, read, ways } = wayTo(word)
      return { text: word, field, value: ({ row }) => read(row), isSum: false, called: field.name, ways }
    }
    const upper = word.toUpperCase()
    at++
    const made = (field: Partial<AskedField>, inside: string, value: Side['value'], isSum = false): Side => {
      needSign(')')
      return { text: `${upper}(${inside})`, field: { name: `${upper}(${inside})`, type: 'double', ...field }, value, isSum, called: null, ways: [] }
    }
    if (SUMS.includes(upper) && place !== 'where' && place !== 'group') {
      const path = name()
      const { field, read } = wayTo(path)
      const money = (row: Row) => { const [first] = Object.keys(world.rates()); const mine = read(row); return field.type === 'currency' && typeof mine === 'number' ? mine / (world.rates()[String(row.get('CurrencyIsoCode') ?? first)] ?? 1) : mine }
      if (field.isLong) throw new SoqlError('INVALID_FIELD', `field ${field.name} does not support aggregate operator ${upper}`)
      if (['SUM', 'AVG'].includes(upper) && !NUMBERS.has(field.type)) throw new SoqlError('INVALID_FIELD', `field ${field.name} does not support aggregate operator ${upper}`)
      return made(upper.startsWith('COUNT') ? { type: 'int' } : { type: field.type }, path, ({ rows }) => {
        const all = rows.map(money).filter((one) => one !== null)
        if (upper === 'COUNT') return all.length
        if (upper === 'COUNT_DISTINCT') return new Set(all.map((one) => (typeof one === 'string' ? one.toLowerCase() : one))).size
        if (all.length === 0) return null
        if (upper === 'MIN' || upper === 'MAX') return all.reduce((a, b) => ((upper === 'MIN' ? b < a : b > a) ? b : a))
        // over there an amount is added up as a decimal
        const total = Math.round((all as number[]).reduce((a, b) => a + b, 0) * 1e6) / 1e6
        return upper === 'SUM' ? total : total / all.length
      }, true)
    }
    if (isOfDays(upper)) {
      const isZoned = take('CONVERTTIMEZONE')
      if (isZoned) needSign('(')
      const path = name()
      if (isZoned) needSign(')')
      const { field, read } = wayTo(path)
      if (!['date', 'datetime'].includes(field.type) || (upper === 'DAY_ONLY' && field.type !== 'datetime')) throw new SoqlError('INVALID_FIELD', `field '${field.name}' does not support ${upper}`)
      return made(upper === 'DAY_ONLY' ? { type: 'date' } : { type: 'int' }, path, ({ row }) => { const mine = read(row); return mine === null ? null : upper === 'DAY_ONLY' ? dayOf(Date.parse(String(mine))) : ofDay(upper, new Date(String(mine))) })
    }
    if (upper === 'TOLABEL' || (upper === 'FORMAT' && place === 'select')) {
      const { field, read } = wayTo(name())
      const read2 = (row: Row): Value => { const mine = read(row); return mine === null ? null : upper === 'TOLABEL' ? (field.choices?.find(([value]) => value === mine)?.[1] ?? mine) : typeof mine === 'number' ? mine.toLocaleString('en-US') : String(world.shown(field.type, mine)) }
      return { ...made({ name: field.name, type: 'string' }, field.name, ({ row }) => read2(row)), called: field.name }
    }
    if (upper === 'GROUPING' && (place === 'select' || place === 'having' || place === 'order')) {
      const path = name()
      return made({ type: 'int' }, path, ({ by }) => (by?.has(path.toLowerCase()) ? 0 : 1), true)
    }
    throw bad(tokens[at - 2])
  }

  function comparison(place: 'where' | 'having'): Test {
    const { field, value: read } = side(place)
    if (field.isLong || field.type === 'base64' || field.type === 'address') throw new SoqlError('INVALID_FIELD', `field '${field.name}' can not be filtered in a query call`)
    const isId = field.type === 'id' || field.type === 'reference'
    const mineOf = (subject: Subject) => thereIs(field, read(subject))
    const same = (value: Value) => (isId ? value : small(value))
    const listed = (): Value[] => {
      needSign('(')
      const all = [valueFor(field, literal())]
      while (sign(',')) all.push(valueFor(field, literal()))
      needSign(')')
      return all.map(same)
    }
    /** "A semi-join": the numbers that another question gives. */
    const inner = (): Value[] => {
      if (!isId || place === 'having') throw bad()
      at += 2
      const [outside, path] = [there, name()]
      need('FROM')
      from()
      const { field: column, read: one } = wayTo(path)
      if (column.type !== 'id' && column.type !== 'reference') throw new SoqlError('INVALID_FIELD', `The inner select field '${column.name}' must be an ID or a reference`)
      const test: Test = take('WHERE') ? condition('where') : () => true
      needSign(')')
      const found = there.object.rows.filter((row) => test({ row, rows: [row], by: null })).map((row) => thereIs(column, one(row))).filter((one) => one !== null)
      there = outside
      return found
    }
    const isIn = take('IN')
    if (isIn || take('NOT', 'IN')) {
      const all = isSign('(') && peek(1)?.kind === 'word' && peek(1)!.value.toUpperCase() === 'SELECT' ? inner() : listed()
      return (subject) => all.includes(mineOf(subject)) === isIn
    }
    if (isWord('INCLUDES') || isWord('EXCLUDES')) {
      if (field.type !== 'multipicklist') throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on field '${field.name}'`)
      const wants = take('INCLUDES') || !take('EXCLUDES')
      const all = listed().map((one) => String(one).split(';'))
      return (subject) => {
        const chosen = String(mineOf(subject) ?? '').split(';')
        return all.some((one) => one.every((choice) => chosen.includes(choice))) === wants
      }
    }
    if (take('LIKE')) {
      if (!TEXTS.has(field.type) || field.type === 'multipicklist') throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on ${isId ? 'id' : field.type} field`)
      const wanted = String(valueFor(field, literal(), true) ?? '').toLowerCase()
      const pattern = new RegExp(`^${wanted.replace(/\\([\\%_])|([%_])|([.*+?^${}()|[\]/-])/gu, (_, own: string | undefined, any: string | undefined, other: string | undefined) => (own !== undefined ? (own === '\\' ? '\\\\' : own) : any === '%' ? '[^]*' : any === '_' ? '[^]' : `\\${other!}`))}$`)
      return (subject) => pattern.test(String(mineOf(subject) ?? ''))
    }
    const how = ['<=', '>=', '!=', '<>', '=', '<', '>'].find((one) => sign(one))
    if (how === undefined) throw bad()
    if (field.type === 'multipicklist' && !['=', '!=', '<>'].includes(how)) throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on field '${field.name}'`)
    if ((isId || field.type === 'boolean') && !['=', '!=', '<>'].includes(how)) throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on ${isId ? 'id' : 'boolean'} field`)
    const token = peek()
    const range = token?.kind === 'word' && (field.type === 'date' || field.type === 'datetime') ? rangeOf(token.value, world.now()) : null
    if (range) {
      at++
      const { from: begins, to: ends }: Range = field.type === 'date' ? { from: dayOf(range[0]), to: dayOf(range[1]) } : { from: range[0], to: range[1] }
      return (subject) => {
        const mine = mineOf(subject)
        if (mine === null) return how === '!=' || how === '<>'
        const isInside = mine >= begins! && mine < ends!
        return how === '=' ? isInside : how === '!=' || how === '<>' ? !isInside : how === '<' ? mine < begins! : how === '>' ? mine >= ends! : how === '<=' ? mine < ends! : mine >= begins!
      }
    }
    // "WHERE Amount > USD5000": more than what this is in the currency of the record
    const money = token?.kind === 'word' && field.type === 'currency' ? /^([A-Z]{3})(\d+(?:\.\d+)?)$/.exec(token.value) : null
    const rates = world.rates()
    if (money && (place === 'having' || Object.keys(rates).length < 2 || rates[money[1]!] === undefined)) throw bad()
    if (money) at++
    const value = money ? Number(money[2]) / rates[money[1]!]! : same(valueFor(field, literal()))
    return (subject) => {
      const own = mineOf(subject)
      const mine = money && typeof own === 'number' ? own / rates[String(subject.row.get('CurrencyIsoCode'))]! : own
      if (how === '=') return mine === value
      if (how === '!=' || how === '<>') return mine !== value
      if (mine === null || value === null) return false
      return how === '<' ? mine < value : how === '>' ? mine > value : how === '<=' ? mine <= value : mine >= value
    }
  }
  function one(place: 'where' | 'having'): Test {
    if (take('NOT')) {
      const test = one(place)
      return (subject) => !test(subject)
    }
    if (!sign('(')) return comparison(place)
    const inside = condition(place)
    needSign(')')
    return inside
  }
  /** AND and OR beside each other need brackets, as over there. */
  function condition(place: 'where' | 'having'): Test {
    const all = [one(place)]
    const word = ['AND', 'OR'].find((way) => isWord(way))
    if (word === undefined) return all[0]!
    while (take(word)) all.push(one(place))
    if (isWord('AND') || isWord('OR')) throw bad()
    return word === 'AND' ? (subject) => all.every((test) => test(subject)) : (subject) => all.some((test) => test(subject))
  }

  // ── The question ──────────────────────────────────────────────────────────────────────

  need('SELECT')
  const begins = at
  for (let depth = 0; !(depth === 0 && take('FROM')); at++) {
    if (!peek()) throw bad()
    if (isSign('(')) depth++
    else if (isSign(')')) depth--
  }
  from()
  const goesOn = at
  at = begins
  const isCount = isWord('COUNT') && isSign('(', 1) && isSign(')', 2)
  const columns: Array<Side & { other: string | null }> = []
  if (isCount) at += 3
  else {
    do columns.push({ ...side('select'), other: !isWord('FROM') && peek()?.kind === 'word' ? name() : null })
    while (sign(','))
  }
  if (!isWord('FROM')) throw bad()
  at = goesOn
  const { object } = there!
  const paths = columns.map(({ text, other }) => (other ?? text).toLowerCase())
  const twice = columns.find((_, index) => paths.indexOf(paths[index]!) !== index)
  if (twice !== undefined) throw new SoqlError('INVALID_FIELD', `duplicate ${twice.other ? 'alias' : 'field selected'}: ${twice.other ?? twice.text}`)
  const test: Test = take('WHERE') ? condition('where') : () => true

  let groups: Side[] | null = null
  let sets: Side[][] = []
  if (take('GROUP', 'BY')) {
    const way = ['ROLLUP', 'CUBE'].find((one) => isWord(one) && isSign('(', 1))
    if (way) at += 2
    groups = []
    do groups.push(side('group'))
    while (sign(','))
    if (way) needSign(')')
    for (const { field, text } of groups) if (field.isLong || UNGROUPED.has(field.type)) throw new SoqlError('INVALID_FIELD', `field '${text}' can not be grouped in a query call`)
    const all = groups
    sets = way === 'ROLLUP' ? [...all.keys(), all.length].reverse().map((count) => all.slice(0, count)) : way === 'CUBE' ? Array.from({ length: 2 ** all.length }, (_, mask) => all.filter((_, index) => (mask >> index) & 1)).reverse() : [all]
  }
  const hasSums = columns.some(({ isSum }) => isSum)
  const isGrouped = hasSums || groups !== null
  const grouped = new Set((groups ?? []).map(({ text }) => text.toLowerCase()))
  if (isGrouped) for (const { text, isSum } of columns) if (!isSum && !grouped.has(text.toLowerCase())) throw new SoqlError('MALFORMED_QUERY', `Field must be grouped or aggregated: ${text}`)
  let having: Test = () => true
  if (take('HAVING')) {
    if (groups === null) throw bad(tokens[at - 1])
    having = condition('having')
  }
  const order: Array<{ value(subject: Subject): Value; field: AskedField; down: boolean; last: boolean }> = []
  if (take('ORDER', 'BY')) {
    do {
      const { field, value, text, isSum } = side('order')
      if (field.isLong) throw new SoqlError('INVALID_FIELD', `field '${field.name}' can not be sorted in a query call`)
      if (isGrouped ? !isSum && !grouped.has(text.toLowerCase()) : isSum) throw new SoqlError('MALFORMED_QUERY', `Ordered field must be grouped or aggregated: ${text}`)
      const down = take('DESC')
      if (!down) take('ASC')
      const last = take('NULLS', 'LAST')
      if (!last) take('NULLS', 'FIRST')
      order.push({ value: (subject) => thereIs(field, value(subject)), field, down, last })
    } while (sign(','))
  }
  const hasLimit = isWord('LIMIT')
  const most = take('LIMIT') ? whole() : Infinity
  if (hasLimit && hasSums && groups === null) throw new SoqlError('MALFORMED_QUERY', 'Non-grouped query that uses overall aggregate functions cannot also use LIMIT')
  const skipped = take('OFFSET') ? whole() : 0
  if (skipped > 2_000) throw new SoqlError('MALFORMED_QUERY', 'Maximum SOQL offset allowed is 2000')
  if (peek()) throw bad()

  const rows = object.rows.filter((row) => test({ row, rows: [row], by: null }))
  if (isCount) return { object, records: [], count: Math.min(rows.length, most), isGrouped: false }
  const subjects: Subject[] = !isGrouped ? rows.map((row) => ({ row, rows: [row], by: null }))
    : groups === null ? [{ row: new Map(), rows, by: new Set() }]
      : sets.flatMap((set) => {
        const by = new Set(set.map(({ text }) => text.toLowerCase()))
        const found = new Map<string, Row[]>()
        for (const row of rows) {
          const key = JSON.stringify(set.map(({ field, value }) => thereIs(field, value({ row, rows: [row], by }))))
          found.set(key, [...(found.get(key) ?? []), row])
        }
        return [...found.values()].map((some) => ({ row: some[0]!, rows: some, by }))
      }).filter(having)
  if (order.length > 0)
    subjects.sort((a, b) => {
      for (const { value, down, last } of order) {
        const [x, y] = [value(a), value(b)]
        if (x === y) continue
        if (x === null || y === null) return (x === null) === last ? 1 : -1
        return (x < y ? -1 : 1) * (down ? -1 : 1)
      }
      return 0
    })
  const records = subjects.slice(skipped, skipped + most).map((subject) => {
    if (isGrouped) {
      let count = 0
      return {
        attributes: { type: 'AggregateResult' },
        ...Object.fromEntries(columns.map(({ text, field, value, isSum, other, called }) => [other ?? (isSum || called === null ? `expr${count++}` : called), !isSum && !subject.by!.has(text.toLowerCase()) ? null : world.shown(field.type, value(subject))])),
      }
    }
    const { row } = subject
    const record: Record<string, unknown> = { attributes: link(object.name, row) }
    for (const { field, value, ways, other } of columns) {
      let place = record
      let from: Row | undefined = row
      for (const { way, id } of ways) {
        const number: Value = from?.get(id) ?? null
        const next: ReturnType<AskedWorld['row']> = typeof number === 'string' ? world.row(number) : null
        from = next?.row
        // nobody is linked: the way leads to nothing
        if (!next) {
          place[way] = null
          break
        }
        place = (place[way] ??= { attributes: link(next.object, next.row) }) as Record<string, unknown>
      }
      if (from) place[other ?? field.name] = world.shown(field.type, value(subject))
    }
    return record
  })
  return { object, records, count: null, isGrouped }
}
