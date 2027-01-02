/**
 * The words of a Word file that a person who opens it does not see (SRC-16, `unseen.ts`): hidden text (`w:vanish`), letters
 * under two points, without a colour, or in the colour of what is behind them: of the text's own shading, its paragraph's,
 * its cell's, its table's or the page's.
 *
 * What stands in a text box or in a table whose style has shading is on a colour that is not known here.
 *
 * And the letters that are signs in their font: a tick is an "ü" in Wingdings.
 */
import { isSignFont, signsIn } from '@nexgile/agent-spec/page-looks'
import { BLACK, hexColour, isSameColour, SMALLEST_POINTS, type Colour } from './unseen.ts'
import { UNSEEN_END, UNSEEN_START } from './marks.ts'
import { allOf, hasWords, isWord, MOST_BASED_ON, onOff, runsOf, runText, textRun } from './word-xml.ts'
import { attribute, child, children, descendants, type XmlDocument, type XmlElement, type XmlNode } from './xml.ts'

/** The colours of `w:highlight`. */
const HIGHLIGHTS: Record<string, string> = {
  black: '000000', blue: '0000FF', cyan: '00FFFF', green: '00FF00', magenta: 'FF00FF', red: 'FF0000', yellow: 'FFFF00', white: 'FFFFFF',
  darkBlue: '000080', darkCyan: '008080', darkGreen: '008000', darkMagenta: '800080', darkRed: '800000', darkYellow: '808000', darkGray: '808080', lightGray: 'C0C0C0',
}

/** What is behind some text: a colour, null when it cannot be told, and undefined when nothing is said here. */
type Behind = Colour | null | undefined

function shading(properties: XmlElement | null): Behind {
  const shade = child(properties, 'shd')
  if (!shade) return undefined
  const [pattern, fill] = [attribute(shade, 'val') || 'clear', attribute(shade, 'fill')]
  if (pattern === 'nil') return undefined
  if (pattern === 'solid') return hexColour(attribute(shade, 'color')) ?? BLACK
  if (pattern !== 'clear') return null
  return fill === '' || fill === 'auto' ? undefined : hexColour(fill)
}

function highlight(properties: XmlElement | null): Behind {
  const name = attribute(child(properties, 'highlight'), 'val')
  return name === '' || name === 'none' ? undefined : hexColour(HIGHLIGHTS[name] ?? '')
}

/** The first of the properties that says something. */
function firstSaid<T>(all: ReadonlyArray<XmlElement | null>, read: (properties: XmlElement | null) => T | undefined): T | undefined {
  for (const properties of all) {
    const said = read(properties)
    if (said !== undefined) return said
  }
  return undefined
}

/** Word has a font for the letters that every computer knows (`ascii`), and one for all others, as "ü" and the signs by their number. */
const fontIn = (properties: XmlElement | null, kind: 'ascii' | 'hAnsi'): string | undefined => {
  const fonts = child(properties, 'rFonts')
  return attribute(fonts, `${kind}Theme`) === '' ? attribute(fonts, kind) || undefined : ''
}

export class WordLooks {
  readonly #styles = new Map<string, XmlElement>()
  readonly #chains = new Map<string, XmlElement[]>()
  readonly #defaults: XmlElement | null
  /** The style of a paragraph that names none. */
  readonly #plain: string = ''
  /** Whether a style has a font of signs. */
  readonly hasSigns: boolean = false

