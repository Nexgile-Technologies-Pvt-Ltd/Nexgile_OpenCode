/** The last step of a question over several sources: who may ask it, what the map says about texts, keys that are made here, and what it says when it cannot. What it answers is held against a hand count and against PostgreSQL in the agent Runtime (`ontology-checks/__tests__/across.*`). */
import { describe, expect, test } from 'bun:test'
import { checkQuestion, type CheckedQuestion } from '@nexgile/agent-spec/asked'
import type { Expr } from '@nexgile/agent-spec/expr'
import type { Columns } from '@nexgile/agent-spec/meanings'
import { type ClosedFailure, type ClosedProcess, closedProcess, type MadeKey, type Part, putTogether, type Row, type Together, type TogetherResult } from '../index.ts'
import { partsOf, salesAndClients, STEPS_MAP, STEPS_TODAY } from '../../../bench/index.ts'
import { hasLongNumber } from '../sql.ts'

const world = salesAndClients(3, 60)
const step = (query: string): CheckedQuestion => {
  const found = checkQuestion(query, STEPS_MAP, { today: STEPS_TODAY, limit: 100 })
  if (!found.ok) throw new Error(found.problems[0]!.message)
  return found.question
}
const COUNT = step('select count(*) from sale')
const asker = { id: 'u-1', email: 'mia@acme.test' }
const free = { agents_may: ['show', 'group', 'join', 'add_up'] }
const text = { type: 'string', ...free }
const amount = { type: 'string', format: 'decimal', ...free }
/** Sales and clients with these rows alone. */
const two = (sale: Array<[buyer: string | null, amount: string | null]>, client: Array<[no: string | null, name: string | null]>, change: Partial<Part> = {}): Part[] => [
  { id: 'sale', name: 'the sales of the ERP', fields: { buyer: text, amount } as unknown as Columns, zone: 'UTC', seen: null, rows: [sale], ...change },
  { id: 'client', name: 'the clients of the CRM', fields: { no: text, name: text } as unknown as Columns, zone: 'UTC', seen: null, rows: [client] },
]
const lines = (answer: TogetherResult, at = 0): Array<Array<string | null>> => {
  if (!answer.ok) throw new Error(`${answer.why}: ${answer.message}`)
  return answer.answers[at]!.rows
}

describe('who asks', () => {
  const ask = (change: object): Promise<TogetherResult> => putTogether({ parts: partsOf(world), asks: [COUNT], asker, ...change } as unknown as Together)
  test('is never left out: a call without it is refused, and so is a part without its rows for this person', async () => {
    for (const nobody of [undefined, null, {}, { email: 'mia@acme.test' }, { id: '', email: null }]) expect(await ask({ asker: nobody })).toEqual({ ok: false, why: 'nobody', message: 'Nobody knows who asks this question, so it has no answer. Sign in again, and ask once more.' })
    const [sale, client] = partsOf(world) as [Part, Part]
    const { seen: _, ...without } = client
    expect(await ask({ parts: [sale, without] })).toMatchObject({ ok: false, why: 'no_rights', part: 'client', message: 'Nobody knows which rows of the clients of the CRM the one who asks may see, so the question has no answer. Ask whoever looks after the map to check this source.' })
    expect(lines(await ask({}))).toEqual([['60']])
  })
  test('the rows that this person may not see are in no number, and not in the part behind the link either', async () => {
    const mine = { kind: 'compare', op: '==', left: { kind: 'reference', reference: { root: 'row', path: ['name'] }, from: 0, to: 0 }, right: { kind: 'reference', reference: { root: 'person', field: 'email' }, from: 0, to: 0 }, from: 0, to: 0 } as unknown as Expr
    const [sale, client] = two([['1', '10'], ['2', '20'], ['3', '40']], [['1', 'mia@acme.test'], ['2', 'eddie@acme.test'], ['3', 'MIA@acme.test']]) as [Part, Part]
    const asks = [step('select sum(s.amount) from sale s join client c on s.buyer = c.no'), step('select s.buyer, c.name from sale s left join client c on s.buyer = c.no order by 1')]
    const answer = await putTogether({ parts: [sale, { ...client, seen: mine }], asks, asker })
    expect([lines(answer), lines(answer, 1)]).toEqual([[['50']], [['1', 'mia@acme.test'], ['2', null], ['3', 'MIA@acme.test']]])
    expect(await putTogether({ parts: [sale, { ...client, seen: mine }], asks, asker: { id: 'u-2', email: null } })).toEqual({ ok: false, why: 'not_possible', message: 'Nobody knows the email address of the person who asks.' })
  })
})

