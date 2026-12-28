/**
 * Breaks the words of the map into lines (MAP-2): an SVG does not do that by itself, and the layout has to know how high a box is before it
 * is drawn. `measure` says how wide a text is; `measurer()` asks the browser, and `estimate` is for a place without one.
 */
import { lettersOf } from '../../format'

export interface Font {
  /** In pixels. */
  size: number
  weight: 400 | 500 | 600
}
export type Measure = (text: string, font: Font) => number

/** Wide enough for the letters of our typeface: a little too wide rather than too narrow. */
export const estimate: Measure = (text, { size, weight }) => {
  let em = 0
  for (const c of text) em += /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/u.test(c) ? 1 : /[ilj.,:;'|!()[\]]/.test(c) ? 0.3 : /[mwMW@%]/.test(c) ? 0.9 : /\p{Lu}/u.test(c) ? 0.7 : c === ' ' ? 0.28 : 0.56
  return em * size * (weight >= 600 ? 1.06 : 1)
}

let context: CanvasRenderingContext2D | null | undefined
/** Measures with the page's own typeface. */
export function measurer(family: string): Measure {
  if (context === undefined) context = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  const canvas = context
  if (!canvas) return estimate
  const known = new Map<string, number>()
  return (text, { size, weight }) => {
    const font = `${weight} ${size}px ${family}`
    const key = `${font}\n${text}`
    const was = known.get(key)
    if (was !== undefined) return was
    if (canvas.font !== font) canvas.font = font
    const width = canvas.measureText(text).width
    known.set(key, width)
    return width
  }
}

/** A word, or one sign of a script that is written without spaces. */
const PIECES = /[\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]|[^\s\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]+|\s+/gu


/** The lines of a text in a width. A word that is wider than that is broken; what has no room in `max` lines ends in "…". */
export function linesOf(text: string, width: number, font: Font, measure: Measure, max = Number.POSITIVE_INFINITY): string[] {
  const fits = (line: string) => measure(line, font) <= width
  const lines: string[] = []
  let line = ''
  const push = () => {
    if (line.trim() !== '') lines.push(line.trim())
    line = ''
  }
  for (const piece of text.trim().match(PIECES) ?? []) {
    if (fits((line + piece).trimEnd())) {
      line += piece
      continue
    }
    if (piece.trim() === '') {
      push()
      continue
    }
    push()
    if (fits(piece)) {
      line = piece
      continue
    }
    for (const letter of lettersOf(piece)) {
      if (line !== '' && !fits(line + letter)) push()
      line += letter
    }
  }
  push()
  if (lines.length <= max) return lines
  const last = lettersOf(lines[max - 1]!)
  while (last.length > 1 && !fits(`${last.join('').trimEnd()}…`)) last.pop()
  return [...lines.slice(0, max - 1), `${last.join('').trimEnd()}…`]
}

/** Whether a text is written from right to left: by its first letter that says so. */
export const isRightToLeft = (text: string): boolean => /^[^\p{L}]*[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/u.test(text)
