/**
 * A made-up RAG Engine of Google: corpora with files, what somebody has said about each file, and a search by what a question means. It follows, as
 * read on 30 December 2026:
 *
 *   https://docs.cloud.google.com/gemini-enterprise-agent-platform/reference/models/rag-api (v1 and v1beta1)
 *   https://docs.cloud.google.com/gemini-enterprise-agent-platform/build/rag-engine/use-metadata-search, …/deployment-modes, …/vector-db-choices
 *   https://github.com/google/cel-spec/blob/master/doc/langdef.md                      the conditions
 *
 * As there, a corpus has a number that Google gives it, a corpus with files is deleted only when somebody says so, conditions are only for fields with
 * a schema and compare only values of one kind, what is said about a file never comes back with a part of it, and the nearest parts come also when
 * none of them fits. The vector of a text is made of its words here: it holds the words that stand in it, and how rare they are.
 */
import type { Reply } from '../fake-warehouses/core.ts'
import { type AskedGoogle, type GoogleFake, GoogleNo, invalid, only, PROJECT, startGoogle } from './google.ts'
import { compared, type Fields, listOf, moment, piecesOf, Reader, wordsOf } from './shelf.ts'

interface Chunk { id: string; text: string; words: ReadonlySet<string>; from: number; to: number }
interface RagFile { about: Fields; chunks: Chunk[]; metadata: Map<string, { type: string; value: unknown }> }
interface Corpus { about: Fields; files: Map<string, RagFile>; schemas: Map<string, Fields> }

export interface RagFake extends GoogleFake {
  /** The other way to run it knows no fields. */
  isServerless: boolean
  /** A corpus as somebody makes it in the console of Google. Gives its number. */
  corpus(about: { displayName: string; more?: Fields; region?: string }): string
  /** Puts a file there as an import from a drive or a bucket does it. A field without a schema gets one by what stands in it. */
  bring(corpus: string, file: { title: string; uri?: string; pages: string[]; data?: Fields; chunkSize?: number }, region?: string): string
  /** What stands in a corpus now. */
  filesOf(corpus: string, region?: string): Array<{ id: string; title: string; text: string }>
  /** All that are there, by their names. */
  corpora(region?: string): Array<{ id: string; title: string }>
  /** For the next files that are sent: Google cannot read them, and says so in an answer that looks like a good one. */
  cannotRead: number
}

const REGIONS = ['europe-west3', 'europe-west4', 'us-central1', 'us-east4']
const MODELS = ['text-embedding-005', 'text-embedding-004', 'text-multilingual-embedding-002']
const KEY = /^[a-z]([a-z0-9_-]{0,61}[a-z0-9])?$/i
const TYPES = ['INTEGER', 'FLOAT', 'STRING', 'DATETIME', 'BOOLEAN', 'LIST']
const LONGEST_FILE = 25 * 1024 * 1024
const CORPUS = {
  displayName: 0, description: 0, encryptionSpec: 0, vertexAiSearchConfig: { servingConfig: 0 }, corpusTypeConfig: { memoryCorpus: 0, documentCorpus: 0 },
  vectorDbConfig: { ragEmbeddingModelConfig: { vertexPredictionEndpoint: { endpoint: 0 } }, ragManagedDb: { knn: 0, ann: { treeDepth: 0, leafCount: 0 } }, ragManagedVertexVectorSearch: 0, weaviate: 0, pinecone: 0, vertexFeatureStore: 0, vertexVectorSearch: 0, apiAuth: 0 },
}
const QUESTION = {
  vertexRagStore: { ragResources: { ragCorpus: 0, ragFileIds: 0 } },
  query: { text: 0, ragRetrievalConfig: { topK: 0, filter: { metadataFilter: 0, vectorDistanceThreshold: 0, vectorSimilarityThreshold: 0 }, hybridSearch: 0, ranking: 0 } },
}

/** Undefined: it cannot be said, because the file has no such value. */
type Said = unknown
type Kind = 'INTEGER' | 'FLOAT' | 'STRING' | 'DATETIME' | 'BOOLEAN' | { list: Kind }
interface Term { kind: Kind; of(file: RagFile): Said }

