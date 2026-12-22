/**
 * Project file watcher: turns file-system activity under a project folder into
 * File Create / File Save / File Delete events (E7-3, KR-86).
 *
 * `fs.watch` only reports "rename" (created, deleted or moved) and "change".
 * The watcher keeps the set of files it has seen, so it can tell a new file
 * (create) from a changed one (save) and a removed one (delete), including
 * editors that save by writing a temp file and renaming it over the original.
 * Events for one path are debounced, so a burst of writes is one Save.
 *
 * Folders that never hold project sources are skipped (`.git`, `node_modules`,
 * build output) and callers can add their own filter (the ignore files).
 */

import { existsSync, readdirSync, statSync, watch, type FSWatcher } from 'fs';
import { join, relative, resolve, sep } from 'path';
import { CODE_GRAPH_WORK_FOLDER } from '../code-graph/work-folder.ts';

export type ProjectFileEventType = 'create' | 'save' | 'delete';

export interface ProjectFileEvent {
  type: ProjectFileEventType;
  /** Absolute path. */
  path: string;
  /** Path relative to the project root, with forward slashes. */
  relativePath: string;
}

export interface ProjectFileWatcherOptions {
  projectRoot: string;
  onEvent: (event: ProjectFileEvent) => void;
  /** Extra filter: return true to ignore a path (relative, forward slashes). */
  isIgnored?: (relativePath: string) => boolean;
  /** Debounce per path in ms (default 300). */
  debounceMs?: number;
  /** Most files tracked; past it, unseen files count as created (default 200 000). */
  maxTrackedFiles?: number;
  onError?: (error: unknown) => void;
}

/** Folders whose contents never trigger file hooks. */
export const WATCHER_SKIPPED_DIRS = new Set([
  '.git', 'node_modules', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache',
  'coverage', '__pycache__', '.venv', 'venv', 'target', '.idea', '.gradle', '.DS_Store', CODE_GRAPH_WORK_FOLDER,
]);

function toRelative(root: string, path: string): string {
  return relative(root, path).split(sep).join('/');
}

/** True when any segment of the relative path is a skipped folder. */
export function isInSkippedDir(relativePath: string): boolean {
  return relativePath.split('/').some(segment => WATCHER_SKIPPED_DIRS.has(segment));
}

/**
 * Whether the path is a file, and its size and modification time when it is. A time in whole seconds (FAT, HFS+)
 * cannot tell two writes in one second apart, so it gives no stamp.
 */
function fileStamp(path: string): { file: boolean; stamp?: string } {
  try {
    const stats = statSync(path);
    if (!stats.isFile()) return { file: false };
    return { file: true, stamp: stats.mtimeMs % 1000 === 0 ? undefined : `${stats.size}:${stats.mtimeMs}` };
  } catch {
    return { file: false };
  }
}

export class ProjectFileWatcher {
  private readonly root: string;
  private readonly known = new Set<string>();
  /**
   * Each reported file's stamp when it was reported: a later event that finds the file unchanged reports nothing
   * (a file in a new folder is reported by the folder's event and comes again with its own, and macOS can report
   * a new file as created and then changed).
   */
  private readonly stamps = new Map<string, string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private watcher: FSWatcher | null = null;
  private readonly debounceMs: number;
  private readonly maxTracked: number;

  constructor(private readonly options: ProjectFileWatcherOptions) {
    this.root = resolve(options.projectRoot);
    this.debounceMs = options.debounceMs ?? 300;
    this.maxTracked = options.maxTrackedFiles ?? 200_000;
  }

  get projectRoot(): string {
    return this.root;
  }

  get isRunning(): boolean {
    return this.watcher !== null;
  }

  /** Scan the current files, then start watching. */
  start(): void {
    if (this.watcher) return;
    if (!existsSync(this.root)) throw new Error(`Project folder not found: ${this.root}`);
    this.scan();
    this.watcher = watch(this.root, { recursive: true }, (_eventType, filename) => {
      if (!filename) return;
      this.schedule(join(this.root, filename.toString()));
    });
    this.watcher.on('error', error => this.options.onError?.(error));
  }

  stop(): void {
    this.watcher?.close();
    this.watcher = null;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.known.clear();
    this.stamps.clear();
  }

  /** Report a change the caller knows about (e.g. a file the agent just wrote) without waiting for fs.watch. */
  notify(path: string): void {
    if (!this.watcher) return;
    this.schedule(resolve(this.root, path));
  }

  private ignored(rel: string): boolean {
    if (!rel || rel.startsWith('..')) return true;
    if (isInSkippedDir(rel)) return true;
    return this.options.isIgnored?.(rel) ?? false;
  }

  private scan(): void {
    const stack = [this.root];
    while (stack.length > 0 && this.known.size < this.maxTracked) {
      const dir = stack.pop()!;
      let entries: import('fs').Dirent[];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = join(dir, entry.name);
        const rel = toRelative(this.root, full);
        if (entry.isDirectory()) {
          if (!WATCHER_SKIPPED_DIRS.has(entry.name) && !this.options.isIgnored?.(rel)) stack.push(full);
        } else if (entry.isFile()) {
          this.known.add(full);
        }
      }
    }
  }

  private schedule(path: string): void {
    const rel = toRelative(this.root, path);
    if (this.ignored(rel)) return;
    const pending = this.timers.get(path);
    if (pending) clearTimeout(pending);
    this.timers.set(path, setTimeout(() => {
      this.timers.delete(path);
      this.resolveEvent(path, rel);
    }, this.debounceMs));
  }

  private resolveEvent(path: string, rel: string): void {
    const { file: existsNow, stamp } = fileStamp(path);
    const wasKnown = this.known.has(path);
    let type: ProjectFileEventType | null = null;
    if (existsNow) {
      if (wasKnown && stamp !== undefined && this.stamps.get(path) === stamp) return;
      type = wasKnown ? 'save' : 'create';
      if (!wasKnown) this.known.add(path);
      this.remember(path, stamp);
    } else if (wasKnown) {
      type = 'delete';
      this.known.delete(path);
      this.stamps.delete(path);
    } else if (!existsSync(path)) {
      // A folder was removed: every known file under it is deleted
      const prefix = path + sep;
      for (const knownPath of [...this.known]) {
        if (knownPath.startsWith(prefix)) {
          this.known.delete(knownPath);
          this.stamps.delete(knownPath);
          this.emit({ type: 'delete', path: knownPath, relativePath: toRelative(this.root, knownPath) });
        }
      }
      return;
    } else {
      // A new folder: report the files inside it as created
      this.scanNewFolder(path);
      return;
    }
    this.emit({ type, path, relativePath: rel });
  }

  private remember(path: string, stamp: string | undefined): void {
    if (stamp === undefined) this.stamps.delete(path);
    else this.stamps.set(path, stamp);
  }

  private scanNewFolder(dir: string): void {
    let entries: import('fs').Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      const rel = toRelative(this.root, full);
      if (this.ignored(rel)) continue;
      if (entry.isDirectory()) this.scanNewFolder(full);
      else if (entry.isFile() && !this.known.has(full)) {
        this.known.add(full);
        this.remember(full, fileStamp(full).stamp);
        this.emit({ type: 'create', path: full, relativePath: rel });
      }
    }
  }

  private emit(event: ProjectFileEvent): void {
    try {
      this.options.onEvent(event);
    } catch (error) {
      this.options.onError?.(error);
    }
  }
}
