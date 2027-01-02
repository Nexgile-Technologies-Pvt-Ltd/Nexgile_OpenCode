/** How the words of an element look, as far as it decides whether a person sees them, and whether they still count. */

import { isSignFont } from './sign-fonts.ts'
import { unescaped, withoutNotes } from './signs.ts'

/** Red, green and blue, 0 to 255. */
type Colour = readonly [number, number, number]
const WHITE: Colour = [255, 255, 255]
const BLACK: Colour = [0, 0, 0]
const NAMED: Readonly<Record<string, Colour>> = {
  white: WHITE, black: BLACK, snow: [255, 250, 250], ivory: [255, 255, 240], ghostwhite: [248, 248, 255], whitesmoke: [245, 245, 245], yellow: [255, 255, 0], red: [255, 0, 0], blue: [0, 0, 255], green: [0, 128, 0],
  lime: [0, 255, 0], gray: [128, 128, 128], grey: [128, 128, 128], silver: [192, 192, 192], navy: [0, 0, 128], maroon: [128, 0, 0], purple: [128, 0, 128], teal: [0, 128, 128], orange: [255, 165, 0],
}

export interface Look {
  /** Nothing of it is shown, whatever stands in it. */
  isGone: boolean
  /** Nothing of it is shown, but something in it can be. */
  isInvisible: boolean
  isStruck: boolean
  raised: 'up' | 'down' | null
  /** Its lines and its room are those of the text. */
  isPre: boolean
  points: number
  /** Null: nobody can tell. */
  colour: Colour | 'none' | null
  behind: Colour | null
  /** The font, where it holds signs in place of letters (`signsIn`). */
  signs: string | null
}
export const PLAIN: Look = { isGone: false, isInvisible: false, isStruck: false, raised: null, isPre: false, points: 12, colour: BLACK, behind: WHITE, signs: null }

/** What an element says itself. */
export type Own = { -readonly [Name in Exclude<keyof Look, 'points'>]?: Look[Name] } & { size?: string }
export const lookOf = (around: Look, { size, ...own }: Own): Look => ({
  ...around, ...own,
  isGone: around.isGone || own.isGone === true,
  isStruck: around.isStruck || own.isStruck === true,
  points: size === undefined ? around.points : pointsOf(size, around.points),
})

/** Letters under this size are a line of dots. */
const SMALLEST_POINTS = 2
export const isSeen = ({ isGone, isInvisible, points, colour, behind }: Look): boolean => !isGone && !isInvisible && points >= SMALLEST_POINTS && colour !== 'none' && !isSameColour(colour, behind)

function pointsOf(value: string, around: number): number {
  const size = /(?:^|\s)(\d{0,6}(?:\.\d{1,6})?)(px|pt|em|rem|%)|(?:^|\s)(0)(?=$|[\s/])/.exec(value)
  if (!size) return around
  const [, number, unit] = size
  return number === undefined ? 0 : Number(number) * { px: 0.75, pt: 1, em: around, rem: 12, '%': around / 100 }[unit as 'px']
}

