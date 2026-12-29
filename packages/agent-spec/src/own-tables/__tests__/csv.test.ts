import { describe, expect, test } from 'bun:test'
import { nameOfPart, partOfTable } from '../../schema/index.ts'
import { linesOfTable, writeTable } from '../csv.ts'
import { fieldNames, tableId } from '../names.ts'

const back = (text: string) => [...linesOfTable(text)]
const cellsOf = (text: string) => back(text).map(({ cells }) => cells)

describe('the text of a table', () => {
  const rows = [['DE', null, '1.5'], ['with, comma', '', 'x'], ['a "word"', ' space', 'line\nbreak\r\n'], [null, null, null], ['=1+1', '\u202Ex', '👩‍🚀'], ['\t', '"', ',']]

  test('gives back each value as it was, also an empty text and a row with nothing in it', () => {
    const [text, ...further] = writeTable(['a', 'b', 'c'], rows, 1_000_000)
    expect([further, cellsOf(text!)]).toEqual([[], [['a', 'b', 'c'], ...rows]])
    // one column alone: an empty line would be none
    expect(cellsOf(writeTable(['a'], [[null], ['x'], [null]], 1_000)[0]!)).toEqual([['a'], [''], ['x'], ['']])
  })

  test('has at most so many bytes, and goes on in the next one with the same first line', () => {
    const many = Array.from({ length: 1_000 }, (_, index) => [`Zürich ${index}`, '€', null])
    const texts = writeTable(['name', 'b', 'c'], many, 2_000)
    expect(texts.length).toBeGreaterThan(8)
    for (const text of texts) {
      expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(2_000)
      expect(text.startsWith('name,b,c\n')).toBeTrue()
    }
    expect(texts.flatMap((text) => cellsOf(text).slice(1))).toEqual(many)
  })

  test('of a table without rows is its first line', () => expect(writeTable(['a', 'b'], [], 100)).toEqual(['a,b\n']))

  test('is read with the lines of the file, whoever wrote it', () => {
    expect(back('\uFEFFa,b\r\n1,"x\ny"\r\n\r\n2,\n3')).toEqual([{ line: 1, cells: ['a', 'b'] }, { line: 2, cells: ['1', 'x\ny'] }, { line: 5, cells: ['2', null] }, { line: 6, cells: ['3'] }])
  })

  test('that is broken says in which line', () => {
    expect(back('a,b\n1,"x\n2,y\n')).toEqual([{ line: 1, cells: ['a', 'b'] }, { line: 2, cells: ['1'], isBroken: true }])
    expect(back('a,b\n1,"x"y\n2,z\n').map(({ line, isBroken }) => [line, isBroken])).toEqual([[1, undefined], [2, true], [3, undefined]])
  })
})

test('a file is a part of a table by its name', () => {
  expect(['sales', 'sales.2', 'sales.99', 'sales.1', 'sales.100', 'sales.02', 'Sales', 'a.b.2', 'con.2', '.2', 'sales.'].map((name) => partOfTable(name))).toEqual([{ table: 'sales', part: 1 }, { table: 'sales', part: 2 }, { table: 'sales', part: 99 }, null, null, null, null, null, null, null, null])
  expect([nameOfPart('sales', 1), nameOfPart('sales', 7)]).toEqual(['sales', 'sales.7'])
})

describe('names', () => {
  test('of fields are made of the headings, and a query can say them', () => {
    expect(fieldNames(['Umsatz (netto)', '2025', 'Straße', null, 'Größe %', 'Order', 'select', 'Datum', 'Kunden-Nr.', 'Kunden Nr', '€', '日本', 'date', 'count', 'x'.repeat(200)])).toEqual([
      'umsatz_netto', 'c_2025', 'strasse', 'column_d', 'groesse_percent', 'order', 'select_value', 'datum', 'kunden_nr', 'kunden_nr_2', 'eur', 'column_l', 'date', 'count', expect.stringMatching(/^x+$/),
    ])
  })
  test('of tables are made of the name of the file', () => {
    expect([tableId('Targets 2026.xlsx', new Set()), tableId('Targets 2026.xlsx', new Set(['targets-2026'])), tableId('Umsätze Q1 – final (3).CSV', new Set()), tableId('2026.csv', new Set()), tableId('日本.csv', new Set())]).toEqual(['targets-2026', 'targets-2026-2', 'umsaetze-q1-final-3', expect.stringMatching(/^(table-)?2026$/), 'table'])
  })
})
