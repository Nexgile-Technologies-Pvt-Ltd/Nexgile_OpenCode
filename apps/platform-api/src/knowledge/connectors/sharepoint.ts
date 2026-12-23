/**
 * SharePoint Online and OneDrive for work through Microsoft Graph (SRC-3, #897): the connector of sources of the kind
 * `sharepoint`, over a connection of the same kind (SRC-2). A source is one document library, or one folder of it.
 *
 * - **What is there and what changed** is the library's `delta`, in pages of `PAGE_SIZE`. Microsoft documents it for the
 *   whole library only, so a source of one folder reads the library's list too, and the sync drops what is outside. The
 *   list names a file by the id of its folder, and a folder that was renamed or moved without the files in it; both are
 *   the sync's to work out (sync-tree.ts). The marker is the address Graph gave for the next page or the next time.
 * - **Which version is read**: in a library with drafts the last published one, `4.0` while `4.3` is worked on. A file
 *   that was never published is `not_published`. Without drafts, every version is a published one.
 * - **The version we keep** is the hash of the file's content, so a renamed file is not read again; without one the ETag.
 *   For a file with a newer draft it is the number of its published version.
 * - **Never read**: a notebook of OneNote (a package, not a file), a shortcut to another library. Both are named with the
 *   reason, as every file of a type we do not read.
 * - **Errors**: 429 and 503 with `Retry-After` wait as long as Microsoft asks; 410 starts the listing again. A refused
 *   sign-in is written on the connection. A 403 makes the connection look at its sites once more, so that its page names the
 *   closed one; when the site is still open, the 403 is about one file, which is then `blocked`.
 *
 * Everything an answer says is a value from outside: checked for its type here, cleaned by the sync. Nothing here logs.
 */
import { knowledgeTypeOfName } from '@nexgile/platform-client/schemas/specs-knowledge'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { ConnectionProblem, GRAPH_HOST, type StoredPlace } from '../connections/kinds.ts'
import { lookAgain, noteConnection, openConnection, type ConnectionDeps } from '../connections/service.ts'
import type { ConnectionSession } from '../connections/session.ts'
import {
  ConnectorError,
  type CallOptions,
  type ChosenPlace,
  type ConnectorConnection,
  type ConnectorPlace,
  type ConnectorPlaces,
  type KnowledgeConnector,
  type SourceChange,
  type SourceFile,
  type SourceItem,
  type SourceReader,
  type SyncedSource,
} from './connector.ts'
import { sharePointVersions } from './versions.ts'

export const SHAREPOINT = 'sharepoint'
const GRAPH = `https://${GRAPH_HOST}/v1.0`
const PAGE_SIZE = 200
/** A page of a large library takes Microsoft its time; the sync gives a page two minutes. */
const PAGE_TIMEOUT_MS = 90_000
const CALL_TIMEOUT_MS = 30_000
/** Pages of a folder's children read for one page of folders to choose from: files are between them. */
const CHILD_PAGES = 5
const LISTED = 'id,name,size,webUrl,eTag,file,folder,package,remoteItem,root,deleted,parentReference,publication,lastModifiedDateTime,lastModifiedBy'
const READ = 'id,name,size,eTag,file,publication,lastModifiedDateTime,lastModifiedBy,@microsoft.graph.downloadUrl'
const ONENOTE = 'application/msonenote'

type Json = Record<string, unknown>
const record = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {})
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(record) : [])
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null)
const part = (value: string) => encodeURIComponent(value)

/** What `knowledge_sources.place` keeps of a chosen library or folder. */
export interface SharePointPlace {
  siteId: string
  driveId: string
  /** The library's top folder: whatever is in no other folder is in this one. */
  rootId: string
}

function placeOf(value: unknown): SharePointPlace | null {
  const { siteId, driveId, rootId } = record(value)
  return text(siteId) && text(driveId) && text(rootId) ? { siteId: siteId as string, driveId: driveId as string, rootId: rootId as string } : null
}

// ── what an answer says of a file ────────────────────────────────────────────

/** Which version of a file people outside its draft see. */
export type Published = { state: 'current' } | { state: 'earlier'; version: string } | { state: 'never' }

