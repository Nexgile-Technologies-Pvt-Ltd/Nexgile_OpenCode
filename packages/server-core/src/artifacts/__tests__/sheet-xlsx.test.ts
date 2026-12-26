import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { parseSheetContent } from '@nexgile/shared/artifact-types/sheet'
import { exportSheetXlsx, SheetExportError, withFormulaResults } from '../sheet-xlsx'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const SCRIPT = resolve(AGENT_RESOURCES_ROOT, 'resources/scripts/xlsx_tool.py')
const hasUv = spawnSync(process.env.NEXGILE_UV || 'uv', ['--version']).status === 0

const SHEET = JSON.stringify({
  sheets: [{ name: 'Budget', cells: { A1: { v: 'Rent' }, B1: { v: 1200, fmt: 'currency' }, A2: { v: 'Total' }, B2: { f: 'SUM(B1:B1)', fmt: 'currency' } } }],
})

describe('exportSheetXlsx (ART-43)', () => {
  it('refuses content that is not a sheet, and a missing tool', async () => {
    await expect(exportSheetXlsx('{"nope": 1}', { script: SCRIPT })).rejects.toBeInstanceOf(SheetExportError)
    await expect(exportSheetXlsx(SHEET, { script: null })).rejects.toThrow('not available')
  })

  it('writes what each formula shows, for the readers that never calculate', () => {
    const cells = { A1: { v: 'Tom & "Lee"' }, A2: { v: 2.5 }, B1: { f: 'SUM(A2:A2)' }, B2: { f: 'CONCAT(A1,"<x>")' }, B3: { f: 'A2>1' }, B4: { f: 'A2/0' }, B5: { f: 'XLOOKUP(1,A2:A2,A2:A2)' }, B6: { f: 'B6+1' }, B7: { f: 'A9' } }
    const parsed = parseSheetContent({ sheets: [{ name: 'Costs', cells }, { name: 'More', cells: { A1: { f: 'Costs!A2*2' } } }] })
    if (!parsed.ok) throw new Error(parsed.error)
    const book = zipSync({
      'xl/worksheets/sheet1.xml': strToU8(['B1', 'B2', 'B3', 'B4', 'B5', 'B6'].map(key => `<c r="${key}" s="1"><f>x</f><v /></c>`).join('')),
      'xl/worksheets/sheet2.xml': strToU8('<c r="A1"><f>Costs!A2*2</f><v></v></c><c r="A2" t="n"><v>7</v></c>'),
      'xl/workbook.xml': strToU8('<workbook/>'),
    })
    const files = unzipSync(withFormulaResults(book, parsed.content))
    expect(strFromU8(files['xl/worksheets/sheet1.xml']!)).toBe([
      '<c r="B1" s="1" t="n"><f>x</f><v>2.5</v></c>',
      '<c r="B2" s="1" t="str"><f>x</f><v>Tom &amp; "Lee"&lt;x&gt;</v></c>',
      '<c r="B3" s="1" t="b"><f>x</f><v>1</v></c>',
      '<c r="B4" s="1" t="e"><f>x</f><v>#DIV/0!</v></c>',
      '<c r="B5" s="1"><f>x</f><v /></c>',
      '<c r="B6" s="1"><f>x</f><v /></c>',
    ].join(''))
    expect(strFromU8(files['xl/worksheets/sheet2.xml']!)).toBe('<c r="A1" t="n"><f>Costs!A2*2</f><v>5</v></c><c r="A2" t="n"><v>7</v></c>')
    expect(strFromU8(files['xl/workbook.xml']!)).toBe('<workbook/>')
  })

  it.skipIf(!hasUv)('builds a workbook whose formula stays a formula', async () => {
    const bytes = await exportSheetXlsx(SHEET, { script: SCRIPT })
    const files = unzipSync(bytes)
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!)
    expect(sheet).toContain('<f>SUM(B1:B1)</f><v>1200</v>')
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('name="Budget"')
  }, 180_000)
})
