/**
 * One-time migration from an earlier config directory.
 *
 * The app keeps its state in `~/.nexgile-opencode` (see `paths.ts`). Earlier
 * versions used other folders, and on the first launch with the new default
 * this module copies the newest one that holds the app's state so workspaces,
 * sessions, sources, credentials, skills, automations and projects carry over:
 *
 * 1. `~/.nexgile`: the default until 2026-11. The Nexgile Code editor extension
 *    keeps its own files in that folder too (rules, commands, skills, worktrees),
 *    so it is copied only when it holds this app's `config.json` (a `workspaces`
 *    list); a folder with only the extension's files is left alone.
 * 2. `~/.craft-agent`: before the namespace split the app (a fork of Craft
 *    Agents) kept its state in the same directory Craft Agents uses.
 *
 * Design decisions:
 * - **Copy, never move.** The old directory may still belong to another app
 *   (Craft Agents, the Nexgile Code extension), and keeping it intact means
 *   nothing can be lost if the copy is interrupted. It is never modified.
 * - **Staged.** The copy is written to a sibling staging directory, rewritten,
 *   and then renamed into place, so a crash mid-copy never leaves a half-filled
 *   new directory that would stop the migration from retrying on the next launch.
 * - **Path rewriting.** Persisted files store paths such as
 *   `~/.nexgile/workspaces/<id>` (config.json `rootPath`, session headers,
 *   project and source configs). Those are rewritten to the new directory in
 *   text files (`.json`, `.jsonl`, `.md`, ...), otherwise the app would keep
 *   reading and writing the old directory. A project folder's own `.nexgile`
 *   (`~/code/app/.nexgile`) is not the old directory and is left as it is.
 * - **Thread worktrees.** Git worktrees under `worktrees/` are copied as plain
 *   folders; `git worktree repair` in each copy points its repository at the new
 *   place, so resolving a thread can still remove it.
 * - **Automation variables.** Automation commands and webhook templates
 *   reference `$CRAFT_*` variables, which are now exported as `$NEXGILE_*`.
 *   References in `automations.json` are rewritten to the new prefix.
 * - **Only the default location.** When `NEXGILE_CONFIG_DIR` points somewhere
 *   else, the user has chosen a location explicitly and nothing is copied.
 *
 * This module must stay free of app-level imports: the Electron main process
 * runs it before any other module touches `CONFIG_DIR`.
 */

import { execFileSync } from 'child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs';
import { saveFileSync } from '../utils/files.ts';
import { homedir } from 'os';
import { basename, extname, join, win32 } from 'path';
import { programOnPath } from '@nexgile/session-tools-core/program-on-path';
import { DEFAULT_CONFIG_DIR_NAME, PREVIOUS_CONFIG_DIR_NAME, resolveConfigDir } from './paths.ts';

export { PREVIOUS_CONFIG_DIR_NAME };

/** Config directory name used before the namespace split (inherited from Craft Agents). */
export const LEGACY_CONFIG_DIR_NAME = '.craft-agent';

/** Environment variable prefix used before the namespace split. */
export const LEGACY_ENV_PREFIX = 'CRAFT_';

/** Environment variable prefix used now. */
export const ENV_PREFIX = 'NEXGILE_';

/** Written into the new config dir once a copy of `~/.craft-agent` has completed. */
export const LEGACY_MIGRATION_MARKER_FILE = '.migrated-from-craft-agent.json';

/** Written into the new config dir once a copy of `~/.nexgile` has completed. */
export const PREVIOUS_MIGRATION_MARKER_FILE = '.migrated-from-nexgile.json';

/** File extensions whose contents are rewritten (path and env-prefix references). */
const TEXT_EXTENSIONS = new Set(['.json', '.jsonl', '.md', '.markdown', '.txt', '.yaml', '.yml', '.toml']);

/** Files larger than this are copied but not rewritten (they cannot be held as one string safely). */
const MAX_REWRITE_BYTES = 512 * 1024 * 1024;

