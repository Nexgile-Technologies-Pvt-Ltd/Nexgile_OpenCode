/**
 * What the owner of an index does before the Runtime comes: makes it, and puts the handbook in, in the words of each store. The same is done to a
 * made-up service and to the program itself, so the made-up one has to understand what the real one does.
 */
import { MongoClient } from 'mongodb'
import mysql from 'mysql2/promise'
import neo4jDriver from 'neo4j-driver-lite'
import pg from 'pg'
import type { IndexFields } from '../../../search/stores/index.ts'
import type { StoreName } from '../index.ts'
import type { Part } from './handbook.ts'

export interface Fill {
  name: string
  parts: readonly Part[]
  size: number
  element: 'float32' | 'float16'
  /** Everything but the text and the vector lies in one field `metadata`, as many programs that fill an index do it. */
  isNested?: boolean
}
export type Filled = Promise<{ index: string; fields: IndexFields }>

const USUAL: IndexFields = { text: 'text', title: 'title', address: 'address', rights: 'groups', date: 'changed', vector: 'vector' }
const NESTED: IndexFields = { text: 'text', title: 'metadata.title', address: 'metadata.address', rights: 'metadata.groups', date: 'metadata.changed', vector: 'vector' }
/** A part as it is written there. */
const written = ({ id: _, vector: __, text, ...metadata }: Part, isNested = false): Record<string, unknown> => (isNested ? { text, metadata } : { text, ...metadata })
const inPieces = <T>(all: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, at) => all.slice(at * size, (at + 1) * size))
const atOnce = (size: number): number => Math.max(1, Math.min(500, Math.floor(200_000 / size)))

export interface Owner {
  url: string
  headers: Record<string, string>
  /** Of this process, or of a machine in it. */
  fetch?: typeof fetch
}
type Send = (method: string, path: string, body?: unknown, takes?: number[]) => Promise<any>
export const sender = ({ url, headers, fetch: ask = fetch }: Owner): Send => async (method, path, body, takes = []) => {
  const text = typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body)
  const response = await ask(url + path, { method, headers: { ...headers, ...(text !== undefined && { 'content-type': typeof body === 'string' ? 'application/x-ndjson' : 'application/json' }) }, ...(text !== undefined && { body: text }) })
  const answer = await response.text()
  if (!response.ok && !takes.includes(response.status)) throw new Error(`${method} ${path}: HTTP ${response.status} ${answer.slice(0, 500)}`)
  return answer === '' ? null : JSON.parse(answer)
}
export async function until(isThere: () => Promise<boolean>, what: string): Promise<void> {
  for (let tries = 0; tries < 240; tries++) {
    if (await isThere()) return
    await Bun.sleep(250)
  }
  throw new Error(`${what} is not there after a minute`)
}

async function qdrant(owner: Owner, { name, parts, size, element, isNested }: Fill): Filled {
  const send = sender(owner)
  const at = `/collections/${name}`
  await send('DELETE', at)
  const vectors = { size, distance: 'Cosine', datatype: element }
  await send('PUT', at, { vectors: isNested ? { near: vectors } : vectors })
  for (const [field_name, field_schema] of Object.entries({ groups: 'keyword', label: 'keyword', year: 'integer', price: 'float', changed: 'datetime', open: 'bool', region: 'keyword', text: { type: 'text', tokenizer: 'word', lowercase: true } })) await send('PUT', `${at}/index?wait=true`, { field_name: isNested && field_name !== 'text' ? `metadata.${field_name}` : field_name, field_schema })
  for (const some of inPieces(parts, atOnce(size))) await send('PUT', `${at}/points?wait=true`, { points: some.map((part) => ({ id: part.id, vector: isNested ? { near: part.vector } : part.vector, payload: written(part, isNested) })) })
  return { index: name, fields: isNested ? { ...NESTED, vector: 'near' } : { ...USUAL, vector: '(vector)' } }
}

