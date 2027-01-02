/**
 * Thread records on disk (THR-01, issue #142): `{workspace}/projects/{slug}/threads/`, inside
 * the project's own folder, so deleting the project removes them and archiving keeps them.
 *
 * - `threads.json` is written atomically (temp file, then rename): a crash leaves the old file
 *   or the new one. A file that cannot be read, or one written by a newer version, is refused
 *   (`ThreadsRecordError`) and never overwritten by an update.
 * - `chat.jsonl` is appended one entry per line; a torn or unreadable line is skipped on read.
 *
 * Every write goes through the schema in ./types.ts, which drops fields it does not know.
 * Nothing here holds a secret. Node only.
 */

import { existsSync, mkdirSync, readFileSync, statSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
import { appendLinesSync } from '../utils/append-lines.ts'
import { noteBrokenFile } from '../utils/broken-files.ts'
import { atomicWriteFileSync } from '../utils/files.ts'
import { getProjectPath } from '../projects/storage.ts'
import {
  THREADS_STATE_VERSION,
  projectChatEntrySchema,
  threadRecordSchema,
  threadsIndexSchema,
  type ProjectChatEntry,
  type ThreadRecord,
  type ThreadsIndex,
} from './types.ts'
import { recentMessages, type SentMessage } from './waits.ts'

export const THREADS_DIR_NAME = 'threads'
export const THREADS_INDEX_FILE = 'threads.json'
export const PROJECT_CHAT_FILE = 'chat.jsonl'

/** The folder of a project's thread records. */
export function getProjectThreadsPath(workspaceRootPath: string, projectSlug: string): string {
  return join(getProjectPath(workspaceRootPath, projectSlug), THREADS_DIR_NAME)
}

/** The files of a project's thread records. */
export function projectThreadsPaths(workspaceRootPath: string, projectSlug: string) {
  const dir = getProjectThreadsPath(workspaceRootPath, projectSlug)
  return { dir, threads: join(dir, THREADS_INDEX_FILE), chat: join(dir, PROJECT_CHAT_FILE) }
}

export type ThreadsRecordProblem = 'not_json' | 'invalid' | 'newer_version'

/** A record that cannot be read: refused, never half-read and never overwritten by an update. */
export class ThreadsRecordError extends Error {
  constructor(
    readonly file: string,
    readonly reason: ThreadsRecordProblem,
    detail?: string,
  ) {
    super(`Threads record ${file} is unreadable (${reason})${detail ? `: ${detail}` : ''}`)
    this.name = 'ThreadsRecordError'
  }
}

function emptyIndex(): ThreadsIndex {
  return { version: THREADS_STATE_VERSION, threads: [] }
}

/** A new id for a thread (`thr_…`), a chat entry (`msg_…`), a goal (`goal_…`) or a value that was measured for it (`val_…`). */
export function newThreadsId(prefix: 'thr' | 'msg' | 'goal' | 'val'): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

const KEPT_FILES = 100
/** What stands in each file, the one that was asked for last at the end. */
const kept = new Map<string, { as: string; index: ThreadsIndex }>()

/**
 * What stands in `threads.json`, read and checked once for each version of the file: a turn of a thread asks for it dozens of times, and with fifty threads in
 * it that took more of the runner than everything else. Each write makes a new file, also one by another program. Nobody changes what this returns.
 */
function keptIndex(workspaceRootPath: string, projectSlug: string): ThreadsIndex {
  const file = projectThreadsPaths(workspaceRootPath, projectSlug).threads
  const is = statSync(file, { bigint: true, throwIfNoEntry: false })
  if (!is) {
    kept.delete(file)
    return emptyIndex()
  }
  const as = `${is.ino} ${is.size} ${is.mtimeNs} ${is.ctimeNs}`
  const known = kept.get(file)
  const index = known?.as === as ? known.index : readFromDisk(file)
  kept.delete(file)
  kept.set(file, { as, index })
  if (kept.size > KEPT_FILES) kept.delete(kept.keys().next().value!)
  return index
}

function readFromDisk(file: string): ThreadsIndex {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf-8'))
  } catch (error) {
    if (error instanceof SyntaxError) noteBrokenFile(file)
    throw new ThreadsRecordError(file, 'not_json', error instanceof Error ? error.message : undefined)
  }
  const version = (raw as { version?: unknown } | null)?.version
  if (typeof version === 'number' && version > THREADS_STATE_VERSION) {
    throw new ThreadsRecordError(file, 'newer_version', `version ${version}`)
  }
  const parsed = threadsIndexSchema.safeParse(raw)
  if (!parsed.success) {
    noteBrokenFile(file)
    throw new ThreadsRecordError(file, 'invalid', parsed.error.issues[0]?.message)
  }
  return parsed.data
}

