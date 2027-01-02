/**
 * PowerPoint files (`.pptx`) to Markdown (DRD-7). Each slide is a section, `## Slide 4: <its title>`, in the order and with
 * the number that PowerPoint shows:
 *
 * - The boxes follow in the order a person reads them (`pptx-order.ts`). A box without a place of its own has that of its
 *   layout. Tables become Markdown tables with the rules of a Word file, SmartArt a list (`smart-art.ts`), and a picture is
 *   read as its description.
 * - The speaker notes follow as `Speaker notes: …`, and the comments after them (`pptx-comments.ts`), counted in `comments`.
 * - A hidden slide is marked `(hidden slide)` and named in `hidden_slides`. A box that is hidden on its slide is left out
 *   and counted in `hidden_text`; struck-through text is marked and counted in `struck_text`.
 * - The status in the file's properties (`Document status: Draft`, REG-3), footers, and words that the layouts put behind
 *   the slides ("DRAFT"), stand once at the top. The numbers and dates that
 *   PowerPoint fills in are left out.
 *
 * - The arrows between the boxes follow as `Arrows on this slide:`, one step a line (`flow.ts`, DRD-8).
 *
 * - Words that nobody sees, such as white on white, are marked for the step that leaves them out (`pptx-unseen.ts`, SRC-16).
 *
 * - A picture that is not a mere icon is marked and counted (`pictures.ts`).
 *
 * **A chart** is its title and the table of its numbers (`office-charts.ts`).
 *
 * Runs in the converter's child process only.
 */
import { type FileBytes } from './bytes.ts'
import { DrawingReader } from './drawing-shapes.ts'
import { flowMarkdown, labelLine } from './flow.ts'
import { htmlToMarkdown } from './html-markdown.ts'
import { renderMarks, withoutMarks } from './marks.ts'
import { READING_PLACES_MAX, type ReadingNote } from './notes.ts'
import { chartHtml } from './office-charts.ts'
import { byId, openPackage, partText, readPart, relationshipId, relationships, statusLine, type Parts, type Relationship } from './office-package.ts'
import { EMU_PER_PIXEL, pictureBytes, Pictures, type Converted } from './pictures.ts'
import { commentsOf } from './pptx-comments.ts'
import { inReadingOrder, type Box } from './pptx-order.ts'
import { bodyHtml, bodyLine, escapeHtml, shownChildren, tableHtml, type TextContext, type TextLook } from './pptx-text.ts'
import { SlideLooks, type Drawn } from './pptx-unseen.ts'
import { smartArtHtml } from './smart-art.ts'
import { themeColours, type Colour } from './unseen.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement } from './xml.ts'

/** What a placeholder is for, and its number in the layout. */
interface Placeholder {
  type: string
  idx: string
}
/** What PowerPoint writes at the edge of each slide or page. */
const AT_THE_EDGE = new Set(['ftr', 'hdr', 'dt', 'sldNum'])
const TITLES = new Set(['title', 'ctrTitle'])

/** The name, the description and the placeholder of a shape, a picture, a group or a frame. */
const about = (shape: XmlElement) => children(shape).find((el) => /^nv\w*Pr$/.test(el.localName)) ?? null
const properties = (shape: XmlElement) => child(about(shape), 'cNvPr')
function placeholderOf(shape: XmlElement): Placeholder | null {
  const ph = child(child(about(shape), 'nvPr'), 'ph')
  return ph && { type: attribute(ph, 'type') || 'obj', idx: attribute(ph, 'idx') || '0' }
}

function boxOf(shape: XmlElement | null): Box | null {
  const place = child(shape, 'xfrm') ?? child(child(shape, 'spPr') ?? child(shape, 'grpSpPr'), 'xfrm')
  const [start, size] = [child(place, 'off'), child(place, 'ext')]
  if (!start || !size) return null
  return { x: Number(attribute(start, 'x')) || 0, y: Number(attribute(start, 'y')) || 0, width: Number(attribute(size, 'cx')) || 0, height: Number(attribute(size, 'cy')) || 0 }
}

const isHidden = (shape: XmlElement) => ['1', 'true'].includes(attribute(properties(shape), 'hidden'))

/** What the author wrote about a picture; older versions of PowerPoint write the name of its file there. */
function describedAs(picture: XmlElement): string {
  const description = attribute(properties(picture), 'descr').replace(/\s+/g, ' ').trim()
  return /\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|svg)$/i.test(description) ? '' : description
}

/** The words of a shape on one line, for the arrows that lead to it. */
const lineOf = (shape: XmlElement) => labelLine(shape.localName === 'pic' ? [describedAs(shape)] : bodyLine(child(shape, 'txBody')).split(' / '))

