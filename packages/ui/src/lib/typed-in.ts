const NOT_TYPED_IN = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])

/** Whether a press on `element` opens the keyboard of a telephone. */
export function isTypedIn(element: Element | null): boolean {
  if (element === null) return false
  if (element.tagName === 'INPUT') return !NOT_TYPED_IN.has((element as HTMLInputElement).type)
  return element.tagName === 'TEXTAREA' || (element as HTMLElement).isContentEditable
}
