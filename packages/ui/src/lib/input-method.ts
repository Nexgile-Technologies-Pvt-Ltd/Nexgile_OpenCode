/** The key belongs to an input method; Safari says so by the code 229 only, for the Enter that ends a word. */
export const isInputMethodKey = (event: Pick<KeyboardEvent, 'isComposing' | 'keyCode'>): boolean => event.isComposing || event.keyCode === 229

const isField = (target: EventTarget | null): boolean => target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement

/**
 * Leaves the keys of an input method to it. Who writes Japanese, Chinese or Korean picks the word they mean with Enter
 * and the arrows, and gives it up with Escape: a field that saves with Enter saved the half of a name, a menu over a
 * box picked the entry under its cursor, and Escape closed the dialog. No handler of a page gets such a key of a field
 * (the chat's box and the editors, which are no fields, look themselves). The browser still gets it.
 */
export function installInputMethodKeys(target: Window = window): () => void {
  const leave = (event: KeyboardEvent) => {
    if (isInputMethodKey(event) && isField(event.target)) event.stopImmediatePropagation()
  }
  target.addEventListener('keydown', leave, { capture: true })
  return () => target.removeEventListener('keydown', leave, { capture: true })
}
