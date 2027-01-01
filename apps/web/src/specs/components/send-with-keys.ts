import type { KeyboardEvent } from 'react'

/** `onKeyDown` of the form of a comment: Ctrl+Enter, Cmd+Enter on macOS, sends it, as at a document. Enter alone begins a line. */
export function sendWithKeys(event: KeyboardEvent<HTMLFormElement>): void {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.repeat || event.nativeEvent.isComposing || !(event.target instanceof HTMLTextAreaElement)) return
  event.preventDefault()
  event.currentTarget.requestSubmit()
}
