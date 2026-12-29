/**
 * Text that the page puts into a field as if it was typed, as a step of its own for Undo. The browser takes such a text for typing: without
 * this, Chrome, Edge and Safari take back what the person typed before and after it in the same step, and the words of a whole comment go
 * with the table that was pasted into it.
 */

/** Ends the step that the person is typing at. A field for an email address does not say where the caret stands: there it goes on. */
function endStep(field: Element | null): void {
  if (!(field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) || field.selectionStart === null) return
  field.setSelectionRange(field.selectionStart, field.selectionEnd, field.selectionDirection ?? undefined)
}

/** Puts the text where the caret stands, in place of what is marked. False when the browser refuses it. */
export function insertAsStep(text: string): boolean {
  const field = document.activeElement
  endStep(field)
  const isIn = document.execCommand('insertText', false, text)
  if (isIn) endStep(field)
  return isIn
}
