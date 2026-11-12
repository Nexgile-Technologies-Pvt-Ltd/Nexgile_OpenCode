/**
 * Continuous sync for one workspace: watches the Claude Code and workspace
 * folders, runs a pass shortly after anything changes, and re-checks on a
 * timer in case an event was missed (network drives, folders that appear
 * later, editors that replace files).
 *
 * Watchers are plain non-recursive fs.watch handles, one per folder down to a
 * small depth, so this behaves the same on macOS, Windows and Linux and never
 * walks into node_modules. A folder that does not exist yet is covered by
 * watching its nearest existing parent for that name.
 */

import { existsSync, readdirSync, statSync, watch, type FSWatcher } from 'fs';
import { basename, dirname, isAbsolute, join } from 'path';
import {
  buildClaudeCodeSyncStatus,
  getClaudeCodeSyncWatchRoots,
  resolveClaudeCodeSyncConflict,
  reviewClaudeCodeSyncItem,
  runClaudeCodeSync,
  type ClaudeCodeSyncContext,
  type ClaudeCodeSyncRunResult,
  type SyncWatchRoot,
} from './engine.ts';
import { SYNC_SKIPPED_ENTRIES } from './discovery.ts';
import { readSyncState, updateSyncSettings } from './state.ts';
import type { ClaudeCodeSyncSettingsPatch, ClaudeCodeSyncSide, ClaudeCodeSyncStatus } from './types.ts';

export interface ClaudeCodeSyncServiceOptions {
  /** Wait after the last change before a pass */
  debounceMs?: number;
  /** Longest wait after the first change while changes keep coming */
  maxWaitMs?: number;
  /** Re-check interval while sync is on */
  pollMs?: number;
  /** Most folders watched (the timer still covers the rest) */
  maxWatchers?: number;
  onStatus?: (status: ClaudeCodeSyncStatus) => void;
  /** After a pass that changed something in the workspace */
  onSynced?: (result: ClaudeCodeSyncRunResult) => void;
  log?: (message: string) => void;
}

interface WatchSpec {
  dir: string;
  names?: Set<string>;
}

/** Expand watch roots into the folders to watch */
export function expandWatchRoots(roots: SyncWatchRoot[], maxWatchers = 1500): WatchSpec[] {
  const specs = new Map<string, WatchSpec>();
  const add = (dir: string, names?: string[]) => {
    const existing = specs.get(dir);
    if (existing) {
      // An unfiltered watch on the same folder covers any filter
      if (!names || !existing.names) existing.names = undefined;
      else for (const n of names) existing.names.add(n);
      return;
    }
    if (specs.size >= maxWatchers) return;
    specs.set(dir, { dir, names: names ? new Set(names) : undefined });
  };
  const walk = (dir: string, depth: number) => {
    add(dir);
    if (depth <= 0) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (SYNC_SKIPPED_ENTRIES.has(entry)) continue;
      const full = join(dir, entry);
      try {
        if (statSync(full).isDirectory()) walk(full, depth - 1);
      } catch {
        // vanished
      }
    }
  };
  for (const root of roots) {
    if (existsSync(root.path)) {
      if (root.names) add(root.path, root.names);
      else walk(root.path, root.depth);
      continue;
    }
    // Watch the nearest existing parent for the first missing folder
    let child = root.path;
    let parent = dirname(child);
    while (parent !== child && !existsSync(parent)) {
      child = parent;
      parent = dirname(parent);
    }
    if (parent !== child) add(parent, [basename(child)]);
  }
  return Array.from(specs.values());
}

export class ClaudeCodeSyncService {
  private watchers = new Map<string, { watcher: FSWatcher; names?: Set<string> }>();
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the first change of the batch waiting for a pass was seen */
  private firstChangeAt: number | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private current: Promise<ClaudeCodeSyncRunResult> | null = null;
  private again = false;
  private stopped = true;
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly pollMs: number;
  private readonly maxWatchers: number;

