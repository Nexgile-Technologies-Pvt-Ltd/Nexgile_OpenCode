/**
 * What stands in the box of a chat in Cowork and was not sent (QAL-1): the words, the files and the repository. The page itself leads away
 * in the middle, to the settings for the AI model or the Git account, and the settings are another document: a chat that lived in the
 * memory of the page only came back empty.
 *
 * It waits in `sessionStorage`, with this tab, for this person and organisation; a sign-out takes it away (`KEPT_TYPING_PREFIX`). The
 * contents of files are kept too, while they are small enough for that storage. Of a bigger file the name is known: the page says that it
 * has to be added again, and nobody sends a question about a file that is not there without having read that.
 */
import { KEPT_TYPING_PREFIX } from '../../security/clear-browser-data'
import { steadyStorage, type WordStorage } from '../../shell/steady-storage'
import { attachmentOf } from './chat-files'
import type { ChatRepository } from './repository-search'

export interface KeptDraft {
  text: string
  files: readonly File[]
  repository: ChatRepository | null
  /** The names of files that the browser did not keep. */
  lost: readonly string[]
}

/** Characters of all files together, as they are written; a tab's storage takes about five million of everything. */
export const KEPT_FILES_MAX = 2_500_000

/** `owner`: a person's id, a slash and an organisation's, as the chats are kept. */
const keyOf = (owner: string): string => `${KEPT_TYPING_PREFIX}${owner.replace('/', '.cowork.')}`
const filesKeyOf = (owner: string): string => `${keyOf(owner)}.files`

type KeptFile = { name: string; type: string; at: number; base64: string }
const written = new WeakMap<File, Promise<KeptFile | null>>()
/** Read once for as long as the file is there: every letter that is typed keeps the draft again. */
function writtenOf(file: File): Promise<KeptFile | null> {
  const known = written.get(file)
  if (known) return known
  // One that cannot be read any more is told when it is sent
  const reading = attachmentOf(file).then(({ base64 }) => (base64 === undefined ? null : { name: file.name, type: file.type, at: file.lastModified, base64 }), () => null)
  written.set(file, reading)
  return reading
}

/** The files that are in the storage of an owner, or on the way there. */
const inStorage = new Map<string, readonly File[]>()
const isSame = (one: readonly File[], other: readonly File[]): boolean => one.length === other.length && one.every((file, at) => file === other[at])

function keepFiles(owner: string, files: readonly File[], storage: WordStorage): void {
  if (isSame(inStorage.get(owner) ?? [], files)) return
  const key = filesKeyOf(owner)
  storage.removeItem(key)
  inStorage.set(owner, files)
  // Four characters for three bytes
  if (files.length === 0 || files.reduce((sum, file) => sum + file.size, 0) * 4 / 3 > KEPT_FILES_MAX) return
  void Promise.all(files.map(writtenOf)).then(all => {
    // Sent, changed or signed out meanwhile: then nothing of it belongs there
    if (inStorage.get(owner) === files && storage.getItem(keyOf(owner)) !== null) storage.setItem(key, JSON.stringify(all.filter(one => one !== null)))
  })
}

export function keepDraft(owner: string, { text, files, repository, lost }: KeptDraft, storage: WordStorage = steadyStorage('session')): void {
  if (text.trim() === '' && files.length === 0 && !repository && lost.length === 0) return forgetDraft(owner, storage)
  storage.setItem(keyOf(owner), JSON.stringify({ text, names: files.map(file => file.name), lost, ...(repository && { repository }) }))
  keepFiles(owner, files, storage)
}

export function forgetDraft(owner: string, storage: WordStorage = steadyStorage('session')): void {
  inStorage.delete(owner)
  storage.removeItem(keyOf(owner))
  storage.removeItem(filesKeyOf(owner))
}

const isRow = (one: unknown): one is Record<string, unknown> => typeof one === 'object' && one !== null
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter(one => typeof one === 'string') : [])

function parsed(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null')
  } catch {
    return null
  }
}

function fileOf(one: unknown): File[] {
  if (!isRow(one) || typeof one.name !== 'string' || typeof one.type !== 'string' || typeof one.at !== 'number' || typeof one.base64 !== 'string') return []
  try {
    return [new File([Uint8Array.from(atob(one.base64), char => char.charCodeAt(0))], one.name, { type: one.type, lastModified: one.at })]
  } catch {
    return []
  }
}

export function readDraft(owner: string, storage: WordStorage = steadyStorage('session')): KeptDraft | null {
  const value = parsed(storage.getItem(keyOf(owner)))
  if (!isRow(value) || typeof value.text !== 'string') return null
  const names = strings(value.names)
  const contents = parsed(storage.getItem(filesKeyOf(owner)))
  // Only what the words name: the two are written one after the other
  const left = [...names]
  const files = (Array.isArray(contents) ? contents : []).flatMap(fileOf).filter(file => {
    const at = left.indexOf(file.name)
    if (at >= 0) left.splice(at, 1)
    return at >= 0
  })
  if (files.length === names.length) inStorage.set(owner, files)
  const { repository } = value
  return {
    text: value.text,
    files,
    repository: isRow(repository) && typeof repository.id === 'string' && typeof repository.fullName === 'string' && typeof repository.provider === 'string' ? (repository as unknown as ChatRepository) : null,
    lost: [...strings(value.lost), ...left],
  }
}
