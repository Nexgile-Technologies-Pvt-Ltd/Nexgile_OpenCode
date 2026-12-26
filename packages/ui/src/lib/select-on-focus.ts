/**
 * A field whose text is selected as a whole when it gets the focus, such as a browser's address box.
 * The selecting waits for the next task, for the browser sets the caret of a click after the focus.
 */

export interface SelectableField {
  value: string
  select(): void
}

/**
 * What to run in the next task to select the text of `field`, which has just got the focus. By then
 * the field may have lost the focus again (Chromium gives a field the focus when its text is
 * selected), or, when the page was busy, somebody has typed already: the next letter would replace
 * what they typed so far.
 */
export function selectSoon(field: SelectableField, isFocused: () => boolean): () => void {
  const shown = field.value
  return () => {
    if (isFocused() && field.value === shown) field.select()
  }
}
