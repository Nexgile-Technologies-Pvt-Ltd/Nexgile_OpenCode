/**
 * Claude Code hooks (MSH-16): hooks written in Claude Code's shape, an object
 * keyed by event (`{"hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": [...]}]}}`),
 * read from `.claude/settings.json`, `.claude/settings.local.json`,
 * `~/.claude/settings.json`, a hooks.json written in that shape and a skill's
 * front matter. Each handler becomes an ordinary hooks.json hook named
 * `claude-<event>-<group>-<handler>` with `origin.format: 'claude'`, so it runs
 * through the same engine, trust and approval rules as any other hook, reads
 * Claude Code's stdin document and answers in Claude Code's vocabulary
 * (contract.ts). See the Coding Agent's docs/HOOKS.md "Using Claude Code hooks".
 *
 * Nothing about such a hook is trusted more than one written by hand: a
 * project file's hooks wait for the folder's trust and the user's approval.
 */

import { existsSync, statSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import { getClaudeUserSettingsFile } from '../claude-code-sync/paths.ts';
import type { HookEventName } from './events.ts';
import { TOOL_HOOK_EVENTS } from './events.ts';
import {
  HOOKS_JSON_MAX_BYTES,
  parseHooksJsonHook,
  parseHooksJsonText,
  type HookOrigin,
  type HooksJsonIssue,
  type HooksJsonScope,
  type LoadedHooksJsonHook,
} from './hooks-file.ts';
import { readProjectText } from '../agent/core/project-files.ts';

/** Claude Code event → the event it runs on here. */
export const CLAUDE_HOOK_EVENT_MAP: Readonly<Record<string, HookEventName>> = {
  SessionStart: 'TaskStart',
  UserPromptSubmit: 'UserPromptSubmit',
  UserPromptExpansion: 'UserPromptExpansion',
  InstructionsLoaded: 'InstructionsLoaded',
  MessageDisplay: 'MessageDisplay',
  PreToolUse: 'PreToolUse',
  PermissionRequest: 'PermissionRequest',
  PermissionDenied: 'PermissionDenied',
  PostToolUse: 'PostToolUse',
  PostToolUseFailure: 'PostToolUseFailure',
  PostToolBatch: 'PostToolBatch',
  Notification: 'Notification',
  SubagentStart: 'SubagentStart',
  SubagentStop: 'SubagentStop',
  PreCompact: 'PreCompact',
  PostCompact: 'PostCompact',
  Stop: 'Stop',
  StopFailure: 'StopFailure',
  TeammateIdle: 'TeammateIdle',
  TaskCreated: 'TeamTaskCreated',
  TaskCompleted: 'TeamTaskCompleted',
  SessionEnd: 'SessionEnd',
  ConfigChange: 'ConfigChange',
  CwdChanged: 'CwdChanged',
  DirectoryAdded: 'DirectoryAdded',
  FileChanged: 'FileChanged',
  Elicitation: 'Elicitation',
  ElicitationResult: 'ElicitationResult',
  Setup: 'Setup',
  WorktreeCreate: 'WorktreeCreate',
  WorktreeRemove: 'WorktreeRemove',
};

/** Claude Code events whose matcher is ignored (Claude Code takes none on them). */
const NO_MATCHER_EVENTS = new Set(['UserPromptSubmit', 'Stop', 'TeammateIdle', 'TaskCreated', 'TaskCompleted', 'MessageDisplay', 'CwdChanged', 'WorktreeCreate', 'WorktreeRemove', 'PostToolBatch']);

/** Claude Code subjects that mean another word here. */
const SUBJECT_TRANSLATIONS: Readonly<Record<string, Readonly<Record<string, readonly string[] | null>>>> = {
  SessionStart: { startup: ['new'], resume: ['resume'], clear: null, compact: null, fork: null },
  Notification: { permission_prompt: ['permission'], idle_prompt: ['question'], agent_needs_input: ['question'], agent_completed: ['done', 'subagentDone'], error: ['error'] },
  ConfigChange: { local_settings: null, policy_settings: null },
  DirectoryAdded: { slash_command: ['workspace_folder'], register_repo_root: null },
  StopFailure: { oauth_org_not_allowed: null, account_on_hold: null, cloud_credential_error: null },
};

/** Handler fields read; any other one makes the handler skip (an ignored `if` would widen a deny). */
const HANDLER_KEYS = new Set(['type', 'command', 'args', 'timeout', 'shell', 'onFailure']);
/** Fields accepted when false (their true meaning is not supported). */
const FALSE_OK_KEYS = new Set(['async', 'asyncRewake', 'once']);

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Whether a hooks document is in Claude Code's shape (`hooks` is an object keyed by event). */
export function isClaudeHooksDocument(raw: unknown): boolean {
  return isObject(raw) && isObject(raw.hooks);
}

export interface ClaudeHooksParseOptions {
  scope: HooksJsonScope;
  filePath: string;
  /** Put before every id (`claude-local-…` for settings.local.json, `<skill>/` for a skill). */
  idPrefix?: string;
  /** Who declared it (a skill, a plugin). */
  origin?: Omit<HookOrigin, 'format' | 'claudeEvent'>;
  /** `once: true` is honoured (a skill's hooks only). */
  allowOnce?: boolean;
  platform?: NodeJS.Platform;
}

export interface ClaudeHooksParseResult {
  hooks: LoadedHooksJsonHook[];
  issues: HooksJsonIssue[];
}

/**
 * Translate a Claude Code tool matcher (`Bash`, `Edit|Write`, `^(Edit|Write)$`,
 * `mcp__github__.*`) into hooks.json tool entries. `null`: everything. An
 * alternative with no counterpart (a regex such as `Edit.*`) is dropped with a
 * warning.
 */
export function translateClaudeToolMatcher(matcher: string, warn: (message: string) => void): string[] | null {
  const text = matcher.trim();
  if (text === '' || text === '*' || text === '.*') return null;
  let body = text;
  if (body.startsWith('^')) body = body.slice(1);
  if (body.endsWith('$')) body = body.slice(0, -1);
  if (body.startsWith('(') && body.endsWith(')')) body = body.slice(1, -1);
  const tools: string[] = [];
  for (const raw of body.split('|')) {
    const alt = raw.trim();
    if (!alt) continue;
    const mcp = /^mcp__(.+?)__(.+)$/.exec(alt);
    if (alt === 'mcp__.*' || alt === 'mcp__*') {
      tools.push('mcp:*');
    } else if (mcp) {
      const tool = mcp[2] === '.*' || mcp[2] === '*' ? '*' : mcp[2]!;
      if (/[^A-Za-z0-9_*-]/.test(tool) || /[^A-Za-z0-9_-]/.test(mcp[1]!)) warn(`matcher "${alt}" has no counterpart here and was dropped`);
      else tools.push(`mcp:${mcp[1]}/${tool}`);
    } else if (/^[A-Za-z0-9_:-]+$/.test(alt)) {
      tools.push(alt);
    } else {
      warn(`matcher "${alt}" has no counterpart here and was dropped`);
    }
  }
  return tools;
}

/** The subjects a Claude Code matcher names on a non-tool event. `null`: everything. */
export function translateClaudeSubjectMatcher(claudeEvent: string, matcher: string, warn: (message: string) => void): string[] | null {
  const text = matcher.trim();
  if (text === '' || text === '*' || text === '.*') return null;
  const translations = SUBJECT_TRANSLATIONS[claudeEvent] ?? {};
  const subjects: string[] = [];
  for (const raw of text.split('|')) {
    const alt = raw.trim();
    if (!alt) continue;
    if (alt in translations) {
      const mapped = translations[alt];
      if (mapped) subjects.push(...mapped);
      else warn(`${claudeEvent} matcher "${alt}" never occurs here and was dropped`);
    } else if (/^[A-Za-z0-9_.:/@-]+$/.test(alt)) {
      subjects.push(alt);
    } else {
      warn(`${claudeEvent} matcher "${alt}" has no counterpart here and was dropped`);
    }
  }
  return [...new Set(subjects)];
}

/** Git for Windows' bash, before any `bash` on PATH (which may be WSL's). */
function windowsGitBash(): string {
  const candidates = [
    process.env.ProgramFiles && join(process.env.ProgramFiles, 'Git', 'bin', 'bash.exe'),
    process.env['ProgramFiles(x86)'] && join(process.env['ProgramFiles(x86)']!, 'Git', 'bin', 'bash.exe'),
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'),
  ].filter((p): p is string => !!p);
  return candidates.find(p => existsSync(p)) ?? 'bash.exe';
}

/** The argv a shell-form command runs as. */
export function claudeShellCommand(command: string, shell: string | undefined, platform: NodeJS.Platform = process.platform): { command: string; args: string[] } {
  if (shell === 'powershell') {
    return platform === 'win32'
      ? { command: 'powershell', args: ['-NoProfile', '-NonInteractive', '-Command', command] }
      : { command: 'pwsh', args: ['-NoProfile', '-NonInteractive', '-Command', command] };
  }
  if (platform === 'win32') return { command: windowsGitBash(), args: ['-c', command] };
  return { command: shell === 'bash' ? 'bash' : 'sh', args: ['-c', command] };
}

/** `claude-pretooluse-0-0`, kept to the hooks.json id rules. */
function claudeHookId(prefix: string, claudeEvent: string, group: number, handler: number): string {
  return `${prefix}claude-${claudeEvent.toLowerCase()}-${group}-${handler}`;
}

/**
 * Read a Claude Code `hooks` object. `disableAllHooks: true` in the same
 * document makes it contribute nothing. Unsupported pieces are skipped with a
 * warning naming them; the rest still loads.
 */
export function parseClaudeHooksObject(document: Record<string, unknown>, options: ClaudeHooksParseOptions): ClaudeHooksParseResult {
  const result: ClaudeHooksParseResult = { hooks: [], issues: [] };
  const { scope, filePath } = options;
  const issue = (message: string, level: HooksJsonIssue['level'] = 'warning', hookId?: string) =>
    result.issues.push({ scope, filePath, level, message, ...(hookId ? { hookId } : {}) });
  if (document.disableAllHooks === true) return result;
  const hooksObject = document.hooks;
  if (hooksObject === undefined) return result;
  if (!isObject(hooksObject)) {
    issue('"hooks" must be an object keyed by event', 'error');
    return result;
  }
  const prefix = options.idPrefix ?? '';

  for (const [claudeEvent, groups] of Object.entries(hooksObject)) {
    const event = CLAUDE_HOOK_EVENT_MAP[claudeEvent];
    if (!event) {
      issue(`Claude Code event "${claudeEvent}" has no counterpart here; its hooks are skipped`);
      continue;
    }
    if (!Array.isArray(groups)) {
      issue(`"hooks.${claudeEvent}" must be a list of matcher groups`, 'error');
      continue;
    }
    groups.forEach((group, groupIndex) => {
      const groupId = claudeHookId(prefix, claudeEvent, groupIndex, 0).replace(/-0$/, '');
      if (!isObject(group)) {
        issue(`"hooks.${claudeEvent}[${groupIndex}]" must be an object`, 'error', groupId);
        return;
      }
      const matcherText = typeof group.matcher === 'string' ? group.matcher : '';
      const matcher: Record<string, string[]> = {};
      const warn = (message: string) => issue(message, 'warning', groupId);
      if (!NO_MATCHER_EVENTS.has(claudeEvent) && matcherText.trim()) {
        if (TOOL_HOOK_EVENTS.has(event)) {
          const tools = translateClaudeToolMatcher(matcherText, warn);
          if (tools && tools.length === 0) {
            warn(`matcher "${matcherText}" names nothing here; the group is skipped`);
            return;
          }
          if (tools) matcher.tools = tools;
        } else {
          const subjects = translateClaudeSubjectMatcher(claudeEvent, matcherText, warn);
          if (subjects && subjects.length === 0) {
            warn(`matcher "${matcherText}" names nothing here; the group is skipped`);
            return;
          }
          if (subjects) matcher.subjects = subjects;
        }
      }
      const handlers = Array.isArray(group.hooks) ? group.hooks : [];
      if (!Array.isArray(group.hooks)) issue(`"hooks.${claudeEvent}[${groupIndex}].hooks" must be a list`, 'error', groupId);

      handlers.forEach((handler, handlerIndex) => {
        const id = claudeHookId(prefix, claudeEvent, groupIndex, handlerIndex);
        if (!isObject(handler)) {
          issue('A handler must be an object', 'error', id);
          return;
        }
        if (handler.type !== 'command') {
          // A plugin's hooks run commands and nothing else: a prompt or agent handler would put the
          // plugin's words in front of a model (as the Coding Agent's bundles)
          if (options.origin?.plugin && !options.origin.skill) {
            issue(`A plugin's hooks run commands only; this "${String(handler.type)}" handler is skipped`, 'warning', id);
            return;
          }
          const translated = translateClaudeActionHandler(handler, { event, claudeEvent, matcherText, matcher, scope, allowOnce: options.allowOnce, warn: message => issue(message, 'warning', id), error: message => issue(message, 'error', id) });
          if (!translated) return;
          const parsed = parseHooksJsonHook(translated, scope);
          if (!parsed.ok) {
            for (const message of parsed.errors) issue(message, 'error', id);
            return;
          }
          for (const message of parsed.warnings) issue(message, 'warning', id);
          let once = false;
          if (options.allowOnce && handler.once === true) once = true;
          result.hooks.push({
            scope,
            filePath,
            hook: { ...parsed.hook, id, ...(once ? { once: true } : {}) },
            origin: { ...(options.origin ?? {}), format: 'claude', claudeEvent },
          });
          return;
        }
        let once = false;
        const unknown: string[] = [];
        for (const [key, value] of Object.entries(handler)) {
          if (HANDLER_KEYS.has(key)) continue;
          if (key === 'once' && options.allowOnce) {
            once = value === true;
            continue;
          }
          if (FALSE_OK_KEYS.has(key) && value === false) continue;
          unknown.push(key);
        }
        if (unknown.length > 0) {
          issue(`Handler field${unknown.length > 1 ? 's' : ''} ${unknown.map(k => `"${k}"`).join(', ')} not supported here; the handler is skipped`, 'warning', id);
          return;
        }
        if (typeof handler.command !== 'string' || !handler.command.trim()) {
          issue('"command" is required', 'error', id);
          return;
        }
        if (handler.args !== undefined && !(Array.isArray(handler.args) && handler.args.every(a => typeof a === 'string'))) {
          issue('"args" must be a list of strings', 'error', id);
          return;
        }
        if (handler.timeout !== undefined && (typeof handler.timeout !== 'number' || !(handler.timeout > 0))) {
          issue('"timeout" must be a positive number of seconds', 'error', id);
          return;
        }
        const shell = typeof handler.shell === 'string' ? handler.shell : undefined;
        if (shell !== undefined && !['bash', 'powershell', 'sh'].includes(shell)) {
          issue(`"shell" must be "bash" or "powershell": "${shell}"`, 'error', id);
          return;
        }
        // Exec form runs as written, no shell (the engine replaces the literal ${CLAUDE_PROJECT_DIR}
        // with the workspace root at run time). Shell form: the string runs through a shell as it is,
        // with CLAUDE_PROJECT_DIR in its environment.
        const argv = Array.isArray(handler.args)
          ? { command: handler.command, args: handler.args as string[] }
          : claudeShellCommand(handler.command, shell, options.platform);

        const raw: Record<string, unknown> = {
          id: 'claude-placeholder',
          event,
          description: `${claudeEvent}${matcherText.trim() ? ` (${matcherText.trim()})` : ''}: ${handler.command}${Array.isArray(handler.args) && handler.args.length ? ` ${(handler.args as string[]).join(' ')}` : ''}`.slice(0, 500),
          command: argv.command,
          args: argv.args,
          ...(handler.timeout !== undefined ? { timeoutMs: Math.round((handler.timeout as number) * 1000) } : {}),
          ...(Object.keys(matcher).length ? { matcher } : {}),
          ...(handler.onFailure === 'block' ? { failureMode: 'block' } : {}),
        };
        const parsed = parseHooksJsonHook(raw, scope);
        if (!parsed.ok) {
          for (const message of parsed.errors) issue(message, 'error', id);
          return;
        }
        for (const message of parsed.warnings) issue(message, 'warning', id);
        result.hooks.push({
          scope,
          filePath,
          hook: { ...parsed.hook, id, ...(once ? { once: true } : {}) },
          origin: { ...(options.origin ?? {}), format: 'claude', claudeEvent, ...(Array.isArray(handler.args) ? {} : { shellForm: true }) },
        });
      });
    });
  }
  return result;
}

/** Handler fields a prompt handler may carry. `model` is read and not acted on; `continueOnBlock` too. */
const PROMPT_HANDLER_KEYS = new Set(['type', 'prompt', 'timeout', 'model', 'continueOnBlock']);
/** Handler fields an agent handler may carry. `model` is read and not acted on. */
const AGENT_HANDLER_KEYS = new Set(['type', 'prompt', 'timeout', 'model']);
/** Handler fields an http handler may carry. */
const HTTP_HANDLER_KEYS = new Set(['type', 'url', 'headers', 'allowedEnvVars', 'timeout', 'onFailure']);
/** Handler fields an mcp_tool handler may carry. */
const MCP_TOOL_HANDLER_KEYS = new Set(['type', 'server', 'tool', 'input', 'timeout']);

/**
 * A Claude Code handler that is not a command, as a hooks.json hook (MSH-13), or null when it is
 * skipped (the reason is reported): `prompt` is a prompt hook, `agent` (Claude Code's multi-turn
 * checker that answers ok) is a verifier hook, and `http` and `mcp_tool` are the hooks of those
 * types, kept as written (the headers' `$VAR` references read through `allowedEnvVars`, the input's
 * `${path}` placeholders filled from Claude Code's document). OpenCode's own `agent` hook is an
 * instruction to the running agent, the same word for a different hook. `timeout` is seconds; a
 * prompt handler takes 30 and an agent handler 60 when it sets none, as Claude Code does. `model`
 * is ignored with a warning (Settings > AI > Model for prompt hooks decides), the hook still loading.
 * As the Coding Agent's claudeCompat.ts (f23a485) does.
 */
function translateClaudeActionHandler(
  handler: Record<string, unknown>,
  context: {
    event: HookEventName;
    claudeEvent: string;
    matcherText: string;
    matcher: Record<string, string[]>;
    scope: HooksJsonScope;
    allowOnce?: boolean;
    warn: (message: string) => void;
    error: (message: string) => void;
  },
): Record<string, unknown> | null {
  const type = handler.type;
  const action = type === 'prompt' ? 'prompt' : type === 'agent' ? 'verifier' : type === 'http' ? 'http' : type === 'mcp_tool' ? 'mcp_tool' : null;
  if (!action) {
    context.warn(`Handlers of type "${String(type)}" have no counterpart here; skipped`);
    return null;
  }
  const allowed = type === 'prompt' ? PROMPT_HANDLER_KEYS : type === 'agent' ? AGENT_HANDLER_KEYS : type === 'http' ? HTTP_HANDLER_KEYS : MCP_TOOL_HANDLER_KEYS;
  const unknown = Object.keys(handler).filter(key => !allowed.has(key) && !(FALSE_OK_KEYS.has(key) && handler[key] === false) && !(key === 'once' && context.allowOnce));
  if (unknown.length > 0) {
    context.warn(`Handler field${unknown.length > 1 ? 's' : ''} ${unknown.map(k => `"${k}"`).join(', ')} not supported here; the handler is skipped`);
    return null;
  }
  if (handler.timeout !== undefined && (typeof handler.timeout !== 'number' || !(handler.timeout > 0))) {
    context.error('"timeout" must be a positive number of seconds');
    return null;
  }
  if ((action === 'prompt' || action === 'verifier') && handler.model !== undefined) {
    context.warn(`"model" ${JSON.stringify(handler.model)} is ignored: prompt hooks use the model of Settings > AI > Model for prompt hooks`);
  }
  const summary = action === 'http' ? String(handler.url ?? '') : action === 'mcp_tool' ? `${String(handler.server ?? '')} → ${String(handler.tool ?? '')}` : String(handler.prompt ?? '');
  return {
    id: 'claude-placeholder',
    event: context.event,
    type: action,
    description: `${context.claudeEvent}${context.matcherText.trim() ? ` (${context.matcherText.trim()})` : ''}: ${type} ${summary}`.slice(0, 500),
    ...(action === 'prompt' || action === 'verifier' ? { prompt: handler.prompt } : {}),
    ...(action === 'http' ? { url: handler.url, ...(handler.headers !== undefined ? { headers: handler.headers } : {}), ...(handler.allowedEnvVars !== undefined ? { allowedEnvVars: handler.allowedEnvVars } : {}) } : {}),
    ...(action === 'mcp_tool' ? { server: handler.server, tool: handler.tool, ...(handler.input !== undefined ? { input: handler.input } : {}) } : {}),
    ...(handler.timeout !== undefined ? { timeoutMs: Math.round((handler.timeout as number) * 1000) } : {}),
    ...(Object.keys(context.matcher).length ? { matcher: context.matcher } : {}),
    ...(action === 'http' && handler.onFailure === 'block' ? { failureMode: 'block' } : {}),
  };
}

/** Read one Claude Code settings file's hooks. A missing file loads nothing. */
export function loadClaudeSettingsHooks(filePath: string, options: Omit<ClaudeHooksParseOptions, 'filePath'>): ClaudeHooksParseResult {
  try {
    if (!existsSync(filePath)) return { hooks: [], issues: [] };
    const stats = statSync(filePath);
    if (!stats.isFile()) return { hooks: [], issues: [] };
    if (stats.size > HOOKS_JSON_MAX_BYTES) {
      return { hooks: [], issues: [{ scope: options.scope, filePath, level: 'error', message: `The file is larger than ${HOOKS_JSON_MAX_BYTES} bytes; its hooks are not loaded` }] };
    }
  } catch {
    return { hooks: [], issues: [] };
  }
  let raw: unknown;
  try {
    raw = parseHooksJsonText(readProjectText(filePath));
  } catch (error) {
    return { hooks: [], issues: [{ scope: options.scope, filePath, level: 'error', message: `Not valid JSON: ${error instanceof Error ? error.message : String(error)}` }] };
  }
  if (!isObject(raw)) return { hooks: [], issues: [] };
  return parseClaudeHooksObject(raw, { ...options, filePath });
}

/** The Claude Code settings files whose hooks a project runs, in order. */
export function claudeSettingsFiles(projectRoot: string): Array<{ filePath: string; scope: HooksJsonScope; idPrefix: string }> {
  return [
    { filePath: getClaudeUserSettingsFile(), scope: 'global', idPrefix: '' },
    { filePath: join(projectRoot, '.claude', 'settings.json'), scope: 'project', idPrefix: '' },
    { filePath: join(projectRoot, '.claude', 'settings.local.json'), scope: 'project', idPrefix: 'local-' },
  ];
}

/** Every Claude Code settings file's hooks (the hook source registered in session.ts). */
export function loadClaudeSettingsHookSource(projectRoot: string, options: { projectTrusted: boolean }): ClaudeHooksParseResult {
  const result: ClaudeHooksParseResult = { hooks: [], issues: [] };
  const userFile = getClaudeUserSettingsFile();
  for (const file of claudeSettingsFiles(projectRoot)) {
    // A project whose root is the home folder: its .claude/settings.json is the user's file
    if (file.scope === 'project' && file.filePath === userFile) continue;
    const loaded = loadClaudeSettingsHooks(file.filePath, { scope: file.scope, idPrefix: file.idPrefix });
    result.hooks.push(...loaded.hooks.map(h => (file.scope === 'project' && !options.projectTrusted ? { ...h, untrusted: true } : h)));
    result.issues.push(...loaded.issues);
  }
  return result;
}

// ============================================================================
// The stdin document of a Claude Code hook
// ============================================================================

const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);
const obj = (value: unknown): Record<string, unknown> => (isObject(value) ? value : {});

