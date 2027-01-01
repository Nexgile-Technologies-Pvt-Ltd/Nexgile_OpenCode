/**
 * SHW-4: the files of a chat that is shared alone (docs/cloud/share-a-chat.md): which ones the chat changed, which ones a text of it shows, and
 * what of these may leave the workspace. A text is only a text: whoever writes in a shared chat could have the agent name any file. So only two
 * places count: the chat's own folder (what somebody attached, the screens and films of its steps) and, for a picture that an answer for the
 * people of the workspace shows, the folder it works in. A link that leads out of them is no file of the chat.
 */
import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { isAbsolute, resolve, sep } from 'node:path'
import type { Message } from '@nexgile/core/types'
import { extractScreenFilm } from '@nexgile/shared/computer-use'
import { openReal } from '@nexgile/shared/utils/open-real'

const WRITES: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

type Step = Pick<Message, 'role' | 'toolName' | 'toolInput' | 'toolStatus' | 'isError'>

const textOr = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined)

/** The files that a step names to write, as it names them, whether it is done or not. */
export function pathsToWrite({ role, toolName, toolInput }: Step): string[] {
  if (role !== 'tool' || !toolInput || !WRITES.has(toolName ?? '')) return []
  const one = textOr(toolInput.file_path) ?? textOr(toolInput.notebook_path) ?? textOr(toolInput.path)
  if (one) return [one]
  return Array.isArray(toolInput.changes) ? toolInput.changes.flatMap(change => textOr((change as { path?: unknown } | null)?.path) ?? []) : []
}

/** The files that a step wrote. */
export const writtenBy = (step: Step): string[] => (step.toolStatus === 'completed' && !step.isError ? pathsToWrite(step) : [])

/** The files that a chat changed, as absolute paths. `folder`: where it works. */
export function* filesOfChat(messages: readonly Step[], folder?: string | null): Generator<string> {
  const known = new Set<string>()
  for (const message of messages) {
    for (const path of writtenBy(message)) {
      const at = isAbsolute(path) ? resolve(path) : folder ? resolve(folder, path) : null
      if (!at || known.has(at)) continue
      known.add(at)
      yield at
    }
  }
}

export interface FileNamed {
  /** As the text names it. */
  path: string
  kind: 'picture' | 'film'
}

const PICTURE_BLOCK = /```image-preview[^\S\n]*\n([\s\S]*?)\n[^\S\n]*```/g
/** `![what](/path/to/it.png "title")`, `![what](<a path with spaces.png>)` */
const PICTURE = /!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^\s)]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g
const ELSEWHERE = /^(?:[a-z][a-z0-9+.-]+:|\/\/|#)/i

function srcOf(value: unknown): string[] {
  const src = textOr((value as { src?: unknown } | null)?.src)
  return src ? [src] : []
}

/** The pictures and films that a text shows from the workspace's disk. */
export function filesShownIn(text: string): FileNamed[] {
  const found: FileNamed[] = []
  if (text.includes('```image-preview')) {
    for (const [, code] of text.matchAll(PICTURE_BLOCK)) {
      try {
        const spec = JSON.parse(code!) as { items?: unknown } | null
        for (const path of [...srcOf(spec), ...(Array.isArray(spec?.items) ? spec.items.flatMap(srcOf) : [])]) found.push({ path, kind: 'picture' })
      } catch {
        // No picture then: the chat shows the text
      }
    }
  }
  if (text.includes('](')) for (const [, spaced, plain] of text.matchAll(PICTURE)) found.push({ path: decoded((spaced ?? plain)!), kind: 'picture' })
  const film = text.includes('```screen-film') ? extractScreenFilm(text) : null
  if (film?.video) found.push({ path: film.video, kind: 'film' })
  for (const { picture } of film?.steps ?? []) if (picture) found.push({ path: picture, kind: 'picture' })
  return found.filter(({ path }) => !ELSEWHERE.test(path) || /^[a-z]:[\\/]/i.test(path))
}

function decoded(path: string): string {
  try {
    return path.includes('%') ? decodeURIComponent(path) : path
  } catch {
    return path
  }
}

const isIn = (path: string, folder: string): boolean => path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`)

/** A file of a chat, open: what is said of it, its name by what is in it and its text are of the same file, whatever somebody puts in its place meanwhile. */
export interface FileOfChat {
  path: string
  size: number
  first(count: number): Promise<Uint8Array>
  sha256(): Promise<string>
  close(): Promise<void>
}

const PART = 1024 * 1024

/** The file itself when it lies in one of these folders, whatever links lead there; null: it is not there, or somewhere else. The caller closes it. */
export async function fileIn(path: string, folders: readonly string[], from?: string | null): Promise<FileOfChat | null> {
  if (!isAbsolute(path) && !from) return null
  try {
    const at = await realpath(isAbsolute(path) ? path : resolve(from!, path))
    const real = await Promise.all(folders.map(folder => realpath(folder).catch(() => null)))
    if (!real.some(folder => folder !== null && isIn(at, folder))) return null
    const file = await openReal(at)
    if (!file) return null
    const first = async (count: number): Promise<Uint8Array> => {
      const bytes = new Uint8Array(count)
      const { bytesRead } = await file.read(bytes, 0, count, 0)
      return bytes.subarray(0, bytesRead)
    }
    const sha256 = async (): Promise<string> => {
      const hash = createHash('sha256')
      const bytes = new Uint8Array(PART)
      for (let done = 0, read = -1; read !== 0; done += read) {
        read = (await file.read(bytes, 0, PART, done)).bytesRead
        hash.update(bytes.subarray(0, read))
      }
      return hash.digest('hex')
    }
    return { path: at, size: (await file.stat()).size, first, sha256, close: () => file.close() }
  } catch {
    return null
  }
}

const begins = (bytes: Uint8Array, at: number, text: string): boolean => bytes.length >= at + text.length && [...text].every((sign, i) => bytes[at + i] === sign.charCodeAt(0))

/** What the first bytes say, for what a page can show; null for everything else, whatever it is called. An SVG is a program: it is none. */
export function typeByBytes(bytes: Uint8Array): { type: string; kind: 'picture' | 'film' } | null {
  if (begins(bytes, 0, '\x89PNG\r\n\x1a\n')) return { type: 'image/png', kind: 'picture' }
  if (begins(bytes, 0, '\xff\xd8\xff')) return { type: 'image/jpeg', kind: 'picture' }
  if (begins(bytes, 0, 'GIF87a') || begins(bytes, 0, 'GIF89a')) return { type: 'image/gif', kind: 'picture' }
  if (begins(bytes, 0, 'RIFF') && begins(bytes, 8, 'WEBP')) return { type: 'image/webp', kind: 'picture' }
  if (begins(bytes, 4, 'ftypavif')) return { type: 'image/avif', kind: 'picture' }
  if (begins(bytes, 0, '\x1a\x45\xdf\xa3')) return { type: 'video/webm', kind: 'film' }
  if (begins(bytes, 4, 'ftyp')) return { type: 'video/mp4', kind: 'film' }
  return null
}
