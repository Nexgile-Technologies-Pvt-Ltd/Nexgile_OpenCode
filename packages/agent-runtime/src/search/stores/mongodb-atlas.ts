/**
 * MongoDB Atlas, whose search indexes stand beside a collection. Read on 28 December 2026:
 * - the nearest vectors: https://www.mongodb.com/docs/vector-search/query/aggregation-stages/vector-search-stage/
 * - which search indexes a collection has: https://www.mongodb.com/docs/manual/reference/operator/aggregation/listsearchindexes/
 * - how one is made: https://www.mongodb.com/docs/manual/reference/command/createsearchindexes/
 *
 * It has no address for HTTP any more, so a line of the database itself is used. An index is written as `database.collection`. Asked for a search
 * index that is not there, or that is still being made, the database says "nothing found". So it is asked first which ones it has.
 */
import type { Json } from '../../contracts/index.ts'
import { type Filter, type Value, type Writer, written } from './filter.ts'
import { type CommandLine, cosineFrom, flat, type IndexField, type IndexHit, type IndexPlace, type IndexStore, inRange, kindOf, listOf, loose, mayRead, type Measure, numberOf, numbers, StoreProblem, textOf, theList, wanted } from './store.ts'

const TITLE = 'MongoDB Atlas'
const MEASURES: Readonly<Record<string, Measure>> = { cosine: 'cosine', dotProduct: 'dot', euclidean: 'euclid' }
type Document = Record<string, unknown>

function placeOf(index: string): { database: string; collection: string } {
  const cut = index.indexOf('.')
  if (cut < 1 || cut === index.length - 1) throw new StoreProblem('no_index', `Write the index as "database.collection": "${index}" does not say both.`)
  return { database: index.slice(0, cut), collection: index.slice(cut + 1) }
}

const pipe = async (line: CommandLine, { database, collection }: { database?: string; collection: string }, pipeline: Document[], signal: AbortSignal, more: { takes?: readonly number[]; writes?: true } = {}): Promise<Document[]> => {
  return rowsOf(await line.run({ aggregate: collection, pipeline, cursor: { batchSize: 1_000 } }, signal, { ...(database !== undefined && { database }), ...more }))
}
const rowsOf = (answer: Document): Document[] => listOf(loose(answer.cursor).firstBatch).map(loose)

/** Its own kinds of value as the ones that a text file can hold. */
function plain(value: unknown): Json {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (Array.isArray(value)) return value.map(plain)
  if (typeof value === 'bigint') return Number(value)
  if (typeof value !== 'object' || value === null) return (value ?? null) as Json
  const kind = (value as { _bsontype?: string })._bsontype
  if (kind === undefined) return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, plain(one)]))
  return kind === 'Decimal128' || kind === 'Long' || kind === 'Double' || kind === 'Int32' ? Number(String(value)) : kind === 'Binary' ? null : String(value)
}
const hits = (rows: Document[], likeness: (score: unknown) => number | null): IndexHit[] =>
  rows.map(({ _id: id, score, ...values }) => ({ id: textOf(plain(id)) ?? '', likeness: likeness(score), values: flat(plain(loose(values.values))) }))

const bsonOf = (field: IndexField, value: Value | string): unknown => (field.kind === 'day' && typeof value === 'string' ? new Date(value.length === 10 ? `${value}T00:00:00Z` : value) : value)
/** Every value stands behind an operator, and is a text, a number or a day: none of them is a piece of the question. */
const MATCH: Writer<Document> = {
  all: ($and) => ({ $and }),
  any: ($or) => ({ $or }),
  not: (one) => ({ $nor: [one] }),
  in(field, values) {
    // in a list, its search for vectors takes 2020.5 for 2020 when the field has whole numbers
    const parted = values.filter((one) => typeof one === 'number' && !Number.isInteger(one))
    const others = values.filter((one) => !parted.includes(one))
    const some = [...(others.length > 0 ? [{ [field.name]: { $in: others.map((one) => bsonOf(field, one)) } }] : []), ...parted.map((one) => ({ [field.name]: { $eq: one } }))]
    return some.length === 1 ? some[0]! : { $or: some }
  },
  is: (field, sign, value) => ({ [field.name]: { [{ less: '$lt', at_most: '$lte', more: '$gt', at_least: '$gte' }[sign]]: bsonOf(field, value) } }),
  // from this text on, and before every text that goes on with something greater
  begins: ({ name }, text) => ({ [name]: { $gte: text, $lt: `${text}\u{10ffff}` } }),
  isThere: ({ name }) => ({ [name]: { $exists: true } }),
}
const matching = (filter: Filter | null): Document | null => (filter ? written(filter, TITLE, MATCH) : null)

const likenessOf = (measure: Measure | undefined) => (score: unknown): number | null => {
  const number = numberOf(score)
  if (number === null || number <= 0) return null
  return measure === 'cosine' || measure === 'dot' ? inRange(cosineFrom.half(number)) : measure === 'euclid' ? inRange(cosineFrom.squared(1 / number - 1)) : null
}
const NONE = () => null

