/**
 * Settings → Browser switches (BRW-01, issue #127), stored in config.json under `browserSettings`.
 * Schema and defaults: ../browser-settings.ts.
 */

import { browserSettingsSchema, normalizeBrowserSettings, type BrowserSettings } from '../browser-settings.ts'
import { loadStoredConfig, saveConfig } from './config-file.ts'
import { getBrowserToolEnabled } from './preferences.ts'

type Listener = (settings: BrowserSettings) => void
const listeners = new Set<Listener>()

/** The Browser settings, defaults filled in. */
export function getBrowserSettings(): BrowserSettings {
  return normalizeBrowserSettings(loadStoredConfig()?.browserSettings)
}

/** Merge `patch` into the stored settings and save. Rejects a field that is not a boolean. */
export function setBrowserSettings(patch: Partial<BrowserSettings>): BrowserSettings {
  const config = loadStoredConfig()
  if (!config) throw new Error('App config is not initialized')
  const next = browserSettingsSchema.parse({ ...normalizeBrowserSettings(config.browserSettings), ...patch })
  config.browserSettings = next
  saveConfig(config)
  for (const listener of listeners) {
    try {
      listener(next)
    } catch {
      // a listener's failure is its own
    }
  }
  // "Check UI changes" decides whether Coding mode sessions get the browser tool.
  import('../../agent/session-scoped-tools.ts').then(m => m.invalidateAllSessionToolsCaches()).catch(() => {})
  return next
}

/** Called after every save in this process. Returns the unsubscribe function. */
export function onBrowserSettingsChanged(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Whether a session with this agent profile gets `browser_tool`: "Let the agent use a browser"
 * must be on, and Coding mode also needs "Check UI changes in the browser" (off, it gets no
 * browser tool at all, as the Coding Agent's Code / Debug / Dev / UI Designer modes).
 */
export function isBrowserToolAvailable(profile?: string): boolean {
  if (!getBrowserToolEnabled()) return false
  return profile !== 'coding' || getBrowserSettings().checkUiChanges
}
