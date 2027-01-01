/** The colours that the page has now: the editor in the panel has the same, also when the page turns while it is open (`editor.js` in its page hears them). */
import { useSyncExternalStore } from 'react'

export const themeHere = (): 'light' | 'dark' => (document.documentElement.classList.contains('dark') ? 'dark' : 'light')

const watch = (hear: () => void): (() => void) => {
  const observer = new MutationObserver(hear)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => { observer.disconnect() }
}

export const useThemeHere = (): 'light' | 'dark' => useSyncExternalStore(watch, themeHere, () => 'light')
