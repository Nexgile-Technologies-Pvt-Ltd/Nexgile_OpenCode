/**
 * SharePoint Online and OneDrive for work through Microsoft Graph (SRC-3, #897; for the agent Runtime KBS-8, #2001): what a source
 * reads, and the places that a person chooses one of. A source is one document library, or one folder of it; or one
 * list (`sharepoint-lists.ts`), or the pages of a site (`sharepoint-pages.ts`), which SRC-14 added.
 *
 * - **What is there and what changed** is the library's `delta`, in pages of `PAGE_SIZE`. Microsoft documents it for the
 *   whole library only, so a source of one folder reads the library's list too, and the product drops what is outside. The
 *   list names a file by the id of its folder, and a folder that was renamed or moved without the files in it; both are
 *   the product's to work out. The marker is the address Graph gave for the next page or the next time.
 * - **Which version is read**: in a library with drafts the last published one, `4.0` while `4.3` is worked on. A file
 *   that was never published is `not_published`. Without drafts, every version is a published one.
 * - **The version we keep** is the hash of the file's content, so a renamed file is not read again; without one the ETag.
 *   For a file with a newer draft it is the number of its published version.
 * - **The sensitivity label** (SRC-15) is a column of the library's list, by its name: `_DisplayName`.
 * - **Never read**: a notebook of OneNote (a package, not a file), a shortcut to another library. Both are named with the
 *   reason, as every file of a type we do not read.
 * - **Errors**: 429 and 503 with `Retry-After` wait as long as Microsoft asks; 410 starts the listing again. A refused
 *   sign-in is written on the connection. A 403 makes the connection look at its sites once more, so that its page names the
 *   closed one; when the site is still open, the 403 is about one file, which is then `blocked`.
 * - **A file that is gone** (`whyGone`, TRC-3): a folder that is closed to us leaves the list like a deleted one. So the file
 *   is asked for: 404 is deleted, 403 is closed, and one that answers is in a folder that was not chosen.
 * - **Who may read a file** (SRC-6.3): sharepoint-readers.ts.
 *
 * Everything an answer says is a value from outside: checked for its type here, cleaned by the product. Nothing here logs.
 */
import { listOf, momentOf, recordOf, textOf, type ConnectionReader, type Json } from './calls.ts'
import { ConnectorError, type CallOptions, type SourceChange, type SourceFile, type SourceItem, type SourceLabel, type SourceOwner, type SourceReader } from './connector.ts'
import { dayOfColumn, type SourceDays } from './days.ts'
import { typeOfName } from './file-names.ts'
import { GRAPH, PAGE_TIMEOUT_MS, part, wentWhere, type GraphCalls } from './graph-calls.ts'
import type { ChosenPlace, FolderPlace, FolderPlaces, PlaceRules, PlacesOfSystem, SystemHost } from './places.ts'
import type { SystemPlace } from './session.ts'
import { chosenList, countLists, LIST, listPlaces, listReader, listSettingsOf } from './sharepoint-lists.ts'
import { countPages, pagePlaces, pagesReader, pagesSettingsOf } from './sharepoint-pages.ts'
import { libraryPlaces, permissionCalls, SharePointReaders, type PermissionCalls, type PermissionPlaces } from './sharepoint-readers.ts'
import { sharePointVersions } from './versions.ts'

export const SHAREPOINT = 'sharepoint'
const PAGE_SIZE = 200
/** Pages of a folder's children read for one page of folders to choose from: files are between them. */
const CHILD_PAGES = 5
const LISTED = 'id,name,size,webUrl,eTag,file,folder,package,remoteItem,root,deleted,parentReference,publication,lastModifiedDateTime,lastModifiedBy'
const READ = 'id,name,size,eTag,file,publication,createdDateTime,lastModifiedDateTime,lastModifiedBy,@microsoft.graph.downloadUrl'
/** REG-3: the approval state is a column of the library's list. Graph's guide names no such field: what refuses it is asked without. */
const APPROVAL_FIELD = '_ModerationStatus'
/** SRC-15: the column Sensitivity of a library, which has the name of the file's label. Graph's guide names no such field either. */
const LABEL_FIELD = '_DisplayName'
const withFields = (fields: readonly string[]) => `&$expand=listItem($expand=fields($select=${fields.join(',')}))`
/**
 * SharePoint's own numbers for it (SPModerationStatusType). A file in a library where nobody approves anything has the same
 * number as an approved one, so the word says both, and means nothing until an Admin says what it does.
 */