  constructor(
    /** Called before each pass, so project folders are current */
    private readonly getContext: () => ClaudeCodeSyncContext,
    private readonly options: ClaudeCodeSyncServiceOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? 600;
    this.maxWaitMs = options.maxWaitMs ?? 5_000;
    this.pollMs = options.pollMs ?? 60_000;
    this.maxWatchers = options.maxWatchers ?? 1500;
  }

  get workspaceRoot(): string {
    return this.getContext().workspaceRoot;
  }

  get isWatching(): boolean {
    return !this.stopped;
  }

  get isRunning(): boolean {
    return this.current !== null;
  }

  status(): ClaudeCodeSyncStatus {
    return buildClaudeCodeSyncStatus(this.workspaceRoot, { watching: this.isWatching, running: this.isRunning });
  }

  /** Start watching (when sync is on) and run a first pass */
  start(): void {
    if (!readSyncState(this.workspaceRoot).settings.enabled) {
      this.stop();
      return;
    }
    if (this.stopped) {
      this.stopped = false;
      this.pollTimer = setInterval(() => this.trigger(), this.pollMs);
      this.pollTimer.unref?.();
    }
    this.refreshWatchers();
    void this.syncNow().catch(() => {});
  }

  stop(): void {
    this.stopped = true;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
    this.firstChangeAt = null;
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    for (const { watcher } of this.watchers.values()) watcher.close();
    this.watchers.clear();
  }

  /** Change the settings; turning sync on starts the watchers and a pass */
  async updateSettings(patch: ClaudeCodeSyncSettingsPatch): Promise<ClaudeCodeSyncStatus> {
    const settings = updateSyncSettings(this.workspaceRoot, patch);
    if (settings.enabled) {
      this.start();
      await this.current?.catch(() => {});
    } else {
      this.stop();
    }
    const status = this.status();
    this.options.onStatus?.(status);
    return status;
  }

