/**
 * The files of a thread on a machine of its own (MCH-2): what is in the folders of its chats, what its browser kept, its artifacts and what it
 * saved in the Library. `FilesThere` finds on that machine what changed since it was sent, `placeFiles` puts it where the workspace looks.
 */
import { existsSync, readdirSync, realpathSync, rmSync, statSync } from 'fs'
import { basename, dirname, join, relative, resolve, sep } from 'path'
import { adoptArtifact } from '@nexgile/shared/artifacts/adopt'
import { getWorkspaceArtifactsPath } from '@nexgile/shared/artifacts/store'
import { isArtifactId } from '@nexgile/shared/artifacts/validation'
import { adoptLibraryVersion, libraryVersionFiles } from '@nexgile/shared/projects'
import { getSessionFilePath, getSessionPath } from '@nexgile/shared/sessions'
import { readPack, type PackEntry, type PackHead } from './pack'
import type { FarFile } from './protocol'
import { tryFilmsPath } from '../work-item-events'

/** A file that is bigger stays on the machine's disk. */
const MAX_FILE_BYTES = 512 * 1024 * 1024
/** How much goes at once; the rest goes with the next look. */
const MAX_LOOK_BYTES = 1024 * 1024 * 1024

export interface FilePlaces {
  workspaceRoot: string
  slug: string
  /** Where the browser keeps what it made for each chat. */
  browserFolder: string
  threadId: string
}

/** What each file was when it was sent: its size and time. */
export type FileStamps = Record<string, string>

/** Every file of the thread as it is now, by a name of its own, with what is sent of it. */
export function filesOf(places: FilePlaces, chats: readonly string[]): Map<string, { stamp: string; size: number; entry: PackEntry<FarFile> }> {
  const { workspaceRoot: root, slug } = places
  const found = new Map<string, { stamp: string; size: number; entry: PackEntry<FarFile> }>()
  const add = (key: string, file: string, head: FarFile, stamp?: string) => {
    try {
      const is = statSync(file)
      if (is.isFile() && is.size <= MAX_FILE_BYTES) found.set(key, { stamp: stamp ?? `${is.size}:${Math.round(is.mtimeMs)}`, size: is.size, entry: { head, file } })
    } catch { /* gone meanwhile */ }
  }
  for (const chat of chats) {
    const own = basename(getSessionFilePath(root, chat))
    for (const path of filesIn(getSessionPath(root, chat))) if (!path.startsWith(own)) add(`chat:${chat}/${path}`, join(getSessionPath(root, chat), path), { place: 'chat', chat, path })
    const kept = join(places.browserFolder, chat)
    for (const path of filesIn(kept)) add(`browser:${chat}/${path}`, join(kept, path), { place: 'browser', chat, path })
  }
  const artifacts = getWorkspaceArtifactsPath(root)
  for (const artifact of foldersIn(artifacts)) {
    if (isArtifactId(artifact)) for (const path of filesIn(join(artifacts, artifact))) add(`artifact:${artifact}/${path}`, join(artifacts, artifact, path), { place: 'artifact', artifact, path })
  }
  const films = tryFilmsPath(root, slug, places.threadId)
  for (const path of filesIn(films)) add(`film:${path}`, join(films, path), { place: 'film', path })
  for (const { item, version, file } of libraryVersionFiles(root, slug)) add(`library:${item.id}/${version.n}`, file, { place: 'library', item, version }, version.digest)
  return found
}

/** What changed since `known`, and what is known once it arrived. An artifact goes with its record, which says what is in it. */
export function filesChanged(places: FilePlaces, chats: readonly string[], known: FileStamps): { entries: PackEntry<FarFile>[]; stamps: FileStamps } {
  const now = filesOf(places, chats)
  const stamps: FileStamps = {}
  const entries: PackEntry<FarFile>[] = []
  const artifacts = new Set<string>()
  let bytes = 0
  for (const [key, { stamp, size, entry }] of now) {
    if (known[key] === stamp || (bytes > 0 && bytes + size > MAX_LOOK_BYTES)) continue
    bytes += size
    entries.push(entry)
    stamps[key] = stamp
    if (entry.head.place === 'artifact') artifacts.add(entry.head.artifact)
  }
  for (const artifact of artifacts) {
    const key = `artifact:${artifact}/artifact.json`
    const record = now.get(key)
    if (record && !stamps[key]) entries.push(record.entry)
  }
  return { entries, stamps }
}

