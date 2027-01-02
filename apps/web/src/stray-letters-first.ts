/**
 * The place of `stray-letters.ts` among those who hear a key: in front of everything on the page that takes letters for a shortcut, also of what
 * comes with the first page. Its code comes behind that page, which nobody has typed in yet (WEB-12: the shell stays small).
 */
import type { LetterListeners } from './stray-letters'

export function installStrayLetters(): () => void {
  const over = new AbortController()
  let listeners: LetterListeners | null = null
  void import('./stray-letters').then(({ strayLetters }) => {
    if (!over.signal.aborted) listeners = strayLetters()
  }, () => {})
  const onCapture = { capture: true, signal: over.signal }
  window.addEventListener('keydown', (event) => listeners?.keydown(event), onCapture)
  window.addEventListener('keyup', (event) => listeners?.keyup(event), onCapture)
  window.addEventListener('pointerdown', (event) => listeners?.pointerdown(event), onCapture)
  return () => {
    over.abort()
    listeners?.stop()
  }
}
