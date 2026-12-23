/**
 * SRC-6.3, SRC-7, SRC-12: the made-up Microsoft, Google and Confluence (`test/fakes/`) for tests that ask who may read an original:
 * asked over HTTP, through a real session, with nothing stored. `graph` and `wiki` may be replaced by others at any time.
 */
import { KNOWLEDGE_CONNECTION_RIGHTS, type KnowledgeConnectionKind } from '@nexgile/platform-client'
import { FAKE_DOCUMENT_HOSTS } from '../../src/knowledge/connections/development.ts'
import { serviceAccountOf, type ConnectionConfig, type ConnectionCredential } from '../../src/knowledge/connections/kinds.ts'
import { openSession } from '../../src/knowledge/connections/session.ts'
import { ConfluenceReaders } from '../../src/knowledge/connectors/confluence-readers.ts'
import { connectionReader, type ConnectionReader } from '../../src/knowledge/connectors/connection-reader.ts'
import { ConnectorError } from '../../src/knowledge/connectors/connector.ts'
import { driveReaderCalls, GoogleDriveReaders } from '../../src/knowledge/connectors/google-drive-readers.ts'
import type { ReadersFound, SourcePrincipal } from '../../src/knowledge/connectors/readers.ts'
import { libraryPlaces, permissionCalls, SharePointReaders, type PermissionCalls, type PermissionPlaces } from '../../src/knowledge/connectors/sharepoint-readers.ts'
import { madeUpCertificate } from '../fakes/certificate.ts'
import { createFakeConfluence, type ConfluenceSpace, type FakeConfluence } from '../fakes/fake-confluence.ts'
import { createFakeGoogle, type FakeGoogle, type FakeServiceAccount, type FakeSharedDrive } from '../fakes/fake-google-drive.ts'
import { createFakeGraph, type FakeGraph, type FakeLibrary, type FakeSite } from '../fakes/fake-graph.ts'
import { createFakeNetwork } from '../fakes/fake-network.ts'
import { serveSources, type SourceServer } from '../fakes/source-server.ts'

export const READERS_APP = '7c1d5f0e-0000-4000-a000-0000000000aa'
const { certificate, privateKey } = madeUpCertificate()
export const READERS_CERTIFICATE = certificate
/** What a token of Confluence Cloud needs for reading and for who may read. */
export const CONFLUENCE_READER_SCOPES = [...KNOWLEDGE_CONNECTION_RIGHTS.confluence_cloud, 'read:space.permission:confluence', 'read:group:confluence', 'read:user:confluence']

export interface ReadersWorld {
  graph: FakeGraph
  wiki: FakeConfluence
  google: FakeGoogle
  readonly server: SourceServer
  /** The problems that a connection was marked with. */
  readonly noted: Array<string | null>
  clock: number
  /** A site with a library with one file, and an app that is shown everything of it; `permissions`: more rights of the app. */
  sharePoint(permissions?: readonly string[]): { site: FakeSite; library: FakeLibrary; id: string }
  sharePointReaders(at: { site: FakeSite; library: FakeLibrary }, credential?: ConnectionCredential, places?: (calls: PermissionCalls) => PermissionPlaces): Promise<SharePointReaders>
  confluenceReaders(space: ConfluenceSpace, credential?: ConnectionCredential): Promise<ConfluenceReaders>
  /** A new company with a shared drive with one file, and a service account that is told who may open it and who is in a group. */
  googleDrive(may?: { users?: boolean }): { drive: FakeSharedDrive; account: FakeServiceAccount; id: string }
  googleReaders(account: FakeServiceAccount): Promise<GoogleDriveReaders>
  /** Forgets faults, what was asked and what was noted. */
  clean(): void
  stop(): Promise<void>
}

