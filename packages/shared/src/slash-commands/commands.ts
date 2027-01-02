/**
 * Custom slash command files (MSH-10).
 *
 * Where they come from, in precedence order (the first one with a name wins; later ones are
 * listed as not used, with the reason):
 *
 * 1. Built-in commands. Editor commands (`/btw`…), `/compact`, `/schedule`, `/workflow-run` and
 *    the sub-agent commands are never replaced. The prompt commands (`/init`, `/review`,
 *    `/security-review`, `/create-skill`) can be replaced by a global command file only.
 * 2. Project command files, only in a trusted folder: `.nexgile/commands/*.md`, then the other
 *    tools' folders read in place (never written): `.claude/commands/*.md`,
 *    `.cursor/commands/*.md` and Copilot prompt files `.github/prompts/*.prompt.md`.
 * 3. Global command files: `<config>/commands/*.md` (`~/.nexgile-opencode/commands`).
 * 4. Bundles (plugins: `/plugin:command`) and skills.
 *
 * Sub-folders and symlinks are followed up to 5 levels; a command is named after its file.
 * Front matter: `description`, `argument-hint`, `mode` (switch to that mode first),
 * `disable-model-invocation` (the model cannot run it with `run_slash_command`), `model`,
 * Copilot's `tools`. The body gets `$ARGUMENTS` and `$1`..`$9` (Copilot: `${input:name}` and
 * the workspace variables). `` !`cmd` `` lines and ```` ```! ```` blocks run before the agent reads the
 * text, their output in their place (SKL-07, `skills/skill-shell.ts`): each through the session's
 * permission checks, a folder's only in a trusted folder and once approved; while that is off
 * (Settings → Skills, or the skills policy) they stay as written and nothing runs.
 *
 * Node-only (reads files). Parsed files are cached by inode, size and modification time.
 */

import { existsSync, mkdirSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync, type Stats } from '../utils/guarded-fs.ts';
import { basename, join, relative, resolve, sep } from 'node:path';
import { resolveConfigDir } from '../config/paths.ts';
import { placeOutsideProject } from '../config/project-boundary.ts';
import { isSandboxForced } from '../sandbox/settings.ts';
import { isFolderTrusted } from '../config/trusted-folders.ts';
import { readPluginMarkdownFile } from '../plugins/manifest.ts';
import { expandCommandArguments } from '../plugins/invocations.ts';
import { BUILTIN_SLASH_COMMAND_NAMES, EDITOR_COMMAND_IDS } from './editor-commands.ts';
import { PROMPT_COMMAND_IDS } from './prompt-commands.ts';
import { parseNamedArguments } from './mcp-prompts.ts';
import { buildCommandFileTemplate, commandFileName, validateNewCommandName, type CommandNameError, type NewCommandFields } from './command-names.ts';
import { isShellSwitchedOff, maskShellCommands, unmaskAsWritten, type MaskedSkillText, type SkillShellSource } from '../skills/skill-shell.ts';

export type CommandFileScope = 'project' | 'global';
export type CommandFileOrigin = 'nexgile' | 'claude' | 'cursor' | 'copilot';

/** Why a command file is not used */
export type CommandFileUnused =
  /** A built-in command of that name is never replaced (`by`: the name) */
  | { code: 'reserved'; by: string }
  /** A built-in prompt command can only be replaced by a global command file */
  | { code: 'builtin'; by: string }
  /** Another command file of that name comes first (`by`: its display path) */
  | { code: 'shadowed'; by: string }
  /** Project commands run only in trusted folders */
  | { code: 'untrusted' }
  /** The file's name cannot be typed after `/` (letters, digits, `.`, `-` and `_` only) */
  | { code: 'name' }
  /** Larger than the limit (`limitKb`): it is not read, so it never fills the context (MSH-10-17) */
  | { code: 'tooLarge'; limitKb: number }
  /** Not text (holds NUL bytes): never sent to the model (MSH-10-17) */
  | { code: 'binary' };

