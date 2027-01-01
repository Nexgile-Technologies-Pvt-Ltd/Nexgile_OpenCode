import { describe, expect, test } from 'bun:test'
import { PARITY_RUN_LIMITS as LIMITS } from '@nexgile/platform-client'
import { formatted, excelFile } from '@nexgile/file-readers/testing/excel-file'
import { NO_TABLES, PICTURE, savedTables } from '@nexgile/file-readers/testing/saved-tables'
import { readRunRows, runDigest, RunFault, type RunRow } from '../read-rows.ts'

const bytes = (text: string) => new TextEncoder().encode(text)
const csv = (text: string, decimal: 'point' | 'comma' = 'point') => readRunRows(bytes(text), { json: false, decimal })
const json = (value: unknown) => readRunRows(bytes(typeof value === 'string' ? value : JSON.stringify(value)), { json: true, decimal: 'point' })
/** The reason and the details of a refusal: a value of the file is in none of them. */
async function fault(reading: Promise<unknown>): Promise<unknown> {
  try {
    await reading
  } catch (err) {
    if (err instanceof RunFault) return [err.fault, err.details]
    throw err
  }
  return null
}
const HEAD = 'case,field,old,new,group\n'
const PEOPLE = Array.from({ length: 25 }, (_, n) => `${['Anna', 'Jürgen', 'Maja', 'Peter', 'Zoë'][n % 5]} ${['Brandtner', 'Özkan', 'Nyberg', 'Weber', 'Hill'][Math.floor(n / 5)]}`)

