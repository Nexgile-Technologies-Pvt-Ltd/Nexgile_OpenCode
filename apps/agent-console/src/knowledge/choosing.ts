/** The files that somebody has chosen for a knowledge base, one by one or as a whole folder, and the names that their documents get. */

/** One of them, and the name of its document. The same name later is a new version of the same document. */
export interface Chosen {
  name: string
  file: File
}
/** What a saved knowledge base knows about a document beside its file (`saved-base.ts`). */
export interface SaidOfFile {
  title: string
  address: string | null
  changedOn: string | null
  madeOn: string | null
  fields: Record<string, string[]>
  readers: 'all' | string[]
  /** Of its information. Null: it has none. */
  class: string | null
  /** Of its bytes. Null: nobody knows it. */
  digest: string | null
  /** In bytes. */
  size: number
  /** Its bytes, when it is its turn. */
  open(): Promise<File>
}
export interface Choice {
  chosen: Chosen[]
  /** So many files of a folder belong to the computer and not to its person, such as `.DS_Store`. */
  leftOut: number
  /** So many could not be opened, such as one that was moved meanwhile. */
  lost: number
}

/** The longest name that the Runtime takes. */
const MOST_SIGNS = 500
/** What nobody sees in a name, and what no program can save. */
const UNSEEN = /[\p{Cc}\p{Cs}]/gu
/** Files that a computer puts into folders for itself, the marks of an open document, and everything in a folder that is hidden. */
const OF_THE_COMPUTER = /(^|\/)(\.[^/]*|__MACOSX|~\$[^/]*|thumbs\.db|desktop\.ini)(\/|$)/i

/**
 * The name of a document from the path of its file: `Travel/Hotels.pdf`. The folder is a part of it, so that two files with the same name in two folders are
 * two documents. A path that is too long is cut in its middle, with a word for what was there: two long paths never become the same document.
 */
export function documentName(path: string): string {
  const name = path
    .normalize('NFC')
    .replace(UNSEEN, ' ')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .join('/')
  if (name.length <= MOST_SIGNS) return name
  const cut = ` … ${wordFor(name)} … `
  const kept = MOST_SIGNS - cut.length - 2
  return `${name.slice(0, Math.floor(kept / 3)).toWellFormed()}${cut}${name.slice(-Math.ceil((kept * 2) / 3)).toWellFormed()}`.replaceAll('\uFFFD', '')
}

/** A short word that is another one for another text (FNV-1a with 32 bits, twice). */
function wordFor(text: string): string {
  const over = (seed: number): number => {
    let hash = seed
    for (let at = 0; at < text.length; at++) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193) >>> 0
    return hash
  }
  return over(0x811c9dc5).toString(36) + over(0x1b873593).toString(36)
}

/** From the button for files, or from the one for a folder: the browser says the path in the folder then. */
export function fromInput(files: Iterable<File>): Choice {
  const all = [...files].map((file) => ({ path: file.webkitRelativePath || file.name, isInFolder: file.webkitRelativePath !== '', file }))
  return sorted(all, 0)
}

interface Dropped {
  path: string
  isInFolder: boolean
  file: File
}

/** What somebody has dropped. It has to be called at once, in the event itself: the browser forgets what it was afterwards. */
export function fromDrop(items: Iterable<DataTransferItem>): Promise<Choice> {
  const entries = [...items].filter(({ kind }) => kind === 'file').map((item) => ({ entry: item.webkitGetAsEntry?.() ?? null, file: item.getAsFile() }))
  return (async () => {
    const all: Dropped[] = []
    let lost = 0
    const walk = async (entry: FileSystemEntry, isInFolder: boolean): Promise<void> => {
      const path = entry.fullPath.replace(/^\//, '')
      if (isInFolder && OF_THE_COMPUTER.test(`${path}/`)) return void all.push({ path, isInFolder, file: new File([], entry.name) })
      try {
        if (entry.isDirectory) for (const inside of await insideOf(entry as FileSystemDirectoryEntry)) await walk(inside, true)
        else all.push({ path, isInFolder, file: await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)) })
      } catch {
        lost++
      }
    }
    for (const { entry, file } of entries) {
      // a file is here already. Its way through the entry can fail where it lies on no disk, such as a picture out of another window in Safari
      if (file && !entry?.isDirectory) all.push({ path: file.name, isInFolder: false, file })
      else if (entry) await walk(entry, false)
    }
    return sorted(all, lost)
  })()
}

/** A browser gives the entries of a folder in portions of a hundred, until there is an empty one. */
async function insideOf(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader()
  const all: FileSystemEntry[] = []
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (some.length === 0) return all
    all.push(...some)
  }
}

function sorted(all: readonly Dropped[], lost: number): Choice {
  const own = all.filter(({ path, isInFolder }) => !isInFolder || !OF_THE_COMPUTER.test(path))
  const chosen = own.map(({ path, file }) => ({ name: documentName(path), file })).filter(({ name }) => name !== '')
  return { chosen: chosen.toSorted((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)), leftOut: all.length - own.length, lost: lost + own.length - chosen.length }
}