export interface CommandFileInfo {
  /** Text after the slash */
  name: string;
  scope: CommandFileScope;
  origin: CommandFileOrigin;
  /** Absolute path */
  path: string;
  /** Path to show: relative to the project, or `~/.nexgile-opencode/commands/…` style for global ones */
  displayPath: string;
  description?: string;
  argumentHint?: string;
  /** Mode slug to switch to before the command runs */
  mode?: string;
  disableModelInvocation: boolean;
  model?: string;
  /** Copilot prompt files: the tools the prompt names */
  tools?: string[];
  /** Its `!` commands stay as written and do not run (`run-commands: false`): it was taken over from another tool, and nobody has read them yet (CLI-9) */
  isShellOff?: boolean;
  /** Set when the command is not used */
  unused?: CommandFileUnused;
}

export interface CommandFile extends CommandFileInfo {
  body: string;
}

export interface CommandDiscoveryOptions {
  /** The session's project folder; leave out for global commands only */
  projectRoot?: string | null;
  /** Defaults to the trusted-folders list */
  projectTrusted?: boolean;
  /** Defaults to `<config>/commands` */
  globalDir?: string;
}

interface CommandFolder {
  /** Relative to the project root (project) or absolute (global) */
  dir: string;
  origin: CommandFileOrigin;
  /** File name ending */
  ext: string;
}

export const PROJECT_COMMAND_FOLDERS: readonly CommandFolder[] = [
  { dir: join('.nexgile', 'commands'), origin: 'nexgile', ext: '.md' },
  { dir: join('.claude', 'commands'), origin: 'claude', ext: '.md' },
  { dir: join('.cursor', 'commands'), origin: 'cursor', ext: '.md' },
  { dir: join('.github', 'prompts'), origin: 'copilot', ext: '.prompt.md' },
];

export function globalCommandsDir(): string {
  return join(resolveConfigDir(), 'commands');
}

/** Folders a watcher should look at for a project (and the global folder) */
export function commandFolders(projectRoot: string | null | undefined, globalDir = globalCommandsDir()): string[] {
  return [...(projectRoot ? PROJECT_COMMAND_FOLDERS.map(folder => join(projectRoot, folder.dir)) : []), globalDir];
}

const MAX_DEPTH = 5;
/** Of a folder with its sub-folders; the others are not listed */
export const MAX_FILES_PER_FOLDER = 500;
/** A command file larger than this is listed as not used and never read (MSH-10-17) */
export const MAX_COMMAND_FILE_BYTES = 256 * 1024;
export const COMMAND_NAME_PATTERN = /^[a-z0-9][\w.-]*$/i;

/** Built-in names a command file never replaces */
const NEVER_REPLACED = new Set<string>([...EDITOR_COMMAND_IDS, ...BUILTIN_SLASH_COMMAND_NAMES]);
const PROMPT_NAMES = new Set<string>(PROMPT_COMMAND_IDS);

function statOrNull(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

/** Command files under `root` (following symlinks, at most 5 levels deep), shallow ones first */
function listCommandPaths(root: string, ext: string): string[] {
  const found: Array<{ path: string; depth: number }> = [];
  const seen = new Set<string>();
  const visit = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH || found.length >= MAX_FILES_PER_FOLDER) return;
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      return;
    }
    if (seen.has(real)) return;
    seen.add(real);
    let entries: string[];
    try {
      entries = readdirSync(dir).sort((a, b) => a.localeCompare(b));
    } catch {
      return;
    }
    const subdirs: string[] = [];
    for (const entry of entries) {
      if (entry.startsWith('.')) continue;
      const full = join(dir, entry);
      // stat follows symlinks: a linked file or folder counts like a real one
      const stat = statOrNull(full);
      if (!stat) continue;
      if (stat.isDirectory()) subdirs.push(full);
      else if (stat.isFile() && entry.toLowerCase().endsWith(ext)) found.push({ path: full, depth });
    }
    for (const sub of subdirs) visit(sub, depth + 1);
  };
  visit(root, 1);
  return found.sort((a, b) => a.depth - b.depth).map(entry => entry.path);
}

