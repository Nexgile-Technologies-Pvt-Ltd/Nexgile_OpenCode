/**
 * What a PDF takes over from an organisation's Word template (SGN-3): its page and margins, the colours of its text and
 * headings, and the words, page numbers and logo of its header and footer, each at the left, in the middle or at the
 * right as Word's tabs put them. Its fonts are not in the file and not on the server, so the type is ours.
 */
import type { DocFileHead } from './content.ts'
import { attribute, child, children, descendants, parseXml, type XmlElement } from '@nexgile/file-readers/xml'
import { A4, type PageSetup } from './page-layout.ts'
import { onePageOf } from './one-page.ts'
import { builtInEdges, INK, type EdgeLine, type EdgePiece, type PdfLook } from './pdf-look.ts'
import { pictureOf } from './pictures.ts'
import { stylesOfTemplate } from './word-styles.ts'
import { filledTemplate, type Edge, type WordTemplate } from './word-template.ts'

/** The namespace of the attributes that name a relationship (`word-template.ts` writes no other). */
const RELATIONSHIPS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
/** 635 of Word's units are a twentieth of a point. */
const EMU_PER_TWIP = 635
/** Lines of a header or a footer that are taken over: more would leave no room for text. */
const MOST_LINES = 8
/** A line of words of a header, and the room between it and the text and the edge of the page, in twentieths of a point. */
const LINE_HEIGHT = 240
const EDGE_GAP = 240

/** `file` stores a picture and answers its name in the source. */
export async function lookOfTemplate(head: DocFileHead, stored: Uint8Array, file: (bytes: Uint8Array, extension: 'png' | 'jpeg') => string): Promise<PdfLook> {
  const template = await filledTemplate(head, stored)
  const ours = builtInEdges(head)
  const lines = async (kind: Edge['kind']) => {
    const edge = template.edges.find((e) => e.kind === kind && e.type === 'default')
    return edge ? await linesOf(edge, template, file) : ours[kind]
  }
  const colours = coloursOf(template)
  const [header, footer] = [await lines('header'), await lines('footer')]
  const page = template.page ?? A4
  return { ...withRoomFor(head.isOnePage ? onePageOf(page, head.paper) : page, header, footer), ...colours, header, footer }
}

/** The page, with a wider margin where a header or footer is too high for the template's, as Word makes it. */
export function withRoomFor(page: PageSetup, header: readonly EdgeLine[], footer: readonly EdgeLine[]): Pick<PdfLook, 'page' | 'headerGap' | 'footerGap'> {
  const heightOf = (lines: readonly EdgeLine[]) => lines.reduce((sum, line) => sum + Math.max(LINE_HEIGHT, ...line.flat().map((piece) => (piece.type === 'picture' ? piece.height : 0))), 0)
  const margin = (lines: readonly EdgeLine[], now: number, fromEdge: number) => {
    const height = heightOf(lines)
    // by itself it stands 35 percent of the margin from the text
    return height + EDGE_GAP <= now * 0.65 ? null : Math.max(now, Math.ceil(fromEdge + height + EDGE_GAP))
  }
  const top = margin(header, page.margins.top, page.margins.header)
  const bottom = margin(footer, page.margins.bottom, page.margins.footer)
  return {
    page: { ...page, margins: { ...page.margins, ...(top === null ? {} : { top }), ...(bottom === null ? {} : { bottom }) } },
    ...(top === null ? {} : { headerGap: EDGE_GAP }),
    ...(bottom === null ? {} : { footerGap: EDGE_GAP }),
  }
}

/** The colours of the text and of a first heading, where the styles name one. */
function coloursOf(template: WordTemplate): Pick<PdfLook, 'ink' | 'headingColour'> {
  if (!template.stylesXml) return { ink: INK, headingColour: INK }
  const { ids } = stylesOfTemplate(template.stylesXml, template.styles)
  const styles = new Map(children(parseXml(template.stylesXml).documentElement).map((el) => [attribute(el, 'styleId'), el]))
  const colour = (id: string): string | null => {
    // a style takes over what the one it is based on says
    for (let at: string | undefined = id, n = 0; at !== undefined && n < 10; n++) {
      const style = styles.get(at)
      const own = colourOf(child(style, 'rPr'))
      if (own) return own
      const base = child(style, 'basedOn')
      at = base ? attribute(base, 'val') : undefined
    }
    return null
  }
  const ink = colour(ids.normal) ?? INK
  return { ink, headingColour: colour(ids.heading1) ?? ink }
}

