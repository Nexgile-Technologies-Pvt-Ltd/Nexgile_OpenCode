/**
 * A made-up Vertex AI Search ("Agent Search", the Discovery Engine API): data stores with tables, with documents that are cut into chunks, with
 * documents that are not, and with a website. It follows, as read on 30 December 2026:
 *
 *   https://docs.cloud.google.com/generative-ai-app-builder/docs/reference/rest/v1/projects.locations.collections.dataStores (v1, v1beta and v1alpha)
 *   https://docs.cloud.google.com/generative-ai-app-builder/docs/provide-schema, …/filter-search-metadata, …/bring-embeddings, …/parse-chunk-documents
 *   https://docs.cloud.google.com/generative-ai-app-builder/docs/snippets, …/data-source-access-control, …/quotas
 *
 * As there, a field is found by and given back only when the schema says so, 0 and false count as nothing in a field, a beginning is compared up to
 * its 12th letter, and an app of the Enterprise edition is needed for whole passages. What it finds "by meaning" are only words: a test for that brings vectors.
 */
import type { Reply } from '../fake-warehouses/core.ts'
import { type AskedGoogle, type GoogleFake, GoogleNo, invalid, only, PROJECT, startGoogle } from './google.ts'
import { between, byWords, type Fields, isObject, isVector, listOf, moment, piecesOf, Reader, type Row, valueAt } from './shelf.ts'

interface Doc {
  id: string
  data: Fields
  title: string | null
  uri: string | null
  pages: string[]
  /** Who may see it, in a store with access control. */
  readers: string[]
}
interface Property { type: string; keyPropertyMapping?: string; retrievable?: boolean; indexable?: boolean; searchable?: boolean; dimension?: number; items?: Property; properties?: Record<string, Property> }
interface DataStore {
  about: Fields
  schema: { type: 'object'; properties: Record<string, Property> }
  documents: Map<string, Doc>
  /** What a search sees. It follows the documents after a while. */
  seen: Array<{ from: number; documents: Map<string, Doc> }>
  /** What a search has read of each document, as long as the same fields are searched. */
  known?: { of: string; rows: WeakMap<Doc, Row>; words: WeakMap<Row, Set<string>> }
}
export interface VertexFake extends GoogleFake {
  /** Until a search finds what was written. */
  delayMs: number
  /** Puts a document there as a connector of Google does it: with its pages, its address, and who may see it. */
  bring(store: string, document: { id: string; title: string; uri?: string; pages: string[]; data?: Fields; readers?: string[] }, region?: string): void
  /** What stands in a data store now. */
  documentsOf(store: string, region?: string): Array<{ id: string; data: Fields }>
}

const LOCATIONS = ['global', 'eu', 'us']
const CHUNK_WORDS = 40
const VERSIONS: Readonly<Record<string, number>> = { v1: 1, v1beta: 2, v1alpha: 3 }
const SEARCH = {
  query: 0, pageSize: 0, offset: 0, pageToken: 0, filter: 0, orderBy: 0, branch: 0, languageCode: 0, userPseudoId: 0, rankingExpression: 0, relevanceThreshold: 0, spellCorrectionSpec: 0, queryExpansionSpec: 0, relevanceScoreSpec: 0,
  contentSearchSpec: {
    searchResultMode: 0, chunkSpec: { numPreviousChunks: 0, numNextChunks: 0 }, snippetSpec: { returnSnippet: 0, maxSnippetCount: 0, referenceOnly: 0 }, summarySpec: 0,
    extractiveContentSpec: { maxExtractiveAnswerCount: 0, maxExtractiveSegmentCount: 0, returnExtractiveSegmentScore: 0, numPreviousSegments: 0, numNextSegments: 0 },
  },
}
const SEARCH_WITH_VECTORS = { ...SEARCH, embeddingSpec: { embeddingVectors: { fieldPath: 0, vector: 0 } } }
const DATA_STORE = {
  name: 0, displayName: 0, industryVertical: 0, solutionTypes: 0, defaultSchemaId: 0, contentConfig: 0, createTime: 0, aclEnabled: 0, startingSchema: { name: 0, structSchema: 0, jsonSchema: 0 }, advancedSiteSearchConfig: 0, kmsKeyName: 0,
  documentProcessingConfig: { name: 0, defaultParsingConfig: 0, parsingConfigOverrides: 0, chunkingConfig: { layoutBasedChunkingConfig: { chunkSize: 0, includeAncestorHeadings: 0 } } },
}
const DOCUMENT = { name: 0, id: 0, schemaId: 0, structData: 0, jsonData: 0, content: { mimeType: 0, rawBytes: 0, uri: 0 }, parentDocumentId: 0, aclInfo: 0 }

