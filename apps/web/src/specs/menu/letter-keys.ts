/** SHL-1: `G`, then a letter, opens a place of the project. Not while the person writes, and not over a dialog or an open menu. */
import { useEffect, useRef } from 'react'

/** The letter has to follow within this time. */
export const LETTER_WAIT_MS = 1_500

type Key = Pick<KeyboardEvent, 'key' | 'code' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'isComposing' | 'defaultPrevented'>

/** The Latin letter of a key, also on a keyboard of another script, where it is the letter's place that counts; null for any other key. */
export function letterOf(event: Key): string | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented) return null
  return latinOf(event)
}
/** The same with whatever else is pressed, such as Ctrl. */
export function latinOf({ key, code }: Pick<Key, 'key' | 'code'>): string | null {
  if (/^[a-z]$/i.test(key)) return key.toLowerCase()
  // a sign or a digit typed there is that sign: only a letter of another script has the place of a Latin one
  return /^\p{L}$/u.test(key) ? (/^Key([A-Z])$/.exec(code)?.[1]?.toLowerCase() ?? null) : null
}

/** What takes letters itself: fields, the editor, a list that finds by typing. A box that is ticked is no field to write in. */
const TAKES_LETTERS = 'input:not([type="checkbox"], [type="radio"]), textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="listbox"], [role="menu"], [role="tree"], [role="grid"], [role="application"]'

export function takesLetters(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(TAKES_LETTERS) !== null
}

export const isSomethingOpen = () => document.querySelector('dialog[open], [role="dialog"][aria-modal="true"], [role="alertdialog"], [role="menu"]') !== null

/** `open` answers false for a letter without a place. */
export function useLetterKeys(isOn: boolean, open: (letter: string) => boolean): void {
  const latest = useRef(open)
  useEffect(() => void (latest.current = open))
  useEffect(() => {
    if (!isOn) return
    let pressedAt = -Infinity
    const onKeyDown = (event: KeyboardEvent) => {
      // G held down is one press
      if (event.repeat) return
      const letter = letterOf(event)
      const isWaiting = event.timeStamp - pressedAt < LETTER_WAIT_MS
      if (letter === null || takesLetters(event.target) || isSomethingOpen()) {
        // Shift and its like alone leave it as it is; every other key ends it
        if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) pressedAt = -Infinity
        return
      }
      if (isWaiting && latest.current(letter)) {
        pressedAt = -Infinity
        event.preventDefault()
        return
      }
      pressedAt = letter === 'g' ? event.timeStamp : -Infinity
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [isOn])
}
