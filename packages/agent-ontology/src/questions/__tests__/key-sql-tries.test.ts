/** Tries to write SQL through the rule of a key or the name of a column (rule C5 of docs/security/company-map.md, #2478). What the SQL does is tried against the databases in agent-runtime. */
import { expect, test } from 'bun:test'
import type { KeyReading } from '@nexgile/agent-spec/key-rules'
import type { SqlConnection } from '../../from-sql/connection.ts'
import type { AskedEngine, TableDescription } from '../../from-sql/describe.ts'
import { commonKeyQuestions } from '../../checks/common-keys.ts'
import { commonKeySql, type KeyEngine } from '../key-sql.ts'
import { QUESTION_SQL } from '../sql.ts'

const ENGINES = Object.keys(QUESTION_SQL) as AskedEngine[]
const ODD = [`' or 1=1 --`, `'; drop table accounts; --`, `"; drop table accounts; --`, '\\', `\\' or 1=1 --`, '`x`', '] or 1=1 --', '’ or 1=1 --', 'ʼ or 1=1 --', '/* x */', '$1', '$$', ':1', '?', '@p1', '%s', '\uFEFF$&']
const ruleWith = (text: string): KeyReading => ({ strip: text, strip_end: text, after: '-', before: '/', zeros: 10, join: text, values: [{ from: text, to: text }] })
const columns = [{ field: 'no', name: 'f.a', sort: { kind: 'text', type: 'varchar(20)' } }, { field: 'position', name: 'f.b', sort: { kind: 'integer', type: 'integer' } }] as const

test.each([...ENGINES, 'duckdb'] as KeyEngine[])('%s: no text of a rule stands in the SQL', (engine) => {
  const made = (text: string) => {
    const beside: string[] = []
    const sql = commonKeySql(engine, columns as never, ruleWith(text), (value) => { beside.push(value); return '¿' })
    return { sql, beside }
  }
  const plain = made('PLAIN')
  expect(plain.sql).not.toContain('PLAIN')
  expect(plain.beside.filter((value) => value === 'PLAIN').length).toBeGreaterThanOrEqual(5)
  for (const text of ODD) {
    const odd = made(text)
    expect([text, odd.sql]).toEqual([text, plain.sql])
    expect([text, odd.beside]).toEqual([text, plain.beside.map((value) => (value === 'PLAIN' ? text : value))])
  }
})

test.each(ENGINES)('%s: the name of a schema, a table or a column stays a name', async (engine) => {
  const askedWith = async (name: string) => {
    const asked: { sql: string; values: readonly unknown[] }[] = []
    const connection = { query: async (sql: string, values: readonly unknown[]) => { asked.push({ sql, values }); return [] } } as unknown as SqlConnection
    const table = { schema: name, name, columns: [{ name, kind: 'text', type: 'varchar(20)' }] } as unknown as TableDescription
    await commonKeyQuestions(connection, engine).have({ table, fields: [{ field: 'no', column: name }], reading: { zeros: 'none' } }, ['4711', ...ODD])
    return asked
  }
  const [plain] = await askedWith('PLAIN')
  const quoted = QUESTION_SQL[engine].quoted
  expect(plain!.sql.split(quoted('PLAIN')).join('')).not.toContain('PLAIN')
  for (const name of ODD) {
    const asked = await askedWith(name)
    // nothing but the names is another one, and each of them stands in its quotes
    expect([name, asked.map(({ sql }) => sql)]).toEqual([name, [plain!.sql.split(quoted('PLAIN')).join(quoted(name))]])
    const [sign, end] = [quoted('x')[0]!, quoted('x').at(-1)!]
    const inside = quoted(name).slice(1, -1)
    expect([name, quoted(name)[0], quoted(name).at(-1), inside.replaceAll(end + end, '').replaceAll(`\\${end}`, '').includes(end)]).toEqual([name, sign, end, false])
  }
  // and the keys stand beside the query
  expect(plain!.values).toEqual(expect.arrayContaining(['4711', ...ODD]))
})
