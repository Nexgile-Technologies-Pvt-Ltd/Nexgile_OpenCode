/**
 * One codebase index per workspace folder, shared by every session that works in it.
 *
 * Indexes are created on first use (the `#` menu warms one up when it opens) and disposed after
 * an hour without use, or when more than a few folders are open, least recently used first, so
 * watchers do not pile up.
 */

import { join, resolve } from 'node:path'
import { CONFIG_DIR } from '../config/paths.ts'
import { CodebaseIndex, type CodebaseIndexLogger, type CodebaseIndexOptions } from './codebase-index.ts'

const MAX_OPEN_INDEXES = 6
const IDLE_DISPOSE_MS = 60 * 60 * 1000

interface Entry {
  index: CodebaseIndex
  lastUsed: number
}

const entries = new Map<string, Entry>()
let sweepTimer: ReturnType<typeof setInterval> | null = null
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
  if (entries.size === 0 && sweepTimer) {
    clearInterval(sweepTimer)
    sweepTimer = null
  }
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
