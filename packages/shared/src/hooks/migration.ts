/**
 * One-time migration of OpenCode's hook files into hooks.json (MSH-20).
 *
 * Each scope's `<id>.json` hook files become entries of that scope's hooks.json:
 *
 *   <config dir>/hooks/<id>.json      → <config dir>/hooks.json
 *   <project>/.nexgile/hooks/<id>.json → <project>/.nexgile/hooks.json   (only once the folder is trusted)
 *
 * - The originals move to `hooks.migrated/` next to them (never deleted), with
 *   `migration-report.json`: every hook with its old trigger, its new event and
 *   what behaves differently. The Hooks panel and the Output panel show it.
 * - An existing hooks.json is merged into, never overwritten: its hooks and
 *   comments stay; a taken id gets `-migrated`. Past 64 hooks the rest are
 *   written disabled.
 * - One atomic write per scope. A failure leaves the originals where they were
 *   (nothing reads them any more, so they do not run) and the report shows the
 *   error with Retry.
 * - Idempotent: a scope with no hook files left has nothing to do, and a file
 *   already moved but not yet removed (a failure after the write) is not
 *   migrated twice.
 * - Approvals (MSH-15) carry over: a project hook approved as it was is approved
 *   as its hooks.json entry. Run history is re-keyed when an id changed.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from '../utils/guarded-fs.ts';
import { basename, dirname, join } from 'node:path';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { appendOutputLog } from '../output-logs/store.ts';
import { createProjectFile, makeProjectFolder, readProjectText, removeProjectFile, replaceProjectFile, writeProjectFile } from '../agent/core/project-files.ts';
import { hooksJsonPathFor } from './starter.ts';
import {
  HOOKS_JSON_MAX_HOOKS,
  parseHooksJsonDocument,
  parseHooksJsonHook,
  parseHooksJsonText,
  type HooksJsonScope,
} from './hooks-file.ts';
import { appendHooksJsonEntries, readHooksJsonEntries } from './jsonc-edit.ts';
import { hookDefinitionToEntry, HOOK_TRIGGER_EVENTS, type HookMigrationChange } from './legacy-convert.ts';
import { getHooksDir, listHookFileNames, readHookFile } from './legacy-files.ts';
import {
  approveHookFingerprints,
  computeHooksJsonFingerprint,
  getHookApprovalState,
  hooksJsonApprovalId,
} from './trust.ts';
import type { HookFileScope, HookRunRecord, HookTrigger } from './types.ts';

export const HOOKS_MIGRATED_DIR_NAME = 'hooks.migrated';
export const HOOK_MIGRATION_REPORT_FILE = 'migration-report.json';

/** One hook file, as the report lists it. */
export interface HookMigrationItem {
  /** The file's name without `.json`. */
  oldId: string;
  /** Its hooks.json id (absent when it was not migrated). */
  newId?: string;
  name: string;
  /** Absent when the file did not load. */
  oldTrigger?: HookTrigger;
  newEvent?: string;
  /** Whether the entry was written enabled. */
  enabled: boolean;
  /** `migrated`; `invalid` (the file did not load, it is kept in hooks.migrated/); `failed` (not written). */
  status: 'migrated' | 'invalid' | 'failed';
  changes: HookMigrationChange[];
  /** Why it did not load or was not written. */
  errors?: string[];
  /** sha256 of the original file, so a file already migrated is never migrated again. */
  sha256: string;
}

export interface HookMigrationReport {
  version: 1;
  scope: HookFileScope;
  status: 'migrated' | 'failed';
  /** When it ran (ms since epoch). */
  at: number;
  hooksJsonPath: string;
  migratedDir: string;
  items: HookMigrationItem[];
  /** What failed (status `failed`). */
  error?: string;
  /** Workspace folders whose run history was re-keyed to the new ids. */
  historyRekeyed?: string[];
}

/** Test seam: the atomic write of hooks.json (a forced failure). */
export type HooksJsonWriter = (filePath: string, content: string) => void;

let writerOverride: HooksJsonWriter | null = null;
/** Replace the hooks.json writer (tests: a forced write failure). `null` restores it. */
export function setHooksJsonWriterForTests(writer: HooksJsonWriter | null): void {
  writerOverride = writer;
}