/** `threads.json`; a project that never ran a thread has none, which reads as no threads. What it returns belongs to whoever asked. */
export function readThreadsIndex(workspaceRootPath: string, projectSlug: string): ThreadsIndex {
  return structuredClone(keptIndex(workspaceRootPath, projectSlug))
}

/**
 * The threads for whoever asks again and again and only reads: also the copy of a record with a thousand of them takes some time, and a pass over its stacks asks
 * for every part. Nobody changes what this returns.
 */
export function threadsToRead(workspaceRootPath: string, projectSlug: string): readonly ThreadRecord[] {
  return keptIndex(workspaceRootPath, projectSlug).threads
}

/** Writes `threads.json` atomically, after validating it. */
export function writeThreadsIndex(workspaceRootPath: string, projectSlug: string, index: ThreadsIndex): ThreadsIndex {
  const valid = threadsIndexSchema.parse(index)
  const paths = projectThreadsPaths(workspaceRootPath, projectSlug)
  mkdirSync(paths.dir, { recursive: true })
  atomicWriteFileSync(paths.threads, `${JSON.stringify(valid, null, 2)}\n`)
  return valid
}

/**
 * Reads, changes and writes the threads in one step (synchronous, so two changes in this
 * process never interleave). Refuses when the file cannot be read.
 */
export function updateThreads(
  workspaceRootPath: string,
  projectSlug: string,
  change: (threads: ThreadRecord[]) => ThreadRecord[] | void,
): ThreadRecord[] {
  const current = readThreadsIndex(workspaceRootPath, projectSlug)
  const next = change(current.threads) ?? current.threads
  return writeThreadsIndex(workspaceRootPath, projectSlug, { ...current, version: THREADS_STATE_VERSION, threads: next }).threads
}

/**
 * Reads, changes and writes the whole `threads.json` (the threads and the project's coordinator
 * and first-open marks) in one synchronous step. Refuses when the file cannot be read.
 */
export function updateThreadsIndex(
  workspaceRootPath: string,
  projectSlug: string,
  change: (index: ThreadsIndex) => ThreadsIndex | void,
): ThreadsIndex {
  const draft = readThreadsIndex(workspaceRootPath, projectSlug)
  const next = change(draft) ?? draft
  return writeThreadsIndex(workspaceRootPath, projectSlug, { ...next, version: THREADS_STATE_VERSION })
}

/** One thread, validated (fields it does not know are dropped). */
export function parseThreadRecord(record: unknown): ThreadRecord {
  return threadRecordSchema.parse(record)
}

/**
 * The project chat. A line that is not a whole, valid entry (the torn last line of a crash, or
 * one written by a newer version) is skipped, so the rest still reads.
 */
export function readProjectChat(workspaceRootPath: string, projectSlug: string): ProjectChatEntry[] {
  const file = projectThreadsPaths(workspaceRootPath, projectSlug).chat
  if (!existsSync(file)) return []
  const entries: ProjectChatEntry[] = []
  for (const line of readFileSync(file, 'utf-8').split('\n')) {
    if (!line.trim()) continue
    try {
      const parsed = projectChatEntrySchema.safeParse(JSON.parse(line))
      if (parsed.success) entries.push(parsed.data)
    } catch {
      // a torn line
    }
  }
  return entries
}

