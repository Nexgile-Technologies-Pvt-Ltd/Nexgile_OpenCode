/**
 * Google Drive (SRC-12, #915): the connector of sources of the kind `google_drive`, over a connection of the same kind. A
 * source is one shared drive, or one folder of it with everything below. The files of single people (My Drive) are not
 * read: a service account has none of theirs.
 *
 * - **What is there** is `files.list` of the drive, folders among the files; **what changed** is `changes.list` of the drive.
 *   The place where changes start is asked for before the list begins, so nothing that happens meanwhile is missed. Google
 *   says that these places do not expire. Both name a file by the id of its folder, which the sync puts together
 *   (sync-tree.ts).
 * - **A folder that was there before and is named now** can bring files along that no change names: one that was moved into
 *   the drive, taken out of the bin, or opened to us. When the source does not know it, everything is listed once more.
 * - **A folder we may see and not open** (limited access) counts as one that is not there: its files are in no answer.
 * - **Docs, Sheets and Slides** have no bytes of their own: Drive writes them as Office files (`files.export`), with their
 *   comments, tables and hidden sheets, and they are read like any other (DRD-2, DRD-3). Their names get the extension.
 *   Google writes 10 MB at most; a larger one is left out as `export_too_large`.
 * - **The version we keep** is the digest of the bytes, so a renamed file is not read again; for Docs, Sheets and Slides,
 *   which have none, the time of the last change.
 * - **Never read**: forms, drawings, sites, maps and shortcuts (the file a shortcut leads to is read where it is), and what
 *   the drive or its owner lets nobody download. Each is named with the reason.
 * - **Who may read a file**: google-drive-readers.ts.
 * - **Errors**: Drive answers 404 for what is gone and for what is closed to us, and does not tell the two apart. A drive that
 *   answers so makes the connection look at its drives once more, so that its page is right. 403 and 429 with a word about
 *   the rate wait (session.ts).
 *
 * Everything an answer says is a value from outside: checked for its type here, cleaned by the sync. Nothing here logs.
 */
import type { Db } from '@nexgile/db'
import type { SafeResponse } from '../../http/safe-fetch.ts'
import { driveAddress, DRIVE_FIELDS, driveOf } from '../connections/google-drives.ts'
import { lookAgain, type ConnectionDeps } from '../connections/service.ts'
import { googleReasonOf } from '../connections/session.ts'
import { listOf, momentOf, namedFile, openConnectionReader, openSourceConnection, recordOf, textOf, type ConnectionReader, type Json } from './connection-reader.ts'
import { ConnectorError, type CallOptions, type ConnectorConnection, type KnowledgeConnector, type SourceChange, type SourceItem, type SourceReader, type SyncedSource } from './connector.ts'
import type { ChosenPlace, FolderPlace, FolderPlaces, FolderPlacesConnector, PlaceRules } from './folder-picker.ts'
import { driveReaderCalls, GoogleDriveReaders } from './google-drive-readers.ts'

export const GOOGLE_DRIVE = 'google_drive'
/** Drive gives up to 1,000 in one answer. */
const PAGE_SIZE = 500
/** A page of a large drive takes Google its time; the sync gives a page two minutes. */
const PAGE_TIMEOUT_MS = 90_000
/** Folders of one folder in one answer, and drives: Google's most is 100 for drives. */
const PLACES_PER_PAGE = 100
/** Folders above a chosen one that are asked for by name; Google lets 100 levels be. */
const LEVELS_MAX = 100

const GOOGLE_TYPE = 'application/vnd.google-apps.'
const FOLDER = `${GOOGLE_TYPE}folder`
const OFFICE = 'application/vnd.openxmlformats-officedocument.'
/** What Drive writes a file of its own as (https://developers.google.com/drive/api/guides/ref-export-formats). */
const EXPORTED: ReadonlyMap<string, { extension: string; contentType: string }> = new Map([
  [`${GOOGLE_TYPE}document`, { extension: 'docx', contentType: `${OFFICE}wordprocessingml.document` }],
  [`${GOOGLE_TYPE}spreadsheet`, { extension: 'xlsx', contentType: `${OFFICE}spreadsheetml.sheet` }],
  [`${GOOGLE_TYPE}presentation`, { extension: 'pptx', contentType: `${OFFICE}presentationml.presentation` }],
])

const FILE = 'id,name,mimeType,driveId,parents,trashed,createdTime,modifiedTime,md5Checksum,size,webViewLink,lastModifyingUser(displayName),capabilities(canDownload,canListChildren)'
/** Each call says that it knows of shared drives; without it Drive answers as if there were none. */
const ALL_DRIVES = 'supportsAllDrives=true'

