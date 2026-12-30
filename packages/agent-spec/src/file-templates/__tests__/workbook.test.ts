import { describe, expect, test } from 'bun:test'
import { emptyWorkbook, workbookFrom } from '../index.ts'
import { OfficeFile } from '../office-file.ts'
import { cellsOf, partsOf } from './office.ts'

const TYPES = '[Content_Types].xml'
/** The same file with another kind of workbook in its list. */
function as(kind: string, sheets = ['Costs']): Uint8Array {
  const file = OfficeFile.open(emptyWorkbook(sheets))!
  file.write(TYPES, file.text(TYPES).replace('spreadsheetml.sheet.main+xml', kind))
  return file.bytes()
}

describe('an empty workbook', () => {
  test('has the sheets with their names, and nothing in them', () => {
    const bytes = emptyWorkbook(['Plan & "real"', "Mia's <b>", 'März'])
    const parts = partsOf(bytes)
    expect(OfficeFile.open(Buffer.from(bytes))!.partsOf('spreadsheetml.worksheet+xml')).toHaveLength(3)
    expect([...parts['xl/workbook.xml']!.matchAll(/<sheet name="([^"]*)"/g)].map(([, name]) => name)).toEqual(['Plan &amp; &quot;real&quot;', "Mia's &lt;b&gt;", 'März'])
    expect(cellsOf(bytes, 3)).toEqual({})
  })
  test('is the same file each time, so a second try sends the same bytes', () => {
    expect(Buffer.from(emptyWorkbook(['A'])).equals(Buffer.from(emptyWorkbook(['A'])))).toBe(true)
  })
})

describe('a workbook from a template', () => {
  test('of Excel says that it is a workbook, and everything else is the same', () => {
    const template = as('spreadsheetml.template.main+xml')
    const [before, after] = [partsOf(template), partsOf(workbookFrom(template)!)]
    expect(after[TYPES]).toBe(before[TYPES]!.replace('spreadsheetml.template.main+xml', 'spreadsheetml.sheet.main+xml'))
    expect({ ...after, [TYPES]: '' }).toEqual({ ...before, [TYPES]: '' })
  })
  test('that is a workbook goes byte by byte', () => {
    const bytes = emptyWorkbook(['Costs'])
    expect(workbookFrom(bytes)).toBe(bytes)
  })
  test('with macros, of another program or without anything in it is none', () => {
    for (const kind of ['ms-excel.sheet.macroEnabled.main+xml', 'ms-excel.template.macroEnabled.main+xml', 'wordprocessingml.document.main+xml']) expect({ kind, book: workbookFrom(as(kind)) }).toEqual({ kind, book: null })
    for (const bytes of [new Uint8Array(0), new TextEncoder().encode('Item;Plan'), emptyWorkbook(['Costs']).slice(0, 200)]) expect(workbookFrom(bytes)).toBeNull()
  })
})
