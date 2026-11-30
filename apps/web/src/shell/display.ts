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

/** The props of an element that shows a name: the short text, and the whole name as its title when cut. */
export function nameProps(value: string, max = NAME_MAX_CHARS): { children: string; title?: string } {
  const text = shortName(value, max)
  return text === value ? { children: text } : { children: text, title: value }
}