/** Only the wanted fields, in one of their own beside the score: a document can have a field `score`, too. */
const back = (place: IndexPlace, score: 'vectorSearchScore' | 'searchScore' | null): Document[] => {
  const values: Document = {}
  for (const name of wanted(place)) {
    const steps = name.split('.')
    if (steps.some((step) => step === '' || step.startsWith('$'))) throw new StoreProblem('no_field', `${TITLE} has no field with the name "${name}".`)
    let into = values
    for (const step of steps.slice(0, -1)) into = (into[step] ??= {}) as Document
    into[steps.at(-1)!] = `$${name}`
  }
  return [{ $project: { values, ...(score && { score: { $meta: score } }) } }]
}

/**
 * A question to a search index that is not there finds nothing, and that is no answer. One that is still being made refuses it with a number that says nothing.
 * `isMade`: it can be one of our own that is still being made, and whoever asks waits for it.
 */
async function searched(line: CommandLine, at: { database?: string; collection: string }, name: string, pipeline: Document[], signal: AbortSignal, isMade = false): Promise<Document[]> {
  const ask = (takes: readonly number[]) => line.run({ aggregate: at.collection, pipeline, cursor: { batchSize: 1_000 } }, signal, { ...(at.database !== undefined && { database: at.database }), takes })
  const answer = await ask([UNKNOWN])
  const isRefused = numberOf(answer.code) === UNKNOWN
  const rows = isRefused ? [] : rowsOf(answer)
  if (rows.length > 0) return rows
  const indexes = await pipe(line, at, [{ $listSearchIndexes: { name } }], signal)
  // it answers by now, or something else is wrong with the question
  if (isRefused && indexes.some(({ queryable }) => queryable === true)) return rowsOf(await ask([]))
  if (!indexes.some(({ queryable }) => queryable === true || isMade)) throw new StoreProblem('no_index', `${TITLE} has no search index "${name}" over "${at.collection}" that answers, or this account may not see it.`)
  return rows
}

const vectorField = ({ look, fields }: Pick<IndexPlace, 'look' | 'fields'>): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
const wordsIn = ({ look, fields }: Pick<IndexPlace, 'look' | 'fields'>): string | null => look.fields.find(({ name, words }) => name === fields.text && words)?.by ?? null

const IS_THERE = 48
/** What it says when an index is still being made, and for much else. */
const UNKNOWN = 8
const NOT_THERE = 26

