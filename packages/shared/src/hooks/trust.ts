/**
 * Hook trust (MSH-15): project hooks run only once the user approved them.
 *
 * Folder trust (issue #15) decides whether a project's `.nexgile/` content is
 * loaded at all. On top of that, every project hook needs an approval on this
 * machine before it runs. An approval is bound to the hook's fingerprint: its
 * trigger, matcher and action (command and arguments, or prompt) plus the
 * contents of every script its command names. Changing any of them makes the
 * approval lapse, and the user is asked again.
 *
 * Decisions live in `<config>/hook-approvals.json`, per machine and per project
 * folder. "Never" is remembered for the folder; revoking forgets the folder's
 * decisions. The file is re-read whenever it changes, and hooks are loaded on
 * every event, so a revoke in one window stops project hooks in a running
 * session at its next hook. The file is never exported or imported, and the
 * agent cannot write it without asking (see `always-ask.ts`).
 *
 * Global hooks (`<config>/hooks`) are the user's own and need no approval.
 * Project hooks can block a step but never approve one: only global hooks may
 * answer "allow" (see {@link canHookApproveToolCall}).
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { resolveConfigDir } from '../config/paths.ts';
import { normalizeFolderPath } from '../config/trusted-folders.ts';
import type { HookDefinition, HookFileScope, LoadedHook } from './types.ts';
import type { HooksJsonHook } from './hooks-file.ts';

export const HOOK_APPROVALS_FILE_NAME = 'hook-approvals.json';

/** Where a project hook stands. */
export type HookApprovalState = 'approved' | 'pending' | 'never';

interface HookApprovalRecord {
  /** Fingerprint the approval is bound to. */
  fingerprint: string;
  /** ISO time it was approved. */
  approvedAt: string;
}

interface FolderHookDecisions {
  /** Set when the user chose Never for this folder. */
  never?: string;
  hooks: Record<string, HookApprovalRecord>;
}

interface HookApprovalsFile {
  version: 1;
  folders: Record<string, FolderHookDecisions>;
}

export function getHookApprovalsPath(): string {
  return join(resolveConfigDir(), HOOK_APPROVALS_FILE_NAME);
}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';

function folderKey(projectRoot: string): string {
  const normalized = normalizeFolderPath(projectRoot);
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

let cache: { path: string; mtimeMs: number; size: number; data: HookApprovalsFile } | null = null;

function emptyFile(): HookApprovalsFile {
  return { version: 1, folders: {} };
}

function readApprovals(): HookApprovalsFile {
  const file = getHookApprovalsPath();
  try {
    if (!existsSync(file)) return emptyFile();
    const { mtimeMs, size } = statSync(file);
    if (cache && cache.path === file && cache.mtimeMs === mtimeMs && cache.size === size) return cache.data;
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as Partial<HookApprovalsFile>;
    const data: HookApprovalsFile = {
      version: 1,
      folders: parsed && typeof parsed.folders === 'object' && parsed.folders !== null ? parsed.folders : {},
    };
    cache = { path: file, mtimeMs, size, data };
    return data;
  } catch {
    // Unreadable: approve nothing (fail closed)
    return emptyFile();
  }
}

function writeApprovals(data: HookApprovalsFile): void {
  const file = getHookApprovalsPath();
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf-8');
  try {
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
  cache = null;
}

function folderDecisions(data: HookApprovalsFile, projectRoot: string): FolderHookDecisions | undefined {
  const entry = data.folders[folderKey(projectRoot)];
  return entry && typeof entry === 'object' ? entry : undefined;
}

// ============================================================================
// Command parsing and fingerprint
// ============================================================================

/**
 * Split a shell command into words (quotes and backslash escapes honoured; no expansion).
 * On Windows a backslash is a path separator: it escapes only a `"` inside double quotes.
 */
export function splitShellWords(command: string, platform: NodeJS.Platform = process.platform): string[] {
  const words: string[] = [];
  let current = '';
  let inWord = false;
  let quote: '"' | "'" | null = null;
  const windows = platform === 'win32';
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === '\\' && quote === '"' && i + 1 < command.length && (!windows || command[i + 1] === '"')) current += command[++i];
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
    } else if (ch === '\\' && i + 1 < command.length && !windows) {
      current += command[++i];
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) words.push(current);
      current = '';
      inWord = false;
    } else if (ch === ';' || ch === '|' || ch === '&') {
      if (inWord) words.push(current);
      words.push(ch);
      current = '';
      inWord = false;
    } else {
      current += ch;
      inWord = true;
    }
  }
  if (inWord) words.push(current);
  return words;
}

