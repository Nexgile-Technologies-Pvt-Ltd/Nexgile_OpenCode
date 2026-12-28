/**
 * Azure AI Search over its REST API. Read on 28 December 2026:
 * - search by vector and by words: https://learn.microsoft.com/azure/search/vector-search-how-to-query
 * - what a score is: https://learn.microsoft.com/azure/search/vector-search-ranking
 * - filters, and `search.in` for a list: https://learn.microsoft.com/azure/search/search-query-odata-filter
 * - who may see what, by a field of groups: https://learn.microsoft.com/azure/search/search-security-trimming-for-azure-search
 */
import { type Filter, type Value, type Writer, written } from './filter.ts'
import { cosineFrom, type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexLook, type IndexPlace, type IndexStore, inRange, listOf, loose, mayRead, type Measure, numberOf, numbers, StoreProblem, textOf, theList, wanted } from './store.ts'

const TITLE = 'Azure AI Search'
const VERSION = { 'api-version': '2026-04-01' }
/** For the token of a machine: https://learn.microsoft.com/azure/search/search-security-rbac */
export const AZURE_SEARCH_AUDIENCE = 'https://search.azure.com'

const at = (index: string): string => `/indexes/${encodeURIComponent(index)}`

const MEASURES: Readonly<Record<string, Measure>> = { cosine: 'cosine', euclidean: 'euclid', dotProduct: 'dot' }
/** Each number of a vector in 32 bits, 16 bits, or as a small whole number. */
const VECTORS: Readonly<Record<string, string>> = { 'Collection(Edm.Single)': 'float32', 'Collection(Edm.Half)': 'float16', 'Collection(Edm.Int16)': 'int16', 'Collection(Edm.SByte)': 'int8', 'Collection(Edm.Byte)': 'bits' }
const KINDS: Readonly<Record<string, FieldKind>> = { 'Edm.String': 'text', 'Collection(Edm.String)': 'texts', 'Edm.Int32': 'number', 'Edm.Int64': 'number', 'Edm.Double': 'number', 'Edm.Single': 'number', 'Edm.DateTimeOffset': 'day', 'Edm.Boolean': 'yes' }

/** `metadata/source` is how a field in another one is called there. */
const inside = (name: string): string => name.replaceAll('.', '/')

function fieldsIn(definition: unknown): IndexField[] {
  const { fields, vectorSearch } = loose(definition)
  const { profiles, algorithms } = loose(vectorSearch)
  const measures = new Map(listOf(algorithms).map(loose).map((one) => [one.name, MEASURES[String(loose(one.hnswParameters ?? one.exhaustiveKnnParameters).metric ?? 'cosine')] ?? 'other']))
  const measureOf = new Map(listOf(profiles).map(loose).map(({ name, algorithm }) => [name, measures.get(algorithm) ?? 'cosine']))
  const read = (some: unknown, before: string): IndexField[] =>
    listOf(some).map(loose).flatMap(({ name, type, fields: own, dimensions, vectorSearchProfile, filterable, searchable, retrievable }): IndexField[] => {
      const long = before + String(name)
      if (type === 'Edm.ComplexType') return read(own, `${long}.`)
      const element = VECTORS[String(type)]
      const isVector = element !== undefined && dimensions !== undefined && dimensions !== null
      return [{
        name: long, kind: isVector ? 'vector' : (KINDS[String(type)] ?? 'other'), filters: filterable === true, words: searchable === true && !isVector, shows: retrievable !== false,
        ...(isVector && { size: numberOf(dimensions), measure: measureOf.get(vectorSearchProfile) ?? 'other', element }),
      }]
    })
  return read(fields, '')
}

