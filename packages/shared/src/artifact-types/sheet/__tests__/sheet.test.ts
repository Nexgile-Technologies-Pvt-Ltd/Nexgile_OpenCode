import { describe, expect, it } from 'bun:test'
import {
  applySheetCellEdits,
  cellFromInput,
  computeSheetContent,
  describeSheetForAgent,
  fillDown,
  formatCellValue,
  parseSheetContent,
  parseTsv,
  pasteTsv,
  rangeToTsv,
  sheetToCsv,
  sortByColumn,
  type SheetContent,
} from '../sheet.ts'
import { columnIndex, columnLetter, parseRangeKey } from '../refs.ts'

const budget: SheetContent = {
  sheets: [
    {
      name: 'Budget',
      frozen: { rows: 1, cols: 0 },
      cells: {
        A1: { v: 'Category' },
        B1: { v: 'Amount' },
        A2: { v: 'Rent' },
        B2: { v: 1200, fmt: 'currency' },
        A3: { v: 'Food' },
        B3: { v: 300, fmt: 'currency' },
        A4: { v: 'Travel' },
        B4: { v: 150, fmt: 'currency' },
        A5: { v: 'Total' },
        B5: { f: 'SUM(B2:B4)', fmt: 'currency' },
      },
    },
  ],
}

describe('refs', () => {
  it('column letters round trip', () => {
    for (const n of [0, 25, 26, 51, 701]) expect(columnIndex(columnLetter(n))).toBe(n)
    expect(columnLetter(27)).toBe('AB')
  })
})

describe('parseSheetContent', () => {
  it('accepts the content shape and drops a leading = from formulas', () => {
    const result = parseSheetContent(JSON.stringify({ sheets: [{ name: 'S', cells: { a1: { f: '=1+1' } } }] }))
    expect(result.ok && result.content.sheets[0]!.cells.A1).toEqual({ f: '1+1' })
  })
  it('refuses bad keys, duplicate names and junk', () => {
    expect(parseSheetContent({ sheets: [{ name: 'S', cells: { 'not a cell': { v: 1 } } }] }).ok).toBe(false)
    expect(parseSheetContent({ sheets: [{ name: 'S', cells: {} }, { name: 's', cells: {} }] }).ok).toBe(false)
    expect(parseSheetContent('{').ok).toBe(false)
    expect(parseSheetContent({ sheets: [{ name: 'S', cells: { A1: { v: 1, extra: true } } }] }).ok).toBe(false)
  })
})

describe('input and display', () => {
  it('reads typed input', () => {
    expect(cellFromInput('=SUM(A1:A2)')).toEqual({ f: 'SUM(A1:A2)' })
    expect(cellFromInput('1,250.5')).toEqual({ v: 1250.5 })
    expect(cellFromInput('$12.50')).toEqual({ v: 12.5, fmt: 'currency' })
    expect(cellFromInput('15%')).toEqual({ v: 0.15, fmt: 'percent' })
    expect(cellFromInput('true')).toEqual({ v: true })
    expect(cellFromInput('2026-11-19')).toEqual({ v: 46345, fmt: 'date' })
    expect(cellFromInput('hello')).toEqual({ v: 'hello' })
    expect(cellFromInput('')).toBeUndefined()
    expect(cellFromInput('42', { fmt: 'currency' })).toEqual({ v: 42, fmt: 'currency' })
    expect(cellFromInput('007', { fmt: 'text' })).toEqual({ v: '007', fmt: 'text' })
  })
  it('formats values', () => {
    expect(formatCellValue(1650, 'currency', { locale: 'en-US' })).toBe('$1,650.00')
    expect(formatCellValue(0.125, 'percent', { locale: 'en-US' })).toBe('12.5%')
    expect(formatCellValue(1234.5, 'number', { locale: 'en-US' })).toBe('1,234.50')
    expect(formatCellValue(46345, 'date')).toBe('2026-11-19')
    expect(formatCellValue(0.1 + 0.2)).toBe('0.3')
  })
})

describe('grid operations', () => {
  it('pastes a 3×3 TSV range', () => {
    const { content, range } = pasteTsv(budget, 0, { row: 6, col: 0 }, 'a\t1\t=B7*2\nb\t2\t=B8*2\nc\t3\t=B9*2\n')
    const values = computeSheetContent(content).get('Budget')!
    expect(values.get('A7')).toBe('a')
    expect(values.get('B9')).toBe(3)
    expect(values.get('C8')).toBe(4)
    expect(range).toEqual(parseRangeKey('A7:C9')!)
  })
  it('parses quoted TSV fields', () => {
    expect(parseTsv('"a\tb"\tc\r\n"x ""y"""\t')).toEqual([['a\tb', 'c'], ['x "y"', '']])
  })
  it('copies a range as TSV of what cells show', () => {
    expect(rangeToTsv(budget, 0, parseRangeKey('A4:B5')!)).toBe('Travel\t150\nTotal\t1650')
  })
  it('fills down with shifted formulas', () => {
    const content: SheetContent = { sheets: [{ name: 'S', cells: { A1: { v: 2 }, A2: { v: 3 }, B1: { f: 'A1*10' } } }] }
    const filled = fillDown(content, 0, parseRangeKey('B1:B2')!)
    expect(filled.sheets[0]!.cells.B2).toEqual({ f: 'A2*10', v: undefined })
    expect(computeSheetContent(filled).get('S')!.get('B2')).toBe(30)
  })
  it('sorts rows below the frozen header by a column', () => {
    const data: SheetContent = {
      sheets: [{ name: 'S', frozen: { rows: 1, cols: 0 }, cells: { A1: { v: 'n' }, A2: { v: 3 }, A3: { v: 1 }, A4: { v: 2 }, B2: { f: 'A2*2' } } }],
    }
    const sorted = sortByColumn(data, 0, 0, 'asc')
    const values = computeSheetContent(sorted).get('S')!
    expect([values.get('A1'), values.get('A2'), values.get('A3'), values.get('A4')]).toEqual(['n', 1, 2, 3])
    // The formula moved with its row and still doubles its own row's value.
    expect(sorted.sheets[0]!.cells.B4).toEqual({ f: 'A4*2' })
    expect(values.get('B4')).toBe(6)
  })
})

describe('exports and agent edits', () => {
  it('CSV of one sheet has computed values and quoting', () => {
    const content: SheetContent = { sheets: [{ name: 'S', cells: { A1: { v: 'a, b' }, B1: { v: 1200 }, B2: { f: 'B1/3' } } }] }
    expect(sheetToCsv(content, 0)).toBe('"a, b",1200\r\n,400\r\n')
  })
  it('edits address cells and update totals', () => {
    const result = applySheetCellEdits(budget, [{ path: 'cells.B3', cell: { v: 500, fmt: 'currency' } }])
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.changed).toEqual(['Budget!B3'])
    expect(computeSheetContent(result.content).get('Budget')!.get('B5')).toBe(1850)
    expect(applySheetCellEdits(budget, [{ sheet: 'Nope', path: 'cells.A1', cell: null }]).ok).toBe(false)
    expect(applySheetCellEdits(budget, [{ path: 'B3', cell: null } as never]).ok).toBe(false)
  })
  it('describes cells with inputs and computed values for the agent', () => {
    const text = describeSheetForAgent(budget)
    expect(text).toContain('Sheet "Budget" (5 rows × 2 columns, A1:B5)')
    expect(text).toContain('B5 =SUM(B2:B4) → $1,650.00')
  })
})
