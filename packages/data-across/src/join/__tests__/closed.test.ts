/** The closed process with the tables and statements of somebody who knows what they want: what it keeps exact, where its limits are, and how it ends. */
import { afterAll, describe, expect, spyOn, test } from 'bun:test'
import { type ClosedAnswer, type ClosedOptions, type ClosedProcess, closedProcess, type ClosedTable, isColumnType, type Row } from '../index.ts'

const made: ClosedProcess[] = []
afterAll(() => { for (const one of made) one.rest() })
const closed = (options: ClosedOptions = {}): ClosedProcess => {
  const one = closedProcess(options)
  made.push(one)
  return one
}
const shared = closed()
const column = (type: ClosedTable['columns'][number]['type'], ...values: Array<string | null>): ClosedTable => ({ name: 't', columns: [{ name: 'x', type }], rows: [values.map((value): Row => [value])] })
const ask = (tables: ClosedTable[], sql: string, one = shared, values: string[] = []): Promise<ClosedAnswer> => one.ask({ tables, statements: [{ sql, values, limit: 1_000 }] })
const rowsOf = (answer: ClosedAnswer): Array<Array<string | null>> => {
  if (!answer.ok) throw new Error(JSON.stringify(answer))
  return answer.answers[0]!.rows
}
const made_up = (rows: number, width = 2): Row[] => Array.from({ length: rows }, (_, at) => [String(at), ...Array.from({ length: width - 1 }, () => String(at % 7))])

