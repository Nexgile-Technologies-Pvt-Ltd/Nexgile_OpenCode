/**
 * KNW-2 (#1941): where the pages and files of a tree stand in an export: a folder is a folder, a page that holds others is the `index.md`
 * of its folder, any other page is `<name>.md`, and a file keeps its name. Pure.
 *
 * Every name is made safe for a folder of a computer. Of two that would then be the same, also but for capitals, the older one keeps the
 * name and the other one gets `-2`, `-3` and so on. `index.md` and `assets` (the pictures of the pages of a folder) belong to the export.
 */
export const PAGE_FILE = 'index.md'
export const ASSETS_FOLDER = 'assets'

/** The longest name of a folder and of a file: with five levels a path stays under 400 characters. */
const FOLDER_CHARS = 50
const FILE_CHARS = 100
/** A name on a disk has up to 255 bytes; this leaves room for a number behind it. */
const NAME_BYTES = 240

export interface ExportedFolder {
  id: string
  parentId: string | null
  title: string
  pageId: string | null
}

export interface ExportedFile {
  id: string
  name: string
  folderId: string | null
  isPage: boolean
}

/** What a safe name is written as. The archive of an organisation or of a person has narrower names (privacy/export-archive.ts). */
export type WriteName = (name: string) => string

const UNSAFE = /[\\/:*?"<>|\x00-\x1f\x7f]+/g
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g
/** Names that Windows keeps for itself, whatever follows the first dot. */
const RESERVED = /^(?:con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i
const EXTENSION = /\.[A-Za-z0-9]{1,10}$/

const isTooLong = (name: string, chars: number) => name.length > chars || Buffer.byteLength(name, 'utf8') > NAME_BYTES
const trimmed = (name: string) => name.replace(/^[\s.]+|(?<![\s.])[\s.]+$/g, '')

function shortened(name: string, chars: number): string {
  if (!isTooLong(name, chars)) return name
  const extension = EXTENSION.exec(name)?.[0] ?? ''
  const letters = [...name.slice(0, name.length - extension.length)]
  while (letters.length > 0 && isTooLong(letters.join('') + extension, chars)) letters.pop()
  return trimmed(letters.join('')) + extension
}

function readableName(name: string, chars: number): string {
  const safe = trimmed(name.normalize('NFC').replace(BIDI, '').replace(UNSAFE, '-').replace(/\s+/g, ' ')).replace(RESERVED, '_$&')
  return shortened(safe, chars) || '_'
}

const pageName = (name: string) => `${name.replace(/\.md$/i, '')}.md`

function numbered(name: string, n: number): string {
  const extension = EXTENSION.exec(name)?.[0] ?? ''
  return `${name.slice(0, name.length - extension.length)}-${n}${extension}`
}

/** The names of one folder of the export. */
class Names {
  private readonly taken = new Set([PAGE_FILE, ASSETS_FOLDER])

  take(name: string): string {
    let own = name
    for (let n = 2; this.taken.has(own.toLowerCase()); n++) own = numbered(name, n)
    this.taken.add(own.toLowerCase())
    return own
  }
}

/**
 * The path of every file by its id. A folder or file whose folder is not among `folders` stands at the top.
 */
export function exportPaths(folders: readonly ExportedFolder[], files: readonly ExportedFile[], write: WriteName = (name) => name): Map<string, string> {
  const known = new Map(folders.map((f) => [f.id, f]))
  const names = new Map<string | null, Names>()
  const take = (parent: string | null, name: string): string => {
    let own = names.get(parent)
    if (!own) names.set(parent, (own = new Names()))
    return own.take(name)
  }
  const parentOf = (id: string | null) => (id !== null && known.has(id) ? id : null)
  // ids are made in the order of time
  const oldestFirst = <T extends { id: string }>(items: readonly T[]) => [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))

  const ownName = new Map(oldestFirst(folders).map((f) => [f.id, take(parentOf(f.parentId), write(readableName(f.title, FOLDER_CHARS)))]))
  const folderPath = (id: string | null): string => {
    const folder = id === null ? undefined : known.get(id)
    return folder ? `${folderPath(parentOf(folder.parentId))}${ownName.get(folder.id)!}/` : ''
  }

  const paths = new Map<string, string>()
  for (const file of oldestFirst(files)) {
    const parent = parentOf(file.folderId)
    if (parent !== null && known.get(parent)!.pageId === file.id) {
      paths.set(file.id, folderPath(parent) + PAGE_FILE)
      continue
    }
    const name = file.isPage ? pageName(file.name) : file.name
    paths.set(file.id, folderPath(parent) + take(parent, write(readableName(name, FILE_CHARS))))
  }
  return paths
}

/** A link of a page's Markdown to a page or file of Knowledge, by its address in the app. */
const LINKS = /\]\((?:https?:\/\/[^\s()/]+)?\/o\/[^\s()/]+\/specs\/(?:[^\s()/]+\/)?knowledge(?:\/(?:file\/)?|\?(?:[^\s()#]*&)?file=)([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:[?&#][^\s()]*)?(?=[\s)])/gi

const inAddress = (segment: string) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** The way from the file at `from` to the one at `to`, both paths of the same export, as an address. */
export function relativeAddress(from: string, to: string): string {
  const [here, there] = [from.split('/').slice(0, -1), to.split('/')]
  let same = 0
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) same++
  return [...here.slice(same).map(() => '..'), ...there.slice(same).map(inAddress)].join('/')
}

/** The paths by the id of a file and by that of its document: an address names either. */
export const byEitherId = (files: ReadonlyArray<{ id: string; documentId: string | null }>, paths: ReadonlyMap<string, string>): Map<string, string> =>
  new Map(files.flatMap((f) => [[f.id, paths.get(f.id)!] as const, ...(f.documentId === null ? [] : [[f.documentId, paths.get(f.id)!] as const])]))

/** `markdown` of the page at `from` with each link to something of the export leading to it there (`pathOf`, as `byEitherId` gives it). */
export const linksInExport = (markdown: string, from: string, pathOf: ReadonlyMap<string, string>): string =>
  markdown.replace(LINKS, (whole, id: string) => {
    const to = pathOf.get(id.toLowerCase())
    return to === undefined ? whole : `](${relativeAddress(from, to)}`
  })