describe('CSV', () => {
  test('rows with a comma, a semicolon or a tab, in quotes, with and without groups, in any order of the columns', async () => {
    const row: RunRow = { case: '4711', field: 'Shipping cost', old: '4.90', new: '0.00', group: 'AT' }
    expect(await csv(`${HEAD}4711,Shipping cost,4.90,0.00,AT\n`)).toEqual({ rows: [row], same: 0 })
    expect(await csv('\ufeffNew;Old;Field;Case;Group\r\n0.00;4.90;Shipping cost;4711;AT\r\n\r\n')).toEqual({ rows: [row], same: 0 })
    expect(await csv('sep=;\r\ncase;field;old;new;group\r\n4711;"Shipping cost";"4.90";0.00;AT\r\n')).toEqual({ rows: [row], same: 0 })
    expect(await csv('case\tfield\told\tnew\n4711\tShipping cost\t4.90\t0.00\n')).toEqual({ rows: [{ ...row, group: null }], same: 0 })
    expect((await csv(`${HEAD}INV-1/2,Note,"a, ""b""",,\n`)).rows).toEqual([{ case: 'INV-1/2', field: 'Note', old: 'a, "b"', new: null, group: null }])
  })
  test('a file with only its header is a run without a difference', async () => {
    expect(await csv(HEAD)).toEqual({ rows: [], same: 0 })
  })
  test('the same amount or the same words are no difference', async () => {
    expect(await csv(`${HEAD}1,Tax,4.90,4.9,\n2,Tax,0,-0.00,\n3,Note,a,a,\n4,Note,,,\n5,Tax,4.90,4.91,\n`)).toEqual({ rows: [{ case: '5', field: 'Tax', old: '4.90', new: '4.91', group: null }], same: 4 })
  })
  test('amounts with a decimal comma, when the person says so', async () => {
    const text = 'case;field;old;new\n1;Total;1.234,56;1.234,5\n2;Total;4,90;4,9\n3;Total;-12;1.000\n4;Note;a,b;1,2,3\n'
    expect((await csv(text, 'comma')).rows.map((r) => [r.old, r.new])).toEqual([['1234.56', '1234.5'], ['-12', '1000'], ['a,b', '1,2,3']])
    expect((await csv(text)).rows.map((r) => [r.old, r.new])).toEqual([['1.234,56', '1.234,5'], ['4,90', '4,9'], ['-12', '1.000'], ['a,b', '1,2,3']])
  })
  test('the same differences, however Excel, a Mac or an old system saved them', async () => {
    const TABLE = [['case', 'field', 'old', 'new', 'group'], ['4711', 'Größe', '1234.5', '1234.6', 'Käse'], ['A-12', 'Prämie', '', '0.7', '']]
    const want = [{ case: '4711', field: 'Größe', old: '1234.5', new: '1234.6', group: 'Käse' }, { case: 'A-12', field: 'Prämie', old: null, new: '0.7', group: null }]
    const digests = new Set<string>()
    for (const [form, file] of Object.entries(savedTables(TABLE))) {
      const { rows } = await readRunRows(file, { json: false, decimal: 'point' })
      expect(rows, form).toEqual(want)
      digests.add(runDigest(rows, 10))
    }
    expect(digests.size).toBe(1)
  })
  test('amounts of a workbook are the same whatever the person said of the decimal mark, and texts in it follow it', async () => {
    const file = excelFile({ sheets: [{ name: 'S', rows: [['case', 'field', 'old', 'new'], [formatted(7, 1), 'Tax', formatted(1234.5678, 0), 1234.56], [8, 'Tax', '1.234,5', 2]] }], formats: ['#,##0.00', '00000'] })
    const rows = async (decimal: 'point' | 'comma') => (await readRunRows(file, { json: false, decimal })).rows.map((r) => [r.case, r.old, r.new])
    expect(await rows('point')).toEqual([['00007', '1234.5678', '1234.56'], ['8', '1.234,5', '2']])
    expect(await rows('comma')).toEqual([['00007', '1234.5678', '1234.56'], ['8', '1234.5', '2']])
  })
  test('a file that is no table is refused with its reason', async () => {
    for (const [reason, files] of Object.entries(NO_TABLES)) for (const file of files) expect(await fault(readRunRows(file, { json: false, decimal: 'point' }))).toEqual([reason, {}])
  })
  test('what is no table, and columns that are missing, there twice or not known', async () => {
    expect(await fault(csv(''))).toEqual(['not_a_table', {}])
    expect(await fault(csv('hello'))).toEqual(['not_a_table', {}])
    expect(await fault(readRunRows(new Uint8Array([0xff, 0xfe, 0x41]), { json: false, decimal: 'point' }))).toEqual(['not_a_table', {}])
    expect(await fault(readRunRows(PICTURE, { json: false, decimal: 'point' }))).toEqual(['unreadable', {}])
    expect(await fault(readRunRows(PICTURE, { json: true, decimal: 'point' }))).toEqual(['unreadable', {}])
    expect(await fault(csv('case,field,old\n1,Tax,1\n'))).toEqual(['column_missing', { column: 'new' }])
    expect(await fault(csv('case,field,old,new,OLD\n1,Tax,1,2,3\n'))).toEqual(['column_twice', { column: 'old' }])
    expect(await fault(csv('case,field,old,new,currency\n1,Tax,1,2,EUR\n'))).toEqual(['column_unknown', { column: 'currency' }])
    // an empty last column is what some programs write at the end of each line
    expect((await csv('case,field,old,new,\n1,Tax,1,2,\n')).rows).toHaveLength(1)
    expect(await fault(csv('case,field,old,new,\n1,Tax,1,2,x\n'))).toEqual(['column_unknown', { column: '' }])
    expect(await fault(csv('case,field,old,new\n1,Tax,1,2\n2,Tax,1\n'))).toEqual(['cells', { row: 3 }])
    expect(await fault(csv('case,field,old,new\n1,Tax,1,2,3\n'))).toEqual(['cells', { row: 2 }])
    // Excel ends its lines earlier where the last columns of 16 rows are empty
    expect((await readRunRows(new TextEncoder().encode('case;field;old;new;group\r\n1;Tax;1;2\r\n2;Tax;1;3;B\r\n3;Tax;1;4;;\r\n'), { json: false, decimal: 'point' })).rows.map((r) => r.group)).toEqual([null, 'B', null])
  })
  test('a key, a field and lengths', async () => {
    expect(await fault(csv(`${HEAD},Tax,1,2,\n`))).toEqual(['case_key', { column: 'case', row: 2 }])
    expect(await fault(csv(`${HEAD}abc,Tax,1,2,\n`))).toEqual(['case_key', { column: 'case', row: 2 }])
    expect(await fault(csv(`${HEAD}12 34,Tax,1,2,\n`))).toEqual(['case_key', { column: 'case', row: 2 }])
    expect(await fault(csv(`${HEAD}1,,1,2,\n`))).toEqual(['field_missing', { column: 'field', row: 2 }])
    expect(await fault(csv(`${HEAD}1,Tax,${'9'.repeat(201)},2,\n`))).toEqual(['too_long', { column: 'old', row: 2, most: 200 }])
    expect((await csv(`${HEAD}${'9'.repeat(64)},${'f'.repeat(120)},${'9'.repeat(200)},2,${'g'.repeat(100)}\n`)).rows).toHaveLength(1)
    expect(await fault(csv(`${HEAD}1,Tax,"a\nb",2,\n`))).toEqual(['characters', { column: 'old', row: 2 }])
    expect(await fault(csv(`${HEAD}1,Tax,a\u202eb,2,\n`))).toEqual(['characters', { column: 'old', row: 2 }])
  })
  test('a long number that a spreadsheet has rounded is another case, and no difference where there was one', async () => {
    const LONG = 400000012345678901n
    expect((await csv(`${HEAD}${LONG},Tax,1,2,\n`)).rows[0]!.case).toBe(String(LONG))
    expect(await fault(csv(`${HEAD}7,Tax,1,2,\n4.00000012345679E+17,Tax,1,2,\n`))).toEqual(['rounded', { column: 'case', row: 3 }])
    expect(await fault(csv('case;field;old;new\n4,00000012345679E+017;Tax;1;2\n', 'comma'))).toEqual(['rounded', { column: 'case', row: 2 }])
    const book = (rows: Array<Array<string | number>>) => readRunRows(excelFile({ sheets: [{ name: 'S', rows: [['case', 'field', 'old', 'new'], ...rows] }] }), { json: false, decimal: 'point' })
    expect(await fault(book([[7, 'Tax', 1, 2], [Number(LONG), 'Tax', 1, 2]]))).toEqual(['rounded', { column: 'case', row: 3 }])
    expect((await book([[String(LONG), 'Tax', 1, 2]])).rows[0]!.case).toBe(String(LONG))
    // two accounts that differ in the last digit are the same for a spreadsheet: that difference would be lost
    expect(await fault(book([[7, 'Account', Number(LONG), Number(LONG + 1n)]]))).toEqual(['rounded', { column: 'old', row: 2 }])
    // where they still differ, the difference is there
    expect((await book([[7, 'Amount', Number(LONG), 12]])).rows).toEqual([{ case: '7', field: 'Amount', old: '4.00000012345679E+17', new: '12', group: null }])
  })
  test('100,000 rows and 200 fields are the most', async () => {
    const lines = (n: number, field: (i: number) => string) => HEAD + Array.from({ length: n }, (_, i) => `${i},${field(i)},1,2,`).join('\n')
    expect((await csv(lines(LIMITS.rows, () => 'Tax'))).rows).toHaveLength(LIMITS.rows)
    expect(await fault(csv(lines(LIMITS.rows + 1, () => 'Tax')))).toEqual(['too_many_rows', { most: LIMITS.rows }])
    expect((await csv(lines(200, (i) => `F${i}`))).rows).toHaveLength(200)
    expect(await fault(csv(lines(201, (i) => `F${i}`)))).toEqual(['too_many_fields', { most: 200 }])
  })
})