const APPROVAL_STATES = ['Approved, or needs no approval', 'Rejected', 'Pending', 'Draft', 'Scheduled'] as const
const APPROVAL_NUMBERS: ReadonlyMap<string, number> = new Map(['approved', 'rejected', 'pending', 'draft', 'scheduled'].map((word, number) => [word, number]))
const ONENOTE = 'application/msonenote'

/** What `knowledge_sources.settings` keeps of a chosen library or folder. */
export interface SharePointSettings {
  siteId: string
  driveId: string
  /** The library's top folder: whatever is in no other folder is in this one. */
  rootId: string
}

function placeOf(value: unknown): SharePointSettings | null {
  const { siteId, driveId, rootId } = recordOf(value)
  return textOf(siteId) && textOf(driveId) && textOf(rootId) ? { siteId: siteId as string, driveId: driveId as string, rootId: rootId as string } : null
}

/** The columns of a library that hold the first and the last day of a document (TRC-4). */
export interface DayColumns {
  from: string | null
  to: string | null
}

// ── what an answer says of a file ────────────────────────────────────────────

/** Which version of a file people outside its draft see. */
export type Published = { state: 'current' } | { state: 'earlier'; version: string } | { state: 'never' }

/** From the `publication` facet: a version's number is `major.minor`, and a published one has no minor. Without one there are no drafts. */
export function publishedOf(item: Json): Published {
  const [, major, minor] = /^(\d+)\.(\d+)$/.exec(String(recordOf(item.publication).versionId ?? '')) ?? []
  if (major === undefined || Number(minor) === 0) return { state: 'current' }
  return Number(major) === 0 ? { state: 'never' } : { state: 'earlier', version: `${major}.0` }
}

/**
 * The approval state of what is read, or nothing when the answer has none. Of a file with a newer draft the last published
 * version is read, which was approved whatever the draft is.
 */
export function approvalOf(item: Json, published: Published): { stateWords?: string[] } {
  const said = recordOf(recordOf(item.listItem).fields)._ModerationStatus
  const word = textOf(said)?.trim() ?? ''
  const state = APPROVAL_STATES[/^\d$/.test(word) ? Number(word) : (APPROVAL_NUMBERS.get(word.toLowerCase()) ?? -1)]
  if (!state) return {}
  return { stateWords: [published.state === 'earlier' ? APPROVAL_STATES[0] : state] }
}

/** SRC-15: the file's sensitivity label. `asked`: the answer would have it, so a file without one has no label; else nothing is said of it. */
export function labelsOf(item: Json, asked: boolean): { labels?: SourceLabel[] } {
  const { fields } = recordOf(item.listItem)
  const name = textOf(recordOf(fields)[LABEL_FIELD])?.trim()
  if (name) return { labels: [{ origin: 'microsoft', name }] }
  return asked && typeof fields === 'object' && fields !== null ? { labels: [] } : {}
}

/** TRC-4: what the columns an Admin named say of the file. Nothing when none are named, or when the answer has no columns at all. */
export function daysOf(item: Json, columns: DayColumns | null): { validity?: SourceDays } {
  const { fields } = recordOf(item.listItem)
  if (!columns || typeof fields !== 'object' || fields === null) return {}
  const said = recordOf(fields)
  return { validity: { from: columns.from ? dayOfColumn(said[columns.from]) : null, to: columns.to ? dayOfColumn(said[columns.to]) : null } }
}

/**
 * TRC-5: who owns a library: the team of its site. Its members would be a right of their own to read, so it is named and
 * they are not asked.
 */
const teamOf =
  (library: Library, drive: string): NonNullable<SourceReader['team']> =>
  async ({ signal }) => {
    const owner = recordOf((await library.tried(`${drive}?$select=owner`, signal))?.owner)
    return textOf(recordOf(owner.group).displayName) ?? textOf(recordOf(owner.user).displayName)
  }