type Test = (data: Fields) => boolean
/** https://docs.cloud.google.com/generative-ai-app-builder/docs/filter-search-metadata */
function filterIn(text: string, propertyOf: (path: string) => Property | null): Test {
  const refuse = (what: string): Error => invalid(`Invalid filter syntax '${text.slice(0, 200)}'. Parsing filter failed with error: ${what}`)
  const read = new Reader(piecesOf(text, [['', /\s+/], ['text', /"(?:[^"\\]|\\[\s\S])*"/], ['number', /-?\d+(?:\.\d+)?(?:e[+-]?\d+)?(?=[\s,)ie]|$)/i], ['sign', /<=|>=|[<>=:(),*-]/], ['name', /[a-z_][\w-]*(?:\.[\w-]+)*/i]], (at) => refuse(`a sign at ${at} is unknown`)), refuse)
  const quoted = (): string => read.kind('text').slice(1, -1).replace(/\\([\s\S])/g, '$1')
  const list = <T>(one: () => T): T[] => {
    read.need('(')
    const all = [one()]
    while (read.take(',')) all.push(one())
    read.need(')')
    return all
  }
  const either = (): Test => {
    const parts = [both()]
    while (read.take('OR')) parts.push(both())
    return parts.length === 1 ? parts[0]! : (data) => parts.some((is) => is(data))
  }
  const both = (): Test => {
    const parts = [one()]
    while (read.take('AND')) parts.push(one())
    return parts.length === 1 ? parts[0]! : (data) => parts.every((is) => is(data))
  }
  const one = (): Test => {
    if (read.take('NOT') || read.take('-')) {
      const inner = one()
      return (data) => !inner(data)
    }
    if (read.take('(')) {
      const inner = either()
      read.need(')')
      return inner
    }
    return comparison()
  }
  const comparison = (): Test => {
    const name = read.kind('name')
    const property = propertyOf(name)
    if (!property) throw refuse(`Unsupported field "${name}": it is not in the schema.`)
    const its = property.type === 'array' ? { ...property.items!, keyPropertyMapping: property.keyPropertyMapping } : property
    if ((its.indexable ?? its.keyPropertyMapping !== undefined) !== true || ['title', 'description'].includes(its.keyPropertyMapping ?? '')) throw refuse(`Unsupported field "${name}" on ":" operator. The field has to be indexable.`)
    const has = (data: Fields): unknown[] => listOf(valueAt(data, name)).filter((is) => is !== '' && is !== 0 && is !== false)
    const isText = its.type === 'string'
    if (read.take(':')) {
      const word = read.kind('name')
      if (word === 'EXISTS') return (data) => has(data).length > 0
      if (word === 'IN') throw refuse('IN is not known to this made-up service')
      if (!isText) throw refuse(`"${word}" is only for a text, and "${name}" is a ${its.type}`)
      const values = list(quoted)
      if (word === 'ANY') return (data) => has(data).some((is) => values.includes(String(is)))
      if (values.length !== 1) throw refuse(`"${word}" takes one text`)
      if (word === 'CONTAINS') return (data) => has(data).some((is) => String(is).includes(values[0]!))
      if (word === 'STARTS_WITH') return (data) => has(data).some((is) => String(is).startsWith([...values[0]!].slice(0, 12).join('')))
      throw refuse(`"${word}" is unknown`)
    }
    const sign = read.kind('sign')
    if (!['<', '<=', '>', '>=', '='].includes(sign)) throw refuse(`"${sign}" is no comparison`)
    const value = read.next?.kind === 'text' ? quoted() : Number(read.kind('number'))
    const isRight = (way: number): boolean => ({ '<': way < 0, '<=': way <= 0, '>': way > 0, '>=': way >= 0, '=': way === 0 })[sign]!
    const own = (data: Fields): unknown[] => listOf(valueAt(data, name))
    if (its.type === 'boolean') {
      if (sign !== '=' || (value !== 'true' && value !== 'false')) throw refuse(`"${name}" is compared with "true" or "false"`)
      return (data) => own(data).some((is) => String(is) === value)
    }
    if (its.type === 'datetime') {
      if (typeof value !== 'string' || Number.isNaN(moment(value))) throw refuse(`"${name}" is compared with a time in ISO 8601`)
      return (data) => own(data).some((is) => isRight(moment(is) - moment(value)))
    }
    if (typeof value !== 'number' || (its.type !== 'number' && its.type !== 'integer')) throw refuse(`the field "${name}" is a ${its.type} and cannot be compared like this`)
    return (data) => own(data).some((is) => typeof is === 'number' && isRight(is - value))
  }
  const all = either()
  read.end()
  return all
}

const TYPES = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'datetime', 'geolocation']
function checkSchema(value: unknown): DataStore['schema'] {
  const schema = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  if (!isObject(schema) || schema.type !== 'object') throw invalid('The schema has to be a JSON schema of an object.')
  const count = { retrievable: 0, indexable: 0, vectors: 0 }
  const look = (properties: unknown): void => {
    for (const [name, one] of Object.entries((properties ?? {}) as Record<string, Property>)) {
      if (!/^[a-zA-Z0-9][\w-]{0,127}$/.test(name)) throw invalid(`Field name "${name}" is not valid.`)
      if (!TYPES.includes(one.type)) throw invalid(`The type "${one.type}" of "${name}" is unknown.`)
      if (one.keyPropertyMapping === 'embedding_vector') {
        if (one.type !== 'array' || one.items?.type !== 'number' || !Number.isInteger(one.dimension) || one.dimension! < 1 || one.dimension! > 768) throw invalid('Embedding dimensionality must be between 1 and 768, inclusive.')
        if (++count.vectors > 2) throw invalid('At most 2 embedding fields are supported.')
        continue
      }
      const its = one.type === 'array' ? one.items! : one
      if (its.searchable === true && its.type !== 'string') throw invalid(`Only a string can be searchable, and "${name}" is a ${its.type}.`)
      if (its.retrievable === true) count.retrievable++
      if (its.indexable === true) count.indexable++
      if (its.type === 'object') look(its.properties)
    }
  }
  look(schema.properties)
  if (count.retrievable > 50 || count.indexable > 50) throw invalid('A maximum of 50 fields can be retrievable, and 50 indexable.')
  return { type: 'object', properties: (schema.properties ?? {}) as Record<string, Property> }
}
const propertyIn = ({ properties }: Pick<DataStore['schema'], 'properties'>, path: string): Property | null => path.split('.').reduce<Property | null>((inner, step) => {
  const one = inner?.type === 'array' ? inner.items : inner
  return one?.properties?.[step] ?? null
}, { type: 'object', properties })

/** Only what the schema lets come back. */
function shownOf(data: Fields, properties: Record<string, Property> = {}): Fields {
  return Object.fromEntries(Object.entries(data).flatMap(([name, value]) => {
    const one = properties[name]
    const its = one?.type === 'array' ? one.items : one
    if (its?.type === 'object') return [[name, Array.isArray(value) ? value.map((each) => shownOf(each as Fields, its.properties)) : shownOf(value as Fields, its.properties)]]
    return its?.retrievable === true && one!.keyPropertyMapping !== 'embedding_vector' ? [[name, value]] : []
  }))
}
/** A field that nobody has named comes into the schema by what stands in it. */
function learn(properties: Record<string, Property>, data: Fields): void {
  for (const [name, value] of Object.entries(data)) {
    if (value === null) continue
    if (properties[name]) {
      if (isObject(value) && properties[name].type === 'object') learn((properties[name].properties ??= {}), value)
      continue
    }
    const all = { retrievable: true, indexable: true }
    const of = (one: unknown): Property => (isObject(one) ? { type: 'object', properties: {} } : typeof one === 'number' ? { type: 'number', ...all } : typeof one === 'boolean' ? { type: 'boolean', ...all } : { type: 'string', searchable: true, ...all })
    properties[name] = Array.isArray(value) ? { type: 'array', items: of(value[0]) } : of(value)
    if (isObject(value)) learn(properties[name].properties!, value)
  }
}

const chunksOf = ({ pages }: Doc): Array<{ id: string; content: string; from: number; to: number }> => {
  const words = pages.flatMap((text, page) => text.split(/\s+/).filter((one) => one !== '').map((word) => ({ word, page: page + 1 })))
  return Array.from({ length: Math.ceil(words.length / CHUNK_WORDS) }, (_, at) => {
    const some = words.slice(at * CHUNK_WORDS, (at + 1) * CHUNK_WORDS)
    return { id: `c${at + 1}`, content: some.map(({ word }) => word).join(' '), from: some[0]!.page, to: some.at(-1)!.page }
  })
}

const kindOf = ({ verb, method, steps }: AskedGoogle): string | null => (verb === 'search' ? 'search' : verb === 'import' ? 'import' : verb === 'purge' ? 'purge' : steps.includes('schemas') && method !== 'GET' ? 'schema' : steps.includes('documents') ? (method === 'GET' ? 'read' : 'write') : null)

export async function startVertexAiSearch({ port = 0 }: { port?: number } = {}): Promise<VertexFake> {
  const stores = new Map<string, DataStore>()
  const engines = new Map<string, Fields>()
  const nameOf = (region: string, collection: string, id: string): string => `projects/${PROJECT}/locations/${region}/collections/${collection}/dataStores/${id}`
  const notThere = (what: string): GoogleNo => new GoogleNo(404, `${what} not found.`)
  const editing = ({ who }: AskedGoogle, permission: string): void => {
    if (who.role === 'viewer') throw new GoogleNo(403, `Permission '${permission}' denied on resource (or it may not exist).`, 'IAM_PERMISSION_DENIED')
  }

  function make(region: string, collection: string, id: string, given: Fields): DataStore {
    const { startingSchema, ...about } = only(given, DATA_STORE)
    if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id)) throw invalid('data_store_id should match the pattern [a-z0-9][a-z0-9-_]* and be at most 63 characters.')
    const name = nameOf(region, collection, id)
    if (typeof about.displayName !== 'string' || about.displayName === '' || about.displayName.length > 128) throw invalid('display_name must be a UTF-8 string with a length limit of 128 characters, and is required.')
    if (about.industryVertical !== 'GENERIC' || listOf(about.solutionTypes)[0] !== 'SOLUTION_TYPE_SEARCH') throw invalid('industry_vertical and solution_types are required.')
    if (![undefined, 'NO_CONTENT', 'CONTENT_REQUIRED', 'PUBLIC_WEBSITE', 'GOOGLE_WORKSPACE'].includes(about.contentConfig)) throw invalid('content_config is unknown.')
    if (stores.has(name)) throw new GoogleNo(409, `DataStore ${name} already exists.`)
    const schema = checkSchema(startingSchema?.structSchema ?? startingSchema?.jsonSchema ?? { type: 'object', properties: {} })
    const made: DataStore = { about: { name, defaultSchemaId: 'default_schema', createTime: new Date().toISOString(), contentConfig: 'NO_CONTENT', ...about }, schema, documents: new Map(), seen: [] }
    stores.set(name, made)
    return made
  }

  function put(store: DataStore, given: Fields): void {
    const { id, structData, jsonData, content } = only(given, DOCUMENT)
    if (typeof id !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id)) throw invalid('Document id must conform to RFC-1034 standard with a length limit of 128 characters.')
    if (structData !== undefined && jsonData !== undefined) throw invalid('Only one of struct_data and json_data can be set.')
    const data = (structData ?? (jsonData === undefined ? {} : JSON.parse(jsonData as string))) as Fields
    if (store.about.contentConfig === 'NO_CONTENT' && content !== undefined) throw invalid('This data store takes no content.')
    if (store.about.contentConfig === 'CONTENT_REQUIRED' && content === undefined) throw invalid('content is required.')
    learn(store.schema.properties, data)
    for (const [name, property] of Object.entries(store.schema.properties)) {
      const value = data[name]
      if (value === undefined || value === null) continue
      if (property.keyPropertyMapping === 'embedding_vector' && !isVector(value, property.dimension)) throw invalid(`The embedding in "${name}" has to have ${property.dimension} numbers.`)
      const its = property.type === 'array' ? property.items!.type : property.type
      for (const one of Array.isArray(value) ? value : [value]) if ((its === 'string' && typeof one !== 'string') || (its === 'integer' && !Number.isInteger(one)) || (its === 'number' && typeof one !== 'number') || (its === 'boolean' && typeof one !== 'boolean') || (its === 'datetime' && Number.isNaN(moment(one)))) throw invalid(`The value of "${name}" is no ${its}.`)
    }
    const raw = (content as Fields | undefined)?.rawBytes
    const pages = raw === undefined ? [] : Buffer.from(raw as string, 'base64').toString('utf8').split('\f')
    store.documents.set(id, { id, data, title: typeof data.title === 'string' ? data.title : null, uri: ((content as Fields | undefined)?.uri as string | undefined) ?? null, pages, readers: [] })
  }
  /** What a search sees from now on, or a while later. */
  const change = (store: DataStore, work: () => void): void => {
    const now = Date.now()
    // what is seen at once is the list itself, so that ten thousand rows are not copied for each row
    if (fake.delayMs > 0) store.documents = new Map(store.documents)
    try {
      work()
    } finally {
      const last = { from: now + fake.delayMs, documents: store.documents }
      store.seen = fake.delayMs === 0 ? [last] : [...store.seen.filter(({ from }, at, all) => all[at + 1] === undefined || all[at + 1]!.from > now || from > now), last]
    }
  }
  const seenBy = (store: DataStore): Doc[] => [...(store.seen.findLast(({ from }) => from <= Date.now())?.documents.values() ?? [])]
  const asDocument = ({ about, schema }: DataStore, { id, data, uri }: Doc, isSearch = false): Fields => ({ name: `${about.name}/branches/0/documents/${id}`, id, schemaId: 'default_schema', structData: isSearch ? shownOf(data, schema.properties) : data, ...(uri !== null && !isSearch && { content: { uri, mimeType: 'text/html' } }) })

  function search(asked: AskedGoogle, those: DataStore, isEnterprise: boolean): Reply {
    const { version, body, who } = asked
    const { query = '', pageSize = 10, offset = 0, filter = '', contentSearchSpec: content = {}, embeddingSpec, rankingExpression = '' } = only(body, version === 'v1' ? SEARCH : SEARCH_WITH_VECTORS)
    const { about, schema } = those
    const isRows = about.contentConfig === 'NO_CONTENT'
    const isWebsite = about.contentConfig === 'PUBLIC_WEBSITE'
    const isCut = about.documentProcessingConfig?.chunkingConfig?.layoutBasedChunkingConfig !== undefined
    const mode = content.searchResultMode ?? 'DOCUMENTS'
    if (mode === 'CHUNKS' && !isCut) throw invalid('`content_search_spec.search_result_mode` must be set to SearchRequest.ContentSearchSpec.SearchResultMode.DOCUMENTS when the search data store does not have chunking config set.')
    if (mode === 'DOCUMENTS' && isCut && content.extractiveContentSpec) throw invalid('Extractive content is not supported for a data store with chunking config.')
    if ((content.extractiveContentSpec || isWebsite) && !isEnterprise) throw invalid('Cannot use enterprise edition features (website search, multi-modal search, extractive answers/segments, etc.) in a standard edition search engine.')
    if (isWebsite && content.extractiveContentSpec && about.advancedSiteSearchConfig === undefined) throw invalid('Extractive segments of a website need advanced website indexing.')
    const most = Math.min(Number(pageSize) || 10, isWebsite ? (about.advancedSiteSearchConfig === undefined ? 25 : 50) : 100)
    const fits = filter === '' ? () => true : filterIn(String(filter), (path) => propertyIn(schema, path))
    const isTheirs = ({ readers }: Doc): boolean => about.aclEnabled !== true || (who.as !== null && readers.includes(who.as))
    const documents = seenBy(those).filter((one) => isTheirs(one) && fits(one.data))
    const texts = Object.entries(schema.properties).flatMap(([name, one]) => ((one.type === 'array' ? one.items : one)?.searchable === true ? [name] : []))
    if (those.known?.of !== texts.join()) those.known = { of: texts.join(), rows: new WeakMap(), words: new WeakMap() }
    const { known } = those
    type Found = { row: Row; doc: Doc; chunk?: ReturnType<typeof chunksOf>[number] }
    const rows = new Map<Row, Found>()
    for (const doc of documents) {
      const chunks = mode === 'CHUNKS' ? chunksOf(doc) : [undefined]
      for (const chunk of chunks) {
        const row: Row = (chunk === undefined && known.rows.get(doc)) || { id: doc.id, values: { ...Object.fromEntries(texts.map((name) => [name, listOf(doc.data[name]).join(' ')])), '(content)': chunk?.content ?? doc.pages.join(' '), '(title)': doc.title ?? '' }, vectors: {} }
        if (!chunk) known.rows.set(doc, row)
        rows.set(row, { row, doc, ...(chunk && { chunk }) })
      }
    }
    const isBrowsing = String(query).trim() === ''
    const relevance = new Map<Row, number>(isBrowsing ? [...rows.keys()].map((row) => [row, 0]) : byWords(rows.keys(), { fields: [...texts, '(content)', '(title)'], query: String(query), most: 10_000, fits: () => true, known: known.words }).map(({ row, score }) => [row, score / (1 + score)]))
    let scores: Map<Row, Record<string, number[]>> | null = null
    if (embeddingSpec !== undefined || rankingExpression !== '') {
      const [{ fieldPath, vector } = {} as Fields, ...others] = listOf(embeddingSpec?.embeddingVectors) as Fields[]
      const property = fieldPath === undefined ? undefined : schema.properties[fieldPath as string]
      if (fieldPath !== undefined && (property?.keyPropertyMapping !== 'embedding_vector' || !isVector(vector, property.dimension) || others.length > 0)) throw invalid(`The embedding for "${fieldPath}" does not fit its field, or there are several.`)
      const parts = String(rankingExpression || '1.0 * relevance_score').split('+').map((part) => /^\s*(\d+(?:\.\d+)?)\s*\*\s*(?:(relevance_score)|dotProduct\(([\w-]+)\))\s*$/.exec(part))
      if (parts.some((part) => part === null || (part[3] !== undefined && part[3] !== fieldPath))) throw invalid('Invalid ranking expression.')
      scores = new Map()
      for (const [row, { doc }] of rows) {
        const near = fieldPath === undefined || !Array.isArray(doc.data[fieldPath as string]) ? null : between(doc.data[fieldPath as string] as number[], vector as number[], 'cosine')
        // the vector finds more than the words have found
        if (near === null && !relevance.has(row)) continue
        const words = relevance.get(row) ?? 0
        scores.set(row, { relevance_score: [words], ...(near !== null && { [`dotProduct(${fieldPath as string})`]: [near] }) })
        relevance.set(row, parts.reduce((sum, part) => sum + Number(part![1]) * (part![2] ? words : (near ?? 0)), 0))
      }
    }
    const order = [...relevance].sort(([, a], [, b]) => b - a)
    const shown = order.slice(Number(offset), Number(offset) + most).map(([row]): Fields => {
      const { doc, chunk } = rows.get(row)!
      const said = scores?.get(row)
      const modelScores = said && { modelScores: Object.fromEntries(Object.entries(said).map(([name, values]) => [name, { values }])) }
      if (chunk) {
        const document = asDocument(those, doc, true)
        return { id: doc.id, chunk: { name: `${String(document.name)}/chunks/${chunk.id}`, id: chunk.id, content: chunk.content, documentMetadata: { ...(doc.uri !== null && { uri: doc.uri }), ...(doc.title !== null && { title: doc.title }), structData: document.structData }, pageSpan: { pageStart: chunk.from, pageEnd: chunk.to } }, ...modelScores }
      }
      const derived = isRows ? {} : {
        derivedStructData: {
          ...(doc.title !== null && { title: doc.title }), ...(doc.uri !== null && { link: doc.uri }), can_fetch_raw_content: 'true',
          ...(content.extractiveContentSpec && { extractive_segments: isBrowsing ? [] : segmentsOf(doc, String(query)).slice(0, content.extractiveContentSpec.maxExtractiveSegmentCount ?? 0) }),
          ...(content.snippetSpec?.returnSnippet && { snippets: [snippetOf(doc, String(query))] }),
        },
      }
      return { id: doc.id, document: { ...asDocument(those, doc, true), ...derived }, ...modelScores }
    })
    const isMore = order.length > Number(offset) + most
    return { status: 200, body: { ...(shown.length > 0 && { results: shown }), totalSize: order.length, attributionToken: 'made-up', ...(isMore && { nextPageToken: 'made-up' }), summary: {} } }
  }
  const segmentsOf = (doc: Doc, query: string): Fields[] => byWords(doc.pages.map((content, page): Row => ({ id: String(page + 1), values: { content }, vectors: {} })), { fields: ['content'], query, most: 10, fits: () => true }).map(({ row }) => ({ pageNumber: Number(row.id), content: row.values.content }))
  const snippetOf = (doc: Doc, query: string): Fields => {
    const sentence = (byWords(doc.pages.join(' ').split(/(?<=[.!?])\s+/).map((content, at): Row => ({ id: String(at), values: { content }, vectors: {} })), { fields: ['content'], query, most: 1, fits: () => true })[0]?.row.values.content ?? '') as string
    if (sentence === '') return { snippet: 'No snippet is available for this page.', snippet_status: 'NO_SNIPPET_AVAILABLE' }
    return { snippet: sentence.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/[\p{L}\p{N}]+/gu, (word) => (query.toLowerCase().split(/[^\p{L}\p{N}]+/u).includes(word.toLowerCase()) ? `<b>${word}</b>` : word)), snippet_status: 'SUCCESS' }
  }

  const fake = await startGoogle({
    port, kindOf,
    answer(asked, began) {
      const { method, version, steps, verb, query, body } = asked
      const rank = VERSIONS[version]
      const [, , locations, region = '', collections, collection = '', kind, id, what, name, more, last, chunks, chunkId] = steps
      if (rank === undefined || locations !== 'locations' || collections !== 'collections') return { status: 404, body: '<!DOCTYPE html><title>Error 404 (Not Found)!!1</title>' }
      if (!LOCATIONS.includes(region)) throw invalid(`Location ${region} is not supported.`)
      const ok = (value: unknown): Reply => ({ status: 200, body: value })
      const home = `projects/${PROJECT}/locations/${region}/collections/${collection}`
      if (kind === 'engines') {
        if (id === undefined || id === '') {
          if (method === 'GET') return ok({ engines: [...engines.values()].filter(({ name: its }) => String(its).startsWith(`${home}/`)) })
          editing(asked, 'discoveryengine.engines.create')
          const { displayName, solutionType, dataStoreIds, searchEngineConfig } = only(body, { displayName: 0, solutionType: 0, dataStoreIds: 0, searchEngineConfig: { searchTier: 0, searchAddOns: 0 }, industryVertical: 0 })
          const its = `${home}/engines/${query.get('engineId')}`
          engines.set(its, { name: its, displayName, solutionType, dataStoreIds, searchEngineConfig })
          return began(its, () => ({ ...engines.get(its) }))
        }
        const engine = engines.get(`${home}/engines/${id}`)
        if (!engine) throw notThere(`Engine ${id}`)
        const store = stores.get(nameOf(region, collection, String(listOf(engine.dataStoreIds)[0])))
        if (what === 'servingConfigs' && name === 'default_search' && verb === 'search' && method === 'POST' && store) return search(asked, store, engine.searchEngineConfig?.searchTier === 'SEARCH_TIER_ENTERPRISE')
        return { status: 404, body: '' }
      }
      if (kind !== 'dataStores') return { status: 404, body: '' }
      if (id === undefined || id === '') {
        if (method === 'GET') {
          const all = [...stores.values()].filter(({ about }) => String(about.name).startsWith(`${home}/`)).map(({ about }) => about)
          const from = Number(query.get('pageToken') ?? 0)
          const size = Math.min(50, Number(query.get('pageSize') ?? 10))
          return ok({ ...(all.length > 0 && { dataStores: all.slice(from, from + size) }), ...(all.length > from + size && { nextPageToken: String(from + size) }) })
        }
        editing(asked, 'discoveryengine.dataStores.create')
        const made = make(region, collection, query.get('dataStoreId') ?? '', body as Fields)
        return began(String(made.about.name), () => made.about)
      }
      const store = stores.get(nameOf(region, collection, id))
      if (!store) throw notThere(`DataStore ${nameOf(region, collection, id)}`)
      if (what === undefined) {
        if (method === 'GET') return ok(store.about)
        if (method !== 'DELETE') return { status: 404, body: '' }
        editing(asked, 'discoveryengine.dataStores.delete')
        stores.delete(String(store.about.name))
        return began(`${home}`, () => ({}))
      }
      if (what === 'schemas') {
        if (name !== 'default_schema') throw notThere(`Schema ${name}`)
        if (method === 'GET') return ok({ name: `${store.about.name}/schemas/default_schema`, jsonSchema: JSON.stringify({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...store.schema }) })
        editing(asked, 'discoveryengine.schemas.update')
        const { structSchema, jsonSchema } = only(body, { name: 0, structSchema: 0, jsonSchema: 0 })
        store.schema = checkSchema(structSchema ?? jsonSchema)
        return began(String(store.about.name), () => ({}))
      }
      if (what === 'servingConfigs') return name === 'default_search' && verb === 'search' && method === 'POST' ? search(asked, store, false) : { status: 404, body: '' }
      if (what !== 'branches' || !['0', 'default_branch'].includes(name!) || more !== 'documents') return { status: 404, body: '' }
      if (verb === 'import' && method === 'POST') {
        editing(asked, 'discoveryengine.documents.import')
        const { inlineSource, reconciliationMode = 'INCREMENTAL' } = only(body, { inlineSource: { documents: DOCUMENT }, reconciliationMode: 0, errorConfig: 0, autoGenerateIds: 0, idField: 0, updateMask: 0 })
        const those = listOf(inlineSource?.documents) as Fields[]
        if (those.length === 0 || those.length > 100) throw invalid('The number of documents of an inline source has to be between 1 and 100.')
        let wrong = 0
        const errors: Fields[] = []
        change(store, () => {
          if (reconciliationMode === 'FULL') store.documents.clear()
          for (const one of those) {
            try {
              put(store, one)
            } catch (error) {
              if (!(error instanceof GoogleNo)) throw error
              wrong++
              errors.push({ code: 3, message: error.message })
            }
          }
        })
        return began(`${store.about.name}/branches/0`, () => ({ '@type': 'type.googleapis.com/google.cloud.discoveryengine.v1.ImportDocumentsResponse', ...(errors.length > 0 && { errorSamples: errors.slice(0, 5) }) }), { successCount: String(those.length - wrong), ...(wrong > 0 && { failureCount: String(wrong) }), totalCount: String(those.length) })
      }
      if (verb !== null) return { status: 404, body: '' }
      if (last === undefined || last === '') {
        if (method !== 'GET') return { status: 404, body: '' }
        if (store.about.aclEnabled === true) throw invalid('Listing documents is not supported for a data store with access control.')
        const from = Number(query.get('pageToken') ?? 0)
        const size = Math.min(1_000, Number(query.get('pageSize') ?? 100))
        const all = [...store.documents.values()]
        return ok({ ...(all.length > 0 && { documents: all.slice(from, from + size).map((one) => asDocument(store, one)) }), ...(all.length > from + size && { nextPageToken: String(from + size) }) })
      }
      const document = store.documents.get(last)
      if (method === 'DELETE') {
        editing(asked, 'discoveryengine.documents.delete')
        if (!document) throw notThere(`Document ${last}`)
        change(store, () => store.documents.delete(last))
        return ok({})
      }
      if (method === 'PATCH') {
        editing(asked, 'discoveryengine.documents.update')
        if (!document && query.get('allowMissing') !== 'true') throw notThere(`Document ${last}`)
        const given = only(body, DOCUMENT)
        if (given.id !== undefined && given.id !== last) throw invalid('The id of a document cannot be changed.')
        change(store, () => put(store, { ...given, id: last }))
        return ok(asDocument(store, store.documents.get(last)!))
      }
      if (method !== 'GET') return { status: 404, body: '' }
      if (store.about.aclEnabled === true) throw invalid('Reading documents is not supported for a data store with access control.')
      if (!document) throw notThere(`Document ${last}`)
      if (chunks === undefined) return ok(asDocument(store, document))
      // so far only this version knows them
      if (chunks !== 'chunks' || version !== 'v1alpha') return { status: 404, body: '' }
      if (store.about.documentProcessingConfig?.chunkingConfig === undefined) throw invalid('This data store has no chunking config.')
      const described = chunksOf(document).map((one): Fields => ({ name: `${store.about.name}/branches/0/documents/${last}/chunks/${one.id}`, id: one.id, content: one.content, documentMetadata: { ...(document.uri !== null && { uri: document.uri }), ...(document.title !== null && { title: document.title }), structData: document.data }, pageSpan: { pageStart: one.from, pageEnd: one.to } }))
      if (chunkId === undefined) return ok({ chunks: described.slice(0, Number(query.get('pageSize') ?? 100)) })
      const chunk = described.find(({ id: its }) => its === chunkId)
      if (!chunk) throw notThere(`Chunk ${chunkId}`)
      return ok(chunk)
    },
  }) as VertexFake
  fake.delayMs = 0
  const storeOf = (id: string, region: string): DataStore => {
    const store = stores.get(nameOf(region, 'default_collection', id))
    if (!store) throw new Error(`The made-up Vertex AI Search has no data store "${id}" in "${region}".`)
    return store
  }
  fake.bring = (id, { title, uri = null, pages, data = {}, readers = [], ...one }, region = 'eu') => {
    const store = storeOf(id, region)
    learn(store.schema.properties, data)
    change(store, () => store.documents.set(one.id, { id: one.id, title, uri, pages, data, readers }))
  }
  fake.documentsOf = (id, region = 'eu') => [...storeOf(id, region).documents.values()].map(({ id: its, data }) => ({ id: its, data }))
  return fake
}
