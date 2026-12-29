import { describe, expect, test } from 'bun:test'
import type { SQL } from 'bun'
import * as index from '../index.ts'
import { DbStatementTimeoutError, DbUnavailableError } from '../errors.ts'
import { createFragmentTag, createSqlTag, isTemplateStrings, QUERY_NAME } from '../sql-tag.ts'

/** A stand-in for Bun's SQL: records what it is called with. */
function fakeRaw(result: unknown = [{ x: 1 }]) {
  const calls: unknown[][] = []
  const raw = ((...args: unknown[]) => {
    calls.push(args)
    if (isTemplateStrings(args[0])) return result instanceof Error ? Promise.reject(result) : Promise.resolve(result)
    return { helper: args }
  }) as unknown as SQL
  return { raw, calls }
}

describe('createSqlTag', () => {
  test('a tagged template reaches the client with its values as separate parameters', async () => {
    const { raw, calls } = fakeRaw()
    const sql = createSqlTag(raw, 'test.query')
    const evil = "x'; drop table organizations; --"
    const rows = await sql`select * from organizations where slug = ${evil} and n = ${42}`
    expect(rows).toEqual([{ x: 1 }])
    const [strings, ...values] = calls[0]!
    expect([...(strings as string[])]).toEqual(['select * from organizations where slug = ', ' and n = ', ''])
    expect(values).toEqual([evil, 42])
  })

  test('SQL text as a string is refused (no concatenation path exists)', () => {
    const { raw, calls } = fakeRaw()
    const sql = createSqlTag(raw, 'test.query') as unknown as (s: unknown, ...v: unknown[]) => unknown
    expect(() => sql('select 1')).toThrow('db: SQL text is not accepted; write the query as a tagged template')
    expect(() => sql(new String('select 1'))).toThrow('SQL text is not accepted')
    expect(() => sql(`select * from t where id = ${"'1'"}`)).toThrow('SQL text is not accepted')
    expect(calls).toHaveLength(0)
  })

  test('a hand-built strings array is not taken for a template', () => {
    const { raw, calls } = fakeRaw()
    const sql = createSqlTag(raw, 'test.query') as unknown as (s: unknown, ...v: unknown[]) => unknown
    const forged = Object.assign(['select * from t where a = ', ''], { raw: ['select * from t where a = ', ''] })
    // not frozen, so it is read as the helper form (an object), never as SQL text
    expect(isTemplateStrings(forged)).toBe(false)
    sql(forged, 'a')
    expect(isTemplateStrings(calls[0]![0])).toBe(false)
  })

  test('a frozen array without raw strings is not a template either', () => {
    expect(isTemplateStrings(Object.freeze(['select 1']))).toBe(false)
    expect(isTemplateStrings(Object.freeze(Object.assign(['select 1'], { raw: Object.freeze(['select 1']) })))).toBe(true)
  })

  test.each([[1], [true], [null], [undefined], [Symbol('s')]])('%p is refused', (value) => {
    const { raw } = fakeRaw()
    const sql = createSqlTag(raw, 'test.query') as unknown as (s: unknown, ...v: unknown[]) => unknown
    expect(() => sql(value)).toThrow('db: the helper form takes an object, an array of rows or a list')
  })

  test('the helper form passes through with string column names only', () => {
    const { raw, calls } = fakeRaw()
    const sql = createSqlTag(raw, 'test.query')
    const fragment = sql({ name: 'a' }, 'name')
    expect(fragment).toEqual({ helper: [{ name: 'a' }, 'name'] } as never)
    expect(calls).toHaveLength(1)
    expect(() => (sql as unknown as (h: object, ...c: unknown[]) => unknown)({ name: 'a' }, 1)).toThrow('column names must be strings')
  })

  test('half of an emoji becomes U+FFFD in every parameter, and nothing else is touched', () => {
    const { raw, calls } = fakeRaw()
    const sql = createSqlTag(raw, 'test.query')
    const half = '👍👍'.slice(0, 3)
    const [day, bytes, helper] = [new Date(0), new Uint8Array([1]), Object.assign(Object.create({ kept: true }) as object, { half })]
    void sql`select ${half}, ${{ v: [half, { [half]: half, day, n: 1, no: null }] }}, ${day}, ${bytes}, ${helper}`
    const [, text, json, ...others] = calls[0]!
    expect(text).toBe('👍\ufffd')
    expect(json).toEqual({ v: ['👍\ufffd', { '👍\ufffd': '👍\ufffd', day, n: 1, no: null }] })
    expect(others).toEqual([day, bytes, helper])
    for (const [i, other] of [day, bytes, helper].entries()) expect(others[i]).toBe(other)
    // rows of an insert, and the values of a fragment
    sql([{ name: half }], 'name')
    expect(calls[1]).toEqual([[{ name: '👍\ufffd' }], 'name'])
    void createFragmentTag(raw)`x = ${{ half }}`
    expect(calls[2]![1]).toEqual({ half: '👍\ufffd' })
    // what is whole is passed on as it is, not as a copy
    const list = [{ name: '👍' }]
    sql(list, 'name')
    expect(calls[3]![0]).toBe(list)
  })

  test('half of an emoji becomes U+FFFD in a JSON text too, where the query casts it to jsonb, and nowhere else', () => {
    const calls: unknown[][] = []
    const raw = ((...args: unknown[]) => (calls.push(args), Promise.resolve([]))) as never
    const sql = createSqlTag(raw, 'x')
    const cut = JSON.stringify(['👍👍'.slice(0, 3), 'a\\ud83d', '👍', 'é'])
    expect(cut).toContain('\\ud83d')
    void sql`select ${cut}::text::jsonb, ${cut}::jsonb, ${cut}, ${cut}::text, jsonb_array_length(${cut}::text::jsonb)`
    const [, ...given] = calls[0]!
    const kept = ['👍\ufffd', 'a\\ud83d', '👍', 'é']
    expect([given[0], given[1], given[4]].map((v) => JSON.parse(v as string))).toEqual([kept, kept, kept])
    expect([given[2], given[3]]).toEqual([cut, cut])
    // pairs that another program wrote as escapes stay what they are, also behind a half
    void sql`select ${'["\\ud83d\\ude00", "\\ud83d\\ud83d\\ude00", "\\ude00\\ud83d", "\\\\\\ud83d"]'}::text::jsonb`
    expect(JSON.parse(calls[1]![1] as string)).toEqual(['😀', '\ufffd😀', '\ufffd\ufffd', '\\\ufffd'])
    void createFragmentTag(raw)`x = ${cut}::text::jsonb`
    expect(JSON.parse(calls[2]![1] as string)).toEqual(kept)
  })

  test('the observer gets the name, a duration and the outcome', async () => {
    const seen: Array<[string, number, boolean]> = []
    const observer = { onQuery: (n: string, ms: number, failed: boolean) => seen.push([n, ms, failed]) }
    await createSqlTag(fakeRaw().raw, 'orgs.list', observer)`select 1`
    await createSqlTag(fakeRaw(new Error('boom')).raw, 'orgs.fail', observer)`select 1`.catch(() => {})
    expect(seen.map(([n, , f]) => [n, f])).toEqual([
      ['orgs.list', false],
      ['orgs.fail', true],
    ])
    for (const [, ms] of seen) expect(ms).toBeGreaterThanOrEqual(0)
  })

  test('a statement timeout (SQLSTATE 57014) becomes DbStatementTimeoutError with the query name', async () => {
    const err = Object.assign(new Error('canceling statement due to statement timeout'), { errno: '57014' })
    const e = await createSqlTag(fakeRaw(err).raw, 'slow.query')`select pg_sleep(2)`.catch((x: unknown) => x)
    expect(e).toBeInstanceOf(DbStatementTimeoutError)
    expect((e as DbUnavailableError).reason).toBe('statement_timeout')
    expect((e as DbUnavailableError).queryName).toBe('slow.query')
  })

  test('a lost connection becomes DbUnavailableError', async () => {
    const err = Object.assign(new Error('Connection closed'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' })
    const e = await createSqlTag(fakeRaw(err).raw, 'q')`select 1`.catch((x: unknown) => x)
    expect(e).toBeInstanceOf(DbUnavailableError)
    expect((e as DbUnavailableError).reason).toBe('connection')
  })

  test('other database errors pass through unchanged', async () => {
    const err = Object.assign(new Error('new row violates row-level security policy'), { errno: '42501' })
    const e = await createSqlTag(fakeRaw(err).raw, 'q')`insert into t values (1)`.catch((x: unknown) => x)
    expect(e).toBe(err)
  })

  test.each([['SELECT'], ['1abc'], ['has space'], ["quote'"], [''], ['a'.repeat(101)]])('query name %p is refused', (name) => {
    expect(QUERY_NAME.test(name)).toBe(false)
    expect(() => createSqlTag(fakeRaw().raw, name)).toThrow('query name must match')
  })

  test.each([['jobs.claim'], ['orgs:list'], ['system.retention.sweep'], ['a-b_c1']])('query name %p is accepted', (name) => {
    expect(() => createSqlTag(fakeRaw().raw, name)).not.toThrow()
  })
})

describe('package exports', () => {
  test('nothing exported takes SQL text', () => {
    const names = Object.keys(index)
    for (const banned of ['unsafe', 'raw', 'query', 'execute', 'sqlText', 'INTERNAL', 'internals']) expect(names).not.toContain(banned)
  })

  test('the test harness is not part of the index', () => {
    const names = Object.keys(index)
    for (const n of ['createTestDatabase', 'twoOrgFixture', 'dropAllTestDatabases']) expect(names).not.toContain(n)
  })
})
