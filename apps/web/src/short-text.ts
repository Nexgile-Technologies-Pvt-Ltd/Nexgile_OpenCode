/** The first `max` signs of `text`; half of an emoji at their end goes. */
export function startOf(text: string, max: number): string {
  const start = text.slice(0, max)
  return start.length < text.length && /[\ud800-\udbff]$/.test(start) ? start.slice(0, -1) : start
}

/** `text` in at most `max` signs, the last of them "…" when something is left out. An emoji stays whole or goes. */
export function shortText(text: string, max: number): string {
  return text.length <= max ? text : `${startOf(text, max - 1)}…`
}
