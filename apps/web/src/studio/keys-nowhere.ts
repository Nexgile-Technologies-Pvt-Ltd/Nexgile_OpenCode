/**
 * Keys that a part of the page listens to, while nothing has the focus. Safari gives the focus to no button that a mouse pressed, and a button that goes away with its press
 * takes it along in every browser: then Ctrl+S would be the one of the browser, and Ctrl+Z nothing at all. What has the focus tells the part itself, and a dialog has keys of its own.
 */
import { useEffect, useRef } from 'react'
import { isFocusLost } from '@nexgile/ui/focus-soon'

export function useKeysNowhere(onKey: (event: KeyboardEvent) => void): void {
  const now = useRef(onKey)
  useEffect(() => { now.current = onKey })
  useEffect(() => {
    const tell = (event: KeyboardEvent) => {
      // A heading can hold the place of a focus that was lost, also one of the part itself, which has had the key then
      if (!event.defaultPrevented && isFocusLost() && document.querySelector('dialog[open], [aria-modal="true"]') === null) now.current(event)
    }
    window.addEventListener('keydown', tell)
    return () => window.removeEventListener('keydown', tell)
  }, [])
}