describe('what comes in comes out', () => {
  test('texts with any sign', async () => {
    const texts = ['', ' ', "O'Neill", '"', '\\', '\u0000', 'a\u0000b', '\n', '\r\n{"answers":[]}\n', '\u2028', '北京', '👩‍👩‍👧', 'null', '$1', "'; drop table t; --", '/* */', null, '\u001f', 'é', 'é']
    expect(rowsOf(await ask([column('varchar', ...texts)], 'select x from t')).flat()).toEqual(texts)
    // half a sign is no text. It is shown as every program shows it, and spoils nothing beside it
    expect(rowsOf(await ask([column('varchar', 'a\ud83d', 'b')], 'select x from t')).flat()).toEqual(['a\ufffd', 'b'])
  })
  test('a cell of 1 MB, and 40 of them', async () => {
    const large = 'Zürich '.repeat(150_000)
    expect(rowsOf(await ask([column('varchar', large, 'b')], 'select x from t'))).toEqual([[large], ['b']])
    expect(rowsOf(await ask([column('varchar', ...Array.from({ length: 40 }, () => large))], 'select count(*), min(length(x)) from t'))).toEqual([['40', String(large.length)]])
  })
  test('numbers keep each digit, and a double number loses one only where somebody asked for it', async () => {
    const numbers = ['0.1', '0.2', '-0', '+7', '.5', '5.', '-.25', '00012.50', '9007199254740993', '1234.5678', null]
    expect(rowsOf(await ask([column('number', ...numbers)], 'select sum(x), count(x), max(x) from t'))).toEqual([['9007199254742252.6178', '10', '9007199254740993.0000']])
    expect(rowsOf(await ask([column('number', '0.1', '0.2')], 'select sum(x) = 0.3, sum(x) from t'))).toEqual([['true', '0.3']])
    expect(rowsOf(await ask([column('double', '0.1', '0.2')], 'select sum(x) = 0.3::double from t'))).toEqual([['false']])
    const [most, least] = ['99999999999999999999999999999999999999', '-0.00000000000000000000000000000000000001']
    expect(rowsOf(await ask([column('number', most)], 'select x from t'))).toEqual([[most]])
    expect(rowsOf(await ask([column('number', least)], 'select x = -1.0 / 1e38 or x < 0 from t'))).toEqual([['true']])
    expect(rowsOf(await ask([column('number')], 'select sum(x), count(*) from t'))).toEqual([[null, '0']])
    expect(rowsOf(await ask([column('number', null, null)], 'select sum(x), count(*) from t'))).toEqual([[null, '2']])
  })
  test('a number with more than 38 digits is no number that is nearly right', async () => {
    for (const numbers of [['123456789012345678901234567890123456789'], ['12345678901234567890', '0.1234567890123456789'], ['1e39'.replace('e39', '0'.repeat(39))]]) expect(await ask([column('number', ...numbers)], 'select x from t')).toEqual({ ok: false, why: 'numbers' })
    // zeros that say nothing are no digits
    expect(rowsOf(await ask([column('number', `${'0'.repeat(50)}1.5${'0'.repeat(50)}`)], 'select x from t'))).toEqual([['1.5']])
    expect(await ask([column('number', '99999999999999999999999999999999999999', '1')], 'select sum(x) from t')).toEqual({ ok: false, why: 'numbers' })
    expect(await ask([column('number', '9999999999999999999', '1')], 'select max(x) * max(x) * max(x) from t')).toEqual({ ok: false, why: 'numbers' })
  })
  test('days and times from the year 1 to 9999, also on the days on which a clock changes', async () => {
    const days = ['0001-01-01', '1900-01-01', '2024-02-29', '9999-12-31', null]
    expect(rowsOf(await ask([column('date', ...days)], 'select x from t')).flat()).toEqual(days)
    expect(rowsOf(await ask([column('timestamp', '2027-03-28 02:30:00', '9999-12-31 23:59:59.999999')], 'select x from t')).flat()).toEqual(['2027-03-28 02:30:00', '9999-12-31 23:59:59.999999'])
    // one moment, written in four ways
    const same = ['2027-03-28T01:30:00Z', '2027-03-28 03:30:00+02', '2027-03-27 20:30:00-05:00', '2027-03-28 01:30:00']
    expect(rowsOf(await ask([column('instant', ...same)], 'select distinct x from t'))).toEqual([['2027-03-28 01:30:00']])
  })
  test('a day of a moment begins by the clock of the question, and the next question has its own', async () => {
    const at = (zone?: string): Promise<ClosedAnswer> => shared.ask({ tables: [column('timestamptz', '2027-07-01T22:30:00Z')], statements: [{ sql: "select cast(x as date), extract(hour from x), cast(timestamptz '2027-01-01 23:30:00+00' as date) from t", limit: 2 }], ...(zone && { zone }) })
    const [berlin, here, kolkata] = await Promise.all([at('Europe/Berlin'), at(), at('Asia/Kolkata')])
    expect([berlin, here, kolkata].map((one) => rowsOf(one!)[0])).toEqual([['2027-07-02', '0', '2027-01-02'], ['2027-07-01', '22', '2027-01-01'], ['2027-07-02', '4', '2027-01-02']])
    for (const zone of ["UTC'; select 1; --", 'Mars/Base', '']) await expect(shared.ask({ tables: [column('date', null)], statements: [], zone })).rejects.toThrow('no zone')
  })
  test('the other types, and names that SQL knows itself', async () => {
    const tables: ClosedTable[] = [{
      name: ['Sales Force', 'select'], columns: [{ name: 'order', type: 'decimal(38, 2)' }, { name: 'Group By"', type: 'boolean' }, { name: '__proto__', type: 'bigint' }, { name: 'ä b', type: 'varchar collate nocase' }, { name: 'u', type: 'uuid' }],
      rows: [[['1.5', 'true', '9223372036854775807', 'Wien', '6f9619ff-8b86-d011-b42d-00c04fc964ff'], ['2', 'f', '-1', 'WIEN', null]]],
    }]
    expect(rowsOf(await ask(tables, 'select "order", "Group By""", "__proto__", u from "Sales Force"."select" order by 1'))).toEqual([['1.50', 'true', '9223372036854775807', '6f9619ff-8b86-d011-b42d-00c04fc964ff'], ['2.00', 'false', '-1', null]])
    expect(rowsOf(await ask(tables, `select count(distinct "ä b"), count(*) filter (where "ä b" = 'wien') from "Sales Force"."select"`))).toEqual([['1', '2']])
    for (const type of ['number', 'instant', 'DECIMAL(38,2)', 'varchar collate de', 'varchar collate nocase.noaccent']) expect([type, isColumnType(type)]).toEqual([type, true])
    for (const type of ['', 'int); drop table t; --', 'decimal(39, 2)', 'decimal(5, 6)', 'varchar collate de; x', 'varchar[]', 'struct(a int)', 'constructor', 'json', 'blob']) expect([type, isColumnType(type)]).toEqual([type, false])
  })
  test('two tables with a column of the same name, values beside the statement, and what it says about its work', async () => {
    const tables: ClosedTable[] = [{ name: 'a', columns: [{ name: 'no', type: 'varchar' }, { name: 'x', type: 'number' }], rows: [[['1', '5'], ['2', '7'], [null, '9']]] }, { name: 'b', columns: [{ name: 'no', type: 'varchar' }, { name: 'x', type: 'number' }], rows: [[['1', '50'], [null, '90'], ['3', '70']]] }]
    const answer = await shared.ask({ tables, statements: [{ sql: 'select a.no, a.x, b.x from a left join b on a.no = b.no order by a.x', limit: 10 }, { sql: 'select $1::varchar, $2::varchar is null, count(*) from a', values: ["'; drop table a", null], limit: 10 }, { sql: 'select x from a order by x', limit: 2 }] })
    if (!answer.ok) throw new Error(answer.why)
    expect(answer.answers.map(({ rows, more }) => [rows, more])).toEqual([[[['1', '5', '50'], ['2', '7', null], [null, '9', null]], false], [[["'; drop table a", 'true', '3']], false], [[['5'], ['7']], true]])
    expect(answer.answers[0]!.columns).toEqual([{ name: 'no', type: 'VARCHAR' }, { name: 'x', type: 'DECIMAL(1,0)' }, { name: 'x_1', type: 'DECIMAL(2,0)' }].map((one, at) => ({ ...one, name: answer.answers[0]!.columns[at]!.name })))
    expect(answer.used.rows).toBe(6)
    expect(answer.used.bytes).toBeGreaterThan(40)
    expect(answer.used.memoryBytes).toBeGreaterThan(0)
  })
  test('statements that are written when the rows are there know how many there are and how wide their numbers are', async () => {
    let known: unknown
    const answer = await shared.ask({
      tables: [{ name: 't', columns: [{ name: 'x', type: 'number' }, { name: '__proto__', type: 'varchar' }, { name: 'n', type: 'number' }], rows: [[['12.50', 'a', null], ['-3.125', 'b', null]]] }],
      statements: (facts) => {
        known = facts
        return { first: [{ sql: 'alter table t add column k varchar' }, { sql: "update t set k = $1 || \"__proto__\"", values: ['K-'] }], questions: [{ sql: 'select k from t order by 1', limit: 5 }] }
      },
    })
    expect(known).toEqual([{ rows: 2, digits: [[2, 3], null, [0, 0]] }])
    expect(rowsOf(answer)).toEqual([['K-a'], ['K-b']])
  })
  test('each of twelve tables is made ready by its own statements, in their order, before what names several of them, and a mistake in one of them ends the question', async () => {
    const names = Array.from({ length: 12 }, (_, at) => `t${at}`)
    const columns = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ name, type: 'number' as const }))
    const twelve = (odd?: string) => shared.ask({
      tables: names.map((name, at) => ({ name, columns, rows: [Array.from({ length: 50 * at }, (_, row): Row => [String(row), `${at}.${'5'.repeat(at)}`, '1', '2', name === odd ? 'x' : null])] })),
      statements: (facts) => ({
        ofEach: names.map((name, at) => [{ sql: `alter table ${name} add column k varchar` }, { sql: `update ${name} set k = $1 || cast(a as varchar)`, values: [`${at}-`] }, { sql: `delete from ${name} where a >= ${facts[at]!.rows / 2}` }, ...(odd === 'statement' && at === 7 ? [{ sql: `update ${name} set nothing = 1` }] : [])]),
        first: [{ sql: "delete from t2 where k in (select $1 || cast(a as varchar) from t1)", values: ['2-'] }],
        questions: [{ sql: `select * from (${names.map((name, at) => `select ${at} as n, count(k) as many, max(b)::varchar as b, max(a) as a from ${name}`).join(' union all ')}) order by n`, limit: 20 }],
      }),
    })
    const rows = rowsOf(await twelve())
    expect(rows.slice(1)).toEqual(names.slice(1).map((_, at) => [String(at + 1), String(at === 1 ? 25 : 25 * (at + 1)), `${at + 1}.${'5'.repeat(at + 1)}`, String(25 * (at + 1) - 1)]))
    expect(rows[0]).toEqual(['0', '0', null, null])
    expect(await twelve('t5')).toEqual({ ok: false, why: 'broken_table', table: 't5', column: 'e' })
    expect(await twelve('statement')).toMatchObject({ ok: false, why: 'bad_statement' })
  })
})