function filterIn(text: string, schemas: Corpus['schemas']): (file: RagFile) => boolean {
  const refuse = (what: string): Error => invalid(`Invalid metadata_filter '${text.slice(0, 200)}': ${what}`)
  const read = new Reader(piecesOf(text, [['', /\s+/], ['text', /"(?:[^"\\\n\r]|\\[bfnrt"\\/]|\\u[0-9a-f]{4})*"/i], ['number', /-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/i], ['sign', /&&|\|\||==|!=|<=|>=|[<>!(),[\].]/], ['name', /[a-z_]\w*/i]], (at) => refuse(`syntax error at ${at}`)), refuse)
  const kindName = (kind: Kind): string => (typeof kind === 'object' ? `list(${kindName(kind.list)})` : kind)
  const isSame = (a: Kind, b: Kind): boolean => kindName(a) === kindName(b)
  const noOverload = (sign: string, a: Kind, b: Kind): Error => refuse(`found no matching overload for '_${sign}_' applied to '(${kindName(a)}, ${kindName(b)})'`)
  const truth = ({ kind, of }: Term, sign: string): Term['of'] => {
    if (kind !== 'BOOLEAN') throw noOverload(sign, kind, 'BOOLEAN')
    return of
  }
  const either = (): Term => {
    const parts = [both()]
    while (read.take('||')) parts.push(both())
    if (parts.length === 1) return parts[0]!
    const all = parts.map((one) => truth(one, '||'))
    // one that is true is enough, whatever cannot be said of the others
    return { kind: 'BOOLEAN', of: (file) => { const said = all.map((of) => of(file)); return said.includes(true) ? true : said.includes(undefined) ? undefined : false } }
  }
  const both = (): Term => {
    const parts = [relation()]
    while (read.take('&&')) parts.push(relation())
    if (parts.length === 1) return parts[0]!
    const all = parts.map((one) => truth(one, '&&'))
    return { kind: 'BOOLEAN', of: (file) => { const said = all.map((of) => of(file)); return said.includes(false) ? false : said.includes(undefined) ? undefined : true } }
  }
  const relation = (): Term => {
    const left = unary()
    if (read.take('in')) {
      const right = unary()
      if (typeof right.kind !== 'object' || !isSame(right.kind.list, left.kind)) throw noOverload('in', left.kind, right.kind)
      return { kind: 'BOOLEAN', of: (file) => { const [a, b] = [left.of(file), right.of(file)]; return a === undefined || b === undefined ? undefined : listOf(b).includes(a) } }
    }
    const sign = ['==', '!=', '<=', '>=', '<', '>'].find((one) => read.take(one))
    if (sign === undefined) return left
    const right = unary()
    if (!isSame(left.kind, right.kind) || (typeof left.kind === 'object')) throw noOverload(sign, left.kind, right.kind)
    return { kind: 'BOOLEAN', of: (file) => {
      const [a, b] = [left.of(file), right.of(file)]
      if (a === undefined || b === undefined) return undefined
      if (typeof a === 'boolean') return sign === '==' ? a === b : a !== b
      const way = compared(a, b)!
      return { '==': way === 0, '!=': way !== 0, '<': way < 0, '<=': way <= 0, '>': way > 0, '>=': way >= 0 }[sign]
    } }
  }
  const unary = (): Term => {
    if (!read.take('!')) return primary()
    const of = truth(unary(), '!')
    return { kind: 'BOOLEAN', of: (file) => { const said = of(file); return said === undefined ? undefined : !said } }
  }
  const primary = (): Term => {
    if (read.take('(')) {
      const inner = either()
      read.need(')')
      return inner
    }
    if (read.take('[')) {
      const all = [primary()]
      while (read.take(',')) all.push(primary())
      read.need(']')
      return { kind: { list: all[0]!.kind }, of: (file) => all.map(({ of }) => of(file)) }
    }
    const { next } = read
    if (next?.kind === 'text') {
      const value = JSON.parse(read.kind('text')) as string
      return { kind: 'STRING', of: () => value }
    }
    if (next?.kind === 'number') {
      const value = read.kind('number')
      return { kind: /^-?\d+$/.test(value) ? 'INTEGER' : 'FLOAT', of: () => Number(value) }
    }
    const name = read.kind('name')
    if (name === 'true' || name === 'false') return { kind: 'BOOLEAN', of: () => name === 'true' }
    if (name === 'timestamp') {
      read.need('(')
      const at = moment(JSON.parse(read.kind('text')))
      read.need(')')
      if (Number.isNaN(at)) throw refuse('this is no timestamp')
      return { kind: 'DATETIME', of: () => at }
    }
    if (read.is('(') || read.is('.')) throw refuse(`undeclared reference to '${name}'`)
    const details = schemas.get(name)?.schemaDetails as Fields | undefined
    if (!details) throw refuse(`undeclared reference to '${name}'`)
    if (details.searchStrategy?.searchStrategyType === 'NO_SEARCH') throw refuse(`'${name}' is not searchable`)
    const kind = (details.type === 'LIST' ? { list: details.listConfig?.valueSchema?.type ?? 'STRING' } : details.type) as Kind
    return { kind, of: (file) => { const value = file.metadata.get(name)?.value; return value === undefined ? undefined : kind === 'DATETIME' ? moment(value) : value } }
  }
  const all = truth(either(), '&&')
  read.end()
  return (file) => all(file) === true
}

