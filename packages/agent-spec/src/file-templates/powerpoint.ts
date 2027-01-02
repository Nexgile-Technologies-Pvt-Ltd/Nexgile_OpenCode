/** A PowerPoint presentation with places. */
import type { Dialect } from './flow.ts'
import type { Level, Writing } from './data.ts'
import { type DrawnPart, fillDrawn, readCharts, readDrawn } from './drawn.ts'
import type { Room } from './fill.ts'
import type { OfficeFile } from './office-file.ts'
import type { Problems } from './pieces.ts'

const SLIDES: Dialect = {
  root: 'p:', paragraph: 'a:p', paragraphHead: 'a:pPr', run: 'a:r', runHead: 'a:rPr', text: 'a:t', row: 'a:tr', table: 'a:tbl', hasOwnFlow: '', code: '', keeps: ['a:fld', 'a:br', 'a14:m'],
  rooms: ['a:txBody', 'p:txBody'], frame: 'p:graphicFrame',
}
const PRESENTATION = 'presentationml.presentation.main+xml'

export interface PowerPointTemplate {
  parts: DrawnPart[]
  /** The numbers that the drawings and the rows of tables have. */
  taken: ReadonlySet<number>
}

export function readPowerPoint(file: OfficeFile, problems: Problems): PowerPointTemplate | null {
  const [presentation] = file.partsOf(PRESENTATION)
  if (presentation === undefined) return null
  const slides = [...file.partsOf('presentationml.slide+xml'), ...file.partsOf('presentationml.notesSlide+xml')]
  const parts = slides.map((name) => readDrawn(file, name, SLIDES, `“${name.slice(name.lastIndexOf('/') + 1, -4)}”`, problems))
  const taken = new Set(parts.flatMap(({ name }) => [...file.text(name).matchAll(/<(?:p:cNvPr\b[^>]*?\sid|a16:rowId\b[^>]*?\sval)="(\d+)"/g)].map(([, id]) => Number(id))))
  return { parts: [...parts, ...readCharts(file, problems)], taken }
}

export function fillPowerPoint(file: OfficeFile, { parts, taken }: PowerPointTemplate, levels: readonly Level[], writing: Writing, room: Room): void {
  let number = 1_000
  fillDrawn(file, parts, levels, writing, room, () => {
    while (taken.has(++number)) { /* the next one */ }
    return number
  })
}
