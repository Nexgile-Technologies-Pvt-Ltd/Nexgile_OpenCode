import { describe, expect, it } from 'bun:test'
import { computeWorkbook, evaluateFormula, isSheetError, shiftFormula, type FormulaSheet } from '../formula.ts'
import { formulaPieces } from '../refs.ts'

const sheet = (cells: FormulaSheet['cells'], name = 'Sheet1'): FormulaSheet => ({ name, cells })
const value = (sheets: FormulaSheet[], key: string, name = 'Sheet1') => {
  const v = computeWorkbook(sheets).get(name)?.get(key)
  return isSheetError(v) ? v.code : v
}

const nums = sheet({
  A1: { v: 'Item' },
  B1: { v: 'Amount' },
  B2: { v: 10 },
  B3: { v: 20 },
  B4: { v: 30.5 },
  B5: { v: 'n/a' },
  B6: { v: true },
  B7: { v: null },
})

describe('functions', () => {
  it('SUM ignores text and booleans in ranges', () => {
    expect(evaluateFormula('SUM(B2:B10)', [nums], 'Sheet1')).toBe(60.5)
  })
  it('SUM coerces typed arguments', () => {
    expect(evaluateFormula('SUM(1, "2", TRUE)', [nums], 'Sheet1')).toBe(4)
  })
  it('AVERAGE, MIN, MAX', () => {
    expect(evaluateFormula('AVERAGE(B2:B4)', [nums], 'Sheet1')).toBeCloseTo(20.1667, 3)
    expect(evaluateFormula('MIN(B2:B4)', [nums], 'Sheet1')).toBe(10)
    expect(evaluateFormula('MAX(B2:B4, 100)', [nums], 'Sheet1')).toBe(100)
    expect(evaluateFormula('MIN(C1:C5)', [nums], 'Sheet1')).toBe(0)
  })
  it('AVERAGE of no numbers is #DIV/0!', () => {
    const v = evaluateFormula('AVERAGE(C1:C3)', [nums], 'Sheet1')
    expect(isSheetError(v) && v.code).toBe('#DIV/0!')
  })
  it('COUNT and COUNTA', () => {
    expect(evaluateFormula('COUNT(B1:B10)', [nums], 'Sheet1')).toBe(3)
    expect(evaluateFormula('COUNTA(B1:B10)', [nums], 'Sheet1')).toBe(6)
    expect(evaluateFormula('COUNT(1, "2", "x")', [nums], 'Sheet1')).toBe(2)
  })
  it('IF, AND, OR', () => {
    expect(evaluateFormula('IF(B2>5, "big", "small")', [nums], 'Sheet1')).toBe('big')
    expect(evaluateFormula('IF(B2>50, "big")', [nums], 'Sheet1')).toBe(false)
    expect(evaluateFormula('AND(B2>5, B3>5)', [nums], 'Sheet1')).toBe(true)
    expect(evaluateFormula('AND(B2>5, B3>50)', [nums], 'Sheet1')).toBe(false)
    expect(evaluateFormula('OR(B2>50, B3>5)', [nums], 'Sheet1')).toBe(true)
  })
  it('ROUND half away from zero, negative digits, ABS', () => {
    expect(evaluateFormula('ROUND(2.5)', [], 'Sheet1')).toBe(3)
    expect(evaluateFormula('ROUND(-2.5)', [], 'Sheet1')).toBe(-3)
    expect(evaluateFormula('ROUND(1.005, 2)', [], 'Sheet1')).toBe(1.01)
    expect(evaluateFormula('ROUND(1234, -2)', [], 'Sheet1')).toBe(1200)
    expect(evaluateFormula('ABS(-4)', [], 'Sheet1')).toBe(4)
  })
  it('CONCAT and &', () => {
    expect(evaluateFormula('CONCAT(A1, ": ", B2)', [nums], 'Sheet1')).toBe('Item: 10')
    expect(evaluateFormula('A1 & " " & B4', [nums], 'Sheet1')).toBe('Item 30.5')
  })
  it('TODAY is the date serial of the day', () => {
    const v = evaluateFormula('TODAY()', [], 'Sheet1', () => new Date(2026, 10, 19, 15, 30))
    expect(v).toBe(46345)
  })
})

describe('operators', () => {
  it('precedence and unary minus', () => {
    expect(evaluateFormula('1+2*3', [], 'Sheet1')).toBe(7)
    expect(evaluateFormula('(1+2)*3', [], 'Sheet1')).toBe(9)
    expect(evaluateFormula('-2^2', [], 'Sheet1')).toBe(4)
    expect(evaluateFormula('2^3^2', [], 'Sheet1')).toBe(64)
    expect(evaluateFormula('50%', [], 'Sheet1')).toBe(0.5)
    expect(evaluateFormula('1 = 1', [], 'Sheet1')).toBe(true)
    expect(evaluateFormula('"a" <> "A"', [], 'Sheet1')).toBe(false)
  })
})

describe('errors', () => {
  it('#DIV/0!', () => {
    const v = evaluateFormula('1/0', [], 'Sheet1')
    expect(isSheetError(v) && v.code).toBe('#DIV/0!')
  })
  it('#NAME? for an unknown function or a bare name', () => {
    for (const f of ['NOPE(1)', 'foo + 1', 'SUM(']) {
      const v = evaluateFormula(f, [], 'Sheet1')
      expect(isSheetError(v) && v.code).toBe('#NAME?')
    }
  })
  it('#REF! for a missing sheet', () => {
    const v = evaluateFormula('Missing!A1 + 1', [nums], 'Sheet1')
    expect(isSheetError(v) && v.code).toBe('#REF!')
  })
  it('#VALUE! for text in arithmetic', () => {
    const v = evaluateFormula('A1 * 2', [nums], 'Sheet1')
    expect(isSheetError(v) && v.code).toBe('#VALUE!')
  })
  it('errors propagate through functions', () => {
    const s = sheet({ A1: { f: '1/0' }, A2: { f: 'SUM(A1, 1)' } })
    expect(value([s], 'A2')).toBe('#DIV/0!')
  })
})

