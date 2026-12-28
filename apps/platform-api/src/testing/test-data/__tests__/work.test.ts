/** Reading the files of an upload, and the work on them in a process of its own (OLD-8). */
import { afterAll, describe, expect, test } from 'bun:test'
import { TEST_DATA_LIMITS, type TestDataTableDecisions } from '@nexgile/platform-client/schemas/specs-test-data'
import { readTables, UploadFault } from '../file.ts'
import { MARK_EVERY, readTable, writeTable } from '../table-csv.ts'
import { createUploadWorker, doWork, type UploadResult, type WorkAnswer } from '../work.ts'

const file = (text: string | Uint8Array, name = 'people', hasHeadings = true) => ({ name, hasHeadings, bytes: typeof text === 'string' ? new TextEncoder().encode(text) : text })
const read = (text: string | Uint8Array, hasHeadings = true) => readTables([file(text, 'people', hasHeadings)])[0]!
const fault = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    if (error instanceof UploadFault) return [error.failure, error.table, error.row]
    throw error
  }
  return null
}

describe('reading a file', () => {
  test('separators, quotes, line breaks in a cell, empty lines, a short row, and any encoding', () => {
    const want = { name: 'people', columns: ['id', 'name'], rows: [['1', 'Müller, Eva'], ['2', 'a "b"\nc'], ['3', '']] }
    expect(read('id,name\r\n1,"Müller, Eva"\r\n\r\n2,"a ""b""\nc"\r\n3\r\n')).toEqual(want)
    expect(read('\ufeffid;name\n1;Müller, Eva\n2;"a ""b""\nc"\n3;;;\n')).toEqual(want)
    expect(read(Uint8Array.from([...'id;name\n1;M'].map((c) => c.charCodeAt(0)).concat(0xfc, ...[...'ller, Eva\n2;"a ""b""\nc"\n3;\n'].map((c) => c.charCodeAt(0)))))).toEqual(want)
  })

  test('a first row that holds values gives no names, whoever said so', () => {
    expect(read('4711,Berlin\n4712,Hamburg\n').columns).toEqual(['Column 1', 'Column 2'])
    expect(read('4711,Berlin\n4712,Hamburg\n').rows).toHaveLength(2)
    expect(read('Anna,Schmidt\nEva,Vogel\n', false)).toMatchObject({ columns: ['Column 1', 'Column 2'], rows: [['Anna', 'Schmidt'], ['Eva', 'Vogel']] })
  })

  test('a list is a table of one column; a letter is none', () => {
    expect(read('number\r\nP-065\r\n\r\n"P-066, old"\r\n')).toEqual({ name: 'people', columns: ['number'], rows: [['P-065'], ['P-066, old']] })
    expect(read('4711\n4712')).toMatchObject({ columns: ['Column 1'], rows: [['4711'], ['4712']] })
    for (const letter of ['Dear Eva\nthank you, and see you soon\nyours\nAnna', `one\n${'long '.repeat(41)}\n`]) expect(fault(() => read(letter))).toEqual(['not_a_table', 0, null])
  })

  test('what is refused, with the place and without a value', () => {
    expect(fault(() => read('id,name\n1,a\n2,b,Schmidt\n'))).toEqual(['damaged_row', 0, 3])
    expect(fault(() => read('id,name\n'))).toEqual(['no_rows', 0, null])
    expect(fault(() => read(''))).toEqual(['not_a_table', 0, null])
    expect(fault(() => read('a letter to nobody'))).toEqual(['not_a_table', 0, null])
    expect(fault(() => read(Uint8Array.from({ length: 4_000 }, (_, i) => (i * 7919) % 256)))).toEqual(['not_a_table', 0, null])
    expect(fault(() => read(`${Array.from({ length: TEST_DATA_LIMITS.columns + 1 }, (_, i) => `c${i}`).join(',')}\n1,2\n`))).toEqual(['too_many_columns', 0, null])
    const half = file(`id,x\n${'1,2\n'.repeat(TEST_DATA_LIMITS.rows / 2 + 1)}`)
    expect(fault(() => readTables([half, half]))).toEqual(['too_many_rows', 1, null])
  })
})

