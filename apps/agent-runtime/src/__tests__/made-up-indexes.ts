/** For the browser tests of KBS-7 (#2000): a made-up Qdrant of the company, and in it an index for each test, filled as its owner did it long before the Runtime came. */
import { bringCompany, bringCorpora } from '../../../../infra/dev/fake-indexes/company-at-google.ts'
import { bringPlantToNeo4j, bringToArango, bringToNeo4j, bringToSingleStore, DATABASE } from '../../../../infra/dev/fake-indexes/company-databases.ts'
import { PROJECT, startArango, startNeo4j, startQdrant, startRagEngine, startSingleStore, startVertexAiSearch } from '../../../../infra/dev/fake-indexes/index.ts'

/** Each test about an index has an area of its own where it needs one. The buttons are pressed in the first. */
export const INDEX_AREAS = ['herbarium', 'arboretum', 'rosarium', 'fernery']
/** And one whose settings file alone names an index, for the base `handbook`. */
export const INDEX_OF_FILE = 'bindery'
export const indexOfFile = (area: string): string =>
  area === INDEX_OF_FILE
    ? `      old-handbook: { kind: index, settings: { base: handbook, use: read, store: qdrant, url: https://vectors.example.com, sign_in: key, index: handbook-v3, fields: { text: content, vector: embedding, rights: groups }, rights: groups, everybody: all-staff }, secret: { env: NOBODYS_KEY } }\n`
    : ''
export const KEY_OF_STORE = 'made-up-key-of-the-store'

const [READER, PASSWORD] = ['reader', 'made-up:password "of" the store']
const LOGIN = `Basic ${Buffer.from(`${READER}:${PASSWORD}`).toString('base64')}`
/** The made-up databases of the company (KNW-2). */
const DATABASES = {
  neo4j: () => startNeo4j({ user: READER, password: PASSWORD }),
  singlestore: () => startSingleStore({ user: READER, password: PASSWORD }),
  arangodb: () => startArango({ authorization: LOGIN }),
} as const
export type MadeUpDatabase = keyof typeof DATABASES

const TEXTS = [
  ['Refunds', 'The refund is 80 euros for a night.'],
  ['Refunds of large groups', 'The refund of a large group is 900 euros, and the legal desk agrees first.'],
  ['Urlaub', 'Jede Person hat 30 Tage Urlaub im Jahr.'],
  ['Outages', 'Report an outage at once, by telephone.'],
  ['Delivery', 'A delivery takes three days.'],
  ['Prices', 'Our prices change on the first of January.'],
] as const

export interface GivenIndex {
  /** Who may see its parts. Null: the index has no such field. */
  groups?: string[] | null
  /** So many parts. */
  parts?: number
  /** More fields than ours, as a large company has them. */
  moreFields?: number
  size?: number
  /** Stands behind the name of the index. */
  name?: string
}

export class MadeUpIndexes {
  private started: ReturnType<typeof startQdrant> | null = null
  private atGoogle: ReturnType<typeof startVertexAiSearch> | null = null
  private corpora: ReturnType<typeof startRagEngine> | null = null
  private readonly databases = new Map<MadeUpDatabase, ReturnType<(typeof DATABASES)[MadeUpDatabase]>>()
  private readonly graphs = new Map<string, Awaited<ReturnType<typeof startNeo4j>>>()
  private count = 0

  /** `embed`: the model that made the vectors. */
  constructor(private readonly embed: (texts: readonly string[], size: number) => Promise<number[][]>) {}

  private store() {
    return (this.started ??= startQdrant({ key: KEY_OF_STORE }))
  }

  private async send(method: string, path: string, body?: unknown): Promise<any> {
    const { url } = await this.store()
    const answer = await fetch(`${url}/collections${path === '' ? '' : `/${path}`}`, { method, headers: { 'api-key': KEY_OF_STORE, 'content-type': 'application/json' }, ...(body !== undefined && { body: JSON.stringify(body) }) })
    if (!answer.ok) throw new Error(await answer.text())
    return answer.json()
  }

