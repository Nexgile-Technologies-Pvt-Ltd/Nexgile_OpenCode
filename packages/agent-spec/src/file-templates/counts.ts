/** How much is in a file that was written, as a reader of files counts it too: a list of files says so before somebody opens one. */
import type { TemplateKind } from '../schema/written-files.ts'
import { OfficeFile } from './office-file.ts'

export interface Counted {
  what: 'sheets' | 'rows' | 'slides'
  count: number
}

/** A row with a cell in it that says something. Excel keeps rows that have a height only. */
const ROW = /<(?:\w+:)?row\b[^>]*(?<!\/)>(?:(?!<\/(?:\w+:)?row>)[\s\S])*?<(?:\w+:)?(?:v|f|is)\b/g

/** Of Word: nothing. How many pages a document has is known when it is printed. */
export function countsIn(kind: TemplateKind, bytes: Uint8Array): Counted[] {
  const file = kind === 'docx' ? null : OfficeFile.open(bytes)
  if (!file) return []
  if (kind === 'pptx') return [{ what: 'slides', count: file.partsOf('presentationml.slide+xml').length }]
  const sheets = file.partsOf('spreadsheetml.worksheet+xml')
  return [{ what: 'sheets', count: sheets.length }, { what: 'rows', count: sheets.reduce((sum, name) => sum + (file.text(name).match(ROW)?.length ?? 0), 0) }]
}
