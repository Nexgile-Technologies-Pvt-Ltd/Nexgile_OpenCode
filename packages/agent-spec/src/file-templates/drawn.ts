/** Words that are drawn: on a slide, in the title of a chart, and in a text box on a sheet. Word, Excel and PowerPoint write them in the same way. */
import { type Dialect, type InRun, mend, readFlow } from './flow.ts'
import { type Room, writePieces } from './fill.ts'
import type { Level, Writing } from './data.ts'
import { type Links, LinkWriter, readLinks, withLinks } from './links.ts'
import { blocksOf, plainWords, runsLeft, type Block, type Words } from './markdown.ts'
import { A_PLACE, type OfficeFile, sayLost } from './office-file.ts'
import type { Piece, Problems } from './pieces.ts'
import { withProperties } from './properties.ts'
import { escapeXml } from './xml-map.ts'

const DRAWN = { paragraph: 'a:p', paragraphHead: 'a:pPr', run: 'a:r', runHead: 'a:rPr', text: 'a:t', row: 'a:tr', table: 'a:tbl', hasOwnFlow: '', code: '', keeps: ['a:fld', 'a:br', 'a14:m'], frame: null }
const CHART: Dialect = { ...DRAWN, root: 'c:', rooms: ['c:rich'] }
/** The text boxes of a sheet. */
export const ON_A_SHEET: Dialect = { ...DRAWN, root: 'xdr:', rooms: ['xdr:txBody'] }

export interface DrawnPart {
  name: string
  dialect: Dialect
  pieces: Array<Piece<InRun>>
  links: Links
}

/** Not every program says at the beginning of a part what `a:` means, and a new line needs to know it wherever it stands. */
function knowsItsNames(file: OfficeFile, name: string): void {
  const xml = file.text(name)
  const [space] = /\sxmlns:a="[^"]*"/.exec(xml) ?? []
  const [root = ''] = /<[^\s<>/!?][^<>]*>/.exec(xml) ?? []
  if (space !== undefined && !root.includes(' xmlns:a=')) file.write(name, xml.replace(root, () => root.replace(/\/?>$/, (end) => `${space}${end}`)))
}

export function readDrawn(file: OfficeFile, name: string, dialect: Dialect, said: string, problems: Problems): DrawnPart {
  if (file.text(name).includes('{{')) knowsItsNames(file, name)
  const links = readLinks(file, name, problems)
  return { name, dialect, links, pieces: withLinks(readFlow(file.text(name), dialect, problems, said), links) }
}

/** The titles of the charts and of their axes, where one has a place. Their numbers come from a table in the file, which nobody fills here. */
export const readCharts = (file: OfficeFile, problems: Problems): DrawnPart[] =>
  file.partsOf('drawingml.chart+xml').filter((name) => file.text(name).includes('{{')).map((name) => {
    const [place] = A_PLACE.exec(file.text(name).replace(/<c:rich>[\s\S]*?<\/c:rich>/g, '')) ?? []
    if (place) sayLost(place, name, problems)
    return readDrawn(file, name, CHART, 'the title of a chart', problems)
  })