const NOTIFICATION_TYPES: Readonly<Record<string, string>> = {
  permission: 'permission_prompt',
  question: 'agent_needs_input',
  done: 'agent_completed',
  subagentDone: 'agent_completed',
  error: 'error',
};

const FILE_CHANGE_NAMES: Readonly<Record<string, string>> = { create: 'add', created: 'add', add: 'add', save: 'change', change: 'change', delete: 'unlink', deleted: 'unlink', unlink: 'unlink' };

/** Tools whose one file Claude Code calls `file_path`. */
const ONE_FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'NotebookRead']);

function claudeToolInput(toolName: string, args: Record<string, unknown>, cwd: string): Record<string, unknown> {
  const input: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) if (value !== null && value !== undefined) input[key] = value;
  if (ONE_FILE_TOOLS.has(toolName) && typeof input.file_path !== 'string') {
    const path = str(args.path) ?? str(args.notebook_path);
    if (path) input.file_path = path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) ? path : join(cwd, path);
  }
  if (toolName === 'NotebookEdit' && typeof input.file_path === 'string' && input.notebook_path === undefined) input.notebook_path = input.file_path;
  return input;
}

/**
 * Claude Code's stdin document for a hook read from Claude Code config:
 * `session_id`, `cwd`, `hook_event_name` and the event's own fields, with the
 * Nexgile payload unchanged under `nexgile`.
 */
