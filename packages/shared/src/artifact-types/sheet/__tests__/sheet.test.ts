import { describe, expect, it } from 'bun:test'
import {
  applySheetCellEdits,
  applySheetToolEdits,
  isSheetCellPath,
  mergeSheetContents,
  cellFromInput,
  cellFromTyping,
  cellInputText,
  clearRange,
  computeSheetContent,
  copyRange,
  describeSheetForAgent,
  fillDown,
  formatCellValue,
  parseSheetContent,
  parseTsv,
  pasteRange,
  describeFormulaResults,
  sheetFormulaErrors,
  pasteTsv,
  rangeToTsv,
  setRangeFormat,
  sheetToCsv,
  sheetToXlsxSpec,
  sortByColumn,
  type SheetContent,
} from '../sheet.ts'
import { cellKey, columnIndex, columnLetter, nextTypingCell, parseRangeKey, SHEET_MAX_COLS, SHEET_MAX_ROWS } from '@nexgile/sheet-cells'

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
    expect(cellFromInput('=TODAY()')).toEqual({ f: 'TODAY()', fmt: 'date' })
    expect(cellFromInput('=today() + 14')).toEqual({ f: 'today() + 14', fmt: 'date' })
    expect(cellFromInput('=TODAY()-A1')).toEqual({ f: 'TODAY()-A1' })
    expect(cellFromInput('=TODAY()', { fmt: 'number' })).toEqual({ f: 'TODAY()', fmt: 'number' })
    expect(cellFromInput('hello')).toEqual({ v: 'hello' })
    expect(cellFromInput('')).toBeUndefined()
    expect(cellFromInput('42', { fmt: 'currency' })).toEqual({ v: 42, fmt: 'currency' })
    expect(cellFromInput('007', { fmt: 'text' })).toEqual({ v: '007', fmt: 'text' })
  })
  it('reads a decimal comma in a cell that shows a number, and 25 in a percent cell as 25%', () => {
    expect(cellFromInput('12,50', { v: 1, fmt: 'currency', cur: 'EUR' })).toEqual({ v: 12.5, fmt: 'currency', cur: 'EUR' })
    expect(cellFromInput('-1.234,5', { v: 1, fmt: 'number' })).toEqual({ v: -1234.5, fmt: 'number' })
    expect(cellFromInput('1,2')).toEqual({ v: '1,2' })
    const share = { v: 0.07, fmt: 'percent' as const }
    expect(cellInputText(share)).toBe('7%')
    expect(cellFromTyping(cellInputText(share), share)).toEqual(share)
    expect(cellFromTyping('25', share)).toEqual({ v: 0.25, fmt: 'percent' })
    expect(cellFromTyping('12,5', share)).toEqual({ v: 0.125, fmt: 'percent' })
    expect(cellFromTyping('0.3', share)).toEqual({ v: 0.3, fmt: 'percent' })
    expect(cellFromTyping('25', { v: 1, fmt: 'number' })).toEqual({ v: 25, fmt: 'number' })
    // The agent writes the value itself: 1.5 is 150%
    expect(cellFromInput('1.5', share)).toEqual({ v: 1.5, fmt: 'percent' })
  })
  it('formats values', () => {
    expect(formatCellValue(1650, 'currency', { locale: 'en-US' })).toBe('$1,650.00')
    expect(formatCellValue(0.125, 'percent', { locale: 'en-US' })).toBe('12.5%')
    expect(formatCellValue(1234.5, 'number', { locale: 'en-US' })).toBe('1,234.50')
    expect(formatCellValue(46345, 'date')).toBe('2026-11-19')
    expect(formatCellValue(0.1 + 0.2)).toBe('0.3')
  })
})

