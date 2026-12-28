import { describe, expect, test } from 'bun:test'
import { QueryReadCallSchema, TableReadCallSchema, readQuery } from '../index.ts'
import { onlyProblem, places, valid } from './helpers.ts'

const names = (text: string) => [...readQuery(text).parameters.keys()]
const said = (text: string) => readQuery(text).problems.map(({ message }) => message)
/** The query with a sign where the parameter goes, as a database gets it. */
const written = (text: string) => readQuery(text).parts.map((part) => (typeof part === 'string' ? part : '?')).join('')

describe('the parameters of a query', () => {
  test('a colon and a name', () => {
    expect(names('select a from t where b = :one and c in (:two) or (:one)::text = d')).toEqual(['one', 'two'])
    expect(written('select a from t where b = :one and c in (:two)')).toBe('select a from t where b = ? and c in (?)')
    const text = 'select :a, :a'
    expect([...readQuery(text).parameters.get('a')!].map(({ from, to }) => text.slice(from, to))).toEqual([':a', ':a'])
    expect(names('select 1')).toEqual([])
    expect(written('select 1')).toBe('select 1')
  })

  test('not in a text, in a name, in a comment, in a cast or in a part of a list', () => {
    for (const text of [
      "select ':x'", "select 'it''s :x'", "select E'it\\'s :x'", "select e'\\\\' || ':x'", 'select "a:x"', 'select "a"":x"', 'select 1 -- :x', 'select 1 -- \' :x\n', 'select /* :x */ 1', 'select /* /* */ :x */ 1',
      'select $$ :x $$', 'select $a$ $$ :x $a$', 'select a::text', "select '1'::int", 'select a[1:n]', 'select a[m:n]', "select '2027-01-01 10:30:00'",
      // Oracle has another way to write a text, and MySQL another one for a name
      "select q'[it's; :x]' from dual", "select nq'!it's :x!' from dual", "select Q'(:x)' || q'{'}' || q'<:x>' from dual", 'select `a:x` from `b``;:x`',
    ]) expect({ text, names: names(text), said: said(text) }).toEqual({ text, names: [], said: [] })
  })

  test('behind such a part it counts again', () => {
    for (const text of ["select ':y' || :x", "select 'it''s' || :x", "select E'\\'' || :x", "select E'\\\\' || :x", "select 'a\\' || :x", 'select "a" , :x', 'select 1 -- :y\n + :x', 'select /* /* :y */ */ :x', 'select $$ :y $$ || :x', 'select a$b$ , :x', 'select :x::text', "select type'a' , :x", "select q'[it's]' , :x", "select seq'[a' , :x", "select 'q' , :x", 'select `:y` , :x', 'select array[:x]'])
      expect({ text, names: names(text), said: said(text) }).toEqual({ text, names: ['x'], said: [] })
  })

  test('a query is one statement that reads', () => {
    for (const good of ['select 1', ' SELECT 1 ; ', 'select 1; -- the end', 'with a as (select 1) select * from a', '-- first\n/* and /* so */ select */ select 1', '(select 1) union (select 2)', 'values (1)']) expect({ good, said: said(good) }).toEqual({ good, said: [] })
    expect(written('select 1; ')).toBe('select 1')
    for (const [bad, part] of [
      ['select 1; drop table a', 'One read is one query'], ['select 1;;', 'One read is one query'], ['delete from a', 'not with "delete"'], ['insert into a values (:x)', 'not with "insert"'], ['begin', 'not with "begin"'], ['', 'begins with "select"'], ['-- only words', 'begins with "select"'],
      ["select 'a", 'does not end'], ['select "a', 'does not end'], ['select /* a', 'does not end'], ['select $$ a', 'does not end'], ['select $1', 'A parameter is a colon'], [`select :${'x'.repeat(65)}`, 'cannot be the name'],
    ] as const) expect({ bad, said: said(bad).join(' ') }).toEqual({ bad, said: expect.stringContaining(part) })
  })

  test('a long text that never ends is read once', () => {
    const before = performance.now()
    readQuery(`select ${"'a' || ".repeat(2_500)}`)
    readQuery(`select ${'/* '.repeat(6_000)}`)
    readQuery(`select ${':a,'.repeat(6_000)} 1`)
    readQuery(`select ${'$a'.repeat(9_000)}`)
    readQuery(`select ${" q'[a'".repeat(3_000)}`)
    expect(performance.now() - before).toBeLessThan(500)
  })
})

describe('the call of a read of a database', () => {
  const query = { query: 'select a from t where b = :b', limit: 10 }
  const table = { table: 't', columns: { a: 'A' }, limit: 10 }

  test('mistakes in the text are said with their line', () => {
    valid(QueryReadCallSchema, query)
    expect(onlyProblem(QueryReadCallSchema, { ...query, query: 'select a\nfrom t\nwhere b = $1' }, 'query')).toStartWith('Line 3: A parameter is a colon')
  })

  test('the person is a parameter of its own, and has to be there when the file says so', () => {
    const inQuery = { ...query, query: 'select a from t where owner = :for_person', person: 'in_query' }
    valid(QueryReadCallSchema, inQuery)
    valid(QueryReadCallSchema, { ...query, person: 'row_rules' })
    expect(onlyProblem(QueryReadCallSchema, { ...query, person: 'in_query' }, 'query')).toContain('the rows of everybody')
    // a comment is no comparison
    expect(onlyProblem(QueryReadCallSchema, { ...query, query: 'select a from t -- :for_person', person: 'in_query' }, 'query')).toContain('the rows of everybody')
    expect(onlyProblem(QueryReadCallSchema, { ...inQuery, person: 'row_rules' }, 'person')).toContain('person: in_query')
    expect(places(QueryReadCallSchema, { ...inQuery, person: { column: 'owner' } })).toEqual(['person wrong_value'])
    valid(TableReadCallSchema, { ...table, person: { column: 'OWNER' } })
    valid(TableReadCallSchema, { ...table, person: 'row_rules' })
    expect(places(TableReadCallSchema, { ...table, person: 'in_query' })).toEqual(['person wrong_value'])
  })

  test('how old a copy can be is a duration', () => {
    valid(QueryReadCallSchema, { ...query, behind: '10m' })
    valid(TableReadCallSchema, { ...table, behind: '1d' })
    expect(places(TableReadCallSchema, { ...table, behind: 10 })).toEqual(['behind wrong_type'])
  })
})