/** The executable and arguments a hook runs, for the review list. Agent hooks run no command. */
export function describeHookCommand(command: string): { executable: string; args: string[] } {
  const words = splitShellWords(command.trim());
  return { executable: words[0] ?? '', args: words.slice(1) };
}

const SCRIPT_EXTENSIONS = /\.(sh|bash|zsh|fish|ps1|psm1|bat|cmd|py|rb|pl|php|js|mjs|cjs|ts|mts|cts|lua|tcl|r)$/i;
const MAX_SCRIPT_BYTES = 5 * 1024 * 1024;

/**
 * Files a shell command may run, whose contents an approval is bound to:
 * - a program named by path (`./tools/check`, `$NEXGILE_PROJECT_ROOT/bin/x`),
 * - the script an interpreter runs (`bash scripts/hook.sh`, `node tools/lint`),
 * - any word with a script extension (`.sh`, `.py`, `.js`, …).
 * Other arguments (an output or data file) are not, so a hook that writes a
 * log does not lapse its own approval. Relative paths resolve against the
 * action's folder; `$NEXGILE_PROJECT_ROOT` is expanded.
 */
export function scriptPathsInCommand(command: string, baseDir: string, projectRoot: string): string[] {
  return scriptPathsInWords(splitShellWords(command), baseDir, projectRoot);
}

const INTERPRETERS = new Set([
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'node', 'nodejs', 'bun', 'deno', 'tsx', 'ts-node', 'python', 'python3', 'py',
  'ruby', 'perl', 'php', 'lua', 'pwsh', 'powershell', 'cmd', 'tclsh', 'rscript',
]);
/** Options after which an interpreter runs inline code, not a script file. */
const INLINE_CODE_OPTIONS = /^(-e|-c|-p|--eval|--print|-command|\/c|\/k)$/i;

function programName(word: string): string {
  return (word.split(/[\\/]/).pop() ?? word).toLowerCase().replace(/\.(exe|cmd|bat)$/, '');
}

/** {@link scriptPathsInCommand} for a command already split into words (hooks.json: executable and args). */
export function scriptPathsInWords(words: readonly string[], baseDir: string, projectRoot: string): string[] {
  const paths = new Set<string>();
  // Where a word stands in its command: the program, or the script slot of an interpreter
  let position: 'program' | 'script' | 'argument' = 'program';
  for (const raw of words) {
    if (raw === ';' || raw === '|' || raw === '&') {
      position = 'program';
      continue;
    }
    const at: 'program' | 'script' | 'argument' = position;
    if (at === 'program' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(raw)) continue; // FOO=bar before the program
    if (at === 'script' && raw.startsWith('-')) {
      if (INLINE_CODE_OPTIONS.test(raw)) position = 'argument';
      continue;
    }
    position = at === 'program' && INTERPRETERS.has(programName(raw)) ? 'script' : 'argument';
    if (!raw || raw.startsWith('-') || /[*?\[\]{}<>]/.test(raw) || /^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) continue;
    const word = raw
      .replace(/^\$\{?NEXGILE_PROJECT_ROOT\}?/, projectRoot)
      .replace(/^%NEXGILE_PROJECT_ROOT%/i, projectRoot);
    if (word.includes('$') || word.includes('%')) continue;
    const looksLikePath = word.includes('/') || word.includes('\\');
    const bound = SCRIPT_EXTENSIONS.test(word) || (at === 'program' && looksLikePath) || at === 'script';
    if (!bound) continue;
    paths.add(isAbsolute(word) ? resolve(word) : resolve(baseDir, word));
  }
  return [...paths].sort();
}