/** The shapes of a slide, a layout, a master or a page of notes, with the lines between them. */
const drawnOn = (page: XmlElement | null) => shownChildren(child(child(page, 'cSld'), 'spTree')).filter((el) => ['sp', 'pic', 'graphicFrame', 'grpSp', 'cxnSp'].includes(el.localName))
/** Those that may have words. */
const shapesOf = (page: XmlElement | null) => drawnOn(page).filter((el) => el.localName !== 'cxnSp')

/** The placeholder of a layout, or the more general one of a master, that a slide's placeholder is made from. */
function madeFrom(page: XmlElement | null, { type, idx }: Placeholder, isMaster: boolean): XmlElement | null {
  const all = shapesOf(page).flatMap((shape) => {
    const ph = placeholderOf(shape)
    return ph ? [{ shape, ph }] : []
  })
  const kind = (t: string) => (TITLES.has(t) ? 'title' : AT_THE_EDGE.has(t) ? t : 'body')
  const found = isMaster ? all.find(({ ph }) => kind(ph.type) === kind(type)) : (all.find(({ ph }) => ph.idx === idx && kind(ph.type) === kind(type)) ?? all.find(({ ph }) => ph.type === type))
  return found?.shape ?? null
}

class Deck {
  readonly #parts: Parts
  readonly #pages = new Map<string, XmlElement | null>()
  readonly main: string
  readonly found = { struck: 0, hidden: 0 }

