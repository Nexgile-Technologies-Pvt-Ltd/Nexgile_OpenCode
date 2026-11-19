import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import { exportSheetXlsx, SheetExportError } from '../sheet-xlsx'

const SCRIPT = resolve(import.meta.dir, '../../../../../apps/electron/resources/scripts/xlsx_tool.py')
const hasUv = spawnSync(process.env.NEXGILE_UV || 'uv', ['--version']).status === 0

const SHEET = JSON.stringify({
  sheets: [{ name: 'Budget', cells: { A1: { v: 'Rent' }, B1: { v: 1200, fmt: 'currency' }, A2: { v: 'Total' }, B2: { f: 'SUM(B1:B1)', fmt: 'currency' } } }],
})

describe('exportSheetXlsx (ART-43)', () => {
  it('refuses content that is not a sheet, and a missing tool', async () => {
    await expect(exportSheetXlsx('{"nope": 1}', { script: SCRIPT })).rejects.toBeInstanceOf(SheetExportError)
    await expect(exportSheetXlsx(SHEET, { script: null })).rejects.toThrow('not available')
  })

  it.skipIf(!hasUv)('builds a workbook whose formula stays a formula', async () => {
    const bytes = await exportSheetXlsx(SHEET, { script: SCRIPT })
    const files = unzipSync(bytes)
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!)
    expect(sheet).toContain('<f>SUM(B1:B1)</f>')
    expect(strFromU8(files['xl/workbook.xml']!)).toContain('name="Budget"')
  }, 180_000)
})
