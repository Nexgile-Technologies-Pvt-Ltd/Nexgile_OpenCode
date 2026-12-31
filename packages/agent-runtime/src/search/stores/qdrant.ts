/**
 * Qdrant over its REST API. Read on 28 December 2026:
 * - search: https://qdrant.tech/documentation/search/search/
 * - filters: https://qdrant.tech/documentation/search/filtering/
 * - what a collection says about itself: https://qdrant.tech/documentation/manage-data/collections/
 *
 * It looks for words only as a filter, without an order. So the Runtime orders what comes back by the words that stand in it.
 */
import type { JsonObject } from '../../contracts/index.ts'
import { type Filter, type Value, type Writer, written } from './filter.ts'
import { cosineFrom, type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexPlace, type IndexStore, inRange, kindOf, loose, mayRead, type Measure, numberOf, numbers, textOf, theList, UUID, wanted } from './store.ts'

const TITLE = 'Qdrant'
const at = (index: string): string => `/collections/${encodeURIComponent(index)}`
/** A collection can have one vector without a name for each point. */
const NO_NAME = '(vector)'

const MEASURES: Readonly<Record<string, Measure>> = { Cosine: 'cosine', Dot: 'dot', Euclid: 'euclid' }
const KINDS: Readonly<Record<string, FieldKind>> = { keyword: 'texts', uuid: 'texts', text: 'text', integer: 'number', float: 'number', bool: 'yes', datetime: 'day' }

type Condition = JsonObject
const WHOLE = Number.isInteger
const FILTER: Writer<Condition> = {
  all: (must) => ({ must }),
  any: (should) => ({ should }),
  not: (one) => ({ must_not: [one] }),
  in({ name: key }, values) {
    // a list has values of one kind, and a number with a point in it is compared as a range
    const [texts, numbers, points, others] = [values.filter((one) => typeof one === 'string'), values.filter((one) => WHOLE(one)), values.filter((one) => typeof one === 'number' && !WHOLE(one)), values.filter((one) => typeof one === 'boolean')]
    const should: Condition[] = [
      ...[texts, numbers].filter((some) => some.length > 0).map((some) => ({ key, match: { any: some as Value[] } })),
      ...points.map((one) => ({ key, range: { gte: one, lte: one } })),
      ...others.map((value) => ({ key, match: { value } })),
    ]
    return should.length === 1 ? should[0]! : { should }
  },
  is: ({ name: key }, sign, value) => ({ key, range: { [{ less: 'lt', at_most: 'lte', more: 'gt', at_least: 'gte' }[sign]]: typeof value === 'number' ? value : value.length === 10 ? `${value}T00:00:00Z` : value } }),
  isThere: ({ name: key }) => ({ must_not: [{ is_empty: { key } }] }),
}
/** The outermost one has to be one of the three lists. */
const whole = (condition: Condition): Condition => ('must' in condition || 'should' in condition || 'must_not' in condition ? condition : { must: [condition] })
const filterFor = (filter: Filter | null, ...more: Condition[]): { filter?: Condition } => {
  const must = [...(filter ? [written(filter, TITLE, FILTER)] : []), ...more]
  return must.length === 0 ? {} : { filter: must.length === 1 ? whole(must[0]!) : { must } }
}

const likenessOf = (score: unknown, measure: Measure | undefined): number | null => {
  const number = numberOf(score)
  if (number === null) return null
  return measure === 'cosine' || measure === 'dot' ? inRange(number) : measure === 'euclid' ? inRange(cosineFrom.squared(number ** 2)) : null
}

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null
/** Which of the vectors of a point: only one with a name is named. */
const using = (name: string): { using?: string } => (name === NO_NAME ? {} : { using: name })

const hits = (points: unknown, likeness: (score: unknown) => number | null): IndexHit[] =>
  theList(points, TITLE, 'points').map(loose).map(({ id, score, payload }) => ({ id: textOf(id) ?? '', likeness: likeness(score), values: flat(payload) }))

const near = (field: IndexField | null) => (score: unknown): number | null => likenessOf(score, field?.measure)