  constructor(
    styles: XmlDocument | null,
    /** The colour of the pages. */
    private readonly page: Colour,
  ) {
    for (const style of children(styles?.documentElement)) {
      const id = attribute(style, 'styleId')
      if (!isWord(style, 'style') || !id || this.#styles.has(id)) continue
      this.#styles.set(id, style)
      this.hasSigns ||= (['ascii', 'hAnsi'] as const).some((kind) => isSignFont(fontIn(child(style, 'rPr'), kind) ?? ''))
      if (attribute(style, 'type') === 'paragraph' && ['1', 'true', 'on'].includes(attribute(style, 'default'))) this.#plain = id
    }
    this.#defaults = child(child(child(styles?.documentElement, 'docDefaults'), 'rPrDefault'), 'rPr')
  }

  /** A style and those it is based on, the nearest first. */
  #chain(id: string): XmlElement[] {
    let chain = this.#chains.get(id)
    if (!chain) {
      const found = new Set<XmlElement>()
      for (let style = this.#styles.get(id); style && !found.has(style) && found.size < MOST_BASED_ON; style = this.#styles.get(attribute(child(style, 'basedOn'), 'val'))) found.add(style)
      this.#chains.set(id, (chain = [...found]))
    }
    return chain
  }

  /** Whether a table's style colours some of its cells. */
  #isShaded = (table: XmlElement): boolean => this.#chain(attribute(child(child(table, 'tblPr'), 'tblStyle'), 'val')).some((style) => descendants(style).some((el) => isWord(el, 'shd') && shading(el.parentNode as XmlElement) !== undefined))

  /** What is behind a paragraph. */
  #behind(paragraph: XmlElement, styles: readonly XmlElement[]): Colour | null {
    const own = firstSaid([child(paragraph, 'pPr'), ...styles.map((style) => child(style, 'pPr'))], shading)
    if (own !== undefined) return own
    for (let at: XmlNode | null = paragraph.parentNode; at; at = at.parentNode) {
      const el = at as XmlElement
      if (el.localName === 'txbxContent') return null
      const said = el.localName === 'tc' ? shading(child(el, 'tcPr')) : el.localName === 'tbl' ? (shading(child(el, 'tblPr')) ?? (this.#isShaded(el) ? null : undefined)) : undefined
      if (said !== undefined) return said
    }
    return this.page
  }

  /** What is said of a run, the nearest first. */
  #saidOf(run: XmlElement, styles: readonly XmlElement[]): Array<XmlElement | null> {
    const own = child(run, 'rPr')
    return [own, ...this.#chain(attribute(child(own, 'rStyle'), 'val')).map((style) => child(style, 'rPr')), ...styles.map((style) => child(style, 'rPr')), this.#defaults]
  }

  /** Writes the signs that a person sees in place of their letters. */
  #writeSigns(run: XmlElement, styles: readonly XmlElement[]): void {
    for (const el of children(run)) {
      if (isWord(el, 'sym')) {
        const [font, number] = [attribute(el, 'font'), Number.parseInt(attribute(el, 'char'), 16)]
        if (!(number > 0 && number <= 0xffff)) continue
        // the number can stand there without the 0xf000 that belongs to it
        const letter = String.fromCharCode(number <= 0xff && isSignFont(font) ? 0xf000 + number : number)
        const sign = signsIn(font, letter)
        if (sign === letter) continue
        run.insertBefore(textRun(run, sign).firstChild!, el)
        run.removeChild(el)
      } else if (isWord(el, 't') || isWord(el, 'delText')) {
        const text = el.textContent ?? ''
        const font = firstSaid(this.#saidOf(run, styles), (p) => fontIn(p, /^[\0-\x7f]*$/.test(text) ? 'ascii' : 'hAnsi'))
        const seen = signsIn(font ?? '', text)
        if (seen !== text) el.textContent = seen
      }
    }
  }

  /** Puts the marks around each run of the document that nobody sees. `hasSigns`: some of its letters may be signs. */
  markUnseen(document: XmlDocument, hasSigns = false): void {
    for (const paragraph of allOf(document, 'p')) {
      const styles = this.#chain(attribute(child(child(paragraph, 'pPr'), 'pStyle'), 'val') || this.#plain)
      let behind: Colour | null | undefined
      const isUnseen = (run: XmlElement): boolean => {
        const said = this.#saidOf(run, styles)
        if (firstSaid(said, (p) => onOff(child(p, 'vanish')) ?? undefined)) return true
        const size = firstSaid(said, (p) => attribute(child(p, 'sz'), 'val') || undefined)
        // in half points
        if (size !== undefined && Number(size) < 2 * SMALLEST_POINTS) return true
        const fill = firstSaid(said, (p) => child(p, 'textFill') ?? undefined)
        if (fill && !child(fill, 'solidFill')) return child(fill, 'noFill') !== null && !firstSaid(said, (p) => child(p, 'textOutline') ?? undefined)
        const colour = hexColour(firstSaid(said, (p) => attribute(child(p, 'color'), 'val') || undefined) ?? '')
        if (!colour) return false
        const around = firstSaid(said, (p) => highlight(p) ?? shading(p))
        if (around !== undefined) return isSameColour(colour, around)
        if (behind === undefined) behind = this.#behind(paragraph, styles)
        return isSameColour(colour, behind)
      }
      for (const run of runsOf(paragraph)) {
        if (hasSigns) this.#writeSigns(run, styles)
        const text = runText(run)
        if ((!hasWords(text) && text.trim() === '') || !isUnseen(run)) continue
        run.parentNode!.insertBefore(textRun(run, UNSEEN_START), run)
        run.parentNode!.insertBefore(textRun(run, UNSEEN_END), run.nextSibling)
      }
    }
  }
}