/**
 * TRC-5: whom the column an Admin named names. A column with people holds an account's number in the site, in a field of its own
 * (`OwnerLookupId`), or several of them; the first is asked. Any other column is a text: a role, a team or a name.
 */
export function ownerOf(item: Json, column: string | null): { owner?: SourceOwner | null } {
  const { fields } = recordOf(item.listItem)
  if (!column || typeof fields !== 'object' || fields === null) return {}
  const said = recordOf(fields)
  const [first] = listOf(said[column])
  const ref = textOf(said[`${column}LookupId`]) ?? textOf(first?.LookupId)
  if (ref) return { owner: { ref, name: textOf(first?.LookupValue) } }
  const name = textOf(said[column])?.trim()
  return { owner: name ? { ref: null, name } : null }
}

const changedBy = (item: Json): string | null => textOf(recordOf(recordOf(item.lastModifiedBy).user).displayName) ?? textOf(recordOf(recordOf(item.lastModifiedBy).application).displayName)

function versionOf(item: Json, published: Published): string | null {
  if (published.state === 'earlier') return `published:${published.version}`
  const hash = textOf(recordOf(recordOf(item.file).hashes).quickXorHash)
  return hash ? `content:${hash}` : textOf(item.eTag)
}

/** The lines of one item of a library's list: none for one that says nothing we know. */
export function linesOf(item: Json, columns: DayColumns | null = null, ownerColumn: string | null = null, labelsAsked = false): SourceChange[] {
  const externalId = textOf(item.id)
  if (!externalId) return []
  if (item.deleted !== undefined) return [{ externalId, gone: true }]
  const parentId = textOf(recordOf(item.parentReference).id)
  const name = textOf(item.name) ?? '-'
  // said only when it was asked for (`SHOWS_SHARING`)
  const readers = textOf(item['@microsoft.graph.sharedChanged'])?.toLowerCase() === 'true' ? { readersChanged: true as const } : {}
  if (item.root !== undefined) return [{ externalId, folder: true, name, parentId: null, ...readers }]
  if (item.folder !== undefined && item.package === undefined) return [{ externalId, folder: true, name, parentId, ...readers }]
  const published = publishedOf(item)
  const size = typeof item.size === 'number' ? item.size : null
  const original: SourceItem = {
    externalId,
    name,
    ...(parentId ? { parentId } : {}),
    url: textOf(item.webUrl),
    version: versionOf(item, published),
    modifiedAt: momentOf(item.lastModifiedDateTime),
    modifiedBy: changedBy(item),
    ...approvalOf(item, published),
    ...daysOf(item, columns),
    ...ownerOf(item, ownerColumn),
    ...labelsOf(item, labelsAsked),
    contentType: item.package === undefined ? (typeOfName(name) ?? textOf(recordOf(item.file).mimeType) ?? 'application/octet-stream') : ONENOTE,
    // the size is the draft's, and so may be larger or smaller than what is read
    sizeBytes: published.state === 'current' ? size : null,
  }
  if (item.file !== undefined && item.package === undefined) return [published.state === 'never' ? { ...original, leftOut: 'not_published' } : original]
  // A notebook has its sections in it, which the list names too: it is a folder to them
  return [...(item.package === undefined ? [] : [{ externalId, folder: true as const, name, parentId }]), { ...original, leftOut: 'unsupported_type' }]
}

// ── the places to choose from ────────────────────────────────────────────────

/** A source is made of a library, a folder, a list or the pages of a site. */
export type SharePointPlace = FolderPlace & { kind: PlaceId['kind'] }
export interface SharePointPlaces extends FolderPlaces {
  places: SharePointPlace[]
}

/** `site/<site>`, `library/<site>/<library>`, `folder/<site>/<library>/<folder>`, `list/<site>/<list>` or `pages/<site>`, each part encoded. */
type PlaceId = { kind: 'site'; siteId: string } | { kind: 'pages'; siteId: string } | { kind: 'list'; siteId: string; listId: string } | { kind: 'library'; siteId: string; driveId: string } | { kind: 'folder'; siteId: string; driveId: string; folderId: string }

/** Where a list of a site's lists goes on, which comes after its libraries. */
const LISTS_FROM = 'lists?'
/** SharePoint's own name of the library with a site's pages. */
const PAGES_NAME = 'Site pages'

