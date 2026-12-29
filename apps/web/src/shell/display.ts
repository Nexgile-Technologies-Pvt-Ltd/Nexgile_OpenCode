/**
 * Names other people chose (an organisation's, an inviter's, a display name) as the shell's pages
 * show them (WEB-03 step 9.5): always React text, never HTML, cut to 80 characters with an
 * ellipsis; the element's `title` keeps the whole value.
 */

/** Most characters of a name a page shows before it is cut. */
export const NAME_MAX_CHARS = 80

/** `value` cut to `max` characters (code points, so an emoji is never split) with `…` when longer. */
export function shortName(value: string, max = NAME_MAX_CHARS): string {
  const chars = Array.from(value)
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : value
}

/**
 * The props of an element that shows a name: the short text, the whole name as its title when cut, and the direction that the name is written in.
 * A text of several names that are set apart already ({@link apart}) keeps the direction of the page.
 */
export function nameProps(value: string, max = NAME_MAX_CHARS): { children: string; title?: string; dir?: 'auto' } {
  const text = shortName(value, max)
  return { children: text, ...(text === value ? {} : { title: value }), ...(value.includes('\u2068') ? {} : { dir: 'auto' }) }
}

/** A letter that is written from right to left, of Arabic, Hebrew and their neighbours. */
const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u

/**
 * A name as it goes into a sentence or beside another name in one text. A name written from right to left is set apart from the words around it
 * (Unicode's first-strong isolate), which else change places with its brackets and numbers; every other name stays as it is.
 * Only for text that people read: never for a value that is saved, compared or sent.
 */
export const apart = (name: string): string => (RIGHT_TO_LEFT.test(name) ? `\u2068${name}\u2069` : name)
