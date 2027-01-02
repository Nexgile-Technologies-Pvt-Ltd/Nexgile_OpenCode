/**
 * What a source of a document system is (KBS-8, docs/agents/document-systems.md), and how its files are called in the base. Pure.
 *
 * A document keeps its name in the base for good: it is made of the id that the system never changes. So one that is renamed or moved there is the same document here, and two sources that
 * have the same file have it once.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { createHash } from 'node:crypto'
import type { SourceChange, SourceItem } from '@nexgile/document-systems/connector'
import { SYSTEMS, type SystemName } from './document-system.ts'
import type { JsonObject } from '../contracts/index.ts'
import type { FileThere } from '../store/index.ts'

/** `there`: each document has the readers that it has in its system. `base`: whoever may search in the base may read all of them. */
export type RightsOfSource = 'there' | 'base'

export interface SystemSource {
  /** The connection of the area with whose account it is read. */
  connection: string
  /** What somebody has chosen, as the tree of the places names it. */
  place: string
  /** What it is: a library, a folder, a list, the pages of a site, a drive, a space, a page or a database. */
  placeKind: string
  /** What the reader needs to find it again. */
  settings: JsonObject
  /** Only what is below this folder. Null: all of it. */
  topFolder: string | null
  /** From the top, as people know it: the site, the library and the folders. */
  names: string[]
  url: string | null
  rights: RightsOfSource
}

export const isSystem = (kind: string): kind is SystemName => Object.hasOwn(SYSTEMS, kind)
/** Whether a document with this name comes from a document system. */
export const isNameThere = (name: string): boolean => isSystem(name.slice(0, Math.max(0, name.indexOf(':'))))
/** As it lies in the database. */
export const systemOf = (settings: JsonObject): SystemSource => settings as unknown as SystemSource

const sha256 = (...texts: string[]): string => {
  const hash = createHash('sha256')
  for (const text of texts) hash.update(text).update('\0')
  return hash.digest('hex')
}
/** An id of SharePoint is one of its library, and an id of Confluence one of its site. The others hold everywhere. */
function scopeOf(kind: SystemName, { settings, url }: Pick<SystemSource, 'settings' | 'url'>): string {
  if (kind === 'sharepoint') return typeof settings.driveId === 'string' ? `${sha256(settings.driveId).slice(0, 16)}/` : ''
  return (kind === 'confluence' || kind === 'confluence_data_center') && url !== null ? `${new URL(url).host}/` : ''
}
/** How a file is called in the base. */
export const namesOf = (kind: SystemName, source: Pick<SystemSource, 'settings' | 'url'>): ((id: string) => string) => {
  const scope = `${kind}:${scopeOf(kind, source)}`
  return (id) => `${scope}${id}`
}

const LONGEST_NAME = 200
/** What somebody has written in another system, in one line. */
export const cleanName = (text: string, most = LONGEST_NAME): string => {
  const letters = [...text.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().toWellFormed()]
  return letters.length <= most ? letters.join('') : `${letters.slice(0, most - 1).join('')}…`
}
/** A long one keeps its ending, which says how it is read. */
function fileName(given: string): string {
  const [, stem = given, ending = ''] = /^(.+?)(\.[A-Za-z0-9]{1,10})?$/su.exec(given.trim()) ?? []
  return `${cleanName(stem, LONGEST_NAME - ending.length)}${ending}` || '-'
}
/** Pages and notes have an ending only here, and it says nothing to a person. */
const WRITTEN = new Set(['text/html', 'text/markdown'])
const titleOf = (name: string, type: string): string => (WRITTEN.has(type) ? name.replace(/\.(?:html?|md)$/i, '') || name : name)
/** Only what a browser opens as a page. */
const addressOf = (url: string | null | undefined): string | null => {
  const parsed = URL.parse(url ?? '')
  return parsed && /^https?:$/.test(parsed.protocol) && parsed.username === '' && parsed.password === '' && parsed.href.length <= 4_000 ? parsed.href : null
}
const momentOf = (at: Date | null | undefined): string | null => (at && Number.isFinite(at.getTime()) ? at.toISOString() : null)