export const qdrant: IndexStore<HttpLine> = {
  title: TITLE,
  can: (place) => ({ words: place.look.fields.some(({ name, words }) => name === place.fields.text && words) ? 'found' : null, meaning: vectorField(place) !== null, write: true }),
  version: async (line, signal) => loose((await line.ask({ method: 'GET', path: '/' }, signal)).answer).version,
  async look(line, index, signal) {
    const { result } = loose((await line.ask({ method: 'GET', path: at(index) }, signal)).answer)
    const { points_count: points, config, payload_schema: schema } = loose(result)
    const { vectors } = loose(loose(config).params)
    const named = 'size' in loose(vectors) ? { [NO_NAME]: vectors } : loose(vectors)
    const known: IndexField[] = [
      ...Object.entries(named).map(([name, one]): IndexField => {
        const { size, distance, datatype, multivector_config: several } = loose(one)
        // one point with many small vectors is compared in another way
        return several ? { name, kind: 'other', filters: false, words: false, shows: false } : { name, kind: 'vector', size: numberOf(size), measure: MEASURES[String(distance)] ?? 'other', element: String(datatype ?? 'float32'), filters: false, words: false, shows: false }
      }),
      ...Object.entries(loose(schema)).map(([name, one]): IndexField => {
        const type = String(loose(one).data_type)
        return { name, kind: KINDS[type] ?? 'other', filters: true, words: type === 'text', shows: true }
      }),
    ]
    // only fields with an index of their own are named there: the first points show the others
    const some = await line.ask({ method: 'POST', path: `${at(index)}/points/scroll`, body: { limit: 10, with_payload: true, with_vector: false } }, signal)
    const seen = new Map<string, FieldKind>()
    for (const { values } of hits(loose(loose(some.answer).result).points, () => null)) for (const [name, value] of Object.entries(values)) if (!known.some((one) => one.name === name)) seen.set(name, kindOf(value))
    return { parts: numberOf(points), fields: [...known, ...[...seen].map(([name, kind]): IndexField => ({ name, kind, filters: true, words: false, shows: true }))], isWhole: false }
  },
  async some(line, place, most, signal) {
    const { answer } = await line.ask({ method: 'POST', path: `${at(place.index)}/points/scroll`, body: { limit: most, with_payload: wanted(place), with_vector: false } }, signal)
    return hits(loose(loose(answer).result).points, () => null)
  },
  async byWords(line, place, { words, most, filter, signal }) {
    const text = words.join(' ')
    // without an order, more of them come, and the best ones are looked for here
    const body = { limit: Math.min(most * 4, 200), with_payload: wanted(place), with_vector: false, ...filterFor(filter, { key: place.fields.text, match: { text_any: text } }) }
    const { answer } = await line.ask({ method: 'POST', path: `${at(place.index)}/points/scroll`, body }, signal)
    return hits(loose(loose(answer).result).points, () => null)
  },
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const field = vectorField(place)!
    const { answer } = await line.ask({ method: 'POST', path: `${at(place.index)}/points/query`, body: { query: numbers(vector), ...using(field.name), limit: most, with_payload: wanted(place), ...filterFor(filter) } }, signal)
    return hits(loose(loose(answer).result).points, near(field))
  },
  async one(line, place, id, signal) {
    const isNumber = /^\d+$/.test(id)
    // the ids of this store are whole numbers and UUIDs, and it refuses to look for anything else
    if (isNumber ? !Number.isSafeInteger(Number(id)) : !UUID.test(id)) return null
    const { answer } = await line.ask({ method: 'POST', path: `${at(place.index)}/points`, body: { ids: [isNumber ? Number(id) : id], with_payload: wanted(place), with_vector: false } }, signal)
    return hits(loose(answer).result, () => null)[0] ?? null
  },
  own: {
    atOnce: 500,
    names: { begins: 'nexgile', between: '-' },
    async make(line, index, size, signal, hasBegun = false) {
      const { status } = await line.ask({ method: 'PUT', path: at(index), writes: true, takes: [409], body: { vectors: { size, distance: 'Cosine' } } }, signal)
      if (status === 409 && !hasBegun) return 'there'
      for (const [field_name, field_schema] of Object.entries({ document: 'keyword', readers: 'keyword', since: 'integer', until: 'integer' })) {
        await line.ask({ method: 'PUT', path: `${at(index)}/index`, query: { wait: 'true' }, writes: true, body: { field_name, field_schema } }, signal)
      }
      return status === 409 ? 'there' : 'made'
    },
    async put(line, index, parts, signal) {
      const points = parts.map(({ id, vector, ...payload }) => ({ id, vector: numbers(vector), payload }))
      await line.ask({ method: 'PUT', path: `${at(index)}/points`, query: { wait: 'true' }, writes: true, body: { points } }, signal)
    },
    async remove(line, index, ids, signal) {
      await line.ask({ method: 'POST', path: `${at(index)}/points/delete`, query: { wait: 'true' }, writes: true, body: { points: ids } }, signal)
    },
    async drop(line, index, signal) {
      await line.ask({ method: 'DELETE', path: at(index), writes: true, takes: [404] }, signal)
    },
    async near(line, index, { vector, most, version, readers, documents, signal }) {
      const reader = mayRead(readers)
      const must = [{ key: 'since', range: { lte: version } }, { key: 'until', range: { gt: version } }, ...(reader ? [{ key: 'readers', match: { any: reader } }] : []), ...(documents ? [{ key: 'document', match: { any: [...documents] } }] : [])]
      const { answer } = await line.ask({ method: 'POST', path: `${at(index)}/points/query`, body: { query: numbers(vector), limit: most, with_payload: ['document', 'number'], filter: { must } } }, signal)
      return hits(loose(loose(answer).result).points, (score) => likenessOf(score, 'cosine')).map(({ likeness, values }) => ({ document: String(values.document), number: Number(values.number), likeness: likeness ?? 0 }))
    },
  },
}
