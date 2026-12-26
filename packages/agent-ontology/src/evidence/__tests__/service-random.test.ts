/**
 * Made-up services, each described twice: once in the plainest way, and once with references, halves, other orders and other spellings of
 * "or nothing". Both mean the same, so no entry has a change. Then one thing is changed, and exactly that is told, to the entry that uses it.
 */
import { expect, test } from 'bun:test'
import { json, type Part } from '../../from-openapi/__tests__/api.ts'
import { Calls, operationsOf } from '../../from-openapi/operations.ts'
import { readApiFile } from '../../from-openapi/file.ts'
import { changesFor, DescribedService, needsOf, type EntryNeeds, type ServiceNeed } from '../index.ts'
import { evidenceIn, packageOf } from './entries.ts'

interface Node { type: 'text' | 'date' | 'integer' | 'number' | 'boolean' | 'list' | 'group'; empty?: boolean; words?: string; values?: (string | number)[]; least?: number; most?: number; only?: 'readOnly' | 'writeOnly'; items?: Node; fields?: Field[] }
interface Field { name: string; node: Node; needed: boolean }
interface Operation { method: string; path: string; words: string; query: Field[]; body: Node | null; bodyNeeded: boolean; answer: Node }

/** The same numbers for the same seed. */
function randomFrom(seed: number) {
  let state = seed
  const below = (n: number): number => { state = (Math.imul(state, 1103515245) + 12345) >>> 0; return Math.floor((((state >>> 8) & 0xffffff) / 0x1000000) * n) }
  return { below, one: <T>(list: readonly T[]): T => list[below(list.length)]!, shuffle: <T>(list: readonly T[]): T[] => { const left = [...list]; return list.map(() => left.splice(below(left.length), 1)[0]!) } }
}
type Random = ReturnType<typeof randomFrom>

const SINGLE = ['text', 'date', 'integer', 'number', 'boolean'] as const
function nodeOf(random: Random, depth: number, type: Node['type'] = random.one(depth > 0 ? [...SINGLE, 'list', 'group', 'group'] : SINGLE)): Node {
  const { below, shuffle } = random
  const node: Node = { type }
  if (below(4) === 0) node.empty = true
  if (below(3) === 0) node.words = random.one(['What it costs.', 'A number', 'The day on which it is due.'])
  if (type === 'text' && below(3) === 0) node.values = shuffle(['open', 'paid', 'void']).slice(0, 1 + below(3))
  else if (type === 'integer' && below(5) === 0) node.values = shuffle([1, 2, 3]).slice(0, 1 + below(3))
  else if ((type === 'text' || type === 'integer' || type === 'list') && below(3) === 0) node.least = 1 + below(3)
  if (type === 'list') node.items = nodeOf(random, depth - 1)
  if (type === 'group') node.fields = shuffle(['id', 'total', 'note', 'state', 'lines', 'when', 'code', 'items']).slice(0, 1 + below(4)).map((name) => ({ name, node: nodeOf(random, depth - 1), needed: below(2) === 0 }))
  return node
}
const serviceOf = (random: Random): Operation[] => ([['GET', '/orders'], ['GET', '/orders/{id}'], ['POST', '/orders'], ['PATCH', '/orders/{id}'], ['POST', '/orders/{id}/close']] as const).map(([method, path]) => ({
  method, path, words: 'What it does', bodyNeeded: random.below(3) > 0,
  query: random.shuffle(['limit', 'since', 'page']).slice(0, random.below(3)).map((name) => ({ name, node: nodeOf(random, 0), needed: random.below(4) === 0 })),
  body: method === 'GET' || random.below(5) === 0 ? null : { type: 'group', fields: nodeOf(random, 2, 'group').fields! },
  answer: method === 'GET' && random.below(3) === 0 ? { type: 'list', items: nodeOf(random, 2, 'group') } : { type: 'group', fields: nodeOf(random, 3, 'group').fields! },
}))

const TYPE = { text: 'string', date: 'string', integer: 'integer', number: 'number', boolean: 'boolean', list: 'array', group: 'object' }
const LIMITS: Partial<Record<Node['type'], [string, string]>> = { text: ['minLength', 'maxLength'], integer: ['minimum', 'maximum'], list: ['minItems', 'maxItems'] }

/** Writes a description. Without `random` in the plainest way. */
class Writer {
  private readonly components: Record<string, Part> = {}
  private count = 0
  constructor(private readonly random: Random | null) {}

  private maybe(share: number): boolean { return this.random?.below(share) === 0 }
  private ordered(part: Part): Part { return this.random ? Object.fromEntries(this.random.shuffle(Object.entries(part))) : part }
  private moved(kind: string, part: Part, share: number): Part {
    if (!this.maybe(share)) return part
    const name = `P${++this.count}`
    ;(this.components[kind] ??= {})[name] = this.moved(kind, part, 4)
    return { $ref: `#/components/${kind}/${name}` }
  }

