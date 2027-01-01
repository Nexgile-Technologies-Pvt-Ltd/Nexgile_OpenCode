/**
 * Hooks of other tools as entries of our `hooks.json` (CLI-9). Each arrives switched off (`enabled: false`) and is shown word for word. Those of Claude Code and
 * of the tools that took over its shape keep the document they were written for (`writtenFor`). The other tools hand their hooks another document: the note
 * says so, because the script has to be read before it is switched on.
 */
import { REDACTED_VALUE, redactSecretsInText } from '@nexgile/redaction';
import { CLAUDE_HOOK_EVENT_MAP, claudeShellCommand, parseClaudeHooksObject } from '../hooks/claude-format.ts';
import type { HookEventName } from '../hooks/events.ts';
import { parseHooksJsonHook, type HooksJsonScope } from '../hooks/hooks-file.ts';
import type { SetupNote, SetupTool, SetupWhen } from './types.ts';

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

export interface ConvertedHook {
  /** `PreToolUse`: the event as that tool calls it */
  event: string;
  /** Without an id: `look.ts` gives it */
  entry?: Record<string, unknown>;
  /** What it runs, word for word */
  text: string;
  notes: SetupNote[];
}

export interface HookContext {
  tool: SetupTool;
  scope: HooksJsonScope;
  platform: NodeJS.Platform;
  /** Where relative paths of a person's hook start there */
  folder?: string;
  /** A path of the home folder it came from → where that file is now */
  moved?: (text: string) => string;
}

