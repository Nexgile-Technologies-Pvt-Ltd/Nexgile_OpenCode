/**
 * Settings → Browser (BRW-01, issue #127): the switches the Nexgile Coding Agent keeps under
 * `settings.json` → `browser.*`, stored here in config.json under `browserSettings`.
 *
 * "Let the agent use a browser" is `browserToolEnabled` (it predates this page), the browser
 * choice (built-in or Chrome through the extension) is `agentBrowser`, and the site lists are
 * `browserSitePolicy`; the rest is here.
 *
 * Pure and browser-safe: the renderer reads the defaults and the schema too.
 */

import { z } from 'zod'

export const browserSettingsSchema = z.object({
  /** Use the browser installed on this machine (the user's Chrome, through the extension). Off: always the built-in one. */
  useSystemChrome: z.boolean(),
  /** After Coding mode changes a page the app shows, the agent opens it and checks it. Off: Coding mode gets no browser tool. */
  checkUiChanges: z.boolean(),
  /** Pointer, click ripple and target outline in the browser, with a short pause per action. */
  showActions: z.boolean(),
  /** Let a browser session move to its own window (Pop out). Off: every session stays in the Browser panel. */
  window: z.boolean(),
  /** On: the agent's sessions open in the Browser panel. Off: in their own window (needs `window`). */
  inlinePanel: z.boolean(),
})
export type BrowserSettings = z.infer<typeof browserSettingsSchema>

/**
 * Defaults. `inlinePanel` is on, unlike the Coding Agent (off there): the docked Browser panel is
 * how this app has always shown the agent's browser, and changing it would be a regression.
 */
export const DEFAULT_BROWSER_SETTINGS: BrowserSettings = {
  useSystemChrome: true,
  checkUiChanges: true,
  showActions: true,
  window: true,
  inlinePanel: true,
}

/** What Settings > Browser reads and the renderer is pushed on every change. */
export interface BrowserSettingsState {
  settings: BrowserSettings
  /** "Let the agent use a browser" (`browserToolEnabled`). */
  enabled: boolean
}

/** Stored settings, with every missing or invalid field taken from the defaults. */
export function normalizeBrowserSettings(stored: unknown): BrowserSettings {
  const out: BrowserSettings = { ...DEFAULT_BROWSER_SETTINGS }
  if (!stored || typeof stored !== 'object') return out
  const record = stored as Record<string, unknown>
  for (const key of Object.keys(DEFAULT_BROWSER_SETTINGS) as Array<keyof BrowserSettings>) {
    if (typeof record[key] === 'boolean') out[key] = record[key] as boolean
  }
  return out
}

/** Whether the agent's sessions open in their own window rather than the Browser panel. */
export function agentSessionsOpenInWindow(settings: BrowserSettings): boolean {
  return settings.window && !settings.inlinePanel
}

/** The milliseconds each agent action pauses so the user can follow it ("Show what the agent does"). */
export const SHOW_ACTIONS_PAUSE_MS = 300