  constructor(
    private readonly bytes: FileBytes,
    readonly pictures: Pictures,
  ) {
    this.#parts = openPackage(bytes, (path) => !/^ppt\/(charts|embeddings)\//.test(path))
    this.main = relationships(this.#parts, '').find((r) => r.kind === 'officeDocument' && !r.external)?.target ?? 'ppt/presentation.xml'
  }

  page(path: string): XmlElement | null {
    if (!this.#pages.has(path)) {
      const text = partText(this.#parts, path)
      this.#pages.set(path, text === null ? null : parseXml(withoutMarks(text)).documentElement)
    }
    return this.#pages.get(path)!
  }

  chart = (drawing: XmlElement, related: ReadonlyMap<string, Relationship>) => chartHtml(drawing, related, (path, max) => readPart(this.bytes, path, max))
  picture = (path: string) => pictureBytes((max) => readPart(this.bytes, path, max))

  readonly #themes = new Map<string, Map<string, Colour>>()
  /** The colours of a master's theme. */
  colours(master: string): Map<string, Colour> {
    let colours = this.#themes.get(master)
    if (!colours) {
      const [theme] = this.pathsOf(master, 'theme')
      this.#themes.set(master, (colours = themeColours(theme === undefined ? null : this.page(theme))))
    }
    return colours
  }

  related = (path: string): Relationship[] => relationships(this.#parts, path)
  /** The parts of a kind that a part refers to. */
  pathsOf = (path: string, kind: string): string[] => this.related(path).filter((r) => r.kind === kind && !r.external).map((r) => r.target)
}

/** The text of one slide, or of its page of notes. */
class PageReader {
  readonly #links: ReadonlyMap<string, Relationship>
  readonly #layout: XmlElement | null
  readonly #master: XmlElement | null
  /** Null for a page of notes: PowerPoint shows its words beside the slide without their colours and sizes. */
  readonly looks: SlideLooks | null

  constructor(
    readonly deck: Deck,
    readonly path: string,
    layout: string | undefined,
    /** Where its pictures are, `on slide 5`. */
    private readonly place: string | null = null,
  ) {
    this.#links = byId(deck.related(path))
    this.#layout = layout === undefined ? null : deck.page(layout)
    const [master] = layout === undefined ? [] : deck.pathsOf(layout, 'slideMaster')
    this.#master = master === undefined ? null : deck.page(master)
    const slide = deck.page(path)
    let drawn: Drawn[] | undefined
    const all = () => (drawn ??= [...shapesOf(slide).map((shape) => this.#drawn(shape)), ...[this.#layout, this.#master].flatMap(shapesOf).filter((shape) => !placeholderOf(shape)).map((shape) => this.#drawn(shape))])
    this.looks = place === null ? null : new SlideLooks(master === undefined ? new Map() : deck.colours(master), [slide, this.#layout, this.#master].filter((page) => page !== null), all)
  }

  #madeFrom = (ph: Placeholder | null): [XmlElement | null, XmlElement | null] => (ph ? [madeFrom(this.#layout, ph, false), madeFrom(this.#master, ph, true)] : [null, null])

  /** A shape with the ones it is made from, and its place. */
  #drawn(shape: XmlElement): Drawn {
    const from = this.#madeFrom(placeholderOf(shape))
    return { shape, madeFrom: from, box: boxOf(shape) ?? boxOf(from[0]) ?? boxOf(from[1]) }
  }

  /** Which words of a shape nobody sees; in a group, whose shapes have places of their own kind, only its own fill is known. */
  lookOf(shape: XmlElement): TextLook | undefined {
    const drawn = this.#drawn(shape)
    const inGroup = shape.parentNode?.localName === 'grpSp'
    return this.looks?.on(this.looks.behind(inGroup ? { ...drawn, box: null } : drawn))
  }

  #context(ph: Placeholder | null, shape: XmlElement): TextContext {
    const [inLayout, inMaster] = this.#madeFrom(ph)
    const isBody = ph !== null && !TITLES.has(ph.type) && !AT_THE_EDGE.has(ph.type)
    return {
      look: this.lookOf(shape),
      address: (link) => {
        const to = this.#links.get(relationshipId(link))
        return to?.external ? to.target : null
      },
      onStruck: () => (this.deck.found.struck += 1),
      styles: [child(child(inLayout, 'txBody'), 'lstStyle'), child(child(inMaster, 'txBody'), 'lstStyle'), isBody ? child(child(this.#master, 'txStyles'), 'bodyStyle') : null],
    }
  }

  /** The words of a shape as HTML, '' without any. */
  #html(shape: XmlElement): string {
    if (shape.localName === 'grpSp') return this.shapes(shownChildren(shape))
    if (shape.localName === 'sp') return bodyHtml(child(shape, 'txBody'), this.#context(placeholderOf(shape), shape))
    if (shape.localName === 'graphicFrame') {
      const [table, smartArt] = ['tbl', 'relIds'].map((name) => descendants(shape).find((el) => el.localName === name))
      if (table) return tableHtml(table, this.#context(null, shape))
      const data = smartArt && this.#links.get(relationshipId(smartArt, 'dm'))
      if (data) return smartArtHtml(this.deck.page(data.target))
      return this.deck.chart(shape, this.#links)
    }
    if (shape.localName !== 'pic') return ''
    const words = [escapeHtml(describedAs(shape)), this.#pictureMark(shape)].filter((part) => part !== '').join(' ')
    return words && `<p>${words}</p>`
  }

  #pictureMark(shape: XmlElement): string {
    const image = this.#links.get(relationshipId(child(child(shape, 'blipFill'), 'blip') ?? shape, 'embed'))
    const ph = placeholderOf(shape)
    const box = boxOf(shape) ?? (ph && boxOf(madeFrom(this.#layout, ph, false)))
    if (!image || image.external || !box || this.place === null) return ''
    return this.deck.pictures.mark({ name: image.target, bytes: this.deck.picture(image.target), width: box.width / EMU_PER_PIXEL, height: box.height / EMU_PER_PIXEL, place: this.place })
  }

  /** Shapes in the order a person reads them; those whose place nobody knows come last. */
  shapes(shapes: XmlElement[]): string {
    const placed: Array<{ box: Box; html: string }> = []
    const others: string[] = []
    for (const shape of shapes) {
      const html = this.#html(shape)
      if (html === '') continue
      if (isHidden(shape)) {
        this.deck.found.hidden += 1
        continue
      }
      const ph = placeholderOf(shape)
      const box = boxOf(shape) ?? (ph && (boxOf(madeFrom(this.#layout, ph, false)) ?? boxOf(madeFrom(this.#master, ph, true))))
      if (box) placed.push({ box, html })
      else others.push(html)
    }
    return [...inReadingOrder(placed).map(({ html }) => html), ...others].join('')
  }

  title(shape: XmlElement): string {
    return bodyHtml(child(shape, 'txBody'), { ...this.#context(null, shape), styles: [] })
      .replaceAll(/<\/p><p>|<br>/g, ' ')
      .replaceAll(/<\/?p>/g, '')
      .trim()
  }
}

/** The footer of a slide, and the words its layout and its master put behind it. */
function edgeLines(deck: Deck, slide: XmlElement, layout: string | undefined, reader: PageReader): string[] {
  const footers = shapesOf(slide).filter((shape) => ['ftr', 'dt'].includes(placeholderOf(shape)?.type ?? ''))
  const behind: Array<XmlElement | null> = []
  const isShown = (page: XmlElement | null) => page !== null && !['0', 'false'].includes(attribute(page, 'showMasterSp'))
  if (layout !== undefined && isShown(slide)) {
    behind.push(deck.page(layout))
    const [master] = deck.pathsOf(layout, 'slideMaster')
    if (master !== undefined && isShown(deck.page(layout))) behind.push(deck.page(master))
  }
  const words = (shapes: XmlElement[]): string[] => shapes.flatMap((shape) => (shape.localName === 'grpSp' ? words(shownChildren(shape)) : [bodyLine(child(shape, 'txBody'), reader.lookOf(shape))])).filter((line) => line !== '')
  return [...words(footers).map((line) => `Slide footer: ${line}`), ...words(behind.flatMap(shapesOf).filter((shape) => !placeholderOf(shape))).map((line) => `Behind the slides: ${line}`)]
}

/** The file's text as Markdown, and the notes of what it holds beside plain text. */
export function convertPptx(bytes: FileBytes): Converted {
  const pictures = new Pictures()
  const deck = new Deck(bytes, pictures)
  const presentation = deck.page(deck.main)
  if (!presentation) throw new Error('the file holds no presentation')
  const files = byId(deck.related(deck.main))
  const slides = children(child(presentation, 'sldIdLst')).map((el) => files.get(relationshipId(el))?.target ?? '')
  const start = attribute(presentation, 'firstSlideNum')
  const first = /^\d+$/.test(start) ? Number(start) : 1

  const top = new Set<string>()
  const sections: string[] = []
  const hiddenSlides: number[] = []
  let [comments, spoken] = [0, 0]
  slides.forEach((path, i) => {
    const slide = deck.page(path)
    if (!slide) throw new Error('a slide is missing')
    const number = first + i
    const [layout] = deck.pathsOf(path, 'slideLayout')
    const reader = new PageReader(deck, path, layout, `on slide ${number}`)
    for (const line of edgeLines(deck, slide, layout, reader)) top.add(line)

    const shapes = shapesOf(slide).filter((shape) => !AT_THE_EDGE.has(placeholderOf(shape)?.type ?? ''))
    const titled = shapes.find((shape) => TITLES.has(placeholderOf(shape)?.type ?? '') && bodyLine(child(shape, 'txBody')) !== '')
    const title = titled ? `: ${reader.title(titled)}` : ''
    const isHiddenSlide = ['0', 'false'].includes(attribute(slide, 'show'))
    if (isHiddenSlide) hiddenSlides.push(number)
    const html = `<h2>Slide ${number}${title}${isHiddenSlide ? ' (hidden slide)' : ''}</h2>${reader.shapes(shapes.filter((shape) => shape !== titled))}`

    const arrows = flowMarkdown('Arrows on this slide:', new DrawingReader(lineOf, isHidden).read(drawnOn(slide).filter((shape) => shape !== titled && !AT_THE_EDGE.has(placeholderOf(shape)?.type ?? ''))).flow)
    let after = ''
    for (const notes of deck.pathsOf(path, 'notesSlide')) {
      const written = new PageReader(deck, notes, undefined).shapes(shapesOf(deck.page(notes)).filter((shape) => shape.localName !== 'pic' && !AT_THE_EDGE.has(placeholderOf(shape)?.type ?? '')))
      if (written) after += written.startsWith('<p>') ? `<p>Speaker notes: ${written.slice(3)}` : `<p>Speaker notes:</p>${written}`
    }
    if (after !== '') spoken += 1
    const lines = deck.pathsOf(path, 'comments').flatMap((part) => commentsOf(deck.page(part)!)).map(({ text, replies, resolved }) => {
      comments += 1
      return `[Comment ${comments}: ${text}]${replies.map((reply) => ` [Reply to comment ${comments}: ${reply}]`).join('')}${resolved ? ' (resolved)' : ''}`
    })
    sections.push([htmlToMarkdown(html), arrows, htmlToMarkdown(after), ...lines].filter((part) => part !== '').join('\n\n'))
  })

  const notes: ReadingNote[] = []
  if (deck.found.struck > 0) notes.push({ code: 'struck_text', count: deck.found.struck, places: [] })
  if (hiddenSlides.length > 0) notes.push({ code: 'hidden_slides', count: hiddenSlides.length, places: hiddenSlides.slice(0, READING_PLACES_MAX).map((n) => `slide ${n}`) })
  if (deck.found.hidden > 0) notes.push({ code: 'hidden_text', count: deck.found.hidden, places: [] })
  if (comments > 0) notes.push({ code: 'comments', count: comments, places: [] })
  const placed = pictures.place(renderMarks([...statusLine(bytes), ...top, ...sections].join('\n\n')))
  return { ...placed, notes: [...notes, ...placed.notes], holds: { slides: slides.length, notes: spoken } }
}