/** How long one `git worktree repair` may take. */
const WORKTREE_REPAIR_TIMEOUT_MS = 15_000;

const LEGACY_ENV_BYTES = Buffer.from(LEGACY_ENV_PREFIX, 'utf-8');

export type LegacyConfigMigrationStatus = 'migrated' | 'skipped' | 'failed';

export interface LegacyConfigMigrationResult {
  status: LegacyConfigMigrationStatus;
  /** Why nothing was done (status `skipped`). */
  reason?:
    | 'config-dir-overridden'
    | 'no-legacy-dir'
    | 'not-app-data'
    | 'same-directory'
    | 'already-migrated'
    | 'target-has-data';
  from: string;
  to: string;
  /** Number of files whose contents were rewritten. */
  filesRewritten?: number;
  /** Text files that were copied but too large to rewrite. */
  skippedLargeFiles?: string[];
  /** Copied git worktrees whose repository now points at the copy. */
  worktreesRepaired?: number;
  /** Error message (status `failed`). The old directory is untouched in that case. */
  error?: string;
}

export interface LegacyConfigMigrationOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Override for tests: clock used for the marker file. */
  now?: () => Date;
}

/** A directory the app may have kept its state in, newest first. */
interface MigrationSource {
  dir: string;
  marker: string;
  /** Copy only when the folder holds this app's config.json (it may be another tool's folder). */
  onlyWithAppConfig: boolean;
}

function migrationSources(home: string): MigrationSource[] {
  return [
    { dir: join(home, PREVIOUS_CONFIG_DIR_NAME), marker: PREVIOUS_MIGRATION_MARKER_FILE, onlyWithAppConfig: true },
    { dir: join(home, LEGACY_CONFIG_DIR_NAME), marker: LEGACY_MIGRATION_MARKER_FILE, onlyWithAppConfig: false },
  ];
}

const MIGRATION_MARKERS = [PREVIOUS_MIGRATION_MARKER_FILE, LEGACY_MIGRATION_MARKER_FILE];

/**
 * The folder's own name, whichever separators its path uses: a Windows path
 * (`C:\Users\alice\.craft-agent`) read on Linux or macOS, where `basename`
 * does not split at a backslash, still gives `.craft-agent`.
 */