  /**
   * A change was seen: run a pass once changes have stopped for the debounce window, but no later
   * than `maxWaitMs` after the first, so a stream of events cannot hold every pass off.
   */
  trigger(): void {
    if (this.stopped) return;
    const now = Date.now();
    this.firstChangeAt ??= now;
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    const wait = Math.max(0, Math.min(this.debounceMs, this.firstChangeAt + this.maxWaitMs - now));
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.firstChangeAt = null;
      void this.syncNow().catch(() => {});
    }, wait);
    this.debounceTimer.unref?.();
  }

  /** Run a pass now (queued behind a running one) */
  async syncNow(): Promise<ClaudeCodeSyncRunResult> {
    if (this.current) {
      this.again = true;
      return this.current;
    }
    this.current = this.runPass();
    this.options.onStatus?.(this.status());
    try {
      return await this.current;
    } finally {
      this.current = null;
      this.options.onStatus?.(this.status());
      if (this.again && !this.stopped) {
        this.again = false;
        this.trigger();
      }
    }
  }

  async resolveConflict(key: string, keep: ClaudeCodeSyncSide): Promise<ClaudeCodeSyncStatus> {
    await this.current?.catch(() => {});
    const result = await resolveClaudeCodeSyncConflict(this.getContext(), key, keep);
    this.afterPass(result);
    const status = this.status();
    this.options.onStatus?.(status);
    return status;
  }

  /** Install anyway or decline an item held for a security review (#66) */
  async reviewItem(key: string, decision: 'accept' | 'decline', contentHash: string): Promise<ClaudeCodeSyncStatus> {
    await this.current?.catch(() => {});
    const result = await reviewClaudeCodeSyncItem(this.getContext(), key, decision, contentHash);
    this.afterPass(result);
    const status = this.status();
    this.options.onStatus?.(status);
    return status;
  }

  private async runPass(): Promise<ClaudeCodeSyncRunResult> {
    const result = await runClaudeCodeSync(this.getContext());
    this.afterPass(result);
    return result;
  }

  private afterPass(result: ClaudeCodeSyncRunResult): void {
    const { counts, changes, errors } = result;
    if (counts.imported || counts.exported || counts.removed || errors.length) {
      this.options.log?.(`[ClaudeCodeSync] ${this.workspaceRoot}: imported ${counts.imported}, exported ${counts.exported}, removed ${counts.removed}, errors ${errors.length}`);
    }
    if (changes.skills || changes.plugins || changes.sources) this.options.onSynced?.(result);
    // New folders (a new skill, a new plugin) need their own watchers
    if (!this.stopped) this.refreshWatchers();
  }

  private refreshWatchers(): void {
    const ctx = this.getContext();
    const settings = readSyncState(ctx.workspaceRoot).settings;
    const specs = expandWatchRoots(getClaudeCodeSyncWatchRoots(ctx, settings), this.maxWatchers);
    const wanted = new Map(specs.map(spec => [spec.dir, spec]));
    for (const [dir, entry] of this.watchers) {
      const spec = wanted.get(dir);
      if (!spec || !sameNames(spec.names, entry.names)) {
        entry.watcher.close();
        this.watchers.delete(dir);
      }
    }
    for (const spec of specs) {
      if (this.watchers.has(spec.dir)) continue;
      try {
        const identity = folderIdentity(spec.dir);
        const watcher = watch(spec.dir, { persistent: false }, (_event, filename) => {
          // The folder was replaced (a pass copies a folder by deleting and re-creating it): on Windows
          // the old watcher then reports the folder's own path without end and misses later edits.
          // Let it go; the pass this starts watches the new folder.
          if ((!filename || isAbsolute(String(filename))) && folderIdentity(spec.dir) !== identity) {
            if (this.watchers.get(spec.dir)?.watcher === watcher) this.watchers.delete(spec.dir);
            watcher.close();
            this.trigger();
            return;
          }
          if (spec.names && filename && !spec.names.has(String(filename).split(/[\\/]/)[0]!)) return;
          this.trigger();
        });
        watcher.on('error', () => {
          watcher.close();
          this.watchers.delete(spec.dir);
          this.trigger();
        });
        this.watchers.set(spec.dir, { watcher, names: spec.names });
      } catch {
        // Folder vanished or cannot be watched: the timer covers it
      }
    }
  }
}

/** Which folder is at `dir` now (a folder deleted and made again is another one); undefined when none is. */
function folderIdentity(dir: string): string | undefined {
  try {
    const stat = statSync(dir);
    return `${stat.ino}:${stat.birthtimeMs}`;
  } catch {
    return undefined;
  }
}

function sameNames(a?: Set<string>, b?: Set<string>): boolean {
  if (!a || !b) return !a && !b;
  if (a.size !== b.size) return false;
  for (const n of a) if (!b.has(n)) return false;
  return true;
}

/** One service per workspace */
export class ClaudeCodeSyncRegistry {
  private services = new Map<string, ClaudeCodeSyncService>();

  constructor(
    private readonly createContext: (workspaceId: string) => ClaudeCodeSyncContext | null,
    private readonly createOptions: (workspaceId: string) => ClaudeCodeSyncServiceOptions,
  ) {}

  get(workspaceId: string): ClaudeCodeSyncService | null {
    const existing = this.services.get(workspaceId);
    if (existing) return existing;
    const first = this.createContext(workspaceId);
    if (!first) return null;
    const service = new ClaudeCodeSyncService(
      () => this.createContext(workspaceId) ?? first,
      this.createOptions(workspaceId),
    );
    this.services.set(workspaceId, service);
    return service;
  }

  /** Start the services of workspaces that have sync on */
  startEnabled(workspaceIds: string[]): void {
    for (const id of workspaceIds) {
      const ctx = this.createContext(id);
      if (ctx && readSyncState(ctx.workspaceRoot).settings.enabled) this.get(id)?.start();
    }
  }

  stopAll(): void {
    for (const service of this.services.values()) service.stop();
    this.services.clear();
  }
}
