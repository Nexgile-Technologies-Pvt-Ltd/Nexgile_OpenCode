/**
 * Agent ignore enforcement for tool calls (E6-4), run from the shared
 * pre-tool-use pipeline so both backends (Claude SDK and Pi) get it.
 *
 * - File tools (Read, Write, Edit, MultiEdit, NotebookEdit; Pi's read/write/edit
 *   arrive with the same PascalCase names) are blocked on an ignored path.
 * - Search / list tools (Glob, Grep; Pi's find, grep, ls) are blocked when the
 *   folder they search, or the literal folder part of their glob, is ignored.
 *   Their results are filtered where the backend allows it (Pi, see
 *   `getIgnoreResultFilterKind`); the Claude SDK's built-in Glob/Grep results
 *   cannot be rewritten, so there the per-turn reminder lists the patterns.
 * - Bash (best-effort): a command whose arguments or redirect targets name an
 *   ignored path is blocked, also after a `cd` (shell-path-arguments.ts). Paths
 *   built at runtime (variables, `find -name`, `cat *` expanded by the shell)
 *   are not detected.
 */

import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import {
  resolveToolPath,
  filterIgnoredOutput,
  formatIgnoreBlockReason,
  type AgentIgnoreChecker,
  type AgentIgnoreMatch,
} from '../../ignore/checker.ts';
import { getAgentIgnoreChecker } from '../../ignore/loader.ts';
import type { AgentReadScope } from '../../ignore/scope.ts';
import type { PiIgnoreResultFilter } from '../backend/pi/protocol.ts';
import { expandPath, isDirectory } from '../../utils/paths.ts';
import { linkedPlace } from '../../utils/file-place.ts';
import { shellPathArguments } from './shell-path-arguments.ts';