const LUCENE = { text: { type: 'text' }, title: { type: 'text', fields: { keyword: { type: 'keyword' } } }, address: { type: 'keyword' }, groups: { type: 'keyword' }, label: { type: 'keyword' }, year: { type: 'integer' }, price: { type: 'double' }, changed: { type: 'date' }, open: { type: 'boolean' }, region: { type: 'keyword' } }
async function lucene(send: Send, { name, parts, size, isNested }: Fill, vector: object, settings: object): Filled {
  await send('DELETE', `/${name}`, undefined, [404])
  await send('PUT', `/${name}`, { settings, mappings: { properties: { ...(isNested ? { text: LUCENE.text, metadata: { properties: LUCENE } } : LUCENE), vector } } })
  for (const some of inPieces(parts, atOnce(size))) {
    const { errors, items } = await send('POST', `/${name}/_bulk?refresh=true`, `${some.flatMap((part) => [{ index: { _id: part.id } }, { ...written(part, isNested), vector: part.vector }]).map((one) => JSON.stringify(one)).join('\n')}\n`)
    if (errors) throw new Error(JSON.stringify(items.find((one: any) => one.index.error)).slice(0, 600))
  }
  return { index: name, fields: isNested ? NESTED : USUAL }
}
const opensearch = (owner: Owner, fill: Fill): Filled => {
  const method = fill.element === 'float16' ? { name: 'hnsw', engine: 'faiss', parameters: { encoder: { name: 'sq', parameters: { bits: 16 } } } } : { name: 'hnsw', engine: 'lucene' }
  return lucene(sender(owner), fill, { type: 'knn_vector', dimension: fill.size, space_type: 'cosinesimil', method }, { index: { knn: true, number_of_replicas: 0 } })
}
const elasticsearch = (owner: Owner, fill: Fill): Filled => lucene(sender(owner), fill, { type: 'dense_vector', dims: fill.size, index: true, similarity: 'cosine', ...(fill.element === 'float16' && { index_options: { type: 'int8_hnsw' } }) }, { index: { number_of_replicas: 0 } })

async function weaviate(owner: Owner, { name, parts, size, isNested }: Fill): Filled {
  const send = sender(owner)
  const collection = name[0]!.toUpperCase() + name.slice(1)
  await send('DELETE', `/v1/schema/${collection}`, undefined, [400, 404])
  const exact = { tokenization: 'field', indexSearchable: false }
  const others = [
    { name: 'title', dataType: ['text'], tokenization: 'word' }, { name: 'address', dataType: ['text'], ...exact }, { name: 'groups', dataType: ['text[]'], ...exact }, { name: 'label', dataType: ['text'], ...exact },
    { name: 'year', dataType: ['int'] }, { name: 'price', dataType: ['number'] }, { name: 'changed', dataType: ['date'] }, { name: 'open', dataType: ['boolean'] }, { name: 'region', dataType: ['text'], ...exact },
  ]
  await send('POST', '/v1/schema', {
    class: collection, invertedIndexConfig: { indexNullState: true }, vectorConfig: { near: { vectorizer: { none: {} }, vectorIndexType: 'hnsw', vectorIndexConfig: { distance: 'cosine' } } },
    properties: [{ name: 'text', dataType: ['text'], tokenization: 'word' }, ...(isNested ? [{ name: 'metadata', dataType: ['object'], nestedProperties: others }] : others)],
  })
  for (const some of inPieces(parts, atOnce(size))) {
    const answer = await send('POST', '/v1/batch/objects', { objects: some.map((part) => ({ class: collection, id: part.id, vectors: { near: part.vector }, properties: written(part, isNested) })) })
    const wrong = answer.find((one: any) => one.result?.errors)
    if (wrong) throw new Error(JSON.stringify(wrong.result).slice(0, 600))
  }
  return { index: collection, fields: { ...(isNested ? NESTED : USUAL), vector: 'near' } }
}