  /** Another one, and what somebody types to connect it. */
  async another({ groups = ['staff'], parts = TEXTS.length, moreFields = 0, size = 256, name = '' }: GivenIndex = {}) {
    const index = `help-desk-v${++this.count}${name}`
    const at = encodeURIComponent(index)
    await this.send('PUT', at, { vectors: { size, distance: 'Cosine' } })
    for (const [field_name, field_schema] of Object.entries({ ...(groups && { groups: 'keyword' }), changed: 'datetime', content: 'text', title: 'keyword' })) await this.send('PUT', `${at}/index?wait=true`, { field_name, field_schema })
    const texts = Array.from({ length: parts }, (_, n) => TEXTS[n % TEXTS.length]!)
    const vectors = parts === 0 ? [] : await this.embed(TEXTS.map(([, text]) => text), size)
    const more = Object.fromEntries(Array.from({ length: moreFields }, (_, n) => [`custom_${String(n + 1).padStart(4, '0')}`, `value ${n}`]))
    if (parts > 0) await this.send('PUT', `${at}/points?wait=true`, { points: texts.map(([title, content], n) => ({ id: n + 1, vector: vectors[n % TEXTS.length], payload: { title, content, ...(groups && { groups }), url: `https://help.example.test/${n + 1}`, changed: `2026-01-0${(n % 9) + 1}T09:00:00Z`, ...more } })) })
    return { index, url: (await this.store()).url, key: KEY_OF_STORE }
  }

  private async databaseOf(store: MadeUpDatabase) {
    if (!this.databases.has(store)) this.databases.set(store, DATABASES[store]())
    return (await this.databases.get(store))!
  }
  /** The same parts in a database of the company, and what somebody types to connect it (KNW-2). Its second part is for the legal desk alone. */
  async database({ store, groups = ['staff'] }: { store: MadeUpDatabase; groups?: string[] }) {
    const { url } = await this.databaseOf(store)
    const own = {
      name: `help_desk_${++this.count}`, vectors: await this.embed(TEXTS.map(([, text]) => text), 256), words: ['content', 'title'],
      parts: TEXTS.map(([title, content], n) => ({ title, content, url: `https://help.example.test/${n + 1}`, groups: n === 1 ? ['nobody-here', 'legal'] : groups, changed: `2026-01-0${n + 1}T09:00:00Z` })),
    }
    if (store === 'arangodb') await bringToArango(url, LOGIN, own)
    else await (store === 'neo4j' ? bringToNeo4j : bringToSingleStore)(url, own)
    const { hostname, port } = new URL(url)
    return { index: own.name, url: `http://${hostname}:${port}`, host: hostname, port, database: DATABASE, user: READER, password: PASSWORD }
  }
  /** A database of the company is away, or there again. */
  async databaseAnswers(store: MadeUpDatabase, does: boolean): Promise<void> {
    const fake = await this.databaseOf(store)
    if ('answers' in fake) fake.answers(does)
    else if (does) fake.settle()
    else fake.order({ fault: 'unavailable', times: 100_000 })
  }

  /** A Neo4j for one test about the facts of a base (KNW-4), with a graph of the company in it, and what somebody types to connect it. */
  async graph() {
    const fake = await startNeo4j({ user: READER, password: PASSWORD })
    this.graphs.set(String(fake.port), fake)
    await bringPlantToNeo4j(fake.url)
    return { host: '127.0.0.1', port: String(fake.port), database: DATABASE, user: READER, password: PASSWORD }
  }
  /** What somebody of the company types there. */
  inGraph(port: string, says: string): Promise<Array<Record<string, unknown>>> {
    return bringPlantToNeo4j(this.graphs.get(port)!.url, { says })
  }
  /** It is away, or there again. */
  graphAnswers(port: string, does: boolean): void {
    this.graphs.get(port)!.answers(does)
  }

