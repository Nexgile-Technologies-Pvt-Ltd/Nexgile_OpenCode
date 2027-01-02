/** From a call of a package to a question, and from there to the SQL of PostgreSQL. */
import { describe, expect, test } from 'bun:test'
import type { JsonObject } from '../../../contracts/index.ts'
import { notesAbout } from '../connector.ts'
import type { Condition, Question } from '../driver.ts'
import { SqlFailure } from '../failure.ts'
import { postgresText } from '../postgres.ts'
import { operationOf, questionOf, secondsInWords, tableParts } from '../question.ts'
import { SqlSettingsSchema, personSettingOf, settingsProblem } from '../settings.ts'
import { ATTACKS } from './attacks.ts'

const TABLE: JsonObject = { table: 'sales.orders', columns: { id: 'order_no', total: 'amount' }, where: [{ column: 'order_no', is: 'equals', value: '${input.id}' }], limit: 5 }
const make = (operation: JsonObject, input: JsonObject = {}, forPerson: string | null = null) => questionOf(operationOf(operation), { input, forPerson })
const codeOf = (work: () => unknown): string => {
  try {
    work()
    return 'ok'
  } catch (error) {
    if (error instanceof SqlFailure) return error.code
    throw error
  }
}
const sql = (operation: JsonObject, input: JsonObject = {}, forPerson: string | null = null) => {
  const { question, limit } = make(operation, input, forPerson)
  return postgresText(question, limit)
}

describe('a table', () => {
  test('becomes one query, with every value beside it', () => {
    expect(sql(TABLE, { id: 'A-1' })).toEqual({ text: 'select "order_no" as "id", "amount" as "total" from "sales"."orders" where "order_no" = $1 limit 6', values: ['A-1'] })
  })

  test('each comparison', () => {
    const where = (condition: Condition) => {
      const { text, values } = postgresText({ kind: 'table', table: ['t'], columns: [['a', 'a']], where: [condition], order: [] }, 1)
      return [/ where (.*) limit 2$/.exec(text)![1]!, ...values]
    }
    expect(where({ column: 'a', is: 'equals', value: 5 })).toEqual(['"a" = $1', '5'])
    expect(where({ column: 'a', is: 'not_equals', value: true })).toEqual(['"a" is distinct from $1', 'true'])
    expect(where({ column: 'a', is: 'less', value: '1' })).toEqual(['"a" < $1', '1'])
    expect(where({ column: 'a', is: 'at_most', value: '1' })).toEqual(['"a" <= $1', '1'])
    expect(where({ column: 'a', is: 'more', value: '1' })).toEqual(['"a" > $1', '1'])
    expect(where({ column: 'a', is: 'at_least', value: '1' })).toEqual(['"a" >= $1', '1'])
    expect(where({ column: 'a', is: 'begins_with', value: '50%_\\' })).toEqual(['"a"::text like $1', '50\\%\\_\\\\%'])
    expect(where({ column: 'a', is: 'one_of', values: ['x', 'a"b\\c', 7, false] })).toEqual(['"a" = any($1)', '{"x","a\\"b\\\\c","7","false"}'])
    expect(where({ column: 'a', is: 'one_of', values: [] })).toEqual(['"a" = any($1)', '{}'])
    expect(where({ column: 'a', is: 'is_empty' })).toEqual([`("a" is null or "a"::text = '')`])
    expect(where({ column: 'a', is: 'is_not_empty' })).toEqual([`("a" is not null and "a"::text <> '')`])
  })

  test('its order, and names with quotes', () => {
    expect(sql({ table: 'a."b.c"."d""e"', columns: { id: 'x"y' }, order: [{ column: 'x"y', direction: 'up' }, { column: 'n', direction: 'down' }], limit: 1 }).text).toBe(
      'select "x""y" as "id" from "a"."b.c"."d""e" order by "d""e"."x""y" asc nulls last, "d""e"."n" desc nulls last limit 2',
    )
    // a condition has left out the empty ones, and then an index of the table has this order
    const order = [{ column: 'at', direction: 'down' }]
    expect(sql({ table: 't', columns: { id: 'id' }, where: [{ column: 'at', is: 'less', value: '2027-01-01' }], order, limit: 1 }).text).toBe('select "id" as "id" from "t" where "at" < $1 order by "t"."at" desc limit 2')
    expect(sql({ table: 't', columns: { id: 'id' }, where: [{ column: 'at', is: 'not_equals', value: '2027-01-01' }], order, limit: 1 }).text).toEndWith('"at" desc nulls last limit 2')
  })

  test('no attack becomes a part of the text', () => {
    const { text } = sql(TABLE, { id: 'plain' })
    for (const id of ATTACKS) expect(sql(TABLE, { id })).toEqual({ text, values: [id] })
  })

  test('the parts of its name', () => {
    expect(tableParts('orders')).toEqual(['orders'])
    expect(tableParts('Größen Tabelle.KUNNR')).toEqual(['Größen Tabelle', 'KUNNR'])
    expect(tableParts('"a.b"."c""d".e')).toEqual(['a.b', 'c"d', 'e'])
    for (const name of ['', '.', 'a.', '.a', 'a..b', '"a', 'a"b', '"a"b', '""', 'a.b.c.d']) expect({ name, code: codeOf(() => tableParts(name)) }).toEqual({ name, code: 'no_table' })
  })
})

