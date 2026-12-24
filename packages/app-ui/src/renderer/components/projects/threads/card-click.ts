/**
 * THR-07: a click on a thread's card opens its pane, a click on something in the card that takes
 * clicks itself does not: its buttons, links and fields, a menu or dialog it opened, and what
 * unfolds (**Setup output**), whose text is there to be read and marked.
 */
export const CARD_CONTROLS = ['button', 'a', 'input', 'textarea', 'select', 'details', '[role="menu"]', '[role="dialog"]'] as const

/** Whether a click on `target` is the card's own, so it opens the thread. */
export function clickOpensThread(target: Pick<Element, 'closest'>): boolean {
  return target.closest(CARD_CONTROLS.join(', ')) === null
}
