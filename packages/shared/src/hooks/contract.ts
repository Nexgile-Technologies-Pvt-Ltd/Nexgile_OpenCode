/**
 * The hook contract (MSH-14), for every hooks.json hook:
 *
 * - Exit 0 is fine; its stdout is read as an answer when it opens with `{`
 *   (or `[` for a Nexgile hook). Plain text is progress and is ignored.
 * - Exit 2 blocks with stderr (or stdout, when stderr is empty) as the reason;
 *   on the post-tool events it is context for the agent instead.
 * - Any other exit, and a malformed answer, is a broken hook: `failureMode`.
 *
 * Answers carry Nexgile's fields (`decision`, `reason`, `agentContext`) and
 * Claude Code's (`hookSpecificOutput`, `continue`, `stopReason`,
 * `systemMessage`) side by side; any other top-level key makes the answer
 * invalid. The environment is built from an allowlist, never inherited.
 */

import { homedir, tmpdir } from 'node:os';
import { posix, win32 } from 'node:path';
import {
  canHookEventBlock,
  FILE_HOOK_EVENTS,
  POST_TOOL_HOOK_EVENTS,
  type HookEventName,
} from './events.ts';
import { HOOK_BLOCK_EXIT_CODE, HOOK_PAYLOAD_MAX_BYTES, type HookAnswerEffect, type HookCommandResult } from './engine.ts';
import type { LoadedHooksJsonHook } from './hooks-file.ts';
import { lastWords } from './last-words.ts';

/** A hook's verdict, after the Claude Code spellings are read. */
export type HookDecision = 'allow' | 'ask' | 'deny';

/** What an answer said beyond block / context / notice (`HookAnswerEffect.extra`). */
export interface HookAnswerExtra {
  /** `allow` or `ask`: the event's caller decides what they may do (a deny is a block). */
  decision?: Exclude<HookDecision, 'deny'>;
  /** The hook's reason for an `allow` or `ask` (the approval card shows an ask's, hooks finding 8). */
  reason?: string;
  /** PreToolUse: the call's new arguments. */
  updatedInput?: Record<string, unknown>;
  /** MessageDisplay: what the chat shows instead of the batch. */
  displayContent?: string;
  /** TaskStart, CwdChanged, FileChanged: the files FileChanged watches besides its hooks' own. */
  watchPaths?: string[];
  /** Elicitation / ElicitationResult: the answer to the MCP server. */
  action?: 'accept' | 'decline' | 'cancel';
  content?: unknown;
  /** Parts of the answer that were read and not acted on (Output panel). */
  ignored?: string[];
}

/** The top-level keys an answer may carry. */
export const HOOK_ANSWER_KEYS: ReadonlySet<string> = new Set([
  'version', 'decision', 'reason', 'agentContext', 'continue', 'stopReason', 'suppressOutput', 'systemMessage', 'terminalSequence', 'hookSpecificOutput',
]);

const DECISION_ALIASES: Record<string, HookDecision> = { allow: 'allow', ask: 'ask', deny: 'deny', block: 'deny', approve: 'allow' };

/** Claude Code's names for the events it calls differently. */
const CLAUDE_EVENT_NAMES: Partial<Record<HookEventName, string>> = {
  TaskStart: 'SessionStart',
  BeforeTaskComplete: 'Stop',
  TeamTaskCreated: 'TaskCreated',
  TeamTaskCompleted: 'TaskCompleted',
};

/** A hook of Claude Code's own files, or one that was written for it and taken over (`writtenFor`, CLI-9). */
const speaksClaude = ({ origin }: LoadedHooksJsonHook): boolean => origin.format === 'claude' || origin.claudeEvent !== undefined;

/** The name a hook knows its event by. */
export function claudeEventNameFor(event: HookEventName, loaded?: LoadedHooksJsonHook): string {
  return loaded?.origin.claudeEvent ?? CLAUDE_EVENT_NAMES[event] ?? event;
}

