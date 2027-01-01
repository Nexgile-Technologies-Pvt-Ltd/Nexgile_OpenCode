/**
 * Settings → Hooks (MSH-17): the machine-wide switches every hook runner reads.
 *
 * - **Enable hooks** (`config.json` `hooksEnabled`, default on): off stops every
 *   hook, in every workspace: hook files, hooks.json, Claude Code and plugin
 *   hooks, a skill's and a custom agent's hooks, and the panel's Run button.
 * - **Log full hook output** (`hooksVerboseLogging`, default off): the Output
 *   panel's Hooks channel gets each run's complete stdout and stderr only while
 *   it is on (hook output routinely carries file paths and diffs). The Hooks
 *   panel's run history keeps the output either way.
 * - `security.allowProjectHooks: false` in the global hooks.json is the
 *   machine-wide policy that stops every project hook, approved or not.
 *
 * Runners read these on every event, so cheap: config.json and the global
 * hooks.json are re-read only when their size or mtime changes.
 */

import { readFileSync, statSync } from '../utils/guarded-fs.ts';
import { join } from 'node:path';
import { resolveConfigDir } from '../config/paths.ts';
import { getGlobalHooksJsonPath, loadHooksJsonFile } from './hooks-file.ts';

export interface HookAppSettings {
  /** Enable hooks (default true). */
  enabled: boolean;
  /** Log full hook output (default false). */
  verboseLogging: boolean;
}

type Stamp = { path: string; mtimeMs: number; size: number } | null;

function stampOf(path: string): Stamp {
  try {
    const stats = statSync(path);
    return { path, mtimeMs: stats.mtimeMs, size: stats.size };
  } catch {
    return null;
  }
}

function sameStamp(a: Stamp, b: Stamp): boolean {
  if (!a || !b) return a === b;
  return a.path === b.path && a.mtimeMs === b.mtimeMs && a.size === b.size;
}

let override: Partial<HookAppSettings> | null = null;
let configCache: { stamp: Stamp; path: string; settings: HookAppSettings } | null = null;
let policyCache: { stamp: Stamp; path: string; allowProjectHooks: boolean } | null = null;

/** Test seam: fixed settings instead of config.json (null goes back to the file). */
export function setHookAppSettingsOverride(settings: Partial<HookAppSettings> | null): void {
  override = settings;
}

function configFilePath(): string {
  return join(resolveConfigDir(), 'config.json');
}

/** The hook switches of config.json (defaults when it is missing or unreadable). */
export function readHookAppSettings(): HookAppSettings {
  const path = configFilePath();
  const stamp = stampOf(path);
  let settings: HookAppSettings;
  if (configCache && configCache.path === path && sameStamp(configCache.stamp, stamp)) {
    settings = configCache.settings;
  } else {
    settings = { enabled: true, verboseLogging: false };
    if (stamp) {
      try {
        const raw = JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>;
        settings = { enabled: raw.hooksEnabled !== false, verboseLogging: raw.hooksVerboseLogging === true };
      } catch {
        // An unreadable config keeps the defaults: hooks on, output not logged
      }
    }
    configCache = { stamp, path, settings };
  }
  return override ? { ...settings, ...override } : settings;
}

/** Whether hooks run at all (Settings → Hooks → Enable hooks). */
export function areHooksEnabled(): boolean {
  return readHookAppSettings().enabled;
}

/** Whether the Output panel gets each hook run's full stdout and stderr. */
export function isHookVerboseLogging(): boolean {
  return readHookAppSettings().verboseLogging;
}

/**
 * Whether this machine's policy lets project hooks run at all: false when the
 * global hooks.json says `security.allowProjectHooks: false`.
 */
export function areProjectHooksAllowedByPolicy(): boolean {
  const path = getGlobalHooksJsonPath();
  const stamp = stampOf(path);
  if (policyCache && policyCache.path === path && sameStamp(policyCache.stamp, stamp)) return policyCache.allowProjectHooks;
  let allowProjectHooks = true;
  if (stamp) {
    try {
      allowProjectHooks = loadHooksJsonFile(path, 'global').security?.allowProjectHooks !== false;
    } catch {
      allowProjectHooks = true;
    }
  }
  policyCache = { stamp, path, allowProjectHooks };
  return allowProjectHooks;
}

/** A note for the Output panel when a run's output is not logged. */
export const HOOK_OUTPUT_NOT_LOGGED_NOTE = 'output not logged (Settings → Hooks → Log full hook output)';
