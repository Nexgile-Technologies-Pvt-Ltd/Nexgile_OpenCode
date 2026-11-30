/** The browser's light or dark preference, in place of the desktop's OS theme (WEB-01). */
import type { WebHostMethods } from './types'

const DARK_QUERY = '(prefers-color-scheme: dark)'

export const systemThemeMethods: WebHostMethods = ({ env }) => ({
  getSystemTheme: async () => env.matchMedia(DARK_QUERY).matches,
  onSystemThemeChange: callback => {
    const query = env.matchMedia(DARK_QUERY)
    const onChange = (event: MediaQueryListEvent) => callback(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  },
})
