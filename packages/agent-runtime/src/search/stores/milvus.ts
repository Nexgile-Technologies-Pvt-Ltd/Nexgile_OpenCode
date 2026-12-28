/**
 * Milvus, and the service that runs it for others, over the second version of its REST API. Read on 28 December 2026:
 * - search and query: https://milvus.io/api-reference/restful/v2.6.x/v2/Vector%20(v2)/Search.md
 * - filters: https://milvus.io/docs/boolean.md
 * - what a collection says about itself: https://milvus.io/api-reference/restful/v2.5.x/v2/Collection%20(v2)/Describe.md
 *
 * A mistake comes with the status 200 and a number in the answer. An index can be written as `database.collection`.
 */
import { amongWhole, bothWays, type Filter, type Value, written } from './filter.ts'
import { cosineFrom, type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexLook, type IndexPlace, type IndexStore, inRange, kindOf, listOf, loose, mayRead, type Measure, numberOf, numbers, StoreProblem, textOf, theList, wanted } from './store.ts'

const TITLE = 'Milvus'
const MEASURES: Readonly<Record<string, Measure>> = { COSINE: 'cosine', IP: 'dot', L2: 'euclid' }
const VECTORS: Readonly<Record<string, string>> = { FloatVector: 'float32', Float16Vector: 'float16', BFloat16Vector: 'bfloat16', Int8Vector: 'int8' }
const KINDS: Readonly<Record<string, FieldKind>> = { VarChar: 'text', String: 'text', Bool: 'yes', Int8: 'number', Int16: 'number', Int32: 'number', Int64: 'number', Float: 'number', Double: 'number', Timestamptz: 'day', JSON: 'unknown' }

function placeOf(index: string): { collectionName: string; dbName?: string } {
  const cut = index.indexOf('.')
  return cut < 0 ? { collectionName: index } : { dbName: index.slice(0, cut), collectionName: index.slice(cut + 1) }
}

/** Codes of its answers: https://milvus.io/api-reference/restful/v2.6.x/About.md */
const NO_COLLECTION = 100
async function ask(line: HttpLine, path: string, index: string, body: Readonly<Record<string, unknown>>, signal: AbortSignal, writes?: true): Promise<unknown> {
  const { answer } = await line.ask({ method: 'POST', path: `/v2/vectordb/${path}`, body: { ...placeOf(index), ...body }, ...(writes && { writes }) }, signal)
  const { code, data } = loose(answer)
  if (code === 0 || code === 200) return data
  if (code === NO_COLLECTION) throw new StoreProblem('no_index', `${TITLE} has no collection with the name "${index}".`)
  throw new StoreProblem('strange', `${TITLE} refused the request with its number ${numberOf(code) ?? 'unknown'}. Its own log says why.`)
}

