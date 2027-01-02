/**
 * Where a path leads. What is judged and what is opened must be the same file, however its path is written: with `..` in it, as a `file:` address, with a space before
 * it, through a link. A rule that reads a path in its own way looks at another file than the tool opens.
 */
import { existsSync, lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `\\server\share`: whoever only looks whether something is there signs in at that server, so nobody looks before a person was asked. */
export const isNetworkPath = (path: string, platform: NodeJS.Platform = process.platform): boolean => platform === 'win32' && /^[\\/]{2}[^\\/?.][^\\/]*[\\/]+[^\\/]/.test(path);

/**
 * `path` with its links followed, also a link to something that is not there (yet) and a path below one: whoever writes there makes the file where the link leads. Of a
 * path that is not there, the nearest folder that is.
 */
export const realPlace = (path: string): string => (isNetworkPath(path) ? path : followed(path, realpathSync.native));

/** The same, also of a path on another computer, and with `realPath` for what is there. */
export function followed(path: string, realPath: (path: string) => string, depth = 0): string {
  try {
    return realPath(path);
  } catch {
    // Not there, or a link to something that is not there
  }
  if (depth < 40) {
    try {
      if (lstatSync(path).isSymbolicLink()) return followed(resolve(dirname(path), readlinkSync(path)), realPath, depth + 1);
    } catch {
      // Not there at all: its folder decides
    }
  }
  const parent = dirname(path);
  return parent === path || depth >= 40 ? path : join(followed(parent, realPath, depth + 1), basename(path));
}

const isText = (value: unknown): value is string => typeof value === 'string';
/** `..` in it, or a beginning that a rule could take for an option, a variable or an address, or `C:x`, which Windows opens from where it stands on that drive: what it stands for is judged, not what it looks like. */
const UNUSUAL = /(?:^|[\\/])\.\.(?:[\\/]|$)|^[-$]|^~[^\\/]|^[a-z][a-z0-9+.-]*:[\\/]{2}|^[a-z]:(?![\\/])/i;
const UNUSUAL_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;

/** `/x` on Windows is on the drive that a program stands on, which need not be the drive of the folder that it works in. */
const isWithoutDrive = (path: string, platform: NodeJS.Platform): boolean => platform === 'win32' && /^[\\/](?![\\/])/.test(path);

/** The other ways to write a name that a tool tries when there is nothing under the first one (Pi's `readCandidates`, and Claude's NFC). */
function otherSpellings(path: string): string[] {
  const names = [path, path.replace(UNUSUAL_SPACES, ' ')].flatMap((one) => {
    const decomposed = one.normalize('NFD');
    return [one, one.normalize('NFC'), one.replace(/ (AM|PM)\./gi, '\u202F$1.'), decomposed, one.replace(/'/g, '\u2019'), decomposed.replace(/'/g, '\u2019')];
  });
  return [...new Set(names)].filter((one) => one !== path);
}

/** Windows' other ways to write `C:\x`: Git Bash's and WSL's (`/c/x`, `/mnt/c/x`), and the long form (`\\?\C:\x`). */
function withDrive(path: string): string {
  const long = /^[\\/]{2}[?.][\\/](?:UNC[\\/](.*)|([a-z]:.*))$/is.exec(path);
  if (long) return long[2] ?? `\\\\${long[1]}`;
  const drive = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/is.exec(path);
  return drive ? `${drive[1]!.toUpperCase()}:\\${(drive[2] ?? '').replace(/\//g, '\\')}` : path;
}

/** What a file tool takes off `raw` before it opens the path: spaces, a `file:` address, `~`. Null: an address that no tool opens. */
function written(raw: string, platform: NodeJS.Platform): { path: string; isAddress: boolean } | null {
  let path = raw.trim();
  const isAddress = /^file:\/\//i.test(path);
  try {
    if (isAddress) path = fileURLToPath(path, { windows: platform === 'win32' });
  } catch {
    return null;
  }
  return { path: platform === 'win32' ? withDrive(path) : path, isAddress };
}

/** The absolute path that a file tool opens for `raw`. `isThere`: the tool wants something that is there, and then tries other spellings of its name. */
export function openedPath(raw: string, base: string, isThere = false, platform: NodeJS.Platform = process.platform): string {
  const api = platform === 'win32' ? win32 : posix;
  const path = written(raw, platform)?.path ?? raw;
  const fromHome = /^~(?:[\\/]|$)/.test(path) ? api.join(homedir(), path.slice(1)) : path;
  const at = api.resolve(base, fromHome);
  if (!isThere || isNetworkPath(at, platform) || existsSync(at)) return at;
  return otherSpellings(fromHome).map((one) => api.resolve(base, one)).find((one) => existsSync(one)) ?? at;
}

/** `raw` in plain words, for everybody who reads it after: a usual path as it is, any other one as the absolute path that is opened for it. */
export function plainFilePath(raw: string, base: string, isThere = false, platform: NodeJS.Platform = process.platform): string {
  const given = written(raw, platform);
  if (!given?.path) return raw;
  const at = openedPath(raw, base, isThere, platform);
  const isUsual = !given.isAddress && !UNUSUAL.test(given.path) && !isWithoutDrive(given.path, platform) && at === openedPath(raw, base, false, platform);
  return isUsual ? given.path : at;
}

/** The tools that work on a file or a folder by its path, and whether it has to be there. */
const FILE_TOOLS: Readonly<Record<string, boolean>> = {
  Read: true, Edit: true, MultiEdit: true, NotebookRead: true, NotebookEdit: true, Write: false,
  Glob: true, Grep: true, LS: true, Ls: true, Find: true,
  save_in_editor: true, mcp__session__save_in_editor: true,
};

/** The call with each path as the tool opens it; the same object when there is nothing to change. */
export function withPlainPaths(toolName: string, input: Record<string, unknown>, base: string, platform?: NodeJS.Platform): Record<string, unknown> {
  if (!Object.hasOwn(FILE_TOOLS, toolName)) return input;
  const changed = ['file_path', 'path', 'notebook_path'].flatMap((field) => {
    const raw = input[field];
    const plain = isText(raw) ? plainFilePath(raw, base, FILE_TOOLS[toolName], platform) : raw;
    return plain === raw ? [] : [[field, plain]];
  });
  return changed.length === 0 ? input : { ...input, ...Object.fromEntries(changed) };
}

/** Where the links in `path` lead, written from `root` when that is where it leads; null for a path without links. Rules name files as the person sees them below their folder. */
export function linkedPlace(path: string, root: string): string | null {
  const place = realPlace(path);
  const below = relative(realPlace(root), place);
  const seen = below.startsWith('..') || isAbsolute(below) ? place : resolve(root, below);
  return seen === path ? null : seen;
}