describe('rows that come as a source gives them', () => {
  test('piece by piece and slowly: the time stands still while it waits', async () => {
    const one = closed({ mostMs: 1_200 })
    async function* slow(): AsyncGenerator<Row[]> {
      for (let at = 0; at < 4; at++) {
        await Bun.sleep(500)
        yield [[String(at)]]
      }
    }
    expect(rowsOf(await one.ask({ tables: [{ ...column('number'), rows: slow() }], statements: [{ sql: 'select sum(x) from t', limit: 1 }] }))).toEqual([['6']])
  })
  test('a source that stops in the middle gives no answer, its own error comes out, and the other source is told', async () => {
    let wasTold = false
    async function* endless(): AsyncGenerator<Row[]> {
      try {
        for (;;) {
          yield [['1']]
          await Bun.sleep(20)
        }
      } finally {
        wasTold = true
      }
    }
    async function* breaks(): AsyncGenerator<Row[]> {
      yield [['1']]
      await Bun.sleep(100)
      throw new Error('the ERP hung up')
    }
    await expect(shared.ask({ tables: [{ ...column('number'), rows: breaks() }, { ...column('number'), name: 'u', rows: endless() }], statements: [{ sql: 'select 1', limit: 1 }] })).rejects.toThrow('the ERP hung up')
    await Bun.sleep(100)
    expect(wasTold).toBe(true)
  })
  test('a source that hangs holds nobody up when somebody closes the page', async () => {
    const hangs: AsyncIterable<Row[]> = { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}), return: () => new Promise(() => {}) }) }
    const from = performance.now()
    await expect(shared.ask({ tables: [{ ...column('number'), rows: hangs }], statements: [{ sql: 'select 1', limit: 1 }] }, { signal: AbortSignal.timeout(300) })).rejects.toThrow()
    expect(performance.now() - from).toBeLessThan(3_000)
  })
  // as the parts of a question over sources that know no SQL: a process of the same kind works them out
  test('many questions at once whose rows come from questions of the same kind: none waits for another for ever', async () => {
    for (const atOnce of [2, 3, undefined]) {
      const one = closed({ ...(atOnce && { atOnce }) })
      async function* workedOut(from: number): AsyncGenerator<Row[]> {
        yield rowsOf(await ask([column('number', String(from), '1')], 'select sum(x) from t', one))
      }
      const asked = Array.from({ length: 12 }, (_, at) => one.ask({ tables: [{ ...column('number'), rows: workedOut(at) }, { ...column('number'), name: 'u', rows: workedOut(100 + at) }], statements: [{ sql: 'select (select sum(x) from t) + (select sum(x) from u)', limit: 1 }] }, { signal: AbortSignal.timeout(20_000) }))
      await Bun.sleep(0)
      expect(one.now().waiting).toBeGreaterThan(0)
      expect((await Promise.all(asked)).flatMap(rowsOf).flat()).toEqual(Array.from({ length: 12 }, (_, at) => String(102 + 2 * at)))
      expect(one.now()).toMatchObject({ atWork: 0, waiting: 0 })
    }
  }, 70_000)
  test('whoever stops waiting for the source of another gives no place away', async () => {
    const one = closed({ atOnce: 3 })
    const { promise: come, resolve } = Promise.withResolvers<void>()
    async function* late(): AsyncGenerator<Row[]> {
      await come
      yield [['1']]
    }
    const waits = (signal?: AbortSignal) => one.ask({ tables: [{ ...column('number'), rows: late() }], statements: [{ sql: 'select sum(x) from t', limit: 1 }] }, signal && { signal })
    const first = waits()
    await expect(waits(AbortSignal.timeout(50))).rejects.toThrow()
    const third = waits()
    expect(one.now()).toMatchObject({ atWork: 1, waiting: 1 })
    // the places that are left are for rows that are here
    expect((await Promise.all([1, 2, 3].map((value) => ask([column('number', String(value))], 'select sum(x) from t', one)))).flatMap(rowsOf).flat()).toEqual(['1', '2', '3'])
    resolve()
    expect((await Promise.all([first, third])).flatMap(rowsOf).flat()).toEqual(['1', '1'])
    expect(one.now()).toMatchObject({ atWork: 0, waiting: 0 })
  })
  test('more rows than it may, counted as they come', async () => {
    let given = 0
    async function* many(): AsyncGenerator<Row[]> {
      for (;;) {
        given += 1_000
        yield made_up(1_000, 1)
      }
    }
    expect(await closed({ mostRows: 5_000 }).ask({ tables: [{ ...column('number'), rows: many() }], statements: [{ sql: 'select 1', limit: 1 }] })).toEqual({ ok: false, why: 'too_many_rows' })
    expect(given).toBeLessThan(8_000)
  })
  test('a value that is not of its type: the name of its column, and never the value', async () => {
    const tables = (type: 'number' | 'date' | 'boolean' | 'instant', value: string): ClosedTable[] => [{ name: ['parts', 'p0'], columns: [{ name: 'fine', type: 'number' }, { name: 'bad', type }], rows: [[['1', null], ['2', value]]] }]
    for (const [type, value] of [['number', 'secret 12'], ['number', '1,5'], ['number', 'NaN'], ['number', '0x10'], ['date', '2027-02-30'], ['date', 'secret'], ['boolean', 'secret'], ['instant', 'yesterday']] as const) {
      const answer = await ask(tables(type, value), 'select count(*) from parts.p0')
      expect([type, value, answer]).toEqual([type, value, { ok: false, why: 'broken_table', table: 'parts.p0', column: 'bad' }])
    }
  })
  test('a row with another number of values, a table without columns or with one name twice, and a type that is none, are mistakes of ours', async () => {
    await expect(ask([{ ...column('number'), rows: [[['1', '2']]] }], 'select 1')).rejects.toThrow('as many values as its table has columns')
    await expect(ask([{ name: 't', columns: [], rows: [] }], 'select 1')).rejects.toThrow('at least one column')
    await expect(ask([{ name: 't', columns: [{ name: 'A', type: 'varchar' }, { name: 'a', type: 'varchar' }], rows: [] }], 'select 1')).rejects.toThrow('different names')
    await expect(ask([column('int); drop table t' as 'date', '1')], 'select 1')).rejects.toThrow('is no type of a column')
  })
})

