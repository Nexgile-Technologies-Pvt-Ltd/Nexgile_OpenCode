/**
 * The business objects behind the reads of a service: an invoice, a customer. A read gives one record, a list of them, or a page with a
 * list inside. Which one it is, its name and its key are read from names, so all of it is a guess that a person confirms.
 */
import type { DataSchema, ObjectData } from '@nexgile/agent-spec/schema'
import { field, fieldsOf, type Fields, type Value } from './file.ts'
import { answerOf, jsonOf, partsOf, routeOf, type ApiOperation, type Shapes } from './operations.ts'
import type { Note } from './shapes.ts'
import { readsByName } from './signs.ts'
import { singular, titleOf, wordsOf } from './words.ts'

export interface ApiRecord {
  title: string
  /** The read that says the most about it: one record by its key if there is such a read. */
  from: ApiOperation
  schema: ObjectData
  notes: Note[]
  key: { fields: string[]; reason: string } | null
}

export interface Records {
  records: ApiRecord[]
  /** What a route gives: `/invoices` and `/invoices/{}` are invoices. */
  ofRoute: Map<string, ApiRecord>
  /** By the name of a schema: `Invoice`. */
  ofSchema: Map<string, ApiRecord>
}

const PAGE_FIELDS = /^(?:content|data|elements|entries|items|list|records|results?|rows|value|values)$/i
const ONE_FIELDS = /^(?:data|item|record|result)$/i
/** Fields beside the record: errors, the next page, how many there are. */
const AROUND = /^_?(?:count|cursor|errors?|has_?(?:more|next)|links|meta|next(?:_?(?:cursor|link|page|page_?token|token|url))?|object|ok|page|pagination|paging|per_?page|prev(?:ious)?|request_?id|self|size|success|total(?:_?(?:count|items|pages|size))?|warnings?)$/i
/** What programs put behind the name of a thing. */
const ENDINGS = /(?:[\s_.-]*(?:Bean|Dto|DTO|Json|Entity|Model|Out|Output|Read|Representation|Resource|Response|Result|Schema|View))+$/
const KEY_NAMES = ['id', 'uuid', 'guid', '_id', 'key', 'number', 'code', 'slug', 'uid', 'reference']

/** The name of a schema without what programs add: `io.k8s.api.core.v1.Pod` is "Pod", `InvoiceResponse` is "Invoice". */
export function thingOf(name: string): string {
  const last = name.split(/[./]/).filter((part) => part !== '').at(-1) ?? name
  const short = last.replace(ENDINGS, '')
  const words = wordsOf(short === '' ? last : short)
  return words.length === 0 ? last : titleOf([...words.slice(0, -1), singular(words.at(-1)!)].join(' '))
}

/** What a read of SOAP gives: the name of its type, and "Delivery" of "GetDeliveryById" when the type only says that it is the answer. */
function thingOfRead({ name }: ApiOperation, type: string | null): string {
  const short = (type ?? '').replace(/(?<=\p{Ll})Type$/u, '')
  return short === '' || readsByName(short) ? thingInName(name ?? '') : thingOf(short)
}
/** "Delivery" of "GetDeliveryById" and of "MoveDelivery": what stands behind the word for what is done. */
export function thingInName(name: string): string {
  const [first = '', ...rest] = wordsOf(name)
  const by = rest.findIndex((word) => word === 'by' || word === 'for' || word === 'from' || word === 'with')
  const words = by > 0 ? rest.slice(0, by) : rest
  return words.length === 0 ? titleOf(first) : titleOf([...words.slice(0, -1), singular(words.at(-1)!)].join(' '))
}

interface Found {
  value: Value
  /** The name of its schema, or none. */
  name: string | null
  many: boolean
}

/** The record inside an answer: the answer itself, the items of a list, or what stands in `data`. */
function recordIn(shapes: Shapes, answer: Value | undefined): Found | null {
  const whole = shapes.flat(answer)
  if (!whole) return null
  const items = field(whole.schema, 'items')
  if (items !== undefined) { const inner = shapes.flat(items); return inner && field(inner.schema, 'properties') !== undefined ? { value: items, name: inner.name, many: true } : null }
  const properties = fieldsOf(field(whole.schema, 'properties'))
  if (!properties) return null
  const names = Object.keys(properties)
  if (names.some((name) => KEY_NAMES.includes(name.toLowerCase()))) return { value: answer!, name: whole.name, many: false }
  // `{ "refund": …, "errors": … }`: what stands around the record says how the call went, and not what it gave.
  const inside = names.filter((name) => !AROUND.test(name)).map((name) => ({ name, flat: shapes.flat(properties[name]) })).filter(({ flat }) => flat !== null)
  const lists = inside.filter(({ flat }) => field(flat!.schema, 'items') !== undefined).map(({ name, flat }) => ({ name, items: field(flat!.schema, 'items')!, inner: shapes.flat(field(flat!.schema, 'items')) })).filter(({ inner }) => inner && field(inner.schema, 'properties') !== undefined)
  const list = lists.find(({ name }) => PAGE_FIELDS.test(name)) ?? (lists.length === 1 && names.length <= 8 ? lists[0] : undefined)
  if (list) return { value: list.items, name: list.inner!.name, many: true }
  const one = names.length <= 4 || inside.length === 1 ? inside.find(({ name, flat }) => (ONE_FIELDS.test(name) || inside.length === 1) && field(flat!.schema, 'properties') !== undefined) : undefined
  if (one) return { value: properties[one.name]!, name: one.flat!.name, many: false }
  return { value: answer!, name: whole.name, many: false }
}

