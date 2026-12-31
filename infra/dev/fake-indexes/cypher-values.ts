/**
 * What the made-up Neo4j keeps and compares: nodes, relations and their values. A whole number is a `bigint` here and one with a point a `number`,
 * because the two are not the same to it.
 */
import { randomUUID } from 'node:crypto'
import { between, isObject, wordsOf } from './shelf.ts'

/** What the database refuses, with its code: https://neo4j.com/docs/status-codes/current/errors/all-errors/. */
export class Refused extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
  }
}
export const syntax = (what: string): Refused => new Refused('Neo.ClientError.Statement.SyntaxError', what)
export const wrongType = (what: string): Refused => new Refused('Neo.ClientError.Statement.TypeError', what)

export type MomentType = 'ZONED DATETIME' | 'LOCAL DATETIME' | 'DATE'
export class Moment {
  constructor(readonly type: MomentType, readonly at: number) {}
}
const FORMS: Readonly<Record<MomentType, RegExp>> = { 'ZONED DATETIME': /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/, 'LOCAL DATETIME': /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?$/, DATE: /^\d{4}-\d\d-\d\d$/ }
export function momentOf(type: MomentType, text: unknown): Moment | null {
  if (text === null) return null
  if (typeof text !== 'string') throw wrongType(`Expected a text for a ${type}`)
  const at = FORMS[type].test(text) ? Date.parse(type === 'LOCAL DATETIME' ? `${text}Z` : text) : Number.NaN
  // no month has a day that it does not have
  if (Number.isNaN(at) || new Date(`${text.slice(0, 10)}T00:00:00Z`).getUTCDate() !== Number(text.slice(8, 10))) throw new Refused('Neo.ClientError.Statement.SyntaxError', `Text cannot be parsed to a ${type}`)
  return new Moment(type, at)
}

export type Value = null | boolean | bigint | number | string | Moment | Item | Value[] | { [name: string]: Value }
/** A node or a relation. */
export abstract class Item {
  readonly id: string
  values: Record<string, Value> = {}
  constructor(kind: 4 | 5, graph: string, readonly number: number) {
    this.id = `${kind}:${graph}:${number}`
  }
}
export class Node extends Item {
  readonly labels = new Set<string>()
  /** Which begin here, and which end here. */
  readonly out = new Set<Relation>()
  readonly in = new Set<Relation>()
}
export class Relation extends Item {
  constructor(graph: string, number: number, readonly type: string, readonly from: Node, readonly to: Node) {
    super(5, graph, number)
  }
}

export interface Index { name: string; type: 'VECTOR' | 'FULLTEXT' | 'RANGE'; /** Over the relations with this type, in place of the nodes with this label. */ isOfRelations: boolean; label: string; fields: string[]; config: Record<string, Value>; /** Of a rule that no two of them have the same there. */ rule: string | null; isReady: boolean }

/** Everything of one database. What changes it can be taken back. */
export class Graph {
  readonly nodes = new Set<Node>()
  readonly indexes = new Map<string, Index>()
  /** Every one that was ever used. */
  readonly labels = new Set<string>()
  readonly types = new Set<string>()
  private readonly id = randomUUID()
  private last = 0
  private undo: Array<() => void> = []