describe('the currency of an amount', () => {
  const sheet = (cells: SheetContent['sheets'][number]['cells']): SheetContent => ({ sheets: [{ name: 'S', cells }] })

  it('is the one that was typed, and stays when only the number changes', () => {
    expect(cellFromInput('€12.50')).toEqual({ v: 12.5, fmt: 'currency', cur: 'EUR' })
    expect(cellFromInput('12,50 €')).toEqual({ v: 12.5, fmt: 'currency', cur: 'EUR' })
    expect(cellFromInput('20', { v: 12.5, fmt: 'currency', cur: 'EUR' })).toEqual({ v: 20, fmt: 'currency', cur: 'EUR' })
    expect(cellFromInput('=A1*2', { v: 12.5, fmt: 'currency', cur: 'EUR' })).toEqual({ f: 'A1*2', fmt: 'currency', cur: 'EUR' })
    expect(cellFromInput('', { v: 12.5, fmt: 'currency', cur: 'EUR' })).toEqual({ fmt: 'currency', cur: 'EUR' })
    expect(cellFromInput('$20', { v: 12.5, fmt: 'currency', cur: 'EUR' })).toEqual({ v: 20, fmt: 'currency' })
    expect(cellFromInput('£5', { v: 1, fmt: 'number' })).toEqual({ v: 5, fmt: 'number' })
    expect(cellFromInput('1,5%')).toEqual({ v: 0.015, fmt: 'percent' })
    expect(cellFromInput('ICE 501')).toEqual({ v: 'ICE 501' })
  })

  it('is shown, told to the agent and written into the workbook', () => {
    const content = sheet({ A1: { v: 146.75, fmt: 'currency', cur: 'EUR' }, A2: { f: 'A1*2', fmt: 'currency', cur: 'EUR' }, A3: { v: 2, fmt: 'currency' } })
    expect(formatCellValue(146.75, 'currency', { locale: 'en-US', currency: 'EUR' })).toBe('€146.75')
    expect(describeSheetForAgent(content)).toContain('A2 =A1*2 → €293.50')
    const cells = sheetToXlsxSpec(content).sheets[0]!.cells as Record<string, { number_format?: string }>
    expect([cells.A1!.number_format, cells.A3!.number_format]).toEqual(['"€"#,##0.00', 'currency'])
    expect(parseSheetContent(JSON.stringify(content))).toEqual({ ok: true, content })
    expect(parseSheetContent(JSON.stringify(sheet({ A1: { v: 1, fmt: 'currency', cur: 'euro' } }))).ok).toBe(false)
  })

  it('is given to a range and taken away with the format', () => {
    const range = { start: { row: 0, col: 0 }, end: { row: 1, col: 0 } }
    const euros = setRangeFormat(sheet({ A1: { v: 5 } }), 0, range, 'currency', 'EUR')
    expect(euros.sheets[0]!.cells).toEqual({ A1: { v: 5, fmt: 'currency', cur: 'EUR' }, A2: { fmt: 'currency', cur: 'EUR' } })
    expect(setRangeFormat(euros, 0, range, 'currency', 'USD').sheets[0]!.cells.A1).toEqual({ v: 5, fmt: 'currency' })
    expect(setRangeFormat(euros, 0, range, 'percent').sheets[0]!.cells.A1).toEqual({ v: 5, fmt: 'percent' })
    expect(setRangeFormat(euros, 0, range, 'general').sheets[0]!.cells).toEqual({ A1: { v: 5 } })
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
  it('pastes its own copy with formulas, formats and texts that look like numbers, which the text of the clipboard does not say', () => {
    const cells = { A1: { v: '007' }, B1: { v: 12.5, fmt: 'currency' as const, cur: 'EUR' }, C1: { f: 'B1*$E$1', fmt: 'currency' as const, cur: 'EUR' }, D1: { f: 'SUM(B1:C1)' }, E1: { v: 2 }, B5: { v: 'old' } }
    const book: SheetContent = { sheets: [{ name: 'S', cells }, { name: 'Two', cells: { A1: { f: 'S!C1+1' }, A2: { f: '"S!C1"&S!$B$1' } } }] }
    const range = parseRangeKey('A1:C1')!
    const text = rangeToTsv(book, 0, range)
    expect(text).toBe('007\t12.5\t25')
    const copied = pasteRange(book, 0, { row: 4, col: 1 }, copyRange(book, 0, range, text))
    // a copied formula means the cells beside it, and nothing else changes
    expect(copied.content).toEqual({ sheets: [{ name: 'S', cells: { ...cells, B5: cells.A1, C5: cells.B1, D5: { f: 'C5*$E$1', fmt: 'currency', cur: 'EUR' } } }, book.sheets[1]!] })
    expect(copied.range).toEqual(parseRangeKey('B5:D5')!)
    expect(pasteRange(book, 1, { row: 2, col: 0 }, copyRange(book, 0, parseRangeKey('C1:C2')!, '')).content.sheets[1]!.cells.A3).toEqual({ f: '#REF!*$E$1', fmt: 'currency', cur: 'EUR' })
  })
  it('moves what was cut: every formula finds its cells where they are now', () => {
    const cells = { B1: { v: 12.5 }, C1: { f: 'B1*$E$1' }, D1: { f: 'SUM($B$1:C1)+B1+A1' }, E1: { v: 2 }, F1: { f: 'SUM(B1:B3)' } }
    const book: SheetContent = { sheets: [{ name: 'My sheet', cells }, { name: 'Two', cells: { A1: { f: "'My sheet'!C1+B1" } } }] }
    const range = parseRangeKey('B1:C1')!
    const cut = copyRange(book, 0, range, 'x', true)
    const { content } = pasteRange(clearRange(book, 0, range), 0, { row: 4, col: 1 }, cut)
    // a range that moved only in part means what it meant
    expect(content.sheets[0]!.cells).toEqual({ B5: { v: 12.5 }, C5: { f: 'B5*$E$1' }, D1: { f: 'SUM($B$5:C5)+B5+A1' }, E1: { v: 2 }, F1: { f: 'SUM(B1:B3)' } })
    expect(content.sheets[1]!.cells).toEqual({ A1: { f: "'My sheet'!C5+B1" } })
    expect(computeSheetContent(content).get('My sheet')!.get('D1')).toBe(50)
    // somebody took the cut back: then it is a copy
    expect(pasteRange(book, 0, { row: 4, col: 1 }, cut).content.sheets[0]!.cells).toEqual({ ...cells, B5: { v: 12.5 }, C5: { f: 'B5*$E$1' } })
    // and nothing goes past the end of a sheet
    expect(pasteRange(book, 0, { row: SHEET_MAX_ROWS - 1, col: SHEET_MAX_COLS - 1 }, cut).content).toBe(book)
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
  it('a word in a CSV starts no formula in a spreadsheet, and a number below zero stays one', () => {
    const cells = { A1: { v: '=HYPERLINK("http://a.example")' }, B1: { v: -12.5 }, C1: { v: '+49 30 1234' }, D1: { f: '1-3' }, A2: { v: 'two\rlines' }, B2: { v: '-7' } }
    expect(sheetToCsv({ sheets: [{ name: 'S', cells }] }, 0)).toBe(`"'=HYPERLINK(""http://a.example"")",-12.5,'+49 30 1234,-2\r\n"two\rlines",-7,,\r\n`)
  })
  it('a CSV for a spreadsheet of a region that writes 4,5 has semicolons and its numbers', () => {
    const content: SheetContent = { sheets: [{ name: 'S', cells: { A1: { v: 'a; b' }, B1: { v: 12.5 }, A2: { v: '5.1' }, B2: { f: 'B1*3' } } }] }
    expect(sheetToCsv(content, 0, 'semicolon')).toBe(`"a; b";"12,5"\r\n'5.1;"37,5"\r\n`)
    expect(sheetToCsv(content, 0, 'semicolon_point')).toBe('"a; b";12.5\r\n5.1;37.5\r\n')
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

describe('applySheetToolEdits (update_artifact on a sheet)', () => {
  const content: SheetContent = {
    sheets: [
      { name: 'Budget', cells: { A1: { v: 'Rent' }, B1: { v: 1200, fmt: 'currency' }, B2: { f: 'SUM(B1:B1)' } } },
      { name: 'Q1 plan', cells: { A1: { v: 3 } } },
    ],
  }

  it('reads old as a cell and new as what a person types', () => {
    const result = applySheetToolEdits(content, [
      { old: 'cells.B1', new: '1,500' },
      { old: 'cells.c3', new: '=B2*2' },
      { old: "Q1 plan!cells.A1", new: '12%' },
    ])
    expect(result?.ok).toBe(true)
    if (!result?.ok) return
    expect(result.content.sheets[0]!.cells.B1).toEqual({ v: 1500, fmt: 'currency' })
    expect(result.content.sheets[0]!.cells.C3).toEqual({ f: 'B2*2' })
    expect(result.content.sheets[1]!.cells.A1).toEqual({ v: 0.12, fmt: 'percent' })
    expect(result.changed).toEqual(['Budget!B1', 'Budget!C3', 'Q1 plan!A1'])
    expect(computeSheetContent(result.content).get('Budget')!.get('C3')).toBe(3000)
  })

  it('a JSON cell is set exactly; "" clears and keeps the format', () => {
    const result = applySheetToolEdits(content, [
      { old: 'cells.A1', new: '{"v": "Mortgage", "fmt": "text"}' },
      { old: 'cells.B1', new: '' },
    ])
    expect(result?.ok && result.content.sheets[0]!.cells).toMatchObject({ A1: { v: 'Mortgage', fmt: 'text' }, B1: { fmt: 'currency' } })
  })

  it('text edits are not cell edits; a mix, an unknown sheet or a bad JSON cell is an error', () => {
    expect(applySheetToolEdits(content, [{ old: '"Rent"', new: '"Mortgage"' }])).toBeNull()
    expect(isSheetCellPath('cells.B3')).toBe(true)
    expect(isSheetCellPath('Budget!cells.B3')).toBe(true)
    expect(isSheetCellPath('"cells"')).toBe(false)
    const mixed = applySheetToolEdits(content, [{ old: 'cells.B1', new: '1' }, { old: '"Rent"', new: '"x"' }])
    expect(mixed && !mixed.ok && mixed.error).toContain('mix of cell edits')
    const noSheet = applySheetToolEdits(content, [{ old: 'Costs!cells.A1', new: '1' }])
    expect(noSheet && !noSheet.ok && noSheet.error).toContain('no sheet named "Costs"')
    const badJson = applySheetToolEdits(content, [{ old: 'cells.A1', new: '{"value": 1}' }])
    expect(badJson?.ok).toBe(false)
  })
})

describe('the sheet content check', () => {
  it('passes a sheet, refuses another format and a formula that does not parse', async () => {
    const { validateArtifactContent } = await import('../../../artifacts/content-checks.ts')
    expect(await validateArtifactContent('sheet', JSON.stringify(content()))).toEqual({ ok: true })
    const csv = await validateArtifactContent('sheet', 'a,b\n1,2')
    expect(csv.ok).toBe(false)
    const broken = await validateArtifactContent('sheet', JSON.stringify({ sheets: [{ name: 'S', cells: { B2: { f: 'SUM(A1:' } } }] }))
    expect(!broken.ok && broken.message).toContain('S!B2')
    // A computed error (circular) is the sheet's to show, not a refusal
    const circular = await validateArtifactContent('sheet', JSON.stringify({ sheets: [{ name: 'S', cells: { A1: { f: 'B1' }, B1: { f: 'A1' } } }] }))
    expect(circular).toEqual({ ok: true })
  })

  function content(): SheetContent {
    return { sheets: [{ name: 'Budget', cells: { A1: { v: 1 }, A2: { f: 'A1*2' } } }] }
  }
})

describe('sheetFormulaErrors', () => {
  const sheet = (cells: Record<string, unknown>, more: Array<{ name: string; cells: Record<string, unknown> }> = []) => {
    const parsed = parseSheetContent({ sheets: [{ name: 'Budget', cells }, ...more] })
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.content
  }

  it('is undefined when every formula computes, and ignores #N/A', () => {
    expect(sheetFormulaErrors(sheet({ A1: { v: 2 }, A2: { f: 'A1*3' }, A3: { f: '#N/A' } }))).toBeUndefined()
  })

  it('names the cell where an error starts, not the cells it spreads to, ranges included', () => {
    const text = sheetFormulaErrors(sheet({ A1: { v: 'Fixed' }, A2: { v: 4 }, B1: { f: 'A1/A2' }, B2: { f: 'A2*2' }, B3: { f: 'SUM(B1:B2)' }, B4: { f: 'B3+1' } }))
    expect(text).toBe('Formula errors: B1 =A1/A2 shows #VALUE! (text where a number is needed). 3 cells show an error in all. Fix the formula or the cells it names, so the sheet shows numbers, not errors.')
  })

  it('reports a missing reference, a division by zero and an unknown function, with the sheet name when there are several', () => {
    const text = sheetFormulaErrors(sheet({ A1: { v: 0 }, B1: { f: 'Other!A1/A1' }, B2: { f: 'NOPE(1)' }, B3: { f: 'Missing!A1' } }, [{ name: 'Other', cells: { A1: { v: 5 } } }]))!
    expect(text).toContain('Budget!B1 =Other!A1/A1 shows #DIV/0! (a division by an empty or zero cell)')
    expect(text).toContain('Budget!B2 =NOPE(1) shows #NAME? (a function the sheet does not know)')
    expect(text).toContain('Budget!B3 =Missing!A1 shows #REF! (a cell or sheet that is not there)')
  })

  it('names a COUNT over names, which shows 0, and not one over numbers, blanks or both', () => {
    const cells = { A1: { v: 'Solar Filter' }, A2: { v: 'The Comet Book' }, B1: { v: 69.95 }, B2: { v: 0.99 } }
    expect(sheetFormulaErrors(sheet({ ...cells, C1: { f: 'COUNT(A1:A2)' } })))
      .toBe('C1 =COUNT(A1:A2) counts numbers only, and A1:A2 holds text: COUNTA counts every filled cell.')
    expect(sheetFormulaErrors(sheet({ ...cells, C1: { f: 'COUNT(B1:B2)' }, C2: { f: 'COUNTA(A1:A2)' }, C3: { f: 'COUNT(D1:D9)' }, C4: { f: 'COUNT(A1:B2)' } }))).toBeUndefined()
    expect(sheetFormulaErrors(sheet({ ...cells, C1: { f: 'A1*2' }, C2: { f: 'SUM(B1:B2)/COUNT(A1:A2)' } })))
      .toMatch(/^Formula errors: C1 =A1\*2 shows #VALUE!.*C2 =SUM\(B1:B2\)\/COUNT\(A1:A2\) counts numbers only/)
  })
})

describe('describeFormulaResults', () => {
  const read = (sheets: unknown) => {
    const parsed = parseSheetContent({ sheets })
    if (!parsed.ok) throw new Error(parsed.error)
    return parsed.content
  }

  it('lists what each formula shows, totals first, with the format of its cell', () => {
    const content = read([{ name: 'Prices', cells: { A1: { v: 'Filter' }, B1: { v: 69.95 }, C1: { f: 'B1*2' }, A2: { v: 'Book' }, B2: { v: 0.99 }, A3: { f: 'COUNT(A1:A2)' }, B3: { f: 'AVERAGE(B1:B2)', fmt: 'currency' } } }])
    expect(describeFormulaResults(content)).toBe('A3 =COUNT(A1:A2) → 0\nB3 =AVERAGE(B1:B2) → $35.47\nC1 =B1*2 → 139.9')
  })

  it('is empty without formulas, names the sheet when there are several, and stops at the limit', () => {
    expect(describeFormulaResults(read([{ name: 'A', cells: { A1: { v: 1 } } }]))).toBe('')
    const cells = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`A${i + 1}`, { f: `${i}+1` }]))
    expect(describeFormulaResults(read([{ name: 'A', cells }, { name: 'B', cells: {} }]), 2))
      .toBe('A!A1 =0+1 → 1\nA!A2 =1+1 → 2\n… 3 more formulas (read_artifact lists every cell)')
  })
})

describe('two people in one sheet', () => {
  const base: SheetContent = { sheets: [{ name: 'Costs', cells: { A1: { v: 'Rent' }, B1: { v: 100 }, C1: { v: 1 } }, colWidths: { A: 80 } }, { name: 'Old', cells: { A1: { v: 'x' } } }] }

  it('keeps the cells of both, and mine where both wrote', () => {
    const mine: SheetContent = { sheets: [{ name: 'Costs', cells: { A1: { v: 'Rent' }, B1: { v: 120 }, D1: { f: 'B1*2' } }, colWidths: { A: 80, B: 200 } }, base.sheets[1]!] }
    const theirs: SheetContent = { sheets: [{ name: 'Costs', cells: { A1: { v: 'Rent' }, B1: { v: 110 }, C1: { v: 1 }, E9: { v: 'new' } }, colWidths: { A: 90 } }, base.sheets[1]!] }
    expect(mergeSheetContents(base, mine, theirs).sheets[0]).toEqual({
      name: 'Costs',
      // C1 was cleared by me, E9 written by them
      cells: { A1: { v: 'Rent' }, B1: { v: 120 }, D1: { f: 'B1*2' }, E9: { v: 'new' } },
      colWidths: { A: 90, B: 200 },
    })
  })

  it('keeps the tabs that either side added, and one side\'s removal unless the other wrote in it', () => {
    const added = (name: string) => ({ name, cells: { A1: { v: name } } })
    const mine: SheetContent = { sheets: [base.sheets[0]!, added('Mine')] }
    expect(mergeSheetContents(base, mine, { sheets: [...base.sheets, added('Theirs')] }).sheets.map(s => s.name)).toEqual(['Costs', 'Theirs', 'Mine'])
    const wrote: SheetContent = { sheets: [base.sheets[0]!, { name: 'Old', cells: { A1: { v: 'y' } } }] }
    expect(mergeSheetContents(base, mine, wrote).sheets.map(s => s.name)).toEqual(['Costs', 'Old', 'Mine'])
    expect(mergeSheetContents(base, wrote, mine).sheets.map(s => s.name)).toEqual(['Costs', 'Mine', 'Old'])
  })
})

describe('typing a table with Tab and Enter', () => {
  /** The cells the keys visit, from B2; a small letter goes back (Shift). */
  const visits = (keys: string): string[] => {
    let at = { row: 1, col: 1 }
    let rowStart: number | null = null
    return [...keys].map((key) => {
      const next = nextTypingCell(at, key.toUpperCase() === 'T' ? 'Tab' : 'Enter', key !== key.toUpperCase(), rowStart)
      at = next.cell
      rowStart = next.rowStart
      return cellKey(at.row, at.col)
    })
  }

  it('begins the next row in the column this one began in', () => {
    expect(visits('TTETTE')).toEqual(['C2', 'D2', 'B3', 'C3', 'D3', 'B4'])
  })

  it('goes straight down when nothing was typed across', () => {
    expect(visits('EE')).toEqual(['B3', 'B4'])
    expect(visits('e')).toEqual(['B1'])
  })

  it('goes back with Shift, and a row that went further left begins there', () => {
    expect(visits('TTtE')).toEqual(['C2', 'D2', 'C2', 'B3'])
    expect(visits('ttTE')).toEqual(['A2', 'A2', 'B2', 'A3'])
  })
})
