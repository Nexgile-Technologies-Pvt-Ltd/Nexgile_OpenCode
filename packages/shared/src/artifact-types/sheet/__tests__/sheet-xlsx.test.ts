/**
 * XLSX export of a sheet artifact through the bundled `xlsx_tool.py build`, reopened with
 * openpyxl: formulas stay formulas (ART-43 acceptance). Skipped where uv or Python is missing.
 */
import { describe, expect, it } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { sheetToXlsxSpec, type SheetContent } from '../sheet.ts'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

const SCRIPT = resolve(AGENT_RESOURCES_ROOT, 'resources/scripts/xlsx_tool.py')
const uv = process.env.NEXGILE_UV || 'uv'
const hasTools = spawnSync(uv, ['--version']).status === 0 && spawnSync('python3', ['-c', 'import openpyxl']).status === 0

const content: SheetContent = {
  sheets: [
    {
      name: 'Budget',
      frozen: { rows: 1, cols: 0 },
      colWidths: { A: 140 },
      cells: {
        A1: { v: 'Category' },
        B1: { v: 'Amount' },
        A2: { v: 'Rent' },
        B2: { v: 1200, fmt: 'currency' },
        A3: { v: 'Food' },
        B3: { v: 300, fmt: 'currency' },
        A4: { v: 'Total' },
        B4: { f: 'SUM(B2:B3)', fmt: 'currency' },
        C2: { v: 46345, fmt: 'date' },
        D2: { v: '007', fmt: 'text' },
      },
    },
    { name: 'Notes', cells: { A1: { f: 'Budget!B4*2' } } },
  ],
}

describe('sheetToXlsxSpec', () => {
  it('maps cells, formats, widths and frozen rows', () => {
    const spec = sheetToXlsxSpec(content)
    const budget = spec.sheets[0]!
    expect(budget.freeze).toBe('A2')
    expect((budget.columns as Record<string, number>).A).toBe(20)
    expect((budget.cells as Record<string, unknown>).B4).toEqual({ value: '=SUM(B2:B3)', type: 'formula', number_format: 'currency' })
    expect((budget.cells as Record<string, unknown>).C2).toEqual({ value: 46345, number_format: 'date' })
  })

  it('writes a formula nobody can read as text, so that Excel opens the file', () => {
    const f = (formula: string) => sheetToXlsxSpec({ sheets: [{ name: 'S', cells: { A1: { f: formula } } }] }).sheets[0]!.cells as Record<string, unknown>
    for (const broken of ['SUM(B2:B4', 'A1)', '"open', 'A1+', '']) expect(f(broken).A1).toEqual({ value: `=${broken}`, type: 'text' })
    // A function or a form this engine does not know may be one Excel knows
    for (const kept of ['SUM(B2:B4)', 'NOSUCH(1)', 'SUM({1,2,3})', "'My sheet'!A1", '"a)"&A1', '50%']) expect(f(kept).A1).toEqual({ value: `=${kept}`, type: 'formula' })
  })

  it('writes what is typed as words after a "=" as text: no program reads it as a formula (#1790)', () => {
    const f = (formula: string) => (sheetToXlsxSpec({ sheets: [{ name: 'S', cells: { A1: { f: formula } } }] }).sheets[0]!.cells as Record<string, unknown>).A1
    for (const broken of ['10 EUR', '1,5*2', '1;5', '5 5', '"a" "b"', '*2', '(1+)*2', 'SUM(1+,2)', 'A1,5', 'CMD|calc', "cmd|'/c calc'!A1", '5%5']) expect(f(broken)).toEqual({ value: `=${broken}`, type: 'text' })
    for (const kept of ['SUM(A1:B2 B1:B9)', 'A1:A2,B1', 'SUM(,B2)', 'IF(A1,,2)', 'SUM(A:A)', 'Prices[Total]', 'A1#', 'Tax*2', '-(-2)', '"a|b"&A1']) expect(f(kept)).toEqual({ value: `=${kept}`, type: 'formula' })
  })

  it('puts the comma of the file between arguments that were typed with a semicolon (#1790)', () => {
    const f = (formula: string) => ((sheetToXlsxSpec({ sheets: [{ name: 'S', cells: { A1: { f: formula } } }] }).sheets[0]!.cells as Record<string, { value: string }>).A1!.value)
    expect(f('SUM(B2;B5)')).toBe('=SUM(B2,B5)')
    expect(f('IF(A2>5;"big; really";"it\'s; small")')).toBe('=IF(A2>5,"big; really","it\'s; small")')
    expect(f("SUM('Mai; Juni'!A1;2)")).toBe("=SUM('Mai; Juni'!A1,2)")
    // A list in braces parts its rows with it, in the file too
    expect(f('SUM({1;2};3)')).toBe('=SUM({1;2},3)')
    expect(f('SUM(B2,B5)')).toBe('=SUM(B2,B5)')
  })

  it.skipIf(!hasTools)('xlsx_tool.py writes a workbook that reopens with formulas intact', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sheet-xlsx-'))
    const specPath = join(dir, 'spec.json')
    const out = join(dir, 'budget.xlsx')
    writeFileSync(specPath, JSON.stringify(sheetToXlsxSpec(content)))
    const build = spawnSync(uv, ['run', '--python', '3.12', SCRIPT, 'build', out, '--spec', specPath, '--recalc', 'never'], { encoding: 'utf8', timeout: 120_000 })
    expect(build.status).toBe(0)
    const read = spawnSync(
      'python3',
      ['-c', `import json,sys
from openpyxl import load_workbook
wb = load_workbook(sys.argv[1])
b = wb['Budget']; n = wb['Notes']
print(json.dumps({"sheets": wb.sheetnames, "b4": b['B4'].value, "fmt": b['B4'].number_format, "freeze": b.freeze_panes, "notes": n['A1'].value, "d2": b['D2'].value, "c2": str(b['C2'].value)}))`, out],
      { encoding: 'utf8' },
    )
    expect(read.status).toBe(0)
    const wb = JSON.parse(read.stdout)
    expect(wb.sheets).toEqual(['Budget', 'Notes'])
    expect(wb.b4).toBe('=SUM(B2:B3)')
    expect(wb.fmt).toContain('$')
    expect(wb.freeze).toBe('A2')
    expect(wb.notes).toBe('=Budget!B4*2')
    expect(wb.d2).toBe('007')
    expect(wb.c2).toStartWith('2026-11-19')
  }, 150_000)
})
