#!/usr/bin/env bun
/**
 * Made-up stores of vectors with an index that a company has already, for the page "Where the index of a knowledge base lies" (KBS-7, docs/agents/company-index.md): a Qdrant, an
 * Azure AI Search, an OpenSearch, the Vertex AI Search and the RAG Engine of Google, a Neo4j, a SingleStore and an ArangoDB. In each lies the same small handbook of a help desk, cut into parts, with the roles that may see each part.
 *
 *   bun infra/dev/fake-indexes.ts --port 4180 [--model <folder>] [--keep <file>]
 *
 * The stores are on the ports behind it. The vectors are made with the model of the search by meaning (`bun run models:fetch`), as the Runtime of agents:dev makes those of a
 * question. Without the model there are only words. `--keep` is a file for the vectors, so that they are made once.
 *
 * - `GET /_dev`: what to type into the page, and `GET /_dev/vertex-ai-search/key-file.json` and `GET /_dev/rag-engine/key-file.json` the made-up key files of a service account
 * - `POST /_dev/faults` `{ store, fault, times }`: so many of the next calls go wrong. `fault` is `too_many`, `unavailable`, `broken`, `token_over`, `lost_answer`, `cut_off` or `no_answer`.
 *   `{ store }`: all goes well again. Neo4j and SingleStore are no services over HTTP, so theirs is only `unavailable`: they are away until all goes well again
 *
 * Development and tests only; it listens on 127.0.0.1, calls nothing, and what somebody wrote into it is gone when it stops.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { processEmbedder } from '../../packages/text-vectors/src/embedder.ts'
import { EMBEDDING_MODEL } from '../../packages/text-vectors/src/model.ts'
import { bringCompany, bringCorpora } from './fake-indexes/company-at-google.ts'
import { bringPlantToNeo4j, bringToArango, bringToNeo4j, bringToSingleStore, DATABASE, type OwnParts } from './fake-indexes/company-databases.ts'
import { type IndexFake, type GoogleFake, PROJECT, startArango, startAzure, startLucene, startNeo4j, startQdrant, startRagEngine, startSingleStore, startVertexAiSearch } from './fake-indexes/index.ts'
import { FAULTS } from './fake-warehouses/core.ts'
import { refuseOutsideDevelopment } from './guard.ts'

export const HANDBOOK_INDEX = 'help-desk-v3'
/** Everybody may see a part that has this word in its field `roles`. */
export const EVERYBODY = 'all-staff'
export const STORES = { qdrant: 'Qdrant', 'azure-ai-search': 'Azure AI Search', opensearch: 'OpenSearch', 'vertex-ai-search': 'Vertex AI Search', 'rag-engine': 'RAG Engine', neo4j: 'Neo4j', singlestore: 'SingleStore', arangodb: 'ArangoDB' } as const
export type MadeUpStore = keyof typeof STORES
/** One for each store. Whoever types the key of another one is refused. At Google it is a file, which each of the two makes itself. */
export const keyOf = (store: MadeUpStore): string => `made-up-${store}-key`

const all = [EVERYBODY]
export const PARTS: ReadonlyArray<{ title: string; page: string; roles: string[]; changed: string; text: string }> = [
  { title: 'Travel costs', page: 'travel', roles: all, changed: '2026-11-03', text: 'A hotel is paid up to 140 euros a night. In London, Paris and Zurich it is 210 euros.' },
  { title: 'Travel costs', page: 'travel#trains', roles: all, changed: '2026-11-03', text: 'Take the train for ways below five hours. The first class is paid from three hours on.' },
  { title: 'Broken laptop', page: 'laptop', roles: all, changed: '2026-08-21', text: 'Bring a broken laptop to the desk on the ground floor. You get another one for the time until it is repaired, mostly three days.' },
  { title: 'Forgotten password', page: 'password', roles: all, changed: '2026-05-12', text: 'You can set a new password yourself with your phone. The help desk never asks you for your password.' },
  { title: 'Urlaub', page: 'urlaub', roles: all, changed: '2026-01-07', text: 'Jede Person hat 30 Tage Urlaub im Jahr. Was am 31. März noch übrig ist, verfällt.' },
  { title: 'Krankmeldung', page: 'krank', roles: all, changed: '2026-02-19', text: 'Wer krank ist, ruft bis 9 Uhr an. Ab dem vierten Tag braucht es eine Bescheinigung vom Arzt.' },
  { title: 'Refunds', page: 'refunds', roles: all, changed: '2026-09-30', text: 'A customer gets the whole price back within 30 days when the goods came damaged, and half of it when they came late.' },
  { title: 'Refunds of large amounts', page: 'refunds#large', roles: ['finance-lead', 'finance-head'], changed: '2026-10-14', text: 'A refund of more than 2,500 euros is looked at by a second person of finance, who asks for the delivery note first.' },
  { title: 'Bonus of the sales team', page: 'bonus', roles: ['finance-head'], changed: '2026-12-01', text: 'The bonus of the sales team is 4 percent of what was sold above the plan of the quarter.' },
  { title: 'Visitors', page: 'visitors', roles: all, changed: '2025-12-15', text: 'Visitors sign the book at the entrance and are never alone in the building.' },
  { title: 'Parking', page: 'parking', roles: all, changed: '2026-04-02', text: 'There are 40 places to park. Whoever comes by bicycle finds a shower on the first floor.' },
  { title: 'Fire', page: 'fire', roles: all, changed: '2026-06-23', text: 'When the alarm sounds, leave the building by the stairs and meet in front of the bakery. Nobody takes the lift.' },
]
const written = ({ title, page, roles, changed, text }: (typeof PARTS)[number]) => ({ title, content: text, url: `https://help.example.test/${page}`, roles, changed_at: `${changed}T09:00:00Z` })