/** The parts of a file: so many words each, and each begins a little before the end of the one before it. */
function chunksOf(pages: readonly string[], size: number, overlap: number): Chunk[] {
  const words = pages.flatMap((text, page) => [...text.matchAll(/\S+\s*/g)].map(([word]) => ({ word, page: page + 1 })))
  const chunks: Chunk[] = []
  for (let at = 0; at < words.length; at += size - overlap) {
    const some = words.slice(at, at + size)
    const text = some.map(({ word }) => word).join('').trimEnd()
    chunks.push({ id: `chunk${chunks.length + 1}`, text, words: new Set(wordsOf(text)), from: some[0]!.page, to: some.at(-1)!.page })
    if (at + size >= words.length) break
  }
  return chunks
}

/** The parts of a form, as a program sends a file with something about it. */
function formIn(text: string, type: string): Record<string, string> {
  const line = /boundary="?([^";]+)"?/.exec(type)?.[1]
  if (line === undefined) throw invalid('The multipart body has no boundary.')
  const parts = text.split(`--${line}`).slice(1, -1)
  return Object.fromEntries(parts.map((one) => {
    const cut = one.indexOf('\r\n\r\n')
    return [/name="?([^";\r]+)"?/.exec(one.slice(0, cut))?.[1] ?? '', one.slice(cut + 4, -2)]
  }))
}

const kindOf = ({ steps, verb }: AskedGoogle): string | null => (verb === 'retrieveContexts' ? 'retrieve' : steps.includes('ragCorpora') && !steps.includes('operations') ? 'manage' : null)

