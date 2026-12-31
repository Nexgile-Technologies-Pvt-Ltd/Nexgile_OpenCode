/** The stores themselves, where `NEXGILE_INDEX_PROGRAMS` says that they are, each with what it cannot do. */
import type { StoreName } from '../index.ts'
import type { AboutTests, OpenedStore } from './every-store.ts'
import { mongodb, neo4j, type Owner, OWNERS, pgvector, singlestore } from './owners.ts'

export const PLACES = Object.fromEntries((process.env.NEXGILE_INDEX_PROGRAMS ?? '').split(/[\s,]+/).filter((one) => one !== '').map((one) => [one.slice(0, one.indexOf('=')), one.slice(one.indexOf('=') + 1)])) as Partial<Record<StoreName, string>>

const overHttp = (store: StoreName, settings: OpenedStore['settings'], secret: string | null, headers: Record<string, string>) => (): Promise<OpenedStore> => {
  const url = PLACES[store]!
  const owner: Owner = { url, headers }
  return Promise.resolve({ settings: { ...settings, url }, secret, fill: (fill) => OWNERS[store]!(owner, fill) })
}
/** Its vectors all have one size, and an index is made at another address than it is asked. */
async function aPinecone(size: number): Promise<OpenedStore> {
  const headers = { 'api-key': 'local-key', 'content-type': 'application/json' }
  await fetch(`${PLACES.pinecone}/indexes/tests-${size}`, { method: 'DELETE', headers })
  const made = (await (await fetch(`${PLACES.pinecone}/indexes`, { method: 'POST', headers, body: JSON.stringify({ name: `tests-${size}`, dimension: size, metric: 'cosine', spec: { serverless: { cloud: 'aws', region: 'us-east-1' } } }) })).json()) as { host: string }
  const url = `http://${made.host.replace('localhost', '127.0.0.1')}`
  // the program says that the index is made a moment before anybody listens at its address
  for (let tries = 0; tries < 50 && !(await fetch(`${url}/describe_index_stats`, { method: 'POST', headers, body: '{}' }).then(({ ok }) => ok, () => false)); tries++) await Bun.sleep(100)
  return { settings: { store: 'pinecone', sign_in: 'key', url }, secret: 'local-key', fill: (fill) => OWNERS.pinecone!({ url, headers: { 'api-key': 'local-key' } }, fill) }
}
const inPlace = (address: string) => {
  const { hostname, port, username, password, pathname } = new URL(address)
  return { host: hostname, port: Number(port), user: username, password, database: pathname.slice(1) }
}

export const HEADERS: Partial<Record<StoreName, Record<string, string>>> = {
  qdrant: { 'api-key': 'local-key' }, elasticsearch: { authorization: `Basic ${btoa('elastic:local-word')}` }, weaviate: { authorization: 'Bearer local-key' }, milvus: { authorization: 'Bearer root:Milvus' }, arangodb: { authorization: `Basic ${btoa('root:local-word')}` },
}
export const PROGRAMS: Array<Omit<AboutTests, 'what'>> = [
  { store: 'qdrant', without: { begins: true }, open: overHttp('qdrant', { store: 'qdrant', sign_in: 'key' }, 'local-key', HEADERS.qdrant!) },
  { store: 'opensearch', open: overHttp('opensearch', { store: 'opensearch', sign_in: 'none' }, null, {}) },
  { store: 'elasticsearch', about: 0.02, open: overHttp('elasticsearch', { store: 'elasticsearch', sign_in: 'password', user: 'elastic' }, 'local-word', HEADERS.elasticsearch!) },
  { store: 'weaviate', without: { begins: true, nestedFilters: true }, open: overHttp('weaviate', { store: 'weaviate', sign_in: 'key' }, 'local-key', HEADERS.weaviate!) },
  { store: 'milvus', open: overHttp('milvus', { store: 'milvus', sign_in: 'password', user: 'root' }, 'Milvus', HEADERS.milvus!) },
  { store: 'arangodb', language: 'aql', open: overHttp('arangodb', { store: 'arangodb', sign_in: 'password', user: 'root', database: 'handbooks' }, 'local-word', HEADERS.arangodb!) },
  { store: 'pinecone', without: { words: true, order: 'days', begins: true, refusal: true, make: true, nested: true }, open: aPinecone },
  {
    store: 'pgvector', language: 'sql',
    async open() {
      const { password, ...place } = inPlace(PLACES.pgvector!)
      return { settings: { store: 'pgvector', sign_in: 'password', ...place, tls: 'off' }, secret: password, fill: (fill) => pgvector(PLACES.pgvector!, fill) }
    },
  },
  {
    store: 'yugabytedb', language: 'sql',
    async open() {
      const { password, ...place } = inPlace(PLACES.yugabytedb!)
      return { settings: { store: 'yugabytedb', sign_in: 'password', ...place, tls: 'off' }, secret: password, fill: (fill) => pgvector(PLACES.yugabytedb!, fill, true) }
    },
  },
  {
    store: 'singlestore', language: 'sql',
    async open() {
      const { password, database: _, ...place } = inPlace(PLACES.singlestore!)
      return { settings: { store: 'singlestore', sign_in: 'password', ...place, database: 'handbooks', tls: 'off' }, secret: password, fill: (fill) => singlestore(PLACES.singlestore!, fill) }
    },
  },
  {
    store: 'neo4j', language: 'cypher',
    async open() {
      const { password, database: _, ...place } = inPlace(PLACES.neo4j!)
      return { settings: { store: 'neo4j', sign_in: 'password', ...place, database: 'neo4j', tls: 'off' }, secret: password, fill: (fill) => neo4j(PLACES.neo4j!, fill) }
    },
  },
  {
    store: 'mongodb-atlas',
    async open() {
      const { password, database: _, ...place } = inPlace(PLACES['mongodb-atlas']!)
      return { settings: { store: 'mongodb-atlas', sign_in: 'password', ...place, database: 'handbooks', tls: 'off' }, secret: password, fill: (fill) => mongodb(PLACES['mongodb-atlas']!, fill) }
    },
  },
]
