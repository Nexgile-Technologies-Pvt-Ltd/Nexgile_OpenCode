/**
 * What stands in a question in Cypher 5 in the place of a value, and the patterns of nodes: https://neo4j.com/docs/cypher-manual/current/expressions/.
 * A text is read by the grammar of the language and not by its look, so a name or a value that got into it does here what it does there.
 */
import { CALLS, type Graph, Item, keyOf, Node, order, Refused, Relation, same, syntax, typeOf, type Value, wrongType } from './cypher-values.ts'
import { isObject, piecesOf, Reader } from './shelf.ts'

export type Env = Record<string, Value>
export type Term = (row: Env) => Value
interface NodeForm { name: string | null; labels: string[]; values: Term | null }
interface WayForm { name: string | null; types: string[]; to: 'out' | 'in' | 'both'; values: Term | null }
export interface Pattern { nodes: NodeForm[]; ways: WayForm[] }
/** What is made of all rows of a group. */
interface Gathered { over: Term | null; isOnce: boolean; make(values: Value[]): Value }

const RULES = [['', /\s+/], ['', /\/\/[^\n]*|\/\*[\s\S]*?\*\//], ['text', /'(?:[^'\\]|\\[\s\S])*'|"(?:[^"\\]|\\[\s\S])*"/], ['name', /`(?:[^`]|``)*`/], ['number', /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/], ['parameter', /\$[\p{L}_][\p{L}\p{N}_]*/u], ['word', /[\p{L}_][\p{L}\p{N}_]*/u], ['sign', /<-|->|<=|>=|<>|::|\+=|[()[\]{}:,.|=<>+\-*/]/]] as const
const ESCAPED: Readonly<Record<string, string>> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }
export const isTrue = (value: Value): boolean | null => { if (value === null || typeof value === 'boolean') return value; throw wrongType(`Expected a Boolean, and it is ${typeOf(value)}`) }
const sum = (a: Value, b: Value): Value => {
  if (a === null || b === null) return null
  if (Array.isArray(a) || Array.isArray(b)) return [...(Array.isArray(a) ? a : [a]), ...(Array.isArray(b) ? b : [b])]
  if (typeof a === 'string' || typeof b === 'string') return CALLS.tostring!(a) as string + (CALLS.tostring!(b) as string)
  return calculated(a, b, (x, y) => x + y, (x, y) => x + y)
}
function calculated(a: Value, b: Value, whole: (x: bigint, y: bigint) => bigint, other: (x: number, y: number) => number): Value {
  if (a === null || b === null) return null
  if (typeof a === 'bigint' && typeof b === 'bigint') return whole(a, b)
  if (!['bigint', 'number'].includes(typeof a) || !['bigint', 'number'].includes(typeof b)) throw wrongType(`Cannot calculate with ${typeOf(a)} and ${typeOf(b)}`)
  return other(Number(a), Number(b))
}
const SIGNS: Readonly<Record<string, (a: Value, b: Value) => boolean | null>> = {
  '=': same, '<>': (a, b) => { const is = same(a, b); return is === null ? null : !is },
  ...Object.fromEntries(([['<', (way) => way < 0], ['<=', (way) => way <= 0], ['>', (way) => way > 0], ['>=', (way) => way >= 0]] as Array<[string, (way: number) => boolean]>).map(([sign, is]) => [sign, (a: Value, b: Value) => { const way = order(a, b); return way === null ? null : is(way) }])),
}
const GATHERED: Readonly<Record<string, (values: Value[]) => Value>> = {
  count: (values) => BigInt(values.length), collect: (values) => values, sum: (values) => values.reduce<Value>((all, one) => sum(all, one), 0n),
  max: (values) => values.reduce<Value>((most, one) => (most === null || (order(one, most) ?? 0) > 0 ? one : most), null), min: (values) => values.reduce<Value>((least, one) => (least === null || (order(one, least) ?? 0) < 0 ? one : least), null),
}

export abstract class Terms {
  protected readonly reader: Reader
  /** The variables that may be named here. */
  protected known = new Set<string>()
  /** Of the list that is being read, where it may have some. */
  protected gathered: Gathered[] | null = null

  constructor(text: string, private readonly given: Env, protected readonly graph: Graph) {
    // before it looks at anything else, the language reads a sign by its number
    const read = text.replaceAll(/\\u([0-9a-fA-F]{4})/g, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    this.reader = new Reader(piecesOf(read, RULES, (at) => syntax(`Invalid input '${read[at]}'`)), (what) => syntax(`Invalid input: ${what}`))
  }

  protected words(...all: string[]): boolean {
    if (this.reader.following(all.length).join(' ').toUpperCase() !== all.join(' ')) return false
    for (const one of all) this.reader.need(one)
    return true
  }
  /** Of a label, a property or a variable. */
  protected name(): string {
    const { reader } = this
    if (reader.next?.kind !== 'name') return reader.kind('word')
    const name = reader.kind('name').slice(1, -1).replaceAll('``', '`')
    if (name === '') throw syntax("'' is not a valid token name.")
    return name
  }
  protected variable(isNew = false): string {
    const name = this.name()
    if (isNew) this.known.add(name)
    else if (!this.known.has(name)) throw syntax(`Variable \`${name}\` not defined`)
    return name
  }
  /** With more variables for a while. */
  protected inside<T>(names: Iterable<string>, read: () => T): T {
    const before = this.known
    this.known = new Set([...before, ...names])
    try {
      return read()
    } finally {
      this.known = before
    }
  }

  protected term(): Term {
    return this.joined('OR', () => this.joined('AND', () => this.not()))
  }
  private joined(word: 'OR' | 'AND', next: () => Term): Term {
    const all = [next()]
    while (this.reader.take(word)) all.push(next())
    if (all.length === 1) return all[0]!
    const wins = word === 'OR'
    return (row) => { const each = all.map((one) => isTrue(one(row))); return each.includes(wins) ? wins : each.includes(null) ? null : !wins }
  }
  private not(): Term {
    if (!this.reader.take('NOT')) return this.compared()
    const one = this.not()
    return (row) => { const is = isTrue(one(row)); return is === null ? null : !is }
  }
  private compared(): Term {
    const { reader } = this
    let one = this.added()
    for (;;) {
      const left = one
      const sign = reader.next?.kind === 'sign' ? SIGNS[reader.next.text] : undefined
      if (sign) {
        reader.need(reader.next!.text)
        const right = this.added()
        one = (row) => sign(left(row), right(row))
      } else if (this.words('IS', 'NOT', 'NULL')) one = (row) => left(row) !== null
      else if (this.words('IS', 'NULL')) one = (row) => left(row) === null
      else if (this.words('IS', '::')) {
        // only what a list is, of whatever kind
        for (const part of ['LIST', '<', 'ANY', '>']) reader.need(part)
        one = (row) => { const value = left(row); return value === null || Array.isArray(value) }
      } else if (reader.take('IN')) {
        const right = this.added()
        one = (row) => {
          const [value, list] = [left(row), right(row)]
          if (list === null) return null
          if (!Array.isArray(list)) throw wrongType('IN needs a list')
          const each = list.map((other) => same(value, other))
          return each.includes(true) ? true : each.includes(null) ? null : false
        }
      } else if (this.words('STARTS', 'WITH')) one = this.ofTexts(left, (text, part) => text.startsWith(part))
      else if (this.words('ENDS', 'WITH')) one = this.ofTexts(left, (text, part) => text.endsWith(part))
      else if (reader.take('CONTAINS')) one = this.ofTexts(left, (text, part) => text.includes(part))
      else return one
    }
  }
  private ofTexts(left: Term, is: (text: string, part: string) => boolean): Term {
    const right = this.added()
    return (row) => { const [text, part] = [left(row), right(row)]; return typeof text === 'string' && typeof part === 'string' ? is(text, part) : null }
  }
  private added(): Term {
    let one = this.multiplied()
    for (;;) {
      const left = one
      const isMore = this.reader.is('+')
      if (!isMore && !this.reader.is('-')) return one
      this.reader.need(isMore ? '+' : '-')
      const right = this.multiplied()
      one = isMore ? (row) => sum(left(row), right(row)) : (row) => calculated(left(row), right(row), (x, y) => x - y, (x, y) => x - y)
    }
  }
  private multiplied(): Term {
    let one = this.signed()
    for (;;) {
      const left = one
      const isTimes = this.reader.is('*')
      if (!isTimes && !this.reader.is('/')) return one
      this.reader.need(isTimes ? '*' : '/')
      const right = this.signed()
      one = isTimes ? (row) => calculated(left(row), right(row), (x, y) => x * y, (x, y) => x * y) : (row) => calculated(left(row), right(row), (x, y) => x / y, (x, y) => x / y)
    }
  }
  private signed(): Term {
    if (!this.reader.take('-')) return this.of()
    const one = this.signed()
    return (row) => calculated(0n, one(row), (x, y) => x - y, (x, y) => x - y)
  }
  /** A value with what lies in it. */
  private of(): Term {
    const { reader } = this
    let one = this.one()
    for (;;) {
      const from = one
      if (reader.take('.')) {
        const name = this.name()
        one = (row) => fieldOf(from(row), name)
      } else if (reader.take('[')) {
        const at = this.term()
        reader.need(']')
        one = (row) => { const [value, where] = [from(row), at(row)]; return Array.isArray(value) && typeof where === 'bigint' ? (value.at(Number(where)) ?? null) : typeof where === 'string' ? fieldOf(value, where) : null }
      } else if (reader.is(':') && ['word', 'name'].includes(reader.later?.kind ?? '') && this.reader.following(1)[0] === ':') {
        const labels = this.labels()
        one = (row) => { const node = from(row); return node === null ? null : node instanceof Node && labels.every((label) => node.labels.has(label)) }
      } else return one
    }
  }
  protected labels(): string[] {
    const all: string[] = []
    while (this.reader.take(':')) all.push(this.name())
    return all
  }

  private one(): Term {
    const { reader } = this
    const { kind, text } = reader.next ?? { kind: '', text: '' }
    if (kind === 'text') {
      const value = reader.kind('text').slice(1, -1).replaceAll(/\\([\s\S])/g, (_, sign: string) => ESCAPED[sign] ?? sign)
      return () => value
    }
    if (kind === 'number') {
      const value = /^\d+$/.test(reader.kind('number')) ? BigInt(text) : Number(text)
      return () => value
    }
    if (kind === 'parameter') {
      const name = reader.kind('parameter').slice(1)
      if (!Object.hasOwn(this.given, name)) throw new Refused('Neo.ClientError.Statement.ParameterMissing', `Expected parameter(s): ${name}`)
      const value = this.given[name]!
      return () => value
    }
    if (reader.take('(')) {
      const one = this.term()
      reader.need(')')
      return one
    }
    if (reader.is('{')) return this.map()
    if (reader.take('[')) return this.list()
    if (kind === 'word' && !this.known.has(text)) {
      const word = text.toUpperCase()
      if (word === 'NULL' || word === 'TRUE' || word === 'FALSE') {
        reader.need(word)
        const value = word === 'NULL' ? null : word === 'TRUE'
        return () => value
      }
      if (word === 'CASE') return this.choice()
      if (word === 'EXISTS' && reader.later?.text === '{') return this.exists()
      if (['(', '.'].includes(reader.later?.text ?? '')) return this.call()
    }
    const name = this.variable()
    return (row) => row[name] ?? null
  }
  protected map(): Term {
    const { reader } = this
    const all: Array<[string, Term]> = []
    reader.need('{')
    if (!reader.is('}')) do {
      const name = this.name()
      reader.need(':')
      all.push([name, this.term()])
    } while (reader.take(','))
    reader.need('}')
    return (row) => Object.fromEntries(all.map(([name, one]) => [name, one(row)]))
  }
  /** `x IN list WHERE …` */
  private each(): { name: string; list: Term; fits: Term | null } {
    const name = this.name()
    this.reader.need('IN')
    return { name, list: this.term(), fits: this.reader.take('WHERE') ? this.inside([name], () => this.term()) : null }
  }
  private list(): Term {
    const { reader } = this
    if (reader.take(']')) return () => []
    if (reader.later?.text.toUpperCase() === 'IN') {
      const { name, list, fits } = this.each()
      const make = reader.take('|') ? this.inside([name], () => this.term()) : null
      reader.need(']')
      return (row) => {
        const all = list(row)
        if (all === null) return null
        if (!Array.isArray(all)) throw wrongType('IN needs a list')
        return all.map((value) => ({ ...row, [name]: value })).filter((one) => !fits || fits(one) === true).map((one) => (make ? make(one) : one[name]!))
      }
    }
    if (reader.is('(') && ['-', '<-'].includes(reader.following(4)[3] ?? '')) {
      const { pattern, names } = this.pattern()
      const make = this.inside(names, () => { reader.need('|'); return this.term() })
      reader.need(']')
      return (row) => [...this.found(row, [pattern])].map((one) => make(one))
    }
    const all = [this.term()]
    while (reader.take(',')) all.push(this.term())
    reader.need(']')
    return (row) => all.map((one) => one(row))
  }
  private choice(): Term {
    const { reader } = this
    reader.need('CASE')
    const all: Array<[Term, Term]> = []
    while (reader.take('WHEN')) {
      const when = this.term()
      reader.need('THEN')
      all.push([when, this.term()])
    }
    const other = reader.take('ELSE') ? this.term() : (): Value => null
    reader.need('END')
    return (row) => (all.find(([when]) => when(row) === true)?.[1] ?? other)(row)
  }
  private exists(): Term {
    const { reader } = this
    reader.need('EXISTS')
    reader.need('{')
    reader.take('MATCH')
    const { pattern, names } = this.pattern()
    const fits = reader.take('WHERE') ? this.inside(names, () => this.term()) : null
    reader.need('}')
    return (row) => { for (const one of this.found(row, [pattern])) if (!fits || fits(one) === true) return true; return false }
  }
  /** `db.index.vector.queryNodes` */
  protected called(): string {
    let name = this.reader.kind('word')
    while (this.reader.take('.')) name += `.${this.reader.kind('word')}`
    return name
  }
  protected arguments(): Term[] {
    const { reader } = this
    const all: Term[] = []
    reader.need('(')
    if (!reader.is(')')) do all.push(this.term())
    while (reader.take(','))
    reader.need(')')
    return all
  }
  private call(): Term {
    const { reader } = this
    const name = this.called().toLowerCase()
    if (name === 'any' || name === 'all' || name === 'none') {
      reader.need('(')
      const { name: its, list, fits } = this.each()
      reader.need(')')
      return (row) => {
        const all = list(row)
        if (!Array.isArray(all)) return null
        const each = all.map((value) => isTrue(fits!({ ...row, [its]: value })))
        const some = each.includes(true) ? true : each.includes(null) ? null : false
        return name === 'any' ? some : name === 'none' ? (some === null ? null : !some) : each.includes(false) ? false : each.includes(null) ? null : true
      }
    }
    if (GATHERED[name]) {
      if (!this.gathered) throw syntax(`Invalid use of aggregating function ${name}(...) in this context`)
      reader.need('(')
      const isOnce = reader.take('DISTINCT')
      const { gathered } = this
      this.gathered = null
      const over = reader.take('*') ? null : this.term()
      reader.need(')')
      this.gathered = gathered
      const at = `#${gathered.push({ over, isOnce, make: GATHERED[name] })}`
      return (row) => row[at] ?? null
    }
    const work = CALLS[name]
    if (!work) throw syntax(`Unknown function '${name}'`)
    const given = this.arguments()
    return (row) => work(...given.map((one) => one(row)))
  }
  protected gather({ over, isOnce, make }: Gathered, rows: readonly Env[]): Value {
    const values = over ? rows.map((row) => over(row)).filter((value) => value !== null) : rows.map(() => true)
    return make(isOnce ? [...new Map(values.map((value) => [keyOf(value), value])).values()] : values)
  }

  /** `(p:Part { id: $id })-[r:PART_OF]->(d)`, and which names are new in it. */
  protected pattern(): { pattern: Pattern; names: string[] } {
    const { reader } = this
    const names: string[] = []
    const called = (): string | null => {
      if (!['word', 'name'].includes(reader.next?.kind ?? '')) return null
      const name = this.name()
      if (!this.known.has(name)) names.push(name)
      return name
    }
    const node = (): NodeForm => {
      reader.need('(')
      const form = { name: called(), labels: this.labels(), values: reader.is('{') ? this.map() : null }
      reader.need(')')
      return form
    }
    const pattern: Pattern = { nodes: [node()], ways: [] }
    while (reader.is('-') || reader.is('<-')) {
      const isIn = reader.take('<-')
      if (!isIn) reader.need('-')
      const way: WayForm = { name: null, types: [], to: 'both', values: null }
      if (reader.take('[')) {
        way.name = called()
        if (reader.take(':')) do way.types.push(this.name())
        while (reader.take('|'))
        if (reader.is('{')) way.values = this.map()
        reader.need(']')
      }
      const isOut = reader.take('->')
      if (!isOut) reader.need('-')
      way.to = isIn === isOut ? 'both' : isIn ? 'in' : 'out'
      pattern.ways.push(way)
      pattern.nodes.push(node())
    }
    return { pattern, names }
  }
  /** Every way in which the patterns lie in the graph. No relation is used twice. */
  protected* found(row: Env, [first, ...others]: readonly Pattern[], used: ReadonlySet<Relation> = new Set()): Generator<Env> {
    if (!first) return void (yield row)
    const { nodes, ways } = first
    const fits = (at: Env, { name, values }: { name: string | null; values: Term | null }, item: Item): boolean => (name === null || !Object.hasOwn(at, name) || at[name] === item) && Object.entries((values?.(at) ?? {}) as Env).every(([field, value]) => same(item.values[field] ?? null, value) === true)
    const step = function* (this: Terms, at: Env, n: number, node: Node, seen: ReadonlySet<Relation>): Generator<Env> {
      const form = nodes[n]!
      if (!form.labels.every((label) => node.labels.has(label)) || !fits(at, form, node)) return
      const next = form.name === null ? at : { ...at, [form.name]: node }
      const way = ways[n]
      if (!way) return void (yield* this.found(next, others, seen))
      for (const one of [...(way.to === 'in' ? [] : node.out), ...(way.to === 'out' ? [] : node.in)]) {
        if (seen.has(one) || (way.types.length > 0 && !way.types.includes(one.type)) || !fits(next, way, one)) continue
        yield* step.call(this, way.name === null ? next : { ...next, [way.name]: one }, n + 1, one.from === node && way.to !== 'in' ? one.to : one.from, new Set([...seen, one]))
      }
    }
    const { name } = nodes[0]!
    const bound = name === null || !Object.hasOwn(row, name) ? undefined : row[name]
    for (const node of bound === undefined ? [...this.graph.nodes] : bound instanceof Node ? [bound] : []) yield* step.call(this, row, 0, node, used)
  }
}

function fieldOf(value: Value, name: string): Value {
  if (value === null) return null
  if (value instanceof Item) return value.values[name] ?? null
  if (!isObject(value)) throw wrongType(`Type mismatch: ${typeOf(value)} has no fields`)
  return (value as Env)[name] ?? null
}