/** The vectors of the parts. Null: the model is not on this machine. */
async function vectorsOf(model: string | null, keep: string | null): Promise<number[][] | null> {
  if (model === null) return null
  const texts = PARTS.map(({ text }) => text)
  const name = Bun.hash(JSON.stringify([EMBEDDING_MODEL.id, texts])).toString(16)
  if (keep !== null && existsSync(keep)) {
    const kept = JSON.parse(readFileSync(keep, 'utf8')) as { name: string; vectors: number[][] }
    if (kept.name === name) return kept.vectors
  }
  const embedder = processEmbedder({ modelDir: model, threads: 2, maxRssMb: 1536 })
  try {
    const vectors = (await embedder.embed('question', texts)).map((one) => [...one!])
    if (keep !== null) writeFileSync(keep, JSON.stringify({ name, vectors }))
    return vectors
  } finally {
    await embedder.close()
  }
}

const sending = (url: string, headers: Record<string, string>) => async (method: string, path: string, body: unknown): Promise<void> => {
  const isLines = typeof body === 'string'
  const answer = await fetch(url + path, { method, headers: { ...headers, 'content-type': isLines ? 'application/x-ndjson' : 'application/json' }, body: isLines ? body : JSON.stringify(body) })
  if (!answer.ok) throw new Error(`${method} ${path}: ${await answer.text()}`)
}

type AtGoogle = 'vertex-ai-search' | 'rag-engine'
const isAtGoogle = (store: MadeUpStore): store is AtGoogle => store === 'vertex-ai-search' || store === 'rag-engine'
type OverHttp = 'qdrant' | 'azure-ai-search' | 'opensearch'
const FILL: Record<OverHttp, (send: ReturnType<typeof sending>, vectors: number[][] | null) => Promise<void>> = {
  async qdrant(send, vectors) {
    const at = `/collections/${HANDBOOK_INDEX}`
    await send('PUT', at, { vectors: { size: vectors?.[0]!.length ?? 4, distance: 'Cosine' } })
    for (const [field_name, field_schema] of Object.entries({ roles: 'keyword', changed_at: 'datetime', content: 'text', title: 'keyword' })) await send('PUT', `${at}/index?wait=true`, { field_name, field_schema })
    await send('PUT', `${at}/points?wait=true`, { points: PARTS.map((part, n) => ({ id: n + 1, vector: vectors?.[n] ?? [1, 0, 0, 0], payload: written(part) })) })
  },
  async 'azure-ai-search'(send, vectors) {
    const version = '?api-version=2026-04-01'
    const field = (name: string, type = 'Edm.String', more: object = {}) => ({ name, type, filterable: true, retrievable: true, searchable: false, ...more })
    await send('PUT', `/indexes/${HANDBOOK_INDEX}${version}`, {
      name: HANDBOOK_INDEX,
      fields: [
        field('id', 'Edm.String', { key: true }), field('content', 'Edm.String', { searchable: true, filterable: false }), field('title', 'Edm.String', { searchable: true }), field('url'),
        field('roles', 'Collection(Edm.String)'), field('changed_at', 'Edm.DateTimeOffset'),
        ...(vectors ? [{ name: 'content_vector', type: 'Collection(Edm.Single)', searchable: true, retrievable: false, dimensions: vectors[0]!.length, vectorSearchProfile: 'near' }] : []),
      ],
      ...(vectors && { vectorSearch: { algorithms: [{ name: 'hnsw', kind: 'hnsw', hnswParameters: { metric: 'cosine' } }], profiles: [{ name: 'near', algorithm: 'hnsw' }] } }),
    })
    await send('POST', `/indexes/${HANDBOOK_INDEX}/docs/index${version}`, { value: PARTS.map((part, n) => ({ '@search.action': 'upload', id: String(n + 1), ...written(part), ...(vectors && { content_vector: vectors[n] }) })) })
  },
  async opensearch(send, vectors) {
    const near = vectors && { type: 'knn_vector', dimension: vectors[0]!.length, space_type: 'cosinesimil', method: { name: 'hnsw', engine: 'lucene' } }
    const properties = { content: { type: 'text' }, title: { type: 'text', fields: { keyword: { type: 'keyword' } } }, url: { type: 'keyword' }, roles: { type: 'keyword' }, changed_at: { type: 'date' }, ...(near && { content_vector: near }) }
    await send('PUT', `/${HANDBOOK_INDEX}`, { settings: { index: { knn: true, number_of_replicas: 0 } }, mappings: { properties } })
    await send('POST', `/${HANDBOOK_INDEX}/_bulk?refresh=true`, PARTS.flatMap((part, n) => [{ index: { _id: String(n + 1) } }, { ...written(part), ...(vectors && { content_vector: vectors[n] }) }]).map((line) => `${JSON.stringify(line)}\n`).join(''))
  },
}

