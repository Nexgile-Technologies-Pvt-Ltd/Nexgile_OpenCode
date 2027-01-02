/**
 * Hook engine for `hooks.json` (MSH-12): which hooks an event runs, how a
 * command hook runs, and what its exit code means.
 *
 * - A command hook is argv: `command` + `args`, never a shell string. It gets
 *   one JSON document on stdin (the payload, payload.ts) unless `passStdin` is
 *   false, and runs in the project root (or its `cwd`).
 * - Exit 0 is fine. Exit 2 blocks, with stderr as the reason, on an event that
 *   can block; on PostToolUse / PostToolUseFailure the stderr is handed to the
 *   agent instead, and on the file events it is shown to the user only. Any
 *   other exit, a timeout or a spawn failure is a broken hook, handled by its
 *   `failureMode`: `warn` (default) tells the user and carries on, `block`
 *   blocks like exit 2 where the event can block, `ignore` says nothing.
 * - An agent hook hands the running agent its `prompt` as an instruction, after
 *   the turn's tool results (file events and post-tool events only), at most 5
 *   per user message (MSH-13).
 * - `prompt`, `verifier`, `http` and `mcp_tool` hooks (MSH-13) run through the
 *   execution's `runAction`, which answers as a command would at exit 0
 *   (model-actions.ts, network-actions.ts): the contract reads them alike.
 *
 * JSON answers, `updatedInput`, the hook's environment and the full matcher
 * vocabulary are MSH-14 (contract.ts builds on this module).
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { wrapChildCommand } from '../utils/child-command-wrapper.ts';
import { getCommandLauncher, type LaunchPlan } from '../sandbox/command-launcher.ts';
import { maskTexts, sessionSecretMask } from '../agent/secret-output.ts';
import { statSync } from '../utils/guarded-fs.ts';
import { basename, isAbsolute, resolve } from 'node:path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { appendOutputLog } from '../output-logs/store.ts';
import { HOOK_OUTPUT_NOT_LOGGED_NOTE, isHookVerboseLogging } from './settings.ts';
import { matchesAnyGlob } from '../utils/glob-match.ts';
import { canonicalToolName, hookRelativePath } from './matcher.ts';
import {
  canHookEventBlock,
  FILE_HOOK_EVENTS,
  hookEventHasSubject,
  POST_TOOL_HOOK_EVENTS,
  TOOL_HOOK_EVENTS,
  type HookEventName,
} from './events.ts';
import { isOpenCodeRuntimeHook, type LoadedHooksJsonHook } from './hooks-file.ts';
import { escapeHookAgentText } from './contract.ts';
import { lastWords } from './last-words.ts';
import { wordsForWindowsBash } from '../terminal/windows-bash.ts';
import { normalizeModeSlug } from '../modes/builtin.ts';

/** Exit code that means "block" (Claude Code's and the Coding Agent's). */
export const HOOK_BLOCK_EXIT_CODE = 2;
/** Cap for stdout / stderr read from a hook. */
export const HOOK_STDOUT_MAX_BYTES = 1_048_576;
/** Cap for text handed to the agent from one hook (head + tail). */
export const HOOK_AGENT_OUTPUT_MAX_CHARS = 32 * 1024;
const KILL_GRACE_MS = 2_000;

// ============================================================================
// What happened
// ============================================================================

/** The tool an event is about. */
export interface HookToolContext {
  name: string;
  input?: Record<string, unknown>;
  toolUseId?: string;
  /** Files the call names, absolute or relative to the project root. */
  paths?: string[];
}

/** What an event is about, for matching and for the hook's arguments. */
export interface HookEventContext {
  event: HookEventName;
  /** The event's subject (events.ts `HOOK_EVENT_SUBJECTS`). */
  subject?: string;
  tool?: HookToolContext;
  /** The one file of a file event or FileChanged (absolute or project-relative). */
  filePath?: string;
  /** The session's mode (OpenCode: its agent, `default` without one). */
  mode?: string;
}

// ============================================================================
// Matching
// ============================================================================

/**
 * The Coding Agent's tool names, as the app's tools (Claude spelling): a
 * hooks.json written for it matches here unchanged.
 */
export const CODING_AGENT_TOOL_NAMES: Readonly<Record<string, readonly string[]>> = {
  read_file: ['Read', 'NotebookRead'],
  write_to_file: ['Write'],
  apply_diff: ['Edit', 'MultiEdit'],
  apply_patch: ['Edit', 'MultiEdit', 'Write'],
  edit: ['Edit', 'MultiEdit'],
  edit_file: ['Edit', 'MultiEdit'],
  search_and_replace: ['Edit', 'MultiEdit'],
  insert_content: ['Edit'],
  execute_command: ['Bash', 'PowerShell'],
  monitor: ['Monitor'],
  list_files: ['Glob', 'LS', 'Ls'],
  search_files: ['Grep'],
  codebase_search: ['Grep'],
  web_fetch: ['WebFetch'],
  fetch: ['WebFetch'],
  web_search: ['WebSearch'],
  new_task: ['Task', 'Agent'],
  new_parallel_tasks: ['Task', 'Agent'],
  ask_followup_question: ['AskUserQuestion'],
  update_todo_list: ['TodoWrite'],
  browser_action: ['browser_tool', 'mcp__session__browser_tool', 'browser_request_takeover', 'mcp__session__browser_request_takeover', 'browser_handle_dialog', 'mcp__session__browser_handle_dialog'],
};