function colourOf(value: string): Colour | 'none' | null {
  if (value === 'transparent') return 'none'
  const hex = /^#([0-9a-f]{3,8})$/.exec(value)?.[1]
  if (hex) {
    const long = hex.length < 6 ? hex.replace(/./g, '$&$&') : hex
    if (long.length === 8 && Number.parseInt(long.slice(6), 16) <= 12) return 'none'
    return [0, 2, 4].map((at) => Number.parseInt(long.slice(at, at + 2), 16)) as unknown as Colour
  }
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:[\s,/]+([\d.]{1,8})(%?))?\s*\)$/.exec(value)
  if (!rgb) return NAMED[value] ?? null
  const shows = rgb[4] === undefined ? 1 : Number(rgb[4]) / (rgb[5] ? 100 : 1)
  return shows <= 0.05 ? 'none' : [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
}
/** How bright a colour is to the eye (WCAG 2.2, relative luminance). */
function brightness(colour: Colour): number {
  const [r, g, b] = colour.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** White on very light grey is not seen, and light grey on white is. */
function isSameColour(a: Look['colour'], b: Colour | null): boolean {
  if (a === null || a === 'none' || b === null || a.some((value, at) => Math.abs(value - b[at]!) > 24)) return false
  const [dark, light] = [brightness(a), brightness(b)].sort((one, other) => one - other) as [number, number]
  return (light + 0.05) / (dark + 0.05) <= 1.15
}

// ── what a style says ─────────────────────────────────────────────────────

/** The properties of a style that matter here, by their names. */
export type Style = Map<string, { value: string; isImportant: boolean }>
const MATTERS = /^(?:display|visibility|opacity|overflow(?:-[xy])?|(?:max-)?(?:height|width)|text-indent|position|left|top|clip|clip-path|transform|text-decoration(?:-line)?|vertical-align|white-space|list-style(?:-type)?|font|font-size|font-family|color|background(?:-color|-image)?)$/
/** Without its comments, and with the letters that it writes as numbers. So "d\\69splay: none" hides something too. */
const plainOf = (css: string): string => unescaped(css.includes('/*') ? withoutNotes(css, ' ') : css)
export function styleOf(text: string): Style {
  const style: Style = new Map()
  for (const one of plainOf(text).split(';')) {
    const at = one.indexOf(':')
    if (at < 0) continue
    const name = one.slice(0, at).trim().toLowerCase()
    if (!MATTERS.test(name)) continue
    const value = one.slice(at + 1, at + 300).trim().toLowerCase()
    const isImportant = /!\s?important$/.test(value)
    if (style.get(name)?.isImportant && !isImportant) continue
    style.set(name, { value: isImportant ? value.slice(0, value.lastIndexOf('!')).trim() : value, isImportant })
  }
  return style
}

const isNothing = (value: string | undefined): boolean => value !== undefined && /^[01](?:\.\d{1,4})?(?:px|pt)?$/.test(value)
/** Far to the left or above, where no window shows it. */
const isFar = (value: string | undefined): boolean => value !== undefined && /^-(?:\d{3,}(?:\.\d{1,4})?(?:px|pt|em|rem|%)|\d{2,}(?:\.\d{1,4})?(?:em|rem))$/.test(value)

/** "bold 7.0pt 'Times New Roman'": the font stands behind its size. */
function familyIn(font: string | undefined): string | undefined {
  const parts = font?.split(/\s+/) ?? []
  const at = parts.findLastIndex((part) => /^(?:\.?\d|(?:xx?-)?(?:small|large)|medium)/.test(part))
  return at < 0 || at === parts.length - 1 ? undefined : parts.slice(at + 1).join(' ')
}

export function ownOf(style: Style): Own {
  const own: Own = {}
  const of = (name: string): string | undefined => style.get(name)?.value
  const shows = of('opacity')
  const cuts = [of('overflow'), of('overflow-x'), of('overflow-y')].some((value) => value?.startsWith('hidden'))
  const isCut = cuts && ['height', 'max-height', 'width', 'max-width'].some((name) => isNothing(of(name)))
  const isAway = /^(?:absolute|fixed)$/.test(of('position') ?? '') && (isFar(of('left')) || isFar(of('top')) || /^rect\(\s*[01](?:px)?[\s,]+[01](?:px)?[\s,]+[01](?:px)?[\s,]+[01](?:px)?\s*\)$/.test(of('clip') ?? ''))
  if (of('display')?.startsWith('none') || (shows !== undefined && /^(?:0?\.0[0-5]?\d*|0)%?$/.test(shows)) || isCut || isAway || isFar(of('text-indent')) || /^inset\((?:50|100)%/.test(of('clip-path') ?? '') || /\bscale\(0(?:\.0+)?\b/.test(of('transform') ?? '')) own.isGone = true
  const visibility = of('visibility')
  if (visibility === 'hidden' || visibility === 'collapse') own.isInvisible = true
  else if (visibility === 'visible') own.isInvisible = false
  if (/\bline-through\b/.test(`${of('text-decoration') ?? ''} ${of('text-decoration-line') ?? ''}`)) own.isStruck = true
  const stands = of('vertical-align')
  if (stands === 'super') own.raised = 'up'
  else if (stands === 'sub') own.raised = 'down'
  const room = of('white-space')
  if (room !== undefined) own.isPre = /^(?:pre|break-spaces)/.test(room)
  const size = of('font-size') ?? of('font')
  if (size !== undefined) own.size = size
  const font = of('font-family') ?? familyIn(of('font'))
  if (font !== undefined && !/^(?:inherit|unset)/.test(font)) own.signs = isSignFont(font) ? font : null
  const colour = of('color')
  if (colour !== undefined && !/^(?:inherit|currentcolor|initial|unset)/.test(colour)) own.colour = colourOf(colour)
  const behind = of('background-color') ?? of('background')
  if (/url\(|gradient\(/.test(`${of('background') ?? ''} ${of('background-image') ?? ''}`)) own.behind = null
  else if (behind !== undefined && !/^(?:none|inherit|initial|unset|transparent)/.test(behind)) {
    const seen = colourOf(behind) ?? colourOf(behind.split(/\s/)[0]!)
    if (seen !== 'none') own.behind = seen
  }
  return own
}
