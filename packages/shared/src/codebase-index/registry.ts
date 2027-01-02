/**
 * One codebase index per workspace folder, shared by every session that works in it.
 *
 * Indexes are created on first use (the `#` menu warms one up when it opens) and disposed after
 * an hour without use, or when more than a few folders are open, least recently used first, so
 * watchers do not pile up. Neither do the copies on the disk: `tidyCodebaseIndexes`.
 */

import { existsSync } from 'node:fs'
import { open, readdir, rm, stat, utimes } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { CONFIG_DIR } from '../config/paths.ts'
import { CodebaseIndex, indexCacheFileName, type CodebaseIndexLogger, type CodebaseIndexOptions } from './codebase-index.ts'

const MAX_OPEN_INDEXES = 6
const IDLE_DISPOSE_MS = 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
/** A copy that nobody has used for so long goes: the index is built again when somebody asks for it. */
const COPY_UNUSED_MS = 30 * DAY_MS
/** What a process that was ended left half written. */
const HALF_WRITTEN_MS = 60 * 60 * 1000
/** The start of a copy says whose it is: `{"version":19,"root":"/work/app",`. */
const ROOT_OF_COPY = /^\{"version":\d+,"root":("(?:[^"\\]|\\.)*")/

interface Entry {
  index: CodebaseIndex
  lastUsed: number
}

const entries = new Map<string, Entry>()
let sweepTimer: ReturnType<typeof setInterval> | null = null
let tidiedAt = -Infinity
let tidying: Promise<TidiedCopies> | null = null
let defaultOptions: CodebaseIndexOptions = {}

/** Where persisted indexes live. */
export function codebaseIndexCacheDir(): string {
  return join(CONFIG_DIR, 'codebase-index')
}

/** Sets options for indexes created from now on (logger, limits). */
export function configureCodebaseIndexes(options: CodebaseIndexOptions & { logger?: CodebaseIndexLogger }): void {
  defaultOptions = { ...defaultOptions, ...options }
}

function normalizeRoot(root: string): string {
  const resolved = resolve(root)
  return resolved.length > 1 ? resolved.replace(/[\\/]+$/, '') : resolved
}

function sweep(): void {
  const now = Date.now()
  for (const [root, entry] of entries) {
    if (now - entry.lastUsed > IDLE_DISPOSE_MS) {
      entry.index.dispose()
      entries.delete(root)
    }
  }
  if (now - tidiedAt > DAY_MS || [...entries.keys()].some(root => !existsSync(root))) void tidyCodebaseIndexes()
  if (entries.size === 0 && sweepTimer) {
    clearInterval(sweepTimer)
    sweepTimer = null
  }
}

export interface TidiedCopies {
  files: number
  bytes: number
}

/** The folder that the copy at `path` is of; null when its start does not say so. */
async function rootOfCopy(path: string): Promise<string | null> {
  const file = await open(path, 'r')
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(16_384), 0, 16_384, 0)
    const root = ROOT_OF_COPY.exec(buffer.toString('utf8', 0, bytesRead))?.[1]
    return root ? (JSON.parse(root) as string) : null
  } finally {
    await file.close()
  }
}

/**
 * Lets go of the indexes of folders that are gone, in memory and on the disk. Each thread has a folder of its own, and the copy of
 * its index takes as much room as a tenth of the code: without this, a month of threads left gigabytes that nobody could use.
 *
 * A folder of the app's own (`CONFIG_DIR`, where threads work) is gone for good once it is not there. Any other may be on a drive
 * that is not plugged in, so its copy stays for 30 days after the last use, as does one whose folder is there.
 */
export function tidyCodebaseIndexes(dir = codebaseIndexCacheDir(), now = Date.now()): Promise<TidiedCopies> {
  // Threads often end together: whoever asks while it runs gets a run that began after they asked
  const before = tidying
  const run = (async () => {
    await before?.catch(() => undefined)
    return await tidy(dir, now)
  })()
  tidying = run
  const ended = () => { if (tidying === run) tidying = null }
  run.then(ended, ended)
  return run
}

async function tidy(dir: string, now: number): Promise<TidiedCopies> {
  tidiedAt = now
  for (const [root, { index }] of entries) {
    if (existsSync(root)) continue
    entries.delete(root)
    index.dispose()
    // What it still writes is there before the copies are looked at
    await index.saved().catch(() => undefined)
  }
  const tidied: TidiedCopies = { files: 0, bytes: 0 }
  const own = CONFIG_DIR + sep
  for (const name of await readdir(dir).catch(() => [] as string[])) {
    const path = join(dir, name)
    try {
      const { size, mtimeMs } = await stat(path)
      const unused = now - mtimeMs
      if (name.endsWith('.tmp')) {
        if (unused < HALF_WRITTEN_MS) continue
      } else if (!name.endsWith('.json')) continue
      else if (unused < COPY_UNUSED_MS) {
        const root = await rootOfCopy(path)
        if (!root?.startsWith(own) || existsSync(root)) continue
      }
      await rm(path, { force: true })
      tidied.files += 1
      tidied.bytes += size
    } catch {
      // Gone meanwhile, or held by another program: the next time
    }
  }
  if (tidied.files > 0) defaultOptions.logger?.info(`[codebase-index] removed ${tidied.files} copies of folders that nobody uses any more (${Math.round(tidied.bytes / 2 ** 20)} MB)`)
  return tidied
}

/** The index of a folder, created (not yet built) when there is none. Call `ensureReady()` or `search()`. */
export function getCodebaseIndex(root: string): CodebaseIndex {
  const key = normalizeRoot(root)
  const existing = entries.get(key)
  if (existing) {
    existing.lastUsed = Date.now()
    return existing.index
  }
  if (entries.size >= MAX_OPEN_INDEXES) {
    const oldest = [...entries.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]
    if (oldest) {
      oldest[1].index.dispose()
      entries.delete(oldest[0])
    }
  }
  const index = new CodebaseIndex(key, { cacheDir: codebaseIndexCacheDir(), ...defaultOptions })
  entries.set(key, { index, lastUsed: Date.now() })
  // A copy is written only when something changed: this says that it is used
  const used = new Date()
  void utimes(join(codebaseIndexCacheDir(), indexCacheFileName(key)), used, used).catch(() => undefined)
  if (!sweepTimer) {
    sweepTimer = setInterval(sweep, 5 * 60 * 1000)
    sweepTimer.unref?.()
  }
  return index
}

/** The index of a folder if one is open, without creating it. */
export function peekCodebaseIndex(root: string): CodebaseIndex | undefined {
  return entries.get(normalizeRoot(root))?.index
}

/** Disposes every open index (app shutdown, tests). */
export function disposeAllCodebaseIndexes(): void {
  for (const entry of entries.values()) entry.index.dispose()
  entries.clear()
  if (sweepTimer) {
    clearInterval(sweepTimer)
    sweepTimer = null
  }
}