async function milvus(owner: Owner, { name, parts, size, element, isNested }: Fill): Filled {
  const post = sender(owner)
  const send = async (path: string, body: object): Promise<any> => {
    const answer = await post('POST', `/v2/vectordb/${path}`, body)
    if (answer.code !== 0) throw new Error(`${path}: ${JSON.stringify(answer).slice(0, 500)}`)
    return answer.data
  }
  await send('collections/drop', { collectionName: name })
  const text = (fieldName: string, more: object = {}, length = '4096') => ({ fieldName, dataType: 'VarChar', elementTypeParams: { max_length: length, ...more } })
  await send('collections/create', {
    collectionName: name,
    schema: {
      autoID: false, enableDynamicField: false, functions: [{ name: 'words', type: 'BM25', inputFieldNames: ['text'], outputFieldNames: ['words'], params: {} }],
      fields: [
        { ...text('id', {}, '36'), isPrimary: true }, text('text', { enable_analyzer: true }),
        ...(isNested ? [{ fieldName: 'metadata', dataType: 'JSON' }] : [
          text('title'), text('address'), { fieldName: 'groups', dataType: 'Array', elementDataType: 'VarChar', elementTypeParams: { max_length: '64', max_capacity: '20' } }, text('label'),
        { fieldName: 'year', dataType: 'Int32' }, { fieldName: 'price', dataType: 'Double' }, text('changed', {}, '40'), { fieldName: 'open', dataType: 'Bool' }, { ...text('region'), nullable: true },
        ]),
        { fieldName: 'vector', dataType: element === 'float16' ? 'Float16Vector' : 'FloatVector', elementTypeParams: { dim: String(size) } }, { fieldName: 'words', dataType: 'SparseFloatVector' },
      ],
    },
    indexParams: [{ fieldName: 'vector', indexName: 'vector', metricType: 'COSINE', params: { index_type: 'AUTOINDEX' } }, { fieldName: 'words', indexName: 'words', metricType: 'BM25', params: { index_type: 'SPARSE_INVERTED_INDEX' } }],
  })
  for (const some of inPieces(parts, atOnce(size))) await send('entities/insert', { collectionName: name, data: some.map((part) => ({ id: part.id, vector: part.vector, ...written(part, isNested) })) })
  await until(async () => (await send('entities/query', { collectionName: name, filter: '', outputFields: ['count(*)'], consistencyLevel: 'Strong' }))[0]?.['count(*)'] === parts.length, 'the handbook in Milvus')
  return { index: name, fields: isNested ? NESTED : USUAL }
}

/** The address is the one of an index that is there already. */
async function pinecone(owner: Owner, { name, parts, size }: Fill): Filled {
  const send = sender({ ...owner, headers: { ...owner.headers, 'x-pinecone-api-version': '2025-10' } })
  await send('POST', '/vectors/delete', { namespace: name, deleteAll: true }, [404])
  for (const some of inPieces(parts, Math.min(100, atOnce(size)))) await send('POST', '/vectors/upsert', { namespace: name, vectors: some.map(({ id, vector, ...metadata }) => ({ id, values: vector, metadata })) })
  await until(async () => (await send('POST', '/describe_index_stats', {})).namespaces?.[name]?.vectorCount === parts.length, 'the handbook in Pinecone')
  return { index: name, fields: { ...USUAL, vector: '(vector)' } }
}

/** The same, for an index that keeps documents in place of vectors. */
export async function pineconeDocuments(owner: Owner, { name, parts }: Fill): Filled {
  const send = sender({ ...owner, headers: { ...owner.headers, 'x-pinecone-api-version': '2026-10' } })
  for (const some of inPieces(parts, 100)) await send('POST', `/namespaces/${name}/documents/upsert`, { documents: some.map(({ id, ...part }) => ({ _id: id, ...part })) })
  return { index: name, fields: USUAL }
}

/** A company loads its facts in another way, from its own storage. A property has one value there, so a part has one group. */
async function neptune(owner: Owner, { name, parts }: Fill): Filled {
  await sender(owner)('POST', '/_load', { nodes: parts.map(({ id, vector, groups, ...values }) => ({ id, label: name, values: { ...values, groups: groups[0] }, vectors: { '': vector } })) })
  return { index: name, fields: { ...USUAL, vector: '(vector)' } }
}

async function azure(owner: Owner, { name, parts, size, element, isNested }: Fill): Filled {
  const send = sender(owner)
  const version = '?api-version=2026-04-01'
  const at = `/indexes/${name}`
  await send('DELETE', at + version, undefined, [404])
  const field = (its: string, type: string, more: object = {}) => ({ name: its, type, filterable: true, retrievable: true, searchable: false, ...more })
  const others = [
    field('title', 'Edm.String', { searchable: true }), field('address', 'Edm.String'), field('groups', 'Collection(Edm.String)'), field('label', 'Edm.String'),
    field('year', 'Edm.Int32'), field('price', 'Edm.Double'), field('changed', 'Edm.DateTimeOffset'), field('open', 'Edm.Boolean'), field('region', 'Edm.String'),
  ]
  await send('PUT', at + version, {
    name,
    fields: [
      field('id', 'Edm.String', { key: true }), field('text', 'Edm.String', { searchable: true, filterable: false }), ...(isNested ? [{ name: 'metadata', type: 'Edm.ComplexType', fields: others }] : others),
      { name: 'vector', type: element === 'float16' ? 'Collection(Edm.Half)' : 'Collection(Edm.Single)', searchable: true, retrievable: false, dimensions: size, vectorSearchProfile: 'near' },
    ],
    vectorSearch: { algorithms: [{ name: 'hnsw', kind: 'hnsw', hnswParameters: { metric: 'cosine' } }], profiles: [{ name: 'near', algorithm: 'hnsw' }] },
  })
  for (const some of inPieces(parts, atOnce(size))) await send('POST', `${at}/docs/index${version}`, { value: some.map((part) => ({ '@search.action': 'upload', id: part.id, vector: part.vector, ...written(part, isNested) })) })
  return { index: name, fields: isNested ? NESTED : USUAL }
}

