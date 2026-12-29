/**
 * The documents a person gives with the first sentence of a spec (docs/cloud/home.md, "What is there already?"): they become
 * files of the project's knowledge, and the agent writes once they are read. A file that is not read in time, or cannot be
 * read, stops nothing: the spec begins without it, and the person is told which one it is.
 */
import { KNOWLEDGE_FILES_PER_REQUEST, KNOWLEDGE_IMAGE_MAX_BYTES, type KnowledgeFile, type PlatformClient } from '@nexgile/platform-client'
import { formatBytes } from '../../format'
import { inUploadGroups, PICK_KEYS, sortPick, uploadKnowledgeFiles, type KnowledgeUploadDeps } from '../knowledge/upload'

export interface FilesProblem {
  key: string
  values?: Record<string, string | number>
}

/** The files with the new ones, and why one of them was left out. A file that is there already is not added again. */
export function addDocuments(files: readonly File[], given: readonly File[]): { files: File[]; problem: FilesProblem | null } {
  const fresh = given.filter(file => !files.some(one => one.name === file.name && one.size === file.size && one.lastModified === file.lastModified))
  if (files.length + fresh.length > KNOWLEDGE_FILES_PER_REQUEST) return { files: [...files], problem: { key: PICK_KEYS.count, values: { max: KNOWLEDGE_FILES_PER_REQUEST } } }
  const { taken, refused } = sortPick(fresh)
  const first = refused[0]
  return {
    files: [...files, ...(taken as File[])],
    problem: first ? { key: PICK_KEYS[first.reason], values: { name: first.file.name, size: formatBytes(KNOWLEDGE_IMAGE_MAX_BYTES) } } : null,
  }
}

/** How often a file is looked at while it is read, and how long the spec waits for all of them. */
export const READ_POLL_MS = 1_500
export const READ_WAIT_MS = 90_000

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

export interface DocumentDeps extends KnowledgeUploadDeps {
  client: Pick<PlatformClient, 'call'>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}

const isWorking = (file: KnowledgeFile): boolean => file.status === 'uploading' || file.status === 'processing'

/** Copies the files into the project and waits until they are read. `onRead` says how many of them are. */
export async function readDocuments(deps: DocumentDeps, scope: { orgId: string; projectId: string }, files: readonly File[], onRead: (read: number) => void = () => {}): Promise<ReadDocuments> {
  const { client, sleep = ms => new Promise(done => setTimeout(done, ms)), now = Date.now } = deps
  const refused: string[] = []
  let found: KnowledgeFile[] = []
  for (const group of inUploadGroups(files)) {
    found.push(...(await uploadKnowledgeFiles(deps, scope, group, {
      onRefused: file => refused.push(file.name),
      onUnconfirmed: file => refused.push(file.name),
    })))
  }
  const end = now() + READ_WAIT_MS
  while (found.some(isWorking) && now() < end) {
    await sleep(READ_POLL_MS)
    // One that does not answer is asked again: the file is there, and only its state is not known
    found = await Promise.all(found.map(file => (isWorking(file) ? client.call('specs.knowledge.get', { params: { orgId: scope.orgId, fileId: file.id } }).then(answer => answer.file, () => file) : file)))
    onRead(found.filter(file => !isWorking(file)).length)
  }
  return {
    ready: found.filter(file => file.status === 'ready'),
    late: found.filter(isWorking).map(file => file.name),
    unreadable: [...refused, ...found.filter(file => !isWorking(file) && file.status !== 'ready').map(file => file.name)],
    files: found,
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
