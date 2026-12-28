/**
 * What a person who opens a file does not see although its text is there (SRC-16): letters in the colour of what is behind
 * them, letters under two points, letters without a colour, and what Word calls hidden text. Instructions to an agent could
 * stand there. The converters put `UNSEEN_START` and `UNSEEN_END` around such words, and `left-out/leave-out.ts` takes them out.
 *
 * A colour counts only when both it and what is behind it are known: white letters on a picture, or in a table whose style
 * colours the rows, stay. What was missed is still data for the agent, and `left-out/patterns.ts` looks at all words.
 */
import { UNSEEN_END, UNSEEN_START } from './marks.ts'
import { attribute, child, children, type XmlElement } from './xml.ts'

/** Red, green and blue, 0 to 255. */
export type Colour = readonly [number, number, number]
export const WHITE: Colour = [255, 255, 255]
export const BLACK: Colour = [0, 0, 0]

/** Letters under this size are a line of dots. */
export const SMALLEST_POINTS = 2

/** `FFFFFF`, `#ffffff` or, as Excel writes it, `FFFFFFFF` with what shows through in front. */
export function hexColour(value: string): Colour | null {
  const hex = /^#?(?:[0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(value)
  return hex && [parseInt(hex[1]!, 16), parseInt(hex[2]!, 16), parseInt(hex[3]!, 16)]
}

/** How bright a colour is to the eye (WCAG 2.2, relative luminance). */
const brightness = (colour: Colour): number => {
  const [r, g, b] = colour.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** Whether letters of one colour on the other are not seen: white on `F2F2F2` is not, light grey `D9D9D9` on white is. */
export function isSameColour(a: Colour | null, b: Colour | null): boolean {
  if (!a || !b || a.some((value, i) => Math.abs(value - b[i]!) > 24)) return false
  const [dark, light] = [brightness(a), brightness(b)].sort((x, y) => x - y) as [number, number]
  return (light + 0.05) / (dark + 0.05) <= 1.15
}

export const asUnseen = (text: string): string => `${UNSEEN_START}${text}${UNSEEN_END}`

/** The colours of a theme (`a:clrScheme`) by their names: `lt1`, `dk1`, `accent1`. */
export function themeColours(theme: XmlElement | null): Map<string, Colour> {
  const found = new Map<string, Colour>()
  for (const named of children(child(child(theme, 'themeElements'), 'clrScheme'))) {
    const [value] = children(named)
    const colour = hexColour(attribute(value, value?.localName === 'sysClr' ? 'lastClr' : 'val'))
    if (colour) found.set(named.localName, colour)
  }
  return found
}
