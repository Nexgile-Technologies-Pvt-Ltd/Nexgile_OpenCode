/**
 * Threads settings (THR-01, issue #142), stored in config.json under `threads`.
 * Schema, defaults and limits: ../../threads/settings.ts.
 */

import { applyThreadsSettingsPatch, normalizeThreadsSettings, type ThreadsSettings } from '../../threads/settings.ts'
import { loadStoredConfig, saveConfig } from './config-file.ts'

type Listener = (settings: ThreadsSettings) => void
const listeners = new Set<Listener>()

/** The Threads settings, defaults filled in. */
export function getThreadsSettings(): ThreadsSettings {
  return normalizeThreadsSettings(loadStoredConfig()?.threads)
}

/** Merge `patch` into the stored settings and save. Throws on a field that is not valid. */
export function setThreadsSettings(patch: Partial<ThreadsSettings>): ThreadsSettings {
  const config = loadStoredConfig()
  if (!config) throw new Error('App config is not initialized')
  const next = applyThreadsSettingsPatch(normalizeThreadsSettings(config.threads), patch)
  config.threads = next
  saveConfig(config)
  for (const listener of listeners) {
    try {
      listener(next)
    } catch {
      // a listener's failure is its own
    }
  }
  return next
}

/** Called after every save in this process. Returns the unsubscribe function. */
export function onThreadsSettingsChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
