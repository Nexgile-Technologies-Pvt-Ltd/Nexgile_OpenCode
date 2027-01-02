/** The closed process as the engine: the same answers as DuckDB in this program, in the types of an answer, and no value of a row in what it refuses. */
import { expect, test } from 'bun:test'
import type { EngineTable } from '../engine.ts'
import { workOut } from '../work-out.ts'
import { ask, refusalOf, sessionOf, shownRows, whole } from './compare.ts'
import { asked, workOut as inThisProgram } from './duck.ts'
import { MadeUpApp } from './made-up-app.ts'
import { QUESTIONS } from './questions.ts'
import { company, inWordsOf } from './random-questions.ts'

const ZONE = 'Europe/Berlin'
const given = (sql: string, tables: EngineTable[] = [], limit = 10) => ({ sql, tables, limit, zone: ZONE, timeoutMs: 20_000 })
const open = new AbortController().signal
const TABLE: EngineTable = {
  name: 'nx_1',
  columns: [{ name: 'Name', type: 'VARCHAR COLLATE NOCASE' }, { name: 'Code', type: 'VARCHAR' }, { name: 'Amount', type: 'DECIMAL(18, 2)' }, { name: 'All', type: 'HUGEINT' }, { name: 'Rate', type: 'DOUBLE' }, { name: 'IsOpen', type: 'BOOLEAN' }, { name: 'Day', type: 'DATE' }, { name: 'Clock', type: 'TIME' }, { name: 'MadeAt', type: 'TIMESTAMPTZ' }, { name: 'Local', type: 'TIMESTAMP' }],
  rows: [['Müller', 'a', '0.10', '99999999999999999999', '0.1', 'true', '2026-07-01', '08:30:00', '2026-06-30T22:30:00.000+0000', '2026-07-01 08:30:00'], ['MÜLLER', 'A', '0.20', null, null, 'false', null, null, null, null]],
}

test('28 of 28 questions of this folder have the same answer in the closed process', async () => {
  const tables = company(3, 120)
  const connection = await whole(tables, ZONE, false)
  const wrong: string[] = []
  await Promise.all(QUESTIONS.map(async ([asks, sql]) => {
    const text = inWordsOf(sql, {})
    const { rows } = await asked(connection, text.replaceAll('current_date', "DATE '2026-12-31'").replaceAll('now()', "TIMESTAMPTZ '2026-12-31 20:00:00+00'"))
    const answer = await ask(sessionOf(new MadeUpApp(connection, tables, { ignoresCase: false }), { zone: ZONE, workOut }), text)
    if (JSON.stringify(shownRows(answer.rows, false, false)) !== JSON.stringify(shownRows(rows, false, false))) wrong.push(asks)
  }))
  expect(wrong).toEqual([])
}, 60_000)

test('each type comes back as what it is, a day begins by the clock of the connection, and "Müller" is "MÜLLER" where the system says so', async () => {
  for (const sql of ['select * from nx_1', `select count(distinct "Name") as n, count(distinct "Code") as m, sum("Amount") as s, sum("All") as a, cast(max("MadeAt") as date) as d, date_trunc('month', max("MadeAt")) as t from nx_1`, `select "Name", count(*) from nx_1 group by all order by 2`, 'select 1 as x, 2 as x']) {
    const ours = await workOut(given(sql, [TABLE]), open)
    expect(ours).toEqual(await inThisProgram(given(sql, [TABLE]), open))
  }
  expect(await workOut(given(`select cast("MadeAt" as date) as d from nx_1 order by 1 limit 1`, [TABLE]), open)).toEqual({ columns: [{ name: 'd', kind: 'date' }], rows: [['2026-07-01']], more: false })
  expect(await workOut(given('select * from range(20)'), open)).toMatchObject({ more: true, columns: [{ kind: 'integer' }] })
})

test('a mistake is told without a value of a row', async () => {
  const broken = { ...TABLE, rows: [['Secret name', 'a', 'secret amount', ...TABLE.rows[0]!.slice(3)]] }
  const said = async (sql: string, table = TABLE) => { const { kind, code, message } = await refusalOf(workOut(given(sql, [table]), open)); return [kind, code, message] }
  expect(await said('select * from nx_1', broken)).toEqual(['refused', 'bad_answer', 'A value of "Amount" is not what the description of the system says that it is.'])
  expect(await said('select "Colour" from nx_1')).toEqual(['refused', 'bad_query', expect.stringContaining('"Colour" not found')])
  expect(await said(`select cast("Name" as integer) from nx_1`)).toEqual(['refused', 'bad_query', expect.not.stringContaining('ller')])
  expect(await said(`select * from read_text('/etc/passwd')`)).toEqual(['refused', 'bad_query', expect.any(String)])
  const ends = AbortSignal.abort(new Error('nobody waits'))
  await expect(workOut(given('select 1'), ends)).rejects.toThrow('nobody waits')
})