/** Fields that were not named when the collection was made lie in one of their own, under any name. */
const isJson = ({ type }: IndexField): boolean => type === undefined || type === 'JSON'
const isWholeNumber = ({ type }: IndexField): boolean => type?.startsWith('Int') === true
function called(field: IndexField): string {
  const [first = '', ...rest] = field.name.split('.')
  if (!/^[A-Za-z_]\w*$/.test(first) || rest.some((one) => /["\\\p{Cc}]/u.test(one) || one === '')) throw new StoreProblem('cannot', `${TITLE} cannot compare the field "${field.name}": its name has signs that no question may have.`)
  return first + rest.map((one) => `["${one}"]`).join('')
}

/**
 * A value in the text of a question, with every sign that is no letter, digit or space as its number. Values beside the text would be the usual way, and
 * that way "not" in front of a list lets everything through (seen in its version 2.6.8).
 */
const inside = (value: Value): string =>
  typeof value !== 'string' ? String(value) : `"${[...value].map((sign) => (/[\p{L}\p{N} ]/u.test(sign) ? sign : sign.length === 1 ? `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}` : `\\U${sign.codePointAt(0)!.toString(16).padStart(8, '0')}`)).join('')}"`
const listed = (values: readonly Value[]): string => `[${values.map(inside).join(', ')}]`

const joined = (word: 'and' | 'or') => (parts: string[]): string => (parts.length === 1 ? parts[0]! : `(${parts.join(` ${word} `)})`)
const SIGNS = { less: '<', at_most: '<=', more: '>', at_least: '>=' } as const
const OPPOSITE = { less: '>=', at_most: '>', more: '<=', at_least: '<' } as const
/** With its opposite beside each piece: "not" in front of "is not null" finds nothing at all there. */
const EXPRESSION = bothWays<string>({
  and: joined('and'),
  or: joined('or'),
  in(field, values) {
    const name = called(field)
    if (field.kind === 'texts' && !isJson(field)) return { yes: `ARRAY_CONTAINS_ANY(${name}, ${listed(values)})`, no: `(not ARRAY_CONTAINS_ANY(${name}, ${listed(values)}))` }
    // a field of whole numbers refuses a question with another one, and has none that is equal to it
    if (isWholeNumber(field)) values = values.filter((one) => Number.isInteger(one))
    if (!isJson(field)) return { yes: `${name} in ${listed(values)}`, no: `${name} not in ${listed(values)}` }
    // values of two kinds in one list are refused, and so are two lists behind each other that could be one
    const kinds = [...new Set(values.map((one) => typeof one))].map((kind) => listed(values.filter((one) => typeof one === kind)))
    return {
      yes: joined('or')(kinds.map((some) => `(exists ${name} and (${name} in ${some} or json_contains_any(${name}, ${some})))`)),
      no: joined('and')(kinds.map((some) => `(${name} not in ${some} and (not json_contains_any(${name}, ${some})))`)),
    }
  },
  is(field, sign, value) {
    const name = called(field)
    if (isWholeNumber(field)) ({ sign, value } = amongWhole(sign, value))
    return { yes: `${name} ${SIGNS[sign]} ${inside(value)}`, no: `${name} ${OPPOSITE[sign]} ${inside(value)}` }
  },
  // `like` has signs of its own. So: from this text on, and before every text that goes on with something greater
  begins(field, text) {
    const [name, from, to] = [called(field), inside(text), inside(`${text}\u{10ffff}`)]
    return { yes: `(${name} >= ${from} and ${name} < ${to})`, no: `(${name} < ${from} or ${name} >= ${to})` }
  },
  isThere: (field) => (isJson(field) ? { yes: `exists ${called(field)}`, no: `(not exists ${called(field)})` } : { yes: `${called(field)} is not null`, no: `${called(field)} is null` }),
})
const expression = (filter: Filter | null): { filter?: string } => (filter ? { filter: written(filter, TITLE, EXPRESSION).yes } : {})

/** A list comes as `{ Data: { StringData: { data: [...] } } }`. */
const plain = (value: unknown): unknown => {
  const { Data: data } = loose(value)
  return data === undefined ? value : listOf(loose(Object.values(loose(data))[0]).data)
}
/** And a field with JSON as its text. */
const parsed = (value: unknown): unknown => {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value) as unknown
  } catch {
    return value
  }
}
/** `json`: the fields with JSON. Without it, those in which the look has found others. */
const hits = (rows: unknown, look: IndexLook, likeness: (distance: unknown) => number | null, json = new Set(look.fields.filter(({ name, type }) => type === 'JSON' && name.includes('.')).map(({ name }) => name.split('.')[0]!))): IndexHit[] =>
  theList(rows, TITLE, 'list "data"').map(loose).map(({ distance, ...values }) => ({
    id: textOf(values[look.key ?? 'id']) ?? '',
    likeness: likeness(distance),
    values: flat(Object.fromEntries(Object.entries(values).map(([name, one]) => [name, json.has(name) ? parsed(one) : plain(one)]))),
  }))