/** `*` and `?` wildcards of a matcher entry. */
function wildcard(pattern: string): RegExp {
  return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);
}

/** The MCP server and tool of a call (`mcp__<server>__<tool>`), session tools excluded. */
function mcpParts(toolName: string): { server: string; tool: string } | null {
  if (!toolName.startsWith('mcp__') || toolName.startsWith('mcp__session__')) return null;
  const rest = toolName.slice('mcp__'.length);
  const separator = rest.indexOf('__');
  return separator === -1 ? null : { server: rest.slice(0, separator), tool: rest.slice(separator + 2) };
}

/** A session tool's own name (`mcp__session__x`, `session__x`), or null. */
function sessionToolName(toolName: string): string | null {
  const match = /^(?:mcp__session__|session__)(.+)$/.exec(toolName);
  return match ? match[1]! : null;
}

/**
 * Whether one entry of a hook's `tools` / `excludeTools` names the tool:
 * `*`, the tool's name in either backend's spelling, the Coding Agent's name
 * for it (`write_to_file`, `execute_command`, …), `mcp:<server>/<tool>` with
 * wildcards (`mcp:github/*`), or `custom:<name>` for one of the app's own
 * session tools.
 */
export function matchesHookToolEntry(entry: string, toolName: string): boolean {
  const pattern = entry.trim();
  if (!pattern) return false;
  if (pattern === '*') return true;
  if (pattern === toolName || canonicalToolName(pattern) === canonicalToolName(toolName)) return true;
  if (pattern.startsWith('mcp:')) {
    const parts = mcpParts(toolName);
    if (!parts) return false;
    const [server, tool = '*'] = pattern.slice(4).split('/');
    // Server slugs are sanitized into tool names (dots become underscores)
    const clean = (value: string) => value.replace(/[^a-zA-Z0-9_*?-]/g, '_');
    return wildcard(clean(server ?? '')).test(parts.server) && wildcard(clean(tool)).test(parts.tool);
  }
  if (pattern.startsWith('custom:')) {
    const own = sessionToolName(toolName);
    return own !== null && wildcard(pattern.slice(7)).test(own);
  }
  const mapped = CODING_AGENT_TOOL_NAMES[pattern];
  if (mapped) return mapped.includes(canonicalToolName(toolName)) || mapped.includes(toolName);
  return pattern.includes('*') && wildcard(pattern).test(toolName);
}

function relativeTo(projectRoot: string, path: string): string {
  return hookRelativePath(path, projectRoot);
}

/**
 * Whether a hooks.json hook's matcher matches the event. `paths` are globs
 * against the project-relative files of the call (or the one file of a file
 * event); `subjects` must name the event's subject (an event without one never
 * matches them). Does not look at `enabled` or the event name.
 */
export function matchesHooksJsonMatcher(hook: LoadedHooksJsonHook, ctx: HookEventContext, projectRoot: string): boolean {
  const { matcher } = hook.hook;
  const isToolEvent = TOOL_HOOK_EVENTS.has(ctx.event) || FILE_HOOK_EVENTS.has(ctx.event) || ctx.event === 'PostToolBatch';

  if (matcher.subjects?.length) {
    if (!hookEventHasSubject(ctx.event)) return false;
    if (ctx.event === 'FileChanged') {
      if (!ctx.filePath) return false;
      const rel = relativeTo(projectRoot, ctx.filePath);
      const name = basename(rel);
      if (!matcher.subjects.some(subject => subject === name || relativeTo(projectRoot, subject) === rel)) return false;
    } else if (!ctx.subject || !matcher.subjects.includes(ctx.subject)) {
      return false;
    }
  }

  if (isToolEvent) {
    if (matcher.tools?.length) {
      if (!ctx.tool) return false;
      if (!matcher.tools.some(entry => matchesHookToolEntry(entry, ctx.tool!.name))) return false;
    }
    if (matcher.excludeTools?.length && ctx.tool && matcher.excludeTools.some(entry => matchesHookToolEntry(entry, ctx.tool!.name))) {
      return false;
    }
    if (matcher.paths?.length) {
      const files = FILE_HOOK_EVENTS.has(ctx.event)
        ? (ctx.filePath ? [ctx.filePath] : [])
        : (ctx.tool?.paths ?? []);
      if (files.length === 0) return false;
      if (!files.some(file => matchesAnyGlob(relativeTo(projectRoot, file), matcher.paths!))) return false;
    }
  }

  if (matcher.modes?.length && !matchesHookModes(matcher.modes, ctx.mode)) return false;
  return true;
}

