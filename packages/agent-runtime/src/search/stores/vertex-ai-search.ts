/**
 * Vertex AI Search over its REST API, as it is called there: "Agent Search", the Discovery Engine API. Read on 30 December 2026:
 * - a search: https://docs.cloud.google.com/generative-ai-app-builder/docs/reference/rest/v1/projects.locations.collections.dataStores.servingConfigs/search
 * - parts of documents, with their pages: https://docs.cloud.google.com/generative-ai-app-builder/docs/parse-chunk-documents
 * - pieces of documents that it did not cut, and of websites: https://docs.cloud.google.com/generative-ai-app-builder/docs/snippets
 * - the fields, and what each of them can: https://docs.cloud.google.com/generative-ai-app-builder/docs/provide-schema
 * - filters: https://docs.cloud.google.com/generative-ai-app-builder/docs/filter-search-metadata
 * - vectors of somebody else: https://docs.cloud.google.com/generative-ai-app-builder/docs/bring-embeddings
 * - who may see a document: https://docs.cloud.google.com/generative-ai-app-builder/docs/data-source-access-control
 *
 * An index is a "data store" there. It takes the whole question and puts what fits in an order of its own, so there is no search for words beside one
 * for meanings. There are four kinds, and each answers in its own form (`way`): `rows` of a table, documents that were cut into `chunks`, documents
 * and websites of which it gives `segments`, and those of which it gives only `snippets`.
 */
import type { Json, JsonObject } from '../../contracts/index.ts'
import { askGoogle, everyPage, type GoogleService, pages } from './google.ts'
import { type Filter, type Sign, written } from './filter.ts'
import { type FieldKind, flat, type HttpLine, type IndexField, type IndexHit, type IndexLook, type IndexNote, type IndexOf, type IndexPlace, type IndexStore, inRange, listOf, loose, numberOf, numbers, sameKind, StoreProblem, textOf, theList } from './store.ts'

export const VERTEX: GoogleService = { title: 'Vertex AI Search', api: 'Discovery Engine API', roles: { read: 'Discovery Engine Viewer', write: 'Discovery Engine Editor' } }
const { title: TITLE } = VERTEX
/** The most that one answer holds. A website that it does not index itself gives 25. */
const MOST = 100
const SEGMENTS_EACH = 3
/** A longer beginning would be compared only up to here. */
const LONGEST_BEGINNING = 12

/** Fields of ours for what is no field there. No field of a customer can have a bracket in its name. */
const OF_CONTENT = { text: '(text)', title: '(title)', address: '(address)' } as const
/** Of a row: everything in it, one field in each line. */
const ROW = '(row)'

type Way = 'rows' | 'chunks' | 'segments' | 'snippets'
const wayOf = ({ about }: IndexLook): Way => about?.way as Way

/** `collection/data-store`, where a connector of Google has made a collection of its own. */
export function pathOf({ home }: Pick<HttpLine, 'home'>, index: string): string {
  const [first, second] = index.split('/') as [string, string?]
  return `${home}/collections/${encodeURIComponent(second === undefined ? 'default_collection' : first)}/dataStores/${encodeURIComponent(second ?? first)}`
}

const quoted = (text: string): string => `"${text.replace(/[\\"]/g, '\\$&')}"`
function nameOf({ name }: IndexField): string {
  if (/^[\w-]+(\.[\w-]+)*$/.test(name)) return name
  throw new StoreProblem('cannot', `${TITLE} cannot compare the field "${name}": a name in a condition has only letters, digits, "_" and "-" there.`)
}
const SIGNS: Readonly<Record<Sign, string>> = { less: '<', at_most: '<=', more: '>', at_least: '>=' }
const joined = (word: 'AND' | 'OR') => (parts: string[]): string => (parts.length === 1 ? parts[0]! : `(${parts.join(` ${word} `)})`)
export const filterText = (filter: Filter): string => written<string>(filter, TITLE, {
  all: joined('AND'),
  any: joined('OR'),
  not: (part) => `NOT (${part})`,
  in(field, values) {
    const { texts, numbers: some, yes } = sameKind(values)
    return joined('OR')([...(texts.length > 0 ? [`${nameOf(field)}: ANY(${texts.map(quoted).join(', ')})`] : []), ...some.map((one) => `${nameOf(field)} = ${one}`), ...yes.map((one) => `${nameOf(field)} = "${one}"`)])
  },
  is(field, sign, value) {
    if (typeof value === 'string' && field.kind !== 'day') throw new StoreProblem('cannot', `${TITLE} compares numbers and times by their size, and the field "${field.name}" is a text there. Whoever looks after the data store can make it a "datetime" in its schema.`)
    return `${nameOf(field)} ${SIGNS[sign]} ${typeof value === 'number' ? value : quoted(value)}`
  },
  begins(field, text) {
    if ([...text].length > LONGEST_BEGINNING) throw new StoreProblem('cannot', `${TITLE} compares only the first ${LONGEST_BEGINNING} letters of a beginning, and a condition for the field "${field.name}" has more. Take a shorter one.`)
    return `${nameOf(field)}: STARTS_WITH(${quoted(text)})`
  },
  isThere: (field) => `${nameOf(field)}: EXISTS`,
})

