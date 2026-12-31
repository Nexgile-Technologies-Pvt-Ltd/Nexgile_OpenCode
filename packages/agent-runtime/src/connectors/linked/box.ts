/**
 * Files in Box (read on 31 December 2026):
 * - A folder: `GET /folders/{id}/items`. No two things in one folder have the same name.
 *   https://developer.box.com/reference/get-folders-id-items
 * - A part: `GET /files/{id}/content` with `range` answers 302 with an address that needs no sign-in and holds for a short time, or 202 while Box still
 *   works on a new file. https://developer.box.com/reference/get-files-id-content
 */
import type { JsonObject } from '../../contracts/index.ts'
import { LinkedRefused } from '../../contracts/linked-files.ts'
import { type Adapter, type Asks, bytesIn, changed, isAddress, listIn, namesIn, notAFile, notBelow, notThere, sizeIn, textIn, type Way, way, wrongPlace } from './way.ts'

export interface AsksBox extends Asks {
  /** Where the bytes lie. Null: Box is still working on the file. */
  leadsTo(way: Way, from: number, to: number): Promise<string | null>
}

const FIELDS = 'name,size,sha1,file_version,path_collection,trashed_at'
const MOST_IN_LIST = '1000'
const MOST_PAGES = 100

function numberIn(text: string, kind: 'file' | 'folder'): string | null {
  const said = text.trim()
  if (/^\d{1,30}$/.test(said)) return said
  const [, there, number] = /^https:\/\/(?:[\w-]+\.)*box\.com\/(?:.*\/)?(file|folder)\/(\d{1,30})(?:[/?#].*)?$/i.exec(said) ?? []
  return there?.toLowerCase() === kind ? number! : null
}
const versionOf = ({ file_version: version, sha1 }: JsonObject): string | null => textIn((version as JsonObject | null | undefined)?.id) ?? textIn(sha1)
const fileAt = (asks: Asks, id: string): Promise<JsonObject | null> => asks.json(way`/files/${id}`, { fields: FIELDS })

/** The names of the folders from the place to the file. Null: it does not lie below it. */
function foldersTo(base: string, file: JsonObject): string[] | null {
  const all = listIn((file.path_collection as JsonObject | undefined)?.entries)
  const at = all.findIndex(({ id }) => id === base)
  return at < 0 ? null : all.slice(at + 1).map(({ name }) => textIn(name) ?? '')
}

async function inFolder(asks: Asks, folder: string, name: string): Promise<JsonObject | null> {
  let marker: string | null = null
  for (let page = 0; page < MOST_PAGES; page++) {
    const answer: JsonObject | null = await asks.json(way`/folders/${folder}/items`, { fields: 'name', limit: MOST_IN_LIST, usemarker: 'true', ...(marker !== null && { marker }) })
    if (answer === null) return null
    const found = listIn(answer.entries).find((one) => one.name === name)
    if (found) return found
    marker = textIn(answer.next_marker)
    if (marker === null) return null
  }
  throw new LinkedRefused('not_there', `One folder of this place has more than ${MOST_PAGES * Number(MOST_IN_LIST)} things in it, and not all were looked through. Paste the address of the file from the browser.`)
}

export const boxAdapter: Adapter<AsksBox> = {
  async find(asks, below, at) {
    const base = numberIn(below, 'folder')
    if (base === null) throw wrongPlace('The place is no address of a folder in Box, such as "https://app.box.com/folder/12345".')
    let id: string
    if (isAddress(at)) {
      const number = numberIn(at, 'file')
      if (number === null) throw new LinkedRefused('not_there', 'This is no address of a file in Box. It looks like "https://app.box.com/file/12345".')
      id = number
    } else {
      const names = namesIn(at)
      id = base
      for (const [index, name] of names.entries()) {
        const found = await inFolder(asks, id, name)
        const path = names.slice(0, index + 1).join('/')
        if (found === null) throw notThere(path)
        const isLast = index === names.length - 1
        if (found.type !== (isLast ? 'file' : 'folder')) throw isLast ? notAFile(path, found.type === 'folder' ? 'a folder' : 'a bookmark') : notThere(names.join('/'))
        id = String(found.id)
      }
    }
    const file = await fileAt(asks, id)
    const folders = file && foldersTo(base, file)
    if (!file || !folders) throw notBelow()
    const name = textIn(file.name) ?? id
    const path = [...folders, name].join('/')
    const [size, version] = [sizeIn(file.size), versionOf(file)]
    if (size === null || version === null) throw notThere(path)
    return { key: { file: id, base }, name, path, size, version }
  },
  async look(asks, { key, version }) {
    const file = await fileAt(asks, key.file!)
    if (file === null) throw notThere('that was handed in')
    if (foldersTo(key.base!, file) === null) throw notBelow()
    if (versionOf(file) !== version) throw changed()
  },
  async read(asks, file, from, to) {
    const address = await asks.leadsTo(way`/files/${file.key.file!}/content`, from, to)
    if (address === null) throw new LinkedRefused('away', 'Box has just got this file and is still working on it.')
    return bytesIn(await asks.part({ address }, from, to), file, from, to)
  },
}
