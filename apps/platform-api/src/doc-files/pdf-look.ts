/**
 * How a PDF looks (SGN-3), as Typst source: the page with its header and footer, the type, and the functions that
 * `pdf-body.ts` writes the documents with. `docs/specs/word-and-pdf.md` says what of an organisation's Word template is
 * used for it (`pdf-template.ts`).
 */
import type { DocFileHead } from './content.ts'
import { eastAsianFirst } from './fonts.ts'
import { compactRoom, compactType } from './one-page.ts'
import { textWidthOf, type PageSetup } from './page-layout.ts'
import { pt, str } from './typst.ts'

/** A piece of a header's or footer's line. */
export type EdgePiece = { type: 'text'; text: string; bold?: boolean; colour?: string } | { type: 'page' } | { type: 'pages' } | { type: 'picture'; file: string; width: number; height: number }
/** A line of a header or a footer: what stands at its left, in its middle and at its right. */
export type EdgeLine = [EdgePiece[], EdgePiece[], EdgePiece[]]

export interface PdfLook {
  page: PageSetup
  /** Six digits each. */
  ink: string
  headingColour: string
  header: EdgeLine[]
  footer: EdgeLine[]
  /** How far a high header and footer stand from the text, in twentieths of a point; without one, 35 percent of the margin. */
  headerGap?: number
  footerGap?: number
  /** A file of one page: how large its type is (`one-page.ts`). Null: the usual look. */
  onePageScale?: number | null
}

/** The colour of the text and the headings where no template names another. */
export const INK = '1f2937'
const MUTED = '4b5563'

/** The families in the order a letter is looked for (`fonts.ts`). */
const families = (eastAsian: 'ja' | 'ko' | 'zh' | null, ...first: string[]): string => `(${[...first, 'Noto Sans', 'Amiri', ...eastAsianFirst(eastAsian), 'Noto Sans Symbols 2', 'Noto Emoji'].map(str).join(', ')})`

/** Type sizes in points of the headings' levels, as in the Word file. */
const HEADING_SIZES = [16, 14, 12, 11, 11, 11, 10, 10, 10]

export function builtInEdges(head: DocFileHead): Pick<PdfLook, 'header' | 'footer'> {
  const text = (words: string): EdgePiece[] => (words ? [{ type: 'text', text: words }] : [])
  return {
    header: [[text(head.title), [], text([head.version, head.state].filter(Boolean).join(' · '))]],
    footer: [[text(head.label ?? head.project), [], head.words.page.split(/(\{\{pages?\}\})/).flatMap((part): EdgePiece[] => (part === '{{page}}' ? [{ type: 'page' }] : part === '{{pages}}' ? [{ type: 'pages' }] : text(part)))]],
  }
}