const placeIdOf = (kind: SharePointPlace['kind'], ...parts: string[]): string => [kind, ...parts.map(part)].join('/')

function readPlaceId(id: string): PlaceId | null {
  try {
    const [kind, siteId, driveId, folderId, more] = id.split('/').map(decodeURIComponent)
    if (!siteId || more !== undefined) return null
    if ((kind === 'site' || kind === 'pages') && driveId === undefined) return { kind, siteId }
    if (kind === 'list' && driveId && folderId === undefined) return { kind, siteId, listId: driveId }
    if (kind === 'library' && driveId && folderId === undefined) return { kind, siteId, driveId }
    return kind === 'folder' && driveId && folderId ? { kind, siteId, driveId, folderId } : null
  } catch {
    return null
  }
}

/** One of the connection's own sites as `places` lists it. */
export function siteOf(place: SystemPlace): SharePointPlace {
  return { id: placeIdOf('site', place.id ?? place.ref), kind: 'site', name: place.name ?? place.ref, url: place.ref, access: place.access === 'read' && place.id !== null ? 'read' : 'none' }
}

export const sharepointPlaces: PlaceRules = {
  kindOf(id) {
    const kind = readPlaceId(id)?.kind
    return kind === undefined || kind === 'site' ? null : kind
  },
  keyOf(settings, topFolder) {
    const { siteId, driveId, listId, pages } = recordOf(settings)
    return JSON.stringify([siteId, driveId, topFolder, listId, pages])
  },
  hasFiles: (settings) => placeOf(settings) !== null,
  listedFolderOf(placeId, settings) {
    const [at, chosen] = [readPlaceId(placeId), placeOf(settings)]
    return at?.kind === 'folder' && chosen && at.siteId === chosen.siteId && at.driveId === chosen.driveId ? at.folderId : null
  },
  folderPlaceOf(listedId, settings) {
    const chosen = placeOf(settings)
    return chosen && placeIdOf('folder', chosen.siteId, chosen.driveId, listedId)
  },
}

/** The names of an item's folders and its own, from `parentReference.path` (`/drives/<id>/root:/HR/Pay`). */
function namesOf(item: Json): string[] {
  const above = /\/root:(.*)$/.exec(textOf(recordOf(item.parentReference).path) ?? '')?.[1] ?? ''
  const decoded = (name: string) => {
    try {
      return decodeURIComponent(name)
    } catch {
      return name
    }
  }
  return [...above.split('/').filter(Boolean).map(decoded), textOf(item.name) ?? '-']
}

// ── calls ────────────────────────────────────────────────────────────────────

/** Graph does not know what was asked for (400): it is asked again without what may be missing. */
class NotUnderstood extends ConnectorError {
  constructor() {
    super('unavailable')
  }
}

/** The calls of one job, or of one request of a person, through a connection: what a 403, a 404 and a 410 are about. */
class Library implements GraphCalls {
  private looking: Promise<readonly SystemPlace[] | null> | null = null
  /**
   * The columns to ask for: with the ones an Admin named, then without them, then none; of the label and the approval state,
   * the label stays longer. What Graph refused is not asked for again by the same job.
   */
  private readonly asks: string[]

  constructor(
    private readonly host: SystemHost,
    private readonly reader: ConnectionReader,
    /** TRC-4. */
    readonly columns: DayColumns | null = null,
    /** TRC-5. */
    readonly ownerColumn: string | null = null,
    /** SRC-15. */
    labels = false,
  ) {
    const days = [columns?.from, columns?.to].filter((c) => typeof c === 'string')
    const owner = ownerColumn ? [[ownerColumn, `${ownerColumn}LookupId`], [ownerColumn], []] : [[]]
    const named = owner.map((columns) => [...days, ...columns]).filter((columns) => columns.length > 0)
    const ours = [...(labels ? [[LABEL_FIELD, APPROVAL_FIELD], [LABEL_FIELD]] : []), [APPROVAL_FIELD], []]
    this.asks = [...named, []].flatMap((columns) => ours.map((fields) => [...fields, ...columns])).map((fields) => (fields.length > 0 ? withFields(fields) : ''))
  }

  static async open(host: SystemHost): Promise<Library> {
    return new Library(host, await host.open())
  }