export async function startRagEngine({ port = 0 }: { port?: number } = {}): Promise<RagFake> {
  const corpora = new Map<string, Corpus>()
  let numbers = 4_611_686_018_427_380_000n
  const number = (): string => String((numbers += 7_919n))
  const notThere = (what: string): GoogleNo => new GoogleNo(404, `${what} is not found.`)
  const editing = ({ who }: AskedGoogle, permission: string): void => {
    if (who.role !== 'editor') throw new GoogleNo(403, `Permission 'aiplatform.${permission}' denied on resource (or it may not exist).`, 'IAM_PERMISSION_DENIED')
  }

  function make(home: string, given: Fields): Corpus {
    const about = only(given, CORPUS)
    if (typeof about.displayName !== 'string' || about.displayName === '' || [...about.displayName].length > 128) throw invalid('display_name is required, and has at most 128 characters.')
    const endpoint = about.vectorDbConfig?.ragEmbeddingModelConfig?.vertexPredictionEndpoint?.endpoint as string | undefined
    if (endpoint !== undefined && !MODELS.some((one) => endpoint === `${home}/publishers/google/models/${one}`)) throw invalid(`The embedding model ${endpoint} is not supported.`)
    const now = new Date().toISOString()
    const made: Corpus = {
      about: {
        name: `${home}/ragCorpora/${number()}`, createTime: now, updateTime: now, corpusStatus: { state: 'ACTIVE' }, ...about,
        ...(about.vertexAiSearchConfig === undefined && { vectorDbConfig: { ragManagedDb: { knn: {} }, ragEmbeddingModelConfig: { vertexPredictionEndpoint: { endpoint: `${home}/publishers/google/models/${MODELS[0]}` } }, ...about.vectorDbConfig } }),
      },
      files: new Map(), schemas: new Map(),
    }
    return made
  }
  function put(corpus: Corpus, { displayName, pages, source, size, overlap }: { displayName: string; pages: string[]; source: Fields; size: number; overlap: number }): RagFile {
    const id = number()
    const now = new Date().toISOString()
    const file: RagFile = { about: { name: `${corpus.about.name}/ragFiles/${id}`, displayName, createTime: now, updateTime: now, ragFileType: 'RAG_FILE_TYPE_TXT', sizeBytes: String(Buffer.byteLength(pages.join('\n'))), fileStatus: { state: 'ACTIVE' }, ...source }, chunks: chunksOf(pages, size, overlap), metadata: new Map() }
    corpus.files.set(id, file)
    return file
  }
  function describe(corpus: Corpus, given: Fields): Fields {
    const { key, schemaDetails } = only(given, { name: 0, key: 0, schemaDetails: { type: 0, granularity: 0, searchStrategy: { searchStrategyType: 0 }, listConfig: { valueSchema: 0 } } })
    if (typeof key !== 'string' || !KEY.test(key)) throw invalid(`The key '${String(key)}' is not valid.`)
    if (!TYPES.includes(schemaDetails?.type)) throw invalid('schema_details.type is required.')
    if (corpus.schemas.has(key)) throw new GoogleNo(409, `RagDataSchema ${key} already exists.`)
    const schema = { name: `${corpus.about.name}/ragDataSchemas/${key}`, key, schemaDetails: { granularity: 'GRANULARITY_FILE_LEVEL', ...schemaDetails } }
    corpus.schemas.set(key, schema)
    return schema
  }

  function retrieve({ body }: AskedGoogle, home: string): Reply {
    const { vertexRagStore, query } = only(body, QUESTION)
    const [resource, ...others] = listOf(vertexRagStore?.ragResources) as Fields[]
    if (!resource || others.length > 0) throw invalid('Only one RagResource is supported.')
    const corpus = corpora.get(String(resource.ragCorpus))
    if (!corpus || !String(resource.ragCorpus).startsWith(`${home}/`)) throw notThere(`RagCorpus ${String(resource.ragCorpus)}`)
    const text = query?.text as unknown
    if (typeof text !== 'string' || text.trim() === '') throw invalid('query.text is required.')
    const { topK = 10, filter = {} } = (query.ragRetrievalConfig ?? {}) as Fields
    if (!Number.isInteger(topK) || topK < 1) throw invalid('top_k has to be a positive integer.')
    if (filter.metadataFilter !== undefined && fake.isServerless) throw invalid('Metadata search is not supported in serverless mode.')
    const fits = filter.metadataFilter === undefined ? () => true : filterIn(String(filter.metadataFilter), corpus.schemas)
    const ids = resource.ragFileIds as string[] | undefined
    for (const id of ids ?? []) if (!corpus.files.has(id)) throw notThere(`RagFile ${id}`)
    const files = [...corpus.files].filter(([id, file]) => (ids === undefined || ids.length === 0 || ids.includes(id)) && fits(file))
    const chunks = files.flatMap(([id, file]) => file.chunks.map((chunk) => ({ id, file, chunk })))

    const everywhere = [...corpus.files.values()].flatMap((file) => file.chunks)
    const asked = [...new Set(wordsOf(text))].map((word) => ({ word, weight: Math.log(1 + everywhere.length / (1 + everywhere.filter(({ words }) => words.has(word)).length)) }))
    const long = Math.sqrt(asked.reduce((sum, { weight }) => sum + weight ** 2, 0)) || 1
    const found = chunks.map((one) => {
      const has = asked.filter(({ word }) => one.chunk.words.has(word)).reduce((sum, { weight }) => sum + weight ** 2, 0)
      return { ...one, distance: 1 - Math.sqrt(has) / long }
    }).sort((a, b) => a.distance - b.distance).filter(({ distance }) => filter.vectorDistanceThreshold === undefined || distance < filter.vectorDistanceThreshold).slice(0, topK)
    return { status: 200, body: { contexts: found.length === 0 ? {} : { contexts: found.map(({ id, file: { about }, chunk, distance }) => ({
      text: chunk.text, sourceDisplayName: about.displayName, sourceUri: listOf(about.gcsSource?.uris)[0] ?? (about.googleDriveSource ? `https://drive.google.com/file/d/${about.googleDriveSource.resourceIds[0].resourceId}` : about.displayName), score: distance, distance,
      chunk: { fileId: id, chunkId: chunk.id, text: chunk.text, pageSpan: { firstPage: chunk.from, lastPage: chunk.to } },
    })) } } }
  }

  const page = (query: URLSearchParams, all: unknown[], list: string): Reply => {
    const from = Number(query.get('pageToken') ?? 0)
    const size = Number(query.get('pageSize') ?? 100)
    if (!Number.isInteger(size) || size < 1 || size > 100) throw invalid('page_size has to be between 1 and 100.')
    return { status: 200, body: { ...(all.length > 0 && { [list]: all.slice(from, from + size) }), ...(all.length > from + size && { nextPageToken: String(from + size) }) } }
  }

  const fake = await startGoogle({
    port, kindOf,
    answer(asked, began) {
      const { method, version, isUpload, steps, verb, query, body, call } = asked
      const nothing: Reply = { status: 404, body: '<!DOCTYPE html><title>Error 404 (Not Found)!!1</title>' }
      const [, , locations, region = '', kind, id, inner, innerId, last] = steps
      if (!['v1', 'v1beta1'].includes(version) || locations !== 'locations') return nothing
      if (!REGIONS.includes(region)) throw invalid(`Location ${region} is not supported.`)
      const home = `projects/${PROJECT}/locations/${region}`
      const ok = (value: unknown): Reply => ({ status: 200, body: value })
      if (kind === undefined) return verb === 'retrieveContexts' && method === 'POST' ? retrieve(asked, home) : nothing
      if (kind !== 'ragCorpora') return nothing
      if (id === undefined || id === '') {
        if (method === 'GET') return page(query, [...corpora.values()].map(({ about }) => about).filter(({ name }) => String(name).startsWith(`${home}/`)), 'ragCorpora')
        if (method !== 'POST') return nothing
        editing(asked, 'ragCorpora.create')
        const made = make(home, body as Fields)
        return began(String(made.about.name), () => {
          corpora.set(String(made.about.name), made)
          return { '@type': 'type.googleapis.com/google.cloud.aiplatform.v1.RagCorpus', ...made.about }
        })
      }
      if (!/^\d+$/.test(id)) throw invalid('The name of the RagCorpus is not valid.')
      const corpus = corpora.get(`${home}/ragCorpora/${id}`)
      if (!corpus) throw notThere(`RagCorpus ${id}`)
      if (isUpload && inner !== 'ragFiles') return nothing
      if (inner === undefined) {
        if (method === 'GET') return ok({ ...corpus.about, ...(version === 'v1beta1' && corpus.files.size > 0 && { ragFilesCount: corpus.files.size }) })
        if (method !== 'DELETE') return nothing
        editing(asked, 'ragCorpora.delete')
        if (corpus.files.size > 0 && query.get('force') !== 'true') throw new GoogleNo(400, 'RagCorpus is not empty. Set force to true to delete it with its RagFiles.')
        return began(String(corpus.about.name), () => {
          corpora.delete(String(corpus.about.name))
          return {}
        })
      }
      if (inner === 'ragDataSchemas') {
        if (version !== 'v1beta1') return nothing
        if (fake.isServerless) throw invalid('Metadata search is not supported in serverless mode.')
        if (method === 'GET') return page(query, [...corpus.schemas.values()], 'ragDataSchemas')
        if (verb !== 'batchCreate') return nothing
        editing(asked, 'ragCorpora.update')
        const made = (listOf(only(body, { parent: 0, requests: { parent: 0, ragDataSchema: 0, ragDataSchemaId: 0 } }).requests) as Fields[]).map((one) => describe(corpus, one.ragDataSchema as Fields))
        return began(String(corpus.about.name), () => ({ ragDataSchemas: made }))
      }
      if (inner !== 'ragFiles') return nothing
      if (isUpload) {
        if (verb !== 'upload' || method !== 'POST') return nothing
        editing(asked, 'ragFiles.upload')
        if (call.headers['x-goog-upload-protocol'] !== 'multipart') throw invalid('X-Goog-Upload-Protocol has to be multipart.')
        const { metadata = '', file } = formIn(call.text, call.headers['content-type'] ?? '')
        let said: unknown
        try {
          said = JSON.parse(metadata)
        } catch {
          throw invalid('The metadata of the upload is no JSON.')
        }
        const fixed = { chunkSize: 0, chunkOverlap: 0 }
        const { ragFile, uploadRagFileConfig } = only(said, { ragFile: { displayName: 0, description: 0 }, uploadRagFileConfig: { ragFileTransformationConfig: { ragFileChunkingConfig: { fixedLengthChunking: fixed } } } })
        if (typeof ragFile?.displayName !== 'string' || ragFile.displayName === '' || [...ragFile.displayName].length > 128) throw invalid('rag_file.display_name is required, and has at most 128 characters.')
        if (file === undefined || file === '') throw invalid('The file is empty.')
        if (Buffer.byteLength(file) > LONGEST_FILE) throw invalid('The file is larger than 25 MB.')
        if (fake.cannotRead-- > 0) return ok({ error: { code: 13, message: `Internal error while processing ${ragFile.displayName}.` } })
        fake.cannotRead = 0
        const { chunkSize = 1_024, chunkOverlap = 256 } = (uploadRagFileConfig?.ragFileTransformationConfig?.ragFileChunkingConfig?.fixedLengthChunking ?? {}) as Fields
        if (chunkOverlap >= chunkSize) throw invalid('chunk_overlap has to be smaller than chunk_size.')
        return ok({ ragFile: put(corpus, { displayName: ragFile.displayName, pages: file.split('\f'), source: { directUploadSource: {} }, size: chunkSize, overlap: chunkOverlap }).about })
      }
      if (innerId === undefined || innerId === '') return method === 'GET' ? page(query, [...corpus.files.values()].map(({ about }) => about), 'ragFiles') : nothing
      const file = corpus.files.get(innerId)
      if (!file) throw notThere(`RagFile ${innerId}`)
      if (last === 'ragMetadata') {
        if (version !== 'v1beta1') return nothing
        if (method === 'GET') return page(query, [...file.metadata].map(([key, { value }]) => ({ name: `${file.about.name}/ragMetadata/${key}`, userSpecifiedMetadata: { key, value } })), 'ragMetadata')
        return nothing
      }
      if (last !== undefined) return nothing
      if (method === 'GET') return ok(file.about)
      if (method !== 'DELETE') return nothing
      editing(asked, 'ragFiles.delete')
      return began(String(corpus.about.name), () => {
        corpus.files.delete(innerId)
        return {}
      })
    },
  }) as RagFake
  fake.isServerless = false
  fake.cannotRead = 0
  const corpusOf = (id: string, region: string): Corpus => {
    const corpus = corpora.get(`projects/${PROJECT}/locations/${region}/ragCorpora/${id}`)
    if (!corpus) throw new Error(`The made-up RAG Engine has no corpus "${id}" in "${region}".`)
    return corpus
  }
  fake.corpus = ({ displayName, more = {}, region = REGIONS[0]! }) => {
    const { corpusStatus, ...config } = more
    const made = make(`projects/${PROJECT}/locations/${region}`, { displayName, ...config })
    if (corpusStatus) made.about.corpusStatus = corpusStatus
    corpora.set(String(made.about.name), made)
    return String(made.about.name).split('/').at(-1)!
  }
  const typeOf = (value: unknown): Fields => (Array.isArray(value) ? { type: 'LIST', listConfig: { valueSchema: typeOf(value[0] ?? '') } } : typeof value === 'number' ? { type: Number.isInteger(value) ? 'INTEGER' : 'FLOAT' } : typeof value === 'boolean' ? { type: 'BOOLEAN' } : { type: /^\d{4}-\d{2}-\d{2}T/.test(String(value)) ? 'DATETIME' : 'STRING' })
  fake.bring = (id, { title, uri, pages, data = {}, chunkSize = 500 }, region = REGIONS[0]!) => {
    const corpus = corpusOf(id, region)
    for (const [key, value] of Object.entries(data)) if (!corpus.schemas.has(key)) describe(corpus, { key, schemaDetails: typeOf(value) })
    const drive = /^https:\/\/drive\.google\.com\/file\/d\/([^/]+)/.exec(uri ?? '')?.[1]
    const file = put(corpus, { displayName: title, pages, source: drive === undefined ? (uri === undefined ? { directUploadSource: {} } : { gcsSource: { uris: [uri] } }) : { googleDriveSource: { resourceIds: [{ resourceId: drive, resourceType: 'RESOURCE_TYPE_FILE' }] } }, size: chunkSize, overlap: 0 })
    for (const [key, value] of Object.entries(data)) file.metadata.set(key, { type: corpus.schemas.get(key)!.schemaDetails.type as string, value })
    return String(file.about.name).split('/').at(-1)!
  }
  fake.filesOf = (id, region = REGIONS[0]!) => [...corpusOf(id, region).files].map(([its, { about, chunks }]) => ({ id: its, title: String(about.displayName), text: chunks.map(({ text }) => text).join('\n') }))
  fake.corpora = (region = REGIONS[0]!) => [...corpora.values()].filter(({ about }) => String(about.name).includes(`/locations/${region}/`)).map(({ about }) => ({ id: String(about.name).split('/').at(-1)!, title: String(about.displayName) }))
  return fake
}