/** A quote is written twice. There is no other sign with a meaning inside of a text. */
const quoted = (text: string): string => `'${text.replaceAll("'", "''")}'`
const literal = (value: Value): string => (typeof value === 'string' ? quoted(value) : String(value))
const SIGNS = { less: 'lt', at_most: 'le', more: 'gt', at_least: 'ge' } as const
/** `search.in` cuts its list at this sign, so it must stand in no value. */
const between = (values: readonly string[]): string => {
  const sign = ['|', ';', '\u0001', '\u0002', '\u0003'].find((one) => values.every((value) => !value.includes(one)))
  if (sign === undefined) throw new StoreProblem('cannot', `${TITLE} cannot compare these values: they hold every sign that could stand between them.`)
  return sign
}
const inList = (name: string, values: readonly Value[]): string => {
  const texts = values.filter((one) => typeof one === 'string')
  // an empty text is no value of the list there
  const long = texts.filter((one) => one.trim() !== '')
  const others = values.filter((one) => typeof one !== 'string' || !long.includes(one))
  const parts = [...(long.length > 1 ? [`search.in(${name}, ${quoted(long.join(between(long)))}, ${quoted(between(long))})`] : long.map((one) => `${name} eq ${quoted(one)}`)), ...others.map((one) => `${name} eq ${literal(one)}`)]
  return parts.length === 0 ? 'false' : parts.length === 1 ? parts[0]! : `(${parts.join(' or ')})`
}
const isList = ({ kind }: IndexField): boolean => kind === 'texts'
const ODATA: Writer<string> = {
  all: (parts) => `(${parts.join(' and ')})`,
  any: (parts) => `(${parts.join(' or ')})`,
  not: (part) => `(not ${part})`,
  in: (field, values) => (isList(field) ? `${inside(field.name)}/any(one: ${inList('one', values)})` : inList(inside(field.name), values)),
  is(field, sign, value) {
    const name = inside(field.name)
    const compared = (what: string) => `${what} ${SIGNS[sign]} ${typeof value === 'number' ? value : field.kind === 'day' ? `${value.length === 10 ? `${value}T00:00:00Z` : value}` : quoted(value)}`
    return isList(field) ? `${name}/any(one: ${compared('one')})` : compared(name)
  },
  isThere: (field) => (isList(field) ? `${inside(field.name)}/any()` : `${inside(field.name)} ne null`),
}
const filterText = (filter: Filter | null): { filter?: string } => (filter ? { filter: written(filter, TITLE, ODATA) } : {})

/** The number of this service is 1 / (1 + distance), with the distance as 1 - cosine. For its other two ways to compare, its documents say only the order. */
const likenessOf = (score: unknown, measure: Measure | undefined): number | null => {
  const number = numberOf(score)
  return measure === 'cosine' && number !== null && number > 0 ? inRange(cosineFrom.distance((1 - number) / number)) : null
}

const keyName = ({ key }: IndexLook): string => {
  if (key === undefined) throw new StoreProblem('strange', `The answer of ${TITLE} does not say which field is the key of the index.`)
  return key
}

async function ask(line: HttpLine, place: IndexPlace, body: Record<string, unknown>, signal: AbortSignal, likeness: (score: unknown) => number | null): Promise<IndexHit[]> {
  const key = keyName(place.look)
  const select = [...new Set([key, ...wanted(place)])].map(inside).join(', ')
  const { answer } = await line.ask({ method: 'POST', path: `${at(place.index)}/docs/search`, query: VERSION, body: { ...body, select } }, signal)
  return theList(loose(answer).value, TITLE, 'list "value"').map((one) => {
    const row = loose(one)
    const values = flat(Object.fromEntries(Object.entries(row).filter(([name]) => !name.startsWith('@'))))
    return { id: textOf(values[key]) ?? '', likeness: likeness(row['@search.score']), values }
  })
}

const vectorField = (place: IndexPlace): IndexField | null => place.look.fields.find(({ name, kind }) => name === place.fields.vector && kind === 'vector') ?? null