/** `modes` (MSH-14): the session's mode must be listed (older slugs such as `ask` read as their mode). */
export function matchesHookModes(modes: readonly string[], mode: string | undefined): boolean {
  const current = normalizeModeSlug(mode ?? 'code');
  return modes.some(entry => entry === mode || normalizeModeSlug(entry) === current);
}

/** The prompt of a new chat an agent hook starts: its prompt, then the event and the file. */
export function newChatPrompt(prompt: string, event: HookEventName, relativePath?: string): string {
  const what = event === 'PostFileCreate' ? 'was created' : event === 'PostFileDelete' ? 'was deleted' : event === 'PostFileSave' ? 'was saved' : null;
  if (!relativePath || !what) return prompt.trim();
  return `${prompt.trim()}\n\n<file_hook event="${event}" path="${relativePath.replace(/"/g, '&quot;')}">The file \`${relativePath}\` ${what} (${event} hook).</file_hook>`;
}

/**
 * The enabled hooks of `event` whose matcher matches, in order (global first,
 * then project). Hooks OpenCode's own runtime runs (a Stop hook that asks
 * first, an agent hook that adds to the conversation: MSH-20) are not the
 * engine's.
 */
export function selectHooksForEvent(
  hooks: readonly LoadedHooksJsonHook[],
  ctx: HookEventContext,
  projectRoot: string,
): LoadedHooksJsonHook[] {
  return hooks.filter(loaded =>
    loaded.hook.enabled
    && !loaded.untrusted
    && !(loaded.origin.format === 'nexgile' && isOpenCodeRuntimeHook(loaded.hook))
    && loaded.hook.event === ctx.event
    && matchesHooksJsonMatcher(loaded, ctx, projectRoot),
  );
}

// ============================================================================
// Running a command
// ============================================================================

export interface HookCommandSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Written to stdin, then stdin is closed. Undefined: stdin is closed at once. */
  stdin?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface HookCommandResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  /** Spawn failure (command not found, …). */
  error?: string;
  /** Why a hook that runs no process failed, in words (MSH-13): used as written. */
  failure?: string;
  /**
   * The hook was not run: its per-turn budget is spent (MSH-13). A guard refuses instead,
   * a hook that can refuse warns; `warn` says whether this is the turn's first word of it.
   */
  skipped?: { reason: string; warn: boolean };
  durationMs: number;
}

export type HookCommandRunner = (spec: HookCommandSpec) => Promise<HookCommandResult>;

function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      spawnSync(programOnPath('taskkill'), ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    } catch {
      child.kill(signal);
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
}

/**
 * `command` as spawned: a path with a separator is resolved against the
 * working directory; a bare name is looked up on PATH by the OS.
 */
export function resolveHookExecutable(command: string, cwd: string): string {
  if (isAbsolute(command)) return command;
  if (command.includes('/') || command.includes('\\')) return resolve(cwd, command);
  return command;
}

/**
 * `cmd.exe /d /s /c <line>` (a shell action on Windows) as Node must hand it over: cmd.exe reads its
 * own command line, not the C runtime's, so Node's default quoting (each `"` inside an argument as
 * `\"`) reaches it as text and breaks a quoted path such as `"C:\Program Files\nodejs\node.exe"`.
 * As Node does for `shell: true`: the line goes verbatim, in quotes, which `/s` takes off again.
 * Undefined for any other command.
 */
export function cmdExeVerbatimArgs(executable: string, args: readonly string[], platform: NodeJS.Platform = process.platform): string[] | undefined {
  if (platform !== 'win32' || !/(^|[\\/])cmd(\.exe)?$/i.test(executable) || args.length !== 4) return undefined;
  const [d, sw, c, line] = args;
  if (d?.toLowerCase() !== '/d' || sw?.toLowerCase() !== '/s' || c?.toLowerCase() !== '/c' || line === undefined) return undefined;
  return [d, sw, c, `"${line}"`];
}

/**
 * Run argv with a timeout, stdin and capped output. Never throws.
 *
 * In the cloud runner a command launcher is set (RUN-16, `sandbox/command-launcher.ts`): the hook then runs as
 * the launcher says (in bubblewrap and `limit-run`, with the environment it builds), and a launcher that
 * refuses (no sandbox where one is required) is the hook's spawn error. The desktop sets none.
 */
export const runHookCommand: HookCommandRunner = (spec) => {
  const launcher = getCommandLauncher();
  if (!launcher) return spawnHookCommand(spec);
  const started = Date.now();
  const executable = resolveHookExecutable(spec.command, spec.cwd);
  return launcher({ command: executable, args: [...spec.args], cwd: spec.cwd, env: spec.env, purpose: 'hook' }).then(
    plan => spawnHookCommand(spec, plan),
    (error: unknown) => ({ exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: false, error: error instanceof Error ? error.message : String(error), durationMs: Date.now() - started }),
  );
};

