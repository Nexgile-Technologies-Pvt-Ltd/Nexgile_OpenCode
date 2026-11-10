/**
 * The three read-only tools of a verifier hook (MSH-13): `grep` (file
 * contents), `glob` (file names) and `read` (a range of lines). They look only
 * inside the project: nothing outside it (a symbolic link out of it included),
 * nothing the agent ignore files hide, and no `.env` or other file that may
 * hold secrets. Each answer is capped, and so is a whole run.
 */

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { matchesAnyGlob } from '../utils/glob-match.ts';
import { getAgentIgnoreChecker } from '../ignore/loader.ts';

/** Characters one tool answer may hand the model. */
export const VERIFIER_TOOL_MAX_CHARS = 8_000;
/** Characters all the tool answers of one run may hand the model. */
export const VERIFIER_RUN_MAX_CHARS = 40_000;
/** Files a search looks at, at most. */
const MAX_FILES_SCANNED = 5_000;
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

/** The file a tool may open, or the reason it may not. */
export function verifierPath(ctx: VerifierToolContext, path: string): { ok: true; absolute: string; relative: string } | { ok: false; message: string } {
  const root = realRoot(ctx.projectRoot);
  const absolute = resolve(root, path);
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

/** The workspace's files (relative, forward slashes), skipping what a verifier may not see. */
function walkFiles(ctx: VerifierToolContext, under = ''): string[] {
  const root = realRoot(ctx.projectRoot);
  const isIgnored = ignoredBy(ctx);
  const files: string[] = [];
  const start = under ? resolve(root, under) : root;
  if (!inside(root, start)) return files;
  const stack = [start];
  while (stack.length > 0 && files.length < MAX_FILES_SCANNED) {
    const dir = stack.pop()!;
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = join(dir, entry);
      let stats;
      try {
        stats = lstatSync(path);
      } catch {
        continue;
      }
      // A symbolic link is never followed: it could lead out of the workspace
      if (stats.isSymbolicLink()) continue;
      if (stats.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry) && !isIgnored(path)) stack.push(path);
        continue;
      }
      if (!stats.isFile() || isSecretFileName(entry) || isIgnored(path)) continue;
      files.push(relative(root, path).split(sep).join('/'));
      if (files.length >= MAX_FILES_SCANNED) break;
    }
  }
  return files.sort();
}

function cap(text: string): string {
  return text.length > VERIFIER_TOOL_MAX_CHARS ? `${text.slice(0, VERIFIER_TOOL_MAX_CHARS)}\n… (cut at ${VERIFIER_TOOL_MAX_CHARS} characters)` : text;
}

/** Files whose workspace-relative path matches a glob (`src/**\/*.ts`). */
export function verifierGlob(ctx: VerifierToolContext, pattern: string): string {
  if (!pattern.trim()) return 'glob needs a pattern, such as "src/**/*.ts".';
  const matches = walkFiles(ctx).filter(file => matchesAnyGlob(file, [pattern.trim()]));
  if (matches.length === 0) return `No file matches ${pattern}.`;
  const shown = matches.slice(0, 200);
  return cap(`${matches.length} file${matches.length === 1 ? '' : 's'} match ${pattern}:\n${shown.join('\n')}${matches.length > shown.length ? `\n… and ${matches.length - shown.length} more` : ''}`);
}

/** Lines that match a regular expression (or the text as written, when it is not one), in files matching an optional glob. */
export function verifierGrep(ctx: VerifierToolContext, pattern: string, pathGlob?: string): string {
  if (!pattern) return 'grep needs a pattern.';
  let regex: RegExp;
  try {
    regex = new RegExp(pattern);
  } catch {
    regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
  const root = realRoot(ctx.projectRoot);
  const files = walkFiles(ctx).filter(file => !pathGlob || matchesAnyGlob(file, [pathGlob]) || file.startsWith(pathGlob.replace(/\/+$/, '') + '/'));
  const lines: string[] = [];
  let total = 0;
  for (const file of files) {
    const absolute = join(root, file);
    try {
      if (statSync(absolute).size > MAX_FILE_BYTES) continue;
      const text = readFileSync(absolute, 'utf8');
      if (text.includes('\0')) continue;
      const fileLines = text.split(/\r?\n/);
      for (let index = 0; index < fileLines.length; index++) {
        if (!regex.test(fileLines[index]!)) continue;
        total++;
        if (lines.length < 100) lines.push(`${file}:${index + 1}: ${fileLines[index]!.slice(0, 300)}`);
      }
    } catch {
      continue;
    }
  }
  if (total === 0) return `No line matches ${pattern}${pathGlob ? ` in ${pathGlob}` : ''}.`;
  return cap(`${total} line${total === 1 ? '' : 's'} match:\n${lines.join('\n')}${total > lines.length ? `\n… and ${total - lines.length} more` : ''}`);
}

/** A range of lines of one file (1-based, inclusive). */
export function verifierRead(ctx: VerifierToolContext, path: string, start = 1, end?: number): string {
  if (!path) return 'read needs a path.';
  const target = verifierPath(ctx, path);
  if (!target.ok) return target.message;
  try {
    const stats = statSync(target.absolute);
    if (stats.isDirectory()) return `${path} is a folder; use glob to list its files.`;
    if (stats.size > MAX_FILE_BYTES) return `${path} is larger than ${MAX_FILE_BYTES} bytes and is not read.`;
    const text = readFileSync(target.absolute, 'utf8');
    if (text.includes('\0')) return `${path} is not a text file.`;
    const all = text.split(/\r?\n/);
    const from = Math.max(1, Math.floor(start) || 1);
    const to = Math.min(all.length, Math.floor(end ?? from + MAX_READ_LINES - 1), from + MAX_READ_LINES - 1);
    const body = all.slice(from - 1, to).map((line, index) => `${from + index}\t${line}`).join('\n');
    return cap(`${target.relative} lines ${from}-${to} of ${all.length}:\n${body}`);
  } catch (error) {
    return `${path} cannot be read: ${error instanceof Error ? error.message : String(error)}`;
  }
}
