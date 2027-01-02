/**
 * A home folder of another computer (CLI-9). A cloud workspace cannot read a person's computer, so the desktop app, the terminal program or the browser picks out
 * the files that are setup, takes the keys out of them, and sends the rest: the look and the taking over then work as they do on the computer itself.
 *
 * Browser-safe. What is not setup (chats, caches, sign-ins) is never read; of a file that may not go along only the name does.
 */
import { REDACTED_VALUE, isSensitiveKeyName, redactSecretsInText } from '@nexgile/redaction';
import { parse as parseToml, stringify as stringifyToml } from 'smol-toml';
import { stripJsonComments } from '../keybindings/format.ts';
import type { ImportTool } from '../slash-commands/editor-commands.ts';
import { convertSource, serversIn } from './convert-sources.ts';
import { MEMORY_OF_FOLDERS, MEMORY_SOURCES, OTHER_PLACES, OUR_FOLDER, READ_IN_PLACE_AT_HOME, TOOL_DATA, TOOL_FOLDERS, USER_SETTINGS, USER_SOURCES } from './sources.ts';
import { SETUP_FILE_BYTES, SETUP_HOME_BYTES, SETUP_HOME_FILES, type SetupHomeFile, type SetupNote } from './types.ts';

export type SentNotes = ReadonlyMap<string, SetupNote>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The repository that the setup is for, on that computer: its folder, or only its name */
export interface RepositoryThere { folder?: string; name?: string }
const folderName = (path: string): string => path.replace(/[^A-Za-z0-9]/g, '-');
/** A folder of Windows is written as `C:\shop`, `C:/shop` and `c:/shop`, and is one folder */
const sameFolder = (path: string): string => (/^[A-Za-z]:[\\/]/.test(path) ? path.replace(/\\/g, '/').replace(/(?<=[^:])\/+$/, '').toLowerCase() : path);
export const isRepositoryFolder = (folder: string, there: RepositoryThere): boolean =>
  (there.folder !== undefined ? sameFolder(folder) === sameFolder(there.folder) : there.name !== undefined && folder.replace(/\\/g, '/').split('/').at(-1) === there.name);
/** `-home-ada-shop`: the name that one tool gives to the memory of a folder */
export const isMemoryOfRepository = (name: string, there: RepositoryThere): boolean =>
  (there.folder !== undefined ? name === folderName(there.folder) || (/^[A-Za-z]:/.test(there.folder) && name.toLowerCase() === folderName(there.folder).toLowerCase()) : there.name !== undefined && name.endsWith(`-${folderName(there.name)}`));

/** Folders whose files are all wanted (a skill has pictures and scripts, a hook names its script) */
const WHOLE = [...USER_SOURCES.skills.map(row => row.path), ...READ_IN_PLACE_AT_HOME.skills, `${OUR_FOLDER}/skills`, ...['.claude', '.cursor', '.codex', '.copilot', '.gemini'].map(folder => `${folder}/hooks`)];
const WITH_ENDING: ReadonlyArray<{ path: string; ending: string }> = [
  ...USER_SOURCES.rules.filter(row => row.kind === 'directory').map(row => ({ path: row.path, ending: row.extension ?? '' })),
  ...USER_SOURCES.commands.map(row => ({ path: row.path, ending: row.suffix ?? '.md' })),
  ...USER_SOURCES.agents.flatMap(row => (row.suffix ? [row.suffix] : row.extensions ?? ['.md']).map(ending => ({ path: row.path, ending }))),
  ...USER_SETTINGS.filter(row => row.suffix).map(row => ({ path: row.path, ending: row.suffix! })),
  ...MEMORY_SOURCES.filter(row => !row.path.includes('{')).map(row => ({ path: row.path, ending: '.md' })),
  ...['steering', 'commands'].map(folder => ({ path: `${OUR_FOLDER}/${folder}`, ending: '.md' })),
  ...['.md', '.json'].map(ending => ({ path: `${OUR_FOLDER}/agents`, ending })),
];
const FILES = new Set([
  ...USER_SOURCES.rules.filter(row => row.kind === 'file').map(row => row.path), ...USER_SOURCES.mcp.map(row => row.path), ...USER_SETTINGS.filter(row => !row.suffix).map(row => row.path),
  ...['AGENTS.md', 'mcp.json', 'hooks.json', 'keybindings.json', 'preferences.json', 'permissions.json'].map(name => `${OUR_FOLDER}/${name}`),
]);
const MEMORY = new RegExp(`^${MEMORY_OF_FOLDERS.path.replace(/\./g, '\\.')}/([^/]+)/${MEMORY_OF_FOLDERS.memory}/.+\\.md$`);
const DATA = TOOL_DATA.map(name => new RegExp(`^${name.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`));

