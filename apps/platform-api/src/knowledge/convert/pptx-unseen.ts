/**
 * The words of a slide that nobody who sees it can read (SRC-16, `unseen.ts`): under two points, without a colour, or in the
 * colour of what is behind them. That is the fill of their cell or box, or the slide's background where no other shape
 * with a fill and no picture lies there. A gradient, a picture and the style of a table are colours that are not known.
 */
import { shownChildren, type TextLook } from './pptx-text.ts'
import type { Box } from './pptx-order.ts'
import { hexColour, isSameColour, SMALLEST_POINTS, WHITE, type Colour } from './unseen.ts'
import { attribute, child, children, descendants, type XmlElement } from './xml.ts'

const FILLS = new Set(['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill'])
const fillOf = (properties: XmlElement | null) => children(properties).find((el) => FILLS.has(el.localName)) ?? null

/** Styles of tables that colour nothing: "No Style, No Grid" and "No Style, Table Grid". */
const PLAIN_TABLES = new Set(['{2D5ABB26-0587-4C30-8999-92F81FD0307C}', '{5940675A-B579-460E-94D1-54222C63F5DA}'])

/** How a placeholder's name for a colour (`bg1`) is called in the theme when the master does not say. */
const USUAL: Record<string, string> = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' }

/** Whether two boxes have a place in common. */
const touch = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** A shape with what it is made from in the layout and the master, the nearest first. */
export interface Drawn {
  shape: XmlElement
  madeFrom: Array<XmlElement | null>
  /** Null when nobody knows its place. */
  box: Box | null
}

export class SlideLooks {
  /** Those of the shapes that something can stand on. */
  #filled: Drawn[] | undefined

  constructor(
    private readonly theme: Map<string, Colour>,
    /** The slide, its layout and its master, those that there are. */
    private readonly pages: readonly XmlElement[],
    /** Everything that is drawn on them. */
    private readonly drawn: () => readonly Drawn[],
  ) {}

  /** The colour of a fill or a style's reference; null for one with changes (`lumMod`) or something that shows through. */
  #colour(holder: XmlElement | null): Colour | null {
    const [value] = children(holder)
    if (!value || children(value).length > 0) return null
    if (value.localName === 'srgbClr') return hexColour(attribute(value, 'val'))
    if (value.localName === 'sysClr') return hexColour(attribute(value, 'lastClr'))
    if (value.localName !== 'schemeClr') return null
    const name = attribute(value, 'val')
    const maps = [...this.pages.map((page) => child(child(page, 'clrMapOvr'), 'overrideClrMapping')), ...this.pages.map((page) => child(page, 'clrMap'))]
    const mapped = maps.map((map) => attribute(map, name)).find((called) => called !== '')
    return this.theme.get(mapped ?? USUAL[name] ?? name) ?? null
  }

  /** Undefined when the shape has no fill, so that what is behind it is seen. */
  #fill({ shape, madeFrom }: Pick<Drawn, 'shape' | 'madeFrom'>): Colour | null | undefined {
    if (shape.localName === 'pic') return null
    for (const from of [shape, ...madeFrom]) {
      const fill = fillOf(child(from, 'spPr'))
      if (fill) return fill.localName === 'noFill' ? undefined : fill.localName === 'solidFill' ? this.#colour(fill) : null
    }
    const styled = child(child(shape, 'style'), 'fillRef')
    const number = Number(attribute(styled, 'idx') || '0')
    return number === 0 ? undefined : number === 1 ? this.#colour(styled) : null
  }

  #background(): Colour | null {
    for (const page of this.pages) {
      const background = child(child(page, 'cSld'), 'bg')
      const [properties, reference] = [child(background, 'bgPr'), child(background, 'bgRef')]
      if (properties) return this.#colour(child(properties, 'solidFill'))
      // 1001 is the theme's plain fill, the others are gradients and pictures
      if (reference) return attribute(reference, 'idx') === '1001' ? this.#colour(reference) : null
    }
    return WHITE
  }

  /** What is behind the words of a shape. */
  behind(drawn: Drawn): Colour | null {
    const own = this.#fill(drawn)
    if (own !== undefined) return own
    const { box, shape } = drawn
    this.#filled ??= this.drawn().filter(this.#isFilled)
    return this.#filled.some((other) => other.shape !== shape && (!box || !other.box || touch(box, other.box))) ? null : this.#background()
  }

  #isFilled = (drawn: Drawn): boolean => {
    if (drawn.shape.localName !== 'grpSp') return drawn.shape.localName === 'graphicFrame' || this.#fill(drawn) !== undefined
    return descendants(drawn.shape).some((el) => el.localName === 'pic' || (el.localName === 'sp' && this.#fill({ shape: el, madeFrom: [] }) !== undefined))
  }

  /** What is behind the words of a cell; `behind` is what is behind the table. */
  behindCell(table: XmlElement, cell: XmlElement, behind: Colour | null): Colour | null {
    const fill = fillOf(child(cell, 'tcPr'))
    if (fill) return fill.localName === 'noFill' ? behind : fill.localName === 'solidFill' ? this.#colour(fill) : null
    const style = child(child(table, 'tblPr'), 'tableStyleId')?.textContent?.trim() ?? ''
    return style === '' || PLAIN_TABLES.has(style) ? behind : null
  }

  /** Tells for each run whether nobody sees it, on what is behind it. */
  on(behind: Colour | null): TextLook {
    return {
      isUnseen: (run, styles) => {
        const said = [child(run, 'rPr'), ...styles]
        const size = said.map((properties) => attribute(properties, 'sz')).find((sz) => sz !== '')
        if (size !== undefined && Number(size) < 100 * SMALLEST_POINTS) return true
        // a line around the letters shows them
        const line = said.map((properties) => fillOf(child(properties, 'ln'))).find((fill) => fill !== null)
        if (line && line.localName !== 'noFill') return false
        const fill = said.map(fillOf).find((found) => found !== null)
        if (fill?.localName === 'noFill') return true
        if (fill?.localName !== 'solidFill') return false
        const shows = descendants(fill).find((el) => el.localName === 'alpha')
        return (shows !== undefined && Number(attribute(shows, 'val')) <= 5_000) || isSameColour(this.#colour(fill), behind)
      },
      inCell: (table, cell) => this.on(this.behindCell(table, cell, behind)),
    }
  }
}