describe('references', () => {
  it('cross-sheet references, quoted and bare', () => {
    const data = sheet({ A1: { v: 5 }, A2: { v: 7 } }, 'My data')
    const other = sheet({ A1: { v: 100 } }, 'Rates')
    const main = sheet({ A1: { f: "SUM('My data'!A1:A2) * Rates!A1" } })
    expect(value([main, data, other], 'A1')).toBe(1200)
  })
  it('$ references and a chain of formulas', () => {
    const s = sheet({ A1: { v: 2 }, A2: { f: '$A$1 * 3' }, A3: { f: 'A2 + A1' } })
    expect(value([s], 'A3')).toBe(8)
  })
  it('editing an input changes the total', () => {
    const cells: FormulaSheet['cells'] = { B2: { v: 1 }, B3: { v: 2 }, B11: { f: 'SUM(B2:B10)' } }
    expect(value([sheet(cells)], 'B11')).toBe(3)
    expect(value([sheet({ ...cells, B3: { v: 40 } })], 'B11')).toBe(41)
  })
})

describe('circular references', () => {
  it('a self reference is #CIRC!, not a hang', () => {
    expect(value([sheet({ A1: { f: 'A1 + 1' } })], 'A1')).toBe('#CIRC!')
  })
  it('a longer cycle marks its cells and spares the rest', () => {
    const s = sheet({ A1: { f: 'B1' }, B1: { f: 'C1' }, C1: { f: 'A1 * 2' }, D1: { v: 4 }, E1: { f: 'D1 + 1' } })
    expect(value([s], 'A1')).toBe('#CIRC!')
    expect(value([s], 'C1')).toBe('#CIRC!')
    expect(value([s], 'E1')).toBe(5)
  })
  it('a range that contains its own cell', () => {
    expect(value([sheet({ A1: { v: 1 }, A3: { f: 'SUM(A1:A5)' } })], 'A3')).toBe('#CIRC!')
  })
  it('a cycle across sheets', () => {
    const a = sheet({ A1: { f: 'Two!A1' } }, 'One')
    const b = sheet({ A1: { f: 'One!A1' } }, 'Two')
    expect(value([a, b], 'A1', 'One')).toBe('#CIRC!')
  })
})

describe('shiftFormula', () => {
  it('moves relative parts and keeps $ parts and text', () => {
    expect(shiftFormula('SUM(B2:B10) + $A$1 + A$1 + "B2"', 1, 0)).toBe('SUM(B3:B11) + $A$1 + A$1 + "B2"')
    expect(shiftFormula('A1*2', 0, 2)).toBe('C1*2')
    expect(shiftFormula('A1', -1, 0)).toBe('#REF!')
    expect(shiftFormula("'My data'!A1 + Rates!B2", 1, 0)).toBe("'My data'!A2 + Rates!B3")
  })
  it('moves whole columns and rows, and leaves names, functions and columns of a table alone', () => {
    expect(shiftFormula('SUM(A:A)+SUM($B:C)+SUM(1:$2)', 1, 1)).toBe('SUM(B:B)+SUM($B:D)+SUM(2:$2)')
    expect(shiftFormula('LOG10(A1)+Q1_2026+Fees[Q1]+Fees[[#This Row],[Q2]]+TAX.A1', 1, 0)).toBe('LOG10(A2)+Q1_2026+Fees[Q1]+Fees[[#This Row],[Q2]]+TAX.A1')
    expect(shiftFormula("'It''s B2'!B2&\"say \"\"B2\"\"\"&[1]Codes!B1048575", 1, 0)).toBe("'It''s B2'!B3&\"say \"\"B2\"\"\"&[1]Codes!B1048576")
  })
})

describe('scale', () => {
  it('computes 5,000 rows × 20 columns with a total per column quickly', () => {
    const cells: FormulaSheet['cells'] = {}
    for (let r = 1; r <= 5000; r++) for (let c = 0; c < 20; c++) cells[`${String.fromCharCode(65 + c)}${r}`] = { v: r }
    for (let c = 0; c < 20; c++) {
      const col = String.fromCharCode(65 + c)
      cells[`${col}5001`] = { f: `SUM(${col}1:${col}5000)` }
    }
    const started = performance.now()
    const out = computeWorkbook([sheet(cells)])
    expect(out.get('Sheet1')!.get('T5001')).toBe((5000 * 5001) / 2)
    expect(performance.now() - started).toBeLessThan(2000)
  })
})

describe('formulaPieces', () => {
  it('gives the references with their sheet and the text between them', () => {
    expect(formulaPieces("SUM('My data'!$B2:C$9)*Rate").map((p) => (typeof p === 'string' ? p : [p.sheet, p.from, p.to]))).toEqual([
      'SUM(',
      ["'My data'", { row: 1, col: 1, rowFixed: false, colFixed: true }, { row: 8, col: 2, rowFixed: true, colFixed: false }],
      ')*Rate',
    ])
    expect(formulaPieces('ZZZ1+A1048577+"A1')).toEqual(['ZZZ1+A1048577+"A1'])
    expect(formulaPieces('')).toEqual([])
  })
})