  get places(): readonly SystemPlace[] {
    return this.reader.session.config.places
  }

  /** The chosen site, or nothing when the connection has it no more. */
  site(siteId: string): SystemPlace | undefined {
    return this.places.find((p) => p.id?.toLowerCase() === siteId.toLowerCase())
  }

  /** `about`: what a 403 or a 404 is about, the library or one file of it. */
  async get(address: string, about: { siteId: string; one?: boolean; headers?: Record<string, string> }, signal: AbortSignal, timeoutMs?: number): Promise<Json> {
    const res = await this.reader.request(address, { signal, ...(about.headers && { headers: about.headers }), ...(timeoutMs ? { timeoutMs } : {}) })
    await this.refuse(res.status, about)
    try {
      return recordOf(res.json())
    } catch {
      throw new ConnectorError('unavailable')
    }
  }

  /** The answer to a question that a connection need not have the right to ask; null: there is no such thing; undefined: we may not ask. */
  async tried(address: string, signal: AbortSignal): Promise<Json | null | undefined> {
    const res = await this.reader.request(address, { signal })
    if (res.status === 404) return null
    if (res.status === 400 || res.status === 401 || res.status === 403) return undefined
    if (res.status !== 200) throw new ConnectorError('unavailable')
    try {
      return recordOf(res.json())
    } catch {
      throw new ConnectorError('unavailable')
    }
  }

  /** `get` with the approval state of each file and the columns with its days, as far as Graph gives them. */
  async getWithFields(address: string, about: { siteId: string; one?: boolean; headers?: Record<string, string> }, signal: AbortSignal, timeoutMs?: number): Promise<Json> {
    for (;;) {
      try {
        return await this.get(address + this.asks[0]!, about, signal, timeoutMs)
      } catch (err) {
        if (!(err instanceof NotUnderstood) || this.asks.length === 1) throw err
        this.asks.shift()
      }
    }
  }

  /** SRC-15: whether an answer to this address, or to the last one that was asked for with columns, says which files have no label. */
  asksLabels(address = this.asks[0]!): boolean {
    return address.includes(LABEL_FIELD)
  }

  /** SRC-6.3: who may read what is at a site. Each question is about one file, so a 403 is about it as long as the site is open. */
  readersOf(siteId: string, places: (calls: PermissionCalls) => PermissionPlaces): Pick<Required<SourceReader>, 'readers'> {
    const calls = permissionCalls(this.reader, this.site(siteId)?.ref, (address, signal) => this.get(address, { siteId, one: true }, signal), () => this.host.now())
    const readers = new SharePointReaders(calls, places(calls))
    return { readers: (items, { signal, known, wide }) => readers.of(items, known, signal, wide) }
  }

  async download(address: string, about: { siteId: string }, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    // Graph's own addresses are signed, and lead to one on the site's host that carries its right
    const res = await this.reader.request(address, { signal, stream: true, maxRedirects: 2, unsigned: !address.startsWith('/'), headers: { accept: '*/*' } })
    await this.refuse(res.status, { ...about, one: true })
    if (!res.stream) throw new ConnectorError('unavailable')
    return res.stream
  }

  /** The connection works: said once, and the sites are looked at when it was thought to be closed. */
  async works(siteId: string): Promise<void> {
    if (this.site(siteId)?.access === 'read') await this.reader.works()
    else await this.look()
  }

  private look(): Promise<readonly SystemPlace[] | null> {
    this.looking ??= this.host.look()
    return this.looking
  }

  private async refuse(status: number, about: { siteId: string; one?: boolean }): Promise<void> {
    if (status === 200) return
    if (status === 401 || status === 403) {
      const open = (await this.look())?.find((p) => p.id?.toLowerCase() === about.siteId.toLowerCase())?.access === 'read'
      throw new ConnectorError(open && about.one ? 'blocked' : 'unauthorized')
    }
    if (status === 404) throw new ConnectorError(about.one ? 'not_found' : 'place_gone')
    if (status === 410) throw new ConnectorError('marker_expired')
    if (status === 400) throw new NotUnderstood()
    throw new ConnectorError('unavailable')
  }
}

// ── a source ─────────────────────────────────────────────────────────────────