export function thereOf(item: SourceItem): FileThere {
  const name = fileName(item.name)
  return {
    id: item.externalId, name, title: titleOf(name, item.contentType), parent: item.parentId ?? null, folders: item.folderPath ? item.folderPath.map((one) => cleanName(one)) : null, url: addressOf(item.url), version: item.version, at: momentOf(item.modifiedAt),
    type: startOf(item.contentType, 200), size: item.sizeBytes, attachedTo: item.attachedTo ?? null, leftOut: item.leftOut ?? null,
  }
}
export const itemOf = ({ id, name, parent, folders, url, version, at, type, size, attachedTo }: FileThere): SourceItem => ({
  externalId: id, name, ...(parent !== null && { parentId: parent }), ...(folders && { folderPath: folders }), url, version, modifiedAt: at === null ? null : new Date(at), contentType: type, sizeBytes: size, attachedTo,
})
/** With its system in front, it is the name of a document, which has 500 characters at the most. */
const LONGEST_ID = 400
export interface ListedLines {
  files: FileThere[]
  folders: Array<{ id: string; name: string; parentId: string | null }>
  /** Of these folders, those with other readers than before. The list does not name what is below them. */
  shared: string[]
  gone: string[]
}
/** The same id twice: the later line counts. An id that nobody could keep is left out. */
export function linesOf(items: readonly SourceChange[]): ListedLines {
  const last = [...new Map(items.filter(({ externalId }) => externalId !== '' && externalId.length <= LONGEST_ID && !/\p{Cc}/u.test(externalId)).map((item) => [item.externalId, item])).values()]
  return {
    files: last.flatMap((item) => ('gone' in item || 'folder' in item ? [] : [thereOf(item)])),
    folders: last.flatMap((item) => ('folder' in item ? [{ id: item.externalId, name: cleanName(item.name) || '-', parentId: item.parentId }] : [])),
    shared: last.flatMap((item) => ('folder' in item && item.readersChanged ? [item.externalId] : [])),
    // what was a file can be a folder now, and the other way round
    gone: last.flatMap((item) => ('gone' in item || 'folder' in item ? [item.externalId] : [])),
  }
}

/**
 * What says whether a file has to be read again. Its folder is none of it: one that was only moved has the same text. Null: the system says no version, so nobody knows without its bytes.
 */
export const markOfVersion = ({ version, title, type }: Pick<FileThere, 'version' | 'title' | 'type'>): string | null => (version === null ? null : sha256('version', version, title, type).slice(0, 40))
export const markOfDigest = ({ title, type }: Pick<FileThere, 'title' | 'type'>, digest: string): string => sha256('bytes', digest, title, type).slice(0, 40)

interface FolderOfSource {
  id: string
  name: string
  parentId: string | null
  /** Other people may read now what is below it. */
  isSharedAnew?: boolean
}
export interface PlacedFile extends FileThere {
  /** The names of its folders. */
  folder: string[]
  /** One of its folders has other readers than before. */
  isSharedAnew: boolean
}
const DEEPEST = 200

/**
 * Those that belong to the source, each with the names of its folders. One whose folders nobody knows up to the top, or that is not below the chosen folder, does not belong to it.
 * `hasPlace` false: the chosen folder itself is not there any more.
 */