function scriptDigest(path: string): string | null {
  try {
    const stat = statSync(path);
    if (!stat.isFile()) return null;
    if (stat.size > MAX_SCRIPT_BYTES) return `size:${stat.size}:${stat.mtimeMs}`;
    return createHash('sha256').update(readFileSync(path)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Fingerprint an approval is bound to: what the hook runs and when (not its
 * name, description or on/off switch), plus the contents of the scripts its
 * command names. A named file that does not exist (yet) counts as missing,
 * so creating it later asks again.
 */
function scriptEntries(paths: string[]): Array<[string, string]> {
  return paths
    .map(path => ({ path, digest: scriptDigest(path) }))
    // A path-like word that is not a file (a folder, an output path) only counts when it looks like a script
    .filter(entry => entry.digest !== null || SCRIPT_EXTENSIONS.test(entry.path))
    .map(entry => [entry.path, entry.digest ?? 'missing']);
}

function resolveCwd(projectRoot: string, cwd: string | undefined): string {
  return cwd ? (isAbsolute(cwd) ? cwd : resolve(projectRoot, cwd)) : projectRoot;
}

export function computeHookFingerprint(hook: HookDefinition, projectRoot: string): string {
  const action = hook.action;
  const baseDir = resolveCwd(projectRoot, action.type === 'shell' ? action.cwd : undefined);
  const scripts = action.type === 'shell' ? scriptEntries(scriptPathsInCommand(action.command, baseDir, projectRoot)) : [];
  const material = {
    trigger: hook.trigger,
    matcher: hook.matcher ?? null,
    action: action.type === 'shell'
      ? { type: 'shell', command: action.command, cwd: action.cwd ?? null }
      : { type: 'agent', prompt: action.prompt },
    timeout: hook.timeout,
    confirm: hook.confirm ?? null,
    scripts,
  };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}

/** Approval id of a hooks.json hook (MSH-12 format): hook-file ids never contain ":". */
export function hooksJsonApprovalId(hookId: string): string {
  return `hooks.json:${hookId}`;
}

/** Fingerprint of a hooks.json hook: everything it runs and when, plus the scripts it names. */
export function computeHooksJsonFingerprint(hook: HooksJsonHook, projectRoot: string): string {
  const baseDir = resolveCwd(projectRoot, hook.cwd);
  const words = hook.type === 'command' && hook.command ? [hook.command, ...hook.args] : [];
  // A command run through a shell (`sh -c "<line>"`, `cmd.exe /d /s /c <line>`: hooks
  // migrated from OpenCode's hook files, MSH-20) binds the scripts its line runs too
  const inline = hook.type === 'command' ? shellInlineLine(hook.command, hook.args) : null;
  const scriptPaths = [...scriptPathsInWords(words, baseDir, projectRoot), ...(inline ? scriptPathsInCommand(inline, baseDir, projectRoot) : [])];
  const material = {
    event: hook.event,
    type: hook.type,
    command: hook.command ?? null,
    args: hook.args,
    cwd: hook.cwd ?? null,
    env: hook.env,
    matcher: hook.matcher,
    prompt: hook.prompt ?? null,
    timeoutMs: hook.timeoutMs,
    enforcement: hook.enforcement,
    failureMode: hook.failureMode,
    passStdin: hook.passStdin,
    scripts: scriptEntries([...new Set(scriptPaths)].sort()),
    // MSH-13's fields join only when set, so approvals of earlier hooks stay valid
    ...(hook.model !== undefined ? { model: hook.model } : {}),
    ...(hook.url !== undefined ? { url: hook.url } : {}),
    ...(hook.headers !== undefined ? { headers: hook.headers } : {}),
    ...(hook.allowedEnvVars !== undefined ? { allowedEnvVars: hook.allowedEnvVars } : {}),
    ...(hook.server !== undefined ? { server: hook.server } : {}),
    ...(hook.tool !== undefined ? { tool: hook.tool } : {}),
    ...(hook.input !== undefined ? { input: hook.input } : {}),
    // OpenCode extensions (MSH-20) change what runs: a new chat, or a question first
    ...(hook.newChat ? { newChat: true } : {}),
    ...(hook.confirm ? { confirm: hook.confirm } : {}),
  };
  return createHash('sha256').update(JSON.stringify(material)).digest('hex');
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'cmd']);

/** The command line a shell runs inline (`sh -c <line>`, `cmd /c <line>`), or null. */
function shellInlineLine(command: string | undefined, args: readonly string[]): string | null {
  if (!command || !SHELLS.has(programName(command))) return null;
  const index = args.findIndex(arg => /^(-c|\/c)$/i.test(arg));
  return index >= 0 && typeof args[index + 1] === 'string' ? args[index + 1]! : null;
}

// ============================================================================
// Decisions
// ============================================================================

/** Global hooks need no approval; a project hook is approved, waiting, or off for good. */
export function getHookApprovalState(projectRoot: string, loaded: Pick<LoadedHook, 'id' | 'scope' | 'hook'>): HookApprovalState {
  if (loaded.scope !== 'project') return 'approved';
  return getApprovalStateByFingerprint(projectRoot, loaded.id, () => computeHookFingerprint(loaded.hook, projectRoot));
}

/** A project hooks.json hook's approval (global ones need none). */
export function getHooksJsonApprovalState(projectRoot: string, loaded: { scope: string; hook: HooksJsonHook }): HookApprovalState {
  if (loaded.scope !== 'project') return 'approved';
  return getApprovalStateByFingerprint(projectRoot, hooksJsonApprovalId(loaded.hook.id), () => computeHooksJsonFingerprint(loaded.hook, projectRoot));
}

/** Where an approval id stands against the fingerprint of the hook as it is now. */
export function getApprovalStateByFingerprint(projectRoot: string, id: string, fingerprint: () => string): HookApprovalState {
  const decisions = folderDecisions(readApprovals(), projectRoot);
  if (decisions?.never) return 'never';
  const record = decisions?.hooks?.[id];
  if (!record) return 'pending';
  return record.fingerprint === fingerprint() ? 'approved' : 'pending';
}

/**
 * Whether a hook was approved once and has changed since (its command, arguments or
 * a script it runs): the reference's "stale" state (MSH-17). It does not run until it
 * is reviewed again, like a hook never approved.
 */
export function hasChangedSinceApproval(projectRoot: string, id: string, fingerprint: () => string): boolean {
  const decisions = folderDecisions(readApprovals(), projectRoot);
  if (!decisions || decisions.never) return false;
  const record = decisions.hooks?.[id];
  return !!record && record.fingerprint !== fingerprint();
}

/** Whether the folder's project hooks were turned off with Never. */
export function areProjectHooksNever(projectRoot: string): boolean {
  return !!folderDecisions(readApprovals(), projectRoot)?.never;
}

/** Approve these project hooks as they are now (clears a Never for the folder). */
export function approveProjectHooks(projectRoot: string, hooks: ReadonlyArray<Pick<LoadedHook, 'id' | 'scope' | 'hook'>>): void {
  approveHookFingerprints(projectRoot, hooks
    .filter(loaded => loaded.scope === 'project')
    .map(loaded => ({ id: loaded.id, fingerprint: computeHookFingerprint(loaded.hook, projectRoot) })));
}

/** Approve entries by approval id and fingerprint (hook files, agent hooks, hooks.json); clears a Never. */
export function approveHookFingerprints(projectRoot: string, entries: ReadonlyArray<{ id: string; fingerprint: string }>): void {
  const data = structuredClone(readApprovals());
  const key = folderKey(projectRoot);
  const decisions: FolderHookDecisions = { hooks: { ...(data.folders[key]?.hooks ?? {}) } };
  const now = new Date().toISOString();
  for (const entry of entries) decisions.hooks[entry.id] = { fingerprint: entry.fingerprint, approvedAt: now };
  data.folders[key] = decisions;
  writeApprovals(data);
}

/** Never: keep every project hook of this folder off, and stop asking. */
export function setProjectHooksNever(projectRoot: string): void {
  const data = structuredClone(readApprovals());
  data.folders[folderKey(projectRoot)] = { never: new Date().toISOString(), hooks: {} };
  writeApprovals(data);
}

/** Revoke Hook Approval: forget the folder's decisions, so its project hooks stop and the user is asked again. */
export function revokeProjectHookApprovals(projectRoot: string): boolean {
  const data = structuredClone(readApprovals());
  const key = folderKey(projectRoot);
  if (!data.folders[key]) return false;
  delete data.folders[key];
  writeApprovals(data);
  return true;
}

/** Forget one hook's approval (its file was deleted). */
export function forgetProjectHookApproval(projectRoot: string, hookId: string): void {
  const data = readApprovals();
  const decisions = folderDecisions(data, projectRoot);
  if (!decisions?.hooks?.[hookId]) return;
  const next = structuredClone(data);
  delete next.folders[folderKey(projectRoot)]!.hooks[hookId];
  writeApprovals(next);
}

/**
 * Whether a hook may approve (answer "allow" to) a tool call or permission
 * request. Only the user's own global hooks may; project hooks can block but
 * never approve, and a global "deny" always wins over any "allow".
 */
export function canHookApproveToolCall(origin: HookFileScope | string | undefined): boolean {
  return origin === 'global';
}
