/**
 * Weaviate over its REST API. Read on 28 December 2026:
 * - search over REST, and what older programs have in its place: https://docs.weaviate.io/weaviate/api/graphql/migration
 * - filters: https://docs.weaviate.io/weaviate/api/graphql/filters
 * - what a distance is: https://docs.weaviate.io/weaviate/config-refs/distances
 * - how a collection says what it has: https://docs.weaviate.io/weaviate/config-refs/collections
 *
 * An older one knows only GraphQL for a search. It is asked that way when it does not know the new address. An index can be written as
 * `Collection/customer` where a collection keeps its customers apart.
 */
import type { JsonObject } from '../../contracts/index.ts'
import { amongWhole, type Filter, type Value, type Writer, written } from './filter.ts'
import { cosineFrom, type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexPlace, type IndexStore, inRange, listOf, loose, mayRead, type Measure, numberOf, numbers, sameKind, StoreProblem, textOf, theList, wanted } from './store.ts'

const TITLE = 'Weaviate'
const MEASURES: Readonly<Record<string, Measure>> = { cosine: 'cosine', dot: 'dot', 'l2-squared': 'euclid' }
const KINDS: Readonly<Record<string, FieldKind>> = { text: 'text', string: 'text', 'text[]': 'texts', 'string[]': 'texts', uuid: 'texts', 'uuid[]': 'texts', int: 'number', number: 'number', 'int[]': 'number', 'number[]': 'number', date: 'day', boolean: 'yes' }
/** A collection from before there were several has one vector without a name. */
const NO_NAME = '(vector)'

function placeOf(index: string): { collection: string; tenant: { tenant?: string } } {
  const [collection = '', ...rest] = index.split('/')
  // the name becomes a word of a question, where nothing else may stand
  if (!/^[A-Za-z]\w{0,254}$/.test(collection)) throw new StoreProblem('no_index', `${TITLE} has no collection with the name "${index}": such a name has only letters, digits and underscores.`)
  return { collection: collection[0]!.toUpperCase() + collection.slice(1), tenant: rest.length > 0 ? { tenant: rest.join('/') } : {} }
}

/** Under which name a value stands, by the type of the field. */
const valueOf = (field: IndexField, one: Value): [string, Value] => {
  if (typeof one === 'boolean') return ['valueBoolean', one]
  if (typeof one === 'number') return [field.type?.startsWith('int') ? 'valueInt' : 'valueNumber', one]
  return field.kind === 'day' ? ['valueDate', one.length === 10 ? `${one}T00:00:00Z` : one] : ['valueText', one]
}
const WHERE: Writer<JsonObject> = {
  all: (operands) => ({ operator: 'And', operands }),
  any: (operands) => ({ operator: 'Or', operands }),
  not: (one) => ({ operator: 'Not', operands: [one] }),
  in(field, values) {
    const path = field.name.split('.')
    const { texts, numbers: some, yes } = sameKind(values)
    // a field of whole numbers does not know the others
    const fitting = field.type?.startsWith('int') ? some.filter(Number.isInteger) : some
    const operands = [
      ...(texts.length > 0 ? [{ path, operator: 'ContainsAny', valueTextArray: texts }] : []),
      ...(fitting.length > 0 ? [{ path, operator: 'ContainsAny', [`${valueOf(field, 1)[0]}Array`]: fitting }] : []),
      ...yes.map((one) => ({ path, operator: 'Equal', valueBoolean: one })),
    ]
    if (operands.length === 0) throw new StoreProblem('cannot', `The field "${field.name}" has only whole numbers, and a condition compares it with another one.`)
    return operands.length === 1 ? operands[0]! : { operator: 'Or', operands }
  },
  is(field, sign, value) {
    if (field.type?.startsWith('int')) ({ sign, value } = amongWhole(sign, value))
    const [name, one] = valueOf(field, value)
    return { path: field.name.split('.'), operator: { less: 'LessThan', at_most: 'LessThanEqual', more: 'GreaterThan', at_least: 'GreaterThanEqual' }[sign], [name]: one }
  },
  isThere: (field) => ({ path: field.name.split('.'), operator: 'IsNull', valueBoolean: false }),
}
const whereOf = (filter: Filter | null): { where?: JsonObject } => (filter ? { where: written(filter, TITLE, WHERE) } : {})

