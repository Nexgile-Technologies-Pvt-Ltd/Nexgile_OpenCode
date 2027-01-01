/**
 * The Hooks panel's hooks (MSH-20): the entries of the global and the
 * project's hooks.json that the panel's form edits (command and agent hooks of
 * the events it has a trigger for), in the form's older shape (`HookDefinition`),
 * and the run history.
 *
 *   project: <projectRoot>/.nexgile/hooks.json
 *   global:  <config dir>/hooks.json
 *   history: <workspace folder>/hooks-history.jsonl (append-only, capped)
 *
 * The older one-file-per-hook folders are no longer read: migration.ts moves
 * them into hooks.json once (called before every load here). Writes edit
 * hooks.json as text, so its comments and other hooks stay as written.
 *
 * The history lives in the workspace folder (next to automations-history.jsonl)
 * rather than in `.nexgile/`, so a project's committed folder never picks up
 * run logs.
 */

import { appendOutputLog } from '../output-logs/store.ts';
import { areHooksEnabled, areProjectHooksAllowedByPolicy, HOOK_OUTPUT_NOT_LOGGED_NOTE, isHookVerboseLogging } from './settings.ts';
import { existsSync, mkdirSync, readFileSync } from '../utils/guarded-fs.ts';
import { dirname, join } from 'node:path';
import { appendLinesSync } from '../utils/append-lines.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { approveHookFingerprints, computeHooksJsonFingerprint, getHooksJsonApprovalState, hooksJsonApprovalId } from './trust.ts';
import { hookIdFromName } from './schema.ts';
import {
  HOOKS_JSON_MAX_HOOKS,
  loadHooksJsonFile,
  parseHooksJsonHook,
  type HooksJsonFileResult,
  type HooksJsonHook,
} from './hooks-file.ts';
import { appendHooksJsonEntries, readHooksJsonEntries, removeHooksJsonEntry, replaceHooksJsonEntry } from './jsonc-edit.ts';
import { hookDefinitionToEntry, hooksJsonToHookDefinition } from './legacy-convert.ts';
import { ensureHooksMigrated, writeFileAtomic, writeHooksJson } from './migration.ts';
import { hooksJsonPathFor } from './starter.ts';
import { hookRunLineHead, hookRunStatusLevel } from './engine.ts';
import {
  HOOK_TRIGGER_EVENT_NAMES,
  hookRunRecordOutcome,
  type HookDefinitionInput,
  type HookFileScope,
  type HookLoadIssue,
  type HookRunRecord,
  type HooksLoadResult,
  type LoadedHook,
} from './types.ts';
import { readProjectText } from '../agent/core/project-files.ts';

export { getHooksDir, loadHooksFromDir } from './legacy-files.ts';

/** Run history file, in the workspace folder. */
export const HOOKS_HISTORY_FILE = 'hooks-history.jsonl';
/** History is trimmed back to this many entries once it grows past HOOKS_HISTORY_TRIM_AT. */
export const HOOKS_HISTORY_MAX_ENTRIES = 1000;
const HOOKS_HISTORY_TRIM_AT = 1200;
/** Cap for stdout/stderr/error kept per history entry. */
export const HOOKS_HISTORY_FIELD_MAX_LENGTH = 4000;

/** hooks.json ids: lowercase letters, digits, `.`, `_`, `-` (at most 64). */
const HOOKS_JSON_ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** The hooks.json file a scope's hooks live in. */
export function getHookFilePath(scope: HookFileScope, projectRoot: string, _id?: string): string {
  return hooksJsonPathFor(scope, projectRoot);
}

export interface LoadAllHooksOptions {
  /**
   * Whether the project folder is trusted (issue #15, KR-130). Default:
   * `isFolderTrusted(projectRoot)`. Project hooks of an untrusted folder are
   * returned with `untrusted: true` so the Hooks panel can list them; they never run.
   */
  projectTrusted?: boolean;
  /** The workspace folder (its run history is re-keyed when the migration renamed a hook). */
  workspaceRootPath?: string;
}

function loadScope(scope: HookFileScope, projectRoot: string): HooksJsonFileResult {
  const path = hooksJsonPathFor(scope, projectRoot);
  if (scope === 'project' && path === hooksJsonPathFor('global', projectRoot)) return { hooks: [], issues: [], exists: false };
  return loadHooksJsonFile(path, scope);
}