const part = (value: string) => encodeURIComponent(value)
/** A text in a query of `files.list`, as Google's guide writes it. */
const quoted = (value: string) => `'${value.replace(/[\\']/g, '\\$&')}'`
const query = (fields: Readonly<Record<string, string | number | null>>) =>
  Object.entries(fields)
    .flatMap(([name, value]) => (value === null ? [] : [`${name}=${part(String(value))}`]))
    .join('&')

/** What `knowledge_sources.settings` keeps of a chosen drive or folder. The drive's id is its top folder's, too. */
export interface GoogleDriveSettings {
  driveId: string
}
const settingsOf = (value: unknown): GoogleDriveSettings | null => {
  const driveId = textOf(recordOf(value).driveId)
  return driveId ? { driveId } : null
}

// ── what an answer says of a file ────────────────────────────────────────────

/** A file as it is copied: its name with the extension, its type, and what it is written as when it has no bytes of its own. */
function copyOf(file: Json): Pick<SourceItem, 'name' | 'contentType' | 'leftOut'> & { exportAs: string | null } {
  const name = textOf(file.name) ?? '-'
  const type = textOf(file.mimeType) ?? 'application/octet-stream'
  const exported = EXPORTED.get(type)
  // the document may be called "Rates.xlsx" since somebody turned that file into a Sheet
  const known = exported ? { name: name.toLowerCase().endsWith(`.${exported.extension}`) ? name : `${name}.${exported.extension}`, contentType: exported.contentType } : namedFile(name, type)
  const own = type.startsWith(GOOGLE_TYPE) && !exported
  const blocked = recordOf(file.capabilities).canDownload === false
  return { ...known, ...(own ? { contentType: type, leftOut: 'unsupported_type' as const } : blocked ? { leftOut: 'blocked' as const } : {}), exportAs: exported?.contentType ?? null }
}

function versionOf(file: Json): string | null {
  const [digest, changed] = [textOf(file.md5Checksum), textOf(file.modifiedTime)]
  return digest ? `md5:${digest}` : changed && `changed:${changed}`
}

/** Not in this drive (any more): in the bin, or moved to another one. */
const isAway = (file: Json, driveId: string): boolean => file.trashed === true || (textOf(file.driveId) ?? driveId) !== driveId

/** The line of one file or folder of a drive: none for one that says nothing we know, and for the drive's own top folder. */
export function linesOf(file: Json, driveId: string): SourceChange[] {
  const externalId = textOf(file.id)
  if (!externalId || externalId === driveId) return []
  if (isAway(file, driveId)) return [{ externalId, gone: true }]
  // Of a file whose folder is closed to us, Drive says no folder
  const parentId = textOf(Array.isArray(file.parents) ? file.parents[0] : null) ?? driveId
  if (file.mimeType === FOLDER) return recordOf(file.capabilities).canListChildren === false ? [{ externalId, gone: true }] : [{ externalId, folder: true, name: textOf(file.name) ?? '-', parentId }]
  const { exportAs, ...copy } = copyOf(file)
  const size = typeof file.size === 'string' && /^\d{1,15}$/.test(file.size) ? Number(file.size) : null
  return [
    {
      externalId,
      ...copy,
      parentId,
      url: textOf(file.webViewLink),
      version: versionOf(file),
      modifiedAt: momentOf(file.modifiedTime),
      modifiedBy: textOf(recordOf(file.lastModifyingUser).displayName),
      // of a Doc it is the room it takes there, not what comes out of it
      sizeBytes: exportAs === null ? size : null,
    },
  ]
}

// ── where a listing goes on ──────────────────────────────────────────────────

/** `page`: the list goes on there, and changes start from `from` once it ended. `at`: what was made before then was looked at. */
interface Marker {
  from: string
  page?: string
  at: number
}
function readMarker(text: string): Marker | null {
  try {
    const { from, page, at } = recordOf(JSON.parse(text))
    return textOf(from) && typeof at === 'number' && (page === undefined || textOf(page)) ? { from: from as string, at, ...(page === undefined ? {} : { page: page as string }) } : null
  } catch {
    return null
  }
}

// ── the places to choose from ────────────────────────────────────────────────