/** The hooks.json of a scope: whoever reads it has the old or the new one. */
export function writeHooksJson(scope: HookFileScope, filePath: string, content: string): void {
  if (scope === 'global' || writerOverride) return writeFileAtomic(filePath, content);
  makeProjectFolder(dirname(filePath));
  replaceProjectFile(filePath, content);
}

/** Write a file atomically: a temp file next to it, then a rename. */
export function writeFileAtomic(filePath: string, content: string): void {
  if (writerOverride) {
    writerOverride(filePath, content);
    return;
  }
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, 'utf-8');
  try {
    renameSync(tmp, filePath);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

/** Where a scope's migrated hook files go: `hooks.migrated/` next to `hooks/`. */
export function getHooksMigratedDir(scope: HookFileScope, projectRoot: string): string {
  return join(dirname(getHooksDir(scope, projectRoot)), HOOKS_MIGRATED_DIR_NAME);
}

/** The scope's last migration report (null when it never ran). */
export function readHookMigrationReport(scope: HookFileScope, projectRoot: string): HookMigrationReport | null {
  const failed = failures.get(failureKey(scope, projectRoot));
  if (failed) return failed;
  try {
    const raw = JSON.parse(readProjectText(join(getHooksMigratedDir(scope, projectRoot), HOOK_MIGRATION_REPORT_FILE))) as HookMigrationReport;
    return raw && raw.version === 1 && Array.isArray(raw.items) ? raw : null;
  } catch {
    return null;
  }
}

/** Hook files waiting in a scope's `hooks/` folder. */
export function pendingHookFileCount(scope: HookFileScope, projectRoot: string): number {
  return listHookFileNames(getHooksDir(scope, projectRoot)).length;
}

/** Failed migrations of this process (the report file may be what could not be written). */
const failures = new Map<string, HookMigrationReport>();
function failureKey(scope: HookFileScope, projectRoot: string): string {
  return scope === 'global' ? 'global' : `project:${projectRoot}`;
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** A hooks.json id from a file name: lowercase, other characters as `-`. */
export function hooksJsonIdFromFileId(fileId: string): string {
  const id = fileId.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 64);
  return id || 'hook';
}

function freeId(base: string, taken: Set<string>): string {
  if (!taken.has(base)) return base;
  const stem = base.slice(0, 64 - '-migrated'.length);
  let id = `${stem}-migrated`;
  for (let n = 2; taken.has(id); n++) id = `${stem.slice(0, 64 - `-migrated-${n}`.length)}-migrated-${n}`;
  return id;
}

/** Copy a file into the migrated folder, under a name not taken there. `created`: false when an identical copy was there. */
function copyIntoMigrated(source: string, dir: string, text: string): { path: string; created: boolean } {
  makeProjectFolder(dir);
  const name = basename(source);
  let target = join(dir, name);
  for (let n = 2; existsSync(target); n++) {
    try {
      if (readProjectText(target) === text) return { path: target, created: false };
    } catch {
      // unreadable: take another name
    }
    target = join(dir, `${name.replace(/\.json$/, '')}.${n}.json`);
  }
  // What was read, and not what may be there by now
  createProjectFile(target, text);
  return { path: target, created: true };
}

function logReport(report: HookMigrationReport, projectRoot: string): void {
  const where = report.scope === 'global' ? 'global hooks' : `hooks of ${projectRoot}`;
  try {
    if (report.status === 'failed') {
      appendOutputLog({ channel: 'hooks', level: 'error', source: 'Hook migration', message: `Moving the ${where} into ${report.hooksJsonPath} failed: ${report.error ?? 'unknown error'}. The hook files were left in place and do not run; use Retry in the Hooks panel.` });
      return;
    }
    const lines = report.items.map(item => {
      const head = item.status === 'migrated'
        ? `${item.oldId}: ${item.oldTrigger} → ${item.newEvent}${item.newId !== item.oldId ? ` (id "${item.newId}")` : ''}${item.enabled ? '' : ', written disabled'}`
        : `${item.oldId}: not migrated (${(item.errors ?? []).join('; ')})`;
      return [head, ...item.changes.map(c => `  - ${c.message}`)].join('\n');
    });
    appendOutputLog({ channel: 'hooks', level: 'info', source: 'Hook migration', message: `Moved ${report.items.filter(i => i.status === 'migrated').length} ${where} into ${report.hooksJsonPath}; the originals are in ${report.migratedDir}.\n${lines.join('\n')}` });
  } catch {
    // Logging never breaks the migration
  }
}

export interface MigrateHookFilesOptions {
  platform?: NodeJS.Platform;
  /** Workspace folders whose run history to re-key when an id changes. */
  workspaceRootPaths?: readonly string[];
}

/**
 * Migrate one scope's hook files into its hooks.json. Returns the report, or
 * null when there was nothing to do (no hook files, or a project folder that
 * is not trusted).
 */
export function migrateHookFiles(scope: HookFileScope, projectRoot: string, options: MigrateHookFilesOptions = {}): HookMigrationReport | null {
  const dir = getHooksDir(scope, projectRoot);
  const names = listHookFileNames(dir);
  if (names.length === 0) return null;
  // A project's hooks move only once its folder is trusted (#15): until then they are neither moved nor run
  if (scope === 'project' && !isFolderTrusted(projectRoot)) return null;
  // A project at the config folder itself has the global files
  if (scope === 'project' && dir === getHooksDir('global', projectRoot)) return null;

  const hooksJsonPath = hooksJsonPathFor(scope, projectRoot);
  const migratedDir = getHooksMigratedDir(scope, projectRoot);
  const previous = readHookMigrationReport(scope, projectRoot);
  const report: HookMigrationReport = { version: 1, scope, status: 'migrated', at: Date.now(), hooksJsonPath, migratedDir, items: [] };
  const fail = (error: unknown): HookMigrationReport => {
    report.status = 'failed';
    report.error = error instanceof Error ? error.message : String(error);
    failures.set(failureKey(scope, projectRoot), report);
    logReport(report, projectRoot);
    return report;
  };

  // The file it merges into: read as text, so its comments stay
  let text = '';
  try {
    if (existsSync(hooksJsonPath)) text = scope === 'global' ? readFileSync(hooksJsonPath, 'utf-8') : readProjectText(hooksJsonPath);
    if (text.trim()) parseHooksJsonText(text);
  } catch (error) {
    return fail(`${hooksJsonPath} is not valid JSON (${error instanceof Error ? error.message : String(error)}); fix it, then Retry`);
  }
  let existing: Array<Record<string, unknown>>;
  try {
    existing = readHooksJsonEntries(text);
  } catch (error) {
    return fail(`${hooksJsonPath} could not be read: ${error instanceof Error ? error.message : String(error)}`);
  }
  const taken = new Set(existing.map(entry => (typeof entry.id === 'string' ? entry.id : '')).filter(Boolean));
  // Files a failure after the write left behind: already in hooks.json, only to be moved
  const alreadyMigrated = new Map((previous?.items ?? []).filter(i => i.status === 'migrated' && i.newId && taken.has(i.newId)).map(i => [i.sha256, i]));

  const entries: Array<Record<string, unknown>> = [];
  const approvals: Array<{ newId: string; entry: Record<string, unknown> }> = [];
  const sources: Array<{ path: string; text: string }> = [];
  const renamed = new Map<string, string>();
  for (const name of names) {
    const path = join(dir, name);
    const oldId = basename(name, '.json');
    let original = '';
    try {
      original = readProjectText(path);
    } catch (error) {
      return fail(`${path} could not be read: ${error instanceof Error ? error.message : String(error)}`);
    }
    sources.push({ path, text: original });
    const hash = sha256(original);
    const done = alreadyMigrated.get(hash);
    if (done) {
      report.items.push({ ...done });
      continue;
    }
    const { hook, issue } = readHookFile(path, oldId, scope);
    if (!hook) {
      report.items.push({ oldId, name: issue?.name ?? oldId, enabled: false, status: 'invalid', changes: [], errors: issue?.messages ?? ['The file did not load'], sha256: hash });
      continue;
    }
    const newId = freeId(hooksJsonIdFromFileId(oldId), taken);
    const converted = hookDefinitionToEntry(newId, hook.hook, { scope, mode: 'migrate', ...(options.platform ? { platform: options.platform } : {}) });
    const changes = [...converted.changes];
    if (newId !== oldId) {
      changes.unshift({ code: 'renamed', message: `Its id is "${newId}"${taken.has(hooksJsonIdFromFileId(oldId)) ? ' (the id was taken in hooks.json)' : ''}.`, params: { id: newId } });
      renamed.set(oldId, newId);
    }
    if (existing.length + entries.length >= HOOKS_JSON_MAX_HOOKS) {
      converted.entry.enabled = false;
      changes.push({ code: 'overLimit', message: `hooks.json holds at most ${HOOKS_JSON_MAX_HOOKS} hooks; this one is written disabled and does not load until others are removed.`, params: { max: String(HOOKS_JSON_MAX_HOOKS) } });
    }
    const check = parseHooksJsonHook(converted.entry, scope);
    if (!check.ok) {
      report.items.push({ oldId, name: hook.hook.name, oldTrigger: hook.hook.trigger, newEvent: HOOK_TRIGGER_EVENTS[hook.hook.trigger], enabled: false, status: 'failed', changes, errors: check.errors, sha256: hash });
      continue;
    }
    taken.add(newId);
    entries.push(converted.entry);
    report.items.push({
      oldId,
      newId,
      name: hook.hook.name,
      oldTrigger: hook.hook.trigger,
      newEvent: converted.event,
      enabled: converted.entry.enabled !== false,
      status: 'migrated',
      changes,
      sha256: hash,
    });
    // Approved as it was: approved as its entry (MSH-15)
    if (scope === 'project') {
      try {
        if (getHookApprovalState(projectRoot, hook) === 'approved') approvals.push({ newId, entry: converted.entry });
      } catch {
        // No approval to carry over
      }
    }
  }

  // 1. The originals are copied into hooks.migrated/ (nothing has changed if this fails)
  // Copies made now (an identical one from an earlier run is not ours to remove)
  const copies: string[] = [];
  try {
    for (const source of sources) {
      const copy = copyIntoMigrated(source.path, migratedDir, source.text);
      if (copy.created) copies.push(copy.path);
    }
  } catch (error) {
    for (const copy of copies) removeProjectFile(copy);
    return fail(`The hook files could not be copied to ${migratedDir}: ${error instanceof Error ? error.message : String(error)}`);
  }

  // 2. One atomic write of hooks.json
  if (entries.length > 0) {
    try {
      const next = appendHooksJsonEntries(text, entries);
      // What is written must load: never replace a file with one that reads differently
      const check = parseHooksJsonDocument(parseHooksJsonText(next), scope, hooksJsonPath);
      const loadedIds = new Set(check.hooks.map(h => h.hook.id));
      const missing = entries.filter((entry, index) => existing.length + index < HOOKS_JSON_MAX_HOOKS && !loadedIds.has(String(entry.id)));
      if (missing.length) throw new Error(`the merged file would not load ${missing.map(e => `"${String(e.id)}"`).join(', ')}`);
      writeHooksJson(scope, hooksJsonPath, next);
    } catch (error) {
      // The originals stay where they were; the copies are dropped
      for (const copy of copies) removeProjectFile(copy);
      return fail(`${hooksJsonPath} could not be written: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  failures.delete(failureKey(scope, projectRoot));

  // 3. The originals leave hooks/ (their copies are in hooks.migrated/)
  for (const source of sources) {
    try {
      removeProjectFile(source.path);
    } catch {
      // Left behind: the next start sees it is already migrated (its hash) and only removes it
    }
  }

  if (approvals.length) {
    try {
      approveHookFingerprints(projectRoot, approvals.flatMap(({ newId, entry }) => {
        const parsed = parseHooksJsonHook(entry, 'project');
        return parsed.ok ? [{ id: hooksJsonApprovalId(newId), fingerprint: computeHooksJsonFingerprint(parsed.hook, projectRoot) }] : [];
      }));
    } catch {
      // The user is asked again
    }
  }

  // Merge with an earlier report (a scope migrated in two goes keeps both lists)
  if (previous && previous.status === 'migrated') {
    const listed = new Set(report.items.map(i => i.sha256));
    report.items = [...previous.items.filter(i => !listed.has(i.sha256)), ...report.items];
  }
  if (renamed.size && options.workspaceRootPaths?.length) {
    report.historyRekeyed = [];
    for (const root of options.workspaceRootPaths) {
      if (rekeyHookRunHistory(root, scope, renamed)) report.historyRekeyed.push(root);
    }
  }
  try {
    makeProjectFolder(migratedDir);
    writeProjectFile(join(migratedDir, HOOK_MIGRATION_REPORT_FILE), JSON.stringify(report, null, 2) + '\n');
  } catch {
    // The report is also in the Output panel
  }
  logReport(report, projectRoot);
  return report;
}

/** The run history file of a workspace folder (storage.ts keeps it). */
const HISTORY_FILE = 'hooks-history.jsonl';

/** Re-key run history to the new ids (MSH-20: history keeps its records). Returns whether the file changed. */
export function rekeyHookRunHistory(workspaceRootPath: string, scope: HookFileScope, renamed: ReadonlyMap<string, string>): boolean {
  const path = join(workspaceRootPath, HISTORY_FILE);
  let text: string;
  try {
    text = readFileSync(path, 'utf-8');
  } catch {
    return false;
  }
  let changed = false;
  const lines = text.split('\n').map(line => {
    if (!line) return line;
    try {
      const record = JSON.parse(line) as HookRunRecord;
      const to = record.scope === scope ? renamed.get(record.hookId) : undefined;
      if (!to) return line;
      changed = true;
      return JSON.stringify({ ...record, hookId: to });
    } catch {
      return line;
    }
  });
  if (changed) writeFileAtomic(path, lines.join('\n'));
  return changed;
}

/** Rekey the history of a workspace for every report that renamed ids and has not done it there yet. */
function rekeyFromReports(projectRoot: string, workspaceRootPath: string): void {
  for (const scope of ['global', 'project'] as const) {
    const report = readHookMigrationReport(scope, projectRoot);
    if (!report || report.status !== 'migrated' || report.historyRekeyed?.includes(workspaceRootPath)) continue;
    const renamed = new Map(report.items.filter(i => i.newId && i.newId !== i.oldId).map(i => [i.oldId, i.newId!]));
    report.historyRekeyed = [...(report.historyRekeyed ?? []), workspaceRootPath];
    if (renamed.size) rekeyHookRunHistory(workspaceRootPath, scope, renamed);
    try {
      writeFileSync(join(report.migratedDir, HOOK_MIGRATION_REPORT_FILE), JSON.stringify(report, null, 2) + '\n', 'utf-8');
    } catch {
      // Done again next time: re-keying is idempotent
    }
  }
}

/**
 * Migrate whatever hook files are waiting: the global ones, and the project's
 * once its folder is trusted. Cheap when there is nothing to do (two folder
 * listings). Never throws; failures are in the reports, and a scope whose
 * migration failed is not tried again until Retry or the next start.
 */
export function ensureHooksMigrated(projectRoot: string, options: { workspaceRootPath?: string; platform?: NodeJS.Platform } = {}): void {
  const workspaceRootPaths = options.workspaceRootPath ? [options.workspaceRootPath] : [];
  for (const scope of ['global', 'project'] as const) {
    // A failed migration waits for Retry (or the next start) instead of failing again at every load
    if (failures.has(failureKey(scope, projectRoot))) continue;
    try {
      migrateHookFiles(scope, projectRoot, { workspaceRootPaths, ...(options.platform ? { platform: options.platform } : {}) });
    } catch (error) {
      failures.set(failureKey(scope, projectRoot), {
        version: 1, scope, status: 'failed', at: Date.now(), hooksJsonPath: hooksJsonPathFor(scope, projectRoot), migratedDir: getHooksMigratedDir(scope, projectRoot), items: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  if (options.workspaceRootPath) {
    try {
      rekeyFromReports(projectRoot, options.workspaceRootPath);
    } catch {
      // History is best-effort
    }
  }
}

/** Forget this process's failures (tests). */
export function resetHookMigrationStateForTests(): void {
  failures.clear();
}