  /** What was done since the last time stays, or it is as if it never was. */
  settle(isGood: boolean): void {
    const { undo } = this
    this.undo = []
    if (!isGood) for (const back of undo.reverse()) back()
  }
  addNode(labels: readonly string[], values: Record<string, Value>): Node {
    const node = new Node(4, this.id, this.last++)
    for (const label of labels) { node.labels.add(label); this.labels.add(label) }
    this.nodes.add(node)
    this.undo.push(() => this.nodes.delete(node))
    this.set(node, values)
    return node
  }
  relate(type: string, from: Node, to: Node, values: Record<string, Value>): Relation {
    const relation = new Relation(this.id, this.last++, type, from, to)
    this.types.add(type)
    from.out.add(relation)
    to.in.add(relation)
    this.undo.push(() => { from.out.delete(relation); to.in.delete(relation) })
    this.set(relation, values)
    return relation
  }
  /** `isAll`: what is not named goes. */
  set(item: Item, values: Record<string, Value>, isAll = false): void {
    const { values: before } = item
    const next = isAll ? {} : { ...before }
    for (const [name, value] of Object.entries(values)) {
      if (value === null) delete next[name]
      else next[name] = kept(value)
    }
    item.values = next
    this.undo.push(() => { item.values = before })
    this.compare(item)
  }
  label(node: Node, labels: readonly string[], has: boolean): void {
    const changed = labels.filter((label) => node.labels.has(label) !== has)
    for (const label of changed) has ? node.labels.add(label) : node.labels.delete(label)
    if (has) for (const label of labels) this.labels.add(label)
    this.undo.push(() => { for (const label of changed) has ? node.labels.delete(label) : node.labels.add(label) })
    if (has) this.compare(node)
  }
  /** Every node with this label, or every relation of this type. */
  all(label: string, isOfRelations: boolean): Item[] {
    return isOfRelations ? [...this.nodes].flatMap(({ out }) => [...out]).filter(({ type }) => type === label) : this.with(label)
  }
  private compare(item: Item): void {
    for (const { rule, label, isOfRelations, fields: [field] } of this.indexes.values()) {
      const value = item.values[field!]
      if (rule === null || value === undefined || !(isOfRelations ? item instanceof Relation && item.type === label : item instanceof Node && item.labels.has(label))) continue
      for (const other of this.all(label, isOfRelations)) if (other !== item && same(other.values[field!] ?? null, value)) throw new Refused('Neo.ClientError.Schema.ConstraintValidationFailed', `${isOfRelations ? 'Relationship' : 'Node'}(${other.number}) already exists with ${isOfRelations ? 'type' : 'label'} \`${label}\` and property \`${field}\``)
    }
  }
  remove(item: Item, withRelations: boolean): void {
    if (item instanceof Relation) {
      item.from.out.delete(item)
      item.to.in.delete(item)
      this.undo.push(() => { item.from.out.add(item); item.to.in.add(item) })
    } else if (item instanceof Node && this.nodes.has(item)) {
      const all = [...item.out, ...item.in]
      if (all.length > 0 && !withRelations) throw new Refused('Neo.ClientError.Schema.ConstraintValidationFailed', `Cannot delete node<${item.number}>, because it still has relationships.`)
      for (const one of all) this.remove(one, false)
      this.nodes.delete(item)
      this.undo.push(() => this.nodes.add(item))
    }
  }