export const azureAiSearch: IndexStore<HttpLine> = {
  title: TITLE,
  can: (place) => ({ words: place.look.fields.some(({ name, words }) => name === place.fields.text && words) ? 'ranked' : null, meaning: vectorField(place) !== null, write: true }),
  async look(line, index, signal) {
    const [{ answer }, stats] = await Promise.all([
      line.ask({ method: 'GET', path: at(index), query: VERSION }, signal),
      // a key that may only ask is told no number of parts, and that is no reason to stop
      line.ask({ method: 'GET', path: `${at(index)}/stats`, query: VERSION, takes: [403] }, signal),
    ])
    const key = listOf(loose(answer).fields).map(loose).find((one) => one.key === true)
    return { parts: numberOf(loose(stats.answer).documentCount), fields: fieldsIn(answer), isWhole: true, ...(key && { key: String(key.name) }) }
  },
  some: (line, place, most, signal) => ask(line, place, { search: '*', top: most }, signal, () => null),
  byWords(line, place, { words, most, filter, signal }) {
    const names = [place.fields.text, place.fields.title].filter((name) => name !== undefined && place.look.fields.some((one) => one.name === name && one.words)).map((name) => inside(name!))
    return ask(line, place, { search: words.join(' '), searchMode: 'any', queryType: 'simple', searchFields: names.join(', '), top: most, ...filterText(filter) }, signal, () => null)
  },
  byMeaning(line, place, { vector, most, filter, signal }) {
    const field = vectorField(place)!
    return ask(line, place, { vectorQueries: [{ kind: 'vector', vector: numbers(vector), fields: inside(field.name), k: most }], top: most, ...(filter && { vectorFilterMode: 'preFilter' }), ...filterText(filter) }, signal, (score) => likenessOf(score, field.measure))
  },
  async one(line, place, id, signal) {
    const key = keyName(place.look)
    const { status, answer } = await line.ask({ method: 'GET', path: `${at(place.index)}/docs/${encodeURIComponent(id)}`, query: { ...VERSION, $select: [...new Set([key, ...wanted(place)])].map(inside).join(',') }, takes: [404] }, signal)
    if (status === 404) return null
    const values = flat(Object.fromEntries(Object.entries(loose(answer)).filter(([name]) => !name.startsWith('@'))))
    return { id, likeness: null, values }
  },
  own: {
    atOnce: 500,
    names: { begins: 'nexgile', between: '-' },
    async make(line, index, size, signal) {
      const field = (name: string, type: string, more: Record<string, unknown> = {}) => ({ name, type, filterable: true, searchable: false, sortable: false, facetable: false, retrievable: true, ...more })
      const { status } = await line.ask({
        method: 'PUT', path: at(index), query: VERSION, writes: true, headers: { 'if-none-match': '*' }, takes: [412],
        body: {
          name: index,
          fields: [
            field('id', 'Edm.String', { key: true }), field('document', 'Edm.String'), field('number', 'Edm.Int32'), field('since', 'Edm.Int32'), field('until', 'Edm.Int32'), field('readers', 'Collection(Edm.String)'),
            { name: 'vector', type: 'Collection(Edm.Single)', searchable: true, retrievable: false, stored: false, dimensions: size, vectorSearchProfile: 'near' },
          ],
          vectorSearch: { algorithms: [{ name: 'near', kind: 'hnsw', hnswParameters: { metric: 'cosine' } }], profiles: [{ name: 'near', algorithm: 'near' }] },
        },
      }, signal)
      return status === 412 ? 'there' : 'made'
    },
    async put(line, index, parts, signal) {
      await change(line, index, parts.map(({ vector, ...part }) => ({ '@search.action': 'mergeOrUpload', ...part, vector: numbers(vector) })), signal)
    },
    remove: (line, index, ids, signal) => change(line, index, ids.map((id) => ({ '@search.action': 'delete', id })), signal),
    async drop(line, index, signal) {
      await line.ask({ method: 'DELETE', path: at(index), query: VERSION, writes: true, takes: [404] }, signal)
    },
    async near(line, index, { vector, most, version, readers, documents, signal }) {
      const reader = mayRead(readers)
      const filter = [`since le ${version}`, `until gt ${version}`, ...(reader ? [`readers/any(one: ${inList('one', reader)})`] : []), ...(documents ? [inList('document', documents)] : [])].join(' and ')
      const { answer } = await line.ask({ method: 'POST', path: `${at(index)}/docs/search`, query: VERSION, body: { select: 'document, number', top: most, filter, vectorFilterMode: 'preFilter', vectorQueries: [{ kind: 'vector', vector: numbers(vector), fields: 'vector', k: most }] } }, signal)
      return theList(loose(answer).value, TITLE, 'list "value"').map(loose).map((one) => ({ document: String(one.document), number: Number(one.number), likeness: likenessOf(one['@search.score'], 'cosine') ?? 0 }))
    },
  },
}

/** Each entry has a word of its own about how it went, also when the whole request was taken. */
async function change(line: HttpLine, index: string, value: unknown[], signal: AbortSignal): Promise<void> {
  if (value.length === 0) return
  const { answer } = await line.ask({ method: 'POST', path: `${at(index)}/docs/index`, query: VERSION, writes: true, body: { value } }, signal)
  const wrong = theList(loose(answer).value, TITLE, 'list "value"').map(loose).find((one) => one.status !== true)
  if (wrong) throw new StoreProblem('strange', `${TITLE} did not take a part that the Runtime wrote (HTTP ${numberOf(wrong.statusCode) ?? 0}).`)
}
