/**
 * The part of AQL that a search needs, for the made-up ArangoDB: https://docs.arango.ai/arangodb/stable/aql/. A question is read by the grammar of the
 * language and not by its look, so a name or a value that got into its text does here what it does there. What it refuses, and the number that it
 * gives to it, was seen at the program 3.12.15 on 30 December 2026.
 */
import { between, type Fields, isObject, isVector, piecesOf, Reader, valueAt, wordsOf } from './shelf.ts'

/** Where the questions get their rows from. */
export interface Source {
  /** The documents of a collection or of a view. */
  rows(name: string): Iterable<Fields>
  /** Refuses when there is no index over the vectors of this field that has this name, this measure and has learned. */
  near(collection: string, index: string | null, field: string, metric: string): void
  /** Whether a view knows the words of this field by this analyzer. */
  knows(view: string, field: string, analyzer: string): boolean
}
type Scope = Readonly<Record<string, unknown>>
type Value = (scope: Scope) => unknown
/** A field, with the row that it is of. */
interface Way { from: string; path: string }

const RULES = [['', /\s+/], ['text', /'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/], ['', /\/\/[^\n]*|\/\*[\s\S]*?\*\//], ['number', /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/], ['collection', /@@\w+/], ['value', /@\w+/], ['word', /[A-Za-z_]\w*/], ['sign', /==|!=|<=|>=|&&|\|\||[(){}[\]:,.<>=?!*/%+-]/]] as const
const KINDS = (value: unknown): number => (value === null || value === undefined ? 0 : typeof value === 'boolean' ? 1 : typeof value === 'number' ? 2 : typeof value === 'string' ? 3 : Array.isArray(value) ? 4 : 5)
/** Every two values have an order here: nothing, a flag, a number, a text, a list, an object. */
function order(a: unknown, b: unknown): number {
  const kind = KINDS(a)
  if (kind !== KINDS(b)) return kind - KINDS(b)
  if (kind === 0) return 0
  if (kind < 4) return (a as number) < (b as number) ? -1 : (a as number) > (b as number) ? 1 : 0
  return JSON.stringify(a) === JSON.stringify(b) ? 0 : JSON.stringify(a) < JSON.stringify(b) ? -1 : 1
}
const isTrue = (value: unknown): boolean => value !== null && value !== undefined && value !== false && value !== 0 && value !== ''
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const has = (all: unknown, one: unknown): boolean => list(all).some((other) => order(other, one) === 0)
const without = (value: unknown, names: readonly unknown[]): Fields => Object.fromEntries(Object.entries(isObject(value) ? value : {}).filter(([name]) => !names.includes(name)))
const tokens = (text: unknown): string[] => wordsOf(text)

const CALLS: Record<string, (...given: any[]) => unknown> = {
  LENGTH: (value) => (Array.isArray(value) ? value.length : value === null ? 0 : [...String(value)].length),
  IS_ARRAY: Array.isArray,
  IS_NUMBER: (value) => typeof value === 'number',
  IS_STRING: (value) => typeof value === 'string',
  LEFT: (text, most) => [...String(text ?? '')].slice(0, most).join(''),
  UNSET: (value, ...names) => without(value, names.flat()),
  COSINE_SIMILARITY: (a, b) => (isVector(a) && isVector(b) && a.length === b.length ? between(a, b, 'cosine') : null),
  TOKENS: (text) => tokens(text),
}
const NEAR: Record<string, string> = { APPROX_NEAR_COSINE: 'cosine', APPROX_NEAR_INNER_PRODUCT: 'innerProduct', APPROX_NEAR_L2: 'l2' }

export class Question {
  private readonly reader: Reader
  private readonly used = new Set<string>()
  /** Which row a name stands for: the collection or the view that it is from, and the index that somebody wants. */
  private readonly from = new Map<string, { name: string; hint: string | null }>()
  private readonly ways = new WeakMap<Value, Way>()

  constructor(text: string, private readonly given: Fields, private readonly source: Source, private readonly refuse: (number: number, message: string) => Error) {
    const wrong = (what: string): Error => refuse(1501, `AQL: syntax error, unexpected ${what}`)
    this.reader = new Reader(piecesOf(text, RULES, (at) => wrong(`sign at ${at}`)), wrong)
  }

  run(): unknown[] {
    const all = this.steps()
    this.reader.end()
    for (const name of Object.keys(this.given)) if (!this.used.has(name)) throw this.refuse(1552, `AQL: bind parameter '${name}' was not declared in the query`)
    return all({})
  }

  /** What stands beside the text under this name. */
  private beside(name: string): unknown {
    this.used.add(name)
    if (!Object.hasOwn(this.given, name)) throw this.refuse(1551, `AQL: no value specified for declared bind parameter '${name}'`)
    return this.given[name]
  }

  /** `FOR … FILTER … RETURN …`: every step makes other rows of the ones before it. */
  private steps(): (scope: Scope) => unknown[] {
    const { reader } = this
    const all: Array<(rows: Scope[]) => Scope[]> = []
    for (;;) {
      if (reader.take('FOR')) all.push(this.loop())
      else if (reader.take('FILTER')) {
        const only = this.value()
        all.push((rows) => rows.filter((row) => isTrue(only(row))))
      } else if (reader.take('LET')) {
        const name = reader.kind('word')
        reader.need('=')
        const value = this.value()
        all.push((rows) => rows.map((row) => ({ ...row, [name]: value(row) })))
      } else if (reader.take('SORT')) {
        const value = this.value()
        const way = reader.take('DESC') ? -1 : (reader.take('ASC'), 1)
        all.push((rows) => rows.map((row) => ({ row, by: value(row) })).sort((a, b) => way * order(a.by, b.by)).map(({ row }) => row))
      } else if (reader.take('LIMIT')) {
        const most = this.value()({})
        if (typeof most !== 'number') throw this.refuse(1501, 'AQL: LIMIT needs a number')
        all.push((rows) => rows.slice(0, most))
      } else if (reader.take('COLLECT')) {
        for (const one of ['WITH', 'COUNT', 'INTO']) reader.need(one)
        const name = reader.kind('word')
        all.push((rows) => [{ [name]: rows.length }])
      } else break
    }
    reader.need('RETURN')
    const back = this.value()
    return (scope) => all.reduce((rows, step) => step(rows), [scope]).map(back)
  }

  private loop(): (rows: Scope[]) => Scope[] {
    const { reader } = this
    const name = reader.kind('word')
    reader.need('IN')
    if (reader.next?.kind !== 'collection') {
      const those = this.value()
      return (rows) => rows.flatMap((row) => list(those(row)).map((one) => ({ ...row, [name]: one })))
    }
    const from = String(this.beside(reader.kind('collection').slice(1)))
    const about = { name: from, hint: null as string | null }
    this.from.set(name, about)
    const search = reader.take('SEARCH') ? this.value() : null
    if (reader.take('OPTIONS')) {
      const { indexHint, forceIndexHint: _, collections: __, ...others } = this.value()({}) as Fields
      if (Object.keys(others).length > 0) throw this.refuse(1501, `AQL: unknown option ${Object.keys(others)[0]}`)
      about.hint = indexHint ?? null
    }
    return (rows) => rows.flatMap((row) => [...this.source.rows(from)].map((one) => ({ ...row, [name]: one })).filter((next) => !search || isTrue(search(next))))
  }

  private value(): Value {
    const { reader } = this
    const first = this.either()
    if (!reader.take('?')) return first
    const yes = this.value()
    reader.need(':')
    const no = this.value()
    return (scope) => (isTrue(first(scope)) ? yes : no)(scope)
  }
  private either(): Value {
    let first = this.both()
    while (this.reader.take('OR') || this.reader.take('||')) {
      const [a, b] = [first, this.both()]
      first = (scope) => isTrue(a(scope)) || isTrue(b(scope))
    }
    return first
  }
  private both(): Value {
    let first = this.not()
    while (this.reader.take('AND') || this.reader.take('&&')) {
      const [a, b] = [first, this.not()]
      first = (scope) => isTrue(a(scope)) && isTrue(b(scope))
    }
    return first
  }
  private not(): Value {
    if (!this.reader.take('NOT') && !this.reader.take('!')) return this.compared()
    const one = this.not()
    return (scope) => !isTrue(one(scope))
  }
  private compared(): Value {
    const { reader } = this
    const a = this.one()
    const each = reader.take('ANY') ? 'some' : reader.take('ALL') ? 'every' : null
    const sign = ['IN', '==', '!=', '<=', '>=', '<', '>'].find((one) => reader.take(one))
    if (sign === undefined) {
      if (each) throw reader.refuse('ANY')
      return a
    }
    const b = this.one()
    const is = (x: unknown, y: unknown): boolean => (sign === 'IN' ? has(y, x) : sign === '==' ? order(x, y) === 0 : sign === '!=' ? order(x, y) !== 0 : sign === '<' ? order(x, y) < 0 : sign === '<=' ? order(x, y) <= 0 : sign === '>' ? order(x, y) > 0 : order(x, y) >= 0)
    if (!each) return (scope) => is(a(scope), b(scope))
    const way = this.ways.get(b)
    // in a view, a field is the words that are in it
    const asWords = (scope: Scope, y: unknown): unknown => (scope.$analyzer !== undefined && way ? (this.source.knows(this.from.get(way.from)!.name, way.path, String(scope.$analyzer)) ? tokens(y) : []) : y)
    return (scope) => { const y = asWords(scope, b(scope)); return list(a(scope))[each]((x) => (Array.isArray(y) && sign === '==' ? has(y, x) : is(x, y))) }
  }

  /** `p.name.@v0`: what stands behind the points can be a name, or a list of names beside the text. */
  private one(): Value {
    const { reader } = this
    const { next } = reader
    let value = this.simple()
    if (next?.kind !== 'word' || !this.from.has(next.text)) return value
    const names: string[] = []
    while (reader.take('.')) names.push(...(reader.next?.kind === 'value' ? [this.beside(reader.kind('value').slice(1))].flat().map(String) : [reader.kind('word')]))
    if (names.length === 0) return value
    const row = value
    const path = names.join('.')
    value = (scope) => valueAt(row(scope), path) ?? null
    this.ways.set(value, { from: next.text, path })
    return value
  }
  private simple(): Value {
    const { reader } = this
    const { next } = reader
    if (next?.kind === 'number') { const number = Number(reader.kind('number')); return () => number }
    if (next?.kind === 'text') { const text = reader.kind('text').slice(1, -1).replace(/\\(.)/g, '$1'); return () => text }
    if (next?.kind === 'value') { const value = this.beside(reader.kind('value').slice(1)); return () => value }
    if (reader.take('(')) {
      const inner = this.inner()
      reader.need(')')
      return inner
    }
    if (reader.take('[')) {
      const all: Value[] = []
      while (!reader.is(']')) { all.push(this.value()); if (!reader.take(',')) break }
      reader.need(']')
      return (scope) => all.map((one) => one(scope))
    }
    if (reader.take('{')) {
      const all: Array<[string, Value]> = []
      while (!reader.is('}')) {
        const name = reader.kind('word')
        all.push([name, reader.take(':') ? this.value() : this.named(name)])
        if (!reader.take(',')) break
      }
      reader.need('}')
      return (scope) => Object.fromEntries(all.map(([name, one]) => [name, one(scope)]))
    }
    const word = reader.kind('word')
    if (['true', 'false', 'null'].includes(word)) return () => JSON.parse(word) as unknown
    return reader.take('(') ? this.call(word) : this.named(word)
  }
  private named(name: string): Value {
    return (scope) => {
      if (!Object.hasOwn(scope, name)) throw this.refuse(1203, `AQL: collection or view not found: ${name}`)
      return scope[name]
    }
  }
  /** What stands in brackets: a value, or a question of its own. */
  private inner(): Value {
    return ['FOR', 'LET', 'RETURN'].some((one) => this.reader.is(one)) ? this.steps() : this.value()
  }
  private call(name: string): Value {
    const { reader } = this
    const given: Value[] = []
    while (!reader.is(')')) { given.push(this.inner()); if (!reader.take(',')) break }
    reader.need(')')
    if (name === 'ANALYZER') {
      const [inner, by] = given as [Value, Value]
      return (scope) => inner({ ...scope, $analyzer: by(scope) })
    }
    if (name === 'BM25') return this.rank(given[0]!)
    if (NEAR[name]) {
      const [field, asked] = given as [Value, Value]
      const way = this.ways.get(field)
      if (!way) throw this.refuse(1554, `AQL: ${name} needs a field`)
      const { name: from, hint } = this.from.get(way.from)!
      return (scope) => {
        this.source.near(from, hint, way.path, NEAR[name]!)
        const [a, b] = [field(scope), asked(scope)]
        if (!isVector(b)) throw this.refuse(1554, `AQL: ${name} needs a vector`)
        return isVector(a, b.length) ? between(a, b, NEAR[name] === 'cosine' ? 'cosine' : NEAR[name] === 'l2' ? 'euclid' : 'dot') : null
      }
    }
    const of = CALLS[name]
    if (!of) throw this.refuse(1540, `AQL: usage of unknown function '${name}()'`)
    return (scope) => of(...given.map((one) => one(scope)))
  }
  /** Those with more of the words first. Every value beside the text that is a text can be what was asked. */
  private rank(row: Value): Value {
    const asked = [...new Set(Object.values(this.given).filter((one): one is string => typeof one === 'string').flatMap(tokens))]
    return (scope) => { const words = new Set(Object.values(without(row(scope), ['_key'])).flatMap((one) => (typeof one === 'string' ? tokens(one) : isObject(one) ? Object.values(one).flatMap(tokens) : []))); return asked.filter((word) => words.has(word)).length }
  }
}