/** From the `publication` facet: a version's number is `major.minor`, and a published one has no minor. Without one there are no drafts. */
export function publishedOf(item: Json): Published {
  const [, major, minor] = /^(\d+)\.(\d+)$/.exec(String(record(item.publication).versionId ?? '')) ?? []
  if (major === undefined || Number(minor) === 0) return { state: 'current' }
  return Number(major) === 0 ? { state: 'never' } : { state: 'earlier', version: `${major}.0` }
}

const moment = (value: unknown): Date | null => {
  const at = typeof value === 'string' ? new Date(value) : null
  return at && !Number.isNaN(at.getTime()) ? at : null
}
const changedBy = (item: Json): string | null => text(record(record(item.lastModifiedBy).user).displayName) ?? text(record(record(item.lastModifiedBy).application).displayName)

function versionOf(item: Json, published: Published): string | null {
  if (published.state === 'earlier') return `published:${published.version}`
  const hash = text(record(record(item.file).hashes).quickXorHash)
  return hash ? `content:${hash}` : text(item.eTag)
}

/** The lines of one item of a library's list: none for one that says nothing we know. */
export function linesOf(item: Json): SourceChange[] {
  const externalId = text(item.id)
  if (!externalId) return []
  if (item.deleted !== undefined) return [{ externalId, gone: true }]
  const parentId = text(record(item.parentReference).id)
  const name = text(item.name) ?? '-'
  if (item.root !== undefined) return [{ externalId, folder: true, name, parentId: null }]
  if (item.folder !== undefined && item.package === undefined) return [{ externalId, folder: true, name, parentId }]
  const published = publishedOf(item)
  const size = typeof item.size === 'number' ? item.size : null
  const original: SourceItem = {
    externalId,
    name,
    ...(parentId ? { parentId } : {}),
    url: text(item.webUrl),
    version: versionOf(item, published),
    modifiedAt: moment(item.lastModifiedDateTime),
    modifiedBy: changedBy(item),
    contentType: item.package === undefined ? (knowledgeTypeOfName(name) ?? text(record(item.file).mimeType) ?? 'application/octet-stream') : ONENOTE,
    // the size is the draft's, and so may be larger or smaller than what is read
    sizeBytes: published.state === 'current' ? size : null,
  }
  if (item.file !== undefined && item.package === undefined) return [published.state === 'never' ? { ...original, leftOut: 'not_published' } : original]
  // A notebook has its sections in it, which the list names too: it is a folder to them
  return [...(item.package === undefined ? [] : [{ externalId, folder: true as const, name, parentId }]), { ...original, leftOut: 'unsupported_type' }]
}

// ── the places to choose from ────────────────────────────────────────────────

/** `site/<site>`, `library/<site>/<library>` or `folder/<site>/<library>/<folder>`, each part encoded. */
type PlaceId = { kind: 'site'; siteId: string } | { kind: 'library'; siteId: string; driveId: string } | { kind: 'folder'; siteId: string; driveId: string; folderId: string }

const placeIdOf = (kind: ConnectorPlace['kind'], ...parts: string[]): string => [kind, ...parts.map(part)].join('/')

function readPlaceId(id: string): PlaceId | null {
  try {
    const [kind, siteId, driveId, folderId, more] = id.split('/').map(decodeURIComponent)
    if (!siteId || more !== undefined) return null
    if (kind === 'site' && driveId === undefined) return { kind, siteId }
    if (kind === 'library' && driveId && folderId === undefined) return { kind, siteId, driveId }
    return kind === 'folder' && driveId && folderId ? { kind, siteId, driveId, folderId } : null
  } catch {
    return null
  }
}

/** The names of an item's folders and its own, from `parentReference.path` (`/drives/<id>/root:/HR/Pay`). */
function namesOf(item: Json): string[] {
  const above = /\/root:(.*)$/.exec(text(record(item.parentReference).path) ?? '')?.[1] ?? ''
  const decoded = (name: string) => {
    try {
      return decodeURIComponent(name)
    } catch {
      return name
    }
  }
  return [...above.split('/').filter(Boolean).map(decoded), text(item.name) ?? '-']
}

// ── calls ────────────────────────────────────────────────────────────────────

