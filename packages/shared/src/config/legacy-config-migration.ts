/**
 * One-time migration from the upstream Craft Agents config directory.
 *
 * Nexgile Code started as a fork of Craft Agents and, until the namespace split,
 * kept its state in `~/.craft-agent` (the same directory Craft Agents uses).
 * It now uses `~/.nexgile` (see `paths.ts`). On the first launch after the
 * upgrade this module copies the legacy directory to the new one so workspaces,
 * sessions, sources, credentials, skills, automations and projects carry over.
 *
 * Design decisions:
 * - **Copy, never move.** `~/.craft-agent` may still belong to an installed
 *   Craft Agents app, and keeping it intact means nothing can be lost if the
 *   copy is interrupted. The legacy directory is never modified.
 * - **Staged.** The copy is written to a sibling staging directory, rewritten,
 *   and then renamed into place, so a crash mid-copy never leaves a half-filled
 *   `~/.nexgile` that would stop the migration from retrying on the next launch.
 * - **Path rewriting.** Persisted files store paths such as
 *   `~/.craft-agent/workspaces/<id>` (config.json `rootPath`, session headers,
 *   project and source configs). Those are rewritten to the new directory in
 *   text files (`.json`, `.jsonl`, `.md`, ...), otherwise the app would keep
 *   reading and writing the legacy directory.
 * - **Automation variables.** Automation commands and webhook templates
 *   reference `$CRAFT_*` variables, which are now exported as `$NEXGILE_*`.
 *   References in `automations.json` are rewritten to the new prefix.
 * - **Only the default location.** When `NEXGILE_CONFIG_DIR` points somewhere
 *   else, the user has chosen a location explicitly and nothing is copied.
 *
 * This module must stay free of app-level imports: the Electron main process
 * runs it before any other module touches `CONFIG_DIR`.
 */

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
import { homedir } from 'os';
import { basename, extname, join } from 'path';
import { DEFAULT_CONFIG_DIR_NAME, resolveConfigDir } from './paths.ts';

/** Config directory name used before the namespace split (inherited from Craft Agents). */
export const LEGACY_CONFIG_DIR_NAME = '.craft-agent';

/** Environment variable prefix used before the namespace split. */
export const LEGACY_ENV_PREFIX = 'CRAFT_';

/** Environment variable prefix used now. */
export const ENV_PREFIX = 'NEXGILE_';

/** Written into the new config dir once the migration has completed. */
export const LEGACY_MIGRATION_MARKER_FILE = '.migrated-from-craft-agent.json';

/** File extensions whose contents are rewritten (path and env-prefix references). */
const TEXT_EXTENSIONS = new Set(['.json', '.jsonl', '.md', '.markdown', '.txt', '.yaml', '.yml', '.toml']);

/** Files larger than this are copied but not rewritten (they cannot be held as one string safely). */
const MAX_REWRITE_BYTES = 512 * 1024 * 1024;

const LEGACY_NAME_BYTES = Buffer.from(LEGACY_CONFIG_DIR_NAME, 'utf-8');
const LEGACY_ENV_BYTES = Buffer.from(LEGACY_ENV_PREFIX, 'utf-8');

export type LegacyConfigMigrationStatus = 'migrated' | 'skipped' | 'failed';

export interface LegacyConfigMigrationResult {
  status: LegacyConfigMigrationStatus;
  /** Why nothing was done (status `skipped`). */
  reason?:
    | 'config-dir-overridden'
    | 'no-legacy-dir'
    | 'same-directory'
    | 'already-migrated'
    | 'target-has-data';
  from: string;
  to: string;
  /** Number of files whose contents were rewritten. */
  filesRewritten?: number;
  /** Text files that were copied but too large to rewrite. */
  skippedLargeFiles?: string[];
  /** Error message (status `failed`). The legacy directory is untouched in that case. */
  error?: string;
}