type Started = Pick<IndexFake, 'url' | 'order' | 'settle' | 'close'>
const loginOf = (store: MadeUpStore): string => `Basic ${Buffer.from(`reader:${keyOf(store)}`).toString('base64')}`
const START: Record<OverHttp, (port: number) => Promise<Started>> = {
  qdrant: (port) => startQdrant({ port, key: keyOf('qdrant') }),
  'azure-ai-search': (port) => startAzure({ port, key: keyOf('azure-ai-search') }),
  opensearch: (port) => startLucene('opensearch', { port, authorization: loginOf('opensearch') }),
}
const HEADERS: Record<OverHttp, Record<string, string>> = {
  qdrant: { 'api-key': keyOf('qdrant') }, 'azure-ai-search': { 'api-key': keyOf('azure-ai-search') }, opensearch: { authorization: loginOf('opensearch') },
}

const AT_GOOGLE: Record<AtGoogle, { region: string; start(port: number): Promise<{ fake: GoogleFake; about: object }> }> = {
  'vertex-ai-search': {
    region: 'eu',
    async start(port) {
      const fake = await startVertexAiSearch({ port })
      // two people of the development sign-in each have documents of their own there
      await bringCompany(fake, PARTS, { see: { 'admin@acme.test': ['The budget of the next year is 40,000 euros.'], 'editor@acme.test': ['The draft of the new handbook lies in the drawer.'] } })
      return { fake, about: { dataStores: ['handbook', 'help-centre', 'products', 'drives'] } }
    },
  },
  'rag-engine': {
    region: 'europe-west3',
    async start(port) {
      const fake = await startRagEngine({ port })
      return { fake, about: { corpora: bringCorpora(fake, PARTS) } }
    },
  },
}

type Database = 'neo4j' | 'singlestore' | 'arangodb'
/** Neo4j and SingleStore want names without a line in them. */
export const HANDBOOK_TABLE = 'help_desk'
/** It has no answers over HTTP that could be wrong in many ways: it is there, or it is away. */
const onlyAway = (fake: { url: string; answers(does: boolean): void; close(): Promise<void> }): Started => ({ url: fake.url, order: () => fake.answers(false), settle: () => fake.answers(true), close: () => fake.close() })
const DATABASES: Record<Database, (port: number, own: OwnParts) => Promise<Started>> = {
  async neo4j(port, own) {
    const fake = await startNeo4j({ port, password: keyOf('neo4j') })
    await bringToNeo4j(fake.url, own)
    // and a graph of machines and halls, for the facts of a knowledge base (docs/agents/knowledge-facts.md)
    await bringPlantToNeo4j(fake.url)
    return onlyAway(fake)
  },
  async singlestore(port, own) {
    const fake = await startSingleStore({ port, password: keyOf('singlestore') })
    await bringToSingleStore(fake.url, own)
    return onlyAway(fake)
  },
  async arangodb(port, own) {
    const fake = await startArango({ port, authorization: loginOf('arangodb') })
    await bringToArango(fake.url, loginOf('arangodb'), own)
    return fake
  },
}
const isDatabase = (store: MadeUpStore): store is Database => Object.hasOwn(DATABASES, store)
/** What somebody types on the page. */
function typedFor(store: MadeUpStore, { url }: Started): Record<string, string> {
  if (store === 'neo4j' || store === 'singlestore') return { machine: '127.0.0.1', port: new URL(url).port, database: DATABASE, encryption: 'off', index: HANDBOOK_TABLE, signIn: 'A name and a password', user: 'reader', password: keyOf(store) }
  if (store === 'arangodb') return { address: url, database: DATABASE, index: HANDBOOK_TABLE, signIn: 'A name and a password', user: 'reader', password: keyOf(store) }
  return { address: url, ...(store === 'opensearch' ? { signIn: 'A name and a password', user: 'reader', password: keyOf(store) } : { signIn: 'A key', key: keyOf(store) }) }
}

