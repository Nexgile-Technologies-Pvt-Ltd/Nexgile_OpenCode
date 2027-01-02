/**
 * The start in a browser that is not the newest (docs/agents/console.md#browsers). What is only a small function is filled in, and what cannot be is looked
 * at here: without it somebody would see pages on which nothing is marked as chosen, or words that nobody can read, and take it for what the page says.
 * It is a file of its own, because most people never need it and a start has little room (`scripts/size-budget.ts`).
 */
import '@nexgile/ui/older-browsers'

/** What answers whether a browser knows a style. */
export type Supports = Pick<typeof CSS, 'supports'>

/** With the first versions of Chrome, Firefox and Safari that have it. */
const NEEDED: ReadonlyArray<(css: Supports, intl: object) => boolean> = [
  // 105, 121, 15.4: what is chosen, and where the keyboard is
  (css) => css.supports('selector(:has(a))'),
  // 111, 113, 16.2: the grounds behind words
  (css) => css.supports('color', 'color-mix(in oklab, red, blue)'),
  // 105, 110, 16: tables in a narrow place
  (css) => css.supports('container-type', 'inline-size'),
  // 87, 125, 14.1
  (_, intl) => 'Segmenter' in intl,
]

export const isTooOld = (css: Supports = CSS, intl: object = Intl): boolean => !NEEDED.every((is) => is(css, intl))

/** In both languages, as the sentence in `index.html`: the texts of the Console come after this. */
export const TOO_OLD = {
  en: 'This browser is too old for the Nexgile Console. Use Chrome or Edge 113, Firefox 125, Safari 16.4, or a newer version.',
  de: 'Dieser Browser ist zu alt für die Nexgile Console. Nehmen Sie Chrome oder Edge 113, Firefox 125, Safari 16.4 oder eine neuere Version.',
}

export function beginInOlder(start: () => void): void {
  if (!isTooOld()) return start()
  const box = document.querySelector<HTMLElement>('.not-begun')!
  box.replaceChildren(...Object.entries(TOO_OLD).map(([lang, textContent]) => Object.assign(document.createElement('p'), { lang, textContent })))
  // at once, and not after the 15 seconds
  Object.assign(box.style, { animation: 'none', visibility: 'visible' })
}