describe('no person', () => {
  test('a column that looks like names or email addresses is refused with its name', async () => {
    expect(await fault(csv('case,field,old,new,Customer name\n1,Tax,1,2,Anna Brandtner\n'))).toEqual(['personal_data', { column: 'Customer name' }])
    expect(await fault(csv('case,field,old,new,E-Mail\n1,Tax,1,2,a@web-post.test\n'))).toEqual(['personal_data', { column: 'E-Mail' }])
    expect(await fault(csv('case,field,old,new,who\n1,Tax,1,2,a@web-post.test\n'))).toEqual(['personal_data', { column: 'who' }])
    expect(await fault(csv(`case,field,old,new,who\n${PEOPLE.map((p, n) => `${n},Tax,1,2,${p}`).join('\n')}`))).toEqual(['personal_data', { column: 'who' }])
    expect(await fault(json([{ case: 1, field: 'Tax', old: '1', new: '2', email: 'a@web-post.test' }]))).toEqual(['personal_data', { column: 'email' }])
  })
  test('nor as the key, the group or the values of a field', async () => {
    expect(await fault(csv(`${HEAD}Anna Brandtner,Tax,1,2,\n`))).toEqual(['personal_data', { column: 'case', row: 2 }])
    expect(await fault(csv(`${HEAD}a1@web-post.test,Tax,1,2,\n`))).toEqual(['personal_data', { column: 'case', row: 2 }])
    expect(await fault(csv(HEAD + PEOPLE.map((p, n) => `${n},Tax,1,2,${p}`).join('\n')))).toEqual(['personal_data', { column: 'group' }])
    expect(await fault(csv(HEAD + PEOPLE.map((p, n) => `${n},Approved by,${p},,AT`).join('\n')))).toEqual(['personal_data', { field: 'Approved by' }])
    expect(await fault(csv(`${HEAD}1,Customer,Anna Brandtner,Anna Weber,\n`))).toEqual(['personal_data', { field: 'Customer' }])
    expect(await fault(csv(`${HEAD}1,Note,x,sent to a@web-post.test,\n`))).toEqual(['personal_data', { field: 'Note' }])
    // words that come again and again are groups and values like others
    expect((await csv(HEAD + Array.from({ length: 200 }, (_, n) => `${n},Shipping,Standard Parcel,Express Parcel,${['Upper Austria', 'Great Britain'][n % 2]}`).join('\n'))).rows).toHaveLength(200)
  })
})