export interface SharePointChoices {
  /** TRC-4: the columns with the days of a document, where somebody named them. */
  columns?: DayColumns | null
  /** TRC-5: the column that names who keeps a file. */
  ownerColumn?: string | null
  /** SRC-15: whether the names of sensitivity labels are asked for. */
  labels?: boolean
  /** Whether a list of changes names the files and folders whose readers have changed, too. */
  sharing?: boolean
  /** The lines of a library without the files that the product has put there itself. */
  withoutOurs?(driveId: string, lines: SourceChange[]): Promise<SourceChange[]>
}

/** What a source with these settings reads. `reader`: the calls of its connection. */
export function sharePointReader(host: SystemHost, reader: ConnectionReader, settings: unknown, { columns = null, ownerColumn = null, labels = false, sharing = false, withoutOurs }: SharePointChoices = {}): SourceReader {
  const [place, list, pages] = [placeOf(settings), listSettingsOf(settings), pagesSettingsOf(settings)]
  const siteId = (place ?? list ?? pages)?.siteId
  const library = new Library(host, reader, columns, ownerColumn, labels)
  // Whoever takes a site from the connection ends the reading of it, whatever the app may still open
  if (!siteId || !library.site(siteId)) throw new ConnectorError('unauthorized')
  if (place) return filesReader(library, place, sharing, async (lines) => (withoutOurs ? withoutOurs(place.driveId, lines) : lines))
  // a file here is a whole list, or a page, and neither names who keeps it
  const team = teamOf(library, `/sites/${part(siteId)}/drive`)
  if (list) return { ...listReader(library, list), team, ...library.readersOf(siteId, (calls) => listPlaces(calls, list)) }
  return { ...pagesReader(library, pages!), team, ...library.readersOf(siteId, (calls) => pagePlaces(calls, pages!)) }
}

/** https://learn.microsoft.com/onedrive/developer/rest-api/concepts/scan-guidance, read on 29 December 2026. Of a folder, the list names the folder alone and none of the files in it. */
const SHOWS_SHARING = { prefer: 'deltashowsharingchanges' }

function filesReader(library: Library, { siteId, driveId, rootId }: SharePointSettings, sharing: boolean, withoutOurs: (lines: SourceChange[]) => Promise<SourceChange[]>): SourceReader {
  const drive = `/drives/${part(driveId)}`
  const itemAt = (id: string) => `${drive}/items/${part(id)}`
  let worked = false
  return {
    ...library.readersOf(siteId, () => libraryPlaces(driveId)),

    async changes(marker, { signal }) {
      if (marker !== null && !marker.startsWith(`${GRAPH}/`)) throw new ConnectorError('marker_expired')
      // the address it gives for the next page and for later changes asks for the same
      const about = { siteId, ...(sharing && { headers: SHOWS_SHARING }) }
      const page = marker === null ? await library.getWithFields(`${drive}/root/delta?$select=${LISTED}&$top=${PAGE_SIZE}`, about, signal, PAGE_TIMEOUT_MS) : await library.get(marker, about, signal, PAGE_TIMEOUT_MS)
      const more = textOf(page['@odata.nextLink'])
      const next = more ?? textOf(page['@odata.deltaLink'])
      if (!next?.startsWith(`${GRAPH}/`)) throw new ConnectorError('unavailable')
      if (!worked) await library.works(siteId)
      worked = true
      const items = await withoutOurs(listOf(page.value).flatMap((item) => linesOf(item, library.columns, library.ownerColumn, library.asksLabels(marker ?? undefined))))
      // The list has the top folder in it; that it does is not promised
      if (marker === null) items.unshift({ externalId: rootId, folder: true, name: '-', parentId: null })
      return { items, marker: next, more: more !== null }
    },

    async read(item, { signal }): Promise<SourceFile> {
      const address = `${itemAt(item.externalId)}?$select=${READ}`
      // a library whose list says nothing of approval, days and labels has nothing to say of one file either
      const withColumns = item.stateWords !== undefined || item.validity !== undefined || item.owner !== undefined || item.labels !== undefined
      const found = await (withColumns ? library.getWithFields(address, { siteId, one: true }, signal) : library.get(address, { siteId, one: true }, signal))
      if (found.file === undefined) throw new ConnectorError('unsupported_type')
      const published = publishedOf(found)
      const version = versionOf(found, published)
      if (published.state === 'never') throw new ConnectorError('not_published')
      if (published.state === 'current') {
        const body = await library.download(textOf(found['@microsoft.graph.downloadUrl']) ?? `${itemAt(item.externalId)}/content`, { siteId }, signal)
        return { body, version, modifiedAt: momentOf(found.lastModifiedDateTime), createdAt: momentOf(found.createdDateTime), modifiedBy: changedBy(found), ...approvalOf(found, published), ...daysOf(found, library.columns), ...ownerOf(found, library.ownerColumn), ...labelsOf(found, withColumns && library.asksLabels()) }
      }
      const versions = await sharePointVersions((address) => library.get(address, { siteId, one: true }, signal), driveId, item.externalId)
      const last = versions.find((v) => v.label === published.version)
      // A library that keeps few versions may have let the published one go
      if (!last) throw new ConnectorError('not_published')
      return { body: await library.download(`${itemAt(item.externalId)}/versions/${part(last.label)}/content`, { siteId }, signal), version, modifiedAt: last.madeAt, createdAt: momentOf(found.createdDateTime), modifiedBy: last.by, ...approvalOf(found, published), ...daysOf(found, library.columns) }
    },

    whyGone: ({ externalId }, { signal }) => wentWhere(library, `${itemAt(externalId)}?$select=id`, siteId, signal, 'out_of_scope'),

    // the site keeps the people it knows in a list of its own that no page shows
    async person(ref, { signal }) {
      const found = await library.tried(`/sites/${part(siteId)}/lists/${part('User Information List')}/items/${part(ref)}?$expand=fields($select=Title,EMail)`, signal)
      const fields = recordOf(found?.fields)
      return found && { name: textOf(fields.Title), address: textOf(fields.EMail) }
    },

    team: teamOf(library, drive),

    versions: (item, { signal }) => sharePointVersions((address) => library.get(address, { siteId, one: true }, signal), driveId, item.externalId),
  }
}

