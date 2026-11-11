/**
 * Computer use settings, stored in config.json under `computerUse`.
 */

import { loadStoredConfig, saveConfig } from '../config/storage/config-file.ts';
import {
  DEFAULT_COMPUTER_USE_SETTINGS,
  type ComputerUseMode,
  type ComputerUseSettings,
} from './types.ts';
import { addAppToList, appListIncludes, removeAppFromList } from './app-policy.ts';

function cleanList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  let list: string[] = [];
  for (const entry of value) {
    if (typeof entry === 'string') list = addAppToList(list, entry);
  }
  return list;
}

/** Fill in defaults and drop malformed values. */
export function normalizeComputerUseSettings(stored: Partial<ComputerUseSettings> | undefined | null): ComputerUseSettings {
  const mode: ComputerUseMode = stored?.mode === 'full' ? 'full' : 'background';
  return {
    enabled: stored?.enabled === true,
    mode,
    allowedApps: cleanList(stored?.allowedApps) ?? [...DEFAULT_COMPUTER_USE_SETTINGS.allowedApps],
    blockedApps: cleanList(stored?.blockedApps) ?? [...DEFAULT_COMPUTER_USE_SETTINGS.blockedApps],
  };
}

export function getComputerUseSettings(): ComputerUseSettings {
  return normalizeComputerUseSettings(loadStoredConfig()?.computerUse);
}

export function getComputerUseEnabled(): boolean {
  return getComputerUseSettings().enabled;
}

/**
 * Update computer use settings. Turning it on or off changes the tool list and the
 * system prompt, so the session tool caches are cleared (new turns pick it up).
 */
export function setComputerUseSettings(patch: Partial<ComputerUseSettings>): ComputerUseSettings {
  const config = loadStoredConfig();
  const current = getComputerUseSettings();
  const next = normalizeComputerUseSettings({ ...current, ...patch });
  if (!config) return next;
  config.computerUse = next;
  saveConfig(config);
  if (next.enabled !== current.enabled) {
    // Lazy import to avoid a cycle (storage ← session-scoped-tools ← storage).
    import('../agent/session-scoped-tools.ts').then(m => m.invalidateAllSessionToolsCaches()).catch(() => {});
  }
  return next;
}

/** "Always allow" from a permission prompt: remember the app. */
export function addComputerUseAllowedApp(app: string): ComputerUseSettings {
  const current = getComputerUseSettings();
  if (appListIncludes(current.allowedApps, app)) return current;
  return setComputerUseSettings({ allowedApps: addAppToList(current.allowedApps, app) });
}

export function removeComputerUseAllowedApp(app: string): ComputerUseSettings {
  const current = getComputerUseSettings();
  return setComputerUseSettings({ allowedApps: removeAppFromList(current.allowedApps, app) });
}