describe('JSON', () => {
  test('the list, alone or as `rows`, with texts and nothing for no value', async () => {
    const rows = [{ case: 4711, field: 'Tax', old: '1.00', new: null }, { case: 'A-2', field: 'Tax', old: '', new: '1.00', group: 'AT' }]
    const read = { rows: [{ case: '4711', field: 'Tax', old: '1.00', new: null, group: null }, { case: 'A-2', field: 'Tax', old: null, new: '1.00', group: 'AT' }], same: 0 }
    expect(await json(rows)).toEqual(read)
    expect(await json({ rows })).toEqual(read)
    expect(await json({ rows: [] })).toEqual({ rows: [], same: 0 })
  })
  test('a number is floating point and refused, as is another form', async () => {
    expect(await fault(json([{ case: 1, field: 'Tax', old: 0.1, new: '0.2' }]))).toEqual(['not_text', { column: 'old', row: 1 }])
    expect(await fault(json([{ case: 1.5, field: 'Tax', old: '0.1', new: '0.2' }]))).toEqual(['not_text', { column: 'case', row: 1 }])
    expect(await fault(json([{ case: 1, field: 'Tax', old: '0.1' }]))).toEqual(['column_missing', { column: 'new', row: 1 }])
    expect(await fault(json([{ case: 1, field: 'Tax', old: '0.1', new: '1', currency: 'EUR' }]))).toEqual(['column_unknown', { column: 'currency' }])
    for (const wrong of ['', '{', '7', 'null', '{"rows":{}}', '{"rows":[],"day":"x"}']) expect(await fault(json(wrong))).toEqual(['not_a_table', {}])
    expect(await fault(json([null]))).toEqual(['not_a_table', { row: 1 }])
    expect(await fault(json([[1, 2]]))).toEqual(['not_a_table', { row: 1 }])
  })
})

test('the digest is of the differences, not of their order, their form or their file', async () => {
  const [a, b] = [(await csv(`${HEAD}1,Tax,1,2,AT\n2,Tax,1,2,\n`)).rows, (await json([{ case: 2, field: 'Tax', old: '1', new: '2' }, { case: 1, field: 'Tax', old: '1', new: '2', group: 'AT' }])).rows]
  expect(runDigest(a, 10)).toBe(runDigest(b, 10))
  expect(runDigest(a, 11)).not.toBe(runDigest(a, 10))
  expect(runDigest(a.slice(1), 10)).not.toBe(runDigest(a, 10))
})