interface ParsedCommand {
  frontmatter: Record<string, unknown>;
  body: string;
}

const cache = new Map<string, { key: string; parsed: ParsedCommand | null }>();

function readCommand(path: string, isOutside?: (place: string) => boolean): ParsedCommand | null {
  const stat = statOrNull(path);
  if (!stat) return null;
  const key = `${stat.ino}:${stat.size}:${stat.mtimeMs}`;
  const hit = cache.get(path);
  if (hit && hit.key === key) return hit.parsed;
  const file = readPluginMarkdownFile(path, isOutside);
  const parsed = file ? { frontmatter: file.frontmatter, body: file.body } : null;
  cache.set(path, { key, parsed });
  return parsed;
}

function stringField(frontmatter: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = frontmatter[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number') return String(value);
  }
  return undefined;
}

function booleanField(frontmatter: Record<string, unknown>, key: string): boolean {
  const value = frontmatter[key];
  return value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');
}

function listField(frontmatter: Record<string, unknown>, key: string): string[] | undefined {
  const value = frontmatter[key];
  if (Array.isArray(value)) return value.map(String).map(v => v.trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return value.split(',').map(v => v.trim()).filter(Boolean);
  return undefined;
}

function commandName(path: string, ext: string): string {
  const file = basename(path);
  return file.slice(0, file.length - ext.length);
}

function toDisplay(path: string, base: string, prefix: string): string {
  const rel = relative(base, path);
  return `${prefix}${sep === '/' ? rel : rel.split(sep).join('/')}`;
}

function loadFolder(root: string, folder: CommandFolder, scope: CommandFileScope, display: (path: string) => string): CommandFile[] {
  const dir = scope === 'project' ? join(root, folder.dir) : root;
  const files: CommandFile[] = [];
  // On their own computer a person may link a folder of commands from elsewhere. In the cloud a command of an agent would make the link, to a file that it cannot read
  const isOutside = scope === 'project' && isSandboxForced() ? placeOutsideProject(root) : undefined;
  for (const path of listCommandPaths(dir, folder.ext)) {
    const name = commandName(path, folder.ext);
    // Listed (MSH-11) so Settings can say why it is not used, but `/name` never reaches it
    const badName = !COMMAND_NAME_PATTERN.test(name);
    const base = { name, scope, origin: folder.origin, path, displayPath: display(path), disableModelInvocation: false, body: '' };
    // Too large to send, or not text: listed with the reason (Settings and the / menu), never read into a message
    const size = statOrNull(path)?.size ?? 0;
    if (size > MAX_COMMAND_FILE_BYTES) {
      files.push({ ...base, unused: { code: 'tooLarge', limitKb: MAX_COMMAND_FILE_BYTES / 1024 } });
      continue;
    }
    const parsed = readCommand(path, isOutside);
    if (!parsed) continue;
    if (parsed.body.includes('\u0000')) {
      files.push({ ...base, unused: { code: 'binary' } });
      continue;
    }
    const fm = parsed.frontmatter;
    const description = stringField(fm, 'description');
    const argumentHint = stringField(fm, 'argument-hint', 'argumentHint', 'argument_hint');
    const mode = stringField(fm, 'mode');
    const model = stringField(fm, 'model');
    const tools = folder.origin === 'copilot' ? listField(fm, 'tools') : listField(fm, 'allowed-tools');
    files.push({
      name,
      scope,
      origin: folder.origin,
      path,
      displayPath: display(path),
      ...(description ? { description } : {}),
      ...(argumentHint ? { argumentHint } : {}),
      ...(mode ? { mode } : {}),
      disableModelInvocation: booleanField(fm, 'disable-model-invocation'),
      ...(model ? { model } : {}),
      ...(tools && tools.length > 0 ? { tools } : {}),
      ...(isShellSwitchedOff(fm) ? { isShellOff: true } : {}),
      body: parsed.body,
      ...(badName ? { unused: { code: 'name' } as const } : {}),
    });
  }
  return files;
}

/** How many command files a folder of commands has, up to {@link MAX_FILES_PER_FOLDER} */
export function countCommandFiles(folder: string): number {
  return listCommandPaths(folder, '.md').length;
}

/**
 * Every command file a session can see, in precedence order, each marked with why it is not used
 * when another one (or a built-in command) takes its name.
 */
export function discoverCommandFiles(options: CommandDiscoveryOptions = {}): CommandFile[] {
  const projectRoot = options.projectRoot ?? null;
  const globalDir = options.globalDir ?? globalCommandsDir();
  const trusted = projectRoot ? (options.projectTrusted ?? isFolderTrusted(projectRoot)) : false;
  const all: CommandFile[] = [];
  if (projectRoot) {
    for (const folder of PROJECT_COMMAND_FOLDERS) {
      const files = loadFolder(projectRoot, folder, 'project', path => toDisplay(path, projectRoot, ''));
      for (const file of files) {
        if (!trusted && !file.unused) file.unused = { code: 'untrusted' };
        all.push(file);
      }
    }
  }
  all.push(...loadFolder(globalDir, { dir: '', origin: 'nexgile', ext: '.md' }, 'global', path => toDisplay(path, globalDir, '~/.nexgile-opencode/commands/')));

  const taken = new Map<string, CommandFile>();
  for (const file of all) {
    if (file.unused) continue;
    const key = file.name.toLowerCase();
    if (NEVER_REPLACED.has(key)) {
      file.unused = { code: 'reserved', by: key };
      continue;
    }
    if (PROMPT_NAMES.has(key) && file.scope === 'project') {
      file.unused = { code: 'builtin', by: key };
      continue;
    }
    const first = taken.get(key);
    if (first) {
      file.unused = { code: 'shadowed', by: first.displayPath };
      continue;
    }
    taken.set(key, file);
  }
  return all;
}

/** The command file `/name` runs, or undefined */
export function findCommandFile(files: readonly CommandFile[], name: string): CommandFile | undefined {
  const key = name.trim().replace(/^\//, '').toLowerCase();
  return files.find(file => !file.unused && file.name.toLowerCase() === key);
}

/** Without the body (what the `/` menu and listings need) */
export function commandFileInfo(file: CommandFile): CommandFileInfo {
  const { body: _body, ...info } = file;
  return info;
}

// ---------------------------------------------------------------------------
// Expansion
// ---------------------------------------------------------------------------

export interface ExpandedCommand {
  /** The body with its arguments and variables filled in; its `!` commands as written */
  prompt: string;
  /** The `` !`cmd` `` and ```` ```! ```` commands, in order (SKL-07 runs them before the agent reads the text) */
  shellCommands: string[];
}

/**
 * A command file's message with its `!` commands taken out (SKL-07): `message` holds each as a
 * placeholder, and the host either runs them and puts their output there, or puts them back as
 * written (`buildCommandFileMessage`) while running commands is off.
 */
export interface CommandShellPlan {
  /** The message with placeholders where the commands stand */
  message: string;
  masked: MaskedSkillText;
  /** The body the commands were found in (for putting them back as written) */
  raw: string;
  source: SkillShellSource;
}

/** Copilot prompt file variables: `${input:name}`, `${input:name:placeholder}`, workspace and editor ones */
function expandCopilotVariables(body: string, args: string, projectRoot: string | null): { text: string; usedArgs: boolean } {
  const { named, positional } = parseNamedArguments(args);
  const inputs: string[] = [];
  body.replace(/\$\{input:([\w-]+)(?::[^}]*)?\}/g, (_, name: string) => {
    if (!inputs.includes(name)) inputs.push(name);
    return '';
  });
  const values = new Map<string, string>();
  let next = 0;
  for (const name of inputs) {
    if (named[name] !== undefined) values.set(name, named[name]!);
    else if (next < positional.length) values.set(name, positional[next++]!);
  }
  // Positional values left over (or all of them when there are no inputs) go to $ARGUMENTS
  const text = body
    .replace(/\$\{input:([\w-]+)(?::([^}]*))?\}/g, (_, name: string, placeholder?: string) =>
      values.get(name) ?? `<${name} not given${placeholder ? `: ${placeholder}` : ''}; ask the user>`)
    .replace(/\$\{workspaceFolder\}/g, projectRoot ?? '')
    .replace(/\$\{workspaceFolderBasename\}/g, projectRoot ? basename(projectRoot) : '')
    .replace(/\$\{(?:selection|selectedText|file|fileBasename|fileDirname|fileBasenameNoExtension)\}/g, '');
  return { text, usedArgs: inputs.length > 0 };
}

