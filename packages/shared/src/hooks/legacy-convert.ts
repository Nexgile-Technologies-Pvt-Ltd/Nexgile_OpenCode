/**
 * OpenCode's older hook format (one `<id>.json` file per hook, types.ts) and
 * `hooks.json` (MSH-12), both ways (MSH-20):
 *
 * - forward: a hook file becomes a hooks.json entry (the one-time migration,
 *   and every save from the Hooks panel's form, which still edits hooks in the
 *   older shape), with every change in behaviour named;
 * - back: a hooks.json entry the form can show becomes a `HookDefinition`
 *   (the Hooks panel, the Run button, spec task hooks and the hooks OpenCode's
 *   own runtime runs).
 *
 * Table 1.3.1 of the parity analysis decides the events. Tool categories and
 * `@mcp` become explicit `matcher.tools` lists; a regular expression is kept
 * when it can be written in the Coding Agent's vocabulary (names, `*` and `?`
 * wildcards), otherwise the hook is written disabled and reported.
 */

import { PI_TOOL_NAME_MAP } from '../agent/backend/pi/constants.ts';
import { AGENT_HOOK_EVENTS, HOOK_TIMEOUT_MAX_GLOBAL_MS, HOOK_TIMEOUT_MAX_PROJECT_MS, type HooksJsonHook, type HooksJsonScope } from './hooks-file.ts';
import { resolveHookEventName, type HookEventName } from './events.ts';
import { CATEGORY_TOOLS } from './matcher.ts';
import { clampHookTimeout, hookMatcherList } from './schema.ts';
import { splitShellWords } from './trust.ts';
import {
  HOOK_TRIGGER_EVENT_NAMES,
  hookFormMatcherPart,
  isFileHookTrigger,
  isTaskHookTrigger,
  isToolHookTrigger,
  type HookDefinition,
  type HookDefinitionInput,
  type HookTrigger,
} from './types.ts';

// ============================================================================
// Events
// ============================================================================

/** Table 1.3.1: each older trigger's hooks.json event (OpenCode-only events keep their names). */
export const HOOK_TRIGGER_EVENTS = HOOK_TRIGGER_EVENT_NAMES as Readonly<Record<HookTrigger, HookEventName>>;

/** The older trigger of a hooks.json event (null: an event the Hooks panel's form has no trigger for). */
export function hookTriggerForEvent(event: HookEventName): HookTrigger | null {
  for (const [trigger, mapped] of Object.entries(HOOK_TRIGGER_EVENTS) as Array<[HookTrigger, HookEventName]>) {
    if (mapped === event) return trigger;
  }
  return null;
}

// ============================================================================
// What changed
// ============================================================================

export type HookMigrationChangeCode =
  /** File triggers fired on any change on disk; PostFile* fire for the agent's own file tools only. */
  | 'agentEditsOnly'
  /** The command uses shell syntax, so it runs through `sh -c` (`cmd.exe /c` on Windows). */
  | 'shellForm'
  /** The timeout was over the scope's limit. */
  | 'timeoutClamped'
  /** A tool matcher could not be written as tool names: the hook is written disabled. */
  | 'matcherNotMigrated'
  /** PostToolUse: only exit 2 hands the agent the hook's output now. */
  | 'postToolExitCode'
  /** Plain output of a command no longer reaches the agent (JSON answers do). */
  | 'plainOutput'
  /** The command reads NEXGILE_* variables hooks.json hooks do not set. */
  | 'envVars'
  /** The hook's id had to change (it is the hook file's name otherwise). */
  | 'renamed'
  /** Past the 64 hooks a file may hold: written disabled. */
  | 'overLimit'
  /** Kept as an OpenCode extension, which the Coding Agent ignores. */
  | 'extension';

export interface HookMigrationChange {
  code: HookMigrationChangeCode;
  /** Values for the message (`{{tools}}`, `{{seconds}}`, …). */
  params?: Record<string, string>;
  /** The message in English (Output panel, report file). */
  message: string;
}