describe('what the map says about texts', () => {
  const sale: Array<[string | null, string | null]> = [['AC-1', '1'], ['ac-1', '2'], ['Äpfel', '4'], ['äpfel', '8'], ['Zebra', '16'], ['Birne', '32'], [null, '64'], ['', '128']]
  const client: Array<[string | null, string | null]> = [['ac-1', 'a'], ['ÄPFEL', 'b'], [null, 'c'], ['', 'd']]
  const groups = step('select buyer, sum(amount) from sale group by 1 order by 1')
  const joined = step('select s.buyer, c.name from sale s join client c on s.buyer = c.no order by 1, 2')
  const ask = (letters?: Together['letters']) => putTogether({ parts: two(sale, client), asks: [groups, joined, step("select sum(amount) from sale where buyer = 'Ac-1'")], asker, ...(letters && { letters }) })
  test('without a word, each sign counts, and what has no key has no partner', async () => {
    const answer = await ask()
    expect(lines(answer)).toEqual([['AC-1', '1'], ['Birne', '32'], ['Zebra', '16'], ['ac-1', '2'], ['Äpfel', '4'], ['äpfel', '8'], [null, '192']])
    // a blank key is the same as a blank key, as in every database
    expect(lines(answer, 1)).toEqual([['ac-1', 'a'], [null, 'd']])
    expect(lines(answer, 2)).toEqual([['0']])
  })
  test('in the order of a language', async () => {
    const answer = await ask({ order: 'de', capitals: 'apart' })
    expect(lines(answer).map(([key]) => key)).toEqual(['ac-1', 'AC-1', 'äpfel', 'Äpfel', 'Birne', 'Zebra', null])
    expect(await ask({ order: 'xx', capitals: 'apart' })).toEqual({ ok: false, why: 'not_possible', message: 'This program does not know the order of letters of "xx". Choose another one in the map.' })
    await expect(ask({ order: 'de; drop table t', capitals: 'apart' })).rejects.toThrow('no language')
  })
  test('where capitals do not count, a key finds its partner and its group', async () => {
    const answer = await ask({ order: null, capitals: 'same' })
    expect(lines(answer).map(([key, sum]) => [key?.toLowerCase(), sum])).toEqual([['ac-1', '3'], ['birne', '32'], ['zebra', '16'], ['äpfel', '12'], [undefined, '192']])
    expect(lines(answer, 1).map(([key, name]) => [key?.toLowerCase(), name])).toEqual([['ac-1', 'a'], ['ac-1', 'a'], ['äpfel', 'b'], ['äpfel', 'b'], [undefined, 'd']])
    expect(lines(answer, 2)).toEqual([['3']])
  })
})