function colourOf(properties: XmlElement | null): string | null {
  const el = child(properties, 'color')
  const value = el ? attribute(el, 'val') : ''
  return /^[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null
}

async function linesOf(edge: Edge, template: WordTemplate, file: (bytes: Uint8Array, extension: 'png' | 'jpeg') => string): Promise<EdgeLine[]> {
  const out: EdgeLine[] = []
  const add = (line: EdgeLine) => {
    if (out.length < MOST_LINES && line.some((side) => side.length > 0)) out.push(line)
  }
  const paragraph = (el: XmlElement) => piecesOf(el, edge, template, file)
  for (const el of children(parseXml(edge.xml).documentElement)) {
    if (el.localName === 'p') add(await paragraph(el))
    // a header is often a table without lines: a row is a line, its first cell at the left and its last at the right
    if (el.localName !== 'tbl') continue
    for (const row of children(el).filter((r) => r.localName === 'tr')) {
      const cells = children(row).filter((c) => c.localName === 'tc')
      const line: EdgeLine = [[], [], []]
      for (const [i, cell] of cells.entries()) {
        const side = i === 0 ? 0 : i === cells.length - 1 ? 2 : 1
        for (const p of descendants(cell).filter((d) => d.localName === 'p')) line[side].push(...(line[side].length > 0 ? [SPACE] : []), ...(await paragraph(p)).flat())
      }
      add(line)
    }
  }
  return out
}

const SPACE: EdgePiece = { type: 'text', text: ' ' }

/** A paragraph's words and pictures, by where its tabs and its alignment put them. */
async function piecesOf(p: XmlElement, edge: Edge, template: WordTemplate, file: (bytes: Uint8Array, extension: 'png' | 'jpeg') => string): Promise<EdgeLine> {
  const properties = child(p, 'pPr')
  const align = child(properties, 'jc')
  const start = { center: 1, right: 2, end: 2 }[align ? attribute(align, 'val') : ''] ?? 0
  const stops = children(child(properties, 'tabs')).flatMap((t) => ({ center: [1], right: [2], end: [2], left: [0], start: [0] })[attribute(t, 'val')] ?? [])
  const line: EdgeLine = [[], [], []]
  let side = start as 0 | 1 | 2
  let tabs = 0
  // a field: its instruction, then what it showed last, which counts for the fields a PDF does not work out
  let field: { instruction: string; shown: boolean } | null = null
  const number = (instruction: string): EdgePiece | null => {
    const name = /^\s*(\w+)/.exec(instruction)?.[1]?.toUpperCase()
    return name === 'PAGE' ? { type: 'page' } : name === 'NUMPAGES' || name === 'SECTIONPAGES' ? { type: 'pages' } : null
  }
  for (const el of descendants(p, (e) => e.localName !== 'pPr' && e.localName !== 'txbxContent')) {
    if (el.localName === 'fldChar') {
      const type = attribute(el, 'fldCharType')
      if (type === 'begin') field = { instruction: '', shown: false }
      else if (type === 'separate' && field) field.shown = true
      else if (type === 'end' && field) {
        const piece = number(field.instruction)
        if (piece) line[side].push(piece)
        field = null
      }
    } else if (el.localName === 'instrText' && field) field.instruction += el.textContent ?? ''
    else if (el.localName === 'fldSimple') {
      const piece = number(attribute(el, 'instr'))
      if (piece) line[side].push(piece)
    } else if (el.localName === 'tab') {
      // without stops of its own a header has Word's: the middle, then the right
      side = (stops[tabs] ?? (stops.length > 0 ? 2 : tabs === 0 ? 1 : 2)) as 0 | 1 | 2
      tabs++
    } else if (el.localName === 't') {
      const simple = el.parentNode?.parentNode as XmlElement | null
      if ((field && number(field.instruction)) || (simple?.localName === 'fldSimple' && number(attribute(simple, 'instr')))) continue
      const look = child(el.parentNode, 'rPr')
      const colour = colourOf(look)
      const bold = child(look, 'b')
      line[side].push({ type: 'text', text: el.textContent ?? '', ...(bold && !['0', 'false', 'off'].includes(attribute(bold, 'val')) ? { bold: true } : {}), ...(colour ? { colour } : {}) })
    } else if (el.localName === 'inline' || el.localName === 'anchor') {
      const blip = descendants(el).find((d) => d.localName === 'blip')
      const target = edge.relationships.find((r) => blip && r.id === blip.getAttributeNS(RELATIONSHIPS, 'embed'))?.target
      const picture = target === undefined ? null : await pictureOf(template.media[target] ?? new Uint8Array(0))
      const extent = child(el, 'extent')
      const width = extent ? Number(attribute(extent, 'cx')) / EMU_PER_TWIP : 0
      if (picture && width > 0) {
        const high = (width * picture.height) / picture.width
        const scale = Math.min(1, template.page.width / 2 / width, template.page.height / 5 / high)
        line[side].push({ type: 'picture', file: file(picture.bytes, picture.extension), width: width * scale, height: high * scale })
      }
    }
  }
  return line
}
