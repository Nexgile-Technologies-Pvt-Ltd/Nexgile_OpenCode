import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { sheetFormatOf, xlsxToSheetContent, XlsxImportError } from '../xlsx-import.ts'
import { computeSheetContent, sheetToXlsxSpec, type SheetContent } from '../sheet.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const SCRIPT = resolve(AGENT_RESOURCES_ROOT, 'resources/scripts/xlsx_tool.py')
const uv = process.env.NEXGILE_UV || 'uv'
const hasUv = spawnSync(uv, ['--version']).status === 0

/** A small workbook written by hand, as Excel lays one out. */
function handWorkbook(): Uint8Array {
  return zipSync({
    'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Q&amp;A" sheetId="1" r:id="rId1"/><sheet name="Two" sheetId="2" r:id="rId2"/></sheets></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>'),
    'xl/sharedStrings.xml': strToU8('<sst><si><t>Item</t></si><si><r><t>Pr</t></r><r><t xml:space="preserve">ice &lt;€&gt;</t></r></si></sst>'),
    'xl/styles.xml': strToU8('<styleSheet><numFmts><numFmt numFmtId="164" formatCode="&quot;€&quot;#,##0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="10"/><xf numFmtId="14"/></cellXfs></styleSheet>'),
    'xl/worksheets/sheet1.xml': strToU8(
      '<worksheet><sheetViews><sheetView><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews>' +
        '<cols><col min="1" max="1" width="20" customWidth="1"/></cols><sheetData>' +
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2" t="inlineStr"><is><t>Tea</t></is></c><c r="B2" s="1"><v>3.5</v></c><c r="C2" s="2"><v>0.25</v></c><c r="D2" s="3"><v>46345</v></c><c r="E2" t="b"><v>1</v></c></row>' +
        '<row r="3"><c r="B3" s="1"><f>SUM(B2:B2)</f><v>3.5</v></c><c r="C3"><f t="shared" ref="C3:C4" si="0">B2*2</f><v>7</v></c><c r="C4"><f t="shared" si="0"/><v>14</v></c></row>' +
        '</sheetData><mergeCells count="1"><mergeCell ref="A5:B5"/></mergeCells></worksheet>',
    ),
    'xl/worksheets/sheet2.xml': strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>x</v></c></row></sheetData></worksheet>'),
    'xl/charts/chart1.xml': strToU8('<c:chartSpace/>'),
  })
}