/** A connection's problem as the sync knows it: to wait, to try again, or that we may not read. */
function connectorError(problem: ConnectionProblem): ConnectorError {
  if (problem.code === 'too_many_requests') return new ConnectorError('throttled', { retryAfter: problem.detail ?? null })
  if (problem.code === 'unreachable' || problem.code.startsWith('address_')) return new ConnectorError('unavailable')
  return new ConnectorError('unauthorized')
}

/** The calls of one job, or of one request of a person, through a connection. */
class Library {
  private looking: Promise<StoredPlace[] | null> | null = null

  private constructor(
    private readonly deps: ConnectionDeps,
    private readonly connection: ConnectorConnection,
    private readonly session: ConnectionSession,
  ) {}

  static async open(deps: ConnectionDeps, connection: ConnectorConnection, signal: AbortSignal): Promise<Library> {
    try {
      return new Library(deps, connection, await openConnection(deps, connection.orgId, connection.connectionId, signal))
    } catch (err) {
      if (!(err instanceof ConnectionProblem)) throw err
      if (err.code === 'credential_expired') await noteConnection(deps, connection.orgId, connection.connectionId, err.code)
      throw connectorError(err)
    }
  }

  get places(): readonly StoredPlace[] {
    return this.session.config.places
  }

  /** The chosen site, or nothing when the connection has it no more. */
  site(siteId: string): StoredPlace | undefined {
    return this.places.find((p) => p.id?.toLowerCase() === siteId.toLowerCase())
  }

  /** `about`: what a 403 or a 404 is about, the library or one file of it. */
  async get(address: string, about: { siteId: string; one?: boolean }, signal: AbortSignal, timeoutMs = CALL_TIMEOUT_MS): Promise<Json> {
    const res = await this.call(() => this.session.request(address, { signal, timeoutMs }))
    await this.refuse(res.status, about)
    return this.json(res)
  }

  async download(address: string, about: { siteId: string }, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    // Graph's own addresses are signed, and lead to one on the site's host that carries its right
    const res = await this.call(() => this.session.download(address, { signal, timeoutMs: CALL_TIMEOUT_MS, maxRedirects: 2, unsigned: !address.startsWith('/'), headers: { accept: '*/*' } }))
    if (res.status === 200) return res.body
    await res.body.cancel().catch(() => undefined)
    await this.refuse(res.status, { ...about, one: true })
    throw new ConnectorError('unavailable')
  }

  /** The connection works: said once, and the sites are looked at when it was thought to be closed. */
  async works(siteId: string): Promise<void> {
    if (this.site(siteId)?.access === 'read') await noteConnection(this.deps, this.connection.orgId, this.connection.connectionId, null)
    else await this.look()
  }

  private look(): Promise<StoredPlace[] | null> {
    this.looking ??= lookAgain(this.deps, this.connection.orgId, this.connection.connectionId)
    return this.looking
  }

  private async call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (err) {
      if (!(err instanceof ConnectionProblem)) throw err
      const error = connectorError(err)
      if (error.code === 'unauthorized') await noteConnection(this.deps, this.connection.orgId, this.connection.connectionId, err.code)
      throw error
    }
  }

  private async refuse(status: number, about: { siteId: string; one?: boolean }): Promise<void> {
    if (status === 200) return
    if (status === 401 || status === 403) {
      const open = (await this.look())?.find((p) => p.id?.toLowerCase() === about.siteId.toLowerCase())?.access === 'read'
      throw new ConnectorError(open && about.one ? 'blocked' : 'unauthorized')
    }
    if (status === 404) throw new ConnectorError(about.one ? 'not_found' : 'place_gone')
    if (status === 410) throw new ConnectorError('marker_expired')
    throw new ConnectorError('unavailable')
  }

  private json(res: SafeResponse): Json {
    try {
      return record(res.json())
    } catch {
      throw new ConnectorError('unavailable')
    }
  }
}

// ── the connector ────────────────────────────────────────────────────────────

export class SharePointConnector implements KnowledgeConnector {
  readonly kind = SHAREPOINT
  readonly listsVersions = true

  constructor(private readonly deps: ConnectionDeps) {}