/** `drive/<drive>` or `folder/<drive>/<folder>`, each part encoded. */
type PlaceId = { driveId: string; folderId: string | null }
const placeIdOf = ({ driveId, folderId }: PlaceId): string => (folderId === null ? `drive/${part(driveId)}` : `folder/${part(driveId)}/${part(folderId)}`)
function readPlaceId(id: string): PlaceId | null {
  try {
    const [kind, driveId, folderId, more] = id.split('/').map(decodeURIComponent)
    if (!driveId || more !== undefined) return null
    if (kind === 'drive' && folderId === undefined) return { driveId, folderId: null }
    return kind === 'folder' && folderId ? { driveId, folderId } : null
  } catch {
    return null
  }
}

export const drivePlaces: PlaceRules = {
  kindOf(id) {
    const at = readPlaceId(id)
    return at && (at.folderId === null ? 'drive' : 'folder')
  },
  keyOf: (settings, topFolder) => JSON.stringify([settingsOf(settings)?.driveId, topFolder]),
  hasFiles: (settings) => settingsOf(settings) !== null,
  listedFolderOf(placeId, settings) {
    const [at, chosen] = [readPlaceId(placeId), settingsOf(settings)]
    return at && chosen && at.driveId === chosen.driveId ? at.folderId : null
  },
  folderPlaceOf(listedId, settings) {
    const chosen = settingsOf(settings)
    return chosen && placeIdOf({ driveId: chosen.driveId, folderId: listedId })
  },
}

// ── calls ────────────────────────────────────────────────────────────────────

interface About {
  /** A 403 or a 404 is about one file or folder, or a place that a person looks at, and not about the drive of a source. */
  one?: boolean
  /** The address has a place to go on from, which Google may refuse (400). */
  goesOn?: boolean
}

/** The calls of one job, or of one request of a person: what a 400, a 403 and a 404 are about. */
class Drive {
  constructor(
    private readonly deps: ConnectionDeps,
    private readonly connection: ConnectorConnection,
    readonly reader: ConnectionReader,
  ) {}

  static async open(deps: ConnectionDeps, connection: ConnectorConnection): Promise<Drive> {
    return new Drive(deps, connection, await openConnectionReader(deps, connection, GOOGLE_DRIVE))
  }

  async get(address: string, about: About, signal: AbortSignal, timeoutMs?: number): Promise<Json> {
    const res = await this.reader.request(address, { signal, ...(timeoutMs ? { timeoutMs } : {}) })
    await this.refuse(res, about)
    try {
      return recordOf(res.json())
    } catch {
      throw new ConnectorError('unavailable')
    }
  }

  async download(address: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const res = await this.reader.request(address, { signal, stream: true, headers: { accept: '*/*' } })
    await this.refuse(res, { one: true })
    if (!res.stream) throw new ConnectorError('unavailable')
    return res.stream
  }

  private async refuse(res: SafeResponse, about: About): Promise<void> {
    if (res.status === 200) return
    if ((res.status === 400 || res.status === 410) && about.goesOn) throw new ConnectorError('marker_expired')
    if (res.status !== 403 && res.status !== 404) throw new ConnectorError('unavailable')
    if (about.one) throw new ConnectorError(res.status === 404 ? 'not_found' : googleReasonOf(res) === 'exportSizeLimitExceeded' ? 'export_too_large' : 'blocked')
    // The drive is gone, or the account is not in it any more: the connection's page then shows the drives as they are
    await lookAgain(this.deps, this.connection.orgId, this.connection.connectionId)
    throw new ConnectorError('unauthorized')
  }
}

// ── the connector ────────────────────────────────────────────────────────────

export class GoogleDriveConnector implements KnowledgeConnector, FolderPlacesConnector {
  readonly kind = GOOGLE_DRIVE

  constructor(private readonly deps: ConnectionDeps) {}

  async open(source: SyncedSource, { db }: CallOptions & { db: Db }): Promise<SourceReader> {
    const connection = await openSourceConnection(this.deps, source, GOOGLE_DRIVE)
    const settings = settingsOf(connection.settings)
    if (!settings) throw new ConnectorError('unauthorized')
    const drive = new Drive(this.deps, { orgId: source.orgId, connectionId: connection.connectionId }, connection)
    return this.reader(drive, settings, (ids) => knownFolders(db, source, ids))
  }