export function fillDrawn(file: OfficeFile, parts: readonly DrawnPart[], levels: readonly Level[], writing: Writing, room: Room, ownNumber: () => number = () => 0): void {
  for (const { name, dialect, pieces, links } of parts) {
    if (pieces.every((piece) => typeof piece === 'string')) continue
    const own = new LinkWriter(file, name, links, writing, room)
    const linked = (xml: string, around: readonly Level[]) => own.put(xml, around)
    file.write(name, mend(writePieces(pieces, levels, writing, {
      value: (text, { runHead }, around) => inSlide(text, linked(runHead, around)),
      free: (text, { runHead, paragraphHead }, around) => markdownInSlide(blocksOf(text, { isFree: true }), { runHead: linked(runHead, around), paragraphHead }),
      ownNumber, linked,
    }, room), dialect))
    own.save()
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
  words.map(({ text, bold, italic, struck, underlined, code, up, down }) => {
    const head = withAttributes(runHead, 'a:rPr', { ...(bold && { b: '1' }), ...(italic && { i: '1' }), ...(underlined && { u: 'sng' }), ...(struck && { strike: 'sngStrike' }), ...((up || down) && { baseline: up ? '30000' : '-25000' }) })
    const letters = code ? withProperties(head, 'a:rPr', RUN_ORDER, { 'a:latin': `<a:latin ${MONO}/>`, 'a:cs': `<a:cs ${MONO}/>` }) : head
    return `<a:r>${letters}<a:t>${inSlide(text, letters)}</a:t></a:r>`
  }).join('')

const PARAGRAPH_ORDER = ['a:lnSpc', 'a:spcBef', 'a:spcAft', 'a:buClrTx', 'a:buClr', 'a:buSzTx', 'a:buSzPct', 'a:buSzPts', 'a:buFontTx', 'a:buFont', 'a:buNone', 'a:buAutoNum', 'a:buChar', 'a:buBlip', 'a:tabLst', 'a:defRPr', 'a:extLst']
const POINTS = { 'a:buNone': null, 'a:buAutoNum': null, 'a:buChar': null, 'a:buBlip': null, 'a:buFont': null, 'a:buFontTx': null }

export const paragraphInSlide = (words: readonly Words[], head: string, runHead: string): string =>
  `<a:p>${runsLeft(plainWords(words)) ? withAttributes(head, 'a:pPr', { rtl: '1', algn: 'r' }) : head}${runsInSlide(words, runHead)}</a:p>`

interface InBox {
  /** The body of a slide has points at each of its paragraphs, and only the entries of a list shall have one. */
  isBody?: boolean
  /** The numbers of the entries, when some of them stand on other slides. */
  numbers?: ReadonlyMap<Block, number | undefined>
  /** Of the letters of a program, in points. */
  codeSize?: number
  /** How far each depth of a list stands inside, in points. */
  indent?: number
}

/** Markdown in a text box, which has no headings and no tables: a heading is bold, and a row of a table is a line with its names. */
export function markdownInSlide(blocks: readonly Block[], { runHead, paragraphHead }: InRun, { isBody = false, numbers, codeSize, indent = Math.max(22.5, (Number(/\ssz="(\d+)"/.exec(runHead)?.[1] ?? 0) / 100) * 1.125) }: InBox = {}): string {
  const inside = Math.round(indent * 12_700)
  const begins = firstNumbers(blocks, numbers)
  const plain = isBody ? '<a:pPr marL="0" indent="0"><a:buNone/></a:pPr>' : paragraphHead
  const paragraph = (words: readonly Words[], head: string) => paragraphInSlide(words, head, runHead)
  const write = (block: Block): string => {
    switch (block.kind) {
      case 'heading':
        return paragraph(block.words.map((one) => ({ ...one, bold: true })), withProperties(plain, 'a:pPr', PARAGRAPH_ORDER, { ...POINTS, 'a:buNone': '<a:buNone/>' }))
      case 'paragraph':
        return paragraph(block.words, block.depth > 0 ? withAttributes(plain, 'a:pPr', { marL: String(inside * block.depth), indent: '0' }) : plain)
      case 'entry': {
        const level = Math.min(block.depth, 8)
        const { from, isOther } = begins.get(block) ?? { from: 1, isOther: false }
        const head = withProperties(paragraphHead, 'a:pPr', PARAGRAPH_ORDER, {
          ...POINTS, 'a:buFont': '<a:buFont typeface="Arial"/>',
          ...(block.isNumbered ? { 'a:buAutoNum': `<a:buAutoNum type="${['arabic', 'alphaLc', 'romanLc'][level % 3]}${isOther ? 'ParenR' : 'Period'}"${from === 1 ? '' : ` startAt="${from}"`}/>` } : { 'a:buChar': `<a:buChar char="${['•', '–', '·'][level % 3]}"/>` }),
        })
        return paragraph(block.words, withAttributes(head, 'a:pPr', { marL: String(inside * (level + 1)), indent: String(-inside), ...(level > 0 && { lvl: String(level) }) }))
      }
      case 'code':
        return paragraphInSlide([{ text: block.text, code: true }], plain, codeSize === undefined ? runHead : withAttributes(runHead, 'a:rPr', { sz: String(Math.round(codeSize * 100)) }))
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

/**
 * With which number the lists of a text box begin. PowerPoint counts on from one entry to the next as long as nothing else of the same depth stands between
 * them, so behind a paragraph each of them has to say it. LibreOffice counts on behind a paragraph too, unless the list has another sign: so a second list
 * that begins anew has `1)` where the first one has `1.`. Left out: it is the first list of its depth, and begins with 1.
 */
function firstNumbers(blocks: readonly Block[], numbers?: ReadonlyMap<Block, number | undefined>): Map<Block, { from: number; isOther: boolean }> {
  const begins = new Map<Block, { from: number; isOther: boolean }>()
  const counts = new Map<number, number>()
  /** By their depth: which list counts at the moment, and the last one that did, as long as no entry around it has come. */
  const open: Array<{ list: number; from: number; isOther: boolean } | undefined> = []
  const last: typeof open = []
  for (const block of blocks) {
    open.length = Math.min(open.length, block.kind === 'entry' ? block.depth + 1 : 'depth' in block ? block.depth : 0)
    if (block.kind !== 'entry') continue
    last.length = Math.min(last.length, block.depth + 1)
    if (!block.isNumbered) {
      open[block.depth] = undefined
      continue
    }
    const number = numbers?.get(block) ?? (counts.get(block.list) ?? block.from - 1) + 1
    counts.set(block.list, number)
    if (open[block.depth]?.list !== block.list) {
      const before = last[block.depth]
      open[block.depth] = last[block.depth] = { list: block.list, from: number, isOther: before !== undefined && (before.list === block.list || number > before.from ? before.isOther : !before.isOther) }
    }
    const { from, isOther } = open[block.depth]!
    if (from !== 1 || isOther) begins.set(block, { from, isOther })
  }
  return begins
}