export interface MadeUpStores {
  origin: string
  stores: Record<MadeUpStore, Started>
  stop(): Promise<void>
}

/** `port` 0: every part takes a free one. `vectors`: one for each of the parts. Null: there are only words. */
export async function startFakeIndexes({ port = 0, vectors = null }: { port?: number; vectors?: number[][] | null } = {}): Promise<MadeUpStores> {
  const names = Object.keys(STORES) as MadeUpStore[]
  const google = new Map<string, { fake: GoogleFake; about: object }>()
  const started = await Promise.all(names.map(async (store, n) => {
    const at = port === 0 ? 0 : port + 1 + n
    if (isAtGoogle(store)) {
      const made = await AT_GOOGLE[store].start(at)
      google.set(store, made)
      return [store, made.fake] as const
    }
    if (isDatabase(store)) return [store, await DATABASES[store](at, { name: HANDBOOK_TABLE, parts: PARTS.map(written), vectors, words: ['content', 'title'] })] as const
    const fake = await START[store](at)
    await FILL[store](sending(fake.url, HEADERS[store]), vectors)
    return [store, fake] as const
  }))
  const stores = Object.fromEntries(started) as Record<MadeUpStore, Started>
  const keyFiles = new Map([...google].map(([store, { fake }]) => [`/_dev/${store}/key-file.json`, fake.keyFile()]))
  const page = (origin: string) => ({
    name: 'fake-indexes', index: HANDBOOK_INDEX, parts: PARTS.length, hasVectors: vectors !== null,
    stores: names.map((store) => ({
      system: STORES[store],
      ...(isAtGoogle(store) ? { address: stores[store].url, project: PROJECT, region: AT_GOOGLE[store].region, signIn: 'A service account with a key', keyFile: `${origin}/_dev/${store}/key-file.json`, ...google.get(store)!.about } : typedFor(store, stores[store])),
    })),
    fields: { text: 'content', title: 'title', address: 'url', whoMaySeeIt: 'roles', whatStandsThere: 'Roles of the area', everybody: EVERYBODY, lastChange: 'changed_at' },
  })
  const front = Bun.serve({
    port, hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname } = new URL(request.url)
      if (request.method === 'GET' && (pathname === '/_dev' || pathname === '/')) return Response.json(page(new URL(request.url).origin))
      const keyFile = keyFiles.get(pathname)
      if (request.method === 'GET' && keyFile !== undefined) return new Response(keyFile, { headers: { 'content-type': 'application/json' } })
      if (request.method !== 'POST' || pathname !== '/_dev/faults') return Response.json({ error: 'GET /_dev says what there is' }, { status: 404 })
      const { store, fault, times = 1 } = ((await request.json().catch(() => null)) ?? {}) as { store?: MadeUpStore } & Partial<Parameters<IndexFake['order']>[0]>
      if (store === undefined || !Object.hasOwn(stores, store)) return Response.json({ error: `"store" is one of ${names.join(', ')}` }, { status: 400 })
      if (fault === undefined) stores[store].settle()
      else if (FAULTS.includes(fault) && times > 0) stores[store].order({ fault, times })
      else return Response.json({ error: `"fault" is one of ${FAULTS.join(', ')}` }, { status: 400 })
      return Response.json({ ok: true })
    },
  })
  return { origin: `http://127.0.0.1:${front.port}`, stores, stop: async () => void (await Promise.all([front.stop(true), ...Object.values(stores).map((one) => one.close())])) }
}

if (import.meta.main) {
  refuseOutsideDevelopment('fake-indexes')
  const given = (name: string): string | null => (process.argv.includes(name) ? (process.argv[process.argv.indexOf(name) + 1] ?? null) : null)
  const { origin } = await startFakeIndexes({ port: Number(given('--port') ?? 4180), vectors: await vectorsOf(given('--model'), given('--keep')) })
  console.log(`[fake-indexes] a made-up Qdrant, Azure AI Search, OpenSearch, Vertex AI Search, RAG Engine, Neo4j, SingleStore and ArangoDB with the index ${HANDBOOK_INDEX}; what to type into the page: ${origin}/_dev`)
}