function dirName(dir: string): string {
  return dir.includes('\\') ? win32.basename(dir) : basename(dir);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrite references to an old config directory inside a text blob.
 *
 * Handles the absolute path (as written, JSON-escaped for Windows backslashes,
 * and with forward slashes), and the home-relative forms `~/<name>`,
 * `$HOME/<name>` and `${HOME}/<name>`, where `<name>` is the old directory's
 * name. A match must end at a path boundary, so `~/.craft-agent-1` (a separate
 * dev instance) or `~/.nexgile-code` is left alone.
 */
export function rewriteLegacyConfigPaths(text: string, legacyDir: string, targetDir: string): string {
  const legacyName = dirName(legacyDir);
  if (!text.includes(legacyName)) return text;

  const boundary = '(?![A-Za-z0-9_-])';
  let result = text;

  const variants: Array<[string, string]> = [
    [legacyDir, targetDir],
    // JSON.stringify escapes "\" as "\\" (Windows paths inside .json/.jsonl)
    [legacyDir.replaceAll('\\', '\\\\'), targetDir.replaceAll('\\', '\\\\')],
    [legacyDir.replaceAll('\\', '/'), targetDir.replaceAll('\\', '/')],
  ];
  const seen = new Set<string>();
  for (const [from, to] of variants) {
    if (seen.has(from)) continue;
    seen.add(from);
    result = result.replace(new RegExp(escapeRegExp(from) + boundary, 'g'), () => to);
  }

  const targetName = dirName(targetDir);
  result = result.replace(
    new RegExp(`(~|\\$HOME|\\$\\{HOME\\})([/\\\\]+)${escapeRegExp(legacyName)}${boundary}`, 'g'),
    (_match, home: string, sep: string) => `${home}${sep}${targetName}`,
  );

  return result;
}

/**
 * Rewrite `$CRAFT_X`, `${CRAFT_X}` and `%CRAFT_X%` variable references to the
 * new prefix. Used for automations.json, where command, prompt and webhook
 * templates refer to the automation and webhook-secret variables.
 */
export function rewriteLegacyEnvReferences(text: string): string {
  if (!text.includes(LEGACY_ENV_PREFIX)) return text;
  return text.replace(/(\$\{?|%)CRAFT_(?=[A-Za-z0-9_])/g, (_match, lead: string) => `${lead}${ENV_PREFIX}`);
}

function isAutomationsConfig(filePath: string): boolean {
  return basename(filePath) === 'automations.json';
}

interface RewriteStats {
  filesRewritten: number;
  skippedLargeFiles: string[];
}

function rewriteFile(filePath: string, legacyDir: string, targetDir: string, stats: RewriteStats): void {
  if (!TEXT_EXTENSIONS.has(extname(filePath).toLowerCase())) return;

  const size = statSync(filePath).size;
  const automations = isAutomationsConfig(filePath);
  if (size > MAX_REWRITE_BYTES) {
    stats.skippedLargeFiles.push(filePath);
    return;
  }

  const raw = readFileSync(filePath);
  const mentionsLegacyDir = raw.includes(Buffer.from(dirName(legacyDir), 'utf-8'));
  const mentionsLegacyEnv = automations && raw.includes(LEGACY_ENV_BYTES);
  if (!mentionsLegacyDir && !mentionsLegacyEnv) return;

  const text = raw.toString('utf-8');
  // Leave anything that is not valid UTF-8 byte-for-byte alone.
  if (!Buffer.from(text, 'utf-8').equals(raw)) return;

  let next = rewriteLegacyConfigPaths(text, legacyDir, targetDir);
  if (automations) next = rewriteLegacyEnvReferences(next);
  if (next === text) return;

  saveFileSync(filePath, next);
  stats.filesRewritten++;
}

function rewriteTree(dir: string, legacyDir: string, targetDir: string, stats: RewriteStats): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const entryPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      rewriteTree(entryPath, legacyDir, targetDir, stats);
    } else if (entry.isFile()) {
      rewriteFile(entryPath, legacyDir, targetDir, stats);
    }
    // Symlinks are copied verbatim and never followed.
  }
}

