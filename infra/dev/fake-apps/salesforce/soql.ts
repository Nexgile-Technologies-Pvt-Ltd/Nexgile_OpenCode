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
}

export class SoqlError extends Error {
  constructor(readonly code: 'MALFORMED_QUERY' | 'INVALID_FIELD' | 'INVALID_TYPE' | 'INVALID_QUERY_FILTER_OPERATOR', message: string) {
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

type Test = (row: Row) => boolean
type Literal = { is: 'text'; value: string } | { is: 'word'; value: string }

export interface Asked {
  object: AskedObject
  /** Every record as it goes into the answer, with those that are linked inside. */
  records: Array<Record<string, unknown>>
}

const DAY = /^\d{4}-\d\d-\d\d$/
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/
const NUMBER = /^[+-]?\d+(?:\.\d+)?$/
const TEXTS = new Set<FieldKind>(['string', 'textarea', 'email', 'phone', 'url', 'picklist', 'combobox', 'multipicklist'])
const NUMBERS = new Set<FieldKind>(['int', 'double', 'currency', 'percent'])
/** The first 15 signs name a record, the last three only check them. */
export const shortId = (id: string): string => id.slice(0, 15)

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
  const sign = (value: string): boolean => {
    if (peek()?.kind !== 'sign' || peek()!.value !== value) return false
    at++
    return true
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

  need('SELECT')
  const selected = [name()]
  while (sign(',')) selected.push(name())
  need('FROM')
  const asked = name()
  const object = world.at(asked)
  if (!object) throw new SoqlError('INVALID_TYPE', `sObject type '${asked}' is not supported. If you are attempting to use a custom object, be sure to append the '__c' after the entity name. Please reference your WSDL or the describe call for the appropriate names.`)

  /** A field, by its way from the record: `Contact.Name`. */
  function wayTo(path: string): { field: AskedField; read(row: Row): Value; ways: Array<{ way: string; id: string }> } {
    const steps = path.split('.')
    const last = steps.pop()!
    const ways: Array<{ way: string; id: string }> = []
    let there: AskedObject = object!
    let isSomebody = false
    for (const step of steps) {
      const over: AskedField | undefined = there.fields.find((one) => one.way?.toLowerCase() === step.toLowerCase())
      const next: AskedObject | null = over?.to ? world.at(over.to[0]!) : null
      if (!over || !next) throw new SoqlError('INVALID_FIELD', `Didn't understand relationship '${step}' in field path. If you are attempting to use a custom relationship, be sure to append the '__r' after the custom relationship name. Please reference your WSDL or the describe call for the appropriate names.`)
      ways.push({ way: over.way!, id: over.name })
      isSomebody = over.to!.length > 1
      there = next
    }
    // of a user or a queue, only what both have can be asked for: the kind "Name" stands for each of them, and calls the number of a case its name
    const own = isSomebody ? (['Name', 'Type'] as const).find((one) => one.toLowerCase() === last.toLowerCase()) : undefined
    const field: AskedField | undefined = own ? { name: own, type: 'string' } : isSomebody && last.toLowerCase() !== 'id' ? undefined : there.fields.find((one) => one.name.toLowerCase() === last.toLowerCase())
    if (!field) throw new SoqlError('INVALID_FIELD', `\n${source.slice(0, 80)}\nERROR at Row:1:Column:${source.indexOf(last) + 1}\nNo such column '${last}' on entity '${isSomebody ? 'Name' : there.name}'. If you are attempting to use a custom field, be sure to append the '__c' after the custom field name. Please reference your WSDL or the describe call for the appropriate names.`)
    const read = (row: Row): Value => {
      let [one, kind]: [Row | undefined, string | null] = [row, null]
      for (const { id } of ways) {
        const number: Value = one?.get(id) ?? null
        const next: ReturnType<AskedWorld['row']> = typeof number === 'string' ? world.row(number) : null
        one = next?.row
        kind = next?.object ?? null
      }
      if (own === 'Type') return kind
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

  function comparison(): Test {
    const path = name()
    const { field, read } = wayTo(path)
    if (field.isLong || field.type === 'base64' || field.type === 'address') throw new SoqlError('INVALID_FIELD', `field '${field.name}' can not be filtered in a query call`)
    const isId = field.type === 'id' || field.type === 'reference'
    const there = (row: Row) => thereIs(field, read(row))
    const same = (value: Value) => (isId ? value : small(value))
    const listed = (): Value[] => {
      if (!sign('(')) throw bad()
      const all = [valueFor(field, literal())]
      while (sign(',')) all.push(valueFor(field, literal()))
      if (!sign(')')) throw bad()
      return all.map(same)
    }
    if (take('IN')) {
      const all = listed()
      return (row) => all.includes(there(row))
    }
    if (take('NOT', 'IN')) {
      const all = listed()
      return (row) => !all.includes(there(row))
    }
    if (isWord('INCLUDES') || isWord('EXCLUDES')) {
      if (field.type !== 'multipicklist') throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on field '${field.name}'`)
      const isIn = take('INCLUDES') || !take('EXCLUDES')
      const all = listed().map((one) => String(one).split(';'))
      return (row) => {
        const chosen = String(there(row) ?? '').split(';')
        return all.some((one) => one.every((choice) => chosen.includes(choice))) === isIn
      }
    }
    if (take('LIKE')) {
      if (!TEXTS.has(field.type) || field.type === 'multipicklist') throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on ${isId ? 'id' : field.type} field`)
      const wanted = String(valueFor(field, literal(), true) ?? '').toLowerCase()
      const pattern = new RegExp(`^${wanted.replace(/\\([\\%_])|([%_])|([.*+?^${}()|[\]/-])/gu, (_, own: string | undefined, any: string | undefined, other: string | undefined) => (own !== undefined ? (own === '\\' ? '\\\\' : own) : any === '%' ? '[^]*' : any === '_' ? '[^]' : `\\${other!}`))}$`)
      return (row) => pattern.test(String(there(row) ?? ''))
    }
    const how = ['<=', '>=', '!=', '<>', '=', '<', '>'].find((one) => sign(one))
    if (how === undefined) throw bad()
    if (field.type === 'multipicklist' && !['=', '!=', '<>'].includes(how)) throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on field '${field.name}'`)
    if ((isId || field.type === 'boolean') && !['=', '!=', '<>'].includes(how)) throw new SoqlError('INVALID_QUERY_FILTER_OPERATOR', `invalid operator on ${isId ? 'id' : 'boolean'} field`)
    const value = same(valueFor(field, literal()))
    return (row) => {
      const mine = there(row)
      if (how === '=') return mine === value
      if (how === '!=' || how === '<>') return mine !== value
      if (mine === null || value === null) return false
      return how === '<' ? mine < value : how === '>' ? mine > value : how === '<=' ? mine <= value : mine >= value
    }
  }
  function one(): Test {
    if (take('NOT')) {
      const test = one()
      return (row) => !test(row)
    }
    if (!sign('(')) return comparison()
    const inside = condition()
    if (!sign(')')) throw bad()
    return inside
  }
  /** AND and OR beside each other need brackets, as over there. */
  function condition(): Test {
    const all = [one()]
    const word = ['AND', 'OR'].find((way) => isWord(way))
    if (word === undefined) return all[0]!
    while (take(word)) all.push(one())
    if (isWord('AND') || isWord('OR')) throw bad()
    return word === 'AND' ? (row) => all.every((test) => test(row)) : (row) => all.some((test) => test(row))
  }

  const columns = selected.map((path) => ({ path, ...wayTo(path) }))
  const twice = selected.find((path, index) => selected.findIndex((other) => other.toLowerCase() === path.toLowerCase()) !== index)
  if (twice !== undefined) throw new SoqlError('INVALID_FIELD', `duplicate field selected: ${twice}`)
  const test: Test = take('WHERE') ? condition() : () => true
  const order: Array<{ read(row: Row): Value; down: boolean; last: boolean }> = []
  if (take('ORDER', 'BY')) {
    do {
      const { field, read } = wayTo(name())
      if (field.isLong) throw new SoqlError('INVALID_FIELD', `field '${field.name}' can not be sorted in a query call`)
      const down = take('DESC')
      if (!down) take('ASC')
      const last = take('NULLS', 'LAST')
      if (!last) take('NULLS', 'FIRST')
      order.push({ read: (row) => thereIs(field, read(row)), down, last })
    } while (sign(','))
  }
  const most = take('LIMIT') ? whole() : Infinity
  const skipped = take('OFFSET') ? whole() : 0
  if (skipped > 2_000) throw new SoqlError('MALFORMED_QUERY', 'Maximum SOQL offset allowed is 2000')
  if (peek()) throw bad()

  const rows = object.rows.filter(test)
  if (order.length > 0)
    rows.sort((a, b) => {
      for (const { read, down, last } of order) {
        const [x, y] = [read(a), read(b)]
        if (x === y) continue
        if (x === null || y === null) return (x === null) === last ? 1 : -1
        return (x < y ? -1 : 1) * (down ? -1 : 1)
      }
      return 0
    })
  const records = rows.slice(skipped, skipped + most).map((row) => {
    const record: Record<string, unknown> = { attributes: link(object.name, row) }
    for (const { field, read, ways } of columns) {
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
      if (from) place[field.name] = world.shown(field.type, read(row))
    }
    return record
  })
  return { object, records }
}
