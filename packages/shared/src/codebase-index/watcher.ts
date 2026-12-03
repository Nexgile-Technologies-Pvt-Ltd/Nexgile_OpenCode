/**
 * Watches a folder tree for the codebase index and reports changed paths in batches.
 *
 * macOS and Windows watch the whole tree with one native recursive watcher (FSEvents /
 * ReadDirectoryChangesW), which is cheap. On Linux a recursive watch would put an inotify watch
 * on every folder, ignored ones (node_modules) included, so there the index watches only the
 * folders it indexed, one non-recursive watcher each, and adds folders as they appear.
 */

import { watch, type FSWatcher } from 'node:fs'
import { join } from 'node:path'

export interface TreeWatcherOptions {
  /** Batch window for change events. */
  debounceMs?: number
  /** Linux only: give up watching (the index then re-checks on use) above this many folders. */
  maxDirWatchers?: number
  /** Override for tests. */
  platform?: NodeJS.Platform
}

export class TreeWatcher {
  private recursive: FSWatcher | null = null
  private readonly dirWatchers = new Map<string, FSWatcher>()
  private pending = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private closed = false
  private readonly debounceMs: number
  private readonly maxDirWatchers: number
  private readonly platform: NodeJS.Platform

  constructor(
    private readonly root: string,
    /** Changed paths relative to the root ('' when the watcher could not tell which). */
    private readonly onChange: (relPaths: string[]) => void,
    /** The watcher stopped working (too many folders, permissions, OS limits). */
    private readonly onFailure: (error: Error) => void,
    options: TreeWatcherOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? 250
    this.maxDirWatchers = options.maxDirWatchers ?? 8000
    this.platform = options.platform ?? process.platform
  }

  get usesRecursiveWatcher(): boolean {
    return this.platform === 'darwin' || this.platform === 'win32'
  }

  /** Starts watching. `dirs` are the indexed folders (relative, '' for the root). */
  start(dirs: readonly string[]): boolean {
    try {
      if (this.usesRecursiveWatcher) {
        this.recursive = watch(this.root, { recursive: true, persistent: false }, (_event, filename) => {
          this.record(filename ? String(filename).replace(/\\/g, '/') : '')
        })
        this.recursive.on('error', err => this.fail(err))
        return true
      }
      if (dirs.length > this.maxDirWatchers) {
        this.fail(new Error(`Too many folders to watch (${dirs.length})`))
        return false
      }
      for (const dir of dirs) this.addDir(dir)
      return !this.closed
    } catch (err) {
      this.fail(err instanceof Error ? err : new Error(String(err)))
      return false
    }
  }

  /** Watches a folder that appeared (no-op with the recursive watcher). */
  addDir(dirRel: string): void {
    if (this.closed || this.usesRecursiveWatcher || this.dirWatchers.has(dirRel)) return
    if (this.dirWatchers.size >= this.maxDirWatchers) {
      this.fail(new Error('Too many folders to watch'))
      return
    }
    try {
      const watcher = watch(dirRel ? join(this.root, dirRel) : this.root, { persistent: false }, (_event, filename) => {
        if (!filename) return this.record(dirRel)
        const name = String(filename)
        this.record(dirRel ? `${dirRel}/${name}` : name)
      })
      watcher.on('error', () => {
        // The folder went away; its parent's watcher reports that.
        watcher.close()
        this.dirWatchers.delete(dirRel)
      })
      this.dirWatchers.set(dirRel, watcher)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      // A folder that vanished before we got to it is fine; running out of watches is not.
      if (code !== 'ENOENT' && code !== 'ENOTDIR' && code !== 'EACCES' && code !== 'EPERM') {
        this.fail(err instanceof Error ? err : new Error(String(err)))
      }
    }
  }

  /** Stops watching a removed folder and everything under it. */
  removeDir(dirRel: string): void {
    if (this.usesRecursiveWatcher) return
    for (const [dir, watcher] of this.dirWatchers) {
      if (dir === dirRel || dir.startsWith(`${dirRel}/`)) {
        watcher.close()
        this.dirWatchers.delete(dir)
      }
    }
  }

  get watchedDirCount(): number {
    return this.usesRecursiveWatcher ? (this.recursive ? 1 : 0) : this.dirWatchers.size
  }

  /**
   * Hands over at once the changes still waiting out the batch window. A search calls it so it
   * answers with every change the watcher has seen: `#codebase computeShip` typed right after a file
   * appeared asked before the batch was taken, found nothing, and the menu never asked again.
   */
  flush(): void {
    if (!this.timer) return
    clearTimeout(this.timer)
    this.timer = null
    const batch = [...this.pending]
    this.pending = new Set()
    if (batch.length > 0) this.onChange(batch)
  }

  close(): void {
    this.closed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.recursive?.close()
    this.recursive = null
    for (const watcher of this.dirWatchers.values()) watcher.close()
    this.dirWatchers.clear()
    this.pending.clear()
  }

  private record(relPath: string): void {
    if (this.closed) return
    this.pending.add(relPath)
    if (this.timer) return
    this.timer = setTimeout(() => this.flush(), this.debounceMs)
    this.timer.unref?.()
  }

  private fail(error: Error): void {
    if (this.closed) return
    this.close()
    this.onFailure(error)
  }
}