describe('its limits', () => {
  test('time', async () => {
    const one = closed({ mostMs: 800 })
    const from = performance.now()
    expect(await ask([column('number', '1')], 'select count(*) from range(1000000000) a(i), range(1000000) b(j) where (a.i * b.j) % 7 = 3', one)).toEqual({ ok: false, why: 'too_long' })
    expect(performance.now() - from).toBeLessThan(5_000)
  })
  test('memory, which is reached at the last step: it does not go to a disk, and another question at the same time notices nothing', async () => {
    const one = closed({ mostMemory: 400 * 1024 * 1024 })
    const rows = made_up(200_000)
    const [large, small] = await Promise.all([
      ask([{ name: 't', columns: [{ name: 'x', type: 'varchar' }, { name: 'y', type: 'varchar' }], rows: [rows] }], "select count(*) from (select distinct repeat(a.x || b.x, 20) from t a, t b where a.y = '1' limit 30000000)", one),
      ask([column('number', '1', '2')], 'select sum(x) from t', one),
    ])
    expect(large).toEqual({ ok: false, why: 'too_much' })
    expect(rowsOf(small)).toEqual([['3']])
  }, 30_000)
  test('the answer', async () => {
    expect(await ask([column('number', '1')], "select repeat('x', 1000) from range(900)", closed({ mostAnswerBytes: 500_000 }))).toEqual({ ok: false, why: 'too_much_answer' })
    expect(rowsOf(await ask([column('number', '1')], "select repeat('x', 1000) from range(400)", closed({ mostAnswerBytes: 500_000 })))).toHaveLength(400)
  })
  test('50 at the same time, each with rows of its own: nobody gets a row of somebody else', async () => {
    const all = await Promise.all(Array.from({ length: 50 }, (_, at) => ask([{ name: 't', columns: [{ name: 'org', type: 'varchar' }, { name: 'x', type: 'number' }], rows: [Array.from({ length: 200 }, (): Row => [`org-${at}`, String(at)])] }], 'select org, sum(x), count(*) from t group by org')))
    expect(all.map(rowsOf)).toEqual(Array.from({ length: 50 }, (_, at) => [[`org-${at}`, String(at * 200), '200']]))
  }, 30_000)
})

