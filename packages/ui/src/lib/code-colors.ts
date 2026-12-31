/**
 * Code that can be read in every theme. The colours of a highlighter's theme are chosen for the background of that
 * theme, and often only for looks: `github-light` writes numbers in an orange of 3.1:1 on the box that code has in an
 * answer, where text of this size needs 4.5:1 (WCAG AA).
 *
 * So a theme keeps its colours, and only one that is too pale for the background behind the code is moved toward black
 * or white until it can be read. It keeps its hue: a string still looks like a string. The backgrounds come from
 * `code-surface.ts`.
 */
import { bundledThemes, type BundledTheme, type ThemeRegistrationAny } from 'shiki'

export type Rgb = [number, number, number]

/** What text of the size of code needs is 4.5:1 (WCAG AA); the rest is for what is lost when a colour is rounded. */
export const READABLE = 4.55

function parseHex(color: string): Rgb | null {
  const hex = color.trim().replace(/^#/, '')
  if (/^[0-9a-f]{3}$/i.test(hex)) return [0, 1, 2].map(i => Number.parseInt(hex[i]! + hex[i]!, 16)) as Rgb
  if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return [0, 2, 4].map(i => Number.parseInt(hex.slice(i, i + 2), 16)) as Rgb
  return null
}

export function parseColor(color: string): Rgb | null {
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(color.trim())
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : parseHex(color)
}

/** How much `#rrggbbaa` lets through; 1 for every other way to write a colour. */
const alphaOf = (color: string) => (/^#[0-9a-f]{8}$/i.test(color.trim()) ? Number.parseInt(color.trim().slice(7), 16) / 255 : 1)

const luminance = ([r, g, b]: Rgb) => {
  const f = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4) }
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

export const toHex = (rgb: Rgb) => `#${rgb.map(v => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`

/** `share` of `a` and the rest of `b` */
export const mixed = (a: Rgb, b: Rgb, share: number): Rgb => [0, 1, 2].map(i => a[i]! * share + b[i]! * (1 - share)) as Rgb

const BLACK: Rgb = [0, 0, 0]
const WHITE: Rgb = [255, 255, 255]

/**
 * A token colour readable on `background`, or on each of several: the theme's own colour when it already is, else that
 * colour moved toward black or white, in small steps, until it is. Keeps the hue, so the highlighting still means the
 * same.
 */
export function readableTokenColor(color: string, background: string | readonly string[], ratio = READABLE): string {
  const own = parseColor(color)
  const backgrounds = (typeof background === 'string' ? [background] : background).map(parseColor).filter((bg): bg is Rgb => bg !== null)
  if (!own || !backgrounds.length) return color
  const alpha = alphaOf(color)
  const lowest = (fg: Rgb, share: number) => Math.min(...backgrounds.map(bg => contrastRatio(share < 1 ? mixed(fg, bg, share) : fg, bg)))
  if (lowest(own, alpha) >= ratio) return color
  const target = lowest(BLACK, 1) >= lowest(WHITE, 1) ? BLACK : WHITE
  for (let step = alpha < 1 ? 0 : 1; step < 20; step++) {
    const moved = mixed(target, own, step / 20)
    if (lowest(moved, 1) >= ratio) return toHex(moved)
  }
  return toHex(target)
}

type AnyTheme = ThemeRegistrationAny & { name?: string }

const rulesOf = (theme: AnyTheme) => theme.settings ?? theme.tokenColors ?? []

/** Each colour that the theme can write a piece of code in, as the theme spells it. */
export function codeColorsOf(theme: AnyTheme): string[] {
  const colors = new Set<string>()
  const add = (color: unknown) => { if (typeof color === 'string' && parseHex(color)) colors.add(color) }
  add(theme.fg)
  add(theme.colors?.['editor.foreground'])
  for (const rule of rulesOf(theme)) add(rule.settings?.foreground)
  return [...colors]
}

/** The theme's colours that are too pale for one of the backgrounds, each with the one that takes its place. */
export function paleCodeColors(theme: AnyTheme, backgrounds: readonly string[], ratio = READABLE): Record<string, string> {
  const replaced: Record<string, string> = {}
  for (const color of codeColorsOf(theme)) {
    const readable = readableTokenColor(color, backgrounds, ratio)
    if (readable !== color) replaced[color.toLowerCase()] = readable
  }
  return replaced
}

const found = new Map<string, Promise<Record<string, string>>>()

/**
 * For the highlighter's option `colorReplacements`: what makes the theme of this name readable on these backgrounds.
 * Nothing for a theme that does not come with the highlighter, and where no background could be measured.
 */
export function readableCodeColors(theme: string, backgrounds: readonly string[]): Promise<Record<string, string>> {
  const load = bundledThemes[theme as BundledTheme] as (() => Promise<{ default: AnyTheme }>) | undefined
  if (!load || !backgrounds.length) return Promise.resolve({})
  const key = `${theme}|${backgrounds.join('|')}`
  let colors = found.get(key)
  if (!colors) {
    colors = load().then(module => paleCodeColors(module.default, backgrounds))
    // A theme whose file did not arrive is asked for again the next time
    colors.catch(() => found.delete(key))
    found.set(key, colors)
  }
  return colors
}

/** The theme with its pale colours replaced, under another name. */
export function readableTheme<T extends AnyTheme>(theme: T, name: string, backgrounds: readonly string[], ratio = READABLE): T {
  const replaced = paleCodeColors(theme, backgrounds, ratio)
  const of = <C extends string | undefined>(color: C): C => ((color && replaced[color.toLowerCase()]) || color) as C
  const rules = rulesOf(theme).map(rule => (rule.settings?.foreground ? { ...rule, settings: { ...rule.settings, foreground: of(rule.settings.foreground) } } : rule))
  return {
    ...theme,
    name,
    ...(theme.fg ? { fg: of(theme.fg) } : {}),
    ...(theme.colors?.['editor.foreground'] ? { colors: { ...theme.colors, 'editor.foreground': of(theme.colors['editor.foreground']) } } : {}),
    ...(theme.settings ? { settings: rules } : { tokenColors: rules }),
  }
}
