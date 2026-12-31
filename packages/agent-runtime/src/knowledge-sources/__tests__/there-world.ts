/**
 * A knowledge base on a real PostgreSQL, with sources that read the made-up document systems of `infra/dev` over HTTP (KBS-8, #2001). The people of the tests have an
 * account there with the same address: what somebody may read there is asked with the names that they have here.
 */
import { selfSignedClient } from '../../../../../infra/dev/certificates.ts'
import type { Arrives } from '../../../../../infra/dev/webhooks.ts'
import { type FakeDocuments, startFakeDocuments } from '../../../../../infra/dev/fake-documents.ts'
import { DocumentSystems, type SystemConnection } from '../../connectors/document-systems/index.ts'
import { createSealer } from '../../content-checks/seal.ts'
import { AREA, type BasesWorld, basesWorld, KEYS, OLGA, PEOPLE, RULES } from '../../knowledge-bases/__tests__/world.ts'
import type { Asker } from '../../knowledge-bases/index.ts'
import type { SearchedBase } from '../../knowledge-bases/searching.ts'
import { readerOf } from '../../knowledge-bases/rights.ts'
import { listSources, newsIsDue } from '../../store/index.ts'
import { FreshRights, FreshSearch, KnowledgeSources, NoticeDoor, SourceKeeper, type SourceKeeperParts, SourceRights, type SourceView } from '../index.ts'

export { ADA, AREA, BRITTA, DAY, EDDIE, NILS, OLGA, SVEN } from '../../knowledge-bases/__tests__/world.ts'
export const BASE = 'help'
/** An app of the company at Microsoft, which may see everything of the sites that somebody has given it. */
export const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
/** The tests let days pass. */
export const { certificate: CERTIFICATE, key: CERTIFICATE_KEY } = selfSignedClient(60)
export const HOUR = 3_600_000
const READING = ['page', 'space', 'space.permission', 'attachment', 'label', 'hierarchical-content', 'folder', 'content-details', 'group', 'user'].map((one) => `read:${one}:confluence`)

type Graph = FakeDocuments['graph']
export type Site = ReturnType<Graph['site']>
export type Library = ReturnType<Site['library']>
export type Wiki = FakeDocuments['cloud']
export type Person = ReturnType<Graph['person']>
export type Drive = ReturnType<FakeDocuments['google']['drive']>
export type Group = ReturnType<Graph['group']>

export interface ThereWorld extends BasesWorld {
  docs: FakeDocuments
  /** The connections of the area to document systems, by their names. */
  connections: Map<string, SystemConnection>
  systems: DocumentSystems
  rights: SourceRights
  fresh: FreshRights
  sources: KnowledgeSources
  reads: SourceKeeper
  /** Where the made-up systems bring their notices. `docs.graph.notices.post` and `docs.google.notices.post` are how they get there. */
  door: NoticeDoor
  reader(more?: Partial<SourceKeeperParts>): SourceKeeper
  /** The people of the tests, as Microsoft knows them. */
  people: Record<'olga' | 'eddie' | 'sven' | 'ada' | 'britta' | 'nils', Person>
  /** A site that the app may see, with the connection `microsoft` to it. */
  site(path?: string, name?: string): Site
  /** `microsoft` names all the sites that `site` has made. */
  connectMicrosoft(): void
  /** A shared drive with the connection `google`; everybody of the tests is no member yet. */
  drive(name?: string): { drive: Drive; users: Record<string, string>; account: ReturnType<FakeDocuments['google']['account']> }
  /** The Confluence in the cloud, or the one on machines of the company, with the connection `wiki` or `own-wiki`. */
  wiki(product?: 'cloud' | 'datacenter'): { wiki: Wiki; users: Record<string, ReturnType<Wiki['person']>>; reader: ReturnType<Wiki['person']> }
  /** The first place with these names from the top, one after the other. */
  placeOf(connection: string, ...names: string[]): Promise<string>
  /** A source of the base `help` that Ada has added, which has not been read yet. */
  add(connection: string, names: readonly string[], more?: { rights?: 'there' | 'base'; repeats?: string | null; title?: string }): Promise<SourceView>
  /** Reads every source whose time has come, and the documents that they bring. */
  round(): Promise<void>
  /** Rounds until nothing is due any more, with every notice that was sent in between. */
  settle(): Promise<void>
  ask(who: Asker, question: string): Promise<SearchedBase>
  /** The titles of the documents that somebody finds with this, sorted. */
  finds(who: Asker, question: string): Promise<string[]>
  /** The titles of the documents that somebody sees in the list of the base. */
  sees(who: Asker): Promise<string[]>
  /** The day on which each document of the base was made and the one of its last change, as the systems say them (KNW-9). */
  days(): Promise<Record<string, { made: number | null; changed: number | null }>>
  /** The files of all documents that the base has or had. */
  fileIds(): Promise<string[]>
  /** What became of the files, by the groups of the report, with the reason behind the title. */
  report(id: string, who?: Asker): Promise<Record<string, string[]>>
  source(id: string): Promise<SourceView>
}