/** Tools whose path arguments name a file the tool reads or writes. */
const IGNORE_FILE_TOOLS = new Set(['Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
/** Search / listing tools: their `path` is a folder (or file) they look into. */
const IGNORE_SEARCH_TOOLS = new Set(['Glob', 'Grep', 'Find', 'Ls', 'LS']);

export interface IgnoreGuardContext {
  workspaceRootPath: string;
  workingDirectory?: string;
  /** Prebuilt checker (tests); otherwise loaded for the workspace + working directory. */
  checker?: AgentIgnoreChecker;
  /** RPO-7.2: all that the session may read (`getSessionReadScope`). */
  only?: AgentReadScope;
}

/** The working directory with `~` expanded (sessions store it with a tilde). */
function normalizeContext(ctx: IgnoreGuardContext): IgnoreGuardContext {
  return ctx.workingDirectory?.startsWith('~') ? { ...ctx, workingDirectory: expandPath(ctx.workingDirectory) } : ctx;
}

function stringArg(input: Record<string, unknown>, key: string): string | undefined {
  const value = input[key];
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** The literal folder part of a glob (`secrets/**​/*.txt` → `secrets`), or null. */
export function globLiteralPrefix(pattern: string): string | null {
  const firstGlob = pattern.search(/[*?[{]/);
  if (firstGlob === -1) return pattern;
  const slash = pattern.lastIndexOf('/', firstGlob);
  if (slash <= 0) return slash === 0 ? '/' : null;
  return pattern.slice(0, slash);
}

/** The paths a tool call reaches, each with the folder it is resolved against. */
export function toolTargetPaths(toolName: string, input: Record<string, unknown>, cwd: string): Array<{ path: string; cwd: string }> {
  const targets: Array<{ path: string; cwd: string }> = [];
  if (IGNORE_FILE_TOOLS.has(toolName)) {
    for (const key of ['file_path', 'path', 'notebook_path']) {
      const value = stringArg(input, key);
      if (value) targets.push({ path: value, cwd });
    }
    // MultiEdit-style batches
    if (Array.isArray(input.edits)) {
      for (const edit of input.edits) {
        const value = edit && typeof edit === 'object' ? (edit as Record<string, unknown>).file_path : undefined;
        if (typeof value === 'string' && value.trim()) targets.push({ path: value, cwd });
      }
    }
    return targets;
  }
  if (IGNORE_SEARCH_TOOLS.has(toolName)) {
    const searchPath = stringArg(input, 'path');
    if (searchPath) targets.push({ path: searchPath, cwd });
    const searchDir = searchPath ? resolve(cwd, searchPath.startsWith('~') ? searchPath.replace(/^~/, homedir()) : searchPath) : cwd;
    if (toolName === 'Glob' || toolName === 'Find') {
      const pattern = stringArg(input, 'pattern');
      const prefix = pattern ? globLiteralPrefix(pattern) : null;
      if (prefix && prefix !== '/') targets.push({ path: prefix, cwd: searchDir });
    }
    return targets;
  }
  if (toolName === 'Bash') {
    const command = stringArg(input, 'command');
    if (command) targets.push(...shellPathArguments(command, cwd));
  }
  return targets;
}

/**
 * Check a tool call against the agent ignore files. Returns the block reason,
 * or null when the call may run.
 */
export function checkToolAgainstAgentIgnore(
  toolName: string,
  input: Record<string, unknown>,
  ctx: IgnoreGuardContext,
): { reason: string; match: AgentIgnoreMatch } | null {
  if (!IGNORE_FILE_TOOLS.has(toolName) && !IGNORE_SEARCH_TOOLS.has(toolName) && toolName !== 'Bash') return null;
  ctx = normalizeContext(ctx);
  const checker = ctx.checker ?? getAgentIgnoreChecker({
    workspaceRootPath: ctx.workspaceRootPath,
    workingDirectory: ctx.workingDirectory,
    only: ctx.only,
  });
  if (!checker.hasRules) return null;
  const cwd = ctx.workingDirectory ?? ctx.workspaceRootPath;
  for (const target of toolTargetPaths(toolName, input, cwd)) {
    const place = linkedPlace(resolveToolPath(target.path, target.cwd), checker.projectRoot);
    const match = checker.check(target.path, { cwd: target.cwd }) ?? (place ? checker.check(place) : null);
    if (match) return { reason: formatIgnoreBlockReason(match, toolName), match };
  }
  return null;
}

/**
 * How a search / list tool's text result is filtered (Pi), or null for tools
 * whose results are not filtered. `baseDir` is the folder the result's relative
 * paths are relative to.
 */
export function getIgnoreResultFilterKind(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
): { kind: 'paths' | 'entries' | 'grep'; baseDir: string } | null {
  const searchPath = stringArg(input, 'path');
  const resolved = searchPath
    ? resolve(cwd, searchPath.startsWith('~') ? searchPath.replace(/^~/, homedir()) : searchPath)
    : cwd;
  switch (toolName) {
    case 'Find':
    case 'Glob':
      return { kind: 'paths', baseDir: resolved };
    case 'Ls':
    case 'LS':
      return { kind: 'entries', baseDir: resolved };
    case 'Grep': {
      // Grep on a single file prints its basename
      const isFile = existsSync(resolved) && !isDirectory(resolved);
      return { kind: 'grep', baseDir: isFile ? dirname(resolved) : resolved };
    }
    default:
      return null;
  }
}

/**
 * Pi: the result filter to send with an allowed search / list tool call, or
 * undefined when nothing needs filtering.
 */
export function buildPiIgnoreResultFilter(
  toolName: string,
  input: Record<string, unknown>,
  ctx: IgnoreGuardContext,
): PiIgnoreResultFilter | undefined {
  if (!IGNORE_SEARCH_TOOLS.has(toolName)) return undefined;
  ctx = normalizeContext(ctx);
  const checker = ctx.checker ?? getAgentIgnoreChecker({
    workspaceRootPath: ctx.workspaceRootPath,
    workingDirectory: ctx.workingDirectory,
    only: ctx.only,
  });
  if (!checker.hasRules) return undefined;
  const cwd = ctx.workingDirectory ?? ctx.workspaceRootPath;
  const filter = getIgnoreResultFilterKind(toolName, input, cwd);
  return filter ? { snapshot: checker.snapshot, kind: filter.kind, baseDir: filter.baseDir } : undefined;
}

/**
 * Claude: a filtered copy of a built-in Glob / Grep `tool_response` (same
 * shape), or null when nothing was removed. Paths in the response are absolute
 * or relative to the agent's working directory `cwd`. `strict`: see `filterIgnoredOutput`.
 */
export function filterClaudeSearchToolResponse(
  toolName: string,
  response: unknown,
  checker: AgentIgnoreChecker,
  cwd: string,
  strict = false,
): Record<string, unknown> | null {
  if ((toolName !== 'Glob' && toolName !== 'Grep') || !checker.hasRules) return null;
  if (!response || typeof response !== 'object' || Array.isArray(response)) return null;
  const output = { ...(response as Record<string, unknown>) };
  let removed = 0;
  if (Array.isArray(output.filenames)) {
    const kept = (output.filenames as unknown[]).filter((name) => {
      if (typeof name !== 'string') return true;
      const ignored = checker.isIgnored(name, { cwd });
      if (ignored) removed++;
      return !ignored;
    });
    output.filenames = kept;
    output.numFiles = kept.length;
  }
  if (typeof output.content === 'string' && output.content) {
    const filtered = filterIgnoredOutput(checker, output.content, 'grep', cwd, strict);
    if (filtered.removed > 0) {
      removed += filtered.removed;
      output.content = filtered.text;
      if (typeof output.numLines === 'number') output.numLines = filtered.text ? filtered.text.split('\n').length : 0;
    }
  }
  return removed > 0 ? output : null;
}
