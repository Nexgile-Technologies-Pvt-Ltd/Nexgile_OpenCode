/** `text` in at most `max` signs, the last of them "…" when something is left out. An emoji stays whole or goes. */
export function shortText(text: string, max: number): string {
  if (text.length <= max) return text
  const start = text.slice(0, max - 1)
  return `${/[\ud800-\udbff]$/.test(start) ? start.slice(0, -1) : start}…`
}
