/**
 * A form that is not sent because something in it is missing or wrong says so beside the field. Whoever hears the page would hear nothing: the
 * focus is still on the button. So the first field that is wrong gets it, and is read out with what is wrong about it.
 *
 * It holds for every form of Studio (`routes.tsx`) that marks its fields with `aria-invalid` and is sent with a submit button or Enter. A page
 * that moves the focus itself is faster and is left alone. What the server refuses is not meant: `Refused` says that by itself.
 */
import { isFocusLost } from '@nexgile/ui/focus-soon'

const TAKES_FOCUS = ':is(input, select, textarea, [tabindex]):not(:disabled)'

function firstWrong(form: Element): HTMLElement | null {
  for (const one of form.querySelectorAll<HTMLElement>('[aria-invalid="true"]')) {
    // "Choose who was right" belongs to the group. Its first choice is where the keys choose one
    const place = one.matches(TAKES_FOCUS) ? one : one.querySelector<HTMLElement>(TAKES_FOCUS)
    if (place) return place
  }
  return null
}

/** Call it at the press. React has drawn what is wrong by the next frame. */
export function toFirstWrong(form: Element | null): void {
  const had = document.activeElement
  requestAnimationFrame(() => {
    if (!form || !(isFocusLost() || document.activeElement === had)) return
    const field = firstWrong(form)
    // The focus is on it already, after Enter: it goes and comes back, and with it what is wrong now is read out
    if (field && field === document.activeElement) field.blur()
    field?.focus()
  })
}

/** For all forms while Studio is open, also those of dialogs, which stand outside of its page. Returns its end. */
export function watchForms(): () => void {
  const onSubmit = ({ target }: Event) => toFirstWrong(target as Element)
  // before React: a dialog keeps the event to itself
  document.addEventListener('submit', onSubmit, true)
  return () => document.removeEventListener('submit', onSubmit, true)
}