/**
 * Whether a file of a home folder (`.claude/commands/fix.md`) is setup: `text` when it goes along, `name` when only its name does (so that the look can say why
 * it was left out), `null` when it is nothing that a person set up.
 */
export function homeFileKind(path: string): 'text' | 'name' | null {
  if (path.length > 1000 || path.split('/').some(part => part === '' || part === '.' || part === '..' || part === '.git' || part === 'node_modules' || part === '.DS_Store') || /[\\\0]/.test(path)) return null;
  if (FILES.has(path) || WHOLE.some(folder => path.startsWith(`${folder}/`))) return 'text';
  if (WITH_ENDING.some(row => path.startsWith(`${row.path}/`) && path.toLowerCase().endsWith(row.ending)) || MEMORY.test(path)) return 'text';
  if (OTHER_PLACES.some(row => path === row.path)) return 'name';
  const own = TOOL_FOLDERS.find(folder => path.startsWith(`${folder.path}/`));
  if (!own) return null;
  const [first = '', ...rest] = path.slice(own.path.length + 1).split('/');
  if (DATA.some(name => name.test(first.toLowerCase()))) return null;
  // A script or a text that lies beside the settings, or in a folder there, may belong to a hook, to an agent or to the instructions
  if (rest.length <= 1 && /\.(?:md|sh|bash|zsh|py|js|mjs|cjs|ts|ps1)$/i.test(rest[0] ?? first)) return 'text';
  return 'name';
}

/**
 * A folder that the look names as a whole (`.claude/plugins`), for a file in it that goes along by name only. One such file says that the folder is there; the
 * plugins of a person can be ten thousand files.
 */
export const namedFolderOf = (path: string): string | null => (homeFileKind(path) === 'name' ? OTHER_PLACES.find(row => path.startsWith(`${row.path}/`))?.path ?? null : null);

/** The path from the home folder, for a folder that a person picked in the browser: `.claude/…`, `opencode/…` (it lies in `.config`), `ada/.claude/…` */
export function homePathOf(picked: string): string {
  const parts = picked.replace(/\\/g, '/').split('/').filter(Boolean);
  const isTop = (name: string | undefined): boolean => name !== undefined && (TOOL_FOLDERS.some(folder => folder.path.split('/')[0] === name) || ['.agents', '.claude.json', OUR_FOLDER].includes(name));
  if (parts[0] === 'opencode') return ['.config', ...parts].join('/');
  return (isTop(parts[0]) ? parts : isTop(parts[1]) ? parts.slice(1) : parts).join('/');
}

/** A file as it is sent: without keys, or only its name with the reason. What belongs to another folder than `there` does not go along. */
export function homeFile(path: string, bytes: Uint8Array, there: RepositoryThere = {}): SetupHomeFile {
  const memory = MEMORY.exec(path)?.[1];
  if (memory !== undefined && !isMemoryOfRepository(memory, there)) return { path, left: 'otherFolder' };
  if (homeFileKind(path) !== 'text') return { path, size: bytes.length, left: OTHER_PLACES.some(row => row.path === path && row.note === 'signIn') ? 'signIn' : 'unknown' };
  if (bytes.length > SETUP_FILE_BYTES) return { path, size: bytes.length, left: 'tooBig' };
  if (bytes.includes(0)) return { path, data: toBase64(bytes) };
  let text: string;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return { path, data: toBase64(bytes) }; }
  const isSettings = FILES.has(path) && /\.(?:jsonc?|toml)$/.test(path) || USER_SETTINGS.some(row => row.suffix && row.path !== '.codex/rules' && path.startsWith(`${row.path}/`) && path.endsWith(row.suffix));
  if (isSettings) {
    try { return { path, text: withoutKeys(path, text, there) }; } catch { return { path, left: 'broken' }; }
  }
  return redactSecretsInText(text) === text ? { path, text } : { path, left: 'keyInside' };
}

function toBase64(bytes: Uint8Array): string {
  let out = '';
  for (let at = 0; at < bytes.length; at += 0x8000) out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(out);
}

