/**
 * Pinecone over the REST API of an index. Read on 28 December 2026, its version 2026-10:
 * - the nearest vectors: https://docs.pinecone.io/reference/api/2026-10/data-plane/query
 * - an index with documents, which it searches by words, too: https://docs.pinecone.io/reference/api/2026-10/data-plane/search_documents
 * - filters: https://docs.pinecone.io/guides/search/filter-by-metadata
 * - what is in it: https://docs.pinecone.io/reference/api/2026-10/data-plane/describeindexstats
 *
 * The address of the connection is the one of the index, so what is an index elsewhere is a namespace here. There are two kinds: one answers at the
 * addresses for vectors, the other at the ones for documents, and each refuses the other's.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import type { JsonObject } from '../../contracts/index.ts'
import { type BothWays, bothWays, type Filter, written } from './filter.ts'
import { type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexLook, type IndexPlace, type IndexStore, inRange, kindOf, listOf, loose, mayRead, type Measure, numberOf, numbers, sameKind, StoreProblem, textOf, theList, wanted } from './store.ts'

const TITLE = 'Pinecone'
const headers = { 'x-pinecone-api-version': '2026-10' }
const MEASURES: Readonly<Record<string, Measure>> = { cosine: 'cosine', dotproduct: 'dot', euclidean: 'euclid' }
const NO_NAME = '(vector)'
/** In place of a key: parts lie in documents, and not beside vectors. */
const DOCUMENTS = '_id'
const at = (namespace: string, what: string): string => `/namespaces/${encodeURIComponent(namespace)}/documents/${what}`

const one = (name: string, sign: string, value: unknown): JsonObject => ({ [name]: { [sign]: value } }) as JsonObject
const OPPOSITE = { $lt: '$gte', $lte: '$gt', $gt: '$lte', $gte: '$lt' } as const
const joined = (sign: '$and' | '$or') => (parts: JsonObject[]): JsonObject => (parts.length === 1 ? parts[0]! : { [sign]: parts })
const FILTER = bothWays<JsonObject>({
  and: joined('$and'),
  or: joined('$or'),
  in({ name }, values) {
    const { texts, numbers: some, yes } = sameKind(values)
    const lists = [texts, some].filter((list) => list.length > 0)
    return {
      yes: joined('$or')([...lists.map((list) => one(name, '$in', list)), ...yes.map((value) => one(name, '$eq', value))]),
      no: joined('$and')([...lists.map((list) => one(name, '$nin', list)), ...yes.map((value) => one(name, '$ne', value))]),
    }
  },
  is({ name }, sign, value): BothWays<JsonObject> {
    if (typeof value !== 'number') throw new StoreProblem('cannot', `${TITLE} compares only numbers by their size, and a condition does that with the day or the text in "${name}". An index can keep the day as a number, such as 20270131.`)
    const way = ({ less: '$lt', at_most: '$lte', more: '$gt', at_least: '$gte' } as const)[sign]
    return { yes: one(name, way, value), no: one(name, OPPOSITE[way], value) }
  },
  isThere: ({ name }) => ({ yes: one(name, '$exists', true), no: one(name, '$exists', false) }),
})
const filterFor = (filter: Filter | null): { filter?: JsonObject } => (filter ? { filter: written(filter, TITLE, FILTER).yes } : {})

/** For a way to compare that has the smallest number first, its documents do not say what the number is. */
const likenessOf = (measure: Measure | undefined) => (score: unknown): number | null => {
  const number = numberOf(score)
  return number !== null && (measure === 'cosine' || measure === 'dot') ? inRange(number) : null
}
const NONE = () => null

const isOfDocuments = ({ look: { key } }: Pick<IndexPlace, 'look'>): boolean => key === DOCUMENTS
const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null

const fromVectors = (rows: unknown[], likeness: (score: unknown) => number | null): IndexHit[] => rows.map(loose).map(({ id, score, metadata }) => ({ id: textOf(id) ?? '', likeness: likeness(score), values: flat(metadata) }))
const fromDocuments = (rows: unknown[], likeness: (score: unknown) => number | null): IndexHit[] =>
  rows.map(loose).map(({ _id: id, _score: score, _clauses: _, ...values }) => ({ id: textOf(id) ?? '', likeness: likeness(score), values: flat(values) }))