/** Fill a body (its commands already taken out) with the arguments typed after the command */
function fillCommandArguments(file: Pick<CommandFile, 'origin'>, body: string, args: string, projectRoot: string | null): string {
  let text = body;
  let copilotUsedArgs = false;
  if (file.origin === 'copilot') {
    const expanded = expandCopilotVariables(text, args, projectRoot);
    text = expanded.text;
    copilotUsedArgs = expanded.usedArgs;
  }
  return copilotUsedArgs && !/\$ARGUMENTS\b|\$[1-9]\b/.test(text) ? text : expandCommandArguments(text, args);
}

/**
 * Fill a command file's body with the arguments typed after it. Its `!` commands are found first
 * and left as written, so no argument ever becomes part of one (SKL-07).
 */
export function expandCommandFile(file: Pick<CommandFile, 'body' | 'origin' | 'isShellOff'>, args: string, ctx: { projectRoot?: string | null } = {}): ExpandedCommand {
  const masked = file.isShellOff ? undefined : maskShellCommands(file.body);
  const body = masked ? masked.text : file.body;
  const filled = fillCommandArguments(file, body, args, ctx.projectRoot ?? null);
  if (!masked) return { prompt: filled, shellCommands: [] };
  return {
    prompt: unmaskAsWritten(masked, file.body, filled),
    shellCommands: [...new Set(masked.spans.map(span => span.command))],
  };
}