/** A hooks.json entry as the panel lists it (null: the form cannot show it). */
function toLoadedHook(hook: HooksJsonHook, scope: HookFileScope, filePath: string): LoadedHook | null {
  const definition = hooksJsonToHookDefinition(hook);
  return definition ? { id: hook.id, scope, filePath, hook: definition, entry: hook } : null;
}

/** Project hooks then global hooks (the form's kind), with what did not load. */
export function loadAllHooks(projectRoot: string, options: LoadAllHooksOptions = {}): HooksLoadResult {
  ensureHooksMigrated(projectRoot, options.workspaceRootPath ? { workspaceRootPath: options.workspaceRootPath } : {});
  const result: HooksLoadResult = { hooks: [], issues: [] };
  const trusted = options.projectTrusted ?? isFolderTrusted(projectRoot);
  for (const scope of ['project', 'global'] as const) {
    const file = loadScope(scope, projectRoot);
    for (const loaded of file.hooks) {
      const hook = toLoadedHook(loaded.hook, scope, loaded.filePath);
      if (!hook) continue;
      if (scope === 'project') {
        if (!trusted) hook.untrusted = true;
        else hook.approval = getHooksJsonApprovalState(projectRoot, loaded);
      }
      result.hooks.push(hook);
    }
    // Hooks of the file that did not load, one issue per hook
    const byId = new Map<string, HookLoadIssue>();
    for (const issue of file.issues) {
      if (issue.level !== 'error') continue;
      const id = issue.hookId ?? '(file)';
      const entry = byId.get(id) ?? { id, scope, filePath: issue.filePath, messages: [] };
      entry.messages.push(issue.message);
      byId.set(id, entry);
    }
    result.issues.push(...byId.values());
  }
  return result;
}

/** Whether a loaded hook may run: global, or a project hook of a trusted folder that the user approved as it is now. */
export function isHookRunnable(loaded: LoadedHook): boolean {
  if (loaded.scope !== 'project') return true;
  return !loaded.untrusted && loaded.approval === 'approved';
}

/**
 * The hooks that may run for a project: global hooks, plus project hooks only
 * when the project folder is trusted and the user approved them (MSH-15).
 * Every hook runner loads through this, on every event, so an approval that
 * lapses or is revoked takes effect at the next hook.
 */
export function loadRunnableHooks(projectRoot: string, options: LoadAllHooksOptions = {}): LoadedHook[] {
  // Settings → Hooks → Enable hooks off: nothing runs (MSH-17)
  if (!areHooksEnabled()) return [];
  const projectAllowed = areProjectHooksAllowedByPolicy();
  return loadAllHooks(projectRoot, options).hooks.filter(loaded => isHookRunnable(loaded) && (projectAllowed || loaded.scope !== 'project'));
}

/** Approve the project's hooks.json entries as they are now (MSH-15): the listed ids, or all of them. */
export function approveAllProjectHooks(projectRoot: string, ids?: readonly string[]): LoadedHook[] {
  const wanted = ids ? new Set(ids) : null;
  const hooks = loadAllHooks(projectRoot, { projectTrusted: true }).hooks
    .filter(h => h.scope === 'project' && h.entry && (!wanted || wanted.has(h.id)));
  approveHookFingerprints(projectRoot, hooks.map(h => ({ id: hooksJsonApprovalId(h.id), fingerprint: computeHooksJsonFingerprint(h.entry!, projectRoot) })));
  return hooks;
}

function readScopeText(scope: HookFileScope, projectRoot: string): { path: string; text: string } {
  const path = hooksJsonPathFor(scope, projectRoot);
  return { path, text: !existsSync(path) ? '' : scope === 'global' ? readFileSync(path, 'utf-8') : readProjectText(path) };
}

/** One hook: the loaded hook or why it did not load, and its JSON (null when hooks.json has no hook of this id). */
export function loadHook(projectRoot: string, scope: HookFileScope, id: string): { hook?: LoadedHook; issue?: HookLoadIssue; raw: string } | null {
  const all = loadAllHooks(projectRoot);
  const hook = all.hooks.find(h => h.scope === scope && h.id === id);
  const issue = all.issues.find(i => i.scope === scope && i.id === id);
  if (!hook && !issue) return null;
  let raw = '';
  try {
    const entry = readHooksJsonEntries(readScopeText(scope, projectRoot).text).find(e => e.id === id);
    if (entry) raw = JSON.stringify(entry, null, 2) + '\n';
  } catch {
    // The issue says why
  }
  return { ...(hook ? { hook } : {}), ...(issue ? { issue } : {}), raw };
}

