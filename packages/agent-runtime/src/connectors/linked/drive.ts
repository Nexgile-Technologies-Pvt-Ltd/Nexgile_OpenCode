/**
 * Files in Google Drive (read on 31 December 2026):
 * - By name: `GET /files?q=name = '…' and '…' in parents`. Two files of one folder can have the same name. A search through all shared drives at once may
 *   leave something out (`incompleteSearch`), so the one drive of the folder is named, or that of the account.
 *   https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list
 * - A part: `GET /files/{id}?alt=media` with `Range`. A document of Google itself has no bytes, and its export has no parts and at most 10 MB.
 *   https://developers.google.com/workspace/drive/api/guides/manage-downloads
 * - `headRevisionId` is the version of the bytes. `version` counts up with every change of a name or a right too, so it is no use here.
 *   https://developers.google.com/workspace/drive/api/reference/rest/v3/files
 */
import type { JsonObject } from '../../contracts/index.ts'
import { type Adapter, type Asks, bytesIn, changed, isAddress, listIn, namesIn, notAFile, notBelow, notThere, sizeIn, textIn, way, wrongPlace } from './way.ts'
import { LinkedRefused, type LinkedFile } from '../../contracts/linked-files.ts'

const FIELDS = 'id,name,mimeType,size,headRevisionId,md5Checksum,parents,trashed,driveId'
const EVERYWHERE = { supportsAllDrives: 'true' }
const OF_GOOGLE = 'application/vnd.google-apps.'
const FOLDER = `${OF_GOOGLE}folder`
const ID = /^[\w-]{5,200}$/
/** Folders in folders: nobody has more. */
const MOST_DEEP = 40

const quoted = (text: string): string => `'${text.replace(/[\\']/g, '\\$&')}'`

function idIn(text: string, kind: 'folders' | 'file'): string | null {
  const said = text.trim()
  if (ID.test(said)) return said
  if (!URL.canParse(said) || !['drive.google.com', 'docs.google.com'].includes(new URL(said).hostname)) return null
  const { pathname, searchParams } = new URL(said)
  const id = (kind === 'folders' ? /\/folders\/([\w-]+)/ : /\/(?:file|document|spreadsheets|presentation)\/d\/([\w-]+)/).exec(pathname)?.[1] ?? searchParams.get('id')
  return id !== null && ID.test(id) ? id : null
}

const fileAt = async (asks: Asks, id: string): Promise<JsonObject | null> => {
  const file = await asks.json(way`/files/${id}`, { ...EVERYWHERE, fields: FIELDS })
  return file === null || file.trashed === true ? null : file
}
const parentsOf = ({ parents }: JsonObject): string[] => (Array.isArray(parents) ? parents.filter((one): one is string => typeof one === 'string') : [])

/** The names of the folders from the place to the file. Null: it does not lie below it. */
async function foldersTo(asks: Asks, base: string, file: JsonObject): Promise<string[] | null> {
  const names: string[] = []
  // since 2020, whatever is in Drive lies in one folder at the most
  for (let [parent] = parentsOf(file); parent !== undefined && names.length < MOST_DEEP; ) {
    if (parent === base) return names
    const above = await fileAt(asks, parent)
    if (above === null) return null
    names.unshift(textIn(above.name) ?? '')
    ;[parent] = parentsOf(above)
  }
  return null
}

const versionOf = ({ headRevisionId, md5Checksum }: JsonObject): string | null => textIn(headRevisionId) ?? textIn(md5Checksum)

function checked(file: JsonObject, path: string): { size: number; version: string } {
  const type = textIn(file.mimeType) ?? ''
  if (type === FOLDER) throw notAFile(path, 'a folder')
  if (type === `${OF_GOOGLE}shortcut`) throw notAFile(path, 'a shortcut to something else')
  const [size, version] = [sizeIn(file.size), versionOf(file)]
  if (type.startsWith(OF_GOOGLE) || size === null || version === null) throw notAFile(path, 'a document of Google itself')
  return { size, version }
}

export const driveAdapter: Adapter = {
  async find(asks, below, at) {
    const base = idIn(below, 'folders')
    if (base === null) throw wrongPlace('The place is no address of a folder in Google Drive, such as "https://drive.google.com/drive/folders/…".')
    const made = (file: JsonObject, path: string) => ({ key: { file: String(file.id), base }, name: textIn(file.name) ?? path, path, ...checked(file, path) })
    if (isAddress(at)) {
      const id = idIn(at, 'file')
      if (id === null) throw new LinkedRefused('not_there', 'This is no address of a file in Google Drive. It looks like "https://drive.google.com/file/d/…/view".')
      const file = await fileAt(asks, id)
      const folders = file && (await foldersTo(asks, base, file))
      // whether it is there is nothing that somebody hears who may only look into the folder of the place
      if (!file || !folders) throw notBelow()
      return made(file, [...folders, textIn(file.name) ?? id].join('/'))
    }
    const names = namesIn(at)
    const place = await fileAt(asks, base)
    if (place === null || place.mimeType !== FOLDER) throw wrongPlace('There is no folder in Google Drive at the address of this place that the connection sees.')
    const shared = textIn(place.driveId)
    const within: Record<string, string> = shared === null ? { corpora: 'user' } : { corpora: 'drive', driveId: shared, includeItemsFromAllDrives: 'true' }
    let [parent, found]: [string, JsonObject | null] = [base, null]
    for (const [index, name] of names.entries()) {
      const isLast = index === names.length - 1
      const q = `name = ${quoted(name)} and ${quoted(parent)} in parents and mimeType ${isLast ? '!=' : '='} ${quoted(FOLDER)} and trashed = false`
      const answer = await asks.json(way`/files`, { ...EVERYWHERE, ...within, q, pageSize: '2', fields: `incompleteSearch,files(${FIELDS})` })
      const all = listIn(answer?.files)
      if (all.length < 2 && answer?.incompleteSearch === true) throw new LinkedRefused('away', 'Google Drive has not looked through the whole folder. Try it once more in a moment.')
      if (all.length === 0) throw notThere(names.slice(0, index + 1).join('/'))
      if (all.length > 1) throw new LinkedRefused('not_one', `There are two with the name "${name}" in one folder. Paste the address of the right one from the browser.`)
      found = all[0]!
      parent = String(found.id)
    }
    return made(found!, names.join('/'))
  },
  async look(asks, { key, version }) {
    const file = await fileAt(asks, key.file!)
    if (file === null) throw notThere('that was handed in')
    if ((await foldersTo(asks, key.base!, file)) === null) throw notBelow()
    if (versionOf(file) !== version) throw changed()
  },
  async read(asks, file: LinkedFile, from, to) {
    return bytesIn(await asks.part({ way: way`/files/${file.key.file!}`, query: { ...EVERYWHERE, alt: 'media' } }, from, to), file, from, to)
  },
}