  private index(name: unknown, type: 'VECTOR' | 'FULLTEXT'): Index {
    const index = this.indexes.get(String(name))
    if (index?.type !== type || index.isOfRelations) throw new Refused('Neo.ClientError.Schema.IndexNotFound', `There is no such ${type === 'VECTOR' ? 'vector' : 'fulltext'} schema index: ${String(name)}`)
    return index
  }
  private with(label: string): Node[] {
    return [...this.nodes].filter(({ labels }) => labels.has(label))
  }
  near(name: Value, most: Value, vector: Value): Array<Record<string, Value>> {
    const { label, fields: [field], config } = this.index(name, 'VECTOR')
    const asked = numbersOf(vector)
    if (typeof most !== 'bigint') throw syntax(`Type mismatch: expected Integer but was ${typeOf(most)}`)
    if (most < 1n) throw new Refused('Neo.ClientError.Statement.ArgumentError', "'numberOfNearestNeighbours' must be positive")
    const size = config['vector.dimensions'] === undefined ? undefined : Number(config['vector.dimensions'])
    if (!asked || (size !== undefined && asked.length !== size)) throw wrongType(`Index query vector has ${asked?.length ?? 0} dimensions, but indexed vectors have ${size}.`)
    const isEuclid = config['vector.similarity_function'] === 'EUCLIDEAN'
    return this.with(label).flatMap((node) => {
      const its = numbersOf(node.values[field!] ?? null)
      // what has another number of numbers is not in the index
      return its && its.length === asked.length ? [{ node, score: isEuclid ? 1 / (1 + between(its, asked, 'euclid')) : (1 + between(its, asked, 'cosine')) / 2 }] : []
    }).sort((a, b) => b.score - a.score).slice(0, Number(most))
  }
  /** Only the form `field:("word" OR "word")` of its language. */
  words(name: Value, query: Value, options: Value): Array<Record<string, Value>> {
    const { label, fields } = this.index(name, 'FULLTEXT')
    const [, field, inside] = /^((?:[^\s:"()\\]|\\.)+):\(("(?:[^"\\]|\\.)*"(?: OR "(?:[^"\\]|\\.)*")*)\)$/u.exec(String(query)) ?? []
    if (field === undefined) throw new Refused('Neo.ClientError.Procedure.ProcedureCallFailed', `Failed to invoke procedure: Cannot parse '${String(query)}'`)
    const its = field.replace(/\\(.)/gu, '$1')
    const asked = [...inside!.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(([, phrase]) => wordsOf(phrase))
    const most = isObject(options) ? (options as Record<string, Value>).limit : undefined
    const limit = typeof most === 'bigint' ? Number(most) : Infinity
    if (!fields.includes(its)) return []
    const all = this.with(label).map((node) => ({ node, has: ` ${wordsOf(node.values[its]).join(' ')} ` }))
    const weights = asked.map((phrase) => ({ phrase: ` ${phrase.join(' ')} `, isEmpty: phrase.length === 0 })).filter(({ isEmpty }) => !isEmpty).map(({ phrase }) => ({ phrase, weight: Math.log(1 + all.length / (1 + all.filter(({ has }) => has.includes(phrase)).length)) }))
    return all.map(({ node, has }) => ({ node, score: weights.reduce((sum, { phrase, weight }) => sum + (has.includes(phrase) ? weight : 0), 0) })).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score).slice(0, limit)
  }
}

/** What a node may keep: one value, or a list with values of one kind. */
function kept(value: Value): Value {
  const isOne = (one: Value): boolean => one !== null && (typeof one !== 'object' || one instanceof Moment)
  if (Array.isArray(value)) {
    if (!value.every(isOne)) throw wrongType('Collections containing null values, maps or collections can not be stored in properties.')
    const isNumber = value.every((one) => typeof one === 'bigint' || typeof one === 'number')
    if (!isNumber && new Set(value.map((one) => typeOf(one))).size > 1) throw wrongType('Neo4j only supports a subset of Cypher types for storage as singleton or array properties.')
    return isNumber && value.some((one) => typeof one === 'number') ? value.map(Number) : value
  }
  if (!isOne(value)) throw wrongType('Property values can only be of primitive types or arrays thereof.')
  return value
}

export function numbersOf(value: Value): number[] | null {
  return Array.isArray(value) && value.length > 0 && value.every((one) => typeof one === 'number' || typeof one === 'bigint') ? value.map(Number) : null
}
export function typeOf(value: Value): string {
  if (value === null) return 'NULL'
  if (Array.isArray(value)) {
    const inside = [...new Set(value.map((one) => typeOf(one)))].sort()
    return `LIST<${inside.length === 0 ? 'NOTHING' : inside.length === 1 ? inside[0] : inside.map((one) => one.replace(' NOT NULL', '')).join(' | ')}> NOT NULL`
  }
  const name = value instanceof Moment ? value.type : value instanceof Node ? 'NODE' : value instanceof Relation ? 'RELATIONSHIP' : typeof value === 'string' ? 'STRING' : typeof value === 'boolean' ? 'BOOLEAN' : typeof value === 'bigint' ? 'INTEGER' : typeof value === 'number' ? 'FLOAT' : 'MAP'
  return `${name} NOT NULL`
}

const isNumber = (value: Value): value is number | bigint => typeof value === 'number' || typeof value === 'bigint'
/** Whether two values are the same. Null: nobody knows. */
export function same(a: Value, b: Value): boolean | null {
  if (a === null || b === null) return null
  // eslint-disable-next-line eqeqeq -- 1 and 1.0 are the same number
  if (isNumber(a) && isNumber(b)) return a == b
  if (a instanceof Moment && b instanceof Moment) return a.type === b.type && a.at === b.at
  if (a instanceof Item || b instanceof Item) return a === b
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    const all = a.map((one, at) => same(one, b[at]!))
    return all.includes(false) ? false : all.includes(null) ? null : true
  }
  if (isObject(a) && isObject(b)) return same(Object.keys(a).sort(), Object.keys(b).sort()) === true ? same(Object.keys(a).sort().map((name) => (a as Record<string, Value>)[name]!), Object.keys(a).sort().map((name) => (b as Record<string, Value>)[name]!)) : false
  return a === b
}
/** Which of two comes first. Null: they cannot be compared. */
export function order(a: Value, b: Value): number | null {
  if (isNumber(a) && isNumber(b)) return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'string' && typeof b === 'string') return a < b ? -1 : a > b ? 1 : 0
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b)
  return a instanceof Moment && b instanceof Moment && a.type === b.type ? a.at - b.at : null
}
/** What a group or a list without doubles goes by. */
export const keyOf = (value: Value): string =>
  value === null ? 'null' : Array.isArray(value) ? `[${value.map(keyOf).join(',')}]` : value instanceof Item ? value.id : value instanceof Moment ? `${value.type}${value.at}` : isObject(value) ? `{${Object.entries(value as Record<string, Value>).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, one]) => `${JSON.stringify(name)}:${keyOf(one)}`).join(',')}}` : typeof value === 'bigint' ? `n${value}` : typeof value === 'number' ? `n${value}` : JSON.stringify(value)

const listFrom = (value: Value): Value[] | null => { if (value === null || Array.isArray(value)) return value; throw wrongType(`Expected a list, and it is ${typeOf(value)}`) }
const textFrom = (value: Value): string | null => (value === null || typeof value === 'string' ? value : typeof value === 'object' && !(value instanceof Moment) ? (() => { throw wrongType('Expected a text') })() : value instanceof Moment ? new Date(value.at).toISOString() : typeof value === 'number' && Number.isInteger(value) ? `${value}.0` : String(value))
const alike = (a: Value, b: Value, way: 'cosine' | 'euclid'): number | null => {
  if (a === null || b === null) return null
  const [x, y] = [numbersOf(a), numbersOf(b)]
  if (!x || !y) throw syntax('Type mismatch: expected a list of numbers')
  if (x.length !== y.length || (way === 'cosine' && [x, y].some((one) => Math.hypot(...one) === 0))) throw new Refused('Neo.ClientError.Statement.ArgumentError', 'The supplied vectors do not have the same number of dimensions, or one of them has no length.')
  return way === 'cosine' ? (1 + between(x, y, way)) / 2 : 1 / (1 + between(x, y, way))
}

/** The functions, by their name in small letters. */
export const CALLS: Readonly<Record<string, (...given: Value[]) => Value>> = {
  coalesce: (...all) => all.find((one) => one !== null) ?? null,
  datetime: (text) => momentOf('ZONED DATETIME', text!),
  localdatetime: (text) => momentOf('LOCAL DATETIME', text!),
  date: (text) => momentOf('DATE', text!),
  elementid: (item) => (item instanceof Item ? item.id : null),
  head: (list) => listFrom(list!)?.[0] ?? null,
  keys: (of) => (of === null || of === undefined ? null : Object.keys(of instanceof Item ? of.values : (of as Record<string, Value>))),
  labels: (node) => (node instanceof Node ? [...node.labels] : null),
  properties: (of) => (of instanceof Item ? { ...of.values } : (of ?? null)),
  size: (of) => (typeof of === 'string' ? BigInt([...of].length) : (listFrom(of!)?.length ?? null) === null ? null : BigInt((of as Value[]).length)),
  startnode: (one) => (one instanceof Relation ? one.from : null),
  endnode: (one) => (one instanceof Relation ? one.to : null),
  tofloat: (value) => (isNumber(value!) ? Number(value) : typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value)) ? Number(value) : null),
  tointeger: (value) => (isNumber(value!) ? BigInt(Math.trunc(Number(value))) : typeof value === 'string' && /^\s*-?\d+(?:\.\d+)?\s*$/.test(value) ? BigInt(Math.trunc(Number(value))) : null),
  tolower: (text) => textFrom(text!)?.toLowerCase() ?? null,
  toupper: (text) => textFrom(text!)?.toUpperCase() ?? null,
  tostring: (value) => textFrom(value!),
  type: (one) => (one instanceof Relation ? one.type : null),
  valuetype: (value) => typeOf(value ?? null),
  'vector.similarity.cosine': (a, b) => alike(a!, b!, 'cosine'),
  'vector.similarity.euclidean': (a, b) => alike(a!, b!, 'euclid'),
}