/** Copy filter: regular files, directories and symlinks only (no sockets, FIFOs or devices). */
function isCopyable(source: string): boolean {
  try {
    const stat = lstatSync(source);
    if (!stat.isFile() && !stat.isDirectory() && !stat.isSymbolicLink()) return false;
    // The running server's lock belongs to the old directory's process.
    return basename(source) !== '.server.lock';
  } catch {
    return false;
  }
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** True when `dir/config.json` is this app's config (it lists workspaces). */
export function holdsAppConfig(dir: string): boolean {
  try {
    const config = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf-8')) as { workspaces?: unknown };
    return Array.isArray(config?.workspaces);
  } catch {
    return false;
  }
}

/**
 * Point each copied thread worktree's repository at the copy (`git worktree
 * repair` run inside it). Best effort: no git, or a repository that is gone,
 * leaves the copy as it is.
 */
function repairCopiedWorktrees(targetDir: string): number {
  const base = join(targetDir, 'worktrees');
  let names: string[];
  try {
    names = readdirSync(base);
  } catch {
    return 0;
  }
  let repaired = 0;
  for (const name of names) {
    const worktree = join(base, name);
    try {
      // A linked worktree has a `.git` file (`gitdir: ...`), not a folder.
      if (!lstatSync(join(worktree, '.git')).isFile()) continue;
      execFileSync(programOnPath('git'), ['worktree', 'repair'], {
        cwd: worktree,
        stdio: 'ignore',
        timeout: WORKTREE_REPAIR_TIMEOUT_MS,
        windowsHide: true,
      });
      repaired++;
    } catch {
      // ignore: the copy still has its files
    }
  }
  return repaired;
}

/**
 * Copy the newest earlier config directory (`~/.nexgile`, else
 * `~/.craft-agent`) to the default one once. Never throws: failures are
 * returned with status `failed` and leave the old directory untouched.
 */
export function migrateLegacyConfigDir(options: LegacyConfigMigrationOptions = {}): LegacyConfigMigrationResult {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const now = options.now ?? (() => new Date());

  const sources = migrationSources(home);
  const existing = sources.filter((source) => isDirectory(source.dir));
  const defaultTarget = join(home, DEFAULT_CONFIG_DIR_NAME);
  const targetDir = resolveConfigDir(env, home);
  const fallbackFrom = (existing[0] ?? sources[sources.length - 1]!).dir;

  if (targetDir !== defaultTarget) return { from: fallbackFrom, to: targetDir, status: 'skipped', reason: 'config-dir-overridden' };
  if (existing.length === 0) return { from: fallbackFrom, to: targetDir, status: 'skipped', reason: 'no-legacy-dir' };

  if (existsSync(targetDir)) {
    const targetReal = safeRealpath(targetDir);
    const same = existing.find((source) => safeRealpath(source.dir) === targetReal);
    if (same) return { from: same.dir, to: targetDir, status: 'skipped', reason: 'same-directory' };
  }
  if (MIGRATION_MARKERS.some((marker) => existsSync(join(targetDir, marker)))) {
    return { from: fallbackFrom, to: targetDir, status: 'skipped', reason: 'already-migrated' };
  }
  // The app has already been used with the new directory: never overwrite it.
  if (existsSync(join(targetDir, 'config.json'))) {
    return { from: fallbackFrom, to: targetDir, status: 'skipped', reason: 'target-has-data' };
  }

  const source = existing.find((candidate) => !candidate.onlyWithAppConfig || holdsAppConfig(candidate.dir));
  if (!source) return { from: fallbackFrom, to: targetDir, status: 'skipped', reason: 'not-app-data' };

  const legacyDir = source.dir;
  const legacyReal = safeRealpath(legacyDir);
  const base = { from: legacyDir, to: targetDir };
  const staging = `${targetDir}.migrating-${process.pid}-${now().getTime()}`;
  const stats: RewriteStats = { filesRewritten: 0, skippedLargeFiles: [] };

  try {
    cpSync(legacyReal, staging, {
      recursive: true,
      preserveTimestamps: true,
      verbatimSymlinks: true,
      filter: isCopyable,
    });

    rewriteTree(staging, legacyDir, targetDir, stats);
    if (legacyReal !== legacyDir) rewriteTree(staging, legacyReal, targetDir, stats);

    if (!existsSync(targetDir)) {
      renameSync(staging, targetDir);
    } else {
      // Something created the new directory before us (e.g. an empty logs
      // folder). Merge without overwriting anything already there.
      cpSync(staging, targetDir, {
        recursive: true,
        force: false,
        errorOnExist: false,
        preserveTimestamps: true,
        verbatimSymlinks: true,
      });
      rmSync(staging, { recursive: true, force: true });
    }

    const worktreesRepaired = repairCopiedWorktrees(targetDir);

    writeFileSync(
      join(targetDir, source.marker),
      JSON.stringify(
        {
          from: legacyDir,
          to: targetDir,
          migratedAt: now().toISOString(),
          filesRewritten: stats.filesRewritten,
          skippedLargeFiles: stats.skippedLargeFiles,
          worktreesRepaired,
        },
        null,
        2,
      ) + '\n',
      'utf-8',
    );

    return {
      ...base,
      status: 'migrated',
      filesRewritten: stats.filesRewritten,
      skippedLargeFiles: stats.skippedLargeFiles,
      worktreesRepaired,
    };
  } catch (error) {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
    return { ...base, status: 'failed', error: error instanceof Error ? error.message : String(error) };
  }
}