/** Whether the scope's hooks.json has a hook with this id. */
export function hookIdExists(projectRoot: string, scope: HookFileScope, id: string): boolean {
  try {
    return readHooksJsonEntries(readScopeText(scope, projectRoot).text).some(e => e.id === id);
  } catch {
    return false;
  }
}

/** A free id for a new hook named `name` (`lint-on-save`, `lint-on-save-2`, …). */
export function createHookId(projectRoot: string, scope: HookFileScope, name: string): string {
  const base = hookIdFromName(name).slice(0, 60);
  let id = base;
  for (let n = 2; hookIdExists(projectRoot, scope, id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * Validate and write a hook into the scope's hooks.json (create or replace),
 * keeping the file's comments, its other hooks and the fields of this hook the
 * form does not edit. Throws with the validation messages when it is invalid,
 * so nothing invalid is saved.
 */
export function saveHookFile(projectRoot: string, scope: HookFileScope, id: string, input: HookDefinitionInput): LoadedHook {
  if (!HOOKS_JSON_ID.test(id)) throw new Error(`Invalid hook id "${id}" (use lowercase letters, digits, ".", "_" and "-", at most 64)`);
  const { path, text } = readScopeText(scope, projectRoot);
  const entries = readHooksJsonEntries(text);
  const existing = entries.find(e => e.id === id);
  const converted = hookDefinitionToEntry(id, input, { scope, mode: 'form', ...(existing ? { existing } : {}) });
  const problems = converted.changes.filter(c => c.code === 'matcherNotMigrated');
  if (problems.length) throw new Error(problems.map(p => p.message).join('\n'));
  const parsed = parseHooksJsonHook(converted.entry, scope);
  if (!parsed.ok) throw new Error(parsed.errors.join('\n'));
  let next: string;
  if (existing) {
    next = replaceHooksJsonEntry(text, id, converted.entry) ?? text;
  } else {
    if (entries.length >= HOOKS_JSON_MAX_HOOKS) throw new Error(`hooks.json holds at most ${HOOKS_JSON_MAX_HOOKS} hooks`);
    next = appendHooksJsonEntries(text, [converted.entry]);
  }
  writeHooksJson(scope, path, next);
  const definition = hooksJsonToHookDefinition(parsed.hook);
  if (!definition) throw new Error('The hook was saved but cannot be shown in the form');
  return { id, scope, filePath: path, hook: definition, entry: parsed.hook };
}

/** Approve a project hook the user saved in the app, as it is now (MSH-15). */
export function approveSavedProjectHook(projectRoot: string, saved: LoadedHook): void {
  if (saved.scope !== 'project' || !saved.entry) return;
  approveHookFingerprints(projectRoot, [{ id: hooksJsonApprovalId(saved.id), fingerprint: computeHooksJsonFingerprint(saved.entry, projectRoot) }]);
}

/** Delete a hook from the scope's hooks.json. Returns false when it was not there. */
export function deleteHookFile(projectRoot: string, scope: HookFileScope, id: string): boolean {
  const { path, text } = readScopeText(scope, projectRoot);
  if (!text.trim()) return false;
  const next = removeHooksJsonEntry(text, id);
  if (next === null) return false;
  writeHooksJson(scope, path, next);
  return true;
}

/**
 * Turn a hook on or off. Only `enabled` changes: the rest of the entry
 * (including fields this app does not know) is kept as written.
 */
export function setHookFileEnabled(projectRoot: string, scope: HookFileScope, id: string, enabled: boolean): void {
  const { path, text } = readScopeText(scope, projectRoot);
  const entry = readHooksJsonEntries(text).find(e => e.id === id);
  if (!entry) throw new Error(`hooks.json has no hook "${id}"`);
  const { enabled: _old, ...rest } = entry;
  // `enabled` defaults to true: written only when off, after `event`
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rest)) {
    next[key] = value;
    if (key === 'event' && !enabled) next.enabled = false;
  }
  if (!enabled && !('enabled' in next)) next.enabled = false;
  const updated = replaceHooksJsonEntry(text, id, next);
  if (updated === null) throw new Error(`hooks.json has no hook "${id}"`);
  writeHooksJson(scope, path, updated);
}

// ============================================================================
// Run history
// ============================================================================

function truncate(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return value.length > HOOKS_HISTORY_FIELD_MAX_LENGTH ? value.slice(0, HOOKS_HISTORY_FIELD_MAX_LENGTH) : value;
}

export function getHooksHistoryPath(workspaceRootPath: string): string {
  return join(workspaceRootPath, HOOKS_HISTORY_FILE);
}

/** Append one run to the history (outputs capped). Trims the oldest entries past the cap. */
export function appendHookRunRecord(workspaceRootPath: string, record: HookRunRecord): void {
  const path = getHooksHistoryPath(workspaceRootPath);
  const entry: HookRunRecord = {
    ...record,
    ...(record.stdout !== undefined ? { stdout: truncate(record.stdout) } : {}),
    ...(record.stderr !== undefined ? { stderr: truncate(record.stderr) } : {}),
    ...(record.error !== undefined ? { error: truncate(record.error) } : {}),
  };
  mkdirSync(dirname(path), { recursive: true });
  appendLinesSync(path, JSON.stringify(entry) + '\n');
  logHookRunToOutput(entry);

  try {
    const lines = readFileSync(path, 'utf-8').split('\n').filter(Boolean);
    if (lines.length > HOOKS_HISTORY_TRIM_AT) {
      writeFileAtomic(path, lines.slice(-HOOKS_HISTORY_MAX_ENTRIES).join('\n') + '\n');
    }
  } catch {
    // Trimming is best-effort
  }
}

/** Runs of one hook, newest first. */
export function readHookRunRecords(
  workspaceRootPath: string,
  hook: { scope: HookFileScope; hookId: string },
  limit = 20,
): HookRunRecord[] {
  let text: string;
  try {
    text = readFileSync(getHooksHistoryPath(workspaceRootPath), 'utf-8');
  } catch {
    return [];
  }
  const runs: HookRunRecord[] = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line) as HookRunRecord;
      if (entry.hookId === hook.hookId && entry.scope === hook.scope) runs.push(entry);
    } catch {
      // skip malformed lines
    }
  }
  return runs.slice(-Math.max(1, limit)).reverse();
}