/** One table with everything in it. What is done with it goes on for a while after the answer. */
async function vertexAiSearch(owner: Owner, { name, parts, size, isNested }: Fill): Filled {
  const send = sender(owner)
  const home = '/v1/projects/example-knowledge/locations/eu/collections/default_collection/dataStores'
  const done = async (operation: any): Promise<void> => {
    for (let last = operation; ; await Bun.sleep(20)) {
      if (last.error || last.metadata?.failureCount) throw new Error(JSON.stringify(last))
      if (last.done || !last.name.includes('/operations/')) return
      last = await send('GET', `/v1/${last.name}`)
    }
  }
  const found = { retrievable: true, indexable: true }
  const others = {
    title: { type: 'string', searchable: true, retrievable: true }, address: { type: 'string', ...found }, groups: { type: 'array', items: { type: 'string', ...found } }, label: { type: 'string', ...found }, year: { type: 'integer', ...found },
    price: { type: 'number', ...found }, changed: { type: 'datetime', ...found }, open: { type: 'boolean', ...found }, region: { type: 'string', ...found },
  }
  const vector = { type: 'array', keyPropertyMapping: 'embedding_vector', dimension: size, items: { type: 'number' } }
  const properties = { text: { type: 'string', searchable: true, retrievable: true }, vector, ...(isNested ? { metadata: { type: 'object', properties: others } } : others) }
  await done(await send('POST', `${home}?dataStoreId=${name}`, { displayName: 'The handbook', industryVertical: 'GENERIC', solutionTypes: ['SOLUTION_TYPE_SEARCH'], contentConfig: 'NO_CONTENT', startingSchema: { structSchema: { type: 'object', properties } } }))
  for (const some of inPieces(parts, 100)) await done(await send('POST', `${home}/${name}/branches/0/documents:import`, { inlineSource: { documents: some.map((part) => ({ id: part.id, structData: { ...written(part, isNested), vector: part.vector } })) } }))
  return { index: name, fields: isNested ? NESTED : USUAL }
}

export const HANDBOOKS = '/_db/handbooks/_api'
async function arangodb(owner: Owner, { name, parts, size, isNested }: Fill): Filled {
  const send = sender(owner)
  await send('POST', '/_db/_system/_api/database', { name: 'handbooks' }, [409])
  await send('DELETE', `${HANDBOOKS}/view/${name}_words`, undefined, [404])
  await send('DELETE', `${HANDBOOKS}/collection/${name}`, undefined, [404])
  await send('POST', `${HANDBOOKS}/collection`, { name })
  for (const some of inPieces(parts, atOnce(size))) {
    const wrong = await send('POST', `${HANDBOOKS}/document/${name}?silent=true`, some.map((part) => ({ _key: part.id, ...written(part, isNested), vector: part.vector })))
    if (Array.isArray(wrong) && wrong.length > 0) throw new Error(JSON.stringify(wrong[0]))
  }
  await send('POST', `${HANDBOOKS}/index?collection=${name}`, { type: 'vector', name: 'near', fields: ['vector'], params: { metric: 'cosine', dimension: size, nLists: Math.max(1, Math.ceil(Math.sqrt(parts.length) / 2)) } })
  const word = { analyzers: ['text_en'] }
  await send('POST', `${HANDBOOKS}/view`, { name: `${name}_words`, type: 'arangosearch', links: { [name]: { fields: { text: word, ...(isNested ? { metadata: { fields: { title: word } } } : { title: word }) } } } })
  await until(async () => {
    const { indexes } = await send('GET', `${HANDBOOKS}/index?collection=${name}&withHidden=true`)
    const { result } = await send('POST', `${HANDBOOKS}/cursor`, { query: 'FOR p IN @@words COLLECT WITH COUNT INTO n RETURN n', bindVars: { '@words': `${name}_words` } })
    return result[0] === parts.length && indexes.find((one: any) => one.name === 'near').trainingState === 'ready'
  }, 'the index and the view of the handbook')
  return { index: name, fields: isNested ? NESTED : USUAL }
}