function edgePiece(piece: EdgePiece): string {
  if (piece.type === 'page') return 'counter(page).display()'
  if (piece.type === 'pages') return 'str(counter(page).final().first())'
  // a header is no part of what a screen reader reads, so its logo needs no words
  if (piece.type === 'picture') return `box(image(${str(piece.file)}, width: ${pt(piece.width)}))`
  const look = [...(piece.bold ? ['weight: "bold"'] : []), ...(piece.colour ? [`fill: rgb(${str(`#${piece.colour}`)})`] : [])]
  return `text(${[...look, str(piece.text)].join(', ')})`
}

/**
 * The lines of a header or a footer; each side takes the room it needs, and a long one goes over more lines. Words beside
 * a logo keep clear of it, which cannot get narrower: they stand in the middle of the page where they fit there, and in
 * the middle of what the logo leaves free otherwise.
 */
function edge(lines: readonly EdgeLine[]): string {
  const words = (pieces: readonly EdgePiece[]) => `{ ${pieces.map(edgePiece).join('; ')} }`
  const cell = (pieces: readonly EdgePiece[], side: string) => `align(${side}, ${words(pieces)})`
  const hasLogo = (pieces: readonly EdgePiece[]) => pieces.some((piece) => piece.type === 'picture')
  const wide = (pieces: readonly EdgePiece[]) => `measure(${words(pieces)}).width`
  const beside = (pieces: readonly EdgePiece[]) => (hasLogo(pieces) ? wide(pieces) : pieces.length > 0 ? '1fr' : '0pt')
  const row = ([left, middle, right]: EdgeLine) => {
    const logo = hasLogo(left) || hasLogo(right)
    if (middle.length > 0) {
      const cells = `column-gutter: 8pt, ${cell(left, 'left')}, ${cell(middle, 'center')}, ${cell(right, 'right')}`
      if (!logo) return `grid(columns: (1fr, auto, 1fr), ${cells})`
      const fits = `${wide(middle)} + 2 * calc.max(${wide(left)}, ${wide(right)}) + 16pt <= room.width`
      return `layout(room => grid(columns: if ${fits} { (1fr, auto, 1fr) } else { (${beside(left)}, 1fr, ${beside(right)}) }, ${cells}))`
    }
    if (right.length === 0) return cell(left, 'left')
    const cells = `column-gutter: 12pt, ${cell(left, 'left')}, ${cell(right, 'right')}`
    if (!hasLogo(left)) return `grid(columns: (1fr, auto), ${cells})`
    return `layout(room => grid(columns: if ${wide(left)} + ${wide(right)} + 12pt <= room.width { (1fr, auto) } else { (${wide(left)}, 1fr) }, ${cells}))`
  }
  return `context { set text(size: 9pt, dir: ltr, fill: rgb("#${MUTED}")); set par(leading: 0.5em, spacing: 0.6em); ${lines.map(row).join('; ')} }`
}

const gap = (twips: number | undefined): string => (twips === undefined ? '35%' : pt(twips))

/** `look.typ`: what every file of the source starts with. `eastAsian`: the language of its Han characters, for the title and the header. */
export function lookSource(look: PdfLook, eastAsian: 'ja' | 'ko' | 'zh' | null = null): string {
  const scale = look.onePageScale ?? null
  const points = (n: number) => `${Number(n.toFixed(2))}pt`
  const type = (n: number) => points(scale === null ? n : compactType(n, scale))
  const room = (n: number) => points(scale === null ? n : compactRoom(n, scale))
  const between = scale === null ? { lines: 0.62, paragraphs: 0.95, entries: 0.7 } : { lines: 0.55, paragraphs: 0.75, entries: 0.6 }
  return `
#let ink = rgb("#${look.ink}")
#let muted = rgb("#${MUTED}")
#let line-colour = rgb("#d1d5db")
#let shade = rgb("#f3f4f6")
#let mono = ${families(eastAsian, 'Noto Sans Mono')}
#let japanese = ${families('ja')}
#let chinese = ${families('zh')}
#let sizes = (${HEADING_SIZES.map(type).join(', ')})

#let anchor(name) = [#metadata(none)#label(name)]
// Amiri moves some letters over each other; a reader then finds a space inside a word, so it does not here
#let to-left(tag, body) = { set text(dir: rtl, lang: tag, region: none, kerning: false); body }
#let hd(level, look, name, body) = [#heading(level: level, supplement: str(look), body)#label(name)]
#let to(name, body) = link(label(name), underline(text(fill: rgb("#1d4ed8"), body)))
#let out(address, body) = link(address, underline(text(fill: rgb("#1d4ed8"), body)))
#let code(words) = highlight(fill: shade, extent: 1pt, text(font: mono, size: 0.92em, words))
#let marked(body) = highlight(fill: rgb("#fef08a"), body)
#let added(body) = underline(stroke: 0.8pt + rgb("#15803d"), text(fill: rgb("#15803d"), body))
#let gone(body) = strike(stroke: 0.8pt + rgb("#b91c1c"), text(fill: rgb("#b91c1c"), body))
#let noted(body) = highlight(fill: rgb("#ffedd5"), body)
#let note(n) = [#h(1pt)#super(link(label("c" + str(n)), text(fill: rgb("#9a3412"), "[" + str(n) + "]")))#label("n" + str(n))]
#let pic(file, width, alt) = box(image(file, width: width, alt: alt))
#let codeblock(words) = block(width: 100%, fill: shade, stroke: 0.5pt + line-colour, inset: 7pt, above: 9pt, below: 11pt, breakable: true, { set par(leading: 0.55em, justify: false); raw(block: true, words) })
#let quoted(body) = quote(block: true, body)
#let small(body) = text(fill: muted, body)
#let under-title(words) = par(text(size: ${type(12)}, fill: muted, words))
#let task(indent, mark, body, width: 16pt) = pad(left: indent, grid(columns: (width, 1fr), mark, body))
#let rule() = block(above: 10pt, below: 10pt, line(length: 100%, stroke: 0.7pt + rgb("#9ca3af")))
#let grid-table(widths, size, head, repeat, ..cells) = {
  set text(size: size)
  set par(leading: 0.5em, spacing: 0.6em, justify: false)
  block(above: 10pt, below: 12pt, table(columns: widths, inset: (x: 5.5pt, y: 4pt), stroke: 0.5pt + line-colour, fill: (_, y) => if y < head.at(0) { shade }, ..if head.at(0) > 0 { (table.header(repeat: repeat, ..head.at(1)),) }, ..cells))
}
#let sheet(width, height, body) = page(width: width, height: height, body)

#let look(name, tag, region, dir, body) = {
  set document(title: name, author: (), date: none)
  set text(font: ${families(eastAsian)}, size: ${type(10.5)}, lang: tag, region: region, dir: dir, kerning: dir == ltr, fill: ink)
  set page(width: ${pt(look.page.width)}, height: ${pt(look.page.height)},
    margin: (top: ${pt(look.page.margins.top)}, right: ${pt(look.page.margins.right)}, bottom: ${pt(look.page.margins.bottom)}, left: ${pt(look.page.margins.left + look.page.margins.gutter)}),
    header-ascent: ${gap(look.headerGap)}, footer-descent: ${gap(look.footerGap)},
    header: ${edge(look.header)},
    footer: ${edge(look.footer)})
  set par(leading: ${between.lines}em, spacing: ${between.paragraphs}em, justify: false)
  set list(indent: 6pt, body-indent: 7pt, spacing: ${between.entries}em)
  set enum(indent: 6pt, body-indent: 7pt, spacing: ${between.entries}em)
  show heading: it => {
    let n = int(it.supplement.text)
    set text(size: sizes.at(calc.min(n, sizes.len()) - 1), fill: rgb("#${look.headingColour}"), weight: "bold", style: if n > 4 { "italic" } else { "normal" })
    set block(above: if n == 1 { ${room(20)} } else { ${room(15)} }, below: if n < 3 { ${room(10)} } else { ${room(8)} }, sticky: true)
    it
  }
  show quote.where(block: true): it => context {
    let side = if text.dir == rtl { "right" } else { "left" }
    block(width: 100%, above: 11pt, below: 11pt, stroke: ((side): 2pt + line-colour), inset: ((side): 10pt, "y": 2pt), text(fill: muted, it.body))
  }
  show raw: set text(font: mono, size: 9pt)
  set raw(theme: none)
  show title: set text(size: ${type(24)}, fill: rgb("#${look.headingColour}"))
  show outline: set heading(supplement: "1")
  // a picture in a heading stands in the text; the contents have its words, as Word's do
  show outline: it => {
    show image: picture => picture.alt
    it
  }
  // Typst's own entry puts signs for the direction around the words of a file from right to left, and a reader then
  // finds them in every word of the file that ends in the same letter
  show outline.entry: it => if dir == rtl {
    link(it.element.location(), it.indented(it.prefix(), it.body() + [ ] + box(width: 1fr, it.fill) + sym.space.nobreak + it.page()))
  } else { it }
  body
}
`
}

/** The room of the text on a page, in points. */
export const roomOf = (page: PageSetup) => ({ width: textWidthOf(page) / 20, height: ((page.height - page.margins.top - page.margins.bottom) * 0.85) / 20 })
