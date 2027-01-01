/**
 * Files of other tools as ours (CLI-9): commands, agents and skills. Text in, text out: nothing is read or written here, and nothing runs.
 *
 * What the copy may do is never more than what the file may do there. What gives rights (a mode without questions, tools that run without asking) stays behind
 * and is named; what runs something arrives with `run-commands: false` (`skills/skill-shell.ts`).
 */
import { parse as parseToml } from 'smol-toml';
import { maskShellCommands, SHELL_SWITCH } from '../skills/skill-shell.ts';
import { listField, textField } from './fields.ts';
import { editFrontMatter, readFrontMatter, writeFrontMatter } from './front-matter.ts';
import type { SetupNote, SetupTool } from './types.ts';

export interface Converted {
  text: string;
  notes: SetupNote[];
  /** Commands in it that would run, word for word */
  runs: string[];
  rights?: 'more' | 'fewer';
}

/** The file cannot be used, with the reason */
export class CannotConvert extends Error {
  constructor(readonly note: SetupNote) { super(note.key); }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const join = (names: Iterable<string>): string => [...names].join(', ');

export function readToml(text: string): Record<string, unknown> {
  try {
    return parseToml(text.replace(/^\uFEFF/, '')) as Record<string, unknown>;
  } catch (error) {
    throw new CannotConvert({ key: 'broken', params: { reason: (error as Error).message.split('\n')[0]!.slice(0, 200) } });
  }
}

/** What a skill or a command runs, word for word: the commands of the shell in its text, and those of its own hooks */
export function whatRuns(text: string): string[] {
  const front = readFrontMatter(text);
  return [...new Set(maskShellCommands(front.body)?.spans.map(span => span.command) ?? []), ...(front.data.hooks && typeof front.data.hooks === 'object' ? commandsIn(front.data.hooks) : [])];
}

/** The text with what it runs switched off */
function withoutRunning(text: string, notes: SetupNote[]): { text: string; runs: string[] } {
  const runs = whatRuns(text);
  if (!runs.length) return { text, runs };
  notes.push({ key: 'commandsOff', params: { count: String(runs.length) } });
  return { text: editFrontMatter(text, { add: { [SHELL_SWITCH]: false } }), runs };
}

/** Every `command` in a tree of settings */
function commandsIn(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(commandsIn);
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, entry]) => (key === 'command' && typeof entry === 'string' ? [entry] : commandsIn(entry)));
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** Fields of a command's front matter that this app reads */
const COMMAND_FIELDS = new Set(['description', 'argument-hint', 'allowed-tools', 'disable-model-invocation', 'name', SHELL_SWITCH]);

export function convertCommand(tool: SetupTool, text: string): Converted {
  const notes: SetupNote[] = [];
  if (tool === 'gemini') return geminiCommand(text, notes);
  const front = readFrontMatter(text);
  if (!front.body.trim()) throw new CannotConvert({ key: 'empty' });
  if (textField(front.data, 'model')) notes.push({ key: 'modelLeft', params: { model: textField(front.data, 'model')! } });
  const left = Object.keys(front.data).filter(key => !COMMAND_FIELDS.has(key) && key !== 'model');
  if (left.length) notes.push({ key: 'fieldsLeft', params: { fields: join(left) } });
  // `$1` and `$ARGUMENTS` are the same here; `$FILE` with `FILE=…` behind the command is known to one tool only
  const named = tool === 'codex' ? new Set([...front.body.matchAll(/(?<!\$)\$([A-Z][A-Z0-9_]*)\b/g)].map(match => match[1]!).filter(name => name !== 'ARGUMENTS')) : new Set<string>();
  if (named.size) notes.push({ key: 'namedPlaces', params: { names: join(named) } });
  const cleaned = editFrontMatter(text, { remove: [...left, 'model'] });
  const off = withoutRunning(cleaned, notes);
  return { ...off, notes };
}