function spawnHookCommand(spec: HookCommandSpec, plan?: LaunchPlan): Promise<HookCommandResult> {
  const started = Date.now();
  return new Promise<HookCommandResult>((resolvePromise) => {
    let child: ChildProcess;
    const executable = resolveHookExecutable(spec.command, spec.cwd);
    // Windows runs .cmd / .bat files only through cmd.exe
    const viaShell = !plan && process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable);
    const args = wordsForWindowsBash(executable, spec.args);
    const verbatim = viaShell || plan ? undefined : cmdExeVerbatimArgs(executable, args);
    // Through the cloud runner's process limits when it set them (RUN-09; never on Windows), or as its launcher says (RUN-16)
    const launch = plan
      ? { command: plan.file, args: plan.args }
      : verbatim || viaShell ? { command: executable, args: verbatim ?? args } : wrapChildCommand(executable, args);
    try {
      child = spawn(launch.command, launch.args, {
        cwd: spec.cwd,
        env: plan ? plan.env : spec.env,
        shell: viaShell,
        ...(verbatim ? { windowsVerbatimArguments: true } : {}),
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (error) {
      resolvePromise({ exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: false, error: error instanceof Error ? error.message : String(error), durationMs: Date.now() - started });
      return;
    }

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const capture = (current: string, text: string) =>
      current.length >= HOOK_STDOUT_MAX_BYTES ? current : (current + text).slice(0, HOOK_STDOUT_MAX_BYTES);
    child.stdout?.setEncoding('utf8').on('data', (text: string) => { stdout = capture(stdout, text); });
    child.stderr?.setEncoding('utf8').on('data', (text: string) => { stderr = capture(stderr, text); });
    child.stdin?.on('error', () => { /* a hook that does not read stdin closes it early */ });
    if (spec.stdin !== undefined) child.stdin?.end(spec.stdin);
    else child.stdin?.end();

    const stop = () => {
      killTree(child, 'SIGTERM');
      killTimer = setTimeout(() => killTree(child, 'SIGKILL'), KILL_GRACE_MS);
      killTimer.unref?.();
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, spec.timeoutMs);
    const onAbort = () => { aborted = true; stop(); };
    if (spec.signal) {
      if (spec.signal.aborted) onAbort();
      else spec.signal.addEventListener('abort', onAbort, { once: true });
    }
    const settle = (exitCode: number | null, error?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (killTimer && !timedOut && !aborted) clearTimeout(killTimer);
      spec.signal?.removeEventListener('abort', onAbort);
      resolvePromise({
        exitCode: timedOut || aborted ? null : exitCode,
        stdout,
        stderr,
        timedOut,
        aborted,
        ...(error ? { error } : {}),
        durationMs: Date.now() - started,
      });
    };
    child.on('error', error => settle(null, error.message));
    child.on('close', code => settle(code));
  });
}

// ============================================================================
// Outcome
// ============================================================================

export type HookRunStatus = 'ok' | 'blocked' | 'failed' | 'timed_out' | 'cancelled' | 'skipped';

/** One hook's run, for the Output panel and tests. */
export interface HookRunReport {
  hookId: string;
  scope: LoadedHooksJsonHook['scope'];
  event: HookEventName;
  type: LoadedHooksJsonHook['hook']['type'];
  status: HookRunStatus;
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  /** What became of the run, in words (block reason, warning, context handed over). */
  note?: string;
  /** The display name of where it came from (a plugin, a skill, Claude format). */
  origin?: string;
  /** The chat an agent hook with `newChat` started (MSH-20). */
  sessionId?: string;
}

export interface HookEventOutcome {
  event: HookEventName;
  /** A hook refused what was about to happen (only on an event that can block). */
  blocked: boolean;
  /** Why, for the agent and the user. */
  reason?: string;
  /** The hook that blocked. */
  blockedBy?: string;
  /** Text for the agent (already formatted and escaped), in hook order. */
  agentContext: string[];
  /** Notices for the user: warnings about broken hooks, what file hooks reported. */
  notices: string[];
  runs: HookRunReport[];
}

export function emptyHookOutcome(event: HookEventName): HookEventOutcome {
  return { event, blocked: false, agentContext: [], notices: [], runs: [] };
}

/**
 * Text that reaches the agent from a hook: markup escaped, so a
 * `<user_message>` or `<system-reminder>` a hook prints never reads as the
 * user's message or the app's own block.
 */
export function escapeHookText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
}

/** At most HOOK_AGENT_OUTPUT_MAX_CHARS characters: the head and the tail. */
export function capHookOutput(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= HOOK_AGENT_OUTPUT_MAX_CHARS) return trimmed;
  const half = Math.floor(HOOK_AGENT_OUTPUT_MAX_CHARS / 2);
  return `${trimmed.slice(0, half)}\n… (${trimmed.length - 2 * half} characters left out) …\n${trimmed.slice(-half)}`;
}

