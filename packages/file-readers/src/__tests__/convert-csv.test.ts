/** CSV files as tables (DRD-10). */
import { describe, expect, test } from 'bun:test'
import { convertCsv, csvRows, csvTable } from '../csv.ts'

const read = (text: string, limits: { maxChars?: number; maxCells?: number } = {}) => convertCsv(text, { maxChars: 1_000_000, ...limits })
const table = (...rows: string[][]) => [rows[0]!, rows[0]!.map(() => '---'), ...rows.slice(1)].map((cells) => `| ${cells.join(' | ')} |`).join('\n')

describe('a CSV file as a table', () => {
  test('commas, semicolons and tabs give the same table', () => {
    const rows = [['Zone', 'Limit', 'Note'], ['North', '40', 'by car'], ['South', '', 'by train']]
    for (const separator of [',', ';', '\t']) for (const end of ['\n', '\r\n']) expect(read(rows.map((row) => row.join(separator)).join(end) + end)).toEqual({ markdown: table(['Row', 'Zone', 'Limit', 'Note'], ['2', 'North', '40', 'by car'], ['3', 'South', '', 'by train']), notes: [] })
  })

  test('the separator is the one that gives each row the same columns', () => {
    // decimal commas, once in every row
    expect(read('1,5;2,5\n3,5;4,5\n').markdown).toBe(table(['Row', '1,5', '2,5'], ['2', '3,5', '4,5']))
    expect(read('name;price\nA;1,5\nB;2,25\n').markdown).toBe(table(['Row', 'name', 'price'], ['2', 'A', '1,5'], ['3', 'B', '2,25']))
    // semicolons in some of the texts
    expect(read('id,text\n1,first; second\n2,only one\n').markdown).toBe(table(['Row', 'id', 'text'], ['2', '1', 'first; second'], ['3', '2', 'only one']))
    // commas in every text, tabs between the cells
    expect(read('id\ttext\n1\tone, two\n2\tthree, four, five\n').markdown).toBe(table(['Row', 'id', 'text'], ['2', '1', 'one, two'], ['3', '2', 'three, four, five']))
    // rows that leave out their last cells
    expect(read('a,b,c\n1\n2,x\n3,y,z\n4,,w\n').markdown).toBe(table(['Row', 'a', 'b', 'c'], ['2', '1', '', ''], ['3', '2', 'x', ''], ['4', '3', 'y', 'z'], ['5', '4', '', 'w']))
  })

  test("Excel's own first line names the separator and is no row", () => {
    expect(read('sep=;\r\na;b\r\n1,2,3;4\r\n').markdown).toBe(table(['Row', 'a', 'b'], ['2', '1,2,3', '4']))
    for (const separator of ['|', ']', '^', '\\', '-']) expect(read(`sep=${separator}\na${separator}b\n1${separator}2\n`).markdown).toBe(table(['Row', 'a', 'b'], ['2', '1', '2']))
  })

  test('a value in quotes may hold separators, quotes and line breaks', () => {
    expect(read('id,text\n1,"one, two"\n2,"she said ""no"""\n3,"first line\r\n\r\nsecond line"\n4, "after a space"\n').markdown).toBe(
      table(['Row', 'id', 'text'], ['2', '1', 'one, two'], ['3', '2', 'she said "no"'], ['4', '3', 'first line / second line'], ['5', '4', 'after a space']),
    )
    expect(read('id,text\n1,5" pipe\n2,"5"" pipe" and more\n').markdown).toBe(table(['Row', 'id', 'text'], ['2', '1', '5" pipe'], ['3', '2', '5" pipe and more']))
  })

  test('a quote that nothing closes swallows no other row', () => {
    expect(read('id,text\n1,"open\n2,next\n3,last').markdown).toBe(table(['Row', 'id', 'text'], ['2', '1', '"open'], ['3', '2', 'next'], ['4', '3', 'last']))
  })

  test('a file whose sign between the cells is a vertical bar', () => {
    expect(read('Item|Price, net|Day\nSteel|1,5|2027-01-14\n"Wood | oak"|30|2027-01-15\n').markdown).toBe(
      table(['Row', 'Item', 'Price, net', 'Day'], ['2', 'Steel', '1,5', '2027-01-14'], ['3', 'Wood \\| oak', '30', '2027-01-15']),
    )
    expect(read('sep=|\na|b\n1|2\n').markdown).toBe(table(['Row', 'a', 'b'], ['2', '1', '2']))
  })

  test('a quote with a backslash before it, as databases write one, ends no cell', () => {
    const rows = table(['Row', 'id', 'text'], ['2', '1', 'a "good" one, too'], ['3', '2', 'C:\\bills'], ['4', '3', 'two "signs" here'])
    const text = 'id,text\n1,"a \\"good\\" one, too"\n2,"C:\\\\bills"\n3,"two ""signs"" here"\n'
    expect(read(text).markdown).toBe(rows)
    // in pieces, cut at each place
    for (let at = 1; at < text.length; at++) expect([...csvTable([text.slice(0, at), text.slice(at)])!.rows]).toEqual([...csvTable(text)!.rows])
    // the end of a folder's way is the end of the cell
    const ways = 'id,way\n1,"C:\\bills\\"\n2,"D:\\old\\"\n'
    expect([...csvRows(ways)!]).toEqual([['id', 'way'], ['1', 'C:\\bills\\'], ['2', 'D:\\old\\']])
    expect([...csvRows('way,id\n"C:\\bills\\",1\n"D:\\old\\",2\n')!]).toEqual([['way', 'id'], ['C:\\bills\\', '1'], ['D:\\old\\', '2']])
  })

  test('a cell with a vertical bar stays one cell', () => {
    expect(read('a,b\nx|y,z\n').markdown).toBe('| Row | a | b |\n| --- | --- | --- |\n| 2 | x\\|y | z |')
  })

  test('lines above the headings, an empty row and a column without a heading are read as in an Excel sheet', () => {
    expect(read('Rates 2026,,\nZone,Limit,\nNorth,40,old\n\nCity,Days,\nOslo,3,\n').markdown).toBe(
      `Rates 2026\n\n${table(['Row', 'Zone', 'Limit', '(column C)'], ['3', 'North', '40', 'old'])}\n\n${table(['Row', 'City', 'Days'], ['6', 'Oslo', '3'])}`,
    )
    // the rows after the empty one go on with the table: numbers in the same column
    expect(read('Zone;Limit;From\nNorth;40;01.02.2026\n;;\nSouth;1.250,00 €;15.03.2026\n').markdown).toBe(`${table(['Row', 'Zone', 'Limit', 'From'], ['2', 'North', '40', '01.02.2026'])}\n\n${table(['Row', 'Zone', 'Limit', 'From'], ['4', 'South', '1.250,00 €', '15.03.2026'])}`)
  })

  test('a file without a separator stays text, and an empty one is empty', () => {
    for (const text of ['one\ntwo\nthree\n', 'Dear all,\nthe list is not ready yet.\nIt follows on Monday.\n', '']) expect(read(text)).toEqual({ markdown: text, notes: [] })
    expect(read(',,\n,,\n').markdown).toBe(',,\n,,\n')
    expect(read('sep=;\n;;\n')).toEqual({ markdown: '', notes: [] })
  })

  test('a file with too many cells ends with the row where reading stopped, and says so', () => {
    const rows = Array.from({ length: 10 }, (_, i) => `r${i + 2},${i}`)
    const { markdown, notes } = read(`a,b\n${rows.join('\n')}\n`, { maxCells: 9 })
    expect(markdown).toBe(`${table(['Row', 'a', 'b'], ['2', 'r2', '0'], ['3', 'r3', '1'], ['4', 'r4', '2'])}\n\nReading stopped at row 5: the file holds more than can be read.`)
    expect(notes).toEqual([{ code: 'cells_left_out', count: 1, places: ['from row 5 (14 cells)'] }])
  })

  test('a file with too much text ends at a whole row', () => {
    const rows = Array.from({ length: 1_000 }, (_, i) => `r${i + 2},${'x'.repeat(100)}`)
    const { markdown, notes } = read(`a,b\n${rows.join('\n')}\n`, { maxChars: 20_000 })
    expect(markdown.length).toBeLessThanOrEqual(20_000)
    const stopped = Number(/Reading stopped at row (\d+): the file holds more than can be read\.$/.exec(markdown)![1])
    expect(markdown).toContain(`| ${stopped - 1} | r${stopped - 1} | `)
    expect(markdown).not.toContain(`| r${stopped} |`)
    expect(notes).toEqual([{ code: 'cells_left_out', count: 1, places: [`from row ${stopped} (${(1_002 - stopped) * 2} cells)`] }])
  })

  test('a file of 40 MB is read in a few seconds, and so is one of nothing but quotes', () => {
    const started = performance.now()
    const large = read(`id;name;amount\n${'4711;"Größe; mit Text";12,50\n'.repeat(1_400_000)}`, { maxChars: 10_000_000 })
    expect(large.notes[0]!.places).toEqual(['from row 33334 (4100004 cells)'])
    read('"'.repeat(1_000_001))
    read('"a""b,'.repeat(200_000))
    expect(performance.now() - started).toBeLessThan(20_000)
  }, 30_000)
})
