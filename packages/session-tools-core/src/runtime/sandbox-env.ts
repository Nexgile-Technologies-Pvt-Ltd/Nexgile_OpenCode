/**
 * Shared environment sanitization for script-execution tools.
 */

import { lstatSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { ScriptRuntimeLanguage } from './resolve-script-runtime.ts';

/**
 * Env vars stripped from subprocesses to prevent credential leakage.
 * NOTE: Keep in sync with packages/shared/src/mcp/client.ts (BLOCKED_ENV_VARS).
 */
export const BLOCKED_ENV_VARS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'GITHUB_TOKEN',
  'GH_TOKEN',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'STRIPE_SECRET_KEY',
  'NPM_TOKEN',
] as const;

/**
 * Return a shallow-copied environment with sensitive variables removed.
 */
export function createSanitizedEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const key of BLOCKED_ENV_VARS) {
    delete env[key];
  }
  return env;
}

/** The environment without the names that have no value: what a host's launcher takes. */
export function definedEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined));
}

/**
 * What a script of an agent finds on a person's own computer. Everything else stays away, because nobody can know all the names under which people keep what
 * is secret, and `printenv` in a command asks first. Names in capitals: Windows writes some of its own in another way.
 */
const SCRIPT_ENV: ReadonlySet<string> = new Set([
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TERM', 'LANG', 'LANGUAGE', 'TZ', 'TZDIR', 'NO_COLOR', 'FORCE_COLOR',
  // Windows: programs do not start without some of these
  'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT', 'OS', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'USERPROFILE', 'USERNAME', 'HOMEDRIVE', 'HOMEPATH',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432', 'COMMONPROGRAMFILES',
  // Where uv keeps its Pythons
  'UV_PYTHON_INSTALL_DIR', 'UV_PYTHON_PREFERENCE', 'UV_PYTHON_DOWNLOADS', 'XDG_DATA_HOME',
  // NixOS
  'NIX_LD', 'NIX_LD_LIBRARY_PATH', 'LOCALE_ARCHIVE',
]);

export function agentScriptEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(baseEnv).filter(([name]) => SCRIPT_ENV.has(name.toUpperCase()) || /^LC_[A-Z]+$/.test(name)));
}

/** A folder in the data folder, made when it is missing. Scripts write there too: a link that one of them left in its place would lead what is written next somewhere else. */
export function ownFolder(dataDir: string, name: string): string {
  const path = join(resolve(dataDir), name);
  if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === false) rmSync(path, { force: true });
  mkdirSync(path, { recursive: true });
  return path;
}

/** The temporary folder of a session's scripts, inside its data folder; made when it is missing. */
export const scriptTempDir = (dataDir: string): string => ownFolder(dataDir, '.tmp');

export interface ScriptRuntimeEnvOptions {
  language: ScriptRuntimeLanguage;
  dataDir: string;
}

/**
 * Build a sanitized subprocess env with runtime-local cache/temp paths.
 *
 * For Python/uv, redirect caches away from home-directory defaults (e.g. ~/.cache/uv)
 * into the writable session data directory so sandboxed execution remains reliable.
 */
export function createScriptRuntimeEnv(
  options: ScriptRuntimeEnvOptions,
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const env = createSanitizedEnv(baseEnv);
  const dataDir = resolve(options.dataDir);

  const tmpDir = scriptTempDir(dataDir);

  // Shared temp override (helps avoid host temp paths that may be blocked by FS isolation)
  env.TMPDIR = tmpDir;
  env.TMP = tmpDir;
  env.TEMP = tmpDir;

  if (options.language === 'python3') {
    env.UV_CACHE_DIR = ownFolder(dataDir, '.uv-cache');
    env.XDG_CACHE_HOME = ownFolder(dataDir, '.cache');
    env.PYTHONPYCACHEPREFIX = ownFolder(dataDir, '.pycache');
  }

  return env;
}