  async open(source: SyncedSource, { signal }: CallOptions): Promise<SourceReader> {
    const row = await this.deps.db.withOrg(
      source.orgId,
      async (tx) => {
        const [found] = await tx.named('knowledge.sharepoint.source')<{ connectionId: string | null; place: unknown }>`
          select connection_id as "connectionId", place from knowledge_sources where id = ${source.sourceId} and org_id = ${source.orgId}`
        return found
      },
      { name: 'knowledge.sharepoint.source' },
    )
    const place = placeOf(row?.place)
    if (!row?.connectionId || !place) throw new ConnectorError('unauthorized')
    const library = await Library.open(this.deps, { orgId: source.orgId, connectionId: row.connectionId }, signal)
    // Whoever takes a site from the connection ends the reading of it, whatever the app may still open
    if (!library.site(place.siteId)) throw new ConnectorError('unauthorized')
    return this.reader(library, place)
  }

  private reader(library: Library, { siteId, driveId, rootId }: SharePointPlace): SourceReader {
    const drive = `/drives/${part(driveId)}`
    const itemAt = (id: string) => `${drive}/items/${part(id)}`
    let worked = false
    return {
      async changes(marker, { signal }) {
        if (marker !== null && !marker.startsWith(`${GRAPH}/`)) throw new ConnectorError('marker_expired')
        const page = await library.get(marker ?? `${drive}/root/delta?$select=${LISTED}&$top=${PAGE_SIZE}`, { siteId }, signal, PAGE_TIMEOUT_MS)
        const more = text(page['@odata.nextLink'])
        const next = more ?? text(page['@odata.deltaLink'])
        if (!next?.startsWith(`${GRAPH}/`)) throw new ConnectorError('unavailable')
        if (!worked) await library.works(siteId)
        worked = true
        const items = list(page.value).flatMap(linesOf)
        // The list has the top folder in it; that it does is not promised
        if (marker === null) items.unshift({ externalId: rootId, folder: true, name: '-', parentId: null })
        return { items, marker: next, more: more !== null }
      },

      async read(item, { signal }): Promise<SourceFile> {
        const found = await library.get(`${itemAt(item.externalId)}?$select=${READ}`, { siteId, one: true }, signal)
        if (found.file === undefined) throw new ConnectorError('unsupported_type')
        const published = publishedOf(found)
        const version = versionOf(found, published)
        if (published.state === 'never') throw new ConnectorError('not_published')
        if (published.state === 'current') {
          const body = await library.download(text(found['@microsoft.graph.downloadUrl']) ?? `${itemAt(item.externalId)}/content`, { siteId }, signal)
          return { body, version, modifiedAt: moment(found.lastModifiedDateTime), modifiedBy: changedBy(found) }
        }
        const versions = await sharePointVersions((address) => library.get(address, { siteId, one: true }, signal), driveId, item.externalId)
        const last = versions.find((v) => v.label === published.version)
        // A library that keeps few versions may have let the published one go
        if (!last) throw new ConnectorError('not_published')
        return { body: await library.download(`${itemAt(item.externalId)}/versions/${part(last.label)}/content`, { siteId }, signal), version, modifiedAt: last.madeAt, modifiedBy: last.by }
      },

      versions: (item, { signal }) => sharePointVersions((address) => library.get(address, { siteId, one: true }, signal), driveId, item.externalId),
    }
  }

