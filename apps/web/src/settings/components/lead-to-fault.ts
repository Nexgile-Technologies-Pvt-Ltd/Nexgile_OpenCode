import { focusFault } from '../../pages/focus-fault'

/**
 * After a press on the button of a dialog that refuses to go on: what has to be changed is mostly above that button, in a low window out of
 * sight. The keyboard goes to the first field that is marked as wrong, unless it stands in one already or the dialog led it somewhere itself:
 * `before` is where it stood at the press. A dialog knows more than the marks: a group of choices, or a file, carries none.
 *
 * `says`: a place of the dialog that is read out (`aria-live`). Whoever presses Enter in the field that is wrong stays in it, and a screen
 * reader says nothing by itself about the words that came under it.
 */
export function leadToFault(form: HTMLFormElement, before: Element | null, says: HTMLElement | null): void {
  if (document.activeElement !== before) return
  // the marks are there once the press is drawn
  requestAnimationFrame(() => {
    if (!form.isConnected || document.activeElement !== before) return
    if (before?.matches('[aria-invalid="true"]')) return says ? say(says, faultOf(before)) : undefined
    focusFault([...form.querySelectorAll<HTMLElement>('[aria-invalid="true"]')].find((one) => one.checkVisibility()))
  })
}

/** What names a fault under a field, beside its hint. */
const FAULT_ID = /-(?:error|problem|fault|wrong|refused|missing|invalid|trouble)$/
/** So long it stands there: whoever reads the dialog line by line finds each fault once, under its field. */
const SAID_MS = 1_000

/** The words of a fault that no place of its own reads out. */
function faultOf(field: Element): string {
  const described = (field.getAttribute('aria-describedby') ?? '').split(/\s+/).map((id) => (FAULT_ID.test(id) ? document.getElementById(id) : null))
  return described.flatMap((one) => (one && !one.closest('[role="alert"], [role="status"], [aria-live]') ? [one.textContent ?? ''] : [])).join(' ').trim()
}

function say(place: HTMLElement, words: string): void {
  if (words === '') return
  place.textContent = words
  setTimeout(() => {
    if (place.textContent === words) place.textContent = ''
  }, SAID_MS)
}
