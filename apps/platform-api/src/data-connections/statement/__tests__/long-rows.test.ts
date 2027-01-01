/**
 * Statements that are short and take the reader of SQL gigabytes (PRV-3, #2478). `1 + 1 + …` with 24,000 numbers, asked three times, ended the check of every question of every
 * organisation until the service started again.
 */
import { beforeAll, describe, expect, test } from 'bun:test'
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import { isTangled, tangleOf } from '@nexgile/agent-ontology/from-sql'
import { checkStatement, MOST_LETTERS, StatementRefused, type Shows, type WhyNot } from '../check.ts'
import { SYSTEM_KINDS, WRITING, type SystemKind } from '../systems.ts'
import { usesOf } from '../uses.ts'

const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const shows = (system: SystemKind): Shows => ({ system, schema: 'sales', schemas: ['sales'], tables: [{ path: [...(FRONT[system] ? [FRONT[system]] : []), 'sales', 'orders'], columns: ['id', 'total', 'city'], hidden: new Map(), isListed: false }] })
const codeOf = async (system: SystemKind, sql: string): Promise<WhyNot | 'passes'> => {
  try {
    await checkStatement(sql, shows(system))
    return 'passes'
  } catch (error) {
    if (error instanceof StatementRefused) return error.code
    throw error
  }
}
/** As many as fit into a statement. */
const row = (begin: string, each: string, end = ''): string => begin + each.repeat(Math.floor((MOST_LETTERS - begin.length - end.length) / each.length)) + end
beforeAll(async () => void (await init()))

const ROWS: Readonly<Record<string, string>> = {
  'additions': row('select 1', '+1'), 'texts put together': row("select 'a'", "||'a'"), 'conditions with or': row('select id from orders where id = 1', ' or id = 1'), 'conditions with AND': row('select id from orders where id = 1', ' AND id = 1'),
  'kinds of a value': row('select id', '::int'), 'queries under each other': row('select id from orders', ' union all select id from orders'), 'queries with commas': row('select id, city from orders', ' union select id, city from orders'),
  'lists': row('select id from orders where id', ' in (1)'), 'from and to': row('select id from orders where id', ' between 1 and 2'), 'patterns': row('select id from orders where city', " not like 'a'"), 'nothing': row('select id', ' is null'),
  'places in a list': row('select id', '[1]'), 'zones': row('select id', " at time zone 'UTC'"), 'parts of a document': row('select id', "->'a'"), 'lists of lists': row('select cast(id as int', '[]', ')'),
  'a list at the bottom of a row': `select (${Array.from({ length: 9_000 }, () => 1).join(',')})${'+1'.repeat(8_000)}`,
}
/** Each of them hides the row from somebody who counts what stands between two commas. */
const HIDING: Readonly<Record<string, string>> = {
  'a comma in a text': row('select 1', "||'x,y'"), 'a comma in a name': row('select 1', '+"x,y"'), 'a comma in a comment': row('select 1', '+/* , */1'), 'a comma behind a line': row('select 1', '+1 -- ,\n'), 'a comma in brackets': row('select 1', '+f(1,2)'),
  'a text that a comment seems to end': row("select '--'", "||'a,b'"), 'half a text in a comment': row('select 1', "+1 -- '\n"), 'half a text, then a comma': row('select 1', "+1 -- ', \n"), 'a slash before the end of a text': row('select 1', "||'\\'||'a,b'"),
  'a text between dollars': row('select 1', '||$$x,y$$'), 'a text between dollars with a name': row('select 1', "||$t$ ',( $t$"), 'a comment in a comment': row('select 1', '+/* /* */ , */1'), 'a name between brackets': row('select 1', "+[a',b]"), 'a name with half a bracket': row('select 1', '+[a(b]+[a)b]'),
  'the other sign for a comment': row('select 1', "+1 # ',\n"), 'two slashes': row('select 1', "+1 // ',\n"), 'three quotes': row('select 1', `||'''a',b'''`), 'a number with a point': row('select 1.', 'and 1.'), 'large and small letters': row('select id', ' Or id'),
  'half a bracket in a text': row("select '('", "||'('"), 'the end of a bracket in a text': row("select ('a'", "||')'", ')'),
}