export const OWNERS: Partial<Record<StoreName, (owner: Owner, fill: Fill) => Filled>> = { 'vertex-ai-search': vertexAiSearch, qdrant, opensearch, elasticsearch, weaviate, milvus, pinecone, arangodb, 'azure-ai-search': azure, neptune, 'neptune-analytics': neptune }

/** YugabyteDB makes an index over vectors, or over words, in its own way. */
export async function pgvector(url: string, { name, parts, size, element, isNested }: Fill, isYugabyte = false): Filled {
  const near = isYugabyte ? 'nonconcurrently on' : 'on'
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    const type = element === 'float16' && !isYugabyte ? 'halfvec' : 'vector'
    await client.query('create extension if not exists vector')
    await client.query(`drop table if exists ${name}`)
    await client.query(`create table ${name} (id uuid primary key, text text not null, ${isNested ? 'metadata jsonb not null' : 'title text, address text, groups text[] not null, label text, year integer, price double precision, changed timestamptz, open boolean, region text'}, vector ${type}(${size}))`)
    for (const some of inPieces(parts, atOnce(size))) {
      const rows = some.map((part) => ({ id: part.id, ...written(part, isNested), vector: `[${part.vector.join(',')}]` }))
      await client.query(`insert into ${name} select * from jsonb_populate_recordset(null::${name}, $1::jsonb)`, [JSON.stringify(rows)])
    }
    if (size <= (isYugabyte ? 16_000 : element === 'float16' ? 4_000 : 2_000)) await client.query(`create index ${near} ${name} using ${isYugabyte ? 'ybhnsw' : 'hnsw'} (vector ${type}_cosine_ops)`)
    await client.query(`create index ${near} ${name} using ${isYugabyte ? 'ybgin' : 'gin'} (to_tsvector('english', text))`)
    if (isYugabyte && !isNested) await client.query(`create index ${near} ${name} using ybgin (groups)`)
    await client.query(`analyze ${name}`)
  } finally {
    await client.end()
  }
  return { index: name, fields: isNested ? NESTED : USUAL }
}

/** SingleStore: a list and the data around a part are JSON there. Its tables have no index until a segment is written, which `flush` does at once. */
export async function singlestore(url: string, { name, parts, size, isNested }: Fill): Filled {
  const client = await mysql.createConnection({ uri: url, timezone: 'Z' })
  try {
    await client.query('create database if not exists handbooks')
    await client.query(`use handbooks`)
    await client.query(`drop table if exists ${name}`)
    const columns = isNested ? ['metadata'] : ['title', 'address', '`groups`', 'label', 'year', 'price', 'changed', 'open', 'region']
    await client.query(`create table ${name} (id varchar(64) not null, \`text\` text not null, ${isNested ? 'metadata json not null' : '`title` text, address text, `groups` json not null, label varchar(200), `year` int, price double, `changed` datetime(6), `open` bool, region text'},
      vector vector(${size}, F32) not null, sort key (), shard key (id), unique key (id) using hash, fulltext using version 2 words (\`text\`${isNested ? '' : ', title'}), vector index near (vector) index_options '{"index_type":"HNSW_FLAT","metric_type":"DOT_PRODUCT"}')`)
    for (const some of inPieces(parts, atOnce(size))) {
      const rows = some.map((part) => {
        const { text, ...others } = written(part, isNested) as Record<string, any>
        const more = isNested ? [JSON.stringify(others.metadata)] : [others.title, others.address, JSON.stringify(others.groups), others.label, others.year, others.price, new Date(others.changed), others.open, others.region ?? null]
        return [part.id, text, ...more, JSON.stringify(part.vector)]
      })
      await client.query(`insert into ${name} (id, \`text\`, ${columns.join(', ')}, vector) values ?`, [rows])
    }
    await client.query(`optimize table ${name} flush`)
    const days = parts.filter(({ text }) => /\bdays\b/i.test(text)).length
    if (days > 0) await until(async () => ((await client.query(`select count(*) as n from ${name} where match(table ${name}) against ('text:days')`)) as any)[0][0].n === days, 'the index over the words of SingleStore')
  } finally {
    await client.end()
  }
  return { index: name, fields: isNested ? NESTED : USUAL }
}

/**
 * The program that searches in a MongoDB can be there before the server has a line to it. Until then the server says that the line was cancelled (90). An index that was asked
 * for a moment ago can be there and not stand in the list yet (68).
 */