function change(code: HookMigrationChangeCode, message: string, params?: Record<string, string>): HookMigrationChange {
  return { code, message, ...(params ? { params } : {}) };
}

// ============================================================================
// Tool matchers
// ============================================================================

const PI_NAMES_OF: ReadonlyMap<string, string[]> = (() => {
  const map = new Map<string, string[]>();
  for (const [pi, claude] of Object.entries(PI_TOOL_NAME_MAP)) map.set(claude, [...(map.get(claude) ?? []), pi]);
  return map;
})();

/** A tool name in both backends' spellings (Claude `Bash`, Pi `bash`). */
function bothSpellings(name: string): string[] {
  return [name, ...(PI_NAMES_OF.get(name) ?? [])];
}

/** The explicit `matcher.tools` list of each older category, for both backends. */
export const HOOK_CATEGORY_TOOL_LISTS: Readonly<Record<'read' | 'write' | 'shell' | 'web' | 'spec', readonly string[]>> = {
  read: [...CATEGORY_TOOLS.read].flatMap(bothSpellings),
  write: [...CATEGORY_TOOLS.write].flatMap(bothSpellings),
  shell: [...CATEGORY_TOOLS.shell].flatMap(bothSpellings),
  web: [...CATEGORY_TOOLS.web].flatMap(bothSpellings),
  // Spec tools are the app's own tools (or a server's) with "spec" in their name
  spec: ['custom:*spec*', 'mcp:*/*spec*'],
};

/** An entry already in the Coding Agent's vocabulary: a name, `*`/`?` wildcards, `mcp:…`, `custom:…`. */
const HOOKS_JSON_TOOL_ENTRY = /^[A-Za-z0-9_*?.:/-]+$/;

/**
 * A regular expression as tool-name entries, when it is only names and `.*`:
 * `^Bash$` → `Bash`, `Write|Edit` → `*Write*`, `*Edit*` (unanchored, as the
 * regex matched), `mcp__github__.*` → `mcp__github__*`. Null when it is more.
 */
export function regexToToolEntries(pattern: string): string[] | null {
  // Groups, classes, quantifiers and escapes other than `\.` are more than a name pattern
  if (/[()[\]{}+?]/.test(pattern) || /\\[^.]/.test(pattern)) return null;
  const entries: string[] = [];
  for (const alternative of pattern.split('|')) {
    const anchoredStart = alternative.startsWith('^');
    const anchoredEnd = alternative.endsWith('$') && !alternative.endsWith('\\$');
    let core = alternative.slice(anchoredStart ? 1 : 0, anchoredEnd ? -1 : undefined);
    // `.*` is the only regex part a name pattern has; an escaped dot is a dot
    core = core.replace(/\.\*/g, '\u0000').replace(/\\\./g, '\u0001');
    if (!core || !/^[A-Za-z0-9_\-\u0000\u0001]+$/.test(core)) return null;
    core = core.replace(/\u0000/g, '*').replace(/\u0001/g, '.');
    const entry = `${anchoredStart ? '' : '*'}${core}${anchoredEnd ? '' : '*'}`.replace(/\*+/g, '*');
    entries.push(entry);
    // A wildcard matches the raw name only; the regex also matched Pi's spelling through the Claude one
    if (!entry.includes('*')) continue;
    const re = new RegExp(alternative);
    for (const [pi, claude] of Object.entries(PI_TOOL_NAME_MAP)) {
      if (re.test(claude) && !re.test(pi)) entries.push(pi);
    }
  }
  return [...new Set(entries)];
}

/**
 * The older tool matcher as `matcher.tools`. `migrate`: an entry that is not a
 * category or `@mcp` is a regular expression (the older meaning); `form`: it is
 * already a name or wildcard, and only regex-looking entries are converted.
 */
