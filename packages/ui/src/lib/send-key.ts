/** Settings > Input > "Send message with": Enter (Shift+Enter starts a line) or Ctrl/⌘+Enter (Enter starts a line). */
export type SendMessageKey = 'enter' | 'cmd-enter'

type KeyPress = {
  key: string
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
  nativeEvent: { isComposing: boolean }
}

/** Whether a key pressed in a message box sends what is in it. Ctrl/⌘+Enter always does, as in the chat's own box. */
export function sendsMessage(event: KeyPress, sendMessageKey: SendMessageKey = 'enter'): boolean {
  // Enter while an input method composes confirms the characters
  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return false
  return event.metaKey || event.ctrlKey || (sendMessageKey === 'enter' && !event.shiftKey)
}
