/**
 * A home folder in the browser (CLI-9): the web app cannot read a person's computer, so they pick or drop the folders of their tools, or a file that
 * `nexgile setup --out` wrote. Everything is read here, in the page: keys are taken out before anything leaves the computer, and files that are no setup are not
 * even opened.
 */
import { homeFile, homeFileKind, homePathOf, namedFolderOf, withinLimits, type RepositoryThere } from '@nexgile/shared/setup-import/home-files'
import { OTHER_PLACES, TOOL_DATA } from '@nexgile/shared/setup-import/sources'
import { SETUP_FILE_BYTES, SETUP_HOME_BYTES, SETUP_HOME_FILES, type SetupHome, type SetupHomeFile } from '@nexgile/shared/setup-import/types'

export interface PickedFile { path: string; file: File }
/** More names than this in one folder: somebody picked their whole home folder */
const MOST_NAMES = 60_000
export class TooManyFilesError extends Error { override name = 'TooManyFilesError' }

export async function homeOfFiles(picked: readonly PickedFile[], there: RepositoryThere): Promise<SetupHome> {
  const files: SetupHomeFile[] = []
  const seen = new Set<string>()
  for (const { path: given, file } of picked) {
    const path = homePathOf(given)
    const kind = homeFileKind(path)
    const place = namedFolderOf(path) ?? path
    if (!kind || seen.has(place) || files.length >= SETUP_HOME_FILES) continue
    seen.add(place)
    if (kind === 'name') files.push({ ...homeFile(path, new Uint8Array(0), there), size: file.size })
    else if (file.size > SETUP_FILE_BYTES) files.push({ path, size: file.size, left: 'tooBig' })
    else files.push(homeFile(path, new Uint8Array(await file.arrayBuffer()), there))
  }
  return { files: withinLimits(files), platform: systemOf(navigator.userAgent) }
}

export const systemOf = (agent: string): 'win32' | 'darwin' | 'linux' => (/Windows/.test(agent) ? 'win32' : /Mac OS|Macintosh/.test(agent) ? 'darwin' : 'linux')

/** The files of a folder field: its paths begin with the folder that was picked */
export function filesOfField(list: ArrayLike<File>): PickedFile[] {
  if (list.length > MOST_NAMES) throw new TooManyFilesError()
  return Array.from(list, file => ({ path: file.webkitRelativePath || file.name, file }))
}

/** The files of folders that were dropped. The chats and caches of a tool are not walked through. */
export async function filesOfDrop(entries: ReadonlyArray<FileSystemEntry | null>): Promise<PickedFile[]> {
  const out: PickedFile[] = []
  let count = 0
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (++count > MOST_NAMES) throw new TooManyFilesError()
    const path = `${prefix}${entry.name}`
    if (entry.isFile) {
      if (homeFileKind(homePathOf(path))) out.push({ path, file: await new Promise<File>((resolve, reject) => { (entry as FileSystemFileEntry).file(resolve, reject) }) })
      return
    }
    if (isData(path)) return
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    // It answers a hundred at a time
    for (;;) {
      const some = await new Promise<FileSystemEntry[]>((resolve, reject) => { reader.readEntries(resolve, reject) })
      if (!some.length) return
      for (const inner of some) await walk(inner, `${path}/`)
    }
  }
  for (const entry of entries) if (entry) await walk(entry, '')
  return out
}

/** A folder where a tool keeps its own things: chats, caches, the insides of plugins, and in `.claude/projects/<folder>` everything but the memory */
function isData(path: string): boolean {
  const inHome = homePathOf(path)
  const parts = inHome.split('/')
  if (OTHER_PLACES.some(row => inHome.startsWith(`${row.path}/`) && inHome.slice(row.path.length + 1).includes('/'))) return true
  if (parts.includes('node_modules') || parts.includes('.git')) return true
  const at = parts[0] === '.config' ? 2 : 1
  if (parts[0] === '.claude' && parts[1] === 'projects') return parts.length > 3 && parts[3] !== 'memory'
  const name = parts[at]?.toLowerCase()
  return name !== undefined && TOOL_DATA.some(data => (data.includes('*') ? false : data === name))
}

/** A file that the terminal program wrote. The server looks at every path and size again. */
export async function homeOfSentFile(file: File): Promise<SetupHome | null> {
  // Escaped text is longer than what it says
  if (file.size > SETUP_HOME_BYTES * 2) return null
  try {
    const data = JSON.parse(await file.text()) as { setup?: SetupHome }
    const home = data?.setup
    return home && Array.isArray(home.files) && home.files.every(entry => typeof entry?.path === 'string') ? home : null
  } catch { return null }
}
