/**
 * The documents a person gives with the first sentence of a spec (docs/cloud/home.md, "What is there already?"): they become
 * files of the project's knowledge, and the agent writes once they are read. A file that is not read in time, or cannot be
 * read, stops nothing: the spec begins without it, and the person is told which one it is.
 */
import { KNOWLEDGE_FILES_AT_ONCE, KNOWLEDGE_IMAGE_MAX_BYTES, type KnowledgeFile, type PlatformClient } from '@nexgile/platform-client'
import { formatBytes } from '../../format'
import { isUnsent, reasonAgainst } from '../knowledge/adding/line'
import { ownLine, type PlaceLineDeps } from '../knowledge/adding/lines'
import { PICK_KEYS } from '../knowledge/upload'

export interface FilesProblem {
  key: string
  values?: Record<string, string | number>
}

/** The files with the new ones, and why one of them was left out. A file that is there already is not added again. */
export function addDocuments(files: readonly File[], given: readonly File[]): { files: File[]; problem: FilesProblem | null } {
  const fresh = given.filter(file => !files.some(one => one.name === file.name && one.size === file.size && one.lastModified === file.lastModified))
  if (files.length + fresh.length > KNOWLEDGE_FILES_AT_ONCE) return { files: [...files], problem: { key: PICK_KEYS.count, values: { max: KNOWLEDGE_FILES_AT_ONCE } } }
  const looked = fresh.map(file => ({ file, reason: reasonAgainst(file, false) }))
  const first = looked.find(one => one.reason !== null)
  return {
    files: [...files, ...looked.flatMap(({ file, reason }) => (reason === null ? [file] : []))],
    problem: first ? { key: PICK_KEYS[first.reason!], values: { name: first.file.name, size: formatBytes(KNOWLEDGE_IMAGE_MAX_BYTES) } } : null,
  }
}

/** How often the places are looked at while they are copied, and how long the spec waits for all documents to be read. */
export const READ_POLL_MS = 1_500
export const READ_WAIT_MS = 90_000
/** A line that is away for so long ends the start: the person sees why, and can press again. */
const AWAY_MS = 30_000

export interface ReadDocuments {
  /** The agent can work from these. */
  ready: KnowledgeFile[]
  /** Not read yet when the time was over: the agent finds them in a later draft. */
  late: string[]
  /** Refused for a secret in them, or nothing could be read. The project's knowledge says why. */
  unreadable: string[]
  /** All that are files of the project now, also those that are late or could not be read. The names of `refused` are the others: no file was made of them. */
  files: KnowledgeFile[]
  refused: string[]
}

export interface DocumentDeps extends PlaceLineDeps {
  client: Pick<PlatformClient, 'call'>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  /** Shorter in tests. */
  most?: { read: number; away: number }
}

const isWorking = (file: KnowledgeFile): boolean => file.status === 'uploading' || file.status === 'processing'

/** Copies the files into the project and waits until they are read. `onRead` says how many of them are. */
export async function readDocuments(deps: DocumentDeps, scope: { orgId: string; projectId: string }, files: readonly File[], onRead: (read: number) => void = () => {}): Promise<ReadDocuments> {
  const { client, most = { read: READ_WAIT_MS, away: AWAY_MS } } = deps
  const line = ownLine(client, scope.orgId, deps)
  const found = () => line.snapshot().entries.flatMap(entry => (entry.state === 'sent' && entry.file ? [entry.file] : []))
  let failed: { error: unknown } | null = null
  await new Promise<void>(resolve => {
    const timers: { away?: ReturnType<typeof setTimeout>; read?: ReturnType<typeof setTimeout> } = {}
    let read = 0
    const end = () => {
      clearTimeout(timers.away)
      clearTimeout(timers.read)
      stop()
      resolve()
    }
    const look = () => {
      const { entries, question, pause } = line.snapshot()
      // as many of them as have room, in the order in which they were chosen
      if (question) return line.answerQuestion(true)
      if (pause === null) timers.away = void clearTimeout(timers.away)
      else timers.away ??= setTimeout(() => {
        failed = { error: line.waitsFor ?? new Error('the documents were not sent') }
        end()
      }, most.away)
      const now = found().filter(file => !isWorking(file)).length
      if (now !== read) onRead((read = now))
      if (line.isLooking || entries.some(entry => isUnsent(entry.state))) return
      timers.read ??= setTimeout(end, most.read)
      if (!found().some(isWorking)) end()
    }
    const stop = line.subscribe(look)
    line.add(files.map(file => ({ file, path: null })), { projectId: scope.projectId, folderId: null }, { recordings: false, isAnyway: true })
  })
  if (failed) {
    line.stop()
    throw (failed as { error: unknown }).error
  }
  const here = found()
  const taken = new Set<unknown>(line.snapshot().entries.flatMap(entry => (entry.state === 'sent' ? [line.givenFor(entry.id)] : [])))
  const refused = files.filter(file => !taken.has(file)).map(file => file.name)
  return {
    ready: here.filter(file => file.status === 'ready'),
    late: here.filter(isWorking).map(file => file.name),
    unreadable: [...refused, ...here.filter(file => !isWorking(file) && file.status !== 'ready').map(file => file.name)],
    files: here,
    refused,
  }
}

/** Waits until the first copy of these places is here, at most as long as for a person's own files. The agent finds what came later in its next draft. */
export async function placesRead(deps: Pick<DocumentDeps, 'client' | 'sleep' | 'now'>, scope: { orgId: string; projectId: string }, sourceIds: readonly string[]): Promise<void> {
  const { client, sleep = ms => new Promise(done => setTimeout(done, ms)), now = Date.now } = deps
  const end = now() + READ_WAIT_MS
  for (;;) {
    const sources = await client.call('specs.knowledge.project.sources.list', { params: scope }).then(answer => answer.sources, () => null)
    const working = sources === null || sources.some(source => sourceIds.includes(source.id) && source.sync !== null && (source.sync.run === null || source.sync.run.finishedAt === null))
    if (!working || now() >= end) return
    await sleep(READ_POLL_MS)
  }
}