const KINDS: Readonly<Record<string, FieldKind>> = { string: 'text', number: 'number', integer: 'number', boolean: 'yes', datetime: 'day' }

/** The fields of a schema. By these key properties it cannot filter, whatever the schema says. */
function fieldsIn(properties: unknown, before = ''): IndexField[] {
  return Object.entries(loose(properties)).flatMap(([name, described]): IndexField[] => {
    const one = loose(described)
    const isList = one.type === 'array'
    const its = isList ? { ...loose(one.items), ...(one.keyPropertyMapping !== undefined && { keyPropertyMapping: one.keyPropertyMapping }) } : one
    const key = textOf(its.keyPropertyMapping)
    if (key === 'embedding_vector') return [{ name: before + name, kind: 'vector', size: numberOf(one.dimension), measure: 'cosine', element: 'float32', filters: false, words: false, shows: false }]
    if (its.type === 'object') return isList ? [] : fieldsIn(its.properties, `${before}${name}.`)
    const kind = KINDS[String(its.type)] ?? 'other'
    const is = (what: string): boolean => its[what] === true || (its[what] === undefined && key !== null && what !== 'retrievable')
    return [{
      name: before + name, kind: isList && kind === 'text' ? 'texts' : isList ? 'other' : kind, filters: is('indexable') && key !== 'title' && key !== 'description', words: kind === 'text' && is('searchable'), shows: its.retrievable === true,
      // 0 and "no" count as nothing there
      ...((kind === 'number' || kind === 'yes') && { knowsEmpty: false as const }),
    }]
  })
}

function schemaIn(answer: unknown): Record<string, unknown> {
  const { structSchema, jsonSchema } = loose(answer)
  if (structSchema !== undefined) return loose(structSchema)
  try {
    return loose(JSON.parse(String(jsonSchema)))
  } catch {
    throw new StoreProblem('strange', `${TITLE} gives no schema for this data store.`)
  }
}

const contentFor = (way: Way): JsonObject => ({
  rows: {},
  chunks: { contentSearchSpec: { searchResultMode: 'CHUNKS' } },
  segments: { contentSearchSpec: { extractiveContentSpec: { maxExtractiveSegmentCount: SEGMENTS_EACH }, snippetSpec: { returnSnippet: true } } },
  snippets: { contentSearchSpec: { snippetSpec: { returnSnippet: true } } },
})[way] as JsonObject

/** A piece of a website comes with marks around the words that fit. */
const plain = (html: string): string => html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[name]!)

const inLines = (values: Record<string, Json>): string => Object.entries(values).filter(([, value]) => value !== null && value !== '' && (!Array.isArray(value) || value.length > 0)).map(([name, value]) => `${name}: ${Array.isArray(value) ? value.join(', ') : String(value)}`).join('\n')
function dataOf({ structData, jsonData }: Record<string, unknown>): Record<string, Json> {
  if (structData !== undefined || typeof jsonData !== 'string') return flat(structData)
  try {
    return flat(JSON.parse(jsonData))
  } catch {
    return {}
  }
}

