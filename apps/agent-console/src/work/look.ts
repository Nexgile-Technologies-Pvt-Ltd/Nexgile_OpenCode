/**
 * The colour of a company on the pages for employees. The company gives one, and the roles that the tokens have for it are made from it for light and dark: what
 * has words in it or on it can be read (WCAG AA), whatever colour somebody chose. The button has the colour itself.
 */

type Rgb = readonly [number, number, number]

/** The surfaces of `packages/ui/src/styles/tokens.css` on which the contrast is the least, and how strong the strongest tint of the colour is there. */
export const MODES = {
  light: { surface: '#f2f3f4', paper: '#fcfdfe', tint: 0.2, towards: '#000000' },
  dark: { surface: '#1f2022', paper: '#151618', tint: 0.26, towards: '#ffffff' },
} as const

const [TEXT, SHAPE] = [4.6, 3.1]
/** Below that nobody sees a button on its surface. */
const SEEN = 1.6
const LABELS = ['#ffffff', '#0d0e10', '#000000'] as const

const rgbOf = (hex: string): Rgb => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as unknown as Rgb
const hexOf = (rgb: Rgb): string => `#${rgb.map((one) => Math.round(one).toString(16).padStart(2, '0')).join('')}`
/** `part` of the first over the second, as `color-mix(in srgb, …)` does it. */
const mixed = (top: Rgb, bottom: Rgb, part: number): Rgb => top.map((one, index) => one * part + bottom[index]! * (1 - part)) as unknown as Rgb

const luminance = (rgb: Rgb): number => {
  const [red, green, blue] = rgb.map((one) => (one <= 10.31475 ? one / 3294.6 : ((one / 255 + 0.055) / 1.055) ** 2.4)) as unknown as Rgb
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue
}
export const contrast = (one: string, other: string): number => {
  const [darker, lighter] = [luminance(rgbOf(one)), luminance(rgbOf(other))].sort((a, b) => a - b)
  return (lighter! + 0.05) / (darker! + 0.05)
}

/** The colour, or as little darker or lighter as is needed for this contrast on each of these grounds. */
function readable(colour: string, grounds: readonly string[], towards: string, least: number): string {
  for (let part = 1; part > 0; part -= 0.02) {
    const one = hexOf(mixed(rgbOf(colour), rgbOf(towards), part))
    if (grounds.every((ground) => contrast(one, ground) >= least)) return one
  }
  return towards
}

/** The tokens that have the colour in them. `colour`: `#00857a`. */
export function rolesOf(colour: string, mode: keyof typeof MODES): Record<string, string> {
  const { surface, paper, tint, towards } = MODES[mode]
  const tinted = [surface, paper].map((ground) => hexOf(mixed(rgbOf(colour), rgbOf(ground), tint)))
  const text = readable(colour, [surface, paper, ...tinted], towards, TEXT)
  const shape = readable(colour, [surface, paper, ...tinted], towards, SHAPE)
  const solid = contrast(colour, paper) >= SEEN ? colour : text
  return {
    '--accent': shape, '--accent-raw': colour, '--accent-solid': solid, '--on-accent': LABELS.find((label) => contrast(label, solid) >= 4.5)!,
    '--accent-text': text, '--focus-ring': shape,
  }
}

const styleOf = (selector: string, roles: Record<string, string>): string => `${selector}{${Object.entries(roles).map(([name, value]) => `${name}:${value}`).join(';')}}`

export const isColour = (text: string): boolean => /^#[0-9a-f]{6}$/i.test(text)

/**
 * Gives the page this colour until the function that comes back is called, or what has this class alone. The rules of the Runtime allow no style in a document, and
 * one that a program makes is none.
 */
export function giveColour(colour: string, only?: string): () => void {
  if (!isColour(colour)) return () => {}
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styleOf(only ? `.${only}` : ':root', rolesOf(colour, 'light')) + styleOf(only ? `.dark .${only}` : '.dark', rolesOf(colour, 'dark')))
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((one) => one !== sheet)
  }
}