// ── the places of a connection ───────────────────────────────────────────────

export class PlacesOfSharePoint implements PlacesOfSystem {
  constructor(private readonly host: SystemHost) {}

  async places(within: string | null, page: string | null, { signal }: CallOptions): Promise<SharePointPlaces> {
    const library = await Library.open(this.host)
    if (within === null) return { places: library.places.map(siteOf), next: null }
    const at = await this.placeAt(library, within, signal)
    const { siteId } = at
    if (at.kind === 'site') return this.inSite(library, siteId, page, signal)
    // What has no places in it is chosen as a whole
    if (at.kind === 'list' || at.kind === 'pages') throw new ConnectorError('not_found')
    const { driveId } = at
    const folder = at.kind === 'folder' ? `/items/${part(at.folderId)}` : '/root'
    const places: SharePointPlace[] = []
    let next = page
    // a page of files alone has nothing to choose: some more are read before the person is asked to
    for (let i = 0; i < CHILD_PAGES && (i === 0 || (places.length === 0 && next !== null)); i++) {
      const got = await this.pageOf(library, siteId, `/drives/${part(driveId)}${folder}/children`, `$select=id,name,webUrl,folder,package&$top=${PAGE_SIZE}`, next, signal)
      for (const item of got.items) {
        const id = textOf(item.id)
        if (id && item.folder !== undefined && item.package === undefined) places.push({ id: placeIdOf('folder', siteId, driveId, id), kind: 'folder', name: textOf(item.name) ?? '-', url: textOf(item.webUrl), access: 'read' })
      }
      next = got.next
    }
    return { places, next }
  }

