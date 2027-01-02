/** A Word document with places. */
import { type Dialect, type InRun, mend, readFlow } from './flow.ts'
import { type Room, writePieces } from './fill.ts'
import type { Level, Writing } from './data.ts'
import { type DrawnPart, fillDrawn, readCharts } from './drawn.ts'
import { type Links, LinkWriter, readLinks, withLinks } from './links.ts'
import type { OfficeFile } from './office-file.ts'
import type { Piece, Problems } from './pieces.ts'
import { pageRoomOf, withTurnedPages } from './word-wide.ts'
import { inRun, markdownInWord, type PageRoom, WordStyles } from './word-words.ts'

const WORD: Dialect = {
  root: 'w:', paragraph: 'w:p', paragraphHead: 'w:pPr', run: 'w:r', runHead: 'w:rPr', text: 'w:t', row: 'w:tr', table: 'w:tbl', hasOwnFlow: 'w:txbxContent', code: 'w:instrText',
  keeps: ['w:sectPr', 'w:drawing', 'w:pict', 'w:object', 'w:br', 'w:fldChar', 'w:fldSimple', 'm:oMath', 'w:footnoteReference', 'w:endnoteReference', 'w:commentReference'],
  rooms: ['w:tc', 'w:txbxContent', 'w:hdr', 'w:ftr', 'w:footnote', 'w:endnote'], frame: null,
}
const DOCUMENT = 'wordprocessingml.document.main+xml'
const OTHERS = ['wordprocessingml.header+xml', 'wordprocessingml.footer+xml', 'wordprocessingml.footnotes+xml', 'wordprocessingml.endnotes+xml']

export interface WordTemplate {
  parts: Array<{ name: string; pieces: Array<Piece<InRun>>; links: Links }>
  charts: DrawnPart[]
  document: string
  page: PageRoom
  mostNumber: number
}

export function readWord(file: OfficeFile, problems: Problems): WordTemplate | null {
  const [document] = file.partsOf(DOCUMENT)
  if (document === undefined) return null
  const parts = [document, ...file.partsOf(...OTHERS)].map((name) => {
    const links = readLinks(file, name, problems)
    return { name, links, pieces: withLinks(readFlow(file.text(name), WORD, problems, sayPart(name)), links) }
  })
  const numbers = parts.flatMap(({ name }) => [...file.text(name).matchAll(/<wp:docPr\b[^>]*?\sid="(\d+)"/g)].map(([, id]) => Number(id)))
  return { parts, charts: readCharts(file, problems), document, page: pageRoomOf(file.text(document)), mostNumber: numbers.reduce((a, b) => Math.max(a, b), 0) }
}
const sayPart = (name: string): string => (name.includes('header') ? 'the head of the page' : name.includes('footer') ? 'the foot of the page' : name.includes('note') ? 'the footnotes' : '')

/** Writes the data into a copy of the file. */
export function fillWord(file: OfficeFile, { parts, charts, document, page, mostNumber }: WordTemplate, levels: readonly Level[], writing: Writing, room: Room): void {
  const styles = new WordStyles(file, document)
  let number = mostNumber
  const hand = { value: inRun, free: (text: string, at: InRun) => markdownInWord(text, at, styles, page, writing.isByRules === true), ownNumber: () => ++number }
  for (const { name, pieces, links } of parts) {
    if (pieces.every((piece) => typeof piece === 'string')) continue
    const own = new LinkWriter(file, name, links, writing, room)
    const written = mend(writePieces(pieces, levels, writing, { ...hand, linked: (xml, around) => own.put(xml, around) }, room), WORD)
    file.write(name, name === document ? withTurnedPages(written) : written)
    own.save()
  }
  fillDrawn(file, charts, levels, writing, room)
  styles.save()
}