  private schema({ type, empty, words, values, least, most, only, items, fields }: Node): Part {
    const [low, high] = LIMITS[type] ?? ['', '']
    let part: Part = {
      type: TYPE[type],
      ...(type === 'date' ? { format: 'date' } : {}),
      ...(values && values.length === 1 && this.maybe(2) ? { const: values[0] } : values ? { enum: this.random?.shuffle(values) ?? values } : {}),
      ...(least === undefined ? {} : type === 'integer' && this.maybe(2) ? { exclusiveMinimum: least - 1 } : { [low]: least }),
      ...(most === undefined ? {} : { [high]: most }),
      ...(items ? { items: this.schema(items) } : {}),
    }
    const about = words === undefined ? {} : { description: words }
    if (fields) {
      const group = (some: readonly Field[]): Part => { const needed = some.filter((one) => one.needed).map(({ name }) => name); return this.ordered({ properties: this.ordered(Object.fromEntries(some.map(({ name, node }) => [name, this.schema(node)]))), ...(needed.length > 0 ? { required: needed } : {}) }) }
      const half = fields.length > 1 && this.maybe(4) ? 1 : 0
      part = { ...part, ...group(fields.slice(half)), ...(half > 0 ? { allOf: [this.moved('schemas', { type: 'object', ...group(fields.slice(0, half)) }, 2)] } : {}) }
    }
    const way = empty ? (this.random?.below(4) ?? 0) : -1
    if (way === 0) part = { ...part, nullable: true }
    if (way === 1) { const { const: only, enum: some = only === undefined ? undefined : [only], ...rest } = part; part = { ...rest, type: [TYPE[type], 'null'], ...(some === undefined ? {} : { enum: [...some as unknown[], null] }) } }
    if (this.maybe(2)) part = { ...about, allOf: [this.moved('schemas', this.ordered(part), 2)] }
    else part = { ...about, ...part }
    if (way > 1) { const { description, ...rest } = part; part = { ...(description === undefined ? {} : { description }), [way === 2 ? 'oneOf' : 'anyOf']: this.random!.shuffle([rest, { type: 'null' }]) } }
    return this.moved('schemas', this.ordered({ ...part, ...(only ? { [only]: true } : {}) }), 5)
  }

  file(operations: readonly Operation[]): string {
    const paths: Record<string, Part> = {}
    for (const { method, path, words, query, body, bodyNeeded, answer } of operations) {
      const parameters = [...(path.includes('{') ? [{ name: 'id', node: { type: 'text' as const }, needed: true, in: 'path' }] : []), ...query.map((one) => ({ ...one, in: 'query' }))]
        .map(({ name, node, needed, in: where }) => this.moved('parameters', this.ordered({ name, in: where, ...(needed ? { required: true } : {}), schema: this.schema(node) }), 3))
      ;(paths[path] ??= {})[method.toLowerCase()] = this.ordered({
        summary: words, parameters: this.random?.shuffle(parameters) ?? parameters,
        ...(body ? { requestBody: this.moved('requestBodies', { ...(bodyNeeded ? { required: true } : {}), ...json(this.schema(body)) }, 3) } : {}),
        responses: this.ordered({ [this.random?.one(['200', '201', '2XX']) ?? '200']: this.moved('responses', { description: 'Done', ...json(this.schema(answer)) }, 3), 400: { description: 'No' } }),
      })
    }
    return JSON.stringify({ openapi: '3.1.0', info: { title: 'Made up', version: '1' }, paths: this.ordered(paths), components: this.components })
  }
}

/** One entry for each operation, as the draft from this file calls it. */
function entriesFor(file: string): (EntryNeeds & { place: string })[] {
  const read = readApiFile(file)
  if (!read.ok) throw new Error(read.message)
  const calls = new Calls(read.file.root)
  return operationsOf(read.file).operations.flatMap((operation) => {
    const ready = calls.of(operation)
    if (!('call' in ready)) throw new Error(ready.text)
    const entry = { connection: 'ledgerly', call: ready.call, input: ready.input, ...(ready.output ? { output: ready.output } : {}) }
    return needsOf(packageOf({ [operation.becomes === 'read' ? 'reads' : 'actions']: { one: entry } })).map((one) => ({ ...one, place: operation.place }))
  })
}
function look(file: string, { needs }: EntryNeeds) {
  const service = DescribedService.read(file)
  if (!(service instanceof DescribedService)) throw new Error(service.why)
  return evidenceIn(service.evidence(needs[0] as ServiceNeed))
}

type Told = [effect: string, code: string, place: string]
const fieldsIn = (node: Node, place: string): { all: Field[]; field: Field; group: string }[] =>
  node.items ? fieldsIn(node.items, `${place}[]`) : (node.fields ?? []).flatMap((field) => [{ all: node.fields!, field, group: place }, ...fieldsIn(field.node, `${place}.${field.name}`)])
const sortIn = ({ type, items }: Node): string => (items ? `list of ${sortIn(items)}` : type)

