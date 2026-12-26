/**
 * Names of new command files (MSH-11, Settings → Slash Commands): which names a command file
 * cannot take, how a typed name becomes the file's name, and the new file's content.
 *
 * Ported from the Coding Agent (`packages/types/src/slash-commands.ts` `reservedCommandName`,
 * `CreateSlashCommandDialog.tsx` `validateCommandName`, the host's `createCommand`).
 *
 * Pure: safe to import in the renderer.
 */

import { BUILTIN_SLASH_COMMAND_NAMES, EDITOR_COMMAND_IDS } from './editor-commands.ts';
import { PROMPT_COMMAND_IDS } from './prompt-commands.ts';
import { plainLetters } from '../utils/slug.ts';

export type CommandFileLocation = 'project' | 'global';

/**
 * The app's own commands. The composer answers each before any command file of the same name
 * is looked for, so a file named after one never runs, in either folder: the Coding Agent's
 * editor commands (`/btw`, `/context`, `/compact`, `/memory`, `/goal`, `/import`, `/spec`,
 * `/migrate-to-skills`) and OpenCode's `/schedule`, `/workflow-run`, sub-agent commands and
 * `/computer-use` (a prompt command no file may replace, since it turns computer use on).
 */
export const EDITOR_SLASH_COMMANDS: readonly string[] = [...EDITOR_COMMAND_IDS, ...BUILTIN_SLASH_COMMAND_NAMES];

/**
 * The built-in prompt commands (`/init`, `/review`, `/security-review`, `/create-skill`, `/batch`). A
 * folder's `.nexgile/commands/` cannot replace one, as it arrives with whatever repository was
 * cloned; a global file can, as the user put it there.
 */
export const BUILT_IN_PROMPT_COMMANDS: readonly string[] = PROMPT_COMMAND_IDS;

/**
 * Why a command file called `name` in `location` would never run: `"editor"` for one of the
 * app's own commands, `"built-in"` for a built-in prompt a folder file cannot replace.
 * Undefined when it would run.
 */
export function reservedCommandName(name: string, location: CommandFileLocation): 'editor' | 'built-in' | undefined {
  const key = name.trim().replace(/^\//, '').toLowerCase();
  if (EDITOR_SLASH_COMMANDS.includes(key)) return 'editor';
  if (location === 'project' && BUILT_IN_PROMPT_COMMANDS.includes(key)) return 'built-in';
  return undefined;
}

/**
 * True for a name Windows keeps for a device (`con`, `nul`, `com1`), with or without an extension: a repository
 * that holds such a file cannot be checked out there.
 */
export function isWindowsDeviceName(name: string): boolean {
  return /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i.test(name.trim());
}

/** What the name box keeps of a keystroke: lower case, a letter without its accent, a space becomes a dash, only `a-z 0-9 _ -`. */
export function normalizeCommandNameInput(value: string): string {
  return plainLetters(value).replace(/\s/g, '-').replace(/[^a-z0-9_-]/g, '');
}

/**
 * The name as the file will be called (without `.md`): a leading slash and `.md` go, the rest
 * as `normalizeCommandNameInput`, runs of dashes become one and dashes at either end go.
 */
export function commandFileName(name: string): string {
  let clean = name.trim().replace(/^\/+/, '');
  if (clean.toLowerCase().endsWith('.md')) clean = clean.slice(0, -3);
  return plainLetters(clean)
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export const COMMAND_NAME_MAX_LENGTH = 64;

export type CommandNameError =
  | { code: 'required' }
  | { code: 'tooLong' }
  | { code: 'invalid' }
  /** One of the app's own commands (`EDITOR_SLASH_COMMANDS`) */
  | { code: 'reserved'; name: string }
  /** A built-in prompt command, which only a global file may replace */
  | { code: 'builtIn'; name: string }
  /** A command file of that name is already in the chosen folder */
  | { code: 'exists'; name: string }
  /** An agent of that name answers `/name` first, so the command would never run */
  | { code: 'agent'; name: string }
  /** A name Windows keeps for a device (`isWindowsDeviceName`) */
  | { code: 'device'; name: string };

/** A command file already listed, for the "already exists" check */
export interface ExistingCommandFile {
  name: string;
  scope: CommandFileLocation;
  /** Only `.nexgile` files count: another tool's file is read in place and never written */
  origin: string;
}

/**
 * Check a name typed in the Add Slash Command dialog: required, at most 64 characters, letters,
 * digits, `-` and `_` with at least one letter or digit, not a name `/name` would never reach (the
 * app's own commands, and `agentIds`: an agent answers before a command), not a device of Windows,
 * and not one a command file in the chosen folder already has.
 */
export function validateNewCommandName(
  name: string,
  location: CommandFileLocation,
  existing: readonly ExistingCommandFile[] = [],
  agentIds: readonly string[] = [],
): CommandNameError | null {
  if (!name.trim()) return { code: 'required' };
  if (name.length > COMMAND_NAME_MAX_LENGTH) return { code: 'tooLong' };
  if (!/^[a-zA-Z0-9_-]+$/.test(name) || !/[a-zA-Z0-9]/.test(name)) return { code: 'invalid' };
  const fileName = commandFileName(name);
  const reserved = reservedCommandName(fileName, location);
  if (reserved === 'editor') return { code: 'reserved', name: fileName };
  if (reserved === 'built-in') return { code: 'builtIn', name: fileName };
  if (isWindowsDeviceName(fileName)) return { code: 'device', name: fileName };
  const taken = existing.some(file => file.scope === location && file.origin === 'nexgile' && file.name.toLowerCase() === fileName);
  if (taken) return { code: 'exists', name: fileName };
  if (agentIds.includes(fileName)) return { code: 'agent', name: fileName };
  return null;
}

/** The optional fields of the Add Slash Command dialog, written as the new file's front matter */
export interface NewCommandFields {
  description?: string;
  argumentHint?: string;
  /** Mode slug to switch to before the command runs */
  mode?: string;
}

/** The Coding Agent's template (`command_template_content`) */
export const DEFAULT_COMMAND_DESCRIPTION = 'Brief description of what this command does';
export const DEFAULT_COMMAND_BODY = 'This is a new slash command. Edit this file to customize the command behavior.';

/** A front-matter value on one line, double-quoted (JSON strings are valid YAML) */
function yamlString(value: string): string {
  return JSON.stringify(value.replace(/\s+/g, ' ').trim());
}

/** The content of a new command file */
export function buildCommandFileTemplate(fields: NewCommandFields = {}): string {
  const description = fields.description?.trim() || DEFAULT_COMMAND_DESCRIPTION;
  const lines = ['---', `description: ${yamlString(description)}`];
  if (fields.argumentHint?.trim()) lines.push(`argument-hint: ${yamlString(fields.argumentHint)}`);
  if (fields.mode?.trim()) lines.push(`mode: ${yamlString(fields.mode)}`);
  lines.push('---', '', DEFAULT_COMMAND_BODY, '');
  return lines.join('\n');
}

/** Settings → Slash Commands: what the page lists (from `plugins:commandsList`) */
export interface SlashCommandsSettingsView {
  /** The session's folder whose `.nexgile/commands` the Folder section lists, or null */
  folder: string | null;
  folderTrusted: boolean;
  /** Every command file of the folder and the global folder, in precedence order, with why it is unused */
  files: import('./commands.ts').CommandFileInfo[];
  /** "Enable model-initiated slash commands" */
  runSlashCommand: boolean;
}
