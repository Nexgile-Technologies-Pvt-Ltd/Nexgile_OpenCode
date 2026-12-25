/**
 * Who reads a notice with the keyboard, by Tab or Alt+T, and then goes to a field, stays in that field. The notices' library puts the focus
 * back to where it was before the notice, also when the person has just chosen another place: what they typed next went into the field before.
 *
 * The library may do so where nobody has chosen a place: the notice was closed or went by itself, or the click went beside every field.
 */
const LIST = '[data-sonner-toaster]'

export function watchToastFocus(doc: Document = document): () => void {
  const left = ({ target, relatedTarget: next }: FocusEvent) => {
    if (!(target instanceof Element) || !(next instanceof HTMLElement) || !target.closest(LIST) || next.closest(LIST)) return
    // The library has put the focus back by now: React hears of the event before the document does
    if (doc.activeElement !== next) next.focus({ preventScroll: true })
  }
  doc.addEventListener('focusout', left)
  return () => doc.removeEventListener('focusout', left)
}