export const stampsOf = (places: FilePlaces, chats: readonly string[]): FileStamps => Object.fromEntries([...filesOf(places, chats)].map(([key, { stamp }]) => [key, stamp]))

/**
 * Puts a pack of a thread's files into the workspace. `isItsChat`: whether a chat is the thread's. `work`: a bundle of its work, which is
 * read last, and `scratch` is where all of it lies meanwhile.
 */
export async function placeFiles(
  pack: string,
  places: FilePlaces,
  scratch: string,
  isItsChat: (chat: string) => boolean,
  work: (head: Extract<FarFile, { place: 'work' }>, bundle: string | null) => Promise<void>,
): Promise<{ files: number; artifacts: string[]; hasLibrary: boolean }> {
  const { workspaceRoot: root, slug } = places
  rmSync(scratch, { recursive: true, force: true })
  const artifacts = new Set<string>()
  let hasLibrary = false
  let count = 0
  const last: Array<() => Promise<void>> = []
  const where = (head: FarFile & PackHead): string | null => {
    switch (head.place) {
      case 'chat': {
        if (!isItsChat(head.chat)) return null
        const to = inside(getSessionPath(root, head.chat), head.path)
        return isChatItself(getSessionFilePath(root, head.chat), to) ? null : to
      }
      case 'browser': return isItsChat(head.chat) ? inside(join(places.browserFolder, head.chat), head.path) : null
      case 'film': return inside(tryFilmsPath(root, slug, places.threadId), head.path)
      case 'artifact': return isArtifactId(head.artifact) ? inside(join(scratch, 'artifacts', head.artifact), head.path) : null
      case 'library': return join(scratch, 'library', String(count))
      case 'work': return join(scratch, 'work', String(count))
    }
  }
  const at = new Map<object, string>()
  try {
    await readPack<FarFile>(pack, (head) => {
      count++
      const to = where(head)
      if (to) at.set(head, to)
      return to
    }, (head) => {
      const file = at.get(head)!
      at.delete(head)
      if (head.place === 'artifact') artifacts.add(head.artifact)
      else if (head.place === 'library') {
        hasLibrary = true
        last.push(async () => { adoptLibraryVersion(root, slug, head.item, head.version, file) })
      } else if (head.place === 'work') last.push(() => work(head, head.size > 0 ? file : null))
    })
    for (const artifact of artifacts) if (existsSync(join(scratch, 'artifacts', artifact, 'artifact.json'))) await adoptArtifact(root, artifact, join(scratch, 'artifacts', artifact))
    for (const step of last) await step()
    return { files: count, artifacts: [...artifacts], hasLibrary }
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** `path` in `folder`; a path that leaves it is refused. */
export function inside(folder: string, path: string): string {
  const to = resolve(folder, path)
  if (!path || path.includes('\0') || !to.startsWith(resolve(folder) + sep)) throw new Error('This path is not in its folder')
  return to
}

/** Whether `to` is the chat's own file `chat`, or one beside it that is made from its name, however it is written: `./`, other letters (Windows and macOS), its short name (Windows). */
function isChatItself(chat: string, to: string): boolean {
  const own = relative(dirname(chat), to).toLowerCase()
  const name = basename(chat).toLowerCase()
  if (own.startsWith(name)) return true
  return /^[^\\/]*~\d/.test(own) && existsSync(to) && basename(realpathSync.native(to)).toLowerCase().startsWith(name)
}

function foldersIn(folder: string): string[] {
  try {
    return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
  } catch {
    return []
  }
}

/** The files of a folder and the folders in it, with `/`; none that a program is just writing. */
export function filesIn(folder: string, isLeftOut: (path: string) => boolean = () => false, at = ''): string[] {
  let entries
  try {
    entries = readdirSync(join(folder, at), { withFileTypes: true })
  } catch {
    return []
  }
  const out: string[] = []
  for (const entry of entries) {
    const path = at ? `${at}/${entry.name}` : entry.name
    if (/\.(tmp|arriving|lock)(\.|$)|^\.replacing-/.test(entry.name) || isLeftOut(path)) continue
    if (entry.isDirectory()) out.push(...filesIn(folder, isLeftOut, path))
    else if (entry.isFile()) out.push(path)
  }
  return out
}