/** One block of hook context for the agent. */
export function formatHookContext(loaded: LoadedHooksJsonHook, event: HookEventName, text: string): string {
  return `<hook_context hook="${escapeAttr(loaded.hook.id)}" scope="${loaded.scope}" event="${event}">\n${escapeHookAgentText(capHookOutput(text))}\n</hook_context>`;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Where a hook came from, for messages. */
export function describeHookOrigin(loaded: LoadedHooksJsonHook): string {
  if (loaded.origin.plugin) return `plugin ${loaded.origin.plugin}`;
  if (loaded.origin.skill) return `skill ${loaded.origin.skill}`;
  return loaded.scope;
}

// ============================================================================
// Running an event
// ============================================================================

/** Everything a run needs besides the hooks. */
export interface HookExecution {
  projectRoot: string;
  /** The payload of one hook (payload.ts builds it per hook: `hook_event_name` differs per origin). */
  payloadFor: (loaded: LoadedHooksJsonHook) => Record<string, unknown>;
  /** The environment of one hook. */
  envFor: (loaded: LoadedHooksJsonHook) => Record<string, string>;
  /** The absolute path `{{filePath}}` stands for (file events, FileChanged). */
  filePathArg?: string;
  signal?: AbortSignal;
  runCommand?: HookCommandRunner;
  /** Called with each finished run (Output panel, history). */
  onRun?: (report: HookRunReport, loaded: LoadedHooksJsonHook) => void;
  /**
   * Interpret a command's stdout and exit code (MSH-14: JSON answers). Returns
   * null to fall back to the exit-code contract alone.
   */
  interpret?: HookAnswerInterpreter;
  /** Still allowed to run (trust revoked mid-session stops project hooks at their next run). */
  mayRun?: (loaded: LoadedHooksJsonHook) => boolean;
  /** Runs a hook that is not a command or an agent hook (MSH-13). Without it such hooks fail. */
  runAction?: HookActionRunner;
  /**
   * One more agent-hook instruction for this user message (MSH-13: 5 per message, each hook
   * once per file). `ok: false` skips it, with `warning` the first time.
   */
  takeAgentInstruction?: (loaded: LoadedHooksJsonHook, files: string) => { ok: boolean; warning?: string };
  /**
   * Starts a new chat for an agent hook with `newChat` (OpenCode extension,
   * MSH-20). Without it such a hook is skipped.
   */
  startChat?: (request: { loaded: LoadedHooksJsonHook; event: HookEventName; prompt: string; filePath?: string }) => Promise<{ sessionId?: string } | void>;
}

/** What a `prompt`, `verifier`, `http` or `mcp_tool` hook needs to run. */
export interface HookActionRequest {
  loaded: LoadedHooksJsonHook;
  event: HookEventName;
  /** The document a command hook reads on stdin. */
  payload: Record<string, unknown>;
  /** The absolute file of a file event (`{{filePath}}`). */
  filePathArg?: string;
  timeoutMs: number;
  signal?: AbortSignal;
}

export type HookActionRunner = (request: HookActionRequest) => Promise<HookCommandResult>;

/** What one command's answer did to the outcome (contract.ts fills it from JSON). */
export interface HookAnswerEffect {
  /** A refusal on an event that can block (exit 2, `decision: "deny"`, `continue: false`, …). */
  block?: { reason: string };
  /** Text for the agent. */
  agentContext?: string;
  /** A notice for the user (`systemMessage`). */
  notice?: string;
  /** Anything else the event reads (permission decision, rewrite, …): kept for the caller. */
  extra?: Record<string, unknown>;
  /** The answer was malformed: a broken hook. */
  invalid?: string;
}

export type HookAnswerInterpreter = (
  loaded: LoadedHooksJsonHook,
  event: HookEventName,
  result: HookCommandResult,
) => HookAnswerEffect | null;

/** Extra answers collected by the interpreter, per hook, in order. */
export interface HookEventOutcomeWithExtras extends HookEventOutcome {
  extras: Array<{ hook: LoadedHooksJsonHook; extra: Record<string, unknown> }>;
}

/** Why a hook failed, in words. */
function brokenReason(result: HookCommandResult): string {
  if (result.failure) return result.failure;
  if (result.timedOut) return 'timed out';
  if (result.error) return `could not run: ${result.error}`;
  const stderr = result.stderr.trim();
  return `exited ${result.exitCode ?? 'without a code'}${stderr ? `: ${lastWords(stderr)}` : ''}`;
}

/** `{{filePath}}` in a command hook's arguments becomes the event's file. */
export function substituteFilePath(args: string[], filePath: string | undefined): string[] {
  if (!filePath) return args;
  return args.map(arg => (arg === '{{filePath}}' ? filePath : arg));
}

/** Where a hook's command runs: its `cwd` (relative to the project root, or absolute), else the project root. */
function hookCwd(projectRoot: string, cwd: string | undefined): string {
  return cwd ? resolve(projectRoot, cwd) : projectRoot;
}

/** Why a hook's own `cwd` cannot be used. Its command must not run elsewhere: `rm -rf *` meant for `dist` would empty the project. */
function cwdProblem(hook: LoadedHooksJsonHook['hook'], dir: string): string | undefined {
  if (!hook.cwd) return undefined;
  try {
    if (statSync(dir).isDirectory()) return undefined;
  } catch {
    // Missing, or not readable
  }
  return `its working directory was not found: ${dir}`;
}

/** The exit-code contract alone (no JSON): exit 2 blocks, other exits are broken hooks. */
export function interpretExitCode(event: HookEventName, result: HookCommandResult): HookAnswerEffect {
  if (result.exitCode === 0) return {};
  if (result.exitCode === HOOK_BLOCK_EXIT_CODE) {
    const stderr = result.stderr.trim();
    if (POST_TOOL_HOOK_EVENTS.has(event)) return stderr ? { agentContext: stderr } : {};
    if (FILE_HOOK_EVENTS.has(event)) return { notice: stderr || 'exited 2' };
    if (canHookEventBlock(event)) return { block: { reason: stderr } };
    return { notice: stderr || 'exited 2 (this event cannot block)' };
  }
  return { invalid: brokenReason(result) };
}

/** Payloads over this size are shrunk (docs: "Reading the payload"). */
export const HOOK_PAYLOAD_MAX_BYTES = 256 * 1024;
/** Values a guard reads, kept when a payload is shrunk. */
const KEPT_PAYLOAD_PATHS = new Set(['tool.name', 'tool.arguments.path', 'tool.arguments.file_path', 'tool.arguments.notebook_path', 'file.path', 'file.absolutePath']);

/**
 * The payload as stdin JSON. One over 256 KB is shrunk, not replaced: its
 * largest string values become `"[elided <n> bytes]"` until it fits, and it
 * gains `payloadElided: true`. `tool.name` and the paths a hook matched on
 * always survive.
 */
export function serializeHookPayload(payload: Record<string, unknown>, maxBytes = HOOK_PAYLOAD_MAX_BYTES): string {
  const text = JSON.stringify(payload);
  if (Buffer.byteLength(text) <= maxBytes) return text;
  const copy = JSON.parse(text) as Record<string, unknown>;
  const leaves: Array<{ parent: Record<string, unknown> | unknown[]; key: string | number; bytes: number }> = [];
  const walk = (value: unknown, path: string, parent: Record<string, unknown> | unknown[] | null, key: string | number) => {
    if (typeof value === 'string') {
      if (parent && !KEPT_PAYLOAD_PATHS.has(path)) leaves.push({ parent, key, bytes: Buffer.byteLength(value) });
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => walk(item, `${path}[]`, value, i));
    } else if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) walk(v, path ? `${path}.${k}` : k, value as Record<string, unknown>, k);
    }
  };
  walk(copy, '', null, '');
  leaves.sort((a, b) => b.bytes - a.bytes);
  copy.payloadElided = true;
  let size = Buffer.byteLength(JSON.stringify(copy));
  for (const leaf of leaves) {
    if (size <= maxBytes) break;
    const replacement = `[elided ${leaf.bytes} bytes]`;
    (leaf.parent as Record<string | number, unknown>)[leaf.key] = replacement;
    size -= leaf.bytes - Buffer.byteLength(replacement);
  }
  return JSON.stringify(copy);
}