const WATCH_PATH_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>(['TaskStart', 'CwdChanged', 'FileChanged']);
const ACTION_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>(['Elicitation', 'ElicitationResult']);
/** Events whose `systemMessage` is shown to nobody (Claude Code's rule). */
const SILENT_SYSTEM_MESSAGE_EVENTS: ReadonlySet<HookEventName> = new Set<HookEventName>(['InstructionsLoaded', 'ConfigChange']);
/** Claude Code hands a hook's plain stdout to the model on these. */
const CLAUDE_PLAIN_TEXT_CONTEXT_EVENTS: ReadonlySet<string> = new Set(['UserPromptSubmit', 'SessionStart']);
/** Claude Code events whose `continue: false` keeps nothing from happening. */
const CLAUDE_CONTINUE_IGNORED: ReadonlySet<string> = new Set(['TeammateIdle', 'TaskCreated', 'TaskCompleted', 'Stop', 'SubagentStop']);

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Whether this hook's verdict counts on this event (a Claude Code SessionStart hook never blocks). */
export function isGatingForHook(loaded: LoadedHooksJsonHook, event: HookEventName): boolean {
  if (!canHookEventBlock(event)) return false;
  return loaded.origin.claudeEvent !== 'SessionStart';
}

/** Exit 0 and exit 2 read the contract's way; other exits are broken hooks. */
export function interpretHookAnswer(loaded: LoadedHooksJsonHook, event: HookEventName, result: HookCommandResult): HookAnswerEffect {
  const claude = speaksClaude(loaded);
  if (result.exitCode === HOOK_BLOCK_EXIT_CODE) {
    const text = (result.stderr.trim() || result.stdout.trim());
    if (claude && event === 'PermissionRequest') return { extra: { ignored: ['exit code 2 does not deny a Claude Code PermissionRequest hook'] } };
    if (POST_TOOL_HOOK_EVENTS.has(event)) return text ? { agentContext: text } : {};
    if (FILE_HOOK_EVENTS.has(event)) return { notice: text || 'exited 2' };
    if (isGatingForHook(loaded, event)) return { block: { reason: text } };
    return { notice: text || 'exited 2 (this event cannot block)' };
  }
  if (result.exitCode !== 0) return { invalid: brokenReason(result) };
  return readHookAnswer(result.stdout, loaded, event);
}

function brokenReason(result: HookCommandResult): string {
  if (result.failure) return result.failure;
  if (result.timedOut) return 'timed out';
  if (result.error) return `could not run: ${result.error}`;
  const output = result.stderr.trim() || result.stdout.trim();
  return `exited ${result.exitCode ?? 'without a code'}${output ? `: ${lastWords(output)}` : ''}`;
}

/** Read a hook's stdout at exit 0. */
export function readHookAnswer(stdout: string, loaded: LoadedHooksJsonHook, event: HookEventName): HookAnswerEffect {
  const trimmed = stdout.trim();
  if (!trimmed) return {};
  const claude = speaksClaude(loaded);
  const attempts = trimmed.startsWith('{') || (!claude && trimmed.startsWith('['));
  if (!attempts) {
    if (claude && CLAUDE_PLAIN_TEXT_CONTEXT_EVENTS.has(claudeEventNameFor(event, loaded))) return { agentContext: trimmed };
    return {};
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return { invalid: `printed output that is not valid JSON: ${trimmed.slice(0, 200)}` };
  }
  if (!isObject(raw)) return { invalid: 'printed JSON that is not an object' };
  const unknown = Object.keys(raw).filter(key => !HOOK_ANSWER_KEYS.has(key));
  if (unknown.length > 0) return { invalid: `the answer has unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map(k => `"${k}"`).join(', ')}` };
  const typeError = checkAnswerTypes(raw);
  if (typeError) return { invalid: typeError };
  return normalizeHookAnswer(raw, loaded, event);
}