/** The first ones by their ids. */
async function first(line: HttpLine, namespace: string, isDocuments: boolean, most: number, fields: readonly string[] | null, signal: AbortSignal): Promise<IndexHit[]> {
  if (isDocuments) {
    const { answer } = await line.ask({ method: 'POST', path: at(namespace, 'list'), headers, body: { limit: most } }, signal)
    return byIds(line, namespace, true, theList(loose(answer).documents, TITLE, 'list "documents"').map((each) => String(loose(each)._id)), fields, signal)
  }
  const { answer } = await line.ask({ method: 'GET', path: '/vectors/list', headers, query: { namespace, limit: String(most) } }, signal)
  return byIds(line, namespace, false, theList(loose(answer).vectors, TITLE, 'list "vectors"').map((each) => String(loose(each).id)), fields, signal)
}
async function byIds(line: HttpLine, namespace: string, isDocuments: boolean, ids: readonly string[], fields: readonly string[] | null, signal: AbortSignal): Promise<IndexHit[]> {
  if (ids.length === 0) return []
  if (isDocuments) {
    const { answer } = await line.ask({ method: 'POST', path: at(namespace, 'fetch'), headers, body: { ids, ...(fields && { include_fields: fields }) } }, signal)
    return fromDocuments(Object.values(loose(loose(answer).documents)), NONE)
  }
  const { answer } = await line.ask({ method: 'GET', path: '/vectors/fetch', headers, query: [['namespace', namespace], ...ids.map((id): [string, string] => ['ids', id])] }, signal)
  return fromVectors(Object.values(loose(loose(answer).vectors)), NONE)
}

const stats = async (line: HttpLine, signal: AbortSignal) => loose((await line.ask({ method: 'POST', path: '/describe_index_stats', headers, body: {} }, signal)).answer)