/**
 * Run the given hooks (already selected for the event) in order. On an event
 * that can block, the first refusal ends the run: a refused call is refused.
 */
export async function runHooksJsonHooks(
  hooks: readonly LoadedHooksJsonHook[],
  ctx: HookEventContext,
  exec: HookExecution,
): Promise<HookEventOutcomeWithExtras> {
  const outcome: HookEventOutcomeWithExtras = { ...emptyHookOutcome(ctx.event), extras: [] };
  const runCommand = exec.runCommand ?? runHookCommand;
  const canBlock = canHookEventBlock(ctx.event);

  for (const loaded of hooks) {
    if (exec.signal?.aborted) break;
    if (exec.mayRun && !exec.mayRun(loaded)) continue;
    const { hook } = loaded;
    const label = `Hook "${hook.id}" (${describeHookOrigin(loaded)}, ${ctx.event})`;

    if (hook.type === 'agent' && hook.newChat) {
      // OpenCode extension (MSH-20): a new chat with the prompt and the file, not an instruction to this agent
      const relative = exec.filePathArg ? hookRelativePath(exec.filePathArg, exec.projectRoot) : undefined;
      const prompt = newChatPrompt((hook.prompt ?? '').replace(/\{\{filePath\}\}/g, relative ?? ''), ctx.event, relative);
      const report: HookRunReport = { hookId: hook.id, scope: loaded.scope, event: ctx.event, type: hook.type, status: 'ok', exitCode: null, durationMs: 0, stdout: '', stderr: '' };
      if (!exec.startChat) {
        report.status = 'skipped';
        report.note = 'skipped: no new chat can be started here';
      } else {
        const started = Date.now();
        try {
          const chat = await exec.startChat({ loaded, event: ctx.event, prompt, ...(relative ? { filePath: relative } : {}) });
          report.note = 'started a new chat';
          if (chat && chat.sessionId) report.sessionId = chat.sessionId;
        } catch (error) {
          report.status = 'failed';
          report.note = `could not start a chat: ${error instanceof Error ? error.message : String(error)}`;
          if (hook.failureMode !== 'ignore') outcome.notices.push(`${label} ${report.note}`);
        }
        report.durationMs = Date.now() - started;
      }
      outcome.runs.push(report);
      exec.onRun?.(report, loaded);
      continue;
    }

    if (hook.type === 'agent') {
      const relative = exec.filePathArg ? hookRelativePath(exec.filePathArg, exec.projectRoot) : undefined;
      const prompt = (hook.prompt ?? '').replace(/\{\{filePath\}\}/g, relative ?? '').trim();
      const files = relative ? `: ${relative}` : '';
      // At most 5 instructions per user message, each hook once per file (MSH-13)
      const allowance = exec.takeAgentInstruction?.(loaded, relative ?? '') ?? { ok: true };
      if (!allowance.ok) {
        if (allowance.warning) outcome.notices.push(allowance.warning);
        const skipped: HookRunReport = { hookId: hook.id, scope: loaded.scope, event: ctx.event, type: hook.type, status: 'skipped', exitCode: null, durationMs: 0, stdout: '', stderr: '', note: 'skipped: this message has had its agent-hook instructions' };
        outcome.runs.push(skipped);
        exec.onRun?.(skipped, loaded);
        continue;
      }
      if (prompt) outcome.agentContext.push(`<hook_instruction hook="${escapeAttr(hook.id)}" scope="${loaded.scope}" event="${ctx.event}">Hook "${escapeHookText(hook.id)}" (${loaded.scope}, ${ctx.event}${escapeHookText(files)}) asks: ${escapeHookText(prompt)}</hook_instruction>`);
      const report: HookRunReport = { hookId: hook.id, scope: loaded.scope, event: ctx.event, type: hook.type, status: 'ok', exitCode: null, durationMs: 0, stdout: '', stderr: '', note: 'instruction handed to the agent' };
      outcome.runs.push(report);
      exec.onRun?.(report, loaded);
      continue;
    }

    const payload = exec.payloadFor(loaded);
    // A Claude Code exec-form hook (MSH-16): the literal ${CLAUDE_PROJECT_DIR} is the workspace root
    // and a plugin's ${CLAUDE_PLUGIN_ROOT} its folder (COW-01)
    const projectDir = (value: string) => {
      // One that was taken over (`writtenFor`) says so by its shape: `sh -c <text>` reads the variable itself
      if (!loaded.origin.claudeEvent || loaded.origin.shellForm || (loaded.origin.format === 'nexgile' && ['-c', '-Command'].includes(hook.args.at(-2) ?? ''))) return value;
      const withRoot = value.split('${CLAUDE_PROJECT_DIR}').join(exec.projectRoot);
      return loaded.origin.pluginRoot ? withRoot.split('${CLAUDE_PLUGIN_ROOT}').join(loaded.origin.pluginRoot) : withRoot;
    };
    const cwd = hookCwd(exec.projectRoot, hook.cwd);
    const noCwd = hook.type === 'command' ? cwdProblem(hook, cwd) : undefined;
    const result: HookCommandResult = noCwd
      ? { exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: false, failure: noCwd, durationMs: 0 }
      : hook.type === 'command'
        ? await runCommand({
          command: projectDir(hook.command ?? ''),
          args: substituteFilePath(hook.args, exec.filePathArg).map(projectDir),
          cwd,
          env: exec.envFor(loaded),
          ...(hook.passStdin ? { stdin: serializeHookPayload(payload) } : {}),
          timeoutMs: hook.timeoutMs,
          ...(exec.signal ? { signal: exec.signal } : {}),
        })
        : exec.runAction
          ? await exec.runAction({ loaded, event: ctx.event, payload, ...(exec.filePathArg ? { filePathArg: exec.filePathArg } : {}), timeoutMs: hook.timeoutMs, ...(exec.signal ? { signal: exec.signal } : {}) })
          : { exitCode: null, stdout: '', stderr: '', timedOut: false, aborted: false, failure: `${hook.type} hooks cannot run here`, durationMs: 0 };

    // What it printed reaches the agent, the chat and the Output panel: secrets by their names
    const mask = sessionSecretMask(exec.envFor(loaded));
    const shown = (text: string) => mask ? mask(text) : text;

    const report: HookRunReport = {
      hookId: hook.id,
      scope: loaded.scope,
      event: ctx.event,
      type: hook.type,
      status: result.aborted ? 'cancelled' : result.timedOut ? 'timed_out' : result.exitCode === 0 ? 'ok' : 'failed',
      exitCode: result.exitCode,
      durationMs: result.durationMs,
      stdout: shown(result.stdout).slice(0, 4000),
      stderr: shown(result.stderr).slice(0, 4000),
      ...(loaded.origin.format === 'claude' || loaded.origin.plugin || loaded.origin.skill ? { origin: describeHookOrigin(loaded) } : {}),
    };

    if (result.aborted) {
      report.note = 'cancelled';
      outcome.runs.push(report);
      exec.onRun?.(report, loaded);
      break;
    }

    // Past the turn's model-request budget (MSH-13): a guard refuses, a hook that can refuse warns
    if (result.skipped) {
      report.status = 'skipped';
      report.note = `skipped: ${result.skipped.reason}`;
      const guard = canBlock && (hook.failureMode === 'block' || hook.enforcement === 'security');
      if (guard) {
        const reason = `${label} could not check this and its failure mode blocks: ${result.skipped.reason}`;
        report.status = 'blocked';
        report.note = `blocked: ${reason}`;
        outcome.blocked = true;
        outcome.reason = reason;
        outcome.blockedBy = hook.id;
        outcome.runs.push(report);
        exec.onRun?.(report, loaded);
        break;
      }
      if (hook.failureMode !== 'ignore' && (canBlock || result.skipped.warn)) outcome.notices.push(`${label} was skipped: ${result.skipped.reason}`);
      outcome.runs.push(report);
      exec.onRun?.(report, loaded);
      continue;
    }

    const answer = (exec.interpret?.(loaded, ctx.event, result)) ?? interpretExitCode(ctx.event, result);
    // `extra` stays as it is: a hook may put a value into the call's input
    const effect = mask ? { ...maskTexts({ ...answer, extra: undefined }, mask), extra: answer.extra } : answer;
    let blockReason: string | undefined;

    if (effect.invalid !== undefined) {
      // A broken hook: its failure mode decides
      report.status = result.timedOut ? 'timed_out' : 'failed';
      if (hook.failureMode === 'block' && canBlock) {
        blockReason = `${label} failed and its failure mode blocks: ${effect.invalid}`;
      } else if (hook.failureMode !== 'ignore') {
        outcome.notices.push(`${label} failed: ${effect.invalid}`);
        report.note = `broken hook: ${effect.invalid}`;
      } else {
        report.note = `broken hook (ignored): ${effect.invalid}`;
      }
    } else {
      if (effect.block && canBlock) blockReason = effect.block.reason || `${label} blocked this`;
      if (effect.agentContext?.trim()) outcome.agentContext.push(formatHookContext(loaded, ctx.event, effect.agentContext));
      if (effect.notice?.trim()) outcome.notices.push(`${label}: ${effect.notice.trim()}`);
      if (effect.extra && Object.keys(effect.extra).length > 0) outcome.extras.push({ hook: loaded, extra: effect.extra });
    }

    if (blockReason !== undefined) {
      report.status = 'blocked';
      report.note = `blocked: ${blockReason}`;
      outcome.blocked = true;
      outcome.reason = blockReason;
      outcome.blockedBy = hook.id;
      outcome.runs.push(report);
      exec.onRun?.(report, loaded);
      break;
    }
    if (!report.note && effect.agentContext?.trim()) report.note = 'context handed to the agent';
    outcome.runs.push(report);
    exec.onRun?.(report, loaded);
  }
  return outcome;
}