export const unlessNoLineYet = (error: unknown): null => {
  if (![68, 90].includes((error as { code?: number }).code ?? 0)) throw error
  return null
}

export async function mongodb(url: string, { name, parts, size, isNested }: Fill): Filled {
  const client = await new MongoClient(url).connect()
  try {
    const collection = client.db('handbooks').collection(name)
    await collection.drop().catch(() => undefined)
    for (const some of inPieces(parts, atOnce(size))) await collection.insertMany(some.map((part) => ({ _id: part.id as never, vector: part.vector, ...written({ ...part, changed: new Date(part.changed) as never }, isNested) })))
    const filters = ['groups', 'label', 'year', 'price', 'changed', 'open', 'region'].map((path) => ({ type: 'filter', path: isNested ? `metadata.${path}` : path }))
    const make = () => collection.createSearchIndexes([
      { name: 'near', type: 'vectorSearch', definition: { fields: [{ type: 'vector', path: 'vector', numDimensions: size, similarity: 'cosine' }, ...filters] } },
      { name: 'words', type: 'search', definition: { mappings: { dynamic: false, fields: { text: { type: 'string' }, title: { type: 'string' } } } } },
    ]).catch(unlessNoLineYet)
    await until(async () => {
      const all = (await collection.listSearchIndexes().toArray().catch(unlessNoLineYet)) as Array<{ status?: string; queryable?: boolean }> | null
      if (all?.length === 0) await make()
      if (!all) return false
      if (all.length < 2 || !all.every(({ queryable }) => queryable)) return false
      // it says that it is ready before the last document is in it
      const [found] = (await collection.aggregate([{ $vectorSearch: { index: 'near', path: 'vector', queryVector: parts[0]!.vector, limit: parts.length, numCandidates: Math.min(10_000, parts.length * 2) } }, { $count: 'all' }]).toArray().catch(unlessNoLineYet)) ?? []
      return parts.length > 1_000 || found?.all === parts.length
    }, 'the search indexes of the handbook')
  } finally {
    await client.close()
  }
  return { index: `handbooks.${name}`, fields: isNested ? NESTED : USUAL }
}

/** A node for each part. A node cannot keep an object, so what lies around a part is a node of its own, to which `metadata` leads. */
export async function neo4j(url: string, { name, parts, size, isNested }: Fill): Filled {
  const { username, password, host } = new URL(url)
  const driver = neo4jDriver.driver(`bolt://${host}`, neo4jDriver.auth.basic(decodeURIComponent(username), decodeURIComponent(password)), { encrypted: false, telemetryDisabled: true })
  const say = async (text: string, values: object = {}): Promise<unknown> => (await driver.executeQuery(`CYPHER 5 ${text}`, values)).records
  try {
    for (const index of ['near', 'words']) await say(`DROP INDEX ${name}_${index} IF EXISTS`)
    await say(`DROP CONSTRAINT ${name}_id IF EXISTS`)
    await say(`MATCH (p:${name}) OPTIONAL MATCH (p)-[:metadata]->(d) DETACH DELETE p, d`)
    await say(`CREATE CONSTRAINT ${name}_id FOR (p:${name}) REQUIRE p.id IS UNIQUE`)
    for (const some of inPieces(parts, atOnce(size))) {
      const all = some.map(({ id, vector, text, year, changed, ...others }) => ({ id, vector, year, changed, text, others }))
      const its = 'SET d += part.others, d.year = toInteger(part.year), d.changed = datetime(part.changed)'
      await say(`UNWIND $all AS part CREATE (p:${name} { id: part.id, text: part.text }) ${isNested ? 'CREATE (p)-[:metadata]->(d:Around)' : 'WITH p, p AS d, part'} ${its} WITH p, part CALL db.create.setNodeVectorProperty(p, 'vector', part.vector) RETURN count(p)`, { all })
    }
    await say(`CREATE VECTOR INDEX ${name}_near FOR (p:${name}) ON (p.vector) OPTIONS { indexConfig: { \`vector.dimensions\`: ${size}, \`vector.similarity_function\`: 'cosine' } }`)
    await say(`CREATE FULLTEXT INDEX ${name}_words FOR (p:${name}) ON EACH [p.text${isNested ? '' : ', p.title'}]`)
    await say('CALL db.awaitIndexes(60)')
  } finally {
    await driver.close()
  }
  return { index: name, fields: isNested ? NESTED : USUAL }
}