/** One readable Output-panel line for a hook run, and its level. Exported for tests. */
export function describeHookRunRecord(record: HookRunRecord, options: { verbose?: boolean } = {}): { level: 'info' | 'warn' | 'error'; message: string } {
  const where = record.filePath
    ? ` on ${record.filePath}`
    : record.toolName
      ? ` for ${record.toolName}`
      : record.taskId
        ? ` for task ${record.taskId}${record.specName ? ` of spec ${record.specName}` : ''}`
        : '';
  // One line format with the other hooks (hooks finding 13), named by the hooks.json event (NAM-03)
  const event = HOOK_TRIGGER_EVENT_NAMES[record.trigger] ?? record.trigger;
  const head = `${hookRunLineHead(event, record.hookId, record.source === 'manual' ? `${record.scope}, run manually` : record.scope)}${where}`;
  const outcome = hookRunRecordOutcome(record);
  const level = hookRunStatusLevel(outcome);
  const note = record.note && record.note !== record.error ? ` — ${record.note}` : '';
  if (record.actionType === 'agent') {
    if (outcome === 'failed' || outcome === 'timed_out') return { level, message: `${head}: agent action failed: ${record.error ?? 'no details'}` };
    if (outcome === 'skipped') return { level, message: `${head}: ${record.note ?? 'skipped'}` };
    if (!record.sessionId && record.trigger === 'preTaskExecution') return { level, message: `${head}: added to the task's prompt` };
    if (!record.sessionId && record.source === 'event') return { level, message: `${head}: ${record.note ?? 'handed the agent its instruction'}` };
    return { level, message: `${head}: started agent session${record.sessionId ? ` ${record.sessionId}` : ''}` };
  }
  const what = record.timedOut
    ? `timed out after ${record.durationMs} ms`
    : outcome === 'skipped'
      ? (record.note ?? 'skipped')
      : record.error && record.exitCode == null
        ? `failed in ${record.durationMs} ms: ${record.error}`
        : `exited ${record.exitCode ?? 'without a code'} in ${record.durationMs} ms`;
  const output = [record.stdout?.trim(), record.stderr?.trim()].filter(Boolean).join('\n');
  // Without "Log full hook output" (MSH-17) the line says there was output, not what it was
  const shown = !output ? '' : options.verbose === false ? ` — ${HOOK_OUTPUT_NOT_LOGGED_NOTE}` : `\n${output}`;
  return { level, message: `${head}: ${what}${outcome === 'skipped' ? '' : note}${shown}` };
}

/** Mirror a hook run into the Output panel's Hooks channel (never throws). */
function logHookRunToOutput(record: HookRunRecord): void {
  const { level, message } = describeHookRunRecord(record, { verbose: isHookVerboseLogging() });
  appendOutputLog({ channel: 'hooks', level, source: record.name, message });
}