export const pinecone: IndexStore<HttpLine> = {
  title: TITLE,
  can: (place) => ({ words: isOfDocuments(place) && place.look.fields.some(({ name, words }) => name === place.fields.text && words) ? 'ranked' : null, meaning: vectorField(place) !== null, write: !isOfDocuments(place) }),
  async look(line, namespace, signal) {
    const { dimension, metric, namespaces } = await stats(line, signal)
    const here = loose(namespaces)[namespace]
    // one that was emptied can go on standing there for a time
    if (here === undefined || numberOf(loose(here).vectorCount) === 0) throw new StoreProblem('no_index', `${TITLE} has no namespace "${namespace}" in this index, or nothing is in it.`)
    // the kind for vectors refuses every address for documents
    const { status } = await line.ask({ method: 'POST', path: at(namespace, 'list'), headers, body: { limit: 1 }, takes: [400, 404] }, signal)
    const isDocuments = status < 300
    const vector = { kind: 'vector' as const, size: numberOf(dimension), measure: metric === undefined ? ('cosine' as const) : (MEASURES[String(metric)] ?? 'other'), element: 'float32', filters: false, words: false, shows: false }
    const seen = new Map<string, FieldKind | 'numbers'>()
    for (const { values } of await first(line, namespace, isDocuments, 10, null, signal)) {
      for (const [name, value] of Object.entries(values)) seen.set(name, Array.isArray(value) && value.length > 0 && value.every((each) => typeof each === 'number') ? 'numbers' : kindOf(value))
    }
    const canWords = new Set<string>()
    if (isDocuments) {
      // which texts it can search is said only at another address, so it is asked for one word
      await Promise.all([...seen].filter(([, kind]) => kind === 'text').slice(0, 5).map(async ([name]) => {
        const asked = await line.ask({ method: 'POST', path: at(namespace, 'search'), headers, takes: [400], body: { score_by: [{ type: 'text', field: name, query: 'a' }], top_k: 1 } }, signal)
        if (asked.status < 300) canWords.add(name)
      }))
    }
    const fields = [...seen].map(([name, kind]): IndexField => (kind === 'numbers' ? { name, ...vector } : { name, kind, filters: true, words: canWords.has(name), shows: true }))
    return { parts: numberOf(loose(here).vectorCount), fields: isDocuments ? fields : [{ name: NO_NAME, ...vector }, ...fields], isWhole: false, ...(isDocuments && { key: DOCUMENTS }) } satisfies IndexLook
  },
  some: (line, place, most, signal) => first(line, place.index, isOfDocuments(place), Math.min(most, 100), wanted(place), signal),
  async byWords(line, place, { words, most, filter, signal }) {
    const { answer } = await line.ask({ method: 'POST', path: at(place.index, 'search'), headers, body: { score_by: [{ type: 'text', field: place.fields.text, query: words.join(' ') }], top_k: most, include_fields: wanted(place), ...filterFor(filter) } }, signal)
    return fromDocuments(theList(loose(answer).matches, TITLE, 'list "matches"'), NONE)
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const field = vectorField(place)!
    const likeness = likenessOf(field.measure)
    if (isOfDocuments(place)) {
      const { answer } = await line.ask({ method: 'POST', path: at(place.index, 'search'), headers, body: { score_by: [{ type: 'dense_vector', field: field.name, values: numbers(vector) }], top_k: most, include_fields: wanted(place), ...filterFor(filter) } }, signal)
      return fromDocuments(theList(loose(answer).matches, TITLE, 'list "matches"'), likeness)
    }
    const { answer } = await line.ask({ method: 'POST', path: '/query', headers, body: { namespace: place.index, topK: most, vector: numbers(vector), includeMetadata: true, ...filterFor(filter) } }, signal)
    return fromVectors(theList(loose(answer).matches, TITLE, 'list "matches"'), likeness)
  },
  one: async (line, place, id, signal) => (await byIds(line, place.index, isOfDocuments(place), [id], wanted(place), signal))[0] ?? null,
  /** A namespace of our own in the index at this address: an index itself is made, and paid for, at another one. */
  own: {
    atOnce: 200,
    names: { begins: 'nexgile', between: '-' },
    async make(line, namespace, size, signal) {
      const { dimension, metric, namespaces } = await stats(line, signal)
      if (numberOf(dimension) !== size) throw new StoreProblem('cannot', `The index of ${TITLE} takes vectors with ${numberOf(dimension) ?? 'an unknown number of'} numbers, and the model of this knowledge base makes ${size}. Make an index there that takes ${size}.`)
      if (metric !== undefined && metric !== 'cosine') throw new StoreProblem('cannot', `The index of ${TITLE} compares vectors by "${startOf(String(metric), 40)}". The Runtime writes only into one that compares them by "cosine".`)
      return (numberOf(loose(loose(namespaces)[namespace]).vectorCount) ?? 0) > 0 ? 'there' : 'made'
    },
    async put(line, namespace, parts, signal) {
      if (parts.length === 0) return
      const vectors = parts.map(({ id, vector, readers, ...metadata }) => ({ id, values: numbers(vector), metadata: { ...metadata, readers: [...readers] } }))
      await line.ask({ method: 'POST', path: '/vectors/upsert', headers, writes: true, body: { namespace, vectors } }, signal)
    },
    async remove(line, namespace, ids, signal) {
      if (ids.length > 0) await line.ask({ method: 'POST', path: '/vectors/delete', headers, writes: true, takes: [404], body: { namespace, ids } }, signal)
    },
    async drop(line, namespace, signal) {
      await line.ask({ method: 'POST', path: '/vectors/delete', headers, writes: true, takes: [404], body: { namespace, deleteAll: true } }, signal)
    },
    async near(line, namespace, { vector, most, version, readers, documents, signal }) {
      const reader = mayRead(readers)
      const filter = joined('$and')([one('since', '$lte', version), one('until', '$gt', version), ...(reader ? [one('readers', '$in', reader)] : []), ...(documents ? [one('document', '$in', documents)] : [])])
      const { answer } = await line.ask({ method: 'POST', path: '/query', headers, body: { namespace, topK: most, vector: numbers(vector), includeMetadata: true, filter } }, signal)
      return fromVectors(listOf(loose(answer).matches), likenessOf('cosine')).map(({ likeness, values }) => ({ document: String(values.document), number: Number(values.number), likeness: likeness ?? 0 }))
    },
  },
}
