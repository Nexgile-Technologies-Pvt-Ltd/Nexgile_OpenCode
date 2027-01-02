/**
 * Whoever types does not always look at the screen (#2554). The page can take their text away in the middle of a word: a colleague switches the system off, approves
 * the document or answers the question first. What they type on for a moment has no place any more, and the page took it for its shortcuts: "eight" has a G and an H,
 * and opened the Home of the project, and a digit answered the next question.
 *
 * So these letters do nothing, until the person stops for `GOES_ON_MS` or does something else: nobody on the page hears of them, not even a card that got the focus
 * instead and whose letters decide something. Firefox presses a button only when the space bar comes up again, so that is held back as well.
 *
 * - Only where the page took the place away: it is gone, or locked. Whoever leaves their text with a click, Escape, Tab, Enter or a shortcut with Ctrl means what
 *   they press next, and a text that is still there was left by them too.
 * - Not everything of that leaves a text. A click into it, and Ctrl with a key that works on the words, go on with it, and so does Enter in a document: a new line.
 * - Whoever was thinking when the text went has not seen it either: the time counts from there, or from their last key if that is later.
 * - A field that got the focus instead hears every letter.
 */
import { latinOf } from '@nexgile/ui/letter-key'
import { isMac } from '@/lib/platform'
import { takesLetters } from './specs/menu/letter-keys'

/** Whoever pauses for so long has seen that their text is closed. */
export const GOES_ON_MS = 1_500

const WRITTEN_IN = 'input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"]), textarea, [contenteditable]:not([contenteditable="false"])'
/** What a click inside of a text means for itself. */
const PRESSED_IN = 'a, button, [contenteditable="false"]'
const MODIFIERS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock'])
const ENDS: ReadonlySet<string> = new Set(['Enter', 'Escape', 'Tab'])
/** What a key is called while an input method or a dead key (the ^ of ê) takes it: a letter as well. */
const ALSO_LETTERS: ReadonlySet<string> = new Set(['Process', 'Dead', 'Unidentified'])
/** With Ctrl or Cmd: bold, italic, underlined, undo, redo, cut, copy, paste and all of it, and the ways through the words. */
const ON_WORDS = /^(?:[abcituvxyz]|Arrow(?:Left|Right|Up|Down)|Backspace|Delete|Home|End)$/

const canBeWrittenIn = (place: Element): boolean => place.isConnected && (place instanceof HTMLInputElement || place instanceof HTMLTextAreaElement ? !place.readOnly && !place.disabled : (place as HTMLElement).isContentEditable)
const isDocument = (place: Element | null): boolean => place !== null && !(place instanceof HTMLInputElement || place instanceof HTMLTextAreaElement)
const textAround = (at: EventTarget | null): Element | null => {
  const on = at instanceof Element ? at.closest(WRITTEN_IN) : null
  return on && canBeWrittenIn(on) ? on : null
}

/** What `stray-letters-first.ts` gives on. */
export interface LetterListeners {
  keydown: (event: KeyboardEvent) => void
  keyup: (event: KeyboardEvent) => void
  pointerdown: (event: PointerEvent) => void
  stop: () => void
}

export function strayLetters(): LetterListeners {
  let place: Element | null = null
  /** When the person last did something in it, or the page took it away. */
  let lastAt = -Infinity
  let isGone = false
  // it runs with every letter, so it asks for no style
  const changes = new MutationObserver(() => {
    const wasGone = isGone
    isGone = place !== null && !(place.isConnected && place.matches(WRITTEN_IN) && !place.matches(':disabled, [readonly]'))
    if (isGone && !wasGone) lastAt = performance.now()
  })
  const goesOnIn = (on: Element | null, at: number) => {
    if (on !== place) {
      isGone = false
      changes.disconnect()
      if (on) changes.observe(document, { subtree: true, childList: true, attributeFilter: ['contenteditable', 'readonly', 'disabled'] })
    }
    place = on
    lastAt = at
  }
  const leave = () => goesOnIn(null, -Infinity)
  /** The keys that did nothing and are still down. */
  const held = new Set<string>()
  const nobodyHears = (event: KeyboardEvent) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  const onKeyDown = (event: KeyboardEvent) => {
    held.delete(event.code)
    if (MODIFIERS.has(event.key)) return
    const on = textAround(event.target)
    // on a Mac, Option writes "@" and "€", and goes word by word
    const isTyped = !event.metaKey && ((!event.ctrlKey && (!event.altKey || isMac)) || event.getModifierState('AltGraph'))
    const isNewLine = event.key === 'Enter' && isTyped && isDocument(on ?? place)
    if (isTyped ? ENDS.has(event.key) && !isNewLine : (event.altKey && !isMac) || !ON_WORDS.test(latinOf(event) ?? event.key)) return leave()
    if (on) return goesOnIn(on, event.timeStamp)
    if (!place || !isTyped || (event.key.length !== 1 && !isNewLine && !ALSO_LETTERS.has(event.key)) || takesLetters(event.target)) return
    if (canBeWrittenIn(place) || event.timeStamp - lastAt >= GOES_ON_MS) return leave()
    lastAt = event.timeStamp
    held.add(event.code)
    nobodyHears(event)
  }
  return {
    keydown: onKeyDown,
    keyup: (event) => void (held.delete(event.code) && nobodyHears(event)),
    pointerdown: ({ target, timeStamp }) => {
      const on = target instanceof Element && target.closest(PRESSED_IN) === null ? textAround(target) : null
      goesOnIn(on, timeStamp)
    },
    stop: () => changes.disconnect(),
  }
}