test('a mistake in a statement of ours is said in words, and a value is never in them', async () => {
  expect(await ask([column('varchar', 'a')], 'select x from t', shared, ['planted'])).toEqual({ ok: false, why: 'bad_statement', said: 'Can not bind to parameter number 1, statement only has 0 parameter' })
  const less = await ask([column('varchar', 'planted')], 'select x from t where x = $1')
  expect(less).toMatchObject({ ok: false, why: 'bad_statement' })
  expect(JSON.stringify(less)).not.toContain('planted')
})

describe('nothing stays', () => {
  test('a table of one question is not there for the next, and a name can come again', async () => {
    await ask([{ ...column('varchar', 'kept?'), name: 'left_behind' }], 'select x from left_behind')
    expect(await ask([column('varchar', 'b')], 'select x from left_behind')).toMatchObject({ ok: false, why: 'bad_statement' })
    expect(rowsOf(await ask([column('varchar', 'b')], 'select x from t'))).toEqual([['b']])
  })
  test('nobody holds the rows when the answer is there, and nothing is said on a log', async () => {
    const said = [spyOn(console, 'log'), spyOn(console, 'error'), spyOn(console, 'warn'), spyOn(process.stdout, 'write'), spyOn(process.stderr, 'write')]
    try {
      const held = await (async () => {
        const rows = [made_up(5_000)]
        rowsOf(await ask([{ name: 't', columns: [{ name: 'x', type: 'number' }, { name: 'y', type: 'number' }], rows }], 'select count(*) from t'))
        await ask([column('date', 'planted secret')], 'select x from t')
        return new WeakRef(rows)
      })()
      for (let at = 0; at < 50 && held.deref() !== undefined; at++) {
        await Bun.sleep(5)
        Bun.gc(true)
      }
      expect(held.deref()).toBeUndefined()
      expect(said.flatMap((one) => one.mock.calls)).toEqual([])
    } finally {
      for (const one of said) one.mockRestore()
    }
  })
  test('this machine can do it', async () => {
    expect(await shared.problem()).toBeNull()
  })
})