/** Changes one thing of an operation, and says what its entry has to hear. Null: this change does not fit here. */
function change(random: Random, operation: Operation): Told[] | null {
  const { below } = random
  const at = `${operation.method} ${operation.path}`
  const side = random.one(['answer', 'answer', 'body', 'body', 'query', 'operation'])
  if (side === 'operation') {
    if (operation.method === 'GET') { operation.words = 'Something else'; return [['maybe', 'words', at]] }
    if (operation.body) { operation.body = null; return [['maybe', 'other_sort', `${at} body`]] }
    operation.body = { type: 'group', fields: nodeOf(random, 1, 'group').fields! }
    // an action that sends nothing need not fill in a body that can be left out
    return operation.bodyNeeded ? operation.body.fields!.filter(({ needed }) => needed).map(({ name }) => ['broken', 'new_input', `${at} needs ${name}`]) : []
  }
  if (side === 'query') {
    const needed = below(2) === 0
    if (below(2) === 0) { operation.query.push({ name: 'extra', node: nodeOf(random, 0), needed }); return needed ? [['broken', 'new_input', `${at} needs extra`]] : [] }
    const field = operation.query[0]
    if (!field) return null
    if (below(4) > 0) return changeOne(random, field, `${at} ?${field.name}`, true)
    operation.query.shift()
    return [['broken', 'gone', `${at} ?${field.name}`]]
  }
  const tree = side === 'body' ? operation.body : operation.answer
  if (!tree) return null
  const { all, field, group } = random.one(fieldsIn(tree, `${at} ${side}`))
  const place = `${group}.${field.name}`
  const way = below(6)
  if (way > 2) return changeOne(random, field, place, side === 'body')
  if (way === 0) {
    const node = { ...nodeOf(random, 1), ...random.one([{}, { only: 'readOnly' as const }, { only: 'writeOnly' as const }]) }
    const needed = below(3) > 0
    all.push({ name: 'extra', node, needed })
    const inside = group.slice(`${at} body`.length).replace(/^\./, '')
    return side === 'body' && needed && node.only !== 'readOnly' ? [['broken', 'new_input', inside === '' ? `${at} needs extra` : `${group} needs ${inside}.extra`]] : []
  }
  // a group without any field says nothing about its fields
  if (all.length < 2) return null
  if (way === 1) { all.splice(all.indexOf(field), 1); return [['broken', 'gone', place]] }
  field.node.only = random.one(['readOnly', 'writeOnly'])
  return (field.node.only === 'readOnly') === (side === 'body') ? [['broken', 'gone', place]] : []
}
function changeOne(random: Random, field: Field, place: string, isSent: boolean): Told[] | null {
  const { node } = field
  switch (random.below(5)) {
    case 0: field.node = nodeOf(random, 0); return sortIn(field.node) === sortIn(node) ? null : [['broken', 'other_sort', place]]
    case 1: field.needed = !field.needed; return isSent && field.needed ? [['maybe', 'needed', place]] : []
    // who reads has to know that there can be nothing, and who sends that there has to be something
    case 2: node.empty = !node.empty; return node.empty === isSent ? [] : [['maybe', isSent ? 'takes_empty' : 'empty', place]]
    case 3: node.words = 'Something else.'; return [['maybe', 'words', place]]
    default:
      if (node.values) { node.values.push(node.type === 'text' ? 'new' : 77); return [['maybe', 'values', place]] }
      if (node.type !== 'text' && node.type !== 'integer') return null
      node.most = 40
      return [['maybe', 'limits', place]]
  }
}

test('two descriptions with the same meaning are no change, whatever they look like', () => {
  for (let seed = 1; seed <= 150; seed++) {
    const random = randomFrom(seed)
    const operations = serviceOf(random)
    const [plain, other] = [new Writer(null).file(operations), new Writer(random).file(operations)]
    for (const entry of entriesFor(plain)) {
      const [before, after] = [look(plain, entry), look(other, entry)]
      expect([seed, entry.place, before.missing, changesFor(before.facts, after)]).toEqual([seed, entry.place, [], []])
    }
  }
})

test('one change is told to the entry that it concerns, and nothing else is', () => {
  const seen = new Map<string, number>()
  for (let seed = 1; seed <= 500; seed++) {
    const random = randomFrom(seed)
    const before = serviceOf(random)
    const after = structuredClone(before)
    const changed = random.one(after)
    const wanted = change(random, changed)
    if (!wanted) continue
    const [then, now] = [new Writer(random).file(before), new Writer(random).file(after)]
    for (const entry of entriesFor(then)) {
      const isIt = entry.place === `${changed.method} ${changed.path}`
      const told = changesFor(look(then, entry).facts, look(now, entry)).map(({ effect, code, place }): Told => [effect, code, place])
      expect([seed, entry.place, told.toSorted()]).toEqual([seed, entry.place, isIt ? wanted.toSorted() : []])
      if (isIt) for (const [, code] of told) seen.set(code, (seen.get(code) ?? 0) + 1)
    }
  }
  // the test would say nothing about a kind of change that it never made
  for (const code of ['gone', 'other_sort', 'new_input', 'needed', 'empty', 'takes_empty', 'values', 'limits', 'words']) expect([code, (seen.get(code) ?? 0) > 0]).toEqual([code, true])
})