function geminiCommand(text: string, notes: SetupNote[]): Converted {
  const data = readToml(text);
  const prompt = textField(data, 'prompt');
  if (!prompt) throw new CannotConvert({ key: 'empty' });
  const left = Object.keys(data).filter(key => key !== 'prompt' && key !== 'description');
  if (left.length) notes.push({ key: 'fieldsLeft', params: { fields: join(left) } });
  const body = inBraces(prompt, '!{', command => `!\`${command.trim()}\``);
  const files = inBraces(body, '@{', path => `@${path.trim()}`);
  const description = textField(data, 'description');
  // Without a place for them, the arguments follow the text there. Here they do so too.
  const ours = writeFrontMatter({ ...(description ? { description } : {}) }, files.replace(/\{\{\s*args\s*\}\}/g, '$ARGUMENTS'));
  return { ...withoutRunning(description ? ours : ours.replace(/^---\n(?:\{\}\n)?---\n+/, '').trimStart(), notes), notes };
}

/** Replaces `!{…}` with its inner text; braces inside it are counted, as the tool does */
function inBraces(text: string, open: string, replace: (inner: string) => string): string {
  let out = '';
  let at = 0;
  for (;;) {
    const start = text.indexOf(open, at);
    if (start === -1) return out + text.slice(at);
    let depth = 1;
    let end = start + open.length;
    for (; end < text.length && depth > 0; end++) depth += text[end] === '{' ? 1 : text[end] === '}' ? -1 : 0;
    if (depth > 0) return out + text.slice(at);
    out += text.slice(at, start) + replace(text.slice(start + open.length, end - 1));
    at = end;
  }
}

// ---------------------------------------------------------------------------
// Skills
// ---------------------------------------------------------------------------

/** Fields that would let the skill do things without a question, or that start something */
const SKILL_RIGHTS = ['alwaysAllow'] as const;