describe('a key that is made here', () => {
  const rule: MadeKey = { field: 'key', of: ['buyer'], rule: { strip: 'C-', zeros: 'none', values: [{ from: "old'1", to: '1' }, { from: 'D-1', to: 'nobody' }] } }
  const part = (keys: MadeKey[], fields: object = { buyer: text, key: text, amount }): Part[] => {
    const [sale, client] = two([['C-0001', '1'], ['C-2', '2'], ["old'1", '4'], ['D-1', '8'], [null, '16']], [['1', 'one'], ['2', 'two'], [null, 'nobody']]) as [Part, Part]
    return [{ ...sale, fields: fields as unknown as Columns, keys }, client]
  }
  const pairs: CheckedQuestion = { ...step('select c.name, sum(s.amount) from sale s left join client c on s.buyer = c.no group by 1 order by 1') }
  const byKey: CheckedQuestion = { ...pairs, tables: pairs.tables.map((table) => (table.on === null ? table : { ...table, on: { ...table.on, pairs: table.on.pairs.map(([own, other]) => [own.replace('.buyer', '.key'), other.replace('.buyer', '.key')] as const) } })) }
  test('brings two sources together that write their numbers in two ways, and what has no key has no partner', async () => {
    expect(lines(await putTogether({ parts: part([rule]), asks: [byKey], asker }))).toEqual([['one', '5'], ['two', '2'], [null, '24']])
  })
  test('of a number and a day too, and a row without one of them has none', async () => {
    const [sale, client] = two([['2027-01-31', '1.50'], ['2027-02-01', '2'], [null, '4']], [['2027-01-31|1.5', 'one'], ['2027-02-01|2', 'two']]) as [Part, Part]
    const parts = [{ ...sale, fields: { buyer: { type: 'string', format: 'date' }, key: text, amount } as unknown as Columns, keys: [{ field: 'key', of: ['buyer', 'amount'], rule: { join: '|' } }] }, client]
    expect(lines(await putTogether({ parts, asks: [byKey], asker }))).toEqual([['one', '1.5'], ['two', '2'], [null, '4']])
  })
  test('is made of fields that its rows have, and is a text', async () => {
    for (const of of [['nothing'], ['key'], ['buyer', 'nothing'], ['constructor']]) await expect(putTogether({ parts: part([{ ...rule, of }]), asks: [byKey], asker })).rejects.toThrow('which is no text, no number and no day of its rows')
    await expect(putTogether({ parts: part([{ ...rule, of: [] }]), asks: [byKey], asker })).rejects.toThrow('at least one column')
    await expect(putTogether({ parts: part([{ ...rule, field: 'other' }]), asks: [byKey], asker })).rejects.toThrow('no field of it that holds a text')
    await expect(putTogether({ parts: part([rule], { buyer: text, key: amount, amount }), asks: [byKey], asker })).rejects.toThrow('no field of it that holds a text')
  })
})