export async function openReadersWorld(): Promise<ReadersWorld> {
  const net = createFakeNetwork()
  let n = 0
  const now = () => world.clock
  const fake = (of: () => FakeGraph | FakeConfluence | FakeGoogle) => ({ answersFor: (h: string) => of().answersFor(h), handle: (r: never) => of().handle(r), failure: (s: number, r: never) => of().failure(s, r) })
  const server = await serveSources([fake(() => world.graph), fake(() => world.wiki), fake(() => world.google)] as never, { now })
  for (const host of FAKE_DOCUMENT_HOSTS) net.route(host, { addresses: ['93.184.215.14'], port: server.port })
  const open = (kind: KnowledgeConnectionKind, config: ConnectionConfig, credential: ConnectionCredential): Promise<ConnectionReader> =>
    connectionReader(
      async () => openSession(kind, config, credential, { version: '1', now, rules: { resolve: net.resolve, fetch: net.fetch } }),
      async (problem) => void world.noted.push(problem),
      kind,
    )
  const world: ReadersWorld = {
    clock: Date.parse('2026-12-23T08:00:00Z'),
    graph: createFakeGraph({ now }),
    wiki: createFakeConfluence({ now }),
    google: createFakeGoogle({ now }),
    server,
    noted: [],
    sharePoint(permissions = []) {
      world.graph = createFakeGraph({ now })
      world.graph.app({ clientId: READERS_APP, secret: 'made-up-secret', certificate, permissions: ['Sites.Selected', 'GroupMember.ReadBasic.All', 'User.ReadBasic.All', ...permissions], sharePointPermissions: ['Sites.Selected'] })
      const site = world.graph.site(`/sites/handbook-${++n}`, 'Handbook')
      site.grant(READERS_APP, 'fullcontrol')
      const library = site.library('Documents')
      return { site, library, id: library.addFile('HR/Pay.docx', 'v1') }
    },
    async sharePointReaders({ site, library }, credential = { certificate, privateKey }, places = () => libraryPlaces(library.id)) {
      const config: ConnectionConfig = { tenant: world.graph.tenantName, clientId: READERS_APP, credential: 'secret' in credential ? 'secret' : 'certificate', places: [{ ref: site.address, id: site.id, name: 'Handbook', access: 'read', writable: false }] }
      const connection = await open('sharepoint', config, credential)
      const get = async (address: string, signal: AbortSignal) => {
        const res = await connection.request(address, { signal })
        if (res.status === 403) throw new ConnectorError('blocked')
        if (res.status === 404) throw new ConnectorError('not_found')
        return res.json() as Record<string, unknown>
      }
      const calls = permissionCalls(connection, site.address, get, now)
      return new SharePointReaders(calls, places(calls))
    },
    async confluenceReaders(space, credential = { token: 't' }) {
      const cloud = world.wiki.product === 'cloud'
      return new ConfluenceReaders(cloud, await open(cloud ? 'confluence_cloud' : 'confluence_datacenter', { address: world.wiki.address, credential: 'token', places: [] }, credential), { id: space.id, key: space.key }, now)
    },
    googleDrive({ users = false } = {}) {
      world.google = createFakeGoogle({ now })
      const account = world.google.account('reader')
      world.google.admin(account, { groups: true, users })
      const drive = world.google.drive('Handbook')
      drive.member(account, 'writer')
      return { drive, account, id: drive.addFile('HR/Pay.docx', 'v1') }
    },
    async googleReaders(account) {
      const connection = await open('google_drive', { credential: 'key', places: [] }, serviceAccountOf(account.keyFile))
      const get = async (path: string, signal: AbortSignal) => {
        const res = await connection.request(path, { signal })
        if (res.status === 403) throw new ConnectorError('blocked')
        if (res.status === 404) throw new ConnectorError('not_found')
        return res.json() as Record<string, unknown>
      }
      return new GoogleDriveReaders(driveReaderCalls(connection, get, now))
    },
    clean() {
      server.clearFaults()
      server.forget()
      world.noted.length = 0
    },
    stop: () => server.stop(),
  }
  return world
}

export const askFor = (externalId: string, attachedTo: string | null = null) => ({ externalId, attachedTo })
export const soon = () => AbortSignal.timeout(20_000)

/** The people of each layer by their address, with those of the groups in it, as the database works it out; `everyone`: whoever sees the place. */
export function whoReads(found: ReadersFound, id: string): string[][] | string {
  const file = found.files.get(id)
  if (!file) return `not read: ${found.stopped?.code}`
  if ('reason' in file) return file.reason
  const people = (p: SourcePrincipal, above: readonly string[] = []): string[] =>
    p.kind === 'everyone' ? ['everyone'] : p.kind === 'person' ? [p.address ?? p.signIn ?? '-'] : above.includes(p.externalId) ? [] : (found.groups.get(p.externalId)?.members ?? []).flatMap((m) => people(m, [...above, p.externalId]))
  return file.layers.map((layer) => [...new Set(layer.flatMap((p) => people(p)))].sort())
}
