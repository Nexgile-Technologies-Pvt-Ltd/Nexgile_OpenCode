/** The page of a made file, and how wide a table's columns are on it (SGN-3): the same in a Word file and in a PDF. */

/** A page in twentieths of a point, with its margins; what a table or a picture has to fit in. */
export interface PageSetup {
  width: number
  height: number
  margins: { top: number; right: number; bottom: number; left: number; header: number; footer: number; gutter: number }
}

export const A4: PageSetup = { width: 11906, height: 16838, margins: { top: 1440, right: 1247, bottom: 1304, left: 1247, header: 680, footer: 567, gutter: 0 } }

/** The paper of North America, with the same margins. */
export const LETTER: PageSetup = { ...A4, width: 12240, height: 15840 }

/** The page's width without its margins. */
export const textWidthOf = ({ width, margins }: PageSetup): number => width - margins.left - margins.right - margins.gutter

/** The widest page of each format, in twentieths of a point: 22 inches in Word, 200 in a PDF. */
export const WIDEST_PAGE = { docx: 31_680, pdf: 288_000 } as const
/** What a table's column needs at least, in characters: a word longer than this is broken rather than given more room. */
const LONGEST_WORD = 24
/** The width of a character at the type size of a table (10 pt), in twentieths of a point. */
const CHARACTER = 112
/** How much wider the words of the first row are: a heading is bold. */
const BOLD = 1.15
export const CELL_PADDING = 220
/** The type sizes a table is tried in, one after the other; null is the usual one. */
const TABLE_SIZES = [
  { halfPoints: null, scale: 1 },
  { halfPoints: 17, scale: 0.85 },
  { halfPoints: 15, scale: 0.75 },
] as const

export interface TableLayout {
  /** The columns' widths, in twentieths of a point. */
  widths: number[]
  /** The type size, in half points, when it is smaller than usual. */
  halfPoints: number | null
  /** The page of its own it needs, when it is too wide for the document's also in the smallest type. */
  sheet: PageSetup | null
}

/**
 * How a table with these texts, row by row, is set on `page` with `indent` before it. One that is too wide gets smaller
 * type, and past that a page of its own, on its side and as wide as it needs, so its words are not broken; a table that
 * stands in something else (`indent`) stays where it is.
 */
export function tableLayout(rows: readonly (readonly string[])[], page: PageSetup, indent: number, widest: number): TableLayout {
  const columns = Math.max(1, ...rows.map((r) => r.length))
  const room = textWidthOf(page) - indent
  // the least a column needs is its longest word; past that it gets room by how much it holds
  const least: number[] = Array.from({ length: columns }, () => 3)
  const holds: number[] = Array.from({ length: columns }, () => 3)
  for (const [i, row] of rows.entries()) {
    row.forEach((text, c) => {
      for (const word of text.split(/\s+/)) least[c] = Math.max(least[c]!, Math.min(LONGEST_WORD, charactersWide(word) * (i === 0 ? BOLD : 1)))
      holds[c] = Math.max(holds[c]!, Math.min(80, charactersWide(text)))
    })
  }
  const needs = (scale: number) => least.reduce((sum, chars) => sum + chars * CHARACTER * scale + CELL_PADDING, 0)
  let size: (typeof TABLE_SIZES)[number] = TABLE_SIZES.find((s) => needs(s.scale) <= room) ?? TABLE_SIZES[2]
  let width = room
  let sheet: PageSetup | null = null
  if (needs(size.scale) > room && indent === 0) {
    const own = page.width - textWidthOf(page)
    const sideways = Math.max(page.height, page.width)
    size = TABLE_SIZES.find((s) => needs(s.scale) + own <= sideways) ?? TABLE_SIZES[1]
    const pageWidth = Math.min(widest, Math.max(sideways, Math.ceil(needs(size.scale) + own)))
    width = pageWidth - own
    sheet = { ...page, width: pageWidth, height: Math.min(Math.max(page.width, Math.round(pageWidth * 0.6)), sideways) }
  }
  const minimum = least.map((chars) => chars * CHARACTER * size.scale + CELL_PADDING)
  const smallest = minimum.reduce((a, b) => a + b, 0)
  const wants = holds.map((chars, c) => Math.max(0, chars - least[c]!) + 1)
  const wanted = wants.reduce((a, b) => a + b, 0)
  const squeeze = Math.min(1, width / smallest)
  const spare = Math.max(0, width - smallest)
  return { widths: minimum.map((w, c) => Math.max(200, Math.floor(w * squeeze + (spare * wants[c]!) / wanted))), halfPoints: size.halfPoints, sheet }
}

/** How wide a text is, in characters of the usual width: East Asian ones take two, the widest Latin letters one and a half. */
function charactersWide(text: string): number {
  let n = 0
  for (const char of text) n += /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(char) ? 2 : /[MWmw@%]/.test(char) ? 1.5 : 1
  return n
}
