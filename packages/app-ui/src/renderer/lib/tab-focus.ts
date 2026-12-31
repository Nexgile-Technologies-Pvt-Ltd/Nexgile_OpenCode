/**
 * Whose key Tab is. The app gave it a meaning of its own everywhere outside text fields (the next zone: sidebar, list,
 * message box), and Shift+Tab too (the next permission mode), so a person without a mouse went round between three
 * places and never reached the model, the permission mode or the buttons of a chat's header. Once a control has the
 * focus, both keys are the browser's: the next and the previous control.
 */

type FocusedElement = Pick<Element, 'tagName'> & { isContentEditable?: boolean }

const PAGE_TAGS = new Set(['BODY', 'HTML'])

/** Whether something of the page has the focus, not the page as a whole. */
export function controlHasFocus(active: FocusedElement | null = document.activeElement): boolean {
  return !!active && !PAGE_TAGS.has(active.tagName.toUpperCase())
}

/** Whether Shift+Tab is the message box's "next permission mode": in the box itself, or with nothing focused. */
export function shiftTabCyclesPermissionMode(active: FocusedElement | null = document.activeElement): boolean {
  return !controlHasFocus(active) || (active as HTMLElement).isContentEditable === true
}

/** Gives the focus to the first control inside `root` that takes it: one that is hidden or switched off does not. */
export function focusFirstControl(root: HTMLElement | null): boolean {
  for (const control of root?.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex="0"]') ?? []) {
    control.focus()
    if (control.ownerDocument.activeElement === control) return true
  }
  return false
}