const vectorsIn = ({ fields }: IndexLook): ReadonlySet<string> => new Set(fields.flatMap(({ name, kind }) => (kind === 'vector' ? [name] : [])))
function rowsIn(document: Record<string, unknown>, id: string, vectors: ReadonlySet<string>): IndexHit {
  const values = Object.fromEntries(Object.entries(dataOf(document)).filter(([name]) => !vectors.has(name)))
  return { id, likeness: null, values: { ...values, [ROW]: inLines(values) } }
}
function chunkIn(chunk: Record<string, unknown>): IndexHit {
  const { documentMetadata, pageSpan, content, name, id } = chunk
  const { title = null, uri = null, ...about } = loose(documentMetadata)
  const document = /\/documents\/([^/]+)\/chunks\//.exec(String(name))?.[1] ?? ''
  return { id: `${document}/${String(id)}`, likeness: null, values: { ...dataOf(about), [OF_CONTENT.text]: textOf(content), [OF_CONTENT.title]: textOf(title), [OF_CONTENT.address]: textOf(uri) }, ...pages(loose(pageSpan).pageStart, loose(pageSpan).pageEnd) }
}
function contentOf(document: Record<string, unknown>): IndexHit['values'] {
  const { title, link } = loose(document.derivedStructData)
  return { ...dataOf(document), [OF_CONTENT.title]: textOf(title), [OF_CONTENT.address]: textOf(link) ?? textOf(loose(document.content).uri) }
}
/** One document can have several pieces that fit. */
function piecesIn(document: Record<string, unknown>, id: string): IndexHit[] {
  const { extractive_segments: segments, snippets } = loose(document.derivedStructData)
  const values = contentOf(document)
  const long = listOf(segments).map(loose).map(({ content, pageNumber }) => ({ text: textOf(content), place: pages(pageNumber, pageNumber) }))
  const short = listOf(snippets).map(loose).filter((one) => one.snippet_status === undefined || one.snippet_status === 'SUCCESS').map(({ snippet }) => ({ text: typeof snippet === 'string' ? plain(snippet) : null, place: {} }))
  return (long.length > 0 ? long : short).map(({ text, place }, at) => ({ id: `${id}#${at + 1}`, likeness: null, values: { ...values, [OF_CONTENT.text]: text }, ...place }))
}

const vectorField = ({ look, fields }: IndexPlace): IndexField | null => look.fields.find(({ name, kind }) => name === fields.vector && kind === 'vector') ?? null

async function search(line: HttpLine, index: string, way: Way, app: string | undefined, body: JsonObject, signal: AbortSignal, more: { version?: string; takes?: number[] } = {}) {
  const at = app === undefined ? pathOf(line, index) : `${line.home}/collections/default_collection/engines/${encodeURIComponent(app)}`
  return askGoogle(VERTEX, line, { method: 'POST', path: `/${more.version ?? 'v1'}/${at}/servingConfigs/default_search:search`, body: { ...body, ...contentFor(way) }, ...(more.takes && { takes: more.takes }) }, signal)
}
function hitsIn(look: IndexLook, answer: unknown, most: number): IndexHit[] {
  const way = wayOf(look)
  const vectors = vectorsIn(look)
  // when nothing fits, there is no list at all
  const results = loose(answer).results === undefined ? [] : theList(loose(answer).results, TITLE, 'list "results"')
  return results.map(loose).flatMap(({ id, document, chunk, modelScores }) => {
    if (way === 'chunks') return [chunkIn(loose(chunk))]
    const its = way === 'rows' ? [rowsIn(loose(document), String(id), vectors)] : piecesIn(loose(document), String(id))
    const [score] = Object.entries(loose(modelScores)).flatMap(([name, value]) => (name.startsWith('dotProduct(') ? listOf(loose(value).values ?? value) : []))
    return its.map((hit) => ({ ...hit, likeness: numberOf(score) === null ? null : inRange(numberOf(score)!) }))
  }).slice(0, most)
}
/** So many answers that `most` parts are in them. */
const sizeFor = (way: Way, most: number): number => Math.min(MOST, way === 'segments' ? Math.ceil(most / 2) : most)

const ITS_OWN_ORDER: IndexNote = { code: 'own_order', text: `${TITLE} puts what it finds in an order of its own, by the words and by what they mean together. What the knowledge base sets for the weight of the words and of the meaning changes nothing here.` }
const ONLY_SNIPPETS: IndexNote = { code: 'only_snippets', text: `${TITLE} gives only a sentence or two of each document here, so agents read less than what stands there. For whole passages, the data store needs an app with the features of the Enterprise edition, and a website needs "advanced website indexing".` }
const NOT_ONE_PIECE: IndexNote = { code: 'not_one_piece', text: 'A single place of a document cannot be opened again later, because it has no number of its own there. Its address leads to the whole document.' }