export function buildClaudeHookDocument(
  claudeEvent: string,
  nexgile: Record<string, unknown>,
  context: { sessionId: string; cwd: string },
): Record<string, unknown> {
  const fields = nexgile;
  const doc: Record<string, unknown> = { session_id: context.sessionId, cwd: context.cwd, hook_event_name: claudeEvent };
  const tool = obj(fields.tool);
  const toolFields = (source: Record<string, unknown>, withId = true) => {
    const name = str(source.name) ?? '';
    doc.tool_name = name;
    doc.tool_input = claudeToolInput(name, obj(source.arguments), context.cwd);
    if (withId && str(source.toolUseId)) doc.tool_use_id = source.toolUseId;
  };
  switch (claudeEvent) {
    case 'PreToolUse':
      toolFields(tool);
      break;
    case 'PostToolUse':
      toolFields(tool);
      doc.tool_response = {};
      break;
    case 'PostToolUseFailure': {
      toolFields(tool);
      const result = obj(fields.result);
      doc.error = str(result.error) ?? '';
      doc.is_interrupt = false;
      break;
    }
    case 'PermissionRequest':
      toolFields(obj(obj(fields.permission).tool), false);
      break;
    case 'PermissionDenied': {
      const denied = obj(fields.permissionDenied);
      toolFields(obj(denied.tool));
      doc.reason = str(denied.reason) ?? '';
      break;
    }
    case 'UserPromptSubmit':
      doc.prompt = str(obj(fields.prompt).text) ?? '';
      break;
    case 'UserPromptExpansion': {
      const expansion = obj(fields.expansion);
      doc.expansion_type = 'slash_command';
      doc.command_name = str(expansion.name) ?? '';
      doc.command_args = str(expansion.args) ?? '';
      doc.command_source = str(expansion.source) ?? 'user';
      doc.prompt = str(expansion.prompt) ?? '';
      break;
    }
    case 'InstructionsLoaded': {
      const instructions = obj(fields.instructions);
      doc.file_path = str(instructions.file) ?? '';
      doc.memory_type = str(instructions.memoryType) ?? 'Project';
      doc.load_reason = str(instructions.loadReason) ?? '';
      if (str(instructions.triggerFile)) doc.trigger_file_path = instructions.triggerFile;
      break;
    }
    case 'SessionStart':
      doc.source = str(obj(fields.start).reason) === 'resume' ? 'resume' : 'startup';
      break;
    case 'Stop': {
      const stop = obj(fields.stop);
      doc.stop_hook_active = stop.stopHookActive === true;
      doc.last_assistant_message = str(stop.lastAssistantMessage) ?? '';
      break;
    }
    case 'SubagentStart':
    case 'SubagentStop': {
      const subagent = obj(fields.subagent);
      doc.agent_id = str(subagent.agentId) ?? '';
      doc.agent_type = str(subagent.agentType) ?? '';
      if (claudeEvent === 'SubagentStop') {
        doc.stop_hook_active = subagent.stopHookActive === true;
        doc.last_assistant_message = str(subagent.lastAssistantMessage) ?? '';
      }
      break;
    }
    case 'PreCompact':
    case 'PostCompact': {
      const compact = obj(fields.compact);
      doc.trigger = str(compact.trigger) ?? 'auto';
      if (claudeEvent === 'PreCompact') doc.custom_instructions = '';
      else doc.compact_summary = str(compact.summary) ?? '';
      break;
    }
    case 'Notification': {
      const notification = obj(fields.notification);
      doc.message = str(notification.message) ?? '';
      doc.title = 'Nexgile Code';
      doc.notification_type = NOTIFICATION_TYPES[str(notification.reason) ?? ''] ?? 'agent_needs_input';
      break;
    }
    case 'SessionEnd':
      // Claude Code's reasons: quitting the app is the user leaving (`prompt_input_exit`)
      doc.reason = str(obj(fields.sessionEnd).reason) === 'app_quit' ? 'prompt_input_exit' : 'other';
      break;
    case 'StopFailure': {
      const failure = obj(fields.stopFailure);
      doc.error = str(failure.error) ?? 'unknown';
      if (str(failure.details)) doc.error_details = failure.details;
      doc.last_assistant_message = str(failure.message) ?? '';
      break;
    }
    case 'ConfigChange': {
      const config = obj(fields.config);
      doc.source = str(config.source) ?? '';
      doc.file_path = str(config.file) ?? '';
      break;
    }
    case 'CwdChanged': {
      const change = obj(fields.cwdChange);
      doc.old_cwd = str(change.oldCwd) ?? '';
      doc.new_cwd = str(change.newCwd) ?? '';
      doc.cwd = doc.new_cwd || context.cwd;
      break;
    }
    case 'DirectoryAdded': {
      const added = obj(fields.directoryAdded);
      doc.directory = str(added.directory) ?? '';
      doc.source = 'slash_command';
      break;
    }
    case 'FileChanged': {
      const file = obj(fields.file);
      doc.file_path = str(file.absolutePath) ?? str(file.path) ?? '';
      doc.event = FILE_CHANGE_NAMES[str(file.change) ?? ''] ?? 'change';
      break;
    }
    case 'TeammateIdle': {
      const teammate = obj(fields.teammate);
      doc.teammate_name = str(teammate.name) ?? '';
      doc.team_name = str(teammate.teamId) ?? '';
      doc.agent_id = str(teammate.agentId) ?? '';
      break;
    }
    case 'Setup':
      doc.trigger = str(obj(fields.setup).trigger) ?? 'init';
      break;
    default:
      break;
  }
  // Nexgile's own file events, written for a Claude Code hook: FileChanged's terms
  const file = obj(fields.file);
  if (doc.file_path === undefined && str(file.absolutePath)) {
    doc.file_path = file.absolutePath;
    doc.event = FILE_CHANGE_NAMES[str(file.change) ?? ''] ?? 'change';
  }
  doc.nexgile = nexgile;
  return doc;
}