describe('a query', () => {
  const QUERY: JsonObject = { query: "select a from t where a = :a or b = :b or c = :a and d = ':b' -- :c", limit: 5 }

  test('keeps its text, and a parameter that stands there twice is one value', () => {
    expect(sql(QUERY, { a: 1, b: ['x', 'y'], c: 'not used' })).toEqual({ text: "select a from t where a = $1 or b = $2 or c = $1 and d = ':b' -- :c", values: ['1', '{"x","y"}'] })
  })

  test('a missing value is empty', () => {
    expect(sql(QUERY, { b: null }).values).toEqual([null, null])
  })

  test('no attack becomes a part of the text', () => {
    const { text } = sql(QUERY, { a: 'plain', b: 'plain' })
    for (const a of ATTACKS) expect(sql(QUERY, { a, b: a })).toEqual({ text, values: [a, a] })
  })

  test('a value that is no single value and no list of them', () => {
    for (const a of [{ x: 1 }, [[1]], [null], [{ x: 1 }], 'a\0b', '\ud800', Number.NaN] as unknown[]) expect(codeOf(() => make(QUERY, { a } as JsonObject))).toBe('bad_input')
  })
})

describe('the person', () => {
  const mia = 'mia@acme.test'
  test('a column of the person is a condition that nobody can leave out', () => {
    expect(sql({ ...TABLE, person: { column: 'owner' } }, { id: 'A-1' }, mia)).toEqual({ text: 'select "order_no" as "id", "amount" as "total" from "sales"."orders" where "order_no" = $1 and "owner" = $2 limit 6', values: ['A-1', mia] })
  })

  test('is given to the database for its rules about rows', () => {
    expect(make({ ...TABLE, person: 'row_rules' }, { id: 'A-1' }, mia).person).toEqual({ id: mia, hasRowRules: true })
    expect(make({ ...TABLE, person: { column: 'owner' } }, { id: 'A-1' }, mia).person).toEqual({ id: mia, hasRowRules: false })
    expect(make(TABLE, { id: 'A-1' }).person).toBeNull()
  })

  test('is never an input, and is never guessed', () => {
    const query: JsonObject = { query: 'select a from t where owner = :for_person', person: 'in_query', limit: 1 }
    expect(sql(query, {}, mia).values).toEqual([mia])
    expect(codeOf(() => make(query, { for_person: 'ben@acme.test' }, mia))).toBe('bad_input')
    expect(codeOf(() => make(query))).toBe('no_person')
    expect(codeOf(() => make({ ...TABLE, person: 'row_rules' }, { id: 'A-1' }))).toBe('no_person')
    expect(codeOf(() => make(TABLE, { id: 'A-1' }, mia))).toBe('no_person_rule')
  })
})