/** The same question in GraphQL. Each text is written as JSON, which is a text there, too; the names of operators stand without quotes. */
function graphql(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(graphql).join(' ')}]`
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  return `{${Object.entries(value).map(([name, one]) => `${name.replace(/^(value\w+)Array$/, '$1')}: ${name === 'operator' ? String(one) : graphql(one)}`).join(' ')}}`
}
/** `meta.source` and `meta.page` as `meta{source page}`. */
function fieldsOf(names: readonly string[]): string {
  const inside = new Map<string, string[]>()
  for (const name of names) {
    const [first = '', ...rest] = name.split('.')
    inside.set(first, [...(inside.get(first) ?? []), ...(rest.length > 0 ? [rest.join('.')] : [])])
  }
  return [...inside].filter(([name]) => /^\w+$/.test(name)).map(([name, some]) => (some.length > 0 ? `${name}{${fieldsOf(some)}}` : name)).join(' ')
}

const gone = (collection: string): StoreProblem => new StoreProblem('no_index', `${TITLE} has no collection "${collection}" any more, or this account may not see it.`)

/** Its answer to a question about a collection that has gone looks like the one to a wrong question. */
async function refusal(line: HttpLine, collection: string, signal: AbortSignal): Promise<StoreProblem> {
  const { status } = await line.ask({ method: 'GET', path: `/v1/schema/${collection}`, takes: [404] }, signal)
  return status === 404 ? gone(collection) : new StoreProblem('strange', `${TITLE} refused the question. Its own log says why.`)
}

/** Those that do not know the new address yet. */
const OLD = new WeakSet<HttpLine>()

interface Asked {
  how: 'near-vector' | 'bm25'
  body: Readonly<Record<string, unknown>>
  properties: readonly string[]
  most: number
  measure?: Measure | undefined
}
async function search(line: HttpLine, index: string, { how, body, properties, most, measure }: Asked, filter: { where?: JsonObject }, signal: AbortSignal): Promise<IndexHit[]> {
  const { collection, tenant } = placeOf(index)
  const isNear = how === 'near-vector'
  const likeness = (distance: unknown): number | null => {
    const number = isNear ? numberOf(distance) : null
    if (number === null) return null
    return measure === 'cosine' ? inRange(cosineFrom.distance(number)) : measure === 'dot' ? inRange(-number) : measure === 'euclid' ? inRange(cosineFrom.squared(number)) : null
  }
  if (!OLD.has(line)) {
    const roots = [...new Set(properties.map((name) => name.split('.')[0]!))]
    const { status, answer } = await line.ask({ method: 'POST', path: `/v1/search/${collection}/${how}`, takes: [404, 405, 422], body: { ...body, ...tenant, limit: most, returnProperties: roots, returnMetadata: [isNear ? 'distance' : 'score'], ...filter } }, signal)
    if (status < 300) return theList(loose(answer).results, TITLE, 'list "results"').map(loose).map(({ id, properties: values, metadata }) => ({ id: textOf(id) ?? '', likeness: likeness(loose(metadata).distance), values: flat(values) }))
    if (status === 422) throw await refusal(line, collection, signal)
    OLD.add(line)
  }
  const { vector, targetVector, query, queryProperties } = body
  const how2 = isNear ? `nearVector: ${graphql({ vector, ...(targetVector !== undefined && { targetVectors: [targetVector] }) })}` : `bm25: ${graphql({ query, properties: queryProperties })}`
  const text = `{Get{${collection}(limit: ${most} ${how2}${tenant.tenant === undefined ? '' : ` tenant: ${graphql(tenant.tenant)}`}${filter.where ? ` where: ${graphql(filter.where)}` : ''}){${fieldsOf(properties)} _additional{id ${isNear ? 'distance' : 'score'}}}}}`
  const { answer } = await line.ask({ method: 'POST', path: '/v1/graphql', body: { query: text } }, signal)
  const { data, errors } = loose(answer)
  // its message can hold a piece of what was searched
  if (listOf(errors).length > 0) throw await refusal(line, collection, signal)
  return theList(loose(loose(data).Get)[collection], TITLE, 'list of what was found').map(loose).map(({ _additional: more, ...values }) => ({ id: textOf(loose(more).id) ?? '', likeness: likeness(loose(more).distance), values: flat(values) }))
}

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
const target = (name: string): { targetVector?: string } => (name === NO_NAME ? {} : { targetVector: name })

function fieldsIn(properties: unknown, hasEmpty: boolean, before = ''): IndexField[] {
  return listOf(properties).map(loose).flatMap(({ name, dataType, indexFilterable, indexSearchable, nestedProperties }): IndexField[] => {
    const type = String(listOf(dataType)[0])
    const long = before + String(name)
    if (nestedProperties !== undefined) return fieldsIn(nestedProperties, hasEmpty, `${long}.`)
    const isInside = before !== ''
    return [{ name: long, kind: KINDS[type] ?? 'other', type, filters: !isInside && indexFilterable !== false, words: !isInside && indexSearchable === true && type.startsWith('text'), shows: true, ...(!hasEmpty && { knowsEmpty: false as const }) }]
  })
}

export const weaviate: IndexStore<HttpLine> = {
  title: TITLE,
  can: (place) => ({ words: place.look.fields.some(({ name, words }) => name === place.fields.text && words) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
  version: async (line, signal) => loose((await line.ask({ method: 'GET', path: '/v1/meta' }, signal)).answer).version,
  async look(line, index, signal) {
    const { collection, tenant } = placeOf(index)
    const { answer } = await line.ask({ method: 'GET', path: `/v1/schema/${collection}` }, signal)
    const { properties, vectorConfig, vectorIndexConfig, multiTenancyConfig, invertedIndexConfig } = loose(answer)
    if (loose(multiTenancyConfig).enabled === true && tenant.tenant === undefined) throw new StoreProblem('no_index', `The collection "${collection}" keeps its customers apart. Write which one, as in "${collection}/customer".`)
    const vectors = vectorConfig === undefined ? { [NO_NAME]: { vectorIndexConfig } } : loose(vectorConfig)
    // how many there are is said only this way; one that has it turned off says nothing
    const count = await line.ask({ method: 'POST', path: '/v1/graphql', takes: [403, 404, 405, 422], body: { query: `{Aggregate{${collection}${tenant.tenant === undefined ? '' : `(tenant: ${graphql(tenant.tenant)})`}{meta{count}}}}` } }, signal)
    const [first] = listOf(loose(loose(loose(count.answer).data).Aggregate)[collection])
    const [part] = listOf(loose((await line.ask({ method: 'GET', path: '/v1/objects', query: { class: collection, limit: '1', include: 'vector', ...tenant } }, signal)).answer).objects).map(loose)
    return {
      parts: numberOf(loose(loose(first).meta).count),
      fields: [
        ...Object.entries(vectors).map(([name, one]): IndexField => {
          const { distance, multivector } = loose(loose(one).vectorIndexConfig)
          const kept = name === NO_NAME ? part?.vector : loose(part?.vectors)[name]
          // it does not say how many numbers a vector has before there is one
          return { name, kind: loose(multivector).enabled === true ? 'other' : 'vector', size: Array.isArray(kept) ? kept.length : null, measure: MEASURES[String(distance)] ?? 'other', element: 'float32', filters: false, words: false, shows: false }
        }),
        ...fieldsIn(properties, loose(invertedIndexConfig).indexNullState === true),
      ],
      isWhole: true,
    }
  },
  async some(line, { index }, most, signal) {
    const { collection, tenant } = placeOf(index)
    const { answer } = await line.ask({ method: 'GET', path: '/v1/objects', query: { class: collection, limit: String(most), ...tenant } }, signal)
    return theList(loose(answer).objects, TITLE, 'list "objects"').map(loose).map(({ id, properties }) => ({ id: textOf(id) ?? '', likeness: null, values: flat(properties) }))
  },
  byWords(line, place, { words, most, filter, signal }) {
    const names = [place.fields.text, place.fields.title].filter((name) => name !== undefined && place.look.fields.some((one) => one.name === name && one.words))
    return search(line, place.index, { how: 'bm25', body: { query: words.join(' '), queryProperties: names }, properties: wanted(place), most }, whereOf(filter), signal)
  },
  byMeaning(line, place, { vector, most, filter, signal }) {
    const field = vectorField(place)!
    return search(line, place.index, { how: 'near-vector', body: { vector: numbers(vector), ...target(field.name) }, properties: wanted(place), most, measure: field.measure }, whereOf(filter), signal)
  },
  async one(line, { index }, id, signal) {
    const { collection, tenant } = placeOf(index)
    const { status, answer } = await line.ask({ method: 'GET', path: `/v1/objects/${collection}/${encodeURIComponent(id)}`, query: tenant as Record<string, string>, takes: [404, 422] }, signal)
    return status < 300 ? { id, likeness: null, values: flat(loose(answer).properties) } : null
  },
  own: {
    atOnce: 200,
    names: { begins: 'Nexgile', between: '_' },
    async make(line, index, size, signal) {
      const property = (name: string, type: string) => ({ name, dataType: [type], indexFilterable: true, ...(type.startsWith('text') && { indexSearchable: false, tokenization: 'field' }) })
      const { status } = await line.ask({
        method: 'POST', path: '/v1/schema', writes: true, takes: [422],
        body: { class: index, vectorizer: 'none', vectorIndexConfig: { distance: 'cosine' }, properties: [property('document', 'text'), property('number', 'int'), property('since', 'int'), property('until', 'int'), property('readers', 'text[]')] },
      }, signal)
      if (status !== 422) return 'made'
      const there = await line.ask({ method: 'GET', path: `/v1/schema/${index}`, takes: [404] }, signal)
      if (there.status === 200) return 'there'
      throw new StoreProblem('strange', `${TITLE} did not make the collection "${index}" for vectors with ${size} numbers.`)
    },
    async put(line, index, parts, signal) {
      if (parts.length === 0) return
      // to write into a collection that is not there makes one, in which each word of a reader stands alone: when somebody has taken ours away, the parts of before would be missing without a word
      const there = await line.ask({ method: 'GET', path: `/v1/schema/${index}`, writes: true, takes: [404] }, signal)
      if (there.status === 404 || !listOf(loose(there.answer).properties).map(loose).some(({ name, tokenization }) => name === 'readers' && tokenization === 'field')) throw gone(index)
      const objects = parts.map(({ id, vector, ...properties }) => ({ class: index, id, vector: numbers(vector), properties }))
      const { answer } = await line.ask({ method: 'POST', path: '/v1/batch/objects', writes: true, body: { objects } }, signal)
      const wrong = theList(answer, TITLE, 'list of what was written').map((one) => loose(loose(one).result)).find(({ status }) => status !== undefined && status !== 'SUCCESS')
      if (wrong) throw new StoreProblem('strange', `${TITLE} did not take a part that the Runtime wrote.`)
    },
    async remove(line, index, ids, signal) {
      if (ids.length === 0) return
      await line.ask({ method: 'DELETE', path: '/v1/batch/objects', writes: true, body: { match: { class: index, where: { path: ['id'], operator: 'ContainsAny', valueTextArray: [...ids] } } } }, signal)
    },
    async drop(line, index, signal) {
      await line.ask({ method: 'DELETE', path: `/v1/schema/${index}`, writes: true, takes: [404] }, signal)
    },
    async near(line, index, { vector, most, version, readers, documents, signal }) {
      const reader = mayRead(readers)
      const isOneOf = (name: string, valueTextArray: readonly string[]) => ({ path: [name], operator: 'ContainsAny', valueTextArray: [...valueTextArray] })
      const operands = [{ path: ['since'], operator: 'LessThanEqual', valueInt: version }, { path: ['until'], operator: 'GreaterThan', valueInt: version }, ...(reader ? [isOneOf('readers', reader)] : []), ...(documents ? [isOneOf('document', documents)] : [])]
      const found = await search(line, index, { how: 'near-vector', body: { vector: numbers(vector) }, properties: ['document', 'number'], most, measure: 'cosine' }, { where: { operator: 'And', operands } as JsonObject }, signal)
      return found.map(({ likeness, values }) => ({ document: String(values.document), number: Number(values.number), likeness: likeness ?? 0 }))
    },
  },
}
