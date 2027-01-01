/**
 * The keyboard on the screen of a telephone helps with sentences: it begins with a capital letter, and it puts a word that it knows in the place of one that
 * it does not. In a field for a code, an address or the name of a column that makes something wrong out of something right: `acme_orders` becomes
 * "Acme orders", and nobody sees it on a small screen. Such a field says already that no spelling is looked at in it (`spellcheck="false"`), or asks for the
 * keys of an address. Here it says the rest to the keyboard too, for every field of a page, in the moment in which somebody presses it. What a field says by
 * itself holds: `autoCapitalize="words"` for a name.
 */
import { isTypedIn } from './typed-in'

const ADDRESSES = new Set(['email', 'url'])
const ASKS = { autocapitalize: 'none', autocorrect: 'off' } as const

/** Whether what somebody writes there has to arrive letter by letter. */
export const isExact = (field: Element): boolean =>
  field.getAttribute('spellcheck') === 'false' || ADDRESSES.has(field.getAttribute('inputmode') ?? '') || ADDRESSES.has(field.getAttribute('type') ?? '')

export function installAsTyped(target: Document = document): () => void {
  const look = (event: Event): void => {
    const field = event.composedPath()[0]
    if (!(field instanceof Element) || !isTypedIn(field) || !isExact(field)) return
    for (const [name, value] of Object.entries(ASKS)) if (!field.hasAttribute(name)) field.setAttribute(name, value)
  }
  // a press on the field itself comes before the keyboard is asked for; one on its label, or Tab, gives it only the focus
  for (const kind of ['pointerdown', 'focusin']) target.addEventListener(kind, look, true)
  return () => { for (const kind of ['pointerdown', 'focusin']) target.removeEventListener(kind, look, true) }
}