export function placedFiles(files: readonly FileThere[], folders: readonly FolderOfSource[], topFolder: string | null): { files: PlacedFile[]; hasPlace: boolean } {
  const byId = new Map(folders.map((folder) => [folder.id, folder]))
  /** Of a folder: the names from below the chosen one down to it. Null: it is somewhere else. */
  const paths = new Map<string, string[] | null>()
  const pathOf = (id: string): string[] | null => {
    const way: string[] = []
    for (let at: string | null = id; ; ) {
      const known = at === null ? undefined : paths.get(at)
      const folder: FolderOfSource | undefined = at === null ? undefined : byId.get(at)
      let path = known
      if (path === undefined && (at === topFolder || (topFolder === null && folder?.parentId === null))) path = []
      if (path === undefined && (!folder || way.includes(folder.id) || way.length > DEEPEST)) path = null
      if (path === undefined) {
        way.push(folder!.id)
        at = folder!.parentId
        continue
      }
      if (at !== null) paths.set(at, path)
      let found = path
      for (const one of way.toReversed()) paths.set(one, (found = found === null ? null : [...found, byId.get(one)!.name]))
      return found
    }
  }
  const [shared, ways] = [folders.some((folder) => folder.isSharedAnew), new Map<string, boolean>()]
  /** Also when it is a folder above the chosen one. */
  const isShared = (id: string | null): boolean => {
    const way: string[] = []
    let [at, found] = [id, false]
    while (at !== null && !way.includes(at)) {
      const [known, folder]: [boolean | undefined, FolderOfSource | undefined] = [ways.get(at), byId.get(at)]
      if (known !== undefined || !folder || folder.isSharedAnew) {
        found = known ?? folder?.isSharedAnew ?? false
        break
      }
      way.push(at)
      at = folder.parentId
    }
    for (const one of way) ways.set(one, found)
    return found
  }
  const placed = files.flatMap((file): PlacedFile[] => {
    const isSharedAnew = shared && isShared(file.parent)
    if (file.folders) return [{ ...file, folder: file.folders, isSharedAnew }]
    const folder = file.parent === null ? (topFolder === null ? [] : null) : pathOf(file.parent)
    return folder === null ? [] : [{ ...file, folder, isSharedAnew }]
  })
  return { files: placed, hasPlace: topFolder === null || byId.has(topFolder) }
}

/**
 * Whether one of these changes is about a file below the chosen folder, or about who may read one (KNW-7). A system says what is new in a whole library, and most of that is about other folders.
 * `files` and `folders`: as the last listing has left them.
 */
export function isAbout(items: readonly SourceChange[], { files, folders, topFolder }: { files: readonly FileThere[]; folders: readonly FolderOfSource[]; topFolder: string }): boolean {
  const lines = linesOf(items)
  const named = new Set([...lines.files, ...lines.folders].map(({ id }) => id).concat(lines.gone))
  if (named.has(topFolder)) return true
  const foldersNow = new Map(folders.map((folder) => [folder.id, { ...folder, isSharedAnew: false }]))
  const filesNow = new Map(files.map((file) => [file.id, file]))
  for (const id of lines.gone) for (const all of [foldersNow, filesNow]) all.delete(id)
  for (const folder of lines.folders) foldersNow.set(folder.id, { ...folder, isSharedAnew: lines.shared.includes(folder.id) })
  for (const file of lines.files) filesNow.set(file.id, file)
  const before = new Map(placedFiles(files, folders.map((folder) => ({ ...folder, isSharedAnew: false })), topFolder).files.map((file) => [file.id, file]))
  const now = placedFiles([...filesNow.values()], [...foldersNow.values()], topFolder).files
  return now.length !== before.size || now.some((file) => ((was) => !was || named.has(file.id) || file.isSharedAnew || file.folder.join('/') !== was.folder.join('/'))(before.get(file.id)))
}
export const folderWords = (folder: readonly string[]): string | null => (folder.length === 0 ? null : startOf(folder.join(' / '), 2_000))

/** A person in a system, as the database keeps them: the address itself stands nowhere. */
export const addressDigest = (source: string, address: string | null | undefined): string | null => {
  const written = address?.trim().normalize('NFC').toLowerCase()
  return written ? sha256('reader', source, written) : null
}
export const setNameOf = (source: string, layers: ReadonlyArray<readonly string[]>): string => `s${sha256('set', source, JSON.stringify(layers)).slice(0, 32)}`

/** Where a listing goes on is encrypted for its own source. */
export const aboutMarker = (areaId: string, source: string): readonly string[] => ['knowledge_marker', areaId, source]
