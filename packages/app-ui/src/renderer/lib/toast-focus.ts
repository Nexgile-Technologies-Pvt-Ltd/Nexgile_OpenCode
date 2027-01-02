/**
 * Who reads a notice with the keyboard, by Tab or Alt+T, and then goes to a field, stays in that field. The notices' library puts the focus
 * back to where it was before the notice, also when the person has just chosen another place: what they typed next went into the field before.
 *
 * The library may do so where nobody has chosen a place: the notice was closed or went by itself, or the click went beside every field.
 *
 * Tab from the last notice, which is the end of the page, goes on to the window and from there to the start of the page. Put back, the person
 * went in a circle between the notice and the place before it for as long as the notice stood there.
 */
import { useEffect, useState } from 'react'

const LIST = '[data-sonner-toaster]'

export function watchToastFocus(doc: Document = document): () => void {
  let isTab = false
  const pressed = (event: KeyboardEvent) => {
    isTab = event.key === 'Tab'
  }
  const ended = () => {
    isTab = false
  }
  // The library has put the focus back by now: React hears of the event before the document does
  const left = ({ target, relatedTarget: next }: FocusEvent) => {
    if (!(target instanceof Element) || !target.closest(LIST)) return
    if (next instanceof HTMLElement) {
      if (next.closest(LIST)) return
      if (doc.activeElement !== next) next.focus({ preventScroll: true })
      // the notices stand at the end of the page, so Shift+Tab goes to its last button, which may be far below. The library has taken the scrolling away with the focus
      if (isTab) next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    } else if (isTab && doc.activeElement instanceof HTMLElement) doc.activeElement.blur()
  }
  doc.addEventListener('keydown', pressed, true)
  // the key may come up in the window's own bar, where the page does not hear it
  for (const end of ['keyup', 'pointerdown']) doc.addEventListener(end, ended, true)
  doc.addEventListener('focusout', left)
  return () => {
    doc.removeEventListener('keydown', pressed, true)
    for (const end of ['keyup', 'pointerdown']) doc.removeEventListener(end, ended, true)
    doc.removeEventListener('focusout', left)
  }
}

/**
 * Whether the keyboard is in a notice, for `expand` of the notices. Of several the library shows one, and the others without their words behind it. It
 * opens the pile for the pointer and for Alt+T, but not for Tab: whoever came to the button of a notice behind saw neither the button nor the focus.
 */
export function watchFocusInToasts(tell: (isIn: boolean) => void, doc: Document = document): () => void {
  const isInList = (target: EventTarget | null) => target instanceof Element && target.closest(LIST) !== null
  const came = ({ target }: FocusEvent) => tell(isInList(target))
  // where it goes, so that the pile does not close between two buttons of it
  const left = ({ relatedTarget }: FocusEvent) => tell(isInList(relatedTarget))
  doc.addEventListener('focusin', came)
  doc.addEventListener('focusout', left)
  return () => {
    doc.removeEventListener('focusin', came)
    doc.removeEventListener('focusout', left)
  }
}

export function useFocusInToasts(): boolean {
  const [isIn, setIsIn] = useState(false)
  useEffect(() => watchFocusInToasts(setIsIn), [])
  return isIn
}