  private reader(drive: Drive, { driveId }: GoogleDriveSettings, known: (ids: string[]) => Promise<Set<string>>): SourceReader {
    const inDrive = { driveId, includeItemsFromAllDrives: 'true', supportsAllDrives: 'true' }
    const { now } = this.deps
    let worked = false
    /** The connection works: said once by each job. */
    const works = async () => {
      if (!worked) await drive.reader.works()
      worked = true
    }

    async function everything(marker: Marker | null, signal: AbortSignal) {
      const at = marker?.at ?? now()
      const from = marker?.from ?? textOf((await drive.get(`/changes/startPageToken?${query({ driveId, supportsAllDrives: 'true' })}`, {}, signal)).startPageToken)
      if (!from) throw new ConnectorError('unavailable')
      const fields = `nextPageToken,incompleteSearch,files(${FILE})`
      const page = await drive.get(`/files?${query({ corpora: 'drive', ...inDrive, q: 'trashed=false', pageSize: PAGE_SIZE, fields, pageToken: marker?.page ?? null })}`, { goesOn: marker !== null }, signal, PAGE_TIMEOUT_MS)
      // a list with holes would make files of ours look gone
      if (page.incompleteSearch === true) throw new ConnectorError('unavailable')
      await works()
      const next = textOf(page.nextPageToken)
      const items = listOf(page.files).flatMap((file) => linesOf(file, driveId))
      // The list does not have the drive's own top folder in it
      if (marker === null) items.unshift({ externalId: driveId, folder: true, name: '-', parentId: null })
      return { items, marker: JSON.stringify({ from, at, ...(next ? { page: next } : {}) } satisfies Marker), more: next !== null }
    }

    async function changed(marker: Marker, signal: AbortSignal) {
      const at = now()
      const fields = `nextPageToken,newStartPageToken,changes(changeType,removed,fileId,file(${FILE}))`
      const page = await drive.get(`/changes?${query({ ...inDrive, pageToken: marker.from, includeRemoved: 'true', pageSize: PAGE_SIZE, fields })}`, { goesOn: true }, signal, PAGE_TIMEOUT_MS)
      const next = textOf(page.nextPageToken)
      const from = next ?? textOf(page.newStartPageToken)
      if (!from) throw new ConnectorError('unavailable')
      await works()
      const items: SourceChange[] = []
      const folders: string[] = []
      for (const change of listOf(page.changes)) {
        const id = textOf(change.fileId)
        // a change of the drive itself, such as its name, is none of a file
        if (!id || id === driveId || change.changeType === 'drive') continue
        const file = recordOf(change.file)
        const lines: SourceChange[] = change.removed === true ? [{ externalId: id, gone: true }] : linesOf(file, driveId)
        items.push(...lines)
        if (lines.some((line) => 'folder' in line) && (momentOf(file.createdTime)?.getTime() ?? 0) < marker.at) folders.push(id)
      }
      if (folders.length > 0) {
        const here = await known(folders)
        if (folders.some((id) => !here.has(id))) throw new ConnectorError('marker_expired')
      }
      return { items, marker: JSON.stringify({ from, at: next ? marker.at : at } satisfies Marker), more: next !== null }
    }

    const readers = new GoogleDriveReaders(driveReaderCalls(drive.reader, (path, signal) => drive.get(path, { one: true }, signal), now))

    const fileAt = (id: string, fields: string) => `/files/${part(id)}?${ALL_DRIVES}&fields=${part(fields)}`
    return {
      async changes(text, { signal }) {
        if (text === null) return everything(null, signal)
        const marker = readMarker(text)
        if (!marker) throw new ConnectorError('marker_expired')
        return marker.page === undefined ? changed(marker, signal) : everything(marker, signal)
      },

      async read({ externalId }, { signal }) {
        const file = await drive.get(fileAt(externalId, FILE), { one: true }, signal)
        if (isAway(file, driveId)) throw new ConnectorError('not_found')
        const { leftOut, exportAs, contentType } = copyOf(file)
        if (leftOut) throw new ConnectorError(leftOut)
        const body = await drive.download(exportAs === null ? `/files/${part(externalId)}?alt=media&${ALL_DRIVES}` : `/files/${part(externalId)}/export?mimeType=${part(exportAs)}`, signal)
        return { body, version: versionOf(file), modifiedAt: momentOf(file.modifiedTime), modifiedBy: textOf(recordOf(file.lastModifyingUser).displayName), contentType }
      },

      async whyGone({ externalId }, { signal }) {
        try {
          return (await drive.get(fileAt(externalId, 'id,trashed'), { one: true }, signal)).trashed === true ? 'deleted' : 'out_of_scope'
        } catch (err) {
          // it does not tell what is deleted from what is closed to us
          if (err instanceof ConnectorError && err.code === 'not_found') return null
          if (err instanceof ConnectorError && err.code === 'blocked') return 'no_access'
          throw err
        }
      },

      readers: (items, { signal, known: knownReaders, wide }) => readers.of(items, knownReaders, signal, wide),
    }
  }

