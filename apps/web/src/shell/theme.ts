/**
 * Light or dark on the pages of the shell. The script in `index.html` sets it before the first paint; from then on this follows the
 * device, as Cowork's own theme does while Cowork is open. A person's choice of light or dark in Cowork counts here as well.
 */
import { useLayoutEffect } from 'react'

const DARK = '(prefers-color-scheme: dark)'

/** What the page should be, by the same rule as the script in `index.html`. */
export function wantsDark(): boolean {
  let mode: unknown
  try {
    mode = (JSON.parse(window.localStorage.getItem('craft-theme') || 'null') as { mode?: unknown } | null)?.mode
  } catch { /* storage that cannot be read holds no choice */ }
  return mode === 'dark' || (mode !== 'light' && window.matchMedia(DARK).matches)
}

/**
 * The whole page in the other colours in one step. With the transitions of its links and buttons it is half light and half dark for a
 * moment. In WebKit that lasted: a check of a light page still found the names of the products in the pale letters of the dark one.
 */
function turn(from: 'light' | 'dark', to: 'light' | 'dark'): void {
  const root = document.documentElement
  if (!root.classList.contains(from)) return
  root.classList.add('theme-turns')
  root.classList.replace(from, to)
  // Asking for a size works out every style now, while nothing has a transition
  void document.body.offsetHeight
  root.classList.remove('theme-turns')
}

/** `alwaysLight`: the pages where a person signs in. */
export function useShellTheme(alwaysLight: boolean): void {
  useLayoutEffect(() => {
    const root = document.documentElement
    if (alwaysLight) {
      turn('dark', 'light')
      return () => { if (wantsDark()) turn('light', 'dark') }
    }
    const follow = () => {
      // A colour theme of Cowork may allow only the dark mode: Cowork, which stays open behind the page, looks after it
      if (root.dataset.theme || root.dataset.scenic) return
      if (wantsDark()) turn('light', 'dark')
      else turn('dark', 'light')
    }
    const device = window.matchMedia(DARK)
    device.addEventListener('change', follow)
    return () => device.removeEventListener('change', follow)
  }, [alwaysLight])
}