describe('a stored table', () => {
  test('is read back as it was, from every mark', () => {
    const rows = Array.from({ length: MARK_EVERY * 2 + 3 }, (_, i) => [String(i), ['', ' a ', 'x,y', 'ü "q"\r\nz', '=1+1', '-5'][i % 6]!])
    const { bytes, marks } = writeTable(['id', 'a,b'], rows)
    const text = new TextDecoder()
    expect(readTable(text.decode(bytes))).toEqual([['id', 'a,b'], ...rows])
    expect(marks).toHaveLength(4)
    expect(marks.at(-1)).toBe(bytes.byteLength)
    for (let i = 0; i < 3; i++) expect(readTable(text.decode(bytes.subarray(marks[i], marks[i + 1])))).toEqual(rows.slice(i * MARK_EVERY, (i + 1) * MARK_EVERY))
    expect(readTable(text.decode(bytes.subarray(marks[1], marks[2])), 2)).toEqual(rows.slice(MARK_EVERY, MARK_EVERY + 2))
  })
  test('with one column and an empty cell, and with no row', () => {
    const one = writeTable(['a'], [['x'], [''], ['y']])
    expect(readTable(new TextDecoder().decode(one.bytes))).toEqual([['a'], ['x'], [''], ['y']])
    expect(writeTable(['a'], []).marks).toEqual([2])
  })
})

describe('in its own process', () => {
  const worker = createUploadWorker()
  afterAll(() => worker.close())
  const customers = `id,name,email,state\n${Array.from({ length: 60 }, (_, i) => `K-${100 + i},Anna Schmidt,a${i}@firma-schmidt.de,${i % 2 ? 'open' : 'paid'}`).join('\n')}\n`
  const done = (answer: WorkAnswer): UploadResult => {
    if (!answer.ok) throw new Error(answer.failure)
    return answer.result
  }

  test('looks, makes harmless, and takes real rows as they are', async () => {
    const { facts, tables } = done(await worker.run({ task: 'look', files: [file(customers)] }))
    expect(tables).toEqual([])
    const decisions: TestDataTableDecisions[] = facts.map((t) => ({ person: t.person, columns: t.columns.map((c) => ({ rule: c.proposal, step: null, known: c.known })) }))
    const made = done(await worker.run({ task: 'harmless', files: [file(customers)], decisions }))
    const text = new TextDecoder().decode(made.tables[0]!.bytes)
    expect(text).toMatch(/^id,name,email,state\nK-\d{3,},[^,]+,[a-z.]+\d+@example\.test,paid\n/)
    expect(text).not.toMatch(/Schmidt/i)
    expect(made.tables[0]).toMatchObject({ name: 'people', rows: 60, columns: ['id', 'name', 'email', 'state'] })
    // what a check stops comes back without its rows
    decisions[0]!.columns[2]!.rule = 'keep'
    const stopped = done(await worker.run({ task: 'harmless', files: [file(customers)], decisions }))
    expect(stopped.tables).toEqual([])
    expect(stopped.checks!.found).toEqual([{ table: 0, column: 2, kind: 'email', count: 60 }])
    const real = done(await worker.run({ task: 'real', files: [file(customers)] }))
    expect(new TextDecoder().decode(real.tables[0]!.bytes)).toBe(customers)
  })

  test('says a failure by its code and place', async () => {
    expect(await worker.run({ task: 'look', files: [file('id,name\n1,2,3\n')] })).toEqual({ ok: false, failure: 'damaged_row', table: 0, row: 2 })
    expect(doWork({ task: 'harmless', files: [file(customers)], decisions: [] })).toEqual({ ok: false, failure: 'failed', table: null, row: null })
  })

  test('is stopped when it takes too long', async () => {
    const slow = createUploadWorker({ timeoutMs: 1 })
    expect(await slow.run({ task: 'look', files: [file(customers)] })).toMatchObject({ ok: false, failure: 'too_slow' })
    slow.close()
  })
})