test('what is no operation of this connector is a mistake of our code', () => {
  for (const operation of [{}, { method: 'GET', path: '/a' }, { query: 'delete from a', limit: 1 }, { query: 'select 1; select 2', limit: 1 }, { table: 'a', columns: {}, limit: 1 }, { query: 'select 1' }, { ...TABLE, extra: 1 }, { ...TABLE, limit: 0 }] as JsonObject[]) {
    expect(() => operationOf(operation)).toThrow(TypeError)
  }
})

test('what a reader has to know about where the rows come from', () => {
  const table = operationOf(TABLE)
  const behind = operationOf({ ...TABLE, behind: '10m', order: [{ column: 'order_no', direction: 'up' }] })
  expect(notesAbout(table, { behindSeconds: null, more: false })).toEqual([])
  expect(notesAbout(table, { behindSeconds: null, more: true })).toEqual(['There are more rows than the 5 that are asked for. The read names no order, so these are any of them.'])
  expect(notesAbout(table, { behindSeconds: null, more: false, hides: { rows: false, values: false } })).toEqual([])
  expect(notesAbout(table, { behindSeconds: null, more: false, hides: { rows: true, values: true } })).toEqual([expect.stringMatching(/^The database has rules for rows,/), expect.stringMatching(/^The database hides a value from this connection \(a mask\)/)])
  expect(notesAbout(behind, { behindSeconds: null, more: true })).toEqual(['The database is a copy, and what stands in it can be 10 minutes old.'])
  expect(notesAbout(behind, { behindSeconds: 0, more: false })).toEqual(['The database is a copy and is not behind.'])
  expect(notesAbout(behind, { behindSeconds: 600, more: false })).toEqual(['The database is a copy and can be 10 minutes behind.'])
  expect(notesAbout(behind, { behindSeconds: 'unknown', more: false })).toEqual(['The database is a copy and cannot tell how far it is behind.', 'The database is a copy, and what stands in it can be 10 minutes old.'])
  expect([1, 59, 60, 3_600, 5_400, 86_400, 200_000].map(secondsInWords)).toEqual(['1 second', '59 seconds', '1 minute', '1 hour', '2 hours', '1 day', '2 days'])
})

describe('the settings of a connection', () => {
  const settings = { system: 'postgresql', host: 'db.acme.test', database: 'sales', user: 'agent_reader' }
  test('are right, or a person reads what to repair', () => {
    expect(settingsProblem(settings)).toBeNull()
    expect(settingsProblem({ ...settings, tls: 'off', person_setting: 'app.person', time_zone: 'Europe/Berlin', port: 5433, at_once: 3 })).toBeNull()
    expect(settingsProblem({ ...settings, system: 'sqlserver', person_setting: 'person' })).toBeNull()
    for (const [name, value, said] of [
      ['host', 'postgres://db.acme.test', 'Write only the name'],
      ['host', 'db.acme.test/sales', 'Write only the name'],
      ['port', 70_000, 'port'],
      ['person_setting', 'person', 'has a point in it'],
      ['person_setting', "a.b'; select 1", 'Write a name'],
      ['time_zone', 'Berlin', 'time zone database'],
      ['ca', 'MIIB', 'ca'],
      ['tls', 'no', 'tls'],
      ['user', 'a\nb', 'Write one line'],
    ] as const) expect(settingsProblem({ ...settings, [name]: value })).toContain(said)
  })

  test('a password has no place in them, and its value is not said', () => {
    const said = settingsProblem({ ...settings, password: 'a-secret-4711' })!
    expect(said).toContain('password')
    expect(said).not.toContain('4711')
  })

  test('the name under which the database gets the person', () => {
    expect(personSettingOf(SqlSettingsSchema.parse(settings))).toBe('nexgile.person')
    expect(personSettingOf(SqlSettingsSchema.parse({ ...settings, person_setting: 'app.person' }))).toBe('app.person')
  })
})

test('the question holds no text of a value in its parts', () => {
  const { question } = make({ query: 'select a from t where a = :a', limit: 1 }, { a: 'x' })
  expect((question as Extract<Question, { kind: 'query' }>).parts).toEqual(['select a from t where a = ', { parameter: 'a' }])
})