/** Appends one entry to the project chat, after validating it. */
export function appendProjectChatEntry(
  workspaceRootPath: string,
  projectSlug: string,
  entry: ProjectChatEntry,
): ProjectChatEntry {
  const valid = projectChatEntrySchema.parse(entry)
  const paths = projectThreadsPaths(workspaceRootPath, projectSlug)
  mkdirSync(paths.dir, { recursive: true })
  appendLinesSync(paths.chat, `${JSON.stringify(valid)}\n`)
  return valid
}

/** Rewrites the whole chat (an edited or deleted message), atomically. */
export function writeProjectChat(workspaceRootPath: string, projectSlug: string, entries: ProjectChatEntry[]): void {
  const valid = entries.map(e => projectChatEntrySchema.parse(e))
  const paths = projectThreadsPaths(workspaceRootPath, projectSlug)
  mkdirSync(paths.dir, { recursive: true })
  atomicWriteFileSync(paths.chat, valid.map(e => `${JSON.stringify(e)}\n`).join(''))
}

/** THR-10: `message-limits.json`, the messages threads sent each other in the last hour. */
export const THREAD_MESSAGE_LOG_FILE = 'message-limits.json'

/** THR-10: the messages sent in the last hour (an unreadable file reads as none: the limits start again). */
export function readThreadMessageLog(workspaceRootPath: string, projectSlug: string, now = Date.now()): SentMessage[] {
  const file = join(getProjectThreadsPath(workspaceRootPath, projectSlug), THREAD_MESSAGE_LOG_FILE)
  if (!existsSync(file)) return []
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as { sent?: unknown }
    const sent = Array.isArray(parsed.sent) ? parsed.sent : []
    return recentMessages(sent.filter((m): m is SentMessage =>
      !!m && typeof m === 'object' && typeof (m as SentMessage).from === 'string' && typeof (m as SentMessage).to === 'string'
      && typeof (m as SentMessage).at === 'number' && typeof (m as SentMessage).hash === 'string'), now)
  } catch {
    return []
  }
}

/** THR-10: records one message sent, dropping what is older than an hour. */
export function recordThreadMessage(workspaceRootPath: string, projectSlug: string, message: SentMessage): void {
  const dir = getProjectThreadsPath(workspaceRootPath, projectSlug)
  mkdirSync(dir, { recursive: true })
  const sent = [...readThreadMessageLog(workspaceRootPath, projectSlug, message.at), message]
  atomicWriteFileSync(join(dir, THREAD_MESSAGE_LOG_FILE), `${JSON.stringify({ version: 1, sent }, null, 2)}\n`)
}

/** THR-23: `reminders.json`, the waits on the person that were raised once more: each thread's id, and what it waits on. */
export const REMINDED_WAITS_FILE = 'reminders.json'

/** THR-23: the waits already raised once more (an unreadable file reads as none: each is raised again). */
export function readRemindedWaits(workspaceRootPath: string, projectSlug: string): Map<string, string> {
  const file = join(getProjectThreadsPath(workspaceRootPath, projectSlug), REMINDED_WAITS_FILE)
  if (!existsSync(file)) return new Map()
  try {
    const waits = (JSON.parse(readFileSync(file, 'utf-8')) as { waits?: unknown }).waits
    return new Map(Object.entries(waits ?? {}).filter((wait): wait is [string, string] => typeof wait[1] === 'string'))
  } catch {
    return new Map()
  }
}

export function writeRemindedWaits(workspaceRootPath: string, projectSlug: string, waits: ReadonlyMap<string, string>): void {
  const dir = getProjectThreadsPath(workspaceRootPath, projectSlug)
  mkdirSync(dir, { recursive: true })
  atomicWriteFileSync(join(dir, REMINDED_WAITS_FILE), `${JSON.stringify({ version: 1, waits: Object.fromEntries(waits) }, null, 2)}\n`)
}
