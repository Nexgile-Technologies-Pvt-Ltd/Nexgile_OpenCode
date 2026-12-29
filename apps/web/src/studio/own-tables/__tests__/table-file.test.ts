/** A file with tables that somebody adds to a project (DAT-6): what is found in it, by which columns its rows differ, and how it stands in the package. */
import { describe, expect, test } from 'bun:test'
import { readTable } from '@nexgile/agent-spec/own-tables'
import { excelFile, formatted, formula, type ExcelParts, type Value } from '@nexgile/file-readers/testing/excel-file'
import { answerTableFile, keyOf, THE_FILE, type HowMeant, type SeenTable, type TableFileQuestion } from '../table-file'

const ZONE = 'Europe/Berlin'
const asked = (file: string | Uint8Array | ExcelParts, name: string) => {
  const bytes = typeof file === 'string' ? new TextEncoder().encode(file) : file instanceof Uint8Array ? file : excelFile(file)
  const files = new Map([[THE_FILE, bytes]])
  return (question: TableFileQuestion | { how?: Record<number, HowMeant> }) => answerTableFile(files, 'do' in question ? question : { do: 'look', name, zone: ZONE, how: question.how ?? {} })
}
const look = (file: string | Uint8Array | ExcelParts, name = 'targets.xlsx', how: Record<number, HowMeant> = {}) => {
  const answer = asked(file, name)({ how })
  if (answer.do !== 'look') throw new Error(JSON.stringify(answer))
  return answer
}
const table = (file: string, how: HowMeant = {}): SeenTable => {
  const [first] = look(file, 'targets.csv', { 1: how }).sheets
  if (!first!.ok) throw new Error(JSON.stringify(first!.problem))
  return first!.table
}
const TARGETS: Value[][] = [['Country', 'Quarter', 'Target (EUR)', 'Agreed on'], ['DE', '2026-Q1', 1200.5, formatted(46_000, 0)], ['DE', '2026-Q2', 1300, formatted(46_000, 0)], ['AT', '2026-Q1', 400, formatted(46_001, 0)]]

describe('a file with tables', () => {
  test('gives each sheet that is shown as a table of its own, and says of each what is wrong with it', () => {
    const { sheets, more } = look({ formats: ['dd.mm.yyyy'], sheets: [{ name: 'Targets', rows: TARGETS }, { name: 'Notes', rows: [] }, { name: 'Broken', rows: [['A', 'B'], [1, formula('A2+1')]] }] })
    expect(more).toBe(0)
    expect(sheets.map(({ at, sheet, ok }) => [at, sheet, ok])).toEqual([[1, 'Targets', true], [2, 'Notes', false], [3, 'Broken', false]])
    const [targets, notes, broken] = sheets
    expect(!notes!.ok && notes!.problem.code).toBe('empty')
    expect(!broken!.ok && broken!.problem).toEqual({ code: 'not_calculated', line: 2, letter: 'B' })
    if (!targets!.ok) throw new Error('no table')
    expect(targets!.table.columns.map(({ name, heading, type, examples, isPersonal }) => [name, heading, type, examples, isPersonal])).toEqual([
      ['country', 'Country', 'text', ['DE', 'AT'], false], ['quarter', 'Quarter', 'text', ['2026-Q1', '2026-Q2'], false],
      ['target_eur', 'Target (EUR)', 'decimal', null, false], ['agreed_on', 'Agreed on', 'date', null, false],
    ])
    expect([targets!.table.count, targets!.table.key, targets!.table.rows[0]]).toEqual([3, ['country', 'quarter'], ['DE', '2026-Q1', '1200.5', '2025-12-09']])
  })

  test('looks at thirty sheets, and says how many more there are', () => {
    const { sheets, more } = look({ sheets: Array.from({ length: 34 }, (_, index) => ({ name: `Month ${index + 1}`, rows: [['A'], [index]] })) })
    expect([sheets.length, more]).toEqual([30, 4])
  })

  test('says what a column with a person in it is, by its name and by what stands in it, and lists none of its values', () => {
    const { columns, key } = table('Contact person,Who,Land,Code\nMia Muster,mia@acme.test,DE,1\nAda Acme,ada@acme.test,DE,1\n')
    expect(columns.map(({ name, isPersonal, examples }) => [name, isPersonal, examples])).toEqual([['contact_person', true, null], ['who', true, null], ['land', false, ['DE']], ['code', false, null]])
    // the only columns that tell the rows apart are personal
    expect(key).toEqual(['contact_person'])
  })

  test('takes one column of texts as it is when a person says so, and reads numbers and days as they say', () => {
    const odd = `Part,Pieces\n${Array.from({ length: 20 }, (_, index) => `P${index},${index === 7 ? 'soon' : index}`).join('\n')}\n`
    const [refused] = look(odd, 'parts.csv').sheets
    expect(!refused!.ok && refused!.problem.code).toBe('odd')
    expect(table(odd, { oddAsText: true }).columns.map(({ type }) => type)).toEqual(['text', 'text'])
    const unclear = 'Day,Amount\n03/04/2026,"1,234"\n05/06/2026,"5,678"\n'
    expect(table(unclear).notes.map(({ code }) => code).sort()).toEqual(['guessed_order', 'guessed_point'])
    expect(table(unclear, { order: 'month_first', point: ',' }).rows[0]).toEqual(['2026-03-04', '1.234'])
    expect(table(unclear, { order: 'day_first', point: '.' }).rows[0]).toEqual(['2026-04-03', '1234'])
    expect(table('Code\n12\n13\n', { types: { A: 'text' } }).columns[0]!.type).toBe('text')
  })

  test('is written as the package has it: the same rows, with the names of the fields', () => {
    const ask = asked('Country;Target\nDE;1.200,50\nAT;\n', 'targets.csv')
    expect(ask({ do: 'write', name: 'targets.csv', zone: ZONE, sheets: [{ at: 1, how: {}, names: ['country', 'Target (EUR)'] }] })).toEqual({ do: 'write', texts: [['country,Target (EUR)\nDE,1200.50\nAT,\n']] })
    const text = (ask({ do: 'write', name: 'targets.csv', zone: ZONE, sheets: [{ at: 1, how: {}, names: ['country', 'target'] }] }) as { texts: string[][] }).texts[0]![0]!
    expect(readTable({ parts: new Map([[1, text]]), fields: { country: { type: 'string' }, target: { type: 'string', format: 'decimal', nullable: true } }, key: ['country'] }).problems).toEqual([])
  })

  test('says why nothing can be read of it', () => {
    const why = (bytes: Uint8Array) => asked(bytes, 'a.xlsx')({})
    expect(why(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2]))).toEqual({ do: 'failed', why: 'password' })
    expect(why(new TextEncoder().encode('this is no workbook'))).toEqual({ do: 'failed', why: 'damaged' })
    expect(asked(new Uint8Array([65, 0, 66, 0, 0]), 'a.csv')({})).toEqual({ do: 'failed', why: 'damaged' })
  })
})

