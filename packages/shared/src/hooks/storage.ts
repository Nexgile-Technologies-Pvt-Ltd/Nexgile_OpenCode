/**
 * Hook file storage: load (leniently), save, delete and toggle hook files, and
 * the run history.
 *
 *   project: <projectRoot>/.nexgile/hooks/<id>.json
 *   global:  <config dir>/hooks/<id>.json
 *   history: <workspace folder>/hooks-history.jsonl (append-only, capped)
 *
 * The history lives in the workspace folder (next to automations-history.jsonl)
 * rather than in `.nexgile/hooks/`, so a project's committed hook folder never
 * picks up run logs.
 */

import { appendOutputLog } from '../output-logs/store.ts';
import { areHooksEnabled, areProjectHooksAllowedByPolicy, HOOK_OUTPUT_NOT_LOGGED_NOTE, isHookVerboseLogging } from './settings.ts';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { getGlobalHooksDir, getProjectHooksDir } from '../nexgile-project/paths.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { approveProjectHooks, getHookApprovalState } from './trust.ts';
import { hookIdFromName, isValidHookId, parseHookDefinition, serializeHookDefinition } from './schema.ts';
import {
  HOOK_FILE_VERSION,
  type HookDefinitionInput,
  type HookFileScope,
  type HookLoadIssue,
  type HookRunRecord,
  type HooksLoadResult,
  type LoadedHook,
} from './types.ts';

/** Run history file, in the workspace folder. */
export const HOOKS_HISTORY_FILE = 'hooks-history.jsonl';
/** History is trimmed back to this many entries once it grows past HOOKS_HISTORY_TRIM_AT. */
export const HOOKS_HISTORY_MAX_ENTRIES = 1000;
const HOOKS_HISTORY_TRIM_AT = 1200;
/** Cap for stdout/stderr/error kept per history entry. */
export const HOOKS_HISTORY_FIELD_MAX_LENGTH = 4000;

/** The folder hook files of a scope live in. */
export function getHooksDir(scope: HookFileScope, projectRoot: string): string {
  return scope === 'global' ? getGlobalHooksDir() : getProjectHooksDir(projectRoot);
}

/** Path of a hook file. */
export function getHookFilePath(scope: HookFileScope, projectRoot: string, id: string): string {
  if (!isValidHookId(id)) throw new Error(`Invalid hook id: ${id}`);
  return join(getHooksDir(scope, projectRoot), `${id}.json`);
}

function readHookFile(filePath: string, id: string, scope: HookFileScope): { hook?: LoadedHook; issue?: HookLoadIssue } {
  let text: string;
  try {
    text = readFileSync(filePath, 'utf-8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { issue: { id, scope, filePath, messages: [`Could not read the file: ${message}`] } };
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { issue: { id, scope, filePath, messages: [`Not valid JSON: ${message}`] } };
  }
  if (!isValidHookId(id)) {
    return { issue: { id, scope, filePath, messages: [`"${id}.json" is not a valid hook file name (use letters, digits, ".", "_" and "-")`] } };
  }
  const parsed = parseHookDefinition(raw, id);
  if (!parsed.ok) {
    return { issue: { id, scope, filePath, ...(parsed.name ? { name: parsed.name } : {}), messages: parsed.messages } };
  }
  return { hook: { id, scope, filePath, hook: parsed.hook } };
}

/**
 * Load every `*.json` file of a hooks folder. Files that do not validate are
 * reported in `issues`; the others load. A missing folder loads nothing.
 */
export function loadHooksFromDir(dir: string, scope: HookFileScope): HooksLoadResult {
  const result: HooksLoadResult = { hooks: [], issues: [] };
  let names: string[];
  try {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return result;
    names = readdirSync(dir);
  } catch {
    return result;
  }
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (!name.endsWith('.json') || name.startsWith('.')) continue;
    const filePath = join(dir, name);
    try {
      if (!statSync(filePath).isFile()) continue;
    } catch {
      continue;
    }
    const { hook, issue } = readHookFile(filePath, basename(name, '.json'), scope);
    if (hook) result.hooks.push(hook);
    if (issue) result.issues.push(issue);
  }
  return result;
}

export interface LoadAllHooksOptions {
  /**
   * Whether the project folder is trusted (issue #15, KR-130). Default:
   * `isFolderTrusted(projectRoot)`. Project hooks of an untrusted folder are
   * returned with `untrusted: true` so the Hooks panel can list them; they never run.
   */
  projectTrusted?: boolean;
}