/** A settings file whose keys are gone. The servers keep the names of theirs, so that the page can ask for them. */
function withoutKeys(path: string, text: string, there: RepositoryThere): string {
  const isToml = path.endsWith('.toml');
  const raw: unknown = isToml ? parseToml(text) : text.trim() ? JSON.parse(stripJsonComments(text)) : {};
  if (!isRecord(raw)) return JSON.stringify(clean(raw));
  const row = USER_SOURCES.mcp.find(source => source.path === path);
  const tool: ImportTool = row?.tool ?? 'claude';
  let data: Record<string, unknown> = raw;
  if (path === '.claude.json') {
    // What the tool keeps for itself in this file (accounts, counters, chats) stays there
    data = {
      ...(isRecord(raw.mcpServers) ? { mcpServers: raw.mcpServers } : {}),
      projects: Object.fromEntries(Object.entries(isRecord(raw.projects) ? raw.projects : {}).flatMap(([folder, value]) => (isRecord(value) && isRecord(value.mcpServers) && Object.keys(value.mcpServers).length ? [[folder, { mcpServers: isRepositoryFolder(folder, there) ? value.mcpServers : Object.fromEntries(Object.keys(value.mcpServers).map(name => [name, {}])) }]] : []))),
    };
  }
  if (isRecord(raw.locations)) data = { ...raw, locations: Object.fromEntries(Object.entries(raw.locations).map(([folder, value]) => [folder, isRepositoryFolder(folder, there) ? value : {}])) };
  if (path === `${OUR_FOLDER}/preferences.json`) data = typeof raw.notes === 'string' ? { notes: raw.notes } : {};
  const servers = serversIn(row?.format, data);
  const names = new Map(Object.entries(servers).map(([name, value]) => [value, named(tool, name, value)]));
  for (const project of Object.values(isRecord(data.projects) ? data.projects : {})) if (isRecord(project) && isRecord(project.mcpServers)) for (const [name, value] of Object.entries(project.mcpServers)) names.set(value, named(tool, name, value));
  const cleaned = clean(data, names) as Record<string, unknown>;
  return isToml ? stringifyToml(cleaned) : JSON.stringify(cleaned, null, 2);
}

/** A server with `${NAME}` where its keys were */
function named(tool: ImportTool, name: string, value: unknown): unknown {
  const { entry, secrets } = convertSource(tool, name, value);
  if (!entry || !isRecord(value)) return clean(value);
  const reference = (key: string): string => `\${${key.replace(/[^\w.-]/g, '_')}}`;
  const back = (text: string): string => text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => reference(key));
  const at = (place: 'env' | 'headers'): Record<string, string> => Object.fromEntries([
    ...Object.entries((entry[place] as Record<string, string> | undefined) ?? {}), ...secrets.filter(secret => secret.place === place).map(secret => [secret.name, reference(secret.name)] as [string, string]),
  ]);
  const env = at('env');
  const headers = at('headers');
  const kept = Object.fromEntries(Object.entries(value).filter(([key]) => ['cwd', 'trust', 'alwaysAllow', 'autoApprove', 'enabled_tools', 'includeTools', 'tools', 'disabled_tools', 'excludeTools', 'disabledTools', 'timeout', 'tool_timeout_sec'].includes(key)));
  return {
    ...clean(kept) as Record<string, unknown>,
    ...(entry.command !== undefined ? { command: back(entry.command as string), args: ((entry.args as string[] | undefined) ?? []).map(back) } : { type: entry.type, url: back(entry.url as string) }),
    ...(Object.keys(env).length ? { env } : {}),
    ...(Object.keys(headers).length ? { headers } : {}),
  };
}

/** Any other value: what has the name of a key, or looks like one, is left out */
function clean(value: unknown, instead: ReadonlyMap<unknown, unknown> = new Map(), key = ''): unknown {
  if (instead.has(value)) return instead.get(value);
  if (typeof value === 'string') return isSensitiveKeyName(key) && !/^(?:keybinds|keymap|bindings|hotkey|key|keys)$/i.test(key) && !/^[a-z]+(?:[-_][a-z]+)*$/i.test(value) ? REDACTED_VALUE : redactSecretsInText(value);
  if (Array.isArray(value)) return value.map(entry => clean(entry, instead, key));
  if (!isRecord(value)) return value;
  // Names of keys of the keyboard and of actions hold no secret
  if (/^(?:keybinds|keymap|bindings)$/i.test(key)) return value;
  // Variables: their names tell enough
  if (key === 'env') return Object.fromEntries(Object.keys(value).map(name => [name, '']));
  return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, clean(entry, instead, name)]));
}

/** The files that fit: too many or too much are named only */
export function withinLimits(files: readonly SetupHomeFile[]): SetupHomeFile[] {
  let room = SETUP_HOME_BYTES;
  return files.slice(0, SETUP_HOME_FILES).map(file => {
    const size = file.data !== undefined ? Math.ceil(file.data.length * 0.75) : new TextEncoder().encode(file.text ?? '').length;
    if (size <= room) { room -= size; return file; }
    return { path: file.path, size, left: 'tooBig' };
  });
}