  async places(connection: ConnectorConnection, within: string | null, page: string | null, { signal }: CallOptions): Promise<ConnectorPlaces> {
    const library = await Library.open(this.deps, connection, signal)
    if (within === null) {
      return {
        places: library.places.map((p) => ({ id: placeIdOf('site', p.id ?? p.ref), kind: 'site', name: p.name ?? p.ref, url: p.ref, access: p.access === 'read' && p.id ? 'read' : 'none', canChoose: false, canOpen: p.access === 'read' && p.id !== null })),
        next: null,
      }
    }
    const at = await this.placeAt(library, within, signal)
    const { siteId } = at
    if (at.kind === 'site') {
      const { items, next } = await this.pageOf(library, siteId, `/sites/${part(siteId)}/drives`, '$select=id,name,webUrl', page, signal)
      return { places: items.flatMap((d) => (text(d.id) ? [{ id: placeIdOf('library', siteId, d.id as string), kind: 'library' as const, name: text(d.name) ?? '-', url: text(d.webUrl), access: 'read' as const, canChoose: true, canOpen: true }] : [])), next }
    }
    const { driveId } = at
    const folder = at.kind === 'folder' ? `/items/${part(at.folderId)}` : '/root'
    const places: ConnectorPlace[] = []
    let next = page
    // a page of files alone has nothing to choose: some more are read before the person is asked to
    for (let i = 0; i < CHILD_PAGES && (i === 0 || (places.length === 0 && next !== null)); i++) {
      const got = await this.pageOf(library, siteId, `/drives/${part(driveId)}${folder}/children`, `$select=id,name,webUrl,folder,package&$top=${PAGE_SIZE}`, next, signal)
      for (const item of got.items) {
        const id = text(item.id)
        if (id && item.folder !== undefined && item.package === undefined) places.push({ id: placeIdOf('folder', siteId, driveId, id), kind: 'folder', name: text(item.name) ?? '-', url: text(item.webUrl), access: 'read', canChoose: true, canOpen: true })
      }
      next = got.next
    }
    return { places, next }
  }

  async choose(connection: ConnectorConnection, id: string, { signal }: CallOptions): Promise<ChosenPlace> {
    const library = await Library.open(this.deps, connection, signal)
    const at = await this.placeAt(library, id, signal)
    if (at.kind === 'site') throw new ConnectorError('not_found')
    const { siteId, driveId } = at
    const about = { siteId, one: true }
    const rootId = text((await library.get(`/drives/${part(driveId)}/root?$select=id`, about, signal)).id)
    if (!rootId) throw new ConnectorError('unavailable')
    const place: SharePointPlace = { siteId, driveId, rootId }
    const top = [library.site(siteId)!.name ?? library.site(siteId)!.ref, at.libraryName]
    if (at.kind === 'library' || at.folderId === rootId) return { place: { ...place }, topFolder: null, names: top, url: at.libraryUrl }
    const folder = await library.get(`/drives/${part(driveId)}/items/${part(at.folderId)}?$select=id,name,webUrl,folder,package,parentReference`, about, signal)
    if (folder.folder === undefined || folder.package !== undefined || !text(folder.id)) throw new ConnectorError('not_found')
    return { place: { ...place }, topFolder: folder.id as string, names: [...top, ...namesOf(folder)], url: text(folder.webUrl) }
  }

  /**
   * The place an id from a browser names, when it is one of the connection's: its site is a chosen one that we may read,
   * and its library is one of that site's. An app with the right to every site could read any library otherwise.
   */
  private async placeAt(library: Library, id: string, signal: AbortSignal): Promise<{ kind: 'site'; siteId: string } | ((PlaceId & { kind: 'library' | 'folder' }) & { libraryName: string; libraryUrl: string | null })> {
    const at = readPlaceId(id)
    const site = at && library.site(at.siteId)
    if (!at || !site) throw new ConnectorError('not_found')
    if (site.access !== 'read') throw new ConnectorError('unauthorized')
    if (at.kind === 'site') return at
    for (let page: string | null = null, first = true; first || page !== null; first = false) {
      const { items, next } = await this.pageOf(library, at.siteId, `/sites/${part(at.siteId)}/drives`, '$select=id,name,webUrl', page, signal)
      const found = items.find((d) => d.id === at.driveId)
      if (found) return { ...at, libraryName: text(found.name) ?? '-', libraryUrl: text(found.webUrl) }
      page = next
    }
    throw new ConnectorError('not_found')
  }

  /**
   * One page of a list. `page` is what `next` was before: it went through a browser, so only its query is taken, and the
   * path is ours.
   */
  private async pageOf(library: Library, siteId: string, path: string, query: string, page: string | null, signal: AbortSignal): Promise<{ items: Json[]; next: string | null }> {
    const answer = await library.get(`${path}?${page ?? query}`, { siteId, one: true }, signal)
    const link = text(answer['@odata.nextLink'])
    return { items: list(answer.value), next: link ? new URL(link).search.slice(1) : null }
  }
}