/** The app that has this data store alone, and may give whole passages. Without the right to see the apps, the data store is asked itself. */
async function appOf(line: HttpLine, index: string, signal: AbortSignal): Promise<string | undefined> {
  if (index.includes('/')) return undefined
  const { status, answer } = await askGoogle(VERTEX, line, { method: 'GET', path: `/v1/${line.home}/collections/default_collection/engines`, query: { pageSize: '100' }, takes: [403, 404] }, signal)
  if (status >= 400) return undefined
  const app = listOf(loose(answer).engines).map(loose).find(({ dataStoreIds, searchEngineConfig }) => listOf(dataStoreIds).length === 1 && listOf(dataStoreIds)[0] === index && loose(searchEngineConfig).searchTier === 'SEARCH_TIER_ENTERPRISE')
  return textOf(app?.name)?.split('/').at(-1)
}

const kindOfStore = ({ contentConfig }: Record<string, unknown>): IndexOf => (contentConfig === 'PUBLIC_WEBSITE' ? 'website' : contentConfig === undefined || contentConfig === 'NO_CONTENT' ? 'rows' : 'files')

export const vertexAiSearch: IndexStore<HttpLine> = {
  title: TITLE,
  can: (place) => ({ words: null, meaning: vectorField(place) !== null, question: true, write: false }),
  async look(line, index, signal) {
    const about = loose((await askGoogle(VERTEX, line, { method: 'GET', path: `/v1/${pathOf(line, index)}` }, signal)).answer)
    const of = kindOfStore(about)
    const isPersonal = about.aclEnabled === true || about.contentConfig === 'GOOGLE_WORKSPACE'
    const schema = loose((await askGoogle(VERTEX, line, { method: 'GET', path: `/v1/${pathOf(line, index)}/schemas/${encodeURIComponent(textOf(about.defaultSchemaId) ?? 'default_schema')}`, takes: [404] }, signal)).answer)
    const own = schema.name === undefined ? [] : fieldsIn(schemaIn(schema).properties)
    const isCut = loose(loose(about.documentProcessingConfig).chunkingConfig).layoutBasedChunkingConfig !== undefined
    let way: Way = of === 'rows' ? 'rows' : isCut ? 'chunks' : 'segments'
    const app = way === 'segments' ? await appOf(line, index, signal) : undefined
    // which of the two ways to give a text is open to this data store says only a search
    let first = await search(line, index, way, app, { query: '', pageSize: 1 }, signal, { takes: way === 'segments' ? [400] : [] })
    if (first.status === 400) first = await search(line, index, (way = 'snippets'), app, { query: '', pageSize: 1 }, signal)
    const count = ({ answer }: { answer: unknown }): number => numberOf(loose(answer).totalSize) ?? 0
    // whoever asks for chunks hears how many of them there are, and otherwise it is the documents
    const documents = way === 'chunks' ? count(await search(line, index, 'rows', undefined, { query: '', pageSize: 1 }, signal)) : count(first)
    const always = { filters: false, shows: true }
    const content: IndexField[] = of === 'rows'
      ? [{ name: ROW, kind: 'text', words: true, ...always }]
      : [{ name: OF_CONTENT.text, kind: 'text', words: true, ...always }, { name: OF_CONTENT.title, kind: 'text', words: true, ...always }, { name: OF_CONTENT.address, kind: 'text', words: false, ...always }]
    return {
      parts: isPersonal ? null : way === 'chunks' ? count(first) : of === 'rows' ? documents : null, documents: isPersonal ? null : documents, of, isPersonal, fields: [...content, ...own], isWhole: true,
      about: { way, ...(app !== undefined && { app }), title: textOf(about.displayName) ?? index },
      notes: [ITS_OWN_ORDER, ...(way === 'snippets' ? [ONLY_SNIPPETS] : []), ...(way === 'segments' || way === 'snippets' ? [NOT_ONE_PIECE] : [])],
    }
  },
  async all(line, most, signal) {
    const all = await everyPage(async (token) => (await askGoogle(VERTEX, line, { method: 'GET', path: `/v1/${line.home}/collections/default_collection/dataStores`, query: { pageSize: '50', ...(token !== null && { pageToken: token }) } }, signal)).answer, 'dataStores', most)
    return all.map((one) => {
      const index = String(one.name).split('/').at(-1)!
      return { index, title: textOf(one.displayName) ?? index, of: kindOfStore(one), documents: null, parts: null }
    })
  },
  async some(line, { index, look }, most, signal) {
    const way = wayOf(look)
    const { app, title = '' } = look.about ?? {}
    if (look.isPersonal || way === 'segments' || way === 'snippets') {
      const found = async (query: string) => (await search(line, index, way, app, { query, pageSize: sizeFor(way, most) }, signal)).answer
      const hits = hitsIn(look, await found(title), most)
      if (hits.length >= most) return hits
      // without a word it goes through all of them. A document that is not cut has no piece that fits then, but it has a title
      const all = await found('')
      if (way === 'chunks' || way === 'rows') return hits.length > 0 ? hits : hitsIn(look, all, most)
      const documents = listOf(loose(all).results).map((one) => loose(loose(one).document)).map((one): IndexHit => ({ id: String(one.id), likeness: null, values: contentOf(one) }))
      const [first] = documents.flatMap(({ values }) => textOf(values[OF_CONTENT.title]) ?? [])
      const pieces = hits.length > 0 || first === undefined ? hits : hitsIn(look, await found(first), most)
      return [...pieces, ...documents.filter(({ id }) => !pieces.some((one) => one.id.startsWith(`${id}#`)))].slice(0, most)
    }
    const documents = `${pathOf(line, index)}/branches/default_branch/documents`
    const { answer } = await askGoogle(VERTEX, line, { method: 'GET', path: `/v1/${documents}`, query: { pageSize: String(most) } }, signal)
    const rows = listOf(loose(answer).documents).map(loose)
    if (way === 'rows') return rows.map((one) => rowsIn(one, String(one.id), vectorsIn(look)))
    const hits: IndexHit[] = []
    for (const { id } of rows) {
      if (hits.length >= most) break
      const { answer: chunks } = await askGoogle(VERTEX, line, { method: 'GET', path: `/v1alpha/${documents}/${encodeURIComponent(String(id))}/chunks`, query: { pageSize: '3' }, takes: [404] }, signal)
      hits.push(...listOf(loose(chunks).chunks).map((one) => chunkIn(loose(one))))
    }
    return hits.slice(0, most)
  },
  async byQuestion(line, { index, look }, { question, most, filter, signal }) {
    const way = wayOf(look)
    const { answer } = await search(line, index, way, look.about?.app, { query: question, pageSize: sizeFor(way, most), ...(filter && { filter: filterText(filter) }) }, signal)
    return hitsIn(look, answer, most)
  },
  byWords: (line, place, { words, ...asked }) => vertexAiSearch.byQuestion!(line, place, { ...asked, question: words.join(' ') }),
  async byMeaning(line, place, { vector, most, filter, signal }) {
    const { name } = vectorField(place)!
    const way = wayOf(place.look)
    const { answer } = await search(line, place.index, way, place.look.about?.app, {
      query: '', pageSize: sizeFor(way, most), embeddingSpec: { embeddingVectors: [{ fieldPath: name, vector: numbers(vector) }] }, rankingExpression: `1.0 * dotProduct(${name})`, ...(filter && { filter: filterText(filter) }),
    }, signal, { version: 'v1beta' })
    return hitsIn(place.look, answer, most)
  },
  async one(line, { index, look }, id, signal) {
    const way = wayOf(look)
    if (look.isPersonal || way === 'segments' || way === 'snippets') throw new StoreProblem('cannot', `${TITLE} does not give a single place of this document back. Open the document itself.`)
    const [, document = '', chunk] = (way === 'chunks' ? /^([\w-]{1,128})\/([\w-]{1,128})$/ : /^([\w-]{1,128})$/).exec(id) ?? []
    if (document === '') return null
    const { status, answer } = await askGoogle(VERTEX, line, { method: 'GET', path: `/${way === 'chunks' ? 'v1alpha' : 'v1'}/${pathOf(line, index)}/branches/default_branch/documents/${document}${way === 'chunks' ? `/chunks/${chunk}` : ''}`, takes: [404] }, signal)
    return status === 404 ? null : way === 'chunks' ? chunkIn(loose(answer)) : rowsIn(loose(answer), document, vectorsIn(look))
  },
}