  async places(connection: ConnectorConnection, within: string | null, page: string | null, { signal }: CallOptions): Promise<FolderPlaces> {
    const drive = await Drive.open(this.deps, connection)
    const about = { one: true, goesOn: page !== null }
    if (within === null) {
      const answer = await drive.get(`/drives?${query({ pageSize: PLACES_PER_PAGE, fields: `nextPageToken,drives(${DRIVE_FIELDS})`, pageToken: page })}`, about, signal)
      const places = listOf(answer.drives).flatMap((d): FolderPlace[] => {
        const found = driveOf(d)
        return found ? [{ id: placeIdOf({ driveId: found.id!, folderId: null }), kind: 'drive', name: found.name ?? '-', url: found.ref, access: found.access === 'read' ? 'read' : 'none' }] : []
      })
      return { places, next: textOf(answer.nextPageToken) }
    }
    const at = readPlaceId(within)
    if (!at) throw new ConnectorError('not_found')
    const { driveId } = at
    const q = `${quoted(at.folderId ?? driveId)} in parents and mimeType=${quoted(FOLDER)} and trashed=false`
    const fields = 'nextPageToken,files(id,name,driveId,webViewLink,capabilities(canListChildren))'
    const answer = await drive.get(`/files?${query({ corpora: 'drive', driveId, includeItemsFromAllDrives: 'true', supportsAllDrives: 'true', q, orderBy: 'name_natural', pageSize: PLACES_PER_PAGE, fields, pageToken: page })}`, about, signal)
    const places = listOf(answer.files).flatMap((f): FolderPlace[] => {
      const folderId = textOf(f.id)
      return folderId ? [{ id: placeIdOf({ driveId, folderId }), kind: 'folder', name: textOf(f.name) ?? '-', url: textOf(f.webViewLink), access: recordOf(f.capabilities).canListChildren === false ? 'none' : 'read' }] : []
    })
    return { places, next: textOf(answer.nextPageToken) }
  }

  async choose(connection: ConnectorConnection, id: string, { signal }: CallOptions): Promise<ChosenPlace> {
    const at = readPlaceId(id)
    if (!at) throw new ConnectorError('not_found')
    const drive = await Drive.open(this.deps, connection)
    const { driveId } = at
    const found = driveOf(await drive.get(`/drives/${part(driveId)}?fields=${part(DRIVE_FIELDS)}`, { one: true }, signal))
    if (found?.id !== driveId || found.access !== 'read') throw new ConnectorError('blocked')
    const settings = { driveId } satisfies GoogleDriveSettings
    const top = found.name ?? '-'
    if (at.folderId === null || at.folderId === driveId) return { settings: { ...settings }, topFolder: null, names: [top], url: driveAddress(driveId) }
    const folderOf = (folderId: string) => drive.get(`/files/${part(folderId)}?${ALL_DRIVES}&fields=${part('id,name,mimeType,driveId,parents,trashed,webViewLink,capabilities(canListChildren)')}`, { one: true }, signal)
    const folder = await folderOf(at.folderId)
    if (folder.mimeType !== FOLDER || textOf(folder.driveId) !== driveId || folder.trashed === true || !textOf(folder.id)) throw new ConnectorError('not_found')
    if (recordOf(folder.capabilities).canListChildren === false) throw new ConnectorError('blocked')
    const names = [textOf(folder.name) ?? '-']
    const parentOf = (f: Json) => textOf(Array.isArray(f.parents) ? f.parents[0] : null)
    for (let above = parentOf(folder), levels = 0; above !== null && above !== driveId && levels < LEVELS_MAX; levels++) {
      const next = await folderOf(above)
      names.unshift(textOf(next.name) ?? '-')
      above = parentOf(next)
    }
    return { settings: { ...settings }, topFolder: folder.id as string, names: [top, ...names], url: textOf(folder.webViewLink) }
  }
}

/** Of these folders, the ones the source's tree has. */
async function knownFolders(db: Db, { orgId, sourceId }: SyncedSource, ids: string[]): Promise<Set<string>> {
  const rows = await db.withOrg(
    orgId,
    (tx) => tx.named('knowledge.drive.known_folders')<{ id: string }>`
      select external_id as id from knowledge_source_folders
      where org_id = ${orgId} and source_id = ${sourceId} and not gone and external_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`,
    { name: 'knowledge.drive.known_folders' },
  )
  return new Set(rows.map((r) => r.id))
}