/** One Output-panel line for a run. */
export function describeHookRun(report: HookRunReport, options: { verbose?: boolean } = {}): { level: 'info' | 'warn' | 'error'; message: string } {
  const head = hookRunLineHead(report.event, report.hookId, report.origin ?? report.scope);
  const ms = `in ${report.durationMs} ms`;
  const what = report.status === 'skipped'
    ? null
    : report.type === 'agent'
    ? 'handed the agent its instruction'
    : report.type !== 'command'
      ? `${report.status === 'ok' || report.status === 'blocked' ? 'answered' : report.status === 'timed_out' ? 'timed out' : report.status === 'cancelled' ? 'was cancelled' : 'failed'} ${ms}`
    : report.status === 'timed_out'
      ? `timed out after ${report.durationMs} ms`
      : report.status === 'cancelled'
        ? 'was cancelled'
        : `exited ${report.exitCode ?? 'without a code'} ${ms}`;
  const output = [report.stdout.trim(), report.stderr.trim()].filter(Boolean).join('\n');
  // Without "Log full hook output" (MSH-17) the line says there was output, not what it was
  const shown = !output ? '' : options.verbose === false ? ` — ${HOOK_OUTPUT_NOT_LOGGED_NOTE}` : `\n${output}`;
  const body = what === null ? (report.note ?? 'skipped') : `${what}${report.note ? ` — ${report.note}` : ''}`;
  return { level: hookRunStatusLevel(report.status), message: `${head}: ${body}${shown}` };
}

/**
 * The start of every hook line of the Output panel's Hooks channel (hooks finding 13): one
 * format for the hooks of any file, `PreToolUse hook "lint" (global)`.
 */
export function hookRunLineHead(event: string, hookId: string, scope: string): string {
  return `${event} hook "${hookId}" (${scope})`;
}

/**
 * A run's level in the Output panel: a block is a warning and a skip is information, since the
 * hook did what it is for; only a hook that could not do its job is an error (hooks finding 13).
 */
export function hookRunStatusLevel(status: HookRunStatus | 'skipped'): 'info' | 'warn' | 'error' {
  if (status === 'ok' || status === 'skipped') return 'info';
  if (status === 'blocked' || status === 'cancelled') return 'warn';
  return 'error';
}

/** Mirror a run into the Output panel's Hooks channel (never throws). */
export function logHookRun(report: HookRunReport): void {
  const { level, message } = describeHookRun(report, { verbose: isHookVerboseLogging() });
  appendOutputLog({ channel: 'hooks', level, source: report.hookId, message });
}
