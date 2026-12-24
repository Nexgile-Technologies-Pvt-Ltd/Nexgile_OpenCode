/**
 * The person's Settings > Input for a message box that is a plain text area (the coordinator's, a thread's, a side
 * question, an answer): which key sends, spell check, and a capital first letter. The chat's own box
 * (FreeFormInput) reads the same settings.
 */

import { useCallback, type ChangeEvent, type KeyboardEvent } from 'react'
import { sendsMessage } from '@nexgile/ui'
import { useInputSettings } from './useInputSettings'

/** `text` with a capital first letter; the same text where that would change its length (ß). */
export function withCapital(text: string): string {
  const first = text.charAt(0)
  const capital = first.toUpperCase()
  return capital.length === first.length ? capital + text.slice(1) : text
}

export function useMessageBox() {
  const { autoCapitalisation, spellCheck, sendMessageKey } = useInputSettings()
  const sends = useCallback((event: KeyboardEvent) => sendsMessage(event, sendMessageKey), [sendMessageKey])
  /** What was typed, as the box keeps it. */
  const typed = useCallback((event: ChangeEvent<HTMLTextAreaElement>): string => {
    const box = event.target
    const text = autoCapitalisation && !(event.nativeEvent as InputEvent).isComposing ? withCapital(box.value) : box.value
    if (text !== box.value) {
      // Written here and not by React, which would put the caret at the end
      const caret = box.selectionStart
      box.value = text
      box.setSelectionRange(caret, caret)
    }
    return text
  }, [autoCapitalisation])
  return { sends, typed, spellCheck }
}
