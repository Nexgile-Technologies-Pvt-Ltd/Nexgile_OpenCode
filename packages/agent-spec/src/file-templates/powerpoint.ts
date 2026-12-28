/** A PowerPoint presentation with places. */
import { type Dialect, type InRun, mend, readFlow } from './flow.ts'
import { type Room, writePieces } from './fill.ts'
import type { Level, Writing } from './data.ts'
import { blocksOf, plainWords, runsLeft, type Block, type Words } from './markdown.ts'
import type { OfficeFile } from './office-file.ts'
import type { Piece, Problems } from './pieces.ts'
import { withProperties } from './properties.ts'
import { escapeXml } from './xml-map.ts'

const SLIDES: Dialect = {
  root: 'p:', paragraph: 'a:p', paragraphHead: 'a:pPr', run: 'a:r', runHead: 'a:rPr', text: 'a:t', row: 'a:tr', table: 'a:tbl', hasOwnFlow: '', code: '', keeps: ['a:fld', 'a:br', 'a14:m'],
  rooms: ['a:txBody', 'p:txBody'], frame: 'p:graphicFrame',
}
const PRESENTATION = 'presentationml.presentation.main+xml'

export interface PowerPointTemplate {
  parts: Array<{ name: string; pieces: Array<Piece<InRun>> }>
  /** The numbers that the drawings and the rows of tables have. */
  taken: ReadonlySet<number>
}

export function readPowerPoint(file: OfficeFile, problems: Problems): PowerPointTemplate | null {
  const [presentation] = file.partsOf(PRESENTATION)
  if (presentation === undefined) return null
  const slides = file.partsOf('presentationml.slide+xml')
  const parts = [...slides, ...file.partsOf('presentationml.notesSlide+xml')].map((name) => ({ name, pieces: readFlow(file.text(name), SLIDES, problems, `“${name.slice(name.lastIndexOf('/') + 1, -4)}”`) }))
  const taken = new Set(parts.flatMap(({ name }) => [...file.text(name).matchAll(/<(?:p:cNvPr\b[^>]*?\sid|a16:rowId\b[^>]*?\sval)="(\d+)"/g)].map(([, id]) => Number(id))))
  return { parts, taken }
}

export function fillPowerPoint(file: OfficeFile, { parts, taken }: PowerPointTemplate, levels: readonly Level[], writing: Writing, room: Room): void {
  let number = 1_000
  const ownNumber = () => {
    while (taken.has(++number)) { /* the next one */ }
    return number
  }
  for (const { name, pieces } of parts) {
    if (pieces.every((piece) => typeof piece === 'string')) continue
    file.write(name, mend(writePieces(pieces, levels, writing, { value: (text, { runHead }) => inSlide(text, runHead), free: (text, at) => markdownInSlide(blocksOf(text), at), ownNumber }, room), SLIDES))
  }
}

/** A text in a run that is open. A new line stands between two runs. */
const inSlide = (text: string, runHead: string): string => escapeXml(text).replace(/\r\n?|\n/g, `</a:t></a:r><a:br>${runHead}</a:br><a:r>${runHead}<a:t>`)

/** Sets attributes of the first tag. */
function withAttributes(head: string, element: string, attributes: Readonly<Record<string, string>>): string {
  let xml = head || `<${element}/>`
  for (const [name, value] of Object.entries(attributes)) {
    const [tag] = /^<[^>]*>/.exec(xml)!
    const rest = tag.replace(new RegExp(String.raw`\s${name}="[^"]*"`), '')
    xml = rest.replace(new RegExp(`^<${element}`), `<${element} ${name}="${value}"`) + xml.slice(tag.length)
  }
  return xml
}

const RUN_ORDER = ['a:ln', 'a:noFill', 'a:solidFill', 'a:gradFill', 'a:blipFill', 'a:pattFill', 'a:grpFill', 'a:effectLst', 'a:effectDag', 'a:highlight', 'a:uLnTx', 'a:uLn', 'a:uFillTx', 'a:uFill', 'a:latin', 'a:ea', 'a:cs', 'a:sym', 'a:hlinkClick', 'a:hlinkMouseOver', 'a:rtl', 'a:extLst']
const MONO = 'typeface="Courier New"'