const ORIGIN_LABELS: Record<CommandFileOrigin, string> = {
  nexgile: 'command file',
  claude: 'Claude Code command',
  cursor: 'Cursor command',
  copilot: 'Copilot prompt file',
};

/** Where a command file's commands come from: a folder's file needs a trusted folder and approval (SKL-07) */
export function commandShellSource(file: Pick<CommandFile, 'name' | 'scope'>): SkillShellSource {
  return { kind: 'command', name: file.name, repository: file.scope !== 'global' };
}

/**
 * The message the model gets when a command file runs, with its `!` commands as placeholders
 * (`plan`) when it has any. `message` is the same text with the commands as written.
 */
export function planCommandFileMessage(file: CommandFile, args: string, ctx: { projectRoot?: string | null } = {}): { message: string; plan?: CommandShellPlan } {
  const masked = file.isShellOff ? undefined : maskShellCommands(file.body);
  const body = fillCommandArguments(file, masked ? masked.text : file.body, args, ctx.projectRoot ?? null);
  const where = file.scope === 'global' ? `global ${ORIGIN_LABELS[file.origin]} ${file.displayPath}` : `${ORIGIN_LABELS[file.origin]} ${file.displayPath}`;
  const lines = [`The user ran the /${file.name} command (${where}). Follow its instructions:`, '', body];
  if (file.tools && file.tools.length > 0) lines.push('', `The command is meant to use these tools: ${file.tools.join(', ')}.`);
  const text = lines.join('\n');
  if (!masked) return { message: text };
  return {
    message: unmaskAsWritten(masked, file.body, text),
    plan: { message: text, masked, raw: file.body, source: commandShellSource(file) },
  };
}

