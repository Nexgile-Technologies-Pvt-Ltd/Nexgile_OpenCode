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

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { randomUUID } from 'crypto'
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

/** A new id for a thread (`thr_…`) or a chat entry (`msg_…`). */
export function newThreadsId(prefix: 'thr' | 'msg'): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`
}

/** `threads.json`; a project that never ran a thread has none, which reads as no threads. */
export function readThreadsIndex(workspaceRootPath: string, projectSlug: string): ThreadsIndex {
  const file = projectThreadsPaths(workspaceRootPath, projectSlug).threads
  if (!existsSync(file)) return emptyIndex()
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, 'utf-8'))
  } catch (error) {
    throw new ThreadsRecordError(file, 'not_json', error instanceof Error ? error.message : undefined)
  }
  const version = (raw as { version?: unknown } | null)?.version
  if (typeof version === 'number' && version > THREADS_STATE_VERSION) {
    throw new ThreadsRecordError(file, 'newer_version', `version ${version}`)
  }
  const parsed = threadsIndexSchema.safeParse(raw)
  if (!parsed.success) throw new ThreadsRecordError(file, 'invalid', parsed.error.issues[0]?.message)
  return parsed.data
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
  const draft = structuredClone(current.threads)
  const next = change(draft) ?? draft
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
  const draft = structuredClone(readThreadsIndex(workspaceRootPath, projectSlug))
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
  appendFileSync(paths.chat, `${JSON.stringify(valid)}\n`)
  return valid
}

/** Rewrites the whole chat (an edited or deleted message), atomically. */
export function writeProjectChat(workspaceRootPath: string, projectSlug: string, entries: ProjectChatEntry[]): void {
  const valid = entries.map(e => projectChatEntrySchema.parse(e))
  const paths = projectThreadsPaths(workspaceRootPath, projectSlug)
  mkdirSync(paths.dir, { recursive: true })
  atomicWriteFileSync(paths.chat, valid.map(e => `${JSON.stringify(e)}\n`).join(''))
}
