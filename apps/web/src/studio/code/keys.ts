/** Ctrl, or Command on a Mac, with a letter: also with Caps Lock, and on a keyboard with other letters, where the place of the key counts. */
export function isKey(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key' | 'code'>, letter: string, withShift = false): boolean {
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey !== withShift) return false
  return event.key.toLowerCase() === letter || (event.code === `Key${letter.toUpperCase()}` && event.key > '\x7f')
}
/** Words in all files. */
export const isFindInFiles = (event: Parameters<typeof isKey>[0]): boolean => isKey(event, 'f', true)
