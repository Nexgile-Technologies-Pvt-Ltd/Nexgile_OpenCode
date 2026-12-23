/**
 * What the tests of the SharePoint connector share (SRC-3): sync-world.ts with a made-up Microsoft beside it
 * (`test/fakes/fake-graph.ts`), a connection to it as SRC-2 stores one, and sources that were chosen as a person chooses
 * them. The names are live bindings, set by `openGraphWorld` in `beforeAll` and `freshGraph` in `beforeEach`.
 */
import { createFakeGraph, type FakeGraph, type FakeLibrary, type FakeSite } from '../../../test/fakes/fake-graph.ts'
import { createFakeNetwork, type FakeNetwork } from '../../../test/fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../../../test/fakes/source-server.ts'
import { FAKE_DOCUMENT_HOSTS } from '../connections/development.ts'
import { createConnection, type ConnectionDeps } from '../connections/service.ts'
import { ConnectorRegistry } from '../connectors/connector.ts'
import { SharePointConnector, type SharePointPlace } from '../connectors/sharepoint.ts'
import type { SyncDeps } from '../sync.ts'
import type { SourceFilters } from '../sync-rules.ts'
import { A, connected, depsWith, log, openSyncWorld, P, w } from './sync-world.ts'

export const APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
export const SECRET = 'made-up-secret'

export let server: SourceServer
export let graph: FakeGraph
export let site: FakeSite
export let library: FakeLibrary
export let net: FakeNetwork
export let connections: ConnectionDeps
export let sharepoint: SharePointConnector
export let connectionId = ''
let n = 0

export async function openGraphWorld(slug: string): Promise<void> {
  await openSyncWorld(slug)
  server = await serveSources([{ answersFor: (h) => graph.answersFor(h), handle: (r) => graph.handle(r), failure: (s, r) => graph.failure(s, r) }], { now: () => w.clock.now })
  net = createFakeNetwork()
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  connections = { ...w.deps.knowledgeConnections, logger: log.logger, fetchRules: { resolve: net.resolve, fetch: net.fetch } }
  sharepoint = new SharePointConnector(connections)
}

export async function closeGraphWorld(): Promise<void> {
  await server?.stop()
  await w?.close()
}

const caller = () => ({ orgId: A, userId: P.admin.userId, role: 'admin' as const, source: 'person' as const })

/** A new tenant with the site Handbook and its library Documents, which the connection may read. */
export async function freshGraph(): Promise<void> {
  await w.t.admin`delete from knowledge_connections where org_id = ${A}`
  graph = createFakeGraph({ now: () => w.clock.now })
  graph.app({ clientId: APP, secret: SECRET, permissions: ['Sites.Selected'] })
  site = graph.site('/sites/handbook', 'Handbook')
  site.grant(APP, 'read')
  library = site.library('Documents')
  await connect([site])
  server.clearFaults()
  server.forget()
}

/** Connects these sites; the connection of the next sources. */
export async function connect(sites: readonly FakeSite[]): Promise<string> {
  const made = await createConnection(connections, {}, caller(), { kind: 'sharepoint', name: `SharePoint ${++n}`, tenant: graph.tenantName, clientId: APP, credential: { secret: SECRET }, places: sites.map((s) => s.address) })
  connectionId = made.id
  return connectionId
}

const signal = () => AbortSignal.timeout(20_000)
export const at = () => ({ orgId: A, connectionId })

/** All of what `places` answers, page after page. */
export async function placesIn(within: string | null): Promise<SharePointPlace[]> {
  const all: SharePointPlace[] = []
  let page: string | null = null
  do {
    const got = await sharepoint.places(at(), within, page, { signal: signal() })
    all.push(...got.places)
    page = got.next
  } while (page !== null)
  return all
}

/** Chooses a library, or the folder at `path` in it, by the names a person sees. */
export async function chosen(from: FakeLibrary, path = '') {
  const named = (places: SharePointPlace[], name: string) => {
    const place = places.find((p) => p.name === name)
    if (!place) throw new Error(`there is no ${name} to choose`)
    return place.id
  }
  let id = named(await placesIn(null), from.site.name)
  id = named(await placesIn(id), from.name)
  for (const name of path.split('/').filter(Boolean)) id = named(await placesIn(id), name)
  return sharepoint.choose(at(), id, { signal: signal() })
}

/** A source of the library, or of one folder of it. */
export async function librarySource(from: FakeLibrary = library, path = '', filters?: SourceFilters): Promise<string> {
  const { settings, topFolder } = await chosen(from, path)
  return connected({ kind: 'sharepoint', connectionId, settings, ...(topFolder ? { topFolder } : {}), ...(filters ? { filters } : {}) })
}

export function graphDeps(over: Partial<SyncDeps> = {}): SyncDeps {
  const connectors = new ConnectorRegistry()
  connectors.register(sharepoint)
  return depsWith([], { connectors, ...over })
}

export const LIST = '/root/delta'
/** The files whose bytes the site's own host gave, in order. */
export const served = () => server.seen.filter((s) => s.host !== 'graph.microsoft.com' && s.path.includes('download.aspx') && s.status === 200)
export const listed = () => server.seen.filter((s) => s.path.includes(LIST) && s.status === 200).length

export async function connection() {
  const [row] = (await w.t.admin`select state, last_error_code as problem, config->'places' as places from knowledge_connections where id = ${connectionId}`) as Array<{ state: string; problem: string | null; places: Array<{ name: string; access: string }> }>
  return { state: row!.state, problem: row!.problem, places: row!.places.map((p) => `${p.name}: ${p.access}`) }
}
