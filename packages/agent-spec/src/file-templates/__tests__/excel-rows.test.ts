/** Formulas after a list was written: each reference names the rows that it meant in the template. */
import { describe, expect, test } from 'bun:test'
import { lettersOf, moveFormula, moveRanges, numberOf, RowCopy, RowsAreGone, shareFormula } from '../excel-rows.ts'

/** Rows 1 to 4 stay, 5 is a list with `count` entries, 6 and what follows moves down. */
function sheet(count: number): { all: RowCopy; copies: RowCopy[] } {
  const all = new RowCopy(null)
  const copies = Array.from({ length: count }, (_, index) => {
    const copy = new RowCopy(all)
    copy.segments.push({ from: 5, to: 5, out: 5 + index, copies: null })
    return copy
  })
  all.segments.push({ from: 1, to: 4, out: 1, copies: null }, { from: 5, to: 5, out: 5, copies }, { from: 6, to: 1_048_576, out: 5 + count, copies: null })
  return { all, copies }
}

describe('a formula', () => {
  const { all, copies } = sheet(14)
  const below = (formula: string) => moveFormula(formula, (name) => (name === null || name === 'Lines' || name === "It's" ? all : null))

  test.each([
    ['SUM(D5)', 'SUM(D5:D18)'], ['SUM(D5:D5)', 'SUM(D5:D18)'], ['SUM($D$5:$E$5)', 'SUM($D$5:$E$18)'], ['SUM(D4:D6)', 'SUM(D4:D19)'], ['A6+B4', 'A19+B4'], ['A$9', 'A$22'], ['SUM(5:5)', 'SUM(5:18)'], ['$4:$6', '$4:$19'], ['SUM(D:D)', 'SUM(D:D)'],
    ['"D6"&D6', '"D6"&D19'], ['"say ""D6"""&D6', '"say ""D6"""&D19'], ['LOG10(D6)', 'LOG10(D19)'], ['D6(1)', 'D6(1)'], ['Total_D6+D6', 'Total_D6+D19'], ['1.5E6+D6', '1.5E6+D19'], ['XFE6', 'XFE19'],
    ['Lines!D6+Other!D6', 'Lines!D19+Other!D6'], ["'It''s'!D6", "'It''s'!D19"], ["'[2]Lines'!D6", "'[2]Lines'!D6"], ['[2]Lines!D6+D6', '[2]Lines!D6+D19'], ['Orders[Total]+D6', 'Orders[Total]+D19'], ['Orders[[#This Row],[D6]]*D6', 'Orders[[#This Row],[D6]]*D19'],
    ['Jan:Mar!D6', 'Jan:Mar!D6'], ['IF(A6>0,A6/B6,"")', 'IF(A19>0,A19/B19,"")'], ['D6#', 'D19#'], ['@D6', '@D19'], ['d6', 'd19'], ['SUM(D6 , D7)', 'SUM(D19 , D20)'],
  ])('%s below a list is %s', (formula, moved) => {
    expect(below(formula)).toBe(moved)
  })

  test('in a row of the list means the same row, and outside of it what it says', () => {
    expect(moveFormula('B5*C5/F$6+D$4', () => copies[3]!)).toBe('B8*C8/F$19+D$4')
  })

  test('of a list with one entry stays as it is, and one that names a row that is gone says so', () => {
    expect(moveFormula('SUM(D5)+D6', () => sheet(1).all)).toBe('SUM(D5)+D6')
    expect(() => moveFormula('A1+D5', () => sheet(0).all)).toThrow(RowsAreGone)
    // the rows around it are there
    expect(moveFormula('SUM(D4:D6)', () => sheet(0).all)).toBe('SUM(D4:D5)')
  })

  test('that several cells share is written out for each of them', () => {
    expect(shareFormula('SUM(A1:$B2,C$3,$D$4)&"A1"&E:E&5:$6&T[A1]', 2, 1)).toBe('SUM(B3:$B4,D$3,$D$4)&"A1"&E:E&7:$6&T[A1]')
    expect(shareFormula('Z9', -1, 1)).toBe('AA8')
  })
})

test('ranges of a rule or a table move too, and what is gone leaves them', () => {
  expect(moveRanges('D5 A4:F5 $B$6 H1:H9', sheet(3).all)).toBe('D5:D7 A4:F7 $B$8 H1:H11')
  expect(moveRanges('D5 A6', sheet(0).all)).toBe('A5')
})

test('something that stands at a row that is gone stands at the next one', () => {
  expect([sheet(0).all.nearest(5), sheet(3).all.nearest(5), sheet(3).all.nearest(6)]).toEqual([5, 5, 8])
})

test('columns are letters', () => {
  expect([1, 26, 27, 52, 53, 702, 703, 16_384].map(lettersOf)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA', 'ZZ', 'AAA', 'XFD'])
  for (let column = 1; column <= 16_384; column += 97) expect(numberOf(lettersOf(column))).toBe(column)
})