describe('xlsxToSheetContent (ART-44)', () => {
  it('reads values, formulas, formats, widths and frozen rows, and names what it drops', () => {
    const { content, dropped } = xlsxToSheetContent(handWorkbook())
    expect(content.sheets.map((s) => s.name)).toEqual(['Q&A', 'Two'])
    const one = content.sheets[0]!
    expect(one.cells.A1).toEqual({ v: 'Item' })
    expect(one.cells.B1).toEqual({ v: 'Price <€>' })
    expect(one.cells.A2).toEqual({ v: 'Tea' })
    expect(one.cells.B2).toEqual({ v: 3.5, fmt: 'currency', cur: 'EUR' })
    expect(one.cells.C2).toEqual({ v: 0.25, fmt: 'percent' })
    expect(one.cells.D2).toEqual({ v: 46345, fmt: 'date' })
    expect(one.cells.E2).toEqual({ v: true })
    expect(one.cells.B3).toEqual({ f: 'SUM(B2:B2)', fmt: 'currency', cur: 'EUR' })
    expect(one.cells.C3).toEqual({ f: 'B2*2' })
    // Excel writes a formula that somebody filled down once, and only names it in the other cells
    expect(one.cells.C4).toEqual({ f: 'B3*2' })
    expect(one.colWidths).toEqual({ A: 140 })
    expect(one.frozen).toEqual({ rows: 1, cols: 0 })
    expect(content.sheets[1]!.cells.A1).toEqual({ v: 'x' })
    expect(dropped).toContain('charts')
    expect(dropped.some((d) => d.startsWith('merged cells'))).toBe(true)
    expect(dropped.some((d) => d.startsWith('shared formulas'))).toBe(false)
    expect(computeSheetContent(content).get('Q&A')!.get('B3')).toBe(3.5)
  })

  it('reads newer functions by the names that Excel shows, and days that count from 1904', () => {
    const files = { ...unzipSync(handWorkbook()) }
    files['xl/workbook.xml'] = strToU8('<workbook><workbookPr date1904="1"/><sheets><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>')
    files['xl/worksheets/sheet1.xml'] = strToU8('<worksheet><sheetData><row r="1"><c r="A1" s="3"><v>44883</v></c><c r="B1"><v>44883</v></c><c r="C1"><f>_xlfn.CONCAT("_xlfn.x",\'_xlfn.y\'!A1)</f></c><c r="D1"><f t="shared" si="9"/><v>7</v></c></row></sheetData></worksheet>')
    const { content, dropped } = xlsxToSheetContent(zipSync(files))
    expect(content.sheets[0]!.cells).toEqual({ A1: { v: 46345, fmt: 'date' }, B1: { v: 44883 }, C1: { f: `CONCAT("_xlfn.x",'_xlfn.y'!A1)` }, D1: { v: 7 } })
    // a file that names a formula and does not have it
    expect(dropped.some((d) => d.startsWith('shared formulas'))).toBe(true)
  })

  it('has a line break of a cell as one sign, also where a program on Windows has written the workbook', () => {
    const files = { ...unzipSync(handWorkbook()) }
    files['xl/worksheets/sheet1.xml'] = strToU8('<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>two\r\nlines</t></is></c><c r="B1" t="str"><v>a\r\n&lt;b&gt;</v></c></row></sheetData></worksheet>')
    expect(xlsxToSheetContent(zipSync(files)).content.sheets[0]!.cells).toEqual({ A1: { v: 'two\nlines' }, B1: { v: 'a\n<b>' } })
  })

  it('refuses a file that is not a workbook', () => {
    expect(() => xlsxToSheetContent(strToU8('not a zip'))).toThrow(XlsxImportError)
    expect(() => xlsxToSheetContent(zipSync({ 'word/document.xml': strToU8('<w/>') }))).toThrow('not an Excel workbook')
  })

  it('maps number formats to the sheet formats', () => {
    expect(sheetFormatOf(0, undefined)).toBe('general')
    expect(sheetFormatOf(3, undefined)).toBe('number')
    expect(sheetFormatOf(165, '[$$-409]#,##0.00')).toBe('currency')
    expect(sheetFormatOf(166, '0.0%')).toBe('percent')
    expect(sheetFormatOf(167, 'yyyy-mm-dd')).toBe('date')
    expect(sheetFormatOf(168, '#,##0;[Red]-#,##0')).toBe('number')
    expect(sheetFormatOf(49, '@')).toBe('text')
  })

  /** As a person's file goes: saved as a workbook, and made a sheet again. */
  const thereAndBack = (sheet: SheetContent): SheetContent => {
    const dir = mkdtempSync(join(tmpdir(), 'xlsx-back-'))
    writeFileSync(join(dir, 'spec.json'), JSON.stringify(sheetToXlsxSpec(sheet)))
    const out = join(dir, 'b.xlsx')
    const { status, stderr } = spawnSync(uv, ['run', '--python', '3.12', SCRIPT, 'build', out, '--spec', join(dir, 'spec.json'), '--recalc', 'never'], { timeout: 120_000, encoding: 'utf8' })
    if (status !== 0) throw new Error(stderr)
    return xlsxToSheetContent(new Uint8Array(readFileSync(out))).content
  }

  it.skipIf(!hasUv)('a sheet is the same after it was a workbook: words, amounts in their currencies, days and formulas', () => {
    const words = ['=1+1', '=HYPERLINK("http://a.example")', '#N/A', '#REF!', '007', '3-4', 'true', '+49 30 1234', " it's ", 'two\nlines', '<b>&amp;', 'Zoë 🎉', '-', '1e5']
    const currencies = ['EUR', 'BRL', 'CAD', 'CNY', 'JPY', 'KRW', 'PLN', 'KWD']
    const cells = Object.fromEntries([
      ...words.flatMap((v, i) => [[`A${i + 1}`, { v }], [`B${i + 1}`, { v, fmt: 'text' }]]),
      ...currencies.map((cur, i) => [`C${i + 1}`, { v: 12.5, fmt: 'currency', cur }]),
      // a number far from every day has to come through too, and stops nothing
      ...[46_345, 46_345.75, 1, 60, -3, 9_000_000, 1e21].map((v, i) => [`D${i + 1}`, { v, fmt: 'date' }]),
      ...['SUM(C1:C3)', 'XLOOKUP("a";A1:A3;B1:B3)', 'IF(A1="=";"_xlfn.";TEXTJOIN(",",TRUE,B1:B2))'].map((f, i) => [`E${i + 1}`, { f }]),
      ['F1', { v: true }], ['F2', { v: 'word', fmt: 'currency' }], ['F3', { v: 0.125, fmt: 'percent' }], ['F4', { v: -1234.5, fmt: 'number' }],
    ]) as SheetContent['sheets'][number]['cells']
    const back = thereAndBack({ sheets: [{ name: 'A & "B"', cells, frozen: { rows: 1, cols: 2 } }, { name: 'Empty', cells: {} }] })
    expect(back.sheets[0]!.cells).toEqual({ ...cells, E2: { f: 'XLOOKUP("a",A1:A3,B1:B3)' }, E3: { f: 'IF(A1="=","_xlfn.",TEXTJOIN(",",TRUE,B1:B2))' } })
    expect(back.sheets.map(({ name, frozen }) => [name, frozen])).toEqual([['A & "B"', { rows: 1, cols: 2 }], ['Empty', undefined]])
  }, 180_000)

  it.skipIf(!hasUv)('reads back a workbook xlsx_tool.py built from a sheet', () => {
    const sheet: SheetContent = {
      sheets: [
        { name: 'Budget', frozen: { rows: 1, cols: 0 }, cells: { A1: { v: 'Rent' }, B1: { v: 1200, fmt: 'currency' }, B2: { f: 'SUM(B1:B1)', fmt: 'currency' }, C1: { v: 0.5, fmt: 'percent' } } },
        { name: 'Notes', cells: { A1: { v: 'hello' } } },
      ],
    }
    const dir = mkdtempSync(join(tmpdir(), 'xlsx-import-'))
    writeFileSync(join(dir, 'spec.json'), JSON.stringify(sheetToXlsxSpec(sheet)))
    const out = join(dir, 'b.xlsx')
    expect(spawnSync(uv, ['run', '--python', '3.12', SCRIPT, 'build', out, '--spec', join(dir, 'spec.json'), '--recalc', 'never'], { timeout: 120_000 }).status).toBe(0)
    const { content } = xlsxToSheetContent(new Uint8Array(readFileSync(out)))
    expect(content.sheets.map((s) => s.name)).toEqual(['Budget', 'Notes'])
    expect(content.sheets[0]!.cells.A1).toEqual({ v: 'Rent' })
    expect(content.sheets[0]!.cells.B1).toEqual({ v: 1200, fmt: 'currency' })
    expect(content.sheets[0]!.cells.B2!.f).toBe('SUM(B1:B1)')
    expect(content.sheets[0]!.cells.C1!.fmt).toBe('percent')
    expect(content.sheets[0]!.frozen).toEqual({ rows: 1, cols: 0 })
  }, 180_000)
})