export const runsInSlide = (words: readonly Words[], runHead: string): string =>
  words.map(({ text, bold, italic, struck, code }) => {
    const head = withAttributes(runHead, 'a:rPr', { ...(bold && { b: '1' }), ...(italic && { i: '1' }), ...(struck && { strike: 'sngStrike' }) })
    const letters = code ? withProperties(head, 'a:rPr', RUN_ORDER, { 'a:latin': `<a:latin ${MONO}/>`, 'a:cs': `<a:cs ${MONO}/>` }) : head
    return `<a:r>${letters}<a:t>${inSlide(text, letters)}</a:t></a:r>`
  }).join('')

/** A thousandth of a point is nothing PowerPoint counts in: these are English Metric Units, 12,700 to a point. */
const INDENT = 285_750
const PARAGRAPH_ORDER = ['a:lnSpc', 'a:spcBef', 'a:spcAft', 'a:buClrTx', 'a:buClr', 'a:buSzTx', 'a:buSzPct', 'a:buSzPts', 'a:buFontTx', 'a:buFont', 'a:buNone', 'a:buAutoNum', 'a:buChar', 'a:buBlip', 'a:tabLst', 'a:defRPr', 'a:extLst']
const POINTS = { 'a:buNone': null, 'a:buAutoNum': null, 'a:buChar': null, 'a:buBlip': null, 'a:buFont': null, 'a:buFontTx': null }

export const paragraphInSlide = (words: readonly Words[], head: string, runHead: string): string =>
  `<a:p>${runsLeft(plainWords(words)) ? withAttributes(head, 'a:pPr', { rtl: '1', algn: 'r' }) : head}${runsInSlide(words, runHead)}</a:p>`

/** Markdown in a text box, which has no headings and no tables: a heading is bold, and a row of a table is a line with its names. */
export function markdownInSlide(blocks: readonly Block[], { runHead, paragraphHead }: InRun, { isBody = false }: { /** The body of a slide has points at each of its paragraphs, and only the entries of a list shall have one. */ isBody?: boolean } = {}): string {
  const plain = isBody ? '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>' : paragraphHead
  const paragraph = (words: readonly Words[], head: string) => paragraphInSlide(words, head, runHead)
  const write = (block: Block): string => {
    switch (block.kind) {
      case 'heading':
        return paragraph(block.words.map((one) => ({ ...one, bold: true })), withProperties(plain, 'a:pPr', PARAGRAPH_ORDER, { ...POINTS, 'a:buNone': '<a:buNone/>' }))
      case 'paragraph':
        return paragraph(block.words, plain)
      case 'entry': {
        const level = Math.min(block.depth, 8)
        const head = withProperties(paragraphHead, 'a:pPr', PARAGRAPH_ORDER, {
          ...POINTS, 'a:buFont': '<a:buFont typeface="Arial"/>',
          ...(block.isNumbered ? { 'a:buAutoNum': `<a:buAutoNum type="${['arabicPeriod', 'alphaLcPeriod', 'romanLcPeriod'][level % 3]}"${block.from > 1 ? ` startAt="${block.from}"` : ''}/>` } : { 'a:buChar': `<a:buChar char="${['•', '–', '·'][level % 3]}"/>` }),
        })
        return paragraph(block.words, withAttributes(head, 'a:pPr', { marL: String(INDENT * (level + 1)), indent: String(-INDENT), ...(level > 0 && { lvl: String(level) }) }))
      }
      case 'code':
        return paragraph([{ text: block.text, code: true }], plain)
      case 'line':
        return ''
      case 'table':
        return block.rows.map((cells) => paragraph(cells.flatMap((words, column): Words[] => {
          const name = plainWords(block.head[column] ?? [])
          return [{ text: `${column > 0 ? '; ' : ''}${name === '' ? '' : `${name}: `}`, bold: true }, ...words]
        }), paragraphHead)).join('')
    }
  }
  return blocks.map(write).join('') || `<a:p>${paragraphHead}</a:p>`
}
