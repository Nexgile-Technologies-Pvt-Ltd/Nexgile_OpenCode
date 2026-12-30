/** A drawn chart as a picture that can be saved and sent: SVG without a script, an address or a font from outside. The colours are those of `packages/ui/src/styles/tokens.css`. */
import type { Drawing, Mark, Paint } from './chart.ts'
import { type Shade, SHADES, type SheetColour } from './contents.ts'
import { escaped } from './escaped.ts'

export const COLOURS: Readonly<Record<'light' | 'dark', Readonly<Record<Paint, string>>>> = {
  light: { green: '#009081', orange: '#d95f1e', blue: '#5468d4', yellow: '#b98500', pink: '#c4417f', purple: '#6a4ca8', red: '#db2c2b', grey: '#a3a7a9', grid: '#e7e8e8', axis: '#b9bcbd', words: '#1a1c1e', pale: '#5d6163', number: '#1a1c1e', ground: '#ffffff' },
  dark: { green: '#0ab3a5', orange: '#e06a2e', blue: '#6f86ee', yellow: '#c48f12', pink: '#dd5c97', purple: '#9a7fe0', red: '#f0605d', grey: '#6a6b6d', grid: '#303234', axis: '#5b5e60', words: '#ececed', pale: '#a9acae', number: '#ececed', ground: '#17181a' },
}
export const FONT = `system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Liberation Sans", Arial, sans-serif`

export interface PictureOptions {
  title: string
  /** Under the chart: where the numbers come from. */
  under?: readonly string[]
  theme?: 'light' | 'dark'
  /** What stands behind the name of each line: "Lamps (EUR)". */
  legend?: (line: { title: string; unit: string | null }) => string
}

const EDGE = 24

const threeOf = (hex: string): number[] => [1, 3, 5].map((from) => parseInt(hex.slice(from, from + 2), 16))
/** A colour of the theme, or a shade of it. */
export function toneOf(of: Readonly<Record<Paint, string>>, paint: Paint, shade?: Shade): string {
  if (shade === undefined) return of[paint]
  const [colour, words, left] = [threeOf(of[paint]), threeOf(of.words), SHADES[shade]]
  return `#${colour.map((one, at) => Math.round(one * left + words[at]! * (1 - left)).toString(16).padStart(2, '0')).join('')}`
}

function markOf(mark: Mark, of: Readonly<Record<Paint, string>>): string {
  const paint = toneOf(of, mark.paint, 'shade' in mark ? mark.shade : undefined)
  switch (mark.kind) {
    case 'box':
      return `<rect x="${mark.x}" y="${mark.y}" width="${mark.width}" height="${mark.height}" fill="${paint}"/>`
    case 'path':
      return mark.as === 'fill' ? `<path d="${mark.d}" fill="${paint}"${mark.isPale ? ' fill-opacity="0.18"' : ''}/>` : `<path d="${mark.d}" fill="none" stroke="${paint}" stroke-width="${mark.as}" stroke-linejoin="round"${mark.isDashed ? ' stroke-dasharray="4 4"' : ''}/>`
    case 'dot':
      return `<circle cx="${mark.x}" cy="${mark.y}" r="${mark.radius}" fill="${paint}"/>`
    case 'words':
      return `<text x="${mark.x}" y="${mark.y}" font-size="${mark.size}" text-anchor="${mark.at}" fill="${paint}">${escaped(mark.text)}</text>`
  }
}

const cut = (text: string, letters: number): string => ([...text].length <= letters ? text : `${[...text].slice(0, letters - 1).join('')}…`)

/** The chart with its title above it and its source under it, so that the picture says by itself what it shows. */
export function pictureOf(drawing: Drawing, { title, under = [], theme = 'light', legend = ({ title: name }) => name }: PictureOptions): { svg: string; width: number; height: number } {
  const of = COLOURS[theme]
  const width = drawing.width + EDGE * 2
  const letters = Math.floor(drawing.width / 7)
  const parts = [`<text x="${EDGE}" y="${EDGE + 14}" font-size="16" font-weight="600" fill="${of.words}">${escaped(cut(title, Math.floor(drawing.width / 9)))}</text>`]
  let y = EDGE + 36
  if (drawing.way !== 'round' && (drawing.lines.length > 1 || drawing.lines[0]?.unit)) {
    let x = EDGE
    for (const line of drawing.lines) {
      const name = cut(legend(line), 40)
      const room = [...name].length * 7 + 32
      if (x > EDGE && x + room > width - EDGE) { x = EDGE; y += 20 }
      parts.push(`<rect x="${x}" y="${y - 9}" width="10" height="10" fill="${toneOf(of, line.colour, line.shade)}"/><text x="${x + 16}" y="${y}" font-size="12" fill="${of.pale}">${escaped(name)}</text>`)
      x += room
    }
    y += 12
  }
  parts.push(`<g transform="translate(${EDGE} ${y})">${drawing.marks.map((mark) => markOf(mark, of)).join('')}</g>`)
  y += drawing.height + 20
  for (const line of under) { parts.push(`<text x="${EDGE}" y="${y}" font-size="12" fill="${of.pale}">${escaped(cut(line, letters))}</text>`); y += 18 }
  const height = y + EDGE - 14
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" font-family="${escaped(FONT)}"><title>${escaped(title)}</title><rect width="${width}" height="${height}" fill="${of.ground}"/>${parts.join('')}</svg>`, width, height }
}

export const colourOf = (colour: SheetColour, theme: 'light' | 'dark' = 'light'): string => COLOURS[theme][colour]