const EVENTS: Readonly<Record<'cursor' | 'copilot' | 'gemini', Readonly<Record<string, { event: HookEventName; tools?: readonly string[] } | null>>>> = {
  cursor: {
    sessionStart: { event: 'TaskStart' }, sessionEnd: { event: 'SessionEnd' }, beforeSubmitPrompt: { event: 'UserPromptSubmit' }, stop: { event: 'Stop' },
    preToolUse: { event: 'PreToolUse' }, postToolUse: { event: 'PostToolUse' }, postToolUseFailure: { event: 'PostToolUseFailure' },
    subagentStart: { event: 'SubagentStart' }, subagentStop: { event: 'SubagentStop' }, preCompact: { event: 'PreCompact' },
    beforeShellExecution: { event: 'PreToolUse', tools: ['Bash'] }, afterShellExecution: { event: 'PostToolUse', tools: ['Bash'] },
    beforeMCPExecution: { event: 'PreToolUse', tools: ['mcp:*'] }, afterMCPExecution: { event: 'PostToolUse', tools: ['mcp:*'] },
    beforeReadFile: { event: 'PreToolUse', tools: ['Read'] }, afterFileEdit: { event: 'PostToolUse', tools: ['Write', 'Edit', 'MultiEdit'] },
  },
  copilot: {
    sessionStart: { event: 'TaskStart' }, sessionEnd: { event: 'SessionEnd' }, userPromptSubmitted: { event: 'UserPromptSubmit' }, agentStop: { event: 'Stop' },
    preToolUse: { event: 'PreToolUse' }, postToolUse: { event: 'PostToolUse' }, postToolUseFailure: { event: 'PostToolUseFailure' },
    subagentStart: { event: 'SubagentStart' }, subagentStop: { event: 'SubagentStop' }, preCompact: { event: 'PreCompact' },
    errorOccurred: { event: 'StopFailure' }, notification: { event: 'Notification' }, permissionRequest: { event: 'PermissionRequest' },
  },
  gemini: {
    SessionStart: { event: 'TaskStart' }, SessionEnd: { event: 'SessionEnd' }, BeforeAgent: { event: 'UserPromptSubmit' }, AfterAgent: { event: 'Stop' },
    BeforeTool: { event: 'PreToolUse' }, AfterTool: { event: 'PostToolUse' }, PreCompress: { event: 'PreCompact' }, Notification: { event: 'Notification' },
  },
};
const TOOL_EVENTS = new Set<HookEventName>(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest']);

/** Their names for tools in a matcher (lower case) → ours */
const MATCHED_TOOLS: Readonly<Record<string, readonly string[]>> = {
  shell: ['Bash'], bash: ['Bash'], execute: ['Bash'], run_shell_command: ['Bash'], powershell: ['Bash'],
  read: ['Read'], view: ['Read'], read_file: ['Read'], read_many_files: ['Read'], glob: ['Glob'], grep: ['Grep'], search: ['Grep'], grep_search: ['Grep'], search_file_content: ['Grep'],
  write: ['Write', 'Edit', 'MultiEdit'], create: ['Write'], edit: ['Edit', 'MultiEdit'], write_file: ['Write'], replace: ['Edit', 'MultiEdit'], apply_patch: ['Write', 'Edit', 'MultiEdit'],
  web_fetch: ['WebFetch'], webfetch: ['WebFetch'], google_web_search: ['WebSearch'], web_search: ['WebSearch'], websearch: ['WebSearch'], task: ['Task'], agent: ['Task'], delete: ['Bash'],
};

/** `null`: everything. `undefined`: it cannot be said here. */
function toolsMatched(matcher: string): string[] | null | undefined {
  const text = matcher.trim().replace(/^\^?\(?|\)?\$?$/g, '');
  if (['', '*', '**', '.*'].includes(text)) return null;
  const tools: string[] = [];
  for (const word of text.split('|').map(part => part.trim())) {
    if (/^mcp(?:__|:|_)?(?:\.?\*)?$/i.test(word)) tools.push('mcp:*');
    else if (MATCHED_TOOLS[word.toLowerCase()]) tools.push(...MATCHED_TOOLS[word.toLowerCase()]!);
    else return undefined;
  }
  return [...new Set(tools)];
}

const EDITS = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
/** `after each edit`: when an entry of our `hooks.json` runs, for a person */
export function whenOf(entry: Record<string, unknown>): SetupWhen {
  const matcher = isRecord(entry.matcher) ? entry.matcher : {};
  const tools = Array.isArray(matcher.tools) ? matcher.tools.map(String) : [];
  const about = !tools.length ? 'Tool' : tools.every(tool => EDITS.includes(tool)) ? 'Edit' : tools.every(tool => tool === 'Bash') ? 'Command' : 'Tool';
  switch (entry.event) {
    case 'PreToolUse': return `before${about}`;
    case 'PostToolUse': return `after${about}`;
    case 'TaskStart': return 'start';
    case 'UserPromptSubmit': return 'message';
    case 'Stop': return 'end';
    default: return 'other';
  }
}

/** Fields of a handler that say nothing about what runs */
const HARMLESS = ['statusMessage', 'name', 'description', 'comment', 'loop_limit', 'continueOnBlock'];

/** A `hooks` object: groups with a matcher and handlers (Claude Code, Codex, Gemini CLI), or plain lists (Cursor, GitHub Copilot) */
export function convertHooks(hooks: unknown, context: HookContext): ConvertedHook[] {
  if (!isRecord(hooks)) return [];
  const out: ConvertedHook[] = [];
  for (const [event, value] of Object.entries(hooks)) {
    // Codex keeps what a person approved beside the events
    if (event === 'state') continue;
    if (!Array.isArray(value)) { out.push({ event, text: '', notes: [{ key: 'hookUnknown', params: { reason: `hooks.${event}` } }] }); continue; }
    for (const group of value) {
      if (!isRecord(group)) { out.push({ event, text: '', notes: [{ key: 'hookUnknown', params: { reason: `hooks.${event}` } }] }); continue; }
      const matcher = typeof group.matcher === 'string' ? group.matcher : '';
      const handlers = Array.isArray(group.hooks) ? group.hooks : [group];
      for (const handler of handlers) out.push(convertHandler(event, matcher, isRecord(handler) ? handler : {}, context));
    }
  }
  return out;
}

const words = (handler: Record<string, unknown>, platform: NodeJS.Platform): { command?: string; shell?: string } => {
  const windows = [handler.powershell, handler.commandWindows, handler.command_windows].find((text): text is string => typeof text === 'string');
  const other = [handler.command, handler.bash].find((text): text is string => typeof text === 'string');
  if (platform === 'win32' && windows) return { command: windows, shell: 'powershell' };
  // A hook that was written for Windows alone runs in PowerShell, which other systems may have too
  return other ? { command: other } : windows ? { command: windows, shell: 'powershell' } : {};
};

function convertHandler(event: string, matcher: string, given: Record<string, unknown>, context: HookContext): ConvertedHook {
  const { tool, scope, platform } = context;
  const type = typeof given.type === 'string' ? given.type : 'command';
  const run = words(given, platform);
  const shown = [run.command ?? (typeof given.prompt === 'string' ? given.prompt : typeof given.url === 'string' ? given.url : ''), ...(Array.isArray(given.args) ? given.args.filter(arg => typeof arg === 'string') : [])].join(' ');
  const text = redactSecretsInText(shown);
  const cannot = (note: SetupNote): ConvertedHook => ({ event, text, notes: [note] });
  if (text !== shown || shown.includes(REDACTED_VALUE)) return cannot({ key: 'keyInside' });
  const command = run.command === undefined ? undefined : context.moved?.(run.command) ?? run.command;
  const name = `${event}${matcher.trim() && matcher.trim() !== '*' ? ` (${matcher.trim()})` : ''}`.slice(0, 100);
  const notes: SetupNote[] = [{ key: 'hookOff' }];

  const isClaude = tool === 'claude' || tool === 'codex' || tool === 'nexgile' || (tool === 'copilot' && event in CLAUDE_HOOK_EVENT_MAP);
  if (isClaude) {
    const ours = CLAUDE_HOOK_EVENT_MAP[event];
    if (!ours) return cannot({ key: 'eventUnknown', params: { event } });
    const handler: Record<string, unknown> = Object.fromEntries(Object.entries(given).filter(([key]) => !HARMLESS.includes(key) && !['matcher', 'bash', 'powershell', 'commandWindows', 'command_windows', 'timeoutSec'].includes(key)));
    if (command !== undefined) Object.assign(handler, { type, command, ...(run.shell && !handler.args ? { shell: run.shell } : {}) });
    if (typeof given.timeoutSec === 'number') handler.timeout = given.timeoutSec;
    if (Array.isArray(handler.args) && context.moved) handler.args = handler.args.map(arg => (typeof arg === 'string' ? context.moved!(arg) : arg));
    const parsed = parseClaudeHooksObject({ hooks: { [event]: [{ matcher: matcher.replace(/\bapply_patch\b/g, 'Write|Edit'), hooks: [handler] }] } }, { scope, filePath: '', platform });
    const hook = parsed.hooks[0]?.hook;
    if (!hook) return cannot({ key: 'hookUnknown', params: { reason: parsed.issues.map(issue => issue.message).join(' ').slice(0, 300) || type } });
    if (parsed.issues.length) notes.push({ key: 'fieldsLeft', params: { fields: parsed.issues.map(issue => issue.message).join(' ').slice(0, 300) } });
    const { id: _id, enabled: _enabled, eventAlias: _alias, typeAlias: _type, env, matcher: ourMatcher, enforcement: _enforcement, passStdin: _stdin, args, failureMode, description: _description, once: _once, ...rest } = hook;
    return {
      event,
      text,
      notes,
      entry: { ...rest, name, enabled: false, ...(args.length ? { args } : {}), ...(Object.keys(env).length ? { env } : {}), ...(Object.keys(ourMatcher).length ? { matcher: ourMatcher } : {}), ...(failureMode !== 'warn' ? { failureMode } : {}), writtenFor: event },
    };
  }

  const known = tool === 'cursor' || tool === 'copilot' || tool === 'gemini' ? EVENTS[tool][event] : undefined;
  if (!known) return cannot({ key: 'eventUnknown', params: { event } });
  if (command === undefined && !(type === 'prompt' && typeof given.prompt === 'string')) return cannot({ key: 'hookUnknown', params: { reason: type } });
  const ourMatcher: Record<string, unknown> = known.tools ? { tools: [...known.tools] } : {};
  if (matcher.trim() && !known.tools && TOOL_EVENTS.has(known.event)) {
    const tools = toolsMatched(matcher);
    if (tools) ourMatcher.tools = tools;
    else if (tools === undefined) notes.push({ key: 'matcherLeft', params: { matcher } });
  } else if (matcher.trim() && !['*', '.*'].includes(matcher.trim())) notes.push({ key: 'matcherLeft', params: { matcher } });
  notes.push({ key: 'otherInput' });
  const seconds = typeof given.timeoutSec === 'number' ? given.timeoutSec : typeof given.timeout === 'number' ? (tool === 'gemini' ? given.timeout / 1000 : given.timeout) : undefined;
  const cwd = typeof given.cwd === 'string' ? given.cwd : scope === 'global' ? context.folder : undefined;
  const entry: Record<string, unknown> = {
    event: known.event,
    name,
    enabled: false,
    ...(command === undefined ? { type: 'prompt', prompt: given.prompt } : { type: 'command', ...claudeShellCommand(command, run.shell, platform) }),
    ...(cwd ? { cwd } : {}),
    ...(isRecord(given.env) ? { env: Object.fromEntries(Object.entries(given.env).filter(entry => typeof entry[1] === 'string')) } : {}),
    ...(seconds ? { timeoutMs: Math.round(seconds * 1000) } : {}),
    ...(Object.keys(ourMatcher).length ? { matcher: ourMatcher } : {}),
    ...(given.failClosed === true ? { failureMode: 'block' } : {}),
  };
  const checked = parseHooksJsonHook({ id: 'check', ...entry }, scope);
  if (!checked.ok) return cannot({ key: 'hookUnknown', params: { reason: checked.errors.join(' ').slice(0, 300) } });
  return { event, entry, text, notes };
}