export function toolMatcherToTools(matcher: string | string[] | undefined, mode: 'migrate' | 'form'): { tools?: string[]; problems: string[] } {
  const entries = hookMatcherList(matcher);
  if (entries.length === 0) return { problems: [] };
  const tools: string[] = [];
  const problems: string[] = [];
  for (const entry of entries) {
    if (entry === '*') tools.push('*');
    else if (entry in HOOK_CATEGORY_TOOL_LISTS) tools.push(...HOOK_CATEGORY_TOOL_LISTS[entry as keyof typeof HOOK_CATEGORY_TOOL_LISTS]);
    else if (entry === '@mcp') tools.push('mcp:*/*');
    else if (entry.startsWith('@mcp.')) tools.push(`mcp:${entry.slice('@mcp.'.length)}/*`);
    else if (mode === 'form' && HOOKS_JSON_TOOL_ENTRY.test(entry)) tools.push(entry);
    else {
      const converted = regexToToolEntries(entry);
      if (converted) tools.push(...converted);
      else problems.push(entry);
    }
  }
  return { tools: [...new Set(tools)], problems };
}

/** `matcher.tools` as the form shows it: a whole category as its name, `mcp:<server>/*` as `@mcp.<server>`. */
export function toolsToMatcher(tools: readonly string[] | undefined): string[] {
  if (!tools?.length) return [];
  const rest = new Set(tools);
  const out: string[] = [];
  for (const [category, list] of Object.entries(HOOK_CATEGORY_TOOL_LISTS)) {
    if (list.every(tool => rest.has(tool))) {
      out.push(category);
      for (const tool of list) rest.delete(tool);
    }
  }
  for (const tool of rest) {
    if (tool === 'mcp:*/*' || tool === 'mcp:*') out.push('@mcp');
    else if (/^mcp:[^/*?]+\/\*$/.test(tool)) out.push(`@mcp.${tool.slice(4, -2)}`);
    else out.push(tool);
  }
  return out;
}

// ============================================================================
// Commands
// ============================================================================

/** Characters that make a command line need a shell (pipes, redirects, variables, globs, …). */
const SHELL_SYNTAX = /[|&;<>()$`*?[\]{}~!#\n]|%[A-Za-z_][A-Za-z0-9_]*%/;
/** NEXGILE_* variables of an older hook, and the hooks.json variable with the same value. */
const RENAMED_ENV: Readonly<Record<string, string>> = {
  NEXGILE_PROJECT_ROOT: 'NEXGILE_WORKSPACE_ROOT',
  NEXGILE_SESSION_ID: 'NEXGILE_HOOK_TASK_ID',
  NEXGILE_HOOK_ID: 'NEXGILE_HOOK_ID',
};
/** Older variables with no hooks.json variable: the event's JSON on stdin has them. */
const STDIN_ONLY_ENV = ['NEXGILE_HOOK_NAME', 'NEXGILE_HOOK_TRIGGER', 'NEXGILE_WORKSPACE_ID', 'NEXGILE_WORKSPACE_PATH', 'NEXGILE_TOOL_NAME', 'NEXGILE_TOOL_INPUT', 'NEXGILE_TOOL_OUTPUT', 'NEXGILE_TOOL_IS_ERROR', 'NEXGILE_PROMPT', 'NEXGILE_CONFIRM_VALUE', 'NEXGILE_CONFIRM_LABEL', 'NEXGILE_SPEC_NAME', 'NEXGILE_TASK_ID'];
/** The argument hooks.json puts the event's file in. */
export const HOOK_FILE_PATH_ARG = '{{filePath}}';

export interface ArgvCommand {
  command: string;
  args: string[];
  /** Run through a shell because of shell syntax. */
  viaShell: boolean;
  /** Older variables it reads that hooks.json hooks do not set. */
  unsetEnv: string[];
}

/**
 * A shell command line as `command` + `args`. Plain words are split (quotes
 * honoured); a line with shell syntax runs as written through `sh -c`
 * (`cmd.exe /d /s /c` on Windows). On POSIX, `$NEXGILE_FILE_PATH` becomes the
 * shell's `$1`, filled with the event's file (`{{filePath}}`).
 */
export function shellCommandToArgv(commandLine: string, platform: NodeJS.Platform = process.platform): ArgvCommand {
  let line = commandLine.trim();
  for (const [from, to] of Object.entries(RENAMED_ENV)) {
    line = line.replace(new RegExp(`\\$\\{${from}\\}|\\$${from}(?![A-Za-z0-9_])|%${from}%`, 'g'), match => match.replace(from, to));
  }
  const unsetEnv = STDIN_ONLY_ENV.filter(name => new RegExp(`\\$\\{?${name}(?![A-Za-z0-9_])|%${name}%`).test(line));
  const usesFile = /\$\{?NEXGILE_FILE_PATH(?![A-Za-z0-9_])|%NEXGILE_FILE_PATH%/.test(line);
  if (!SHELL_SYNTAX.test(line)) {
    const words = splitShellWords(line, platform);
    return { command: words[0] ?? '', args: words.slice(1), viaShell: false, unsetEnv };
  }
  if (platform === 'win32') {
    if (usesFile) unsetEnv.push('NEXGILE_FILE_PATH');
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', line], viaShell: true, unsetEnv };
  }
  if (usesFile) {
    const script = line.replace(/\$\{NEXGILE_FILE_PATH\}|\$NEXGILE_FILE_PATH(?![A-Za-z0-9_])/g, '$1');
    return { command: 'sh', args: ['-c', script, 'sh', HOOK_FILE_PATH_ARG], viaShell: true, unsetEnv };
  }
  return { command: 'sh', args: ['-c', line], viaShell: true, unsetEnv };
}

function quoteWord(word: string): string {
  if (word && /^[A-Za-z0-9_@%+=:,./{}-]+$/.test(word)) return word;
  return `"${word.replace(/(["\\$`])/g, '\\$1')}"`;
}

/** `command` + `args` back as the one line the form edits (the inverse of shellCommandToArgv). */
export function argvToShellCommand(command: string | undefined, args: readonly string[]): string {
  const cmd = command ?? '';
  const program = cmd.split(/[\\/]/).pop()?.toLowerCase().replace(/\.exe$/, '');
  if (program === 'sh' && args[0] === '-c' && typeof args[1] === 'string') {
    if (args.length === 4 && args[2] === 'sh' && args[3] === HOOK_FILE_PATH_ARG) return args[1].replace(/\$1(?![0-9])/g, '$NEXGILE_FILE_PATH');
    if (args.length === 2) return args[1];
  }
  if (program === 'cmd' && args.length === 4 && args[0]?.toLowerCase() === '/d' && args[1]?.toLowerCase() === '/s' && args[2]?.toLowerCase() === '/c') return args[3]!;
  return [cmd, ...args].map(quoteWord).join(' ');
}

// ============================================================================
// Forward: a hook file → a hooks.json entry
// ============================================================================

export interface ConvertedHookEntry {
  /** The hooks.json entry, ready to write. */
  entry: Record<string, unknown>;
  event: HookEventName;
  changes: HookMigrationChange[];
  /** False when the hook is written disabled because a part could not be migrated. */
  migratable: boolean;
}

export interface ConvertOptions {
  scope: HooksJsonScope;
  platform?: NodeJS.Platform;
  /** `migrate` reads tool matchers as the older regexes; `form` as tool names. */
  mode: 'migrate' | 'form';
  /** The entry being replaced (a form save): fields the form does not edit are kept. */
  existing?: Record<string, unknown>;
}

/** The scope's timeout ceiling in seconds. */
function maxSeconds(scope: HooksJsonScope): number {
  return (scope === 'global' ? HOOK_TIMEOUT_MAX_GLOBAL_MS : HOOK_TIMEOUT_MAX_PROJECT_MS) / 1000;
}

/** Fields the form writes; everything else of an existing entry is kept as it was. */
const FORM_FIELDS = ['id', 'event', 'name', 'description', 'enabled', 'type', 'command', 'args', 'cwd', 'prompt', 'timeoutMs', 'confirm', 'newChat'];

/** One hook in the older shape as a hooks.json entry, with what behaves differently. */
export function hookDefinitionToEntry(id: string, input: HookDefinitionInput | HookDefinition, options: ConvertOptions): ConvertedHookEntry {
  const trigger = input.trigger;
  const event = HOOK_TRIGGER_EVENTS[trigger];
  const changes: HookMigrationChange[] = [];
  let migratable = true;
  const existing = options.existing ?? {};
  const entry: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(existing)) {
    if (!FORM_FIELDS.includes(key) && key !== 'matcher' && key !== 'failureMode') entry[key] = value;
  }
  entry.id = id;
  // Keep the spelling an existing entry used for the same event (an alias stays an alias)
  const sameEvent = typeof existing.event === 'string' && resolveHookEventName(existing.event) === event;
  entry.event = sameEvent ? existing.event : event;
  entry.name = input.name.trim();
  if (input.description?.trim()) entry.description = input.description.trim().slice(0, 500);
  if (input.enabled === false) entry.enabled = false;

  // Matcher: the older trigger decides what its list means
  const matcher: Record<string, unknown> = { ...(isRecord(existing.matcher) ? existing.matcher : {}) };
  // Only the part that the form has a field for is written anew: a PreToolUse hook that waits for `**/*.proto` alone would
  // otherwise block every tool after its name was changed. Another event reads these parts differently, so there they go.
  const field = hookFormMatcherPart(trigger);
  for (const part of ['paths', 'tools', 'subjects'] as const) if (!sameEvent || part === field) delete matcher[part];
  const list = hookMatcherList(input.matcher);
  if (isFileHookTrigger(trigger)) {
    if (list.length) matcher.paths = list;
    if (options.mode === 'migrate') {
      changes.push(change('agentEditsOnly', 'Agent edits only: PostFile events fire for the agent\'s own file tools, not for every change on disk. To run on any change, use a FileChanged hook naming the files in matcher.subjects.'));
    }
  } else if (isToolHookTrigger(trigger)) {
    const { tools, problems } = toolMatcherToTools(input.matcher, options.mode);
    if (tools?.length) matcher.tools = tools;
    if (problems.length) {
      migratable = false;
      changes.push(change('matcherNotMigrated', `Not migrated: the tool matcher ${problems.map(p => `"${p}"`).join(', ')} is a regular expression the Coding Agent's matcher cannot express; the hook is written disabled. Name the tools in matcher.tools (names, * and ? wildcards, mcp:server/tool).`, { matchers: problems.join(', ') }));
    }
  } else if (isTaskHookTrigger(trigger)) {
    // Spec name globs, as before (OpenCode extension events read matcher.subjects as globs)
    if (list.length) matcher.subjects = list;
  } else if (trigger === 'sessionStart') {
    // OpenCode's Session Start ran for new sessions only: TaskStart's `new`
    matcher.subjects = ['new'];
  }
  if (Object.keys(matcher).length) entry.matcher = matcher;

  // Action
  const seconds = clampHookTimeout(input.timeout);
  const ceiling = maxSeconds(options.scope);
  if (seconds > ceiling) {
    changes.push(change('timeoutClamped', `The timeout of ${seconds} s is over the ${options.scope} limit; ${ceiling} s is used.`, { seconds: String(seconds), limit: String(ceiling) }));
  }
  entry.timeoutMs = Math.min(seconds, ceiling) * 1000;
  if (input.action.type === 'shell') {
    const argv = shellCommandToArgv(input.action.command, options.platform);
    entry.type = 'command';
    entry.command = argv.command;
    entry.args = argv.args;
    if (input.action.cwd) entry.cwd = input.action.cwd;
    // Any failure blocks, as a non-zero exit did (MSH-14 failureMode)
    entry.failureMode = typeof existing.failureMode === 'string' ? existing.failureMode : 'block';
    if (options.mode === 'migrate') {
      if (argv.viaShell) changes.push(change('shellForm', `Uses shell syntax, so it runs through ${argv.command} ${argv.args.slice(0, -1).join(' ')} as written.`, { shell: argv.command }));
      if (argv.unsetEnv.length) changes.push(change('envVars', `Reads ${argv.unsetEnv.join(', ')}, which hooks.json hooks do not set; the event's details are in the JSON on stdin.`, { vars: argv.unsetEnv.join(', ') }));
      if (trigger === 'postToolUse') changes.push(change('postToolExitCode', 'Exit 2 hands its output to the agent; other failures are reported to you instead of the agent.'));
      else if (trigger !== 'manual' && trigger !== 'preTaskExecution' && trigger !== 'postTaskExecution' && !input.confirm) {
        changes.push(change('plainOutput', 'Its plain output no longer reaches the agent; print {"agentContext": "…"} to hand the agent text.'));
      }
    }
  } else {
    entry.type = 'agent';
    entry.prompt = input.action.prompt;
    // An agent action on a file event started a new chat; on manual it still does from the Run button
    const newChat = isFileHookTrigger(trigger) && (options.mode === 'migrate' || existing.newChat === true || options.existing === undefined);
    if (newChat) entry.newChat = true;
    if (options.mode === 'migrate') {
      if (newChat) changes.push(change('extension', 'Kept as an OpenCode extension ("newChat"): it starts a new chat with its prompt.', { extension: 'newChat' }));
      else if (!AGENT_HOOK_EVENTS.has(event)) changes.push(change('extension', 'Kept as an OpenCode extension: its prompt goes into the conversation as before.', { extension: 'agent' }));
    }
  }
  if (input.confirm !== undefined && input.confirm !== false && trigger === 'agentStop') {
    entry.confirm = input.confirm;
    if (options.mode === 'migrate') changes.push(change('extension', 'Kept as an OpenCode extension ("confirm"): it asks before it runs.', { extension: 'confirm' }));
  }
  if (options.mode === 'migrate' && (trigger === 'preTaskExecution' || trigger === 'postTaskExecution' || trigger === 'manual')) {
    changes.push(change('extension', `Kept as an OpenCode extension: the ${trigger} event.`, { extension: trigger }));
  }
  if (!migratable) entry.enabled = false;
  return { entry, event, changes, migratable };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ============================================================================
// Back: a hooks.json entry → the form's shape
// ============================================================================

/**
 * A hooks.json hook as the Hooks panel's form edits it, or null when the form
 * cannot show it (another action type or an event with no trigger).
 */
export function hooksJsonToHookDefinition(hook: HooksJsonHook): HookDefinition | null {
  if (hook.type !== 'command' && hook.type !== 'agent') return null;
  const trigger = hookTriggerForEvent(hook.event);
  if (!trigger) return null;
  let matcher: string[] = [];
  if (isFileHookTrigger(trigger)) matcher = hook.matcher.paths ?? [];
  else if (isToolHookTrigger(trigger)) matcher = toolsToMatcher(hook.matcher.tools);
  else if (isTaskHookTrigger(trigger)) matcher = hook.matcher.subjects ?? [];
  const name = hook.name ?? hook.description ?? hook.id;
  return {
    version: 1,
    name,
    ...(hook.description && hook.description !== name ? { description: hook.description } : {}),
    enabled: hook.enabled,
    trigger,
    ...(matcher.length === 1 ? { matcher: matcher[0]! } : matcher.length > 1 ? { matcher } : {}),
    action: hook.type === 'command'
      ? { type: 'shell', command: argvToShellCommand(hook.command, hook.args), ...(hook.cwd ? { cwd: hook.cwd } : {}) }
      : { type: 'agent', prompt: hook.prompt ?? '' },
    timeout: clampHookTimeout(Math.max(1, Math.round(hook.timeoutMs / 1000))),
    ...(hook.confirm ? { confirm: hook.confirm } : {}),
  };
}
