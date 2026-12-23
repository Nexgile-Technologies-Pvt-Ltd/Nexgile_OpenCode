/**
 * The words of a sheet that nobody who looks at it sees (SRC-16, `unseen.ts`): under two points, or in the colour of their
 * cell. Only text counts: white numbers are how many workbooks keep a value that a formula needs, and the formulas say so.
 *
 * In a table, whose style colours its rows, and where a rule colours cells by their value, what is behind is not known.
 */
import { unescapeXml, xmlAttribute } from '@nexgile/shared/artifact-types/sheet'
import { asUnseen, BLACK, hexColour, isSameColour, SMALLEST_POINTS, WHITE, type Colour } from './unseen.ts'
import { attribute, child, children, parseXml, type XmlElement } from './xml.ts'

/** The first colours of Excel's old palette, and the two that stand for the window's. */
const PALETTE = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF'].map((hex) => hexColour(hex)!)
const indexed = (index: number): Colour | null => (index === 64 ? BLACK : index === 65 ? WHITE : (PALETTE[index < 8 ? index : index - 8] ?? null))
/** The theme's colours in the order Excel counts them. */
const THEME = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6']

/** How letters look: their colour, null when it is not known, and their size in points. */
interface Letters {
  colour: Colour | null
  points: number
}
interface Style extends Letters {
  /** What is behind them; null when it is not known. */
  behind: Colour | null
}

const PLAIN: Style = { colour: BLACK, points: 11, behind: WHITE }

export class SheetLooks {
  readonly #styles: Style[]

  constructor(
    styles: string | null,
    private readonly theme: Map<string, Colour>,
  ) {
    const root = styles === null ? null : parseXml(styles).documentElement
    const list = (name: string) => children(child(root, name))
    const fonts = list('fonts').map((font) => this.#letters(font))
    const fills = list('fills').map((fill) => this.#fill(child(fill, 'patternFill')))
    this.#styles = list('cellXfs').map((xf) => ({ ...(fonts[Number(attribute(xf, 'fontId'))] ?? PLAIN), behind: fills[Number(attribute(xf, 'fillId'))] === undefined ? WHITE : fills[Number(attribute(xf, 'fillId'))]! }))
  }

  #colour(el: XmlElement | null): Colour | null {
    const said = (name: string) => attribute(el, name)
    if (!el || said('auto') !== '') return BLACK
    // a tint makes a theme's colour darker or lighter; a small one cannot be told from none
    if (Math.abs(Number(said('tint'))) > 0.06) return null
    if (said('rgb') !== '') return hexColour(said('rgb'))
    if (said('theme') !== '') return this.theme.get(THEME[Number(said('theme'))] ?? '') ?? null
    return said('indexed') === '' ? null : indexed(Number(said('indexed')))
  }

  #letters = (font: XmlElement | null): Letters => ({ colour: this.#colour(child(font, 'color')), points: Number(attribute(child(font, 'sz'), 'val')) || PLAIN.points })

  #fill(pattern: XmlElement | null): Colour | null {
    const kind = attribute(pattern, 'patternType') || 'none'
    return !pattern ? null : kind === 'none' ? WHITE : kind === 'solid' ? this.#colour(child(pattern, 'fgColor') ?? child(pattern, 'bgColor')) : null
  }

  /** Whether letters are unseen in a cell of a style; `isColoured`: a table or a rule may colour the cell. */
  #isUnseen = ({ colour, points }: Letters, { behind }: Style, isColoured: boolean): boolean => points < SMALLEST_POINTS || (!(isColoured && behind === WHITE) && isSameColour(colour, behind))

  /** A cell's text, between the marks when nobody sees it. */
  shown(text: string, style: number, isColoured: boolean): string {
    const own = this.#styles[style] ?? PLAIN
    return /\p{L}/u.test(text) && this.#isUnseen(own, own, isColoured) ? asUnseen(text) : text
  }

  /** The text of a shared string whose passages have looks of their own; null when they have none. */
  passages(xml: string, style: number, isColoured: boolean): string | null {
    if (!/<rPr\b/.test(xml)) return null
    const cell = this.#styles[style] ?? PLAIN
    return [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<r(?:\s[^>]*)?>([\s\S]*?)<\/r>/g)]
      .map(([, inside]) => {
        const text = unescapeXml(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/.exec(inside!)?.[1] ?? '')
        const own = /<rPr\b[\s\S]*?<\/rPr>/.exec(inside!)?.[0]
        const letters = own ? this.#own(own, cell) : cell
        return /\p{L}/u.test(text) && this.#isUnseen(letters, cell, isColoured) ? asUnseen(text) : text
      })
      .join('')
  }

  /** What a passage says of its letters. One without a colour has the usual one, not its cell's. */
  #own(xml: string, cell: Letters): Letters {
    const size = Number(xmlAttribute(/<sz\b[^>]*>/.exec(xml)?.[0] ?? '', 'val') ?? '')
    const colour = /<color\b[^>]*>/.exec(xml)?.[0]
    return { points: size > 0 ? size : cell.points, colour: this.#colour(colour ? parseXml(colour.replace(/\/?>$/, '/>')).documentElement : null) }
  }
}