/** Project hooks then global hooks, with load issues of both. */
export function loadAllHooks(projectRoot: string, options: LoadAllHooksOptions = {}): HooksLoadResult {
  const project = loadHooksFromDir(getHooksDir('project', projectRoot), 'project');
  const projectDir = getHooksDir('project', projectRoot);
  const globalDir = getHooksDir('global', projectRoot);
  // A project rooted at the config folder itself would list the same files twice.
  const global = globalDir === projectDir ? { hooks: [], issues: [] } : loadHooksFromDir(globalDir, 'global');
  const trusted = project.hooks.length === 0 || (options.projectTrusted ?? isFolderTrusted(projectRoot));
  // Project hooks also need the user's approval on this machine (MSH-15)
  const projectHooks = trusted
    ? project.hooks.map(h => ({ ...h, approval: getHookApprovalState(projectRoot, h) }))
    : project.hooks.map(h => ({ ...h, untrusted: true }));
  return {
    hooks: [...projectHooks, ...global.hooks],
    issues: [...project.issues, ...global.issues],
  };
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

/**
 * Approve a folder's project hooks as they are now (MSH-15): the listed ids,
 * or every project hook when `ids` is omitted. Returns the hooks approved.
 */
export function approveAllProjectHooks(projectRoot: string, ids?: readonly string[]): LoadedHook[] {
  const wanted = ids ? new Set(ids) : null;
  const hooks = loadAllHooks(projectRoot, { projectTrusted: true }).hooks
    .filter(h => h.scope === 'project' && (!wanted || wanted.has(h.id)));
  approveProjectHooks(projectRoot, hooks);
  return hooks;
}

/** One hook file: the loaded hook or why it did not load (null when the file does not exist). */
export function loadHook(projectRoot: string, scope: HookFileScope, id: string): { hook?: LoadedHook; issue?: HookLoadIssue; raw: string } | null {
  if (!isValidHookId(id)) return null;
  const filePath = getHookFilePath(scope, projectRoot, id);
  if (!existsSync(filePath)) return null;
  let raw = '';
  try {
    raw = readFileSync(filePath, 'utf-8');
  } catch {
    // readHookFile reports it
  }
  return { ...readHookFile(filePath, id, scope), raw };
}

function writeFileAtomic(filePath: string, content: string): void {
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

/** A free id for a new hook named `name` (`lint-on-save`, `lint-on-save-2`, …). */
export function createHookId(projectRoot: string, scope: HookFileScope, name: string): string {
  const base = hookIdFromName(name);
  const dir = getHooksDir(scope, projectRoot);
  let id = base;
  for (let n = 2; existsSync(join(dir, `${id}.json`)); n++) id = `${base}-${n}`;
  return id;
}

/**
 * Validate and write a hook file (create or replace). Throws with the
 * validation messages when the hook is invalid, so nothing invalid is saved.
 */
export function saveHookFile(projectRoot: string, scope: HookFileScope, id: string, input: HookDefinitionInput): LoadedHook {
  if (!isValidHookId(id)) throw new Error(`Invalid hook id "${id}" (use letters, digits, ".", "_" and "-")`);
  const parsed = parseHookDefinition({ ...input, version: input.version ?? HOOK_FILE_VERSION }, id);
  if (!parsed.ok) throw new Error(parsed.messages.join('\n'));
  const filePath = getHookFilePath(scope, projectRoot, id);
  writeFileAtomic(filePath, serializeHookDefinition(parsed.hook));
  return { id, scope, filePath, hook: parsed.hook };
}

/** Delete a hook file. Returns false when it did not exist. */
export function deleteHookFile(projectRoot: string, scope: HookFileScope, id: string): boolean {
  const filePath = getHookFilePath(scope, projectRoot, id);
  if (!existsSync(filePath)) return false;
  rmSync(filePath, { force: true });
  return true;
}

/**
 * Turn a hook on or off. Only `enabled` changes: the rest of the file (including
 * keys this app does not know) is kept as written.
 */
export function setHookFileEnabled(projectRoot: string, scope: HookFileScope, id: string, enabled: boolean): void {
  const filePath = getHookFilePath(scope, projectRoot, id);
  const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error(`${basename(filePath)} must contain a JSON object`);
  }
  const obj = raw as Record<string, unknown>;
  obj.enabled = enabled;
  writeFileAtomic(filePath, JSON.stringify(obj, null, 2) + '\n');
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
  appendFileSync(path, JSON.stringify(entry) + '\n', 'utf-8');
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
  const head = `${record.trigger} hook${where} (${record.source === 'manual' ? 'run manually' : 'event'})`;
  if (record.actionType === 'agent') {
    if (record.error) return { level: 'error', message: `${head}: agent action failed: ${record.error}` };
    if (!record.sessionId && record.trigger === 'preTaskExecution') return { level: 'info', message: `${head}: added to the task's prompt` };
    return { level: 'info', message: `${head}: started agent session${record.sessionId ? ` ${record.sessionId}` : ''}` };
  }
  const outcome = record.timedOut
    ? 'timed out'
    : record.error && record.exitCode == null
      ? `failed: ${record.error}`
      : `exited ${record.exitCode ?? 'without a code'}`;
  const output = [record.stdout?.trim(), record.stderr?.trim()].filter(Boolean).join('\n');
  const level = record.ok ? 'info' : record.timedOut || record.error ? 'error' : 'warn';
  // Without "Log full hook output" (MSH-17) the line says there was output, not what it was
  const shown = !output ? '' : options.verbose === false ? ` — ${HOOK_OUTPUT_NOT_LOGGED_NOTE}` : `\n${output}`;
  return {
    level,
    message: `${head}: ${outcome} in ${record.durationMs} ms${shown}`,
  };
}

/** Mirror a hook run into the Output panel's Hooks channel (never throws). */
function logHookRunToOutput(record: HookRunRecord): void {
  const { level, message } = describeHookRunRecord(record, { verbose: isHookVerboseLogging() });
  appendOutputLog({ channel: 'hooks', level, source: record.name, message });
}