/** What the program makes of a notice (`apps/agent-runtime/src/routes/notices.ts`), without a line in between. */
export const arrivesAt = (door: NoticeDoor): Arrives => async ({ url, headers, body }) => {
  const { origin, pathname, searchParams } = new URL(url)
  if (origin !== RUNTIME) return null
  const [asked, word] = [{ area: searchParams.get('area'), channel: searchParams.get('channel') }, searchParams.get('validationToken')]
  if (pathname === '/api/v1/notices/sharepoint' && word !== null) {
    const said = await door.answerTo(asked, word)
    return said === null ? { status: 401, type: 'application/json', body: '' } : { status: 200, type: 'text/plain; charset=utf-8', body: said }
  }
  const result = pathname === '/api/v1/notices/sharepoint' ? await door.takeMicrosoft(asked, new TextEncoder().encode(body)) : pathname === '/api/v1/notices/drive' ? await door.takeGoogle(asked, (name) => headers[name] ?? null) : null
  return result && { status: result === 'taken' ? 202 : result === 'not_proven' ? 401 : 400, type: '', body: '' }
}
/** Under which address the systems reach the program of the tests. */
export const RUNTIME = 'https://runtime.example.com'

/** `news`: the sources hear within minutes what is new (KNW-7). */
export async function thereWorld({ news = false, ...options }: Parameters<typeof basesWorld>[0] & { news?: boolean } = {}): Promise<ThereWorld> {
  // the systems have the time of the tests, so a token ends there when an hour has passed here
  let now = Date.now
  const docs = await startFakeDocuments({ port: 0, now: () => now() })
  const connections: ThereWorld['connections'] = new Map()
  const fetch: SourceKeeperParts['fetch'] = (url, init) => docs.server.ask(String(url), init as RequestInit)
  let parts: { systems: DocumentSystems; rights: SourceRights; fresh: FreshRights } | null = null
  const w = await basesWorld({
    ...options,
    asThere({ store, clock, search, isStopped, log }) {
      const systems = new DocumentSystems({ connectionOf: async (_area, name) => connections.get(name) ?? null, fetch, now: () => clock.now() })
      const rights = new SourceRights({ store, clock, systems, log })
      const fresh = new FreshRights({ store, log, isStopped }, rights)
      parts = { systems, rights, fresh }
      return { there: fresh, asks: new FreshSearch(store, search, fresh) }
    },
  })
  now = () => w.clock.now().getTime()
  const { systems, rights, fresh } = parts!
  const log = { info: (event: string, details: Record<string, string | number>) => void w.lines.push([event, details]), warn: (event: string, details: Record<string, string | number>) => void w.lines.push([event, details]) }
  const signInOf = async () => null
  const insideOf = () => ({ insideHosts: [], env: {} })
  const reader = (more: Partial<SourceKeeperParts> = {}) =>
    new SourceKeeper({
      store: w.t.store, clock: w.clock, files: w.files, insideOf, signInOf, areas: () => [AREA], isStopped: async (area) => w.stopped.has(area), onChange: () => w.keeper.ring(), fetch, log,
      documents: { systems, rights, sealer: createSealer(KEYS), ...(news && { origin: RUNTIME }) }, ...more,
    })
  const reads = reader()
  const door = new NoticeDoor({ store: w.t.store, clock: w.clock, isOn: (area) => area === AREA, ring: () => {}, log })
  const posts = [docs.graph.notices.post, docs.google.notices.post]
  for (const post of posts) post.arrives = arrivesAt(door)
  const sources = new KnowledgeSources({ store: w.t.store, clock: w.clock, insideOf, signInOf, documents: { systems, rights: fresh, ...(news && { origin: RUNTIME }) }, ring: () => {}, onChange: () => {} })
  await w.bases.make(AREA, ADA_AS_MAKER, { id: BASE, ...RULES })
  docs.graph.app({ clientId: APP, certificate: CERTIFICATE, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All'], sharePointPermissions: ['Sites.Selected'] })
  const people = Object.fromEntries(PEOPLE.map(({ id }) => [id, docs.graph.person(id, `${id}@acme.test`)])) as ThereWorld['people']
  const sites: string[] = []
  const world: ThereWorld = {
    ...w, docs, connections, systems, rights, fresh, sources, reads, door, reader, people,
    site(path = '/sites/it', name = 'IT Service') {
      const site = docs.graph.site(path, name)
      site.grant(APP, 'fullcontrol')
      sites.push(site.address)
      world.connectMicrosoft()
      return site
    },
    connectMicrosoft: () => void connections.set('microsoft', { settings: { system: 'sharepoint', tenant: docs.graph.tenantId, client_id: APP, sites: [...sites], sign_in: 'certificate' }, secret: `${CERTIFICATE}\n${CERTIFICATE_KEY}` }),
    drive(name = 'Laptops') {
      const account = docs.google.account(`reader-of-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`)
      docs.google.admin(account, { groups: true, users: true })
      const drive = docs.google.drive(name)
      drive.member(account, 'writer')
      connections.set('google', { settings: { system: 'google_drive', sign_in: 'key' }, secret: account.keyFile })
      return { drive, account, users: Object.fromEntries(PEOPLE.map(({ id }) => [id, docs.google.user(id, { domain: 'acme.test' })])) }
    },
    wiki(product = 'cloud') {
      const wiki = product === 'cloud' ? docs.cloud : docs.dataCenter
      const reader = wiki.person('Reader of the Runtime', 'runtime-reader@fabrikam.test', { username: 'runtime-reader', admin: true })
      wiki.token('made-up-token-of-the-runtime', { account: reader, ...(product === 'cloud' && { scopes: READING }) })
      const url = product === 'cloud' ? new URL(wiki.address).origin : wiki.address
      connections.set(product === 'cloud' ? 'wiki' : 'own-wiki', { settings: { system: product === 'cloud' ? 'confluence' : 'confluence_data_center', url, sign_in: 'token' }, secret: 'made-up-token-of-the-runtime' })
      return { wiki, reader, users: Object.fromEntries(PEOPLE.map(({ id }) => [id, wiki.person(id, `${id}@acme.test`, { username: id })])) }
    },
    async placeOf(connection, ...names) {
      let within: string | null = null
      for (const name of names) {
        let found: string | undefined
        for (let page: string | null = null; found === undefined; ) {
          const answer = await sources.places(AREA, ADA_AS_MAKER, BASE, { connection, within, page })
          found = answer.places.find((place) => place.name === name)?.id
          if (found === undefined && answer.next === null) throw new Error(`There is no "${name}" among ${answer.places.map((place) => place.name).join(', ')}.`)
          page = answer.next
        }
        within = found
      }
      return within!
    },
    add: async (connection, names, more = {}) => sources.addSystem(AREA, ADA_AS_MAKER, BASE, { connection, place: await world.placeOf(connection, ...names), ...more }),
    async round() {
      await reads.round(AREA, new AbortController().signal)
      await w.read()
    },
    async settle() {
      for (let times = 0; times < 20; times++) {
        for (const post of posts) await post.settled()
        await world.round()
        const now = w.clock.now()
        const isDue = await w.t.store.inArea(AREA, async (tx) => Object.values(await newsIsDue(tx, now)).includes(true) || (await listSources(tx, BASE)).some(({ nextAt }) => nextAt !== null && nextAt <= now))
        if (!isDue) return
      }
      throw new Error('There is always something due.')
    },
    ask: (who, question) => w.searching.search(AREA, who, BASE, { question, by: 'words' }),
    finds: async (who, question) => [...new Set((await world.ask(who, question)).parts.map(({ document }) => document.title))].toSorted(),
    async days() {
      const { documents } = await w.bases.documents(AREA, OLGA, BASE, { limit: 200 })
      const time = (at: string | null | undefined): number | null => (at ? Date.parse(at) : null)
      return Object.fromEntries(documents.map(({ title, about }) => [title, { made: time(about.madeAt), changed: time(about.changedAt) }]))
    },
    fileIds: async () => ((await w.sql`select distinct about->>'file' as id from search_documents where area_id = ${AREA} and about->>'file' is not null`) as Array<{ id: string }>).map(({ id }) => id),
    async sees(who) {
      const all: string[] = []
      for (let after: string | null = null; ; ) {
        const { documents, next } = await w.bases.documents(AREA, who, BASE, { after, limit: 200 })
        all.push(...documents.map(({ title }) => title))
        if (next === null) return all.toSorted()
        after = next
      }
    },
    async report(id, who = OLGA) {
      const found: Record<string, string[]> = {}
      for (let after: string | null = null; ; ) {
        const { pages, next } = await sources.report(AREA, who, BASE, id, { after, limit: 200 })
        for (const { group, title, address, why } of pages) (found[group] ??= []).push((title ?? address) + (why === null ? '' : ` ${why}`))
        // the order is the one in which the system has named them
        if (next === null) return Object.fromEntries(Object.entries(found).map(([group, titles]) => [group, titles.toSorted()]))
        after = next
      }
    },
    source: (id) => sources.get(AREA, OLGA, BASE, id),
    async drop() {
      await docs.server.stop()
      await w.drop()
    },
  }
  return world
}
const ADA_AS_MAKER = { kind: 'person', id: 'ada', roles: new Set(['administrator']) } as const satisfies Asker
/** What somebody is here, as the documents of a base name them. */
export const namesOf = readerOf