test('a table whose place a sheet takes keeps its key, and the page says in which lines it does not hold', () => {
  const file = 'Country,Quarter,Target\nDE,2026-Q1,1\nAT,2026-Q1,2\nDE,2026-Q1,3\n,2026-Q2,4\n'
  expect(table(file, { key: ['A', 'B'] })).toMatchObject({ key: ['country', 'quarter'], keyProblem: { code: 'same', lines: [2, 4] } })
  expect(table(file.replace('DE,2026-Q1,3\n', ''), { key: ['A'] })).toMatchObject({ keyProblem: { code: 'empty', lines: [4] } })
  expect(table(file, { key: ['C'] })).toMatchObject({ key: ['target'], keyProblem: null })
  expect(table(file)).toMatchObject({ key: ['target'], keyProblem: null })
})

describe('the columns that tell the rows of a table apart', () => {
  const key = (rows: Array<Array<string | null>>, types: Array<'text' | 'whole' | 'decimal'> = rows[0]!.map(() => 'text'), headings: string[] = []) =>
    keyOf({ columns: types.map((type, index) => ({ name: 'abcdefgh'[index]!, heading: headings[index] ?? null, letter: '', type, hasGaps: rows.some((row) => row[index] === null), unit: null, values: null })), rows })
  test('are one column, or as few as it takes, and never one with gaps or with amounts', () => {
    expect(key([['x', '1'], ['x', '2']])).toEqual(['b'])
    expect(key([['x', '1', '1'], ['x', '2', '1'], ['y', '1', '1']])).toEqual(['a', 'b'])
    expect(key([['x', '1', 'p'], ['x', '2', 'p'], ['y', '1', 'p'], ['x', '1', 'q']])).toEqual(['a', 'b', 'c'])
    expect(key([['x', null], ['x', '2']])).toEqual([])
    // the amounts differ by chance, and what they are about does not
    expect(key([['x', '1', '7'], ['x', '2', '8'], ['y', '1', '9']], ['text', 'text', 'whole'], ['Country', 'Quarter', 'New customers'])).toEqual(['a', 'b'])
    expect(key([['x', '7'], ['x', '8']], ['text', 'whole'], ['Country', 'Order'])).toEqual(['b'])
    expect(key([['1.5'], ['2.5']], ['decimal'])).toEqual([])
    expect(key([['same', 'same'], ['same', 'same']])).toEqual([])
  })
  test('cannot be confused by a value that looks like two', () => {
    expect(key([['a","b', 'c'], ['a', 'b","c'], ['a', 'c'], ['a","b', 'b","c']])).toEqual(['a', 'b'])
  })
})
