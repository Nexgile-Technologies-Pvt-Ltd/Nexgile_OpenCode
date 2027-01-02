/**
 * The three read-only tools of a verifier hook (MSH-13): `grep` (file
 * contents), `glob` (file names) and `read` (a range of lines). They look only
 * inside the project: nothing outside it (a symbolic link out of it included),
 * nothing the agent ignore files hide, and no `.env` or other file that may
 * hold secrets. Each answer is capped, and so is a whole run.
 */

import { existsSync, readdirSync, realpathSync, statSync, type Dirent } from '../utils/guarded-fs.ts';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { matchesAnyGlob, normalizeGlobPath } from '../utils/glob-match.ts';
import { getAgentIgnoreChecker } from '../ignore/loader.ts';
import { mainCheckoutFolder } from '../mcp-config/project-files.ts';
import { readProjectText } from '../agent/core/project-files.ts';

/** Characters one tool answer may hand the model. */
export const VERIFIER_TOOL_MAX_CHARS = 8_000;
/** Characters all the tool answers of one run may hand the model. */
export const VERIFIER_RUN_MAX_CHARS = 40_000;
/** Files a search by name goes through, at most. */
const MAX_FILES_LISTED = 50_000;
/** Files a search of contents reads, at most. */
const MAX_FILES_SEARCHED = 20_000;
/** After this many files a search lets the app's other work go on. */
const FILES_AT_A_TIME = 200;
/** Files larger than this are not searched or read. */
const MAX_FILE_BYTES = 1_000_000;
/** Lines one read returns, at most. */
const MAX_READ_LINES = 400;

const SKIPPED_DIRS = new Set(['.git', 'node_modules', '.hg', '.svn']);
/** Files that may hold secrets: never read or searched. */
const SECRET_PATTERNS = [/^\.env(\..*)?$/i, /\.pem$/i, /\.key$/i, /\.p12$/i, /\.pfx$/i, /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, /^\.npmrc$/i, /^\.netrc$/i, /^credentials(\..*)?$/i, /\.keystore$/i];

export function isSecretFileName(name: string): boolean {
  return SECRET_PATTERNS.some(pattern => pattern.test(name));
}

export interface VerifierToolContext {
  projectRoot: string;
  /** Whether a path is hidden from the agent (default: the agent ignore files of the project). */
  isIgnored?: (absolutePath: string) => boolean;
  /** Files the work changed, from the root: a search of contents reads them before all others. */
  changed?: readonly string[];
  /** Folders outside the project the work was done in too: open by their full path alone. */
  alsoIn?: readonly string[];
  /** Put before each path a tool prints (the folder of `alsoIn` it looks in). */
  shownIn?: string;
}

/**
 * The folder a call looks in: one of `alsoIn` when the path or glob it was given is a full one inside it, else the
 * project's own. Its paths are printed in full then, so a next call can use them.
 */
function placeOf(ctx: VerifierToolContext, written: string | undefined): VerifierToolContext {
  const path = written?.trim() ?? '';
  if (!ctx.alsoIn?.length || !isAbsolute(path)) return ctx;
  // Folders it was not given lie beside these: the folder's real place decides, not its spelling
  const folder = ctx.alsoIn.find(root => inside(resolve(root), resolve(path)) || inside(realRoot(root), resolve(path)));
  if (!folder) return ctx;
  const root = realRoot(folder);
  return { projectRoot: root, ...(ctx.isIgnored ? { isIgnored: ctx.isIgnored } : {}), shownIn: `${root.split(sep).join('/')}/` };
}

function ignoredBy(ctx: VerifierToolContext): (absolutePath: string) => boolean {
  if (ctx.isIgnored) return ctx.isIgnored;
  try {
    const checker = getAgentIgnoreChecker({ projectRoot: ctx.projectRoot });
    return (path) => checker.check(path) !== null;
  } catch {
    return () => false;
  }
}

