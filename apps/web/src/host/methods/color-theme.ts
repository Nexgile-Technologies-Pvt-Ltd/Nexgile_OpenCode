/**
 * The person's colour theme in a browser (WEB-02). On a shared runner, `theme:setColorTheme`
 * would change everyone's app and `theme:broadcastPreferences` pushes to every client, so the web
 * app keeps the theme per browser (`nexgile.web.colorTheme.v1`, default as the desktop's) and
 * shares the person's choice between their tabs with `BroadcastChannel('nexgile.web.theme')`
 * (a channel never delivers to the tab that posted, as the desktop's broadcast skips its sender).
 * The workspace's own theme stays the runner's.
 */
import { readStored, writeStored } from './stored-preference'
import type { BroadcastChannelLike, WebHostMethodContext, WebHostMethods } from './types'

export const COLOR_THEME_KEY = 'nexgile.web.colorTheme.v1'
export const THEME_CHANNEL = 'nexgile.web.theme'
/** The desktop's default (`config-defaults.json` `colorTheme`). */
export const DEFAULT_COLOR_THEME = 'default'

type ThemePreferences = { mode: string; colorTheme: string; font: string; motion?: string }

function isPreferences(value: unknown): value is ThemePreferences {
  if (!value || typeof value !== 'object') return false
  const { mode, colorTheme, font, motion } = value as Record<string, unknown>
  return typeof mode === 'string' && typeof colorTheme === 'string' && typeof font === 'string' && (motion === undefined || typeof motion === 'string')
}

export function colorThemeMethods(): WebHostMethods {
  let channel: BroadcastChannelLike | null | undefined
  // The theme for this page when the browser refuses storage
  let pageTheme: string | null = null
  return ({ page }: WebHostMethodContext) => {
    const shared = () => {
      if (channel === undefined) channel = page.broadcastChannel(THEME_CHANNEL)
      return channel
    }
    return {
      getColorTheme: async () => {
        if (pageTheme) return pageTheme
        const stored = readStored(page, COLOR_THEME_KEY)
        return typeof stored === 'string' && stored ? stored : DEFAULT_COLOR_THEME
      },
      setColorTheme: async (themeId: string) => {
        if (typeof themeId !== 'string' || !themeId) throw new Error('A colour theme needs its id')
        pageTheme = writeStored(page, COLOR_THEME_KEY, themeId) ? null : themeId
      },
      broadcastThemePreferences: async preferences => {
        if (isPreferences(preferences)) shared()?.postMessage(preferences)
      },
      onThemePreferencesChange: callback => {
        const bus = shared()
        if (!bus) return () => {}
        const listener = (event: MessageEvent) => {
          if (isPreferences(event.data)) callback(event.data)
        }
        bus.addEventListener('message', listener)
        return () => bus.removeEventListener('message', listener)
      },
    }
  }
}
