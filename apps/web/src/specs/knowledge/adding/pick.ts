/**
 * EAS-4: what somebody chose or dropped, before anything is known of it: files, or folders with everything in them. Each file keeps the
 * folders that it had there. What a system keeps for itself (`.DS_Store`, `Thumbs.db`, what an open Word file leaves beside it, anything
 * in a hidden folder) is no file of the person: it is left out and counted.
 */
import { BIDI_CONTROLS, KNOWLEDGE_FOLDER_NAME_MAX_CHARS } from '@nexgile/platform-client'
import { collator } from '../../../format'
import type { PickedFile } from '../upload'

export interface Picked {
  file: PickedFile
  /** The folders it was in, from the one that was chosen; null: it was chosen by itself. */
  path: readonly string[] | null
}

export interface Pick {
  files: Picked[]
  /** Files of the system that nobody meant. */
  hidden: number
}

/** More files than this are not even counted: nobody means to add them one hundred after another. */
export const PICK_COUNTED = 20_000

const SYSTEM_NAMES = new Set(['thumbs.db', 'ehthumbs.db', 'desktop.ini', 'icon\r'])
export const isSystemFile = (name: string): boolean => name.startsWith('.') || name.startsWith('~$') || SYSTEM_NAMES.has(name.toLowerCase())
const isSystemFolder = (name: string): boolean => name.startsWith('.') || name === '__MACOSX'

const CONTROLS = /[\p{Cc}\u2028\u2029]+/gu
/** The name of a folder as one here may have it. */
export function folderNameOf(name: string): string {
  const clean = name.toWellFormed().normalize('NFC').replace(new RegExp(BIDI_CONTROLS.source, 'g'), '').replace(/[/\\]/g, '-').replace(CONTROLS, ' ').trim()
  const cut = clean.slice(0, KNOWLEDGE_FOLDER_NAME_MAX_CHARS).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
  return cut === '' || cut === '.' || cut === '..' ? '-' : cut
}

function sorted(files: Picked[], hidden: number): Pick {
  const at = ({ path }: Picked) => (path ?? []).join('/')
  // "file 2" before "file 10", as the window of a computer shows them
  const { compare } = collator('en', { numeric: true })
  return { files: files.sort((a, b) => compare(at(a), at(b)) || (a.path === null || b.path === null ? 0 : compare(a.file.name, b.file.name))), hidden }
}

/** The files of a field; of one for folders each says where it was. */
export function filesOfField(list: ArrayLike<File>): Pick {
  const files: Picked[] = []
  let hidden = 0
  for (const file of Array.from(list)) {
    const folders = file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(0, -1) : null
    if (folders && (isSystemFile(file.name) || folders.some(isSystemFolder))) hidden++
    else files.push({ file, path: folders && folders.map(folderNameOf) })
  }
  return folders(files) ? sorted(files, hidden) : { files, hidden }
}
const folders = (files: readonly Picked[]): boolean => files.some((f) => f.path !== null)

/**
 * What was dropped. The browser forgets the list as soon as the event is over, so everything is asked of it at once and only the folders
 * are read afterwards. A folder that cannot be read counts as nothing.
 */
export function filesOfDrop(transfer: Dropped): Promise<Pick> | Pick {
  const entries = Array.from(transfer.items ?? []).filter((item) => item.kind === 'file').map((item) => item.webkitGetAsEntry?.() ?? null)
  if (!entries.some((entry) => entry?.isDirectory)) return { files: Array.from(transfer.files, (file) => ({ file, path: null })), hidden: 0 }
  return readEntries(entries.filter((entry) => entry !== null))
}
interface Dropped {
  files: ArrayLike<File>
  items?: ArrayLike<{ kind: string; webkitGetAsEntry?(): FileSystemEntry | null }>
}

async function readEntries(top: readonly FileSystemEntry[]): Promise<Pick> {
  const files: Picked[] = []
  let hidden = 0
  const read = async (entry: FileSystemEntry, path: readonly string[] | null): Promise<void> => {
    if (files.length >= PICK_COUNTED) return
    if (entry.isDirectory) {
      if (isSystemFolder(entry.name)) return void hidden++
      const inside = [...(path ?? []), folderNameOf(entry.name)]
      for (const child of await childrenOf(entry as FileSystemDirectoryEntry)) await read(child, inside)
    } else if (path !== null && isSystemFile(entry.name)) hidden++
    else {
      const file = await fileOf(entry as FileSystemFileEntry)
      if (file) files.push({ file, path })
    }
  }
  for (const entry of top) await read(entry, null)
  return sorted(files, hidden)
}

const fileOf = (entry: FileSystemFileEntry): Promise<File | null> => new Promise((resolve) => entry.file(resolve, () => resolve(null)))

/** The browser gives at most a hundred at a time, and nothing once there is no more. */
async function childrenOf(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader()
  const all: FileSystemEntry[] = []
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])))
    if (some.length === 0) return all
    all.push(...some)
  }
}