const likenessOf = (measure: Measure | undefined) => (distance: unknown): number | null => {
  const number = numberOf(distance)
  if (number === null) return null
  return measure === 'cosine' || measure === 'dot' ? inRange(number) : measure === 'euclid' ? inRange(cosineFrom.squared(number)) : null
}
const NONE = () => null

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
/** The field that the store itself fills with the words of the text. */
const wordsField = ({ look, fields }: Pick<IndexPlace, 'look' | 'fields'>): string | null => look.fields.find(({ name, words }) => name === fields.text && words)?.by ?? null

/** Fields of a JSON object come back with the whole of it. */
const output = (place: IndexPlace): string[] => [...new Set([...(place.look.key === undefined ? [] : [place.look.key]), ...wanted(place).map((name) => name.split('.')[0]!)])]
/** What was written a moment ago is found, too. */
const NOW = { consistencyLevel: 'Bounded' }

export const milvus: IndexStore<HttpLine> = {
  title: TITLE,
  can: (place) => ({ words: wordsField(place) === null ? null : 'ranked', meaning: vectorField(place) !== null, write: true }),
  async look(line, index, signal) {
    const described = loose(await ask(line, 'collections/describe', index, {}, signal))
    const [counted] = listOf(await ask(line, 'entities/query', index, { filter: '', outputFields: ['count(*)'], ...NOW }, signal)).map(loose)
    const measures = new Map(listOf(described.indexes).map(loose).map(({ fieldName, metricType }) => [fieldName, String(metricType)]))
    // a function with the number 1 looks for words
    const words = new Map(listOf(described.functions).map(loose).filter(({ type }) => type === 1 || type === 'BM25').map(({ inputFieldNames, outputFieldNames }) => [listOf(inputFieldNames)[0], String(listOf(outputFieldNames)[0])]))
    const fields = theList(described.fields, TITLE, 'list "fields"').map(loose).map(({ name, type, elementType, params, isFunctionOutput }): IndexField => {
      const own = new Map(listOf(params).map(loose).map(({ key, value }) => [key, value]))
      const element = VECTORS[String(type)]
      const common = { name: String(name), type: String(type), filters: element === undefined && isFunctionOutput !== true && !String(type).endsWith('Vector'), shows: element === undefined && isFunctionOutput !== true }
      if (element !== undefined) return { ...common, kind: 'vector', size: numberOf(own.get('dim')), measure: MEASURES[measures.get(name) ?? ''] ?? 'other', element, words: false }
      const kind = type === 'Array' ? (elementType === 'VarChar' ? 'texts' : 'other') : (KINDS[String(type)] ?? 'other')
      return { ...common, kind, words: words.has(name), ...(words.has(name) && { by: words.get(name)! }) }
    })
    const key = listOf(described.fields).map(loose).find(({ primaryKey }) => primaryKey === true)
    // what lies in a field with JSON, or in one that was not named when the collection was made, only the first parts show
    const inside = new Map<string, FieldKind>()
    if (described.enableDynamicField === true || fields.some(({ type }) => type === 'JSON')) {
      const some = await ask(line, 'entities/query', index, { filter: '', limit: 10, outputFields: ['*'], ...NOW }, signal)
      for (const { values } of hits(some, { parts: null, fields: [], isWhole: false }, NONE, new Set(fields.filter(({ type }) => type === 'JSON').map(({ name }) => name)))) for (const [name, value] of Object.entries(values)) if (value !== null && !fields.some((one) => one.name === name)) inside.set(name, kindOf(value))
    }
    fields.push(...[...inside].map(([name, kind]): IndexField => ({ name, kind, type: 'JSON', filters: true, words: false, shows: true })))
    return { parts: numberOf(counted?.['count(*)']), fields: fields.filter(({ name, type }) => type !== 'JSON' || inside.has(name) || ![...inside.keys()].some((long) => long.startsWith(`${name}.`))), isWhole: described.enableDynamicField !== true && inside.size === 0, ...(key && { key: String(key.name) }) }
  },
  some: async (line, place, most, signal) => hits(await ask(line, 'entities/query', place.index, { filter: '', limit: most, outputFields: output(place), ...NOW }, signal), place.look, NONE),
  async byWords(line, place, { words, most, filter, signal }) {
    return hits(await ask(line, 'entities/search', place.index, { data: [words.join(' ')], annsField: wordsField(place)!, limit: most, outputFields: output(place), ...expression(filter), ...NOW }, signal), place.look, NONE)
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const field = vectorField(place)!
    return hits(await ask(line, 'entities/search', place.index, { data: [numbers(vector)], annsField: field.name, limit: most, outputFields: output(place), ...expression(filter), ...NOW }, signal), place.look, likenessOf(field.measure))
  },
  async one(line, place, id, signal) {
    const key = place.look.key ?? 'id'
    const isNumber = place.look.fields.some(({ name, kind }) => name === key && kind === 'number')
    const field: IndexField = { name: key, kind: isNumber ? 'number' : 'text', type: 'VarChar', filters: true, words: false, shows: true }
    // a number of 19 digits is more than a number of this language holds
    if (isNumber && !Number.isSafeInteger(Number(id))) return null
    return hits(await ask(line, 'entities/query', place.index, { ...expression({ field, in: [isNumber ? Number(id) : id] }), limit: 1, outputFields: output(place), ...NOW }, signal), place.look, NONE)[0] ?? null
  },
  own: {
    atOnce: 500,
    names: { begins: 'nexgile', between: '_' },
    async make(line, index, size, signal) {
      if (loose(await ask(line, 'collections/has', index, {}, signal)).has === true) return 'there'
      const field = (fieldName: string, dataType: string, elementTypeParams?: Record<string, unknown>, more?: Record<string, unknown>) => ({ fieldName, dataType, ...(elementTypeParams && { elementTypeParams }), ...more })
      const whole = (fieldName: string) => field(fieldName, 'Int32')
      await ask(line, 'collections/create', index, {
        schema: {
          autoID: false, enableDynamicField: false,
          fields: [
            field('id', 'VarChar', { max_length: '36' }, { isPrimary: true }), field('document', 'VarChar', { max_length: '512' }), whole('number'), whole('since'), whole('until'),
            field('readers', 'Array', { max_length: '512', max_capacity: '4096' }, { elementDataType: 'VarChar' }), field('vector', 'FloatVector', { dim: String(size) }),
          ],
        },
        indexParams: [{ fieldName: 'vector', indexName: 'vector', metricType: 'COSINE', params: { index_type: 'AUTOINDEX' } }],
      }, signal, true)
      return 'made'
    },
    async put(line, index, parts, signal) {
      if (parts.length > 0) await ask(line, 'entities/upsert', index, { data: parts.map(({ vector, ...part }) => ({ ...part, vector: numbers(vector) })) }, signal, true)
    },
    async remove(line, index, ids, signal) {
      if (ids.length > 0) await ask(line, 'entities/delete', index, { filter: `id in ${listed(ids)}` }, signal, true)
    },
    async drop(line, index, signal) {
      await ask(line, 'collections/drop', index, {}, signal, true)
    },
    async near(line, index, { vector, most, version, readers, documents, signal }) {
      const reader = mayRead(readers)
      const filter = [`since <= ${version}`, `until > ${version}`, ...(reader ? [`ARRAY_CONTAINS_ANY(readers, ${listed(reader)})`] : []), ...(documents ? [`document in ${listed(documents)}`] : [])].join(' and ')
      const rows = await ask(line, 'entities/search', index, { data: [numbers(vector)], annsField: 'vector', limit: most, outputFields: ['document', 'number'], filter, consistencyLevel: 'Strong' }, signal)
      return theList(rows, TITLE, 'list "data"').map(loose).map(({ distance, document, number }) => ({ document: String(document), number: Number(number), likeness: likenessOf('cosine')(distance) ?? 0 }))
    },
  },
}