/** The SKILL.md of a skill; the files beside it are copied as they are */
export function convertSkill(text: string, slug: string): Converted {
  const notes: SetupNote[] = [];
  const front = readFrontMatter(text);
  const name = textField(front.data, 'name');
  const description = textField(front.data, 'description');
  if (!front.body.trim() && !description) throw new CannotConvert({ key: 'empty' });
  const rights = SKILL_RIGHTS.filter(key => key in front.data);
  if (rights.length) notes.push({ key: 'askInstead', params: { rule: join(rights) } });
  // Both are needed here; the folder and the first line stand in, as in the tools that do not need them
  const add: Record<string, string> = {};
  if (!name) add.name = JSON.stringify(slug);
  if (!description) add.description = JSON.stringify((front.body.split('\n').map(line => line.replace(/^#+\s*/, '').trim()).find(Boolean) ?? slug).slice(0, 300));
  const off = withoutRunning(editFrontMatter(text, { remove: rights, add }), notes);
  return { ...off, notes, ...(rights.length ? { rights: 'fewer' as const } : {}) };
}

// ---------------------------------------------------------------------------
// Agents
// ---------------------------------------------------------------------------

/** Names of tools as other tools write them (lower case) → ours. A category (`read`, `write`, `shell`, `web`) covers all of our tools of that kind. */
const TOOL_NAMES: Readonly<Record<string, string>> = {
  // GitHub Copilot
  read: 'read', search: 'read', codebase: 'read', usages: 'read', problems: 'read', changes: 'read', view: 'read', readfile: 'read',
  edit: 'write', editfiles: 'write', createfile: 'write', create: 'write', new: 'write', apply_patch: 'write',
  execute: 'shell', shell: 'shell', runcommands: 'shell', runtasks: 'shell', runtests: 'shell', terminal: 'shell', powershell: 'shell',
  web: 'web', fetch: 'web', agent: 'Task', runsubagent: 'Task', 'custom-agent': 'Task', todo: 'TodoWrite', todos: 'TodoWrite',
  // Gemini CLI
  read_file: 'read', read_many_files: 'read', list_directory: 'read', grep_search: 'read', search_file_content: 'read', write_file: 'write', replace: 'write',
  run_shell_command: 'shell', web_fetch: 'web', google_web_search: 'web', write_todos: 'TodoWrite', activate_skill: 'Skill',
  // OpenCode
  write: 'write', patch: 'write', multiedit: 'write', bash: 'shell', webfetch: 'web', websearch: 'web', list: 'read', glob: 'Glob', grep: 'Grep', task: 'Task', skill: 'Skill',
  todowrite: 'TodoWrite', todoread: 'TodoWrite',
};
/** Ours, which the first tool of the table shares */
const OUR_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'NotebookRead', 'Bash', 'BashOutput', 'KillShell', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'Task', 'TaskOutput', 'TodoWrite', 'Skill']);
const RENAMED: Readonly<Record<string, string>> = { Agent: 'Task', NotebookRead: 'Read' };

/** `null`: no limit. Else the tools it may use here, and what had no counterpart or lost a limit on the way. */
function toolsOf(tool: SetupTool, names: readonly string[]): { tools: string[] | null; left: string[]; widened: string[] } {
  const tools = new Set<string>();
  const left: string[] = [];
  const widened: string[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (name === '*' || name.toLowerCase() === 'all') return { tools: null, left: [], widened: [] };
    const limited = /^([\w-]+)\((.*)\)$/.exec(name);
    const bare = limited ? limited[1]! : name;
    const slash = /^([\w.-]+)\/([\w.*-]+)$/.exec(bare);
    let ours: string | undefined;
    if (/^mcp__[\w*-]+$/.test(bare)) ours = bare;
    else if (/^mcp_[\w*-]+$/.test(bare) && tool === 'gemini') ours = bare === 'mcp_*' ? '@mcp' : `mcp__${bare.slice(4)}`;
    else if (slash) ours = slash[2] === '*' ? `@${slash[1]}` : `@${slash[1]}/${slash[2]}`;
    else if (OUR_TOOLS.has(bare) || RENAMED[bare]) ours = RENAMED[bare] ?? bare;
    else ours = TOOL_NAMES[bare.toLowerCase()];
    if (!ours) { left.push(name); continue; }
    if (limited && limited[2] !== '*' && ours !== 'Task') widened.push(name);
    tools.add(ours);
  }
  return { tools: [...tools], left, widened };
}

/** Modes of an agent that ask less than ours do, and modes that only look */
const FREE_MODES = new Set(['bypasspermissions', 'acceptedits', 'dontask', 'auto', 'yolo', 'autoedit', 'auto_edit', 'execute', 'allow-all', 'danger-full-access', 'never']);
const LOOKING_MODES = new Set(['plan', 'explore', 'safe', 'read-only', 'readonly']);

const AGENT_FIELDS = new Set(['name', 'description', 'model', 'tools', 'disallowedTools', 'permissionMode', 'permissions', 'permission', 'allowedTools', 'deniedTools', 'mcpServers', 'mcp-servers', 'mcp_servers', 'hooks', 'prompt',
  'developer_instructions', 'sandbox_mode', 'approval_policy', 'readonly', 'mode', 'kind', 'welcomeMessage', 'icon', 'resources']);

export function convertAgent(tool: SetupTool, text: string, fileName: string): Converted {
  const notes: SetupNote[] = [];
  let data: Record<string, unknown>;
  let prompt: string;
  if (/\.toml$/i.test(fileName)) {
    data = readToml(text);
    prompt = textField(data, 'developer_instructions') ?? '';
  } else if (/\.json$/i.test(fileName)) {
    try { data = JSON.parse(text) as Record<string, unknown>; } catch (error) { throw new CannotConvert({ key: 'broken', params: { reason: (error as Error).message.slice(0, 200) } }); }
    if (!isRecord(data)) throw new CannotConvert({ key: 'broken', params: { reason: 'JSON' } });
    prompt = textField(data, 'prompt') ?? '';
  } else {
    const front = readFrontMatter(text);
    data = front.data;
    prompt = front.body.trim();
  }
  return { ...agentText(tool, data, prompt, notes), notes, runs: [] };
}

/** An agent from its fields (also one that stands in a settings file) */
export function agentText(tool: SetupTool, data: Record<string, unknown>, prompt: string, notes: SetupNote[]): { text: string; rights?: 'more' | 'fewer' } {
  if (!prompt.trim() && !textField(data, 'description')) throw new CannotConvert({ key: 'empty' });
  // An agent that runs on another server is an address, not a file of ours
  if (data.kind === 'remote') throw new CannotConvert({ key: 'nothingLike' });
  const ours: Record<string, unknown> = {};
  let isFewer = false;
  let isMore = false;
  for (const key of ['name', 'description', 'welcomeMessage', 'icon'] as const) if (textField(data, key)) ours[key] = textField(data, key);

  const model = textField(data, 'model');
  if (model && model !== 'inherit' && model !== 'auto') notes.push({ key: 'modelLeft', params: { model } });

  const deny = new Set<string>();
  const given = isRecord(data.tools) ? undefined : data.tools;
  if (given !== undefined && given !== null) {
    const { tools, left, widened } = toolsOf(tool, listField(given));
    if (tools) ours.tools = tools;
    if (left.length) { notes.push({ key: 'toolsLeft', params: { tools: join(left) } }); isFewer = true; }
    if (widened.length) { notes.push({ key: 'allTools', params: { tools: join(widened) } }); isMore = true; }
  }
  if (data.readonly === true || data.readonly === 'true') ours.tools = ['read', 'web'];
  const denied = [...listField(data.disallowedTools), ...listField(data.deniedTools), ...(isRecord(data.permissions) ? listField(data.permissions.deny) : [])];
  // `tools: { write: false }`, and a rule for a whole tool: `permission: { edit: deny }`
  if (isRecord(data.tools)) denied.push(...Object.entries(data.tools).filter(([, value]) => value === false).map(([name]) => name));
  const byTool = isRecord(data.permission) ? data.permission : {};
  const partly: string[] = [];
  for (const [name, value] of Object.entries(byTool)) {
    if (value === 'deny') denied.push(name);
    else if (value === 'allow') isFewer = true;
    else if (isRecord(value) && Object.values(value).includes('deny')) partly.push(name);
  }
  if (partly.length) { notes.push({ key: 'ruleUnknown', params: { rule: join(partly.map(name => `permission.${name}`)) } }); isMore = true; }
  if (denied.length) {
    const { tools, left, widened } = toolsOf(tool, denied);
    for (const name of tools ?? ['*']) deny.add(name);
    if (left.length) { notes.push({ key: 'toolsLeft', params: { tools: join(left) } }); isMore = true; }
    // A part of a tool was forbidden there; here all of it is
    if (widened.length) isFewer = true;
  }

  const permissions: Record<string, unknown> = {};
  if (deny.size) permissions.deny = [...deny];
  const modes = [data.permissionMode, data.sandbox_mode, data.approval_policy, isRecord(data.permissions) ? data.permissions.mode : undefined].filter((mode): mode is string => typeof mode === 'string');
  for (const mode of modes) {
    if (LOOKING_MODES.has(mode.toLowerCase())) permissions.mode = 'explore';
    else if (FREE_MODES.has(mode.toLowerCase())) { notes.push({ key: 'askInstead', params: { rule: mode } }); isFewer = true; }
  }
  // Tools that ran there without a question ask here
  const free = [...listField(data.allowedTools), ...(isRecord(data.permissions) ? listField(data.permissions.allow) : [])];
  if (free.length) { notes.push({ key: 'askInstead', params: { rule: join(free) } }); isFewer = true; }
  if (Object.keys(permissions).length) ours.permissions = permissions;

  const servers = data.mcpServers ?? data['mcp-servers'] ?? data.mcp_servers;
  const names = isRecord(servers) ? Object.keys(servers) : Array.isArray(servers) ? servers.flatMap(entry => (typeof entry === 'string' ? [entry] : isRecord(entry) ? Object.keys(entry) : [])) : listField(servers);
  if (names.length) ours.mcpServers = names;
  if (Array.isArray(data.resources) && data.resources.every(entry => typeof entry === 'string')) ours.resources = data.resources;

  const left = Object.keys(data).filter(key => !AGENT_FIELDS.has(key));
  if (data.hooks !== undefined) left.push('hooks');
  if (left.length) notes.push({ key: 'fieldsLeft', params: { fields: join(left) } });
  return { text: writeFrontMatter(ours, prompt.trim()), ...(isMore ? { rights: 'more' as const } : isFewer ? { rights: 'fewer' as const } : {}) };
}

/** Servers that stand in the file of an agent itself: here every source stands in `mcp.json`, and an agent names it */
export function serversOfAgent(text: string, fileName: string): Array<[string, Record<string, unknown>]> {
  let data: Record<string, unknown>;
  try { data = /\.toml$/i.test(fileName) ? readToml(text) : /\.json$/i.test(fileName) ? JSON.parse(text) as Record<string, unknown> : readFrontMatter(text).data; } catch { return []; }
  const servers = data.mcpServers ?? data['mcp-servers'] ?? data.mcp_servers;
  const list = Array.isArray(servers) ? servers.filter(isRecord) : isRecord(servers) ? [servers] : [];
  return list.flatMap(entry => Object.entries(entry)).filter((entry): entry is [string, Record<string, unknown>] => isRecord(entry[1]) && Object.keys(entry[1]).length > 0);
}
