/** How much is in a written file. That a reader counts the same is in `packages/agent-runtime/src/written-files/__tests__/looks.test.ts`. */
import { describe, expect, test } from 'bun:test'
import { countsIn, writeRows, writeText } from '../index.ts'
import { OfficeFile } from '../office-file.ts'

const NONE = { kind: 'unknown' } as const
const rows = (count: number) => {
  const written = writeRows('xlsx', { name: 'Rows', rows: Array.from({ length: count }, (_, n) => ({ part: `P-${n}`, note: '' })), fields: [{ field: 'part', heading: 'Part', type: NONE }, { field: 'note', heading: 'Note', type: NONE }] }, { timeZone: 'UTC' })
  if (!written.ok) throw new Error(written.message)
  return written.bytes
}

describe('counts', () => {
  test('of a workbook: its sheets and the rows with something in them, with that of the headings', () => {
    expect([0, 14, 5_000].map((count) => countsIn('xlsx', rows(count)))).toEqual([1, 15, 5_001].map((count) => [{ what: 'sheets', count: 1 }, { what: 'rows', count }]))
  })

  test('a row that has only a height is no row, also when one with values comes behind it', () => {
    const file = OfficeFile.open(rows(2))!
    const [sheet] = file.partsOf('spreadsheetml.worksheet+xml')
    file.write(sheet!, file.text(sheet!).replace('</sheetData>', '<row r="9" ht="30"/><row r="10" ht="30"></row><row r="11"><c r="A11"/></row><row r="12"><c r="A12"><v>1</v></c></row></sheetData>'))
    expect(countsIn('xlsx', file.bytes())[1]).toEqual({ what: 'rows', count: 4 })
  })

  test('of slides: how many, and of Word and of no file at all: nothing', () => {
    const slides = writeText('pptx', '# One\n\nText\n\n# Two\n\nText\n\n# Three', { timeZone: 'UTC' })
    const text = writeText('docx', '# One', { timeZone: 'UTC' })
    expect(slides.ok && countsIn('pptx', slides.bytes)).toEqual([{ what: 'slides', count: 3 }])
    expect(text.ok && countsIn('docx', text.bytes)).toEqual([])
    expect(countsIn('xlsx', new Uint8Array([1, 2, 3]))).toEqual([])
  })
})