  /** What a site has: its libraries, and after the last of them its pages and its lists, each with how much is in it. */
  private async inSite(library: Library, siteId: string, page: string | null, signal: AbortSignal): Promise<SharePointPlaces> {
    const places: SharePointPlace[] = []
    let query: string | null = null
    if (page?.startsWith(LISTS_FROM)) query = page.slice(LISTS_FROM.length)
    else {
      const { items, next } = await this.pageOf(library, siteId, `/sites/${part(siteId)}/drives`, '$select=id,name,webUrl', page, signal)
      for (const drive of items) if (textOf(drive.id)) places.push({ id: placeIdOf('library', siteId, drive.id as string), kind: 'library', name: textOf(drive.name) ?? '-', url: textOf(drive.webUrl), access: 'read' })
      if (next !== null) return { places, next }
      const holds = await countPages(library, siteId, signal)
      const site = library.site(siteId)!
      if (holds && (holds.count > 0 || holds.more)) places.push({ id: placeIdOf('pages', siteId), kind: 'pages', name: PAGES_NAME, url: `${site.ref}/SitePages`, access: 'read', holds })
    }
    try {
      const { items, next } = await this.pageOf(library, siteId, `/sites/${part(siteId)}/lists`, LIST, query, signal)
      const lists = await countLists(library, siteId, items, signal)
      return { places: [...places, ...lists.map(({ listId, name, url, holds }) => ({ id: placeIdOf('list', siteId, listId), kind: 'list' as const, name, url, access: 'read' as const, ...(holds ? { holds } : {}) }))], next: next === null ? null : `${LISTS_FROM}${next}` }
    } catch (err) {
      // An app that may read files and not lists: the files are there to choose all the same
      if (err instanceof ConnectorError && (err.code === 'blocked' || err.code === 'not_found')) return { places, next: null }
      throw err
    }
  }

  async choose(id: string, { signal }: CallOptions): Promise<ChosenPlace> {
    const library = await Library.open(this.host)
    const at = await this.placeAt(library, id, signal)
    if (at.kind === 'site') throw new ConnectorError('not_found')
    const site = library.site(at.siteId)!
    const siteName = site.name ?? site.ref
    if (at.kind === 'list') {
      const { settings, name, url } = await chosenList(library, at, signal)
      return { settings: { ...settings }, topFolder: null, names: [siteName, name], url }
    }
    if (at.kind === 'pages') {
      if (!(await countPages(library, at.siteId, signal))) throw new ConnectorError('not_found')
      return { settings: { siteId: at.siteId, pages: true }, topFolder: null, names: [siteName, PAGES_NAME], url: `${site.ref}/SitePages` }
    }
    const { siteId, driveId } = at
    const about = { siteId, one: true }
    const rootId = textOf((await library.get(`/drives/${part(driveId)}/root?$select=id`, about, signal)).id)
    if (!rootId) throw new ConnectorError('unavailable')
    const settings = { siteId, driveId, rootId } satisfies SharePointSettings
    const top = [siteName, at.libraryName]
    if (at.kind === 'library' || at.folderId === rootId) return { settings, topFolder: null, names: top, url: at.libraryUrl }
    const folder = await library.get(`/drives/${part(driveId)}/items/${part(at.folderId)}?$select=id,name,webUrl,folder,package,parentReference`, about, signal)
    if (folder.folder === undefined || folder.package !== undefined || !textOf(folder.id)) throw new ConnectorError('not_found')
    return { settings, topFolder: folder.id as string, names: [...top, ...namesOf(folder)], url: textOf(folder.webUrl) }
  }

  /**
   * The place an id from a browser names, when it is one of the connection's: its site is a chosen one that we may read,
   * and its library is one of that site's. An app with the right to every site could read any library otherwise.
   */
  private async placeAt(library: Library, id: string, signal: AbortSignal): Promise<Exclude<PlaceId, { driveId: string }> | (Extract<PlaceId, { driveId: string }> & { libraryName: string; libraryUrl: string | null })> {
    const at = readPlaceId(id)
    const site = at && library.site(at.siteId)
    if (!at || !site) throw new ConnectorError('not_found')
    if (site.access !== 'read') throw new ConnectorError('unauthorized')
    // A list is asked for by its site, so one of another site is not there
    if (!('driveId' in at)) return at
    for (let page: string | null = null, first = true; first || page !== null; first = false) {
      const { items, next } = await this.pageOf(library, at.siteId, `/sites/${part(at.siteId)}/drives`, '$select=id,name,webUrl', page, signal)
      const found = items.find((d) => d.id === at.driveId)
      if (found) return { ...at, libraryName: textOf(found.name) ?? '-', libraryUrl: textOf(found.webUrl) }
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
    const link = textOf(answer['@odata.nextLink'])
    return { items: listOf(answer.value), next: link ? new URL(link).search.slice(1) : null }
  }
}
