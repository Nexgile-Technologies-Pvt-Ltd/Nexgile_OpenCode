/**
 * App-wide memory settings (Settings → Memory), stored in config.json under `memory`.
 */

import {
  DEFAULT_MEMORY_SETTINGS,
  isMemoryMode,
  type MemorySettings,
} from '@nexgile/session-tools-core';
import { loadStoredConfig, saveConfig } from '../config/storage/config-file.ts';

export function getMemorySettings(): MemorySettings {
  const stored = loadStoredConfig()?.memory;
  return {
    mode: isMemoryMode(stored?.mode) ? stored.mode : DEFAULT_MEMORY_SETTINGS.mode,
    includeSensitive: typeof stored?.includeSensitive === 'boolean' ? stored.includeSensitive : DEFAULT_MEMORY_SETTINGS.includeSensitive,
  };
}

/**
 * Change the memory settings. Session tool lists are rebuilt on the next turn of every
 * session, so a mode change withholds (or offers) the memory tools right away.
 */
export function setMemorySettings(patch: Partial<MemorySettings>): MemorySettings {
  const config = loadStoredConfig();
  const next: MemorySettings = { ...getMemorySettings() };
  if (patch.mode !== undefined) {
    if (!isMemoryMode(patch.mode)) throw new Error(`Invalid memory mode: ${String(patch.mode)}`);
    next.mode = patch.mode;
  }
  if (patch.includeSensitive !== undefined) next.includeSensitive = patch.includeSensitive === true;
  if (!config) return next;
  config.memory = { mode: next.mode, includeSensitive: next.includeSensitive };
  saveConfig(config);
  // Lazy import: session-scoped-tools imports config storage.
  import('../agent/session-scoped-tools.ts').then(m => m.invalidateAllSessionToolsCaches()).catch(() => {});
  return next;
}