/** What a read needs to find one: the last part of its address, or the only thing that a call with SOAP has to say. */
export function findsBy(shapes: Shapes, { path, raw, soap }: ApiOperation): string | null {
  if (!soap) return /\{([^{}]*)\}[^/{}]*$/.exec(path)?.[1] ?? null
  const content = jsonOf(field(field(raw, 'requestBody'), 'content'))
  let schema = content && shapes.of(content.schema, 'input', true).schema
  for (let depth = 0; depth < 3 && schema?.type === 'object'; depth++) {
    const inside = Object.entries(schema.properties)
    if (inside.length === 1 && inside[0]![1].type === 'object') { schema = inside[0]![1]; continue }
    const needed = inside.length === 1 ? inside : inside.filter(([name]) => (schema as ObjectData).required?.includes(name))
    return needed.length === 1 && isKeyField(needed[0]![1]) ? needed[0]![0] : null
  }
  return null
}

const isKeyField = (schema: DataSchema | undefined): boolean => schema !== undefined && (schema.type === 'integer' || (schema.type === 'string' && schema.format !== 'decimal'))

/** What makes one record different from all others. The parameter with which a read finds one says the most. */
function keyOf(schema: ObjectData, operation: ApiOperation, by: string | null, many: boolean): ApiRecord['key'] {
  const has = (name: string) => Object.hasOwn(schema.properties, name) && isKeyField(schema.properties[name])
  // `/stock/{productId}` with a list as its answer: many of them have this product, so it is the key of something else
  const parameter = many ? null : by
  if (parameter !== null) {
    const reason = `\`${operation.place}\` finds one by it.`
    if (has(parameter)) return { fields: [parameter], reason }
    const words = wordsOf(parameter)
    const fitting = Object.keys(schema.properties).find((name) => has(name) && KEY_NAMES.includes(name.toLowerCase()) && words.at(-1) === wordsOf(name).at(-1)) ?? Object.keys(schema.properties).find((name) => has(name) && wordsOf(name).join(' ') === words.join(' '))
    if (fitting !== undefined) return { fields: [fitting], reason }
  }
  const usual = KEY_NAMES.flatMap((name) => Object.keys(schema.properties).find((one) => one.toLowerCase() === name) ?? []).find(has)
  return usual === undefined ? null : { fields: [usual], reason: 'Its name says so.' }
}

/** The records of all reads, one for each schema, with the route from which each is described best. */
export function recordsOf(shapes: Shapes, operations: readonly ApiOperation[]): Records {
  const result: Records = { records: [], ofRoute: new Map(), ofSchema: new Map() }
  const reads = operations.filter(({ method, becomes, soap, deprecated }) => (method === 'GET' || (soap && becomes === 'read')) && !deprecated)
  const found = reads.flatMap((operation, index) => {
    const { json } = answerOf(shapes.root, operation.raw)
    const record = json && recordIn(shapes, json.schema)
    const by = findsBy(shapes, operation)
    return record ? [{ operation, index, record, by, one: !record.many && (operation.soap ? by !== null : operation.path.endsWith('}')) }] : []
  })
  // One record by its key first, on the shortest way to it. The rest in the order of the file.
  found.sort((a, b) => Number(b.one) - Number(a.one) || (a.one ? partsOf(a.operation.path).length - partsOf(b.operation.path).length : 0) || a.index - b.index)
  for (const { operation, record, one, by } of found) {
    const route = routeOf(operation.path)
    const known = (record.name === null ? undefined : result.ofSchema.get(record.name)) ?? result.ofRoute.get(route)
    if (known) {
      if (record.name !== null && !result.ofSchema.has(record.name)) result.ofSchema.set(record.name, known)
      if (!result.ofRoute.has(route)) result.ofRoute.set(route, known)
      continue
    }
    const shape = shapes.of(record.value, 'output')
    if (shape.schema?.type !== 'object' || Object.keys(shape.schema.properties).length === 0) continue
    const key = keyOf(shape.schema, operation, by, record.many)
    // `/status` answers with fields too, but nobody works with "a status" as with a record.
    if (!operation.path.endsWith('}') && key === null) continue
    const thing = partsOf(operation.path).filter((part) => !part.includes('{')).at(-1) ?? 'record'
    const made: ApiRecord = { title: operation.soap ? thingOfRead(operation, record.name) : record.name !== null && wordsOf(record.name).length > 0 ? thingOf(record.name) : titleOf(singular(thing)), from: operation, schema: shape.schema, notes: shape.notes, key }
    result.records.push(made)
    if (record.name !== null) result.ofSchema.set(record.name, made)
    result.ofRoute.set(route, made)
    // The list of the same things, when it says less about them: `/invoices` for `/invoices/{invoiceId}`.
    const list = route.replace(/\/\{\}$/, '')
    if (one && list !== '' && !result.ofRoute.has(list)) result.ofRoute.set(list, made)
  }
  return result
}

/** The raw schema of an answer, for the name of what a new record is. */
export const schemaName = (shapes: Shapes, raw: Fields): string | null => { const { json } = answerOf(shapes.root, raw); const found = json && recordIn(shapes, json.schema); return found?.name ?? null }
