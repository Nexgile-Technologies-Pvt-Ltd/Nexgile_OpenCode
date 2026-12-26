/**
 * Workspace trust and the trusted-folders list (issue #15; KR-130, CW-41).
 *
 * A folder the user works in (a session's working directory) is either trusted
 * or not. Until it is trusted:
 * - project skills (`.agents/skills`), project context files (AGENTS.md /
 *   CLAUDE.md) and the project's `.nexgile/` agents, steering and hooks are not
 *   loaded from it;
 * - shell commands that are not read-only ask first, in every mode (Explore
 *   keeps blocking them).
 *
 * Trusted folders are also "connected": every session may read and write in
 * them (see `core/folder-scope.ts`). The list lives in
 * `<config>/trusted-folders.json`, a protected path the agent cannot edit
 * without asking. The app's own folders (the config folder and the workspaces
 * in it) are always trusted, and a session without a working directory works
 * in its own session folder, which is too.
 */

import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, resolve } from 'node:path';
import { resolveConfigDir } from './paths.ts';

export const TRUSTED_FOLDERS_FILE_NAME = 'trusted-folders.json';

export interface TrustedFolder {
  path: string;
  /** ISO time it was added. */
  addedAt: string;
}

interface TrustedFoldersFile {
  version: 1;
  folders: TrustedFolder[];
}

export function getTrustedFoldersPath(): string {
  return join(resolveConfigDir(), TRUSTED_FOLDERS_FILE_NAME);
}

const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';

/**
 * Absolute, symlinks resolved, no trailing separator, except on a root (`/`, `C:\`): `C:` alone is
 * the current folder on drive C, so `C:\` was read as inside the home folder (`df -h /c` asked
 * "Reads outside the connected folders (C:\)") and a trusted `C:\` covered only the current folder.
 * A path that does not exist yet (a file about to be written) gets the real path of the nearest
 * folder that does, so it compares with its folder: on macOS /var and /tmp are links into /private,
 * and a new file in a working folder there was read as outside it (DSK-12).
 */
export function normalizeFolderPath(path: string): string {
  const abs = realPathOfNearest(resolve(path));
  return abs === parse(abs).root ? abs : abs.replace(/[\\/]+$/, '');
}

/** `abs` with its longest existing ancestor (itself included) resolved; unchanged when none resolves. */
function realPathOfNearest(abs: string): string {
  const rest: string[] = [];
  let current = abs;
  for (;;) {
    try {
      if (existsSync(current)) {
        const real = realpathSync(current);
        return rest.length ? join(real, ...rest.reverse()) : real;
      }
    } catch {
      return abs;
    }
    const parent = dirname(current);
    if (parent === current) return abs;
    rest.push(relative(parent, current));
    current = parent;
  }
}

/** `child` is `parent` or inside it. Both absolute and normalized. */
export function isPathInside(parent: string, child: string): boolean {
  const a = caseInsensitive ? parent.toLowerCase() : parent;
  const b = caseInsensitive ? child.toLowerCase() : child;
  const rel = relative(a, b);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

let cache: { path: string; mtimeMs: number; folders: TrustedFolder[] } | null = null;

/** The trusted folders, newest last. Re-read when the file changes. Never throws. */
export function listTrustedFolders(): TrustedFolder[] {
  const file = getTrustedFoldersPath();
  try {
    if (!existsSync(file)) return [];
    const { mtimeMs } = statSync(file);
    if (cache && cache.path === file && cache.mtimeMs === mtimeMs) return cache.folders;
    const parsed = JSON.parse(readFileSync(file, 'utf-8')) as Partial<TrustedFoldersFile>;
    const folders = Array.isArray(parsed.folders)
      ? parsed.folders.filter((f): f is TrustedFolder => !!f && typeof f.path === 'string' && isAbsolute(f.path))
      : [];
    cache = { path: file, mtimeMs, folders };
    return folders;
  } catch {
    return [];
  }
}

function save(folders: TrustedFolder[]): void {
  const file = getTrustedFoldersPath();
  mkdirSync(dirname(file), { recursive: true });
  const body: TrustedFoldersFile = { version: 1, folders };
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, 'utf-8');
  cache = null;
}

/** Trust a folder (and everything in it). Returns the updated list. */
export function addTrustedFolder(path: string): TrustedFolder[] {
  if (!path || !isAbsolute(path)) throw new Error('A trusted folder must be an absolute path');
  const normalized = normalizeFolderPath(path);
  const folders = listTrustedFolders();
  if (folders.some(f => normalizeFolderPath(f.path) === normalized)) return folders;
  const next = [...folders, { path: normalized, addedAt: new Date().toISOString() }];
  save(next);
  return next;
}

/** Stop trusting a folder. Returns the updated list. */
export function removeTrustedFolder(path: string): TrustedFolder[] {
  const normalized = normalizeFolderPath(path);
  const folders = listTrustedFolders();
  const next = folders.filter(f => f.path !== path && normalizeFolderPath(f.path) !== normalized);
  if (next.length !== folders.length) save(next);
  return next;
}

/**
 * A host's rule for paths inside the app's own folder (RUN-05): the cloud runner makes a thread
 * worktree there (`<config>/worktrees/…`) count as trusted only while the checkout it was made from
 * is. Without a rule, everything inside the app's folder is trusted, as on the desktop.
 */
let configFolderRule: ((target: string) => boolean) | null = null;

export function setConfigFolderTrustRule(rule: ((target: string) => boolean) | null): void {
  configFolderRule = rule;
}

/**
 * A host's rule for a folder that is on no list and that nobody can put on it: the cloud runner's workspace root, which
 * holds the checkouts and takes its trust from them. It can only add trust to the folder it names.
 */
let hostFolderRule: ((target: string) => boolean) | null = null;

export function setHostFolderTrustRule(rule: ((target: string) => boolean) | null): void {
  hostFolderRule = rule;
}

/**
 * Where a host lets only some folders be trusted (the cloud runner: connected repositories), whether somebody can trust
 * the one a session works in. It decides nothing but the words: a question does not advise what nobody can do.
 */
let hostTrustableRule: ((folder: string) => boolean) | null = null;

export function setHostTrustableRule(rule: ((folder: string) => boolean) | null): void {
  hostTrustableRule = rule;
}

export function mayFolderBeTrusted(folder: string): boolean {
  return hostTrustableRule?.(folder) ?? true;
}

/**
 * Whether a folder is trusted: inside a trusted folder, or one of the app's own
 * folders. No folder (null/undefined/empty) means the session's own folder: trusted.
 */
export function isFolderTrusted(path: string | null | undefined): boolean {
  if (!path) return true;
  const target = normalizeFolderPath(path);
  if (isPathInside(normalizeFolderPath(resolveConfigDir()), target)) return configFolderRule ? configFolderRule(target) : true;
  return listTrustedFolders().some(f => isPathInside(normalizeFolderPath(f.path), target)) || (hostFolderRule?.(target) ?? false);
}
