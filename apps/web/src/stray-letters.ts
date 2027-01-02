/**
 * Whoever types does not always look at the screen (#2554). The page can take their text away in the middle of a word: a colleague switches the system off, approves
 * the document or answers the question first. What they type on for a moment has no place any more, and the page took it for its shortcuts: "eight" has a G and an H,
 * and opened the Home of the project, and a digit answered the next question.
 *
 * So these letters do nothing (`preventDefault`, which every shortcut asks for), until the person stops for `GOES_ON_MS` or does something else.
 *
 * - Only where the page took the place away: it is gone, or locked. Whoever leaves their text with a click, Escape, Tab, Enter or a shortcut with Ctrl means what
 *   they press next, and a text that is still there was left by them too.
 * - A field that got the focus instead hears every letter.
 */
import { takesLetters } from './specs/menu/letter-keys'

/** Whoever pauses for so long has seen that their text is closed. */
export const GOES_ON_MS = 1_500

const WRITTEN_IN = 'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"]), textarea, [contenteditable]:not([contenteditable="false"])'
const MODIFIERS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'])
const ENDS: ReadonlySet<string> = new Set(['Enter', 'Escape', 'Tab'])

const canBeWrittenIn = (place: Element): boolean => place.isConnected && (place instanceof HTMLInputElement || place instanceof HTMLTextAreaElement ? !place.readOnly && !place.disabled : (place as HTMLElement).isContentEditable)

export function installStrayLetters(): () => void {
  const over = new AbortController()
  const onCapture = { capture: true, signal: over.signal }
  let place: Element | null = null
  let typedAt = -Infinity
  const onKeyDown = (event: KeyboardEvent) => {
    if (MODIFIERS.has(event.key)) return
    const isTyped = !event.metaKey && ((!event.ctrlKey && !event.altKey) || event.getModifierState('AltGraph'))
    if (!isTyped || ENDS.has(event.key)) {
      place = null
      return
    }
    const on = event.target instanceof Element ? event.target.closest(WRITTEN_IN) : null
    if (on && canBeWrittenIn(on)) {
      place = on
      typedAt = event.timeStamp
      return
    }
    if (!place || event.key.length !== 1 || takesLetters(event.target)) return
    if (canBeWrittenIn(place) || event.timeStamp - typedAt >= GOES_ON_MS) {
      place = null
      return
    }
    typedAt = event.timeStamp
    event.preventDefault()
  }
  window.addEventListener('keydown', onKeyDown, onCapture)
  window.addEventListener('pointerdown', () => void (place = null), onCapture)
  return () => over.abort()
}