function realRoot(projectRoot: string): string {
  try {
    return realpathSync(resolve(projectRoot));
  } catch {
    return resolve(projectRoot);
  }
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Where a path is in the workspace. In a git worktree, a path of the repository's main checkout means the worktree's own
 * file: a task often names the project's folder, and the work is in the worktree.
 */
function absoluteIn(root: string, path: string): string {
  const absolute = resolve(root, path);
  if (inside(root, absolute)) return absolute;
  const main = mainCheckoutFolder(root);
  for (const place of [absolute, realPlace(absolute)]) {
    if (inside(root, place)) return place;
    if (main && inside(main, place)) return resolve(root, relative(main, place));
  }
  return absolute;
}

/** A path without the links on the way to it, as `/tmp` and `/var` are on a Mac. What is not there stays as written. */
function realPlace(path: string): string {
  let rest = '';
  for (let at = path; ; at = dirname(at)) {
    try {
      return join(realpathSync(at), rest);
    } catch {
      if (dirname(at) === at) return path;
      rest = join(basename(at), rest);
    }
  }
}

/** The file a tool may open, or the reason it may not. */
export function verifierPath(ctx: VerifierToolContext, path: string): { ok: true; absolute: string; relative: string } | { ok: false; message: string } {
  const root = realRoot(ctx.projectRoot);
  const absolute = absoluteIn(root, path);
  if (!inside(root, absolute)) return { ok: false, message: `${path} is outside the workspace` };
  if (!existsSync(absolute)) return { ok: false, message: `${path} does not exist` };
  let real: string;
  try {
    real = realpathSync(absolute);
  } catch {
    return { ok: false, message: `${path} cannot be read` };
  }
  if (!inside(root, real)) return { ok: false, message: `${path} leads outside the workspace` };
  const rel = relative(root, real).split(sep).join('/');
  const name = rel.split('/').pop() ?? rel;
  if (isSecretFileName(name)) return { ok: false, message: `${path} may hold secrets and is not read` };
  if (ignoredBy(ctx)(real)) return { ok: false, message: `${path} is hidden by the agent ignore files` };
  return { ok: true, absolute: real, relative: rel };
}

/** A glob as written for the workspace's own paths, and the folder it can only match in. */
function globInWorkspace(ctx: VerifierToolContext, written: string): { glob: string; under: string } {
  const root = realRoot(ctx.projectRoot);
  const folders = (glob: string) => {
    const parts = glob.split('/');
    const at = parts.findIndex(part => /[*?[\]{}]/.test(part));
    return parts.slice(0, at === -1 ? -1 : at);
  };
  let glob = normalizeGlobPath(written.trim());
  // The workspace's own folder, given by its path: everything in it
  if (isAbsolute(glob) && absoluteIn(root, glob) === root) glob = '';
  if (isAbsolute(glob)) {
    const fixed = folders(glob).join('/') || '/';
    const from = absoluteIn(root, fixed);
    if (inside(root, from)) glob = [relative(root, from).split(sep).join('/'), glob.slice(fixed.length).replace(/^\/+/, '')].filter(Boolean).join('/');
  }
  return { glob, under: folders(glob).join('/') };
}

/** The workspace's files under a folder (relative, forward slashes), skipping what a verifier may not see. */
function walkFiles(ctx: VerifierToolContext, under = ''): { files: string[]; complete: boolean } {
  const root = realRoot(ctx.projectRoot);
  const isIgnored = ignoredBy(ctx);
  const files: string[] = [];
  const start = resolve(root, under);
  // A symbolic link is never followed: it could lead out of the workspace
  if (!inside(root, start) || !existsSync(start) || realpathSync(start) !== start) return { files, complete: true };
  // Folder by folder from the top, so a workspace too large to list gives its own files first
  const queue = [start];
  for (let next = 0; next < queue.length; next++) {
    const dir = queue[next]!;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !isIgnored(path)) queue.push(path);
        continue;
      }
      if (!entry.isFile() || isSecretFileName(entry.name) || isIgnored(path)) continue;
      if (files.length >= MAX_FILES_LISTED) return { files: files.sort(), complete: false };
      files.push(relative(root, path).split(sep).join('/'));
    }
  }
  return { files: files.sort(), complete: true };
}

function cap(text: string): string {
  return text.length > VERIFIER_TOOL_MAX_CHARS ? `${text.slice(0, VERIFIER_TOOL_MAX_CHARS)}\n… (cut at ${VERIFIER_TOOL_MAX_CHARS} characters)` : text;
}