describe.each([...SYSTEM_KINDS])('%s', (system) => {
  test('a row of things that hang on each other is refused before it is read, and the next question is checked as before', async () => {
    const before = process.memoryUsage.rss()
    const begun = performance.now()
    for (const [name, sql] of Object.entries({ ...ROWS, ...HIDING })) {
      expect([name, sql.length <= MOST_LETTERS, await codeOf(system, sql)]).toEqual([name, true, 'too_long'])
      expect(await usesOf(system, sql)).toBeNull()
    }
    expect(performance.now() - begun).toBeLessThan(10_000)
    expect(process.memoryUsage.rss() - before).toBeLessThan(700 * 1024 * 1024)
    expect(await codeOf(system, 'select id, total from orders where id = 1')).toBe('passes')
  })

  test('what people write passes: many columns, a long list, 300 conditions, 40 joins, a long "case"', async () => {
    const many = (count: number, one: (at: number) => string, between: string): string => Array.from({ length: count }, (_, at) => one(at)).join(between)
    for (const sql of [
      `select ${many(900, (at) => `total as total_${at}`, ', ')} from orders`, `select id from orders where city = 'Ulm' and total > 5 and id in (${many(6_000, String, ', ')})`, `select id from orders where ${many(300, (at) => `id = ${at}`, ' or ')}`,
      `select o.id from orders o ${many(40, (at) => `join orders o${at} on o${at}.id = o.id`, ' ')}`, `select case ${many(200, (at) => `when id = ${at} then 'group ${at}'`, ' ')} else 'another' end as kind from orders`,
      `with ${many(40, (at) => `p${at} as (select id, sum(total) as s from orders where id > ${at} and city <> 'it''s' group by id)`, ', ')} select ${many(40, (at) => `p${at}.s`, ' + ')} from ${many(40, (at) => `p${at}`, ', ')}`,
    ]) {
      expect([sql.slice(0, 60), sql.length < MOST_LETTERS, await codeOf(system, sql)]).toEqual([sql.slice(0, 60), true, 'passes'])
    }
  })

  test('49,000 empty lines are read at once', async () => {
    const begun = performance.now()
    expect(await codeOf(system, `select id${'\n'.repeat(49_000)}from orders where city = 'Ulm' and city <> 'Köln'`)).toBe('passes')
    expect(performance.now() - begun).toBeLessThan(1_500)
  })
})

test('no statement has a larger tree than was counted before: 600 rows out of signs that the kinds of SQL read in other ways', () => {
  const things = ['1', 'a', "'x,y'", "'it''s'", "''", "'a\\'", "'a\\\\'", '"q,r"', '`b,c`', '[a,b]', "[a'b]", '[a(b]', '[a)b]', '$$x,y$$', "$t$ ' $t$", 'f(1,2)', '(select 1, 2)', '/* , */ 1', "/* ' */ 1", '/* /* , */ 1', '/* /* */ */ 1', '1 -- ,\n', "1 -- '\n", "1 # '\n", "1 // '\n", "1 --x'\n", "'''a'b'''", "r'a\\'", "E'a\\',b'", "q'[a',b]'", "'--'", "'/*'", '1.', "{'a': 1}", '[1,2]', 'not a', '-1', "'$$'", 'case when 1 then 2 end']
  const signs = ['+', '||', 'and', 'or', '::int +', '<>', 'not like', 'between 1 and', 'is null or', 'in (1,2) and', 'union select', ',', '->', 'is distinct from', ' union all select 1, ']
  let seed = 7
  const pick = <T>(all: readonly T[]): T => all[(seed = (seed * 48_271) % 2_147_483_647) % all.length]!
  let read = 0
  for (let at = 0; at < 600; at++) {
    const unit = `${Array.from({ length: 1 + (at % 3) }, () => `${pick(things)} ${pick(signs)}`).join(' ')} `
    const sql = `select ${at % 4 === 0 ? `${pick(things)}, ` : ''}${unit.repeat(60)}${pick(things)}`
    const { dialect } = WRITING[SYSTEM_KINDS[at % SYSTEM_KINDS.length]!]
    let letters: number
    try {
      letters = Parser.parseToJson(sql, dialect).length
    } catch {
      continue
    }
    read++
    const pieces = sql.match(/\w+|[^\s\w]/g)!.length
    expect([dialect, unit, letters < 80 * tangleOf(sql) + 900 * pieces + 5_000]).toEqual([dialect, unit, true])
  }
  expect(read).toBeGreaterThan(150)
})

test('the limit is one for a statement that is read in a moment', () => {
  const most = Array.from({ length: 1_000 }, (_, at) => at).findLast((count) => !isTangled(`select 1${'+1'.repeat(count)}`))!
  expect(most).toBeGreaterThan(600)
  expect(Parser.parseToJson(`select 1${'+1'.repeat(most)}`, 'postgresql').length).toBeLessThan(40_000_000)
})