export const mongodbAtlas: IndexStore<CommandLine> = {
  title: TITLE,
  can: (place) => ({ words: wordsIn(place) === null ? null : 'ranked', meaning: vectorField(place) !== null, write: true }),
  version: async (line, signal) => (await line.run({ buildInfo: 1 }, signal)).version,
  async look(line, index, signal) {
    const at = placeOf(index)
    const [indexes, counted, some] = await Promise.all([
      pipe(line, at, [{ $listSearchIndexes: {} }], signal),
      line.run({ count: at.collection }, signal, { database: at.database }),
      pipe(line, at, [{ $limit: 20 }], signal),
    ])
    const parts = numberOf(plain(counted.n))
    if (parts === 0) throw new StoreProblem('no_index', `${TITLE} has no collection "${index}", or nothing is in it.`)
    const ready = indexes.filter(({ queryable }) => queryable === true).map(({ name, type, latestDefinition }) => ({ by: String(name), type, definition: loose(latestDefinition) }))
    const near = ready.filter(({ type }) => type === 'vectorSearch').flatMap(({ by, definition }) => listOf(definition.fields).map(loose).map((one) => ({ by, ...one }) as Document & { by: string }))
    const vectors = near.filter(({ type }) => type === 'vector')
    const filters = new Set(near.filter(({ type }) => type === 'filter').map(({ path }) => String(path)))
    const seen = new Map<string, unknown>()
    for (const one of some) for (const [name, value] of Object.entries(flat(plain(one)))) if (name !== '_id' && (value ?? null) !== null) seen.set(name, value)
    const isVector = (name: string): boolean => vectors.some(({ path }) => path === name)
    const wordsOf = (name: string): string | undefined => ready.find(({ type, definition }) => type !== 'vectorSearch' && (loose(definition.mappings).dynamic === true || loose(loose(definition.mappings).fields)[name] !== undefined))?.by
    return {
      parts,
      fields: [
        ...vectors.map(({ path, numDimensions, similarity, quantization, by }): IndexField => ({ name: String(path), kind: 'vector', size: numberOf(plain(numDimensions)), measure: MEASURES[String(similarity)] ?? 'other', element: quantization === undefined || quantization === 'none' ? 'float32' : String(quantization), filters: false, words: false, shows: false, by })),
        ...[...new Set([...seen.keys(), ...filters])].filter((name) => !isVector(name)).map((name): IndexField => {
          const kind = kindOf(seen.get(name))
          const by = kind === 'text' ? wordsOf(name) : undefined
          return { name, kind, filters: filters.has(name), words: by !== undefined, shows: true, ...(by !== undefined && { by }) }
        }),
      ],
      isWhole: false,
    }
  },
  some: async (line, place, most, signal) => hits(await pipe(line, placeOf(place.index), [{ $limit: most }, ...back(place, null)], signal), NONE),
  async byWords(line, place, { words, most, filter, signal }) {
    const only = matching(filter)
    const name = wordsIn(place)!
    const pipeline = [{ $search: { index: name, text: { query: [...words], path: place.fields.text } } }, ...(only ? [{ $match: only }] : []), { $limit: most }, ...back(place, 'searchScore')]
    return hits(await searched(line, placeOf(place.index), name, pipeline, signal), NONE)
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const field = vectorField(place)!
    const only = matching(filter)
    const search = { index: field.by, path: field.name, queryVector: numbers(vector), numCandidates: Math.min(10_000, Math.max(100, most * 10)), limit: most, ...(only && { filter: only }) }
    return hits(await searched(line, placeOf(place.index), field.by!, [{ $vectorSearch: search }, ...back(place, 'vectorSearchScore')], signal), likenessOf(field.measure))
  },
  async one(line, place, id, signal) {
    // most collections have ids that are no text, and only look like one
    const same: Document[] = [{ _id: id }, ...(/^[0-9a-f]{24}$/.test(id) ? [{ $expr: { $eq: ['$_id', { $toObjectId: id }] } }] : []), ...(/^\d{1,15}$/.test(id) ? [{ _id: Number(id) }] : [])]
    return hits(await pipe(line, placeOf(place.index), [{ $match: { $or: same } }, { $limit: 1 }, ...back(place, null)], signal), NONE)[0] ?? null
  },
  /** In the database of the connection. */
  own: {
    atOnce: 500,
    names: { begins: 'nexgile', between: '_' },
    async make(line, index, size, signal, hasBegun = false) {
      // to make a collection that is there is no mistake for this database, so it is asked first
      const isThere = listOf(loose((await line.run({ listCollections: 1, filter: { name: index }, nameOnly: true }, signal)).cursor).firstBatch).length > 0
      if (isThere && !hasBegun) return 'there'
      if (!isThere) await line.run({ create: index }, signal, { writes: true, takes: [IS_THERE] })
      if (isThere && (await pipe(line, { collection: index }, [{ $listSearchIndexes: { name: 'near' } }], signal)).length > 0) return 'there'
      const fields = [{ type: 'vector', path: 'vector', numDimensions: size, similarity: 'cosine' }, ...['since', 'until', 'readers', 'document'].map((path) => ({ type: 'filter', path }))]
      await line.run({ createSearchIndexes: index, indexes: [{ name: 'near', type: 'vectorSearch', definition: { fields } }] }, signal, { writes: true })
      return 'made'
    },
    async put(line, index, parts, signal) {
      if (parts.length === 0) return
      // to write into a collection that is not there makes one, without a search index: when somebody has taken ours away, the parts of before would be missing without a word
      if ((await pipe(line, { collection: index }, [{ $listSearchIndexes: { name: 'near' } }], signal, { writes: true })).length === 0) throw new StoreProblem('no_index', `${TITLE} has no search index over "${index}" any more, or this account may not see it.`)
      const updates = parts.map(({ id, vector, ...part }) => ({ q: { _id: id }, u: { ...part, readers: [...part.readers], vector: numbers(vector) }, upsert: true }))
      const { writeErrors } = await line.run({ update: index, updates, ordered: false }, signal, { writes: true })
      if (listOf(writeErrors).length > 0) throw new StoreProblem('strange', `${TITLE} did not take a part that the Runtime wrote (number ${numberOf(loose(listOf(writeErrors)[0]).code) ?? 0}).`)
    },
    async remove(line, index, ids, signal) {
      if (ids.length > 0) await line.run({ delete: index, deletes: [{ q: { _id: { $in: [...ids] } }, limit: 0 }] }, signal, { writes: true })
    },
    async drop(line, index, signal) {
      await line.run({ drop: index }, signal, { writes: true, takes: [NOT_THERE] })
    },
    async near(line, index, { vector, most, version, readers, documents, signal }) {
      const reader = mayRead(readers)
      const filter = { $and: [{ since: { $lte: version } }, { until: { $gt: version } }, ...(reader ? [{ readers: { $in: reader } }] : []), ...(documents ? [{ document: { $in: [...documents] } }] : [])] }
      const pipeline = [{ $vectorSearch: { index: 'near', path: 'vector', queryVector: numbers(vector), numCandidates: Math.min(10_000, Math.max(100, most * 10)), limit: most, filter } }, { $project: { document: 1, number: 1, score: { $meta: 'vectorSearchScore' } } }]
      return (await searched(line, { collection: index }, 'near', pipeline, signal, true)).map(({ document, number, score }) => ({ document: String(document), number: Number(plain(number)), likeness: likenessOf('cosine')(score) ?? 0 }))
    },
  },
}