/** Files whose workspace-relative path matches a glob (`src/**\/*.ts`). */
export function verifierGlob(context: VerifierToolContext, pattern: string): string {
  if (!pattern.trim()) return 'glob needs a pattern, such as "src/**/*.ts".';
  const ctx = placeOf(context, pattern);
  const { glob, under } = globInWorkspace(ctx, pattern);
  const { files, complete } = walkFiles(ctx, under);
  const matches = files.filter(file => matchesAnyGlob(file, [glob]));
  const rest = complete ? '' : `\nOnly ${files.length} files were gone through, not all: a pattern that starts with a folder looks in that folder alone.`;
  if (matches.length === 0) return `No file matches ${pattern}.${rest}`;
  const shown = matches.slice(0, 200);
  return cap(`${matches.length} file${matches.length === 1 ? '' : 's'} match ${pattern}:\n${shown.map(file => `${ctx.shownIn ?? ''}${file}`).join('\n')}${matches.length > shown.length ? `\n… and ${matches.length - shown.length} more` : ''}${rest}`);
}

/** Lines that match a regular expression (or the text as written, when it is not one), in files matching an optional glob. */
export async function verifierGrep(context: VerifierToolContext, pattern: string, pathGlob?: string): Promise<string> {
  if (!pattern) return 'grep needs a pattern.';
  const ctx = placeOf(context, pathGlob);
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch {
    regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
  const root = realRoot(ctx.projectRoot);
  const scope = pathGlob?.trim() ? globInWorkspace(ctx, pathGlob) : { glob: '', under: '' };
  const listed = walkFiles(ctx, scope.under);
  const inScope = listed.files.filter(file => !scope.glob || matchesAnyGlob(file, [scope.glob]) || file.startsWith(scope.glob.replace(/\/+$/, '') + '/'));
  const changed = new Set(ctx.changed);
  const files = [...inScope.filter(file => changed.has(file)), ...inScope.filter(file => !changed.has(file))].slice(0, MAX_FILES_SEARCHED);
  const lines: string[] = [];
  let total = 0;
  for (const [searched, file] of files.entries()) {
    if (searched > 0 && searched % FILES_AT_A_TIME === 0) await new Promise(resume => setImmediate(resume));
    const absolute = join(root, file);
    try {
      if (statSync(absolute).size > MAX_FILE_BYTES) continue;
      const text = readProjectText(absolute);
      if (text.includes('\0')) continue;
      const fileLines = text.split(/\r?\n/);
      for (let index = 0; index < fileLines.length; index++) {
        if (!regex.test(fileLines[index]!)) continue;
        total++;
        if (lines.length < 100) lines.push(`${ctx.shownIn ?? ''}${file}:${index + 1}: ${fileLines[index]!.slice(0, 300)}`);
      }
    } catch {
      continue;
    }
  }
  // A search that did not reach every file never says that there is nothing
  const rest = files.length === inScope.length && listed.complete ? '' : `\nOnly ${files.length} files were searched, not all: give the "path" of a folder to search all of it.`;
  if (total === 0) return `No line matches ${pattern}${pathGlob ? ` in ${pathGlob}` : ''}.${rest}`;
  return cap(`${total} line${total === 1 ? '' : 's'} match:\n${lines.join('\n')}${total > lines.length ? `\n… and ${total - lines.length} more` : ''}${rest}`);
}

/** A range of lines of one file (1-based, inclusive). */
export function verifierRead(context: VerifierToolContext, path: string, start = 1, end?: number): string {
  if (!path) return 'read needs a path.';
  const ctx = placeOf(context, path);
  const target = verifierPath(ctx, path);
  if (!target.ok) return target.message;
  try {
    const stats = statSync(target.absolute);
    if (stats.isDirectory()) return `${path} is a folder; use glob to list its files.`;
    if (stats.size > MAX_FILE_BYTES) return `${path} is larger than ${MAX_FILE_BYTES} bytes and is not read.`;
    const text = readProjectText(target.absolute);
    if (text.includes('\0')) return `${path} is not a text file.`;
    const all = text.split(/\r?\n/);
    // The end of the last line is no line of its own: a file of one line is not said to have two
    if (all.length > 1 && all.at(-1) === '') all.pop();
    const from = Math.max(1, Math.floor(start) || 1);
    const to = Math.min(all.length, Math.floor(end ?? from + MAX_READ_LINES - 1), from + MAX_READ_LINES - 1);
    const body = all.slice(from - 1, to).map((line, index) => `${from + index}\t${line}`).join('\n');
    return cap(`${ctx.shownIn ?? ''}${target.relative} lines ${from}-${to} of ${all.length}:\n${body}`);
  } catch (error) {
    return `${path} cannot be read: ${error instanceof Error ? error.message : String(error)}`;
  }
}