  /** What the company has at Google, and what somebody types to connect it (KNW-1). `more`: so many data stores beside the four. */
  async google({ groups = ['staff'], see = {}, more = 0 }: { groups?: string[]; see?: Record<string, string[]>; more?: number } = {}) {
    const fake = await (this.atGoogle ??= startVertexAiSearch())
    const stores = await bringCompany(fake, TEXTS.map(([title, text], n) => ({ title, text, roles: n === 1 ? ['nobody-here', 'legal'] : groups })), { after: `-${++this.count}`, field: 'groups', see })
    for (let n = 0; n < more; n++) {
      const id = `store-${this.count}-${String(n + 1).padStart(4, '0')}`
      await fetch(`${fake.url}/v1/projects/${PROJECT}/locations/us/collections/default_collection/dataStores?dataStoreId=${id}`, { method: 'POST', headers: { ...fake.signedIn(), 'content-type': 'application/json' }, body: JSON.stringify({ displayName: `Department ${n + 1}`, industryVertical: 'GENERIC', solutionTypes: ['SOLUTION_TYPE_SEARCH'] }) })
    }
    return { url: fake.url, project: PROJECT, region: 'eu', keyFile: fake.keyFile(), stores }
  }
  /** What the company has in the RAG Engine, with what somebody types to connect it. */
  async corpus({ groups = ['staff'] }: { groups?: string[] } = {}) {
    const fake = await (this.corpora ??= startRagEngine())
    const stores = bringCorpora(fake, TEXTS.map(([title, text], n) => ({ title, text, roles: n === 1 ? ['nobody-here', 'legal'] : groups })), { after: ` ${++this.count}`, field: 'groups' })
    return { url: fake.url, project: PROJECT, region: 'europe-west3', keyFile: fake.keyFile(), stores }
  }
  /** The data stores that the Runtime has made there for itself, and how many of their rows came with a text. */
  async oursAtGoogle(): Promise<Array<{ name: string; rows: number; texts: number }>> {
    const fake = await this.atGoogle
    if (!fake) return []
    const answer = await fetch(`${fake.url}/v1/projects/${PROJECT}/locations/eu/collections/default_collection/dataStores?pageSize=50`, { headers: fake.signedIn() })
    const names = ((await answer.json()) as { dataStores?: Array<{ name: string }> }).dataStores?.map(({ name }) => name.slice(name.lastIndexOf('/') + 1)) ?? []
    return names.filter((name) => name.startsWith('nexgile-')).map((name) => ({ name, rows: fake.documentsOf(name).length, texts: fake.documentsOf(name).filter(({ data }) => data.text !== undefined).length }))
  }
  /** The corpora that the Runtime has made there for itself, and what stands in their files. */
  async oursAsFiles(): Promise<Array<{ name: string; files: string[] }>> {
    const fake = await this.corpora
    return (fake?.corpora() ?? []).filter(({ title }) => title.startsWith('nexgile-')).map(({ id, title }) => ({ name: title, files: fake!.filesOf(id).map(({ text }) => text) }))
  }
  /** The next requests at Google go wrong, or take so long. Nothing: everything goes well again. */
  async orderGoogle(fault: Parameters<Awaited<ReturnType<typeof startQdrant>>['order']>[0] | null): Promise<void> {
    const fake = await this.atGoogle
    if (fault) fake?.order(fault)
    else fake?.settle()
  }

  /** The names of all indexes that are there now. */
  async names(): Promise<string[]> {
    return ((await this.send('GET', '')).result.collections as Array<{ name: string }>).map(({ name }) => name)
  }

  /** The next requests go wrong, or take so long. */
  async order(fault: Parameters<Awaited<ReturnType<typeof startQdrant>>['order']>[0]): Promise<void> {
    ;(await this.store()).order(fault)
  }

  /** Everything goes well again. */
  async settle(): Promise<void> {
    ;(await this.store()).settle()
  }

  async close(): Promise<void> {
    await (await this.started)?.close()
    await (await this.atGoogle)?.close()
    await (await this.corpora)?.close()
    for (const fake of [...this.databases.values(), ...this.graphs.values()]) await (await fake).close()
  }
}