export interface LegacyConfigMigrationOptions {
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** Override for tests: clock used for the marker file. */
  now?: () => Date;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Rewrite references to the legacy config directory inside a text blob.
 *
 * Handles the absolute path (as written, JSON-escaped for Windows backslashes,
 * and with forward slashes), and the home-relative forms `~/.craft-agent`,
 * `$HOME/.craft-agent` and `${HOME}/.craft-agent`. A match must end at a path
 * boundary, so `~/.craft-agent-1` (a separate dev instance) is left alone.
 */
export function rewriteLegacyConfigPaths(text: string, legacyDir: string, targetDir: string): string {
  if (!text.includes(LEGACY_CONFIG_DIR_NAME)) return text;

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

  const targetName = basename(targetDir);
  result = result.replace(
    new RegExp(`(~|\\$HOME|\\$\\{HOME\\})([/\\\\]+)${escapeRegExp(LEGACY_CONFIG_DIR_NAME)}${boundary}`, 'g'),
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
  const mentionsLegacyDir = raw.includes(LEGACY_NAME_BYTES);
  const mentionsLegacyEnv = automations && raw.includes(LEGACY_ENV_BYTES);
  if (!mentionsLegacyDir && !mentionsLegacyEnv) return;

  const text = raw.toString('utf-8');
  // Leave anything that is not valid UTF-8 byte-for-byte alone.
  if (!Buffer.from(text, 'utf-8').equals(raw)) return;

  let next = rewriteLegacyConfigPaths(text, legacyDir, targetDir);
  if (automations) next = rewriteLegacyEnvReferences(next);
  if (next === text) return;

  writeFileSync(filePath, next, 'utf-8');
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
    return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink();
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

/**
 * Copy `~/.craft-agent` to `~/.nexgile` once. Never throws: failures are
 * returned with status `failed` and leave the legacy directory untouched.
 */
export function migrateLegacyConfigDir(options: LegacyConfigMigrationOptions = {}): LegacyConfigMigrationResult {
  const env = options.env ?? process.env;
  const home = options.home ?? homedir();
  const now = options.now ?? (() => new Date());

  const legacyDir = join(home, LEGACY_CONFIG_DIR_NAME);
  const defaultTarget = join(home, DEFAULT_CONFIG_DIR_NAME);
  const targetDir = resolveConfigDir(env, home);
  const base = { from: legacyDir, to: targetDir };

  if (targetDir !== defaultTarget) return { ...base, status: 'skipped', reason: 'config-dir-overridden' };

  let legacyIsDir = false;
  try {
    legacyIsDir = statSync(legacyDir).isDirectory();
  } catch {
    legacyIsDir = false;
  }
  if (!legacyIsDir) return { ...base, status: 'skipped', reason: 'no-legacy-dir' };

  const legacyReal = safeRealpath(legacyDir);
  if (existsSync(targetDir) && safeRealpath(targetDir) === legacyReal) {
    return { ...base, status: 'skipped', reason: 'same-directory' };
  }
  if (existsSync(join(targetDir, LEGACY_MIGRATION_MARKER_FILE))) {
    return { ...base, status: 'skipped', reason: 'already-migrated' };
  }
  // The app has already been used with the new directory: never overwrite it.
  if (existsSync(join(targetDir, 'config.json'))) {
    return { ...base, status: 'skipped', reason: 'target-has-data' };
  }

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

    writeFileSync(
      join(targetDir, LEGACY_MIGRATION_MARKER_FILE),
      JSON.stringify(
        {
          from: legacyDir,
          to: targetDir,
          migratedAt: now().toISOString(),
          filesRewritten: stats.filesRewritten,
          skippedLargeFiles: stats.skippedLargeFiles,
        },
        null,
        2,
      ) + '\n',
      'utf-8',
    );

    return { ...base, status: 'migrated', filesRewritten: stats.filesRewritten, skippedLargeFiles: stats.skippedLargeFiles };
  } catch (error) {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      // ignore cleanup failure
    }
    return { ...base, status: 'failed', error: error instanceof Error ? error.message : String(error) };
  }
}
