/** The common list of tests against the made-up stores. They run in each pull request; the programs themselves: `programs.integration.ts`. */
import { PROJECT, startArango, startAzure, startLucene, startMilvus, startMongo, startNeo4j, startNeptune, startPinecone, startQdrant, startRagEngine, startSingleStore, startVertexAiSearch, startWeaviate } from '../../../../../../infra/dev/fake-indexes/index.ts'
import type { StoreName } from '../index.ts'
import { type AboutTests, everyStore, type OpenedStore } from './every-store.ts'
import { mongodb as itsOwnIds, otherWay, WAYS } from './other-ways.ts'
import { mongodb, neo4j, OWNERS, pineconeDocuments, singlestore } from './owners.ts'

interface Fake { url: string; called(): number; close(): Promise<void> }
const overHttp = (store: StoreName, start: (size: number) => Promise<Fake>, settings: Omit<OpenedStore['settings'], 'store'>, secret: string | null, headers: Record<string, string>) => async (size: number): Promise<OpenedStore> => {
  const fake = await start(size)
  return { settings: { store, ...settings, url: fake.url }, secret, requests: fake.called, close: () => fake.close(), fill: (fill) => OWNERS[store]!({ url: fake.url, headers }, fill) }
}

const ABOUT: Array<Omit<AboutTests, 'what'> & { also?: string }> = [
  { store: 'arangodb', language: 'aql', open: overHttp('arangodb', () => startArango(), { sign_in: 'password', user: 'reader', database: 'handbooks' }, 'made-up-word', { authorization: `Basic ${btoa('reader:made-up-word')}` }) },
  { store: 'azure-ai-search', without: { begins: true }, open: overHttp('azure-ai-search', () => startAzure(), { sign_in: 'key' }, 'made-up-search-key', { 'api-key': 'made-up-search-key' }) },
  { store: 'qdrant', without: { begins: true }, open: overHttp('qdrant', () => startQdrant(), { sign_in: 'key' }, 'made-up-qdrant-key', { 'api-key': 'made-up-qdrant-key' }) },
  { store: 'opensearch', open: overHttp('opensearch', () => startLucene('opensearch'), { sign_in: 'password', user: 'reader' }, 'made-up-word', { authorization: `Basic ${btoa('reader:made-up-word')}` }) },
  { store: 'elasticsearch', open: overHttp('elasticsearch', () => startLucene('elasticsearch'), { sign_in: 'key' }, 'bWFkZTp1cC1rZXk=', { authorization: 'ApiKey bWFkZTp1cC1rZXk=' }) },
  { store: 'weaviate', without: { begins: true, nestedFilters: true }, open: overHttp('weaviate', () => startWeaviate(), { sign_in: 'key' }, 'made-up-weaviate-key', { authorization: 'Bearer made-up-weaviate-key' }) },
  { store: 'weaviate', also: 'an older one', without: { begins: true, nestedFilters: true }, open: overHttp('weaviate', () => startWeaviate({ isOld: true }), { sign_in: 'key' }, 'made-up-weaviate-key', { authorization: 'Bearer made-up-weaviate-key' }) },
  { store: 'milvus', open: overHttp('milvus', () => startMilvus(), { sign_in: 'password', user: 'reader' }, 'made-up-word', { authorization: 'Bearer reader:made-up-word' }) },
  { store: 'pinecone', without: { words: true, order: 'days', begins: true, make: true, nested: true }, open: overHttp('pinecone', (size) => startPinecone({ size }), { sign_in: 'key' }, 'made-up-pinecone-key', { 'api-key': 'made-up-pinecone-key' }) },
  {
    store: 'pinecone', also: 'an index with documents', without: { order: 'days', begins: true, own: true, make: true, nested: true },
    async open(size) {
      const fake = await startPinecone({ size, documents: { words: ['text', 'title'], vector: 'vector' } })
      return { settings: { store: 'pinecone', sign_in: 'key', url: fake.url }, secret: 'made-up-pinecone-key', requests: fake.called, close: () => fake.close(), fill: (fill) => pineconeDocuments({ url: fake.url, headers: { 'api-key': 'made-up-pinecone-key' } }, fill) }
    },
  },
  {
    store: 'mongodb-atlas',
    async open() {
      const fake = await startMongo()
      return {
        settings: { store: 'mongodb-atlas', sign_in: 'password', host: '127.0.0.1', port: fake.port, user: 'reader', database: 'handbooks', tls: 'off' }, secret: 'made-up-word', requests: () => fake.commands.length, close: () => fake.close(),
        fill: (fill) => mongodb(`mongodb://reader:made-up-word@127.0.0.1:${fake.port}/?directConnection=true`, fill),
      }
    },
  },
  ...(['10.10.0', '9.0.23'] as const).map((version): (typeof ABOUT)[number] => ({
    store: 'singlestore', language: 'sql', ...(version === '9.0.23' && { also: 'an older one' }),
    async open() {
      const fake = await startSingleStore({ version })
      return { settings: { store: 'singlestore', sign_in: 'password', host: '127.0.0.1', port: fake.port, user: 'reader', database: 'handbooks', tls: 'off' }, secret: 'made-up-word', requests: () => fake.questions.length, close: () => fake.close(), fill: (fill) => singlestore(fake.url, fill) }
    },
  })),
  ...(['2026.11.0', '5.26.35'] as const).map((version): (typeof ABOUT)[number] => ({
    store: 'neo4j', language: 'cypher', ...(version === '5.26.35' && { also: 'an older one' }),
    async open() {
      const fake = await startNeo4j({ version })
      return { settings: { store: 'neo4j', sign_in: 'password', host: '127.0.0.1', port: fake.port, user: 'reader', database: 'neo4j', tls: 'off' }, secret: 'made-up-word', requests: () => fake.questions.length, close: () => fake.close(), fill: (fill) => neo4j(fake.url, fill) }
    },
  })),
  {
    store: 'vertex-ai-search', most: 768,
    async open() {
      const fake = await startVertexAiSearch()
      return { settings: { store: 'vertex-ai-search', sign_in: 'key', url: fake.url, project: PROJECT, region: 'eu' }, secret: fake.keyFile(), wrong: JSON.stringify({ ...JSON.parse(fake.keyFile()), client_email: 'surely-wrong@example-knowledge.iam.gserviceaccount.com' }), requests: fake.called, close: () => fake.close(), fill: (fill) => OWNERS['vertex-ai-search']!({ url: fake.url, headers: fake.signedIn() }, fill) }
    },
  },
  {
    store: 'rag-engine', without: { meaning: true, empty: true, begins: true, nested: true, own: true, shown: true, one: true, nothing: true },
    async open() {
      const fake = await startRagEngine()
      return {
        settings: { store: 'rag-engine', sign_in: 'key', url: fake.url, project: PROJECT, region: 'europe-west3' }, secret: fake.keyFile(), wrong: JSON.stringify({ ...JSON.parse(fake.keyFile()), client_email: 'surely-wrong@example-knowledge.iam.gserviceaccount.com' }), requests: fake.called, close: () => fake.close(),
        fill({ name, parts }) {
          const index = fake.corpus({ displayName: name })
          for (const { text, title, address, id: _id, vector: _vector, ...data } of parts) fake.bring(index, { title, uri: address, pages: [text], data })
          return Promise.resolve({ index, fields: { text: '(text)', title: '(title)', address: '(address)', rights: 'groups', date: 'changed' } })
        },
      }
    },
  },
  ...(['neptune', 'neptune-analytics'] as const).map((store): Omit<AboutTests, 'what'> => ({
    store, without: { own: true, lists: true, refusal: true, nested: true, ...(store === 'neptune' ? { meaning: true } : { order: 'days', empty: true }) },
    open: overHttp(store, () => startNeptune(store), { sign_in: { aws: { service: store === 'neptune' ? 'neptune-db' : 'neptune-graph', region: 'eu-central-1' } } }, JSON.stringify({ access_key_id: 'MADEUPACCESSKEYID001', secret_access_key: 'a-made-up-secret-key-with-forty-letters' }), {}),
  })),
]
for (const { also, ...about } of ABOUT) everyStore({ ...about, what: also === undefined ? 'made up' : `made up, ${also}` })

const HEADERS: Partial<Record<StoreName, Record<string, string>>> = { weaviate: { authorization: 'Bearer made-up-weaviate-key' }, milvus: { authorization: 'Bearer reader:made-up-word' } }
// a second name for an index is something that only the programs themselves know
for (const store of ['weaviate', 'milvus', 'mongodb-atlas'] as const) {
  otherWay(store, 'made up', async () => {
    const opened = await ABOUT.find((one) => one.store === store)!.open(16)
    const { url, port } = opened.settings
    return { ...opened, fillOther: (parts, foreign) => (store === 'mongodb-atlas' ? itsOwnIds(`mongodb://reader:made-up-word@127.0.0.1:${port}/?directConnection=true`, parts) : WAYS[store]!.fill({ url: url!, headers: HEADERS[store]! }, parts, foreign)) }
  })
}