/**
 * The message the model gets when a command file runs, its `!` commands as written. The host
 * runs them with `planCommandFileMessage` and the agent's `expandCommandShell` (SKL-07).
 */
export function buildCommandFileMessage(file: CommandFile, args: string, ctx: { projectRoot?: string | null } = {}): string {
  return planCommandFileMessage(file, args, ctx).message;
}

// ---------------------------------------------------------------------------
// Settings → Slash Commands (MSH-11): create and delete command files
// ---------------------------------------------------------------------------

export interface CreateCommandFileRequest extends NewCommandFields {
  /** As typed: the file is named `commandFileName(name)` */
  name: string;
  scope: CommandFileScope;
  /** The session's folder; required for a folder command */
  projectRoot?: string | null;
  /** Defaults to `<config>/commands` */
  globalDir?: string;
  /** The agents of the folder and of the user: one of them answers `/name` before a command does */
  agentIds?: readonly string[];
}

export type CreateCommandFileResult =
  | { ok: true; name: string; path: string }
  | { ok: false; error: CommandNameError | { code: 'noFolder' } };

/**
 * Write a new command file: `<folder>/.nexgile/commands/<name>.md` or `<config>/commands/<name>.md`,
 * refusing the names `/name` would never reach and a file that is already there (never overwritten).
 */
export function createCommandFile(request: CreateCommandFileRequest): CreateCommandFileResult {
  const scope: CommandFileScope = request.scope === 'project' ? 'project' : 'global';
  const projectRoot = request.projectRoot ?? null;
  if (scope === 'project' && !projectRoot) return { ok: false, error: { code: 'noFolder' } };
  const name = commandFileName(request.name ?? '');
  const dir = scope === 'project' ? join(projectRoot!, '.nexgile', 'commands') : (request.globalDir ?? globalCommandsDir());
  const existing = discoverCommandFiles({ projectRoot: scope === 'project' ? projectRoot : null, projectTrusted: true, globalDir: request.globalDir });
  const error = validateNewCommandName(name, scope, existing, request.agentIds);
  if (error) return { ok: false, error };
  const path = join(dir, `${name}.md`);
  // A file in a sub-folder or with other casing is not listed under that name: check the file too
  if (existsSync(path)) return { ok: false, error: { code: 'exists', name } };
  mkdirSync(dir, { recursive: true });
  writeFileSync(path, buildCommandFileTemplate(request), { encoding: 'utf8', flag: 'wx' });
  return { ok: true, name, path };
}

export interface DeleteCommandFileRequest {
  /** The file's path, as listed */
  path: string;
  projectRoot?: string | null;
  globalDir?: string;
}

export type DeleteCommandFileResult = { ok: true } | { ok: false; error: 'notFound' | 'readOnly' };

/**
 * Delete a command file listed for this folder. Only `.nexgile` command files (the folder's or the
 * global ones) are deleted; another tool's file is read in place and never deleted from here.
 */
export function deleteCommandFile(request: DeleteCommandFileRequest): DeleteCommandFileResult {
  const target = resolve(request.path ?? '');
  const files = discoverCommandFiles({ projectRoot: request.projectRoot ?? null, projectTrusted: true, globalDir: request.globalDir });
  const file = files.find(candidate => resolve(candidate.path) === target);
  if (!file) return { ok: false, error: 'notFound' };
  if (file.origin !== 'nexgile') return { ok: false, error: 'readOnly' };
  try {
    unlinkSync(file.path);
  } catch {
    return { ok: false, error: 'notFound' };
  }
  cache.delete(file.path);
  return { ok: true };
}
