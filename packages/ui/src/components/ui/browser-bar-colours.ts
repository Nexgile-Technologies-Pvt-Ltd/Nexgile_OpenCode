/** The relative luminance (0 to 1) of `#rgb`, `#rrggbb` and `rgb()`; null for what is written in another way. */
function luminance(color: string): number | null {
  const hex = /^#(?:([0-9a-f])([0-9a-f])([0-9a-f])[0-9a-f]?|([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})(?:[0-9a-f]{2})?)$/i.exec(color)
  const parts = hex?.slice(1).filter(Boolean).map((part) => Number.parseInt(part.length === 1 ? part + part : part, 16))
    ?? /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(color)?.slice(1).map(Number)
  const [r, g, b] = (parts ?? []).map((part) => { const s = part / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
  return r === undefined || g === undefined || b === undefined ? null : 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** What can be read and seen on the colour that a website gives to the bar of the browser. Above 0.18 black is further
    away from the colour than white. Words need 4.5 to 1 there, signs and the edge of the address 3 to 1. Null for a
    colour that is written in a way that nobody reads here (`oklch`, `hsl`): the bar keeps its own colours then. */
export function coloursOn(color: string) {
  const light = luminance(color)
  if (light === null) return null
  const ink = light < 0.18 ? '255,255,255' : '0,0,0'
  return { words: `rgb(${ink})`, signs: `rgba(${ink},0.8)`, hover: `rgba(${ink},0.1)`, line: `rgba(${ink},0.1)` }
}