function checkAnswerTypes(raw: Record<string, unknown>): string | null {
  if (raw.version !== undefined && raw.version !== 1) return '"version" must be 1';
  if (raw.decision !== undefined && !(typeof raw.decision === 'string' && raw.decision in DECISION_ALIASES)) return '"decision" must be "allow", "ask" or "deny" (or "approve" / "block")';
  for (const key of ['reason', 'agentContext', 'stopReason', 'systemMessage', 'terminalSequence'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'string') return `"${key}" must be a string`;
  }
  for (const key of ['continue', 'suppressOutput'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') return `"${key}" must be true or false`;
  }
  if (raw.hookSpecificOutput !== undefined) {
    const specific = raw.hookSpecificOutput;
    if (!isObject(specific) || typeof specific.hookEventName !== 'string') return '"hookSpecificOutput" must be an object with "hookEventName"';
    if (specific.permissionDecision !== undefined && !['allow', 'deny', 'ask', 'defer'].includes(specific.permissionDecision as string)) return '"hookSpecificOutput.permissionDecision" must be "allow", "deny" or "ask"';
    if (specific.updatedInput !== undefined && !isObject(specific.updatedInput)) return '"hookSpecificOutput.updatedInput" must be an object';
    if (specific.additionalContext !== undefined && typeof specific.additionalContext !== 'string') return '"hookSpecificOutput.additionalContext" must be a string';
    if (specific.decision !== undefined && !(isObject(specific.decision) && (specific.decision.behavior === 'allow' || specific.decision.behavior === 'deny'))) return '"hookSpecificOutput.decision.behavior" must be "allow" or "deny"';
  }
  return null;
}

/** Reduce a parsed answer to one verdict, the context and the rest (Claude Code's precedence). */
export function normalizeHookAnswer(raw: Record<string, unknown>, loaded: LoadedHooksJsonHook, event: HookEventName): HookAnswerEffect {
  const effect: HookAnswerEffect = {};
  const extra: HookAnswerExtra = {};
  const ignored: string[] = [];
  const context: string[] = [];
  let decision: HookDecision | undefined = typeof raw.decision === 'string' ? DECISION_ALIASES[raw.decision] : undefined;
  let reason = typeof raw.reason === 'string' ? raw.reason : undefined;
  if (typeof raw.agentContext === 'string' && raw.agentContext.trim()) context.push(raw.agentContext);

  const specific = isObject(raw.hookSpecificOutput) ? raw.hookSpecificOutput : undefined;
  if (specific) {
    if (specific.hookEventName !== event && specific.hookEventName !== claudeEventNameFor(event, loaded)) {
      ignored.push('hookSpecificOutput named another event and was ignored');
    } else {
      if (typeof specific.additionalContext === 'string' && specific.additionalContext.trim()) context.push(specific.additionalContext);
      if (isObject(specific.decision)) {
        if (event === 'PermissionRequest') {
          decision = specific.decision.behavior as HookDecision;
          reason = typeof specific.decision.message === 'string' ? specific.decision.message : reason;
        } else {
          ignored.push('decision.behavior applies to PermissionRequest only and was ignored');
        }
      }
      if (specific.permissionDecision === 'defer') {
        ignored.push('permissionDecision "defer" is not supported and was ignored');
      } else if (typeof specific.permissionDecision === 'string') {
        decision = specific.permissionDecision as HookDecision;
        reason = typeof specific.permissionDecisionReason === 'string' ? specific.permissionDecisionReason : reason;
      }
      if (specific.updatedInput !== undefined) {
        if (event !== 'PreToolUse') ignored.push('updatedInput applies to PreToolUse only and was ignored');
        else if (Buffer.byteLength(JSON.stringify(specific.updatedInput)) > HOOK_PAYLOAD_MAX_BYTES) ignored.push('updatedInput exceeded 256 KB and was ignored');
        else extra.updatedInput = specific.updatedInput as Record<string, unknown>;
      }
      if (specific.displayContent !== undefined) {
        if (event === 'MessageDisplay' && typeof specific.displayContent === 'string') extra.displayContent = specific.displayContent;
        else ignored.push('displayContent applies to MessageDisplay only and was ignored');
      }
      if (specific.watchPaths !== undefined) {
        if (WATCH_PATH_EVENTS.has(event) && Array.isArray(specific.watchPaths)) extra.watchPaths = specific.watchPaths.filter((p): p is string => typeof p === 'string' && !!p.trim());
        else ignored.push('watchPaths applies to TaskStart, CwdChanged and FileChanged only and was ignored');
      }
      if (specific.action !== undefined) {
        if (ACTION_EVENTS.has(event) && (specific.action === 'accept' || specific.action === 'decline' || specific.action === 'cancel')) {
          extra.action = specific.action;
          if (specific.content !== undefined) extra.content = specific.content;
        } else {
          ignored.push('action applies to Elicitation and ElicitationResult only and was ignored');
        }
      }
    }
  }

  if (raw.continue === false) {
    const stopReason = typeof raw.stopReason === 'string' ? raw.stopReason : reason;
    if (ACTION_EVENTS.has(event)) ignored.push('continue: false was ignored: an Elicitation hook answers with hookSpecificOutput.action');
    else if (speaksClaude(loaded) && CLAUDE_CONTINUE_IGNORED.has(claudeEventNameFor(event, loaded))) ignored.push('continue: false was ignored on this Claude Code event');
    else if (canHookEventBlock(event)) {
      decision = 'deny';
      reason = stopReason;
    } else ignored.push('continue: false applies to events that can block only and was ignored');
  }

  if (decision && !isGatingForHook(loaded, event)) {
    ignored.push(`decision "${decision}" was ignored: ${event} cannot block`);
    decision = undefined;
  }
  if (decision === 'deny') effect.block = { reason: reason?.trim() || '' };
  else if (decision) {
    extra.decision = decision;
    if (reason?.trim()) extra.reason = reason.trim();
  }

  if (context.length) effect.agentContext = context.join('\n');
  if (typeof raw.systemMessage === 'string' && raw.systemMessage.trim()) {
    // DirectoryAdded hands it to the agent (Claude Code's rule); InstructionsLoaded and ConfigChange show it to nobody
    if (event === 'DirectoryAdded') effect.agentContext = [effect.agentContext, raw.systemMessage].filter(Boolean).join('\n');
    else if (!SILENT_SYSTEM_MESSAGE_EVENTS.has(event)) effect.notice = raw.systemMessage;
  }
  if (raw.terminalSequence !== undefined) ignored.push('terminalSequence is not supported and was ignored');
  if (ignored.length) extra.ignored = ignored;
  if (Object.keys(extra).length) effect.extra = extra as Record<string, unknown>;
  return effect;
}

// ============================================================================
// Environment
// ============================================================================

/**
 * Keys a hook's `env` may not set: they would change how every command of the
 * hook runs (PATH, a preload) or restate who the hook is. Rejected when the
 * file loads, so its author finds out at once. A token the hook needs
 * (`GITHUB_TOKEN`, an API key) may be passed in `env`: only that way does it
 * reach the hook.
 */
const RESERVED_ENV_PATTERNS: Array<RegExp | string> = [
  'PATH', 'NODE_OPTIONS', 'LD_PRELOAD', 'LD_LIBRARY_PATH', 'SHELL', 'IFS', /^DYLD_/, /^NEXGILE_/,
];

/** Whether a hook definition may not set this variable. */
export function isReservedHookEnvKey(key: string): boolean {
  const upper = key.toUpperCase();
  return RESERVED_ENV_PATTERNS.some(pattern => (typeof pattern === 'string' ? upper === pattern : pattern.test(key) || pattern.test(upper)));
}

/**
 * PATH without entries a repository controls (relative ones, and folders inside the project).
 * Read with the rules of `platform` (its separator and path syntax), not the host's: a Linux PATH
 * read on Windows was one `;`-less entry, so the project's folders and `./bin` stayed in it.
 */
export function scrubHookPath(rawPath: string | undefined, projectRoot: string, platform: NodeJS.Platform = process.platform): string {
  if (!rawPath) return '';
  const { delimiter, isAbsolute, relative, resolve } = platform === 'win32' ? win32 : posix;
  const root = resolve(projectRoot);
  return rawPath
    .split(delimiter)
    .map(entry => entry.trim())
    .filter(entry => {
      if (!entry || entry === '.' || !isAbsolute(entry)) return false;
      const rel = relative(root, resolve(entry));
      return !(rel === '' || (!rel.startsWith('..') && !isAbsolute(rel)));
    })
    .join(delimiter);
}

/** Variables Windows cannot start most processes without. */
const WINDOWS_ESSENTIALS = ['SystemRoot', 'COMSPEC', 'PATHEXT', 'WINDIR', 'SystemDrive'];
/** Variables a desktop notification needs on Linux (the "notify me" recipes). */
const DESKTOP_ESSENTIALS = ['DISPLAY', 'WAYLAND_DISPLAY', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'];

/**
 * The whole environment of a hook process, built from nothing: PATH (scrubbed),
 * HOME, TMPDIR, the OS essentials, the hook's identity variables, then the
 * hook's own `env`. API keys, tokens, `GIT_*` and `NODE_OPTIONS` of the app's
 * environment never reach it.
 */
export function buildHookEnv(
  identity: Record<string, string>,
  loaded: LoadedHooksJsonHook,
  options: { projectRoot: string; sourceEnv?: NodeJS.ProcessEnv; platform?: NodeJS.Platform },
): Record<string, string> {
  return buildHookEnvWith(identity, loaded.hook.env, options);
}

/**
 * {@link buildHookEnv} for a hook given by its own `env` alone: the hooks the
 * Hooks panel runs (the Run button, spec task hooks, a Stop hook that asks
 * first) get the same environment as an event's hooks.
 */
export function buildHookEnvWith(
  identity: Record<string, string>,
  hookEnv: Readonly<Record<string, string>> | undefined,
  options: { projectRoot: string; sourceEnv?: NodeJS.ProcessEnv; platform?: NodeJS.Platform },
): Record<string, string> {
  const source = options.sourceEnv ?? process.env;
  const platform = options.platform ?? process.platform;
  const env: Record<string, string> = {};
  const lookup = (key: string) => source[key] ?? source[key.toUpperCase()] ?? Object.entries(source).find(([k]) => k.toUpperCase() === key.toUpperCase())?.[1];

  const path = scrubHookPath(lookup('PATH'), options.projectRoot, platform);
  if (path) env.PATH = path;
  const home = homedir();
  env.HOME = home;
  env.TMPDIR = tmpdir();
  if (platform === 'win32') {
    env.USERPROFILE = home;
    env.TEMP = tmpdir();
    env.TMP = tmpdir();
    for (const key of WINDOWS_ESSENTIALS) {
      const value = lookup(key);
      if (value) env[key] = value;
    }
  } else {
    if (source.SHELL) env.SHELL = source.SHELL;
    if (source.USER) env.USER = source.USER;
    for (const key of DESKTOP_ESSENTIALS) if (source[key]) env[key] = source[key]!;
  }
  // A UTF-8 locale: the app's own when it has one, else one the system has (Linux often has no
  // en_US.UTF-8, and a shell then warns on stderr, which reads as the hook's output)
  const utf8 = (value: string | undefined) => (value && /utf-?8/i.test(value) ? value : undefined);
  const locale = utf8(lookup('LC_ALL')) ?? utf8(lookup('LANG')) ?? (platform === 'linux' ? 'C.UTF-8' : 'en_US.UTF-8');
  env.LANG = locale;
  env.LC_ALL = locale;
  Object.assign(env, identity);
  for (const [key, value] of Object.entries(hookEnv ?? {})) {
    if (!isReservedHookEnvKey(key)) env[key] = value;
  }
  return env;
}

// ============================================================================
// Text for the agent
// ============================================================================

/**
 * Hook text the agent reads (context, a refusal's reason): `<` and `&` are
 * escaped, so a `<user_message>` or `<system-reminder>` a hook prints arrives
 * as text, never as the user's message or one of the app's own blocks. A line
 * after it says so when anything was escaped.
 */
export function escapeHookAgentText(text: string): string {
  const escaped = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return text.includes('<') ? `${escaped}\n(In this hook's text, &lt; stands for "<".)` : escaped;
}