describe('what it says when there is no answer', () => {
  const failing = (failure: ClosedFailure): ClosedProcess['ask'] => async (question) => {
    if (typeof question.statements === 'function') question.statements(question.tables.map(() => ({ rows: 0, digits: [] })))
    return failure
  }
  test('each reason has a sentence of its own, with what to do, and no word of a program', async () => {
    const said: string[] = []
    for (const why of ['too_many_rows', 'too_much', 'too_long', 'too_much_answer', 'no_room', 'stopped', 'broken', 'numbers'] as const) {
      const answer = await putTogether({ parts: partsOf(world), asks: [COUNT], asker }, { ask: failing({ ok: false, why }) })
      expect(answer).toMatchObject({ ok: false, why })
      said.push(answer.ok ? '' : answer.message)
    }
    expect(new Set(said).size).toBe(said.length)
    for (const one of said) expect(one).toMatch(/^[A-Z][^{}"]+\. ?(?:Ask|Write)[^{}]+\.$|^Nothing was put together.*Ask again in a moment\.$/)
    expect(said.join(' ')).not.toMatch(/DuckDB|SQL|process|kill|RSS|null/i)
  })
  test('a value that is not what the entry says: the field as people call it, and never the value', async () => {
    const fields = { buyer: text, amount, day: { type: 'string', format: 'date', ...free }, done: { type: 'boolean', ...free }, pieces: { type: 'integer', ...free } } as unknown as Columns
    const row: Row = ['1', '2.50', '2027-01-01', 'true', '3']
    for (const [at, field, what] of [[1, 'amount', 'a number'], [2, 'day', 'a day'], [3, 'done', 'yes or no'], [4, 'pieces', 'a number']] as const) {
      const sale: Part = { ...two([], [])[0]!, fields, rows: [[row, row.with(at, 'secret')]] }
      expect(await putTogether({ parts: [sale], asks: [COUNT], asker })).toEqual({ ok: false, why: 'broken_table', part: 'sale', message: `"${field}" of the sales of the ERP holds something that is not what its entry says: ${what}. Correct the entry, or the value in the source.` })
    }
  })
  test('a field with several values, a number that is too long in the question, and a division in a division in a division', async () => {
    const [sale] = two([['1', '1']], []) as [Part]
    expect(await putTogether({ parts: [{ ...sale, fields: { ...sale.fields, tags: { type: 'array', items: { type: 'string' } } } as unknown as Columns, rows: [[['1', '1', '[]']]] }], asks: [COUNT], asker })).toMatchObject({ ok: false, why: 'not_possible', part: 'sale' })
    expect(await putTogether({ parts: [sale], asks: [JSON.parse(JSON.stringify(step('select count(*) from sale where amount > 4711')).replaceAll('4711', `${'9'.repeat(25)}.${'9'.repeat(25)}`)) as CheckedQuestion], asker })).toMatchObject({ ok: false, why: 'numbers' })
    const deep = (times: number): CheckedQuestion => step(`select count(*) from sale where amount${' / 3'.repeat(times)} > 0`)
    expect(lines(await putTogether({ parts: [sale], asks: [deep(3)], asker }))).toEqual([['1']])
    expect(await putTogether({ parts: [sale], asks: [deep(40)], asker })).toEqual({ ok: false, why: 'not_possible', message: 'This question divides too often in one number. Ask for its parts alone.' })
  })
  test('a source that fails ends the question with its own error, and a page that is closed ends it too', async () => {
    const breaks = (async function* (): AsyncGenerator<Row[]> { yield [['1', '2']]; throw new Error('the ERP hung up') })()
    await expect(putTogether({ parts: two([], [], { rows: breaks }), asks: [COUNT], asker })).rejects.toThrow('the ERP hung up')
    await expect(putTogether({ parts: partsOf(world), asks: [COUNT], asker }, { signal: AbortSignal.abort(new Error('closed')) })).rejects.toThrow('closed')
  })
  test('a mistake of ours is an error and no sentence for people', async () => {
    const parts = partsOf(world)
    await expect(putTogether({ parts: [parts[0]!, parts[0]!], asks: [COUNT], asker })).rejects.toThrow('the same id')
    await expect(putTogether({ parts: [parts[1]!], asks: [COUNT], asker })).rejects.toThrow('no part has its rows')
    await expect(putTogether({ parts, asks: [{ ...COUNT, tables: [{ ...COUNT.tables[0]!, as: 't0; drop' }] }], asker })).rejects.toThrow('short name')
    await expect(putTogether({ parts, asks: [COUNT], asker }, { ask: failing({ ok: false, why: 'bad_statement', said: 'Parser Error' }) })).rejects.toThrow('does not take the last step')
  })
})

describe('numbers', () => {
  test('one of the question with too many digits is found, and digits between quotes are none: days and the texts by which working days are counted', () => {
    const long = '9'.repeat(39)
    for (const sql of [`select ${long}`, `select x from t where x > '2027-01-04' and x < ${long}`, `select '${long}' || ${long}`, `select 1${'0'.repeat(30)}.${'0'.repeat(9)}`]) expect([sql, hasLongNumber(sql)]).toEqual([sql, true])
    for (const sql of [`select '${long}'`, `select substr('${long}${long}', x, 3) from t`, `select ${'9'.repeat(38)}`, `select "${long}" from t`, `select 'it''s ${long}'`]) expect([sql, hasLongNumber(sql)]).toEqual([sql, false])
  })
  const one = closedProcess({ ready: 0 })
  const sum = async (sql: string): Promise<string | null | undefined> => {
    const answer = await one.ask({ tables: [], statements: [{ sql: `select (${sql})::varchar`, limit: 1 }] })
    return answer.ok ? answer.answers[0]!.rows[0]![0] : answer.why
  }
  test('0.1 and 0.2 are 0.3, money keeps four digits, and a number with 38 digits keeps them all', async () => {
    const wide = '12345678901234567890123456789012.345678'
    const answer = await putTogether({ parts: two([['a', '0.1'], ['a', '0.2'], ['b', '19.9999'], ['b', '0.0001'], ['c', wide]], []), asks: [step('select buyer, sum(amount), max(amount) from sale group by 1'), step("select count(*) from sale where amount = 0.3 or amount = 19.9999")], asker })
    expect(lines(answer)).toEqual([['a', '0.3', '0.2'], ['b', '20', '19.9999'], ['c', wide, wide]])
    expect(lines(answer, 1)).toEqual([['1']])
  })
  test('an average, and a number divided by a number, keep what is behind the point', async () => {
    const answer = await putTogether({ parts: two([['a', '1'], ['a', '2'], ['b', '10'], ['b', '4'], ['c', '300000000000000.03'], ['c', '0'], ['c', '5'], ['c', '-5']], []), asks: [step('select buyer, avg(amount), max(amount) / 4, count(*) / 8 from sale group by 1'), step('select buyer from sale group by 1 having avg(amount) > 75000000000000.0074')], asker })
    expect(lines(answer)).toEqual([['a', '1.5', '0.5', '0.25'], ['b', '7', '2.5', '0.25'], ['c', '75000000000000.0075', '75000000000000.0075', '0.5']])
    // this one is worked out in the closed process, and a double number has no place for its last digits
    expect(lines(answer, 1)).toEqual([['c']])
  })
  test('a division is exact to 15 digits behind the point, rounds the last one, and gives nothing in place of a wrong one', async () => {
    const cases: Array<[string, string, string | null]> = [['1', '3', '0.333333333333333'], ['2', '3', '0.666666666666667'], ['-2', '3', '-0.666666666666667'], ['2', '-3', '-0.666666666666667'], ['10', '4', '2.500000000000000'], ['0', '7', '0.000000000000000'], ['1', '0', null], ['0.000000000000001', '2', '0.000000000000001'], ['12345678901234.56', '0.1', '123456789012345.600000000000000'], ['99999999999999999999.5', '99999999999999999999.7', '1.000000000000000'], ['999999999999999.5', '1', '999999999999999.500000000000000'], ['1234567890123456.5', '1.001', 'numbers'], ['1e0', '3', '0.333333333333333']]
    for (const [over, under, wanted] of cases) expect([over, under, await sum(`quotient(${over}, ${under})`)]).toEqual([over, under, wanted])
    // each of them starts a closed process of its own
  }, 60_000)
  test('two amounts above a hundred million are divided too', async () => {
    const cases = [['123456789012.34', '98765432109.87', '1.249999988609400'], ['5000000000', '9000000000000', '0.000555555555556'], ['-999999999999999.99', '7777777777777.77', '-128.571428571428699']]
    const rows = cases.map(([over, under]) => [over!, under!])
    const answer = await one.ask({ tables: [{ name: 't', columns: [{ name: 'x', type: 'number' }, { name: 'y', type: 'number' }], rows: [rows] }], statements: [{ sql: 'select quotient(x, y)::varchar from t', limit: 9 }] })
    expect(answer.ok && answer.answers[0]!.rows.flat()).toEqual(cases.map(([, , wanted]) => wanted!))
  })
  test('against fractions, for 400 divisions by chance', async () => {
    const pairs = Array.from({ length: 400 }, (_, at): [bigint, bigint] => [BigInt((at * 7_919_317) % 1_000_003) * (at % 2 === 0 ? 1n : -1n) * 10n ** BigInt(at % 9), BigInt((at * 104_729) % 99_991) + 1n])
    const answer = await one.ask({ tables: [{ name: 't', columns: [{ name: 'x', type: 'number' }, { name: 'y', type: 'number' }], rows: [pairs.map(([x, y]) => [String(x), String(y)])] }], statements: [{ sql: 'select quotient(x, y)::varchar from t', limit: 400 }] })
    const rounded = ([x, y]: [bigint, bigint]): string => {
      const all = ((x < 0n ? -x : x) * 10n ** 16n) / y
      const last = (all + 5n) / 10n
      const digits = String(last).padStart(16, '0')
      return `${x < 0n && last > 0n ? '-' : ''}${digits.slice(0, -15)}.${digits.slice(-15)}`
    }
    expect(answer.ok && answer.answers[0]!.rows.flat()).toEqual(pairs.map(rounded))
  })
})

test('what it used is said for each part, and no row of it', async () => {
  const answer = await putTogether({ parts: partsOf(world), asks: [COUNT, step('select count(*) from sale s join client c on s.buyer = c.no')], asker })
  expect(answer.ok && answer.used.rows).toEqual({ sale: 60, client: 16 })
  expect(answer.ok && Object.keys(answer.used).sort()).toEqual(['bytes', 'memoryBytes', 'ms', 'rows', 'twice'])
})
