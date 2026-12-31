/** Colours of an email, as numbers: what can be read on what. The formula of WCAG 2.2 for relative luminance and contrast. */

/** Red, green and blue, from 0 to 255. */
export type Colour = readonly [red: number, green: number, blue: number]

/** The names that a style can use. Others are named as not known. */
const NAMES: Readonly<Record<string, string>> = {
  black: '#000000', white: '#ffffff', silver: '#c0c0c0', gray: '#808080', grey: '#808080', maroon: '#800000', red: '#ff0000', purple: '#800080', fuchsia: '#ff00ff', green: '#008000', lime: '#00ff00', olive: '#808000', yellow: '#ffff00',
  navy: '#000080', blue: '#0000ff', teal: '#008080', aqua: '#00ffff', orange: '#ffa500', darkgray: '#a9a9a9', darkgrey: '#a9a9a9', lightgray: '#d3d3d3', lightgrey: '#d3d3d3', dimgray: '#696969', dimgrey: '#696969', whitesmoke: '#f5f5f5', gainsboro: '#dcdcdc',
}

/** `#1f7a4d`, `#fff`, `rgb(31, 122, 77)` or a name. Null: it is none of them, or one can see through it. */
export function readColour(text: string): Colour | null {
  const said = text.trim().toLowerCase()
  const hex = /^#([0-9a-f]{6}|[0-9a-f]{3})$/.exec(NAMES[said] ?? said)?.[1]
  if (hex) {
    const six = hex.length === 3 ? [...hex].map((one) => one + one).join('') : hex
    return [0, 2, 4].map((at) => Number.parseInt(six.slice(at, at + 2), 16)) as unknown as Colour
  }
  const parts = /^rgb\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*\)$/.exec(said)?.slice(1).map(Number)
  return parts?.every((part) => part <= 255) ? (parts as unknown as Colour) : null
}

export const writeColour = (colour: Colour): string => `#${colour.map((part) => part.toString(16).padStart(2, '0')).join('')}`

function luminance(colour: Colour): number {
  const [red, green, blue] = colour.map((part) => {
    const share = part / 255
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4
  }) as unknown as Colour
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}

/** From 1, the same colour, to 21, black on white. */
export function contrastOf(one: Colour, other: Colour): number {
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

export const WHITE: Colour = [255, 255, 255]
export const INK: Colour = [31, 41, 51]
/** What can be read best on this colour: white wherever it is good enough, because it looks calmer on a colour, and else a dark one. Never less than 4.5. */
export function wordsOn(colour: Colour): Colour {
  if (contrastOf(colour, WHITE) >= 4.5) return WHITE
  return contrastOf(colour, INK) >= 4.5 ? INK : [0, 0, 0]
}
/** The colour itself where it can be read on `ground`, and else a step nearer to black or to white that can be. */
export function readableOn(colour: Colour, ground: Colour, least = 4.5): Colour {
  const goal: Colour = luminance(ground) > 0.18 ? [0, 0, 0] : WHITE
  for (let step = 0; step <= 20; step++) {
    const mixed = colour.map((part, at) => Math.round(part + ((goal[at]! - part) * step) / 20)) as unknown as Colour
    if (contrastOf(mixed, ground) >= least) return mixed
  }
  return goal
}
