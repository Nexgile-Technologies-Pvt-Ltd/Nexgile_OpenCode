/** Words with their places become lines, and the lines of a table stay lines (`../layout.ts`). */
import { describe, expect, test } from 'bun:test'
import { linesOf } from '../layout.ts'
import type { PageWord } from '../words.ts'

let lines = 0
/** The words of one line of a block, each letter 14 wide and 20 high. A space is a gap of 7. */
function line(block: number, x: number, y: number, text: string, more: Partial<PageWord> = {}): PageWord[] {
  const own = lines++
  let at = x
  return text.split(' ').map((word) => {
    const made = { text: word, x: at, y, w: word.length * 14, h: 20, certainty: 95, block, line: own, isSure: true, isLate: false, ...more }
    at += word.length * 14 + 7
    return made
  })
}
const read = (...words: PageWord[][]): string[] => linesOf(words.flat()).map(({ cells }) => cells.map((cell) => cell.map(({ text, isSure }) => (isSure ? text : `${text}?`)).join(' ')).join(' | '))

describe('a table', () => {
  test('whose columns the engine took for blocks', () => {
    expect(read(
      line(0, 0, 100, 'Item'), line(0, 0, 130, 'Pump P-20'), line(0, 0, 160, 'Hose'),
      line(1, 400, 100, 'Pieces'), line(1, 440, 131, '12'), line(1, 440, 159, '3'),
      line(2, 600, 100, 'Price'), line(2, 600, 130, '10.00'), line(2, 600, 162, '7.50'),
    )).toEqual(['Item | Pieces | Price', 'Pump P-20 | 12 | 10.00', 'Hose | 3 | 7.50'])
  })
  test('that goes up a little to the right, as on a photo from a slant', () => {
    expect(read(
      line(0, 0, 100, 'Net'), line(0, 0, 130, 'Total'), line(1, 400, 92, '7.00'), line(1, 400, 122, '8.00'), line(2, 800, 84, 'EUR'), line(2, 800, 114, 'EUR'),
    )).toEqual(['Net | 7.00 | EUR', 'Total | 8.00 | EUR'])
  })
  test('with an empty cell', () => {
    expect(read(line(0, 0, 100, 'Net'), line(0, 0, 130, 'Total'), line(1, 400, 130, '8.00'))).toEqual(['Net', 'Total | 8.00'])
  })
  test('of which only the last line stands beside another block', () => {
    expect(read(line(0, 0, 100, 'Hose'), line(0, 400, 130, '27.390,46 EUR'), line(1, 0, 131, 'Gesamtbetrag', { isLate: true, isSure: false }))).toEqual(['Hose', 'Gesamtbetrag? | 27.390,46 EUR'])
  })
})

test('columns of running text are not mixed, and keep the order of the engine', () => {
  const text = 'So much text stands in every line'
  expect(read(line(0, 0, 40, 'Heading'), line(1, 0, 100, `${text} 1`), line(1, 0, 130, `${text} 2`), line(1, 0, 160, `${text} 3`), line(2, 700, 100, `${text} 4`), line(2, 700, 130, `${text} 5`), line(2, 700, 160, `${text} 6`)))
    .toEqual(['Heading', ...[1, 2, 3, 4, 5, 6].map((n) => `${text} ${n}`)])
})

test('without columns, the lines stand from the top to the foot, whatever the engine says', () => {
  expect(read(line(0, 0, 400, 'Thank you'), line(1, 0, 100, 'Invoice'), line(2, 0, 200, 'Total 5.00'))).toEqual(['Invoice', 'Total 5.00', 'Thank you'])
})

describe('a word that only the second reading found', () => {
  const late = { isLate: true, isSure: false }
  test('goes into its line', () => {
    const row = line(0, 0, 130, 'Hose')
    const price = line(0, 500, 130, '7.50').map((word) => ({ ...word, line: row[0]!.line }))
    expect(read(line(0, 0, 100, 'Item'), row, price, line(5, 300, 131, '3', late))).toEqual(['Item', 'Hose | 3? | 7.50'])
  })
  test('or into a line of its own, before the one below it', () => {
    expect(read(line(0, 0, 100, 'Lindenhof'), line(0, 0, 200, 'Datum'), line(5, 0, 150, 'Rechnung', late))).toEqual(['Lindenhof', 'Rechnung?', 'Datum'])
    expect(read(line(0, 0, 100, 'Lindenhof'), line(5, 0, 150, 'Rechnung', late))).toEqual(['Lindenhof', 'Rechnung?'])
  })
})

describe('two words that look like the pieces of one are not sure', () => {
  test('a number that lost its comma', () => expect(read(line(0, 0, 100, '1.567 44'))).toEqual(['1.567? 44?']))
  test('a number of an invoice with a gap in it', () => expect(read(line(0, 0, 100, 'IN'), line(0, 31, 100, 'V-2026-2431').map((word) => ({ ...word, line: lines - 2 })))).toEqual(['IN? V-2026-2431?']))
  test('but not an account number, a price or a street', () => {
    for (const text of ['DE43 9168 4988 2518 4994 32', 'EUR 22,194.81', '20457 Hamburg', '14 Tagen', 'A4 500']) expect(read(line(0, 0, 100, text))).toEqual([text])
  })
})

test('no words, no lines', () => expect(linesOf([])).toEqual([]))
