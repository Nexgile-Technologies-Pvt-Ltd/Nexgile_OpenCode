/**
 * #2430: a long list does not go through the parser. Whatever stands in a statement, the same has to come out of the check as when the parser reads every value: the same statement, or the same
 * sentence that says no. Each statement is checked here in both ways.
 */
import { beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { init, Parser } from '@guanmingchiu/sqlparser-ts'
import { checkStatement, StatementRefused, type Shows, type ShownTable } from '../check.ts'
import * as lists from '../lists.ts'
import { familyOf } from '../rows.ts'
import { SYSTEM_KINDS, WRITING, type SystemKind } from '../systems.ts'
import { numbersFrom } from './random-statements.ts'

beforeAll(async () => void (await init()))

const { FEWEST_VALUES, withoutLists } = lists
const FRONT: Partial<Record<SystemKind, string>> = { snowflake: 'DB', bigquery: 'proj-1', databricks: 'main' }
const many = (one: (at: number) => string, between = ', ', count = 40): string => Array.from({ length: count }, (_, at) => one(at)).join(between)
const REGIONS = Array.from({ length: 45 }, (_, at) => `Region ${at}`)
/** `orders` with the rows of 45 regions, `customers` with a column that nobody sees, and `lines` as it is. */
function world(system: SystemKind): Shows {
  const [text, number] = ['text', 'varchar(40)', 'string', 'string(40)'].filter((type) => familyOf(system, type) === 'text').slice(0, 1).concat(['int', 'integer'].filter((type) => familyOf(system, type) === 'number')) as [string, string]
  const path = (name: string): string[] => [...(FRONT[system] ? [FRONT[system]] : []), 'sales', name]
  return {
    system, schema: 'sales', schemas: ['sales', 'hr'],
    tables: [
      { path: path('orders'), columns: ['id', 'total', 'region', 'city'], types: new Map([['id', number], ['total', number], ['region', text], ['city', text]]), hidden: new Map(), isListed: false, rows: { column: { name: 'region', type: text, values: REGIONS, anyCase: false } } },
      { path: path('customers'), columns: ['id', 'city', 'email'], types: new Map([['id', number], ['city', text], ['email', text]]), hidden: new Map([['email', 'nothing']]), isListed: false },
      { path: path('lines'), columns: ['id', 'city', 'x'], types: new Map([['id', number], ['city', text], ['x', number]]), hidden: new Map(), isListed: false },
    ],
  }
}
async function said(system: SystemKind, sql: string): Promise<string> {
  try {
    return (await checkStatement(sql, world(system))).sql
  } catch (error) {
    if (!(error instanceof StatementRefused)) throw error
    return `${error.code}: ${error.message}`
  }
}
/** As it is without what is tested here. */
async function inFull(system: SystemKind, sql: string): Promise<string> {
  const none = spyOn(lists, 'withoutLists').mockImplementation((text) => ({ text, runs: new Map(), isClear: false }))
  try {
    const [before, asked] = [none.mock.calls.length, await said(system, sql)]
    expect(none.mock.calls.length).toBeGreaterThan(before)
    return asked
  } finally {
    none.mockRestore()
  }
}
const isTaken = (system: SystemKind, sql: string): boolean => withoutLists(sql, { isWide: system === 'sqlserver' }).runs.size > 0

const texts = many((at) => `'C-${at}'`)
const rows = many((at) => `('C-${at}')`)
const numbers = many((at) => `${at % 7 === 0 ? '-' : ''}${at}${at % 5 === 0 ? '.50' : ''}`)

describe.each([...SYSTEM_KINDS])('%s', (system) => {
  test('a list of texts, one of numbers and the rows of "values" are taken out, and come back as they were', async () => {
    for (const sql of [
      `select id from orders where city in (${texts})`, `select id from orders o where o.city not in (${texts}) and o.id in (${numbers}) and o.city <> 'x'`, `select id from lines where city IN(\n${texts}\n) or id In ( ${numbers} )`,
      `select id from lines where city in (select w.one from (values ${rows}) as w(one)) and id in (select w.one from (values ${many((at) => `(${at})`)}) as w(one))`,
      `select id from lines where city in (${texts}) and id in (select id from orders where city in (${texts}) and id in (${many(String)}))`,
      `with p as (select id, city from orders where city in (${many((at) => `'${'ü'.repeat(at % 3)}${at} (x), y; z'`)})) select p.id from p join customers c on c.id = p.id and c.city in (${texts}) where c.id in (${numbers})`,
      `select case when city in (${texts}) then 'yes' else 'no' end as is_one, sum(total) from orders group by case when city in (${texts}) then 'yes' else 'no' end having sum(total) in (${numbers})`,
    ]) {
      expect([sql.slice(0, 70), isTaken(system, sql)]).toEqual([sql.slice(0, 70), true])
      const asked = await said(system, sql)
      expect(asked).toStartWith(sql.startsWith('with') ? 'WITH ' : 'SELECT ')
      expect(asked).not.toMatch(/nx_list_|nx_run_|71609243850\d{20}|83501746290\d{6}/)
      expect(asked).toBe(await inFull(system, sql))
    }
  })

  test('the parser reads a few hundred letters of a statement with 2,000 keys, each time', async () => {
    const [read, format] = [spyOn(Parser, 'parseToJson'), spyOn(Parser, 'format')]
    try {
      const keys = (one: (at: number) => string): string => many(one, ', ', 2_000)
      for (const condition of [`city in (${keys((at) => `'C-${at}'`)})`, `id in (${keys(String)})`, `city in (select w.one from (values ${keys((at) => `('C-${at}')`)}) as w(one))`]) {
        expect(await said(system, `select id from lines where ${condition}`)).toStartWith('SELECT id FROM ')
      }
      const given = [...read.mock.calls, ...format.mock.calls].map(([text]) => text)
      expect(given.length).toBeGreaterThan(12)
      // the longest is the list of the 45 regions
      expect(Math.max(...given.map(({ length }) => length))).toBeLessThan(1_000)
      // where it is not clear what the warehouse reads behind a sign, all that goes there is proven
      expect(await said(system, `select id from lines where city in (${keys((at) => `'C-${at}'`)}) and city <> 'it''s'`)).toStartWith('SELECT id FROM ')
      expect(Math.max(...read.mock.calls.map(([text]) => text.length))).toBeGreaterThan(15_000)
    } finally {
      read.mockRestore()
      format.mockRestore()
    }
  })

  test('behind a sign that the kinds of SQL read in other ways nothing is taken out', () => {
    for (const before of ["city = 'it''s'", "city = 'a\\'", "city = '\\'", "city = $$a$$", 'city = $1', "city = 'a' -- b\n", "city = 'a' /* ' */", "city = 'a' /* b */", "city = 'a' // b\n", "city = 'a' # '\n", "city = 'a' // '\n", "city = '''a'''", 'city = """a"""', '"a""b" = 1', '`a``b` = 1', "[it's] = 1", "city = q'[it's]'", "city = nq'(x)'", "city = Q'{x}'", "city = 'open"]) {
      expect([before, isTaken(system, `select id from lines where ${before} and city in (${texts})`)]).toEqual([before, false])
    }
    // before it, one is
    expect(isTaken(system, `select id from lines where city in (${texts}) and city = 'it''s' -- '`)).toBe(true)
  })

  test('only a run of values that is everything there is one', () => {
    for (const inside of [
      `${texts}, upper('x')`, `upper('x'), ${texts}`, `${texts}, (select email from customers)`, `${texts}, 'it''s'`, `${texts}, 'a\\', 'b'`, `${texts}, 5`, `${numbers}, 'a'`, `${numbers}, 1e5`, `${numbers}, 1.`, `${numbers}, .5`, `${numbers}, --5`, `${numbers}, 5a`, `${texts},`, `${texts} || 'x'`,
      `${texts}, null`, `${texts}; delete from orders`, `${texts}, E'a'`, `select ${texts}`, `(${texts})`, `${texts} -- x\n`, many((at) => `'C-${at}'`, ' '), many((at) => `'C-${at}'`, ', ', FEWEST_VALUES - 1), '', `values ${rows}, ('a', 'b')`, `values ${rows}, 'a'`, `values ${rows}, ('a'`,
    ]) expect([inside, isTaken(system, `select id from lines where city in (${inside})`)]).toEqual([inside, false])
    for (const at of [`concat(${texts})`, `(${texts}) = 1`, `myin(${texts})`, `"in"(${texts})`, `x.in(${texts})`, `in_(${texts})`, `@in(${texts})`, `"values" ${rows}`]) expect([at, isTaken(system, `select id from lines where ${at}`)]).toEqual([at, false])
    expect(isTaken(system, `select id from lines where city in (${many((at) => `N'C-${at}'`)})`)).toBe(system === 'sqlserver')
  })

  test('where something else than a list stands there, or something is wrong, the same is said', async () => {
    for (const sql of [
      `select id, position('C-1' in (${texts})) from lines`, `select id, position('1' in (${numbers})) from lines`, `select * from lines pivot (sum(x) for id in (${numbers})) as p`, `select * from lines pivot (sum(x) for city in (${texts})) as p`, `select id from lines where x.in (${texts})`, `select id from lines where city in (${texts}) and`, `select id from lines where city in (${texts}) and city = (select`,
      `select id from lines where id in (${numbers}) and id ===== 5`, `select id from lines where city in (${texts}); delete from lines`, `delete from lines where city in (${texts})`, `select email from customers where city in (${texts})`, `select id from secrets where id in (${numbers})`,
      `select id from lines where city in (${texts}) and id in (select pg_sleep(5))`, `select id from lines where interval '1' in (${texts}) day = 1`, `select id from lines limit 5 values ${rows}`, `select id from lines where city in (values ${rows})`, `insert into lines values ${rows}`,
    ]) expect([sql.slice(0, 60), await said(system, sql)]).toEqual([sql.slice(0, 60), await inFull(system, sql)])
  })

  test('the rows of a person are proven also where a sign before their list is not clear', async () => {
    for (const first of ["'it''s' as a", "'x' as a"]) for (const sql of [`select ${first}, id from orders`, `select ${first}, id from orders where region in (${texts}) and id in (${numbers})`, `select ${first}, id from orders where region in (${texts}, 'it''s') and city in (${texts})`]) {
      const asked = await said(system, sql)
      expect(asked).toMatch(/'Region 0'.*'Region 44'/)
      expect(asked).toBe(await inFull(system, sql))
    }
  })

  test('the sign of a list in a text, or as a number, is what somebody wrote', async () => {
    for (const naming of ['by_place', 'by_content'] as const) {
      const [[sign]] = [...withoutLists(`x in (${texts})`, { naming }).runs] as [[string, unknown]]
      const [[number]] = [...withoutLists(`x in (${numbers})`, { naming }).runs] as [[string, unknown]]
      for (const sql of [
        `select '${sign}' as a from orders where city in (${texts})`, `select id from lines where city in ('${sign}') and city in (${texts})`, `select ${number} as a from lines where id in (${numbers})`, `select id from lines where id in (${number}) and id in (${numbers})`,
        `select id from lines where city in (${many((at) => (at === 9 ? `'${sign}'` : `'C ${at}'`))})`, `select id from lines where city in (${many((at) => (at === 9 ? `'x ${number} y'` : `'C ${at}'`))}) and id in (${numbers})`,
      ]) {
        expect(withoutLists(sql, { naming }).runs.size).toBe(0)
        const asked = await said(system, sql)
        expect(asked).toContain(sql.includes(sign) ? `'${sign}'` : number)
        expect(asked).toBe(await inFull(system, sql))
      }
    }
  })

  test('the same statement with other keys is not read again, and with anything else that is shown it is', async () => {
    const read = spyOn(Parser, 'parseToJson')
    try {
      const shows = world(system)
      const [orders, customers, lines] = shows.tables as [ShownTable, ShownTable, ShownTable]
      const ask = async (keys: string, more: Partial<Shows> = {}, tables: readonly ShownTable[] = shows.tables): Promise<{ count: number; sql: string; tables: ShownTable[]; notes: string[] }> => {
        read.mockClear()
        const checked = await checkStatement(`select o.id, c.city from orders o join customers c on c.id = o.id where o.city in (${keys})`, { ...shows, ...more, tables })
        return { count: read.mock.calls.length, ...checked }
      }
      const first = await ask(many((at) => `'first ${at}'`))
      const second = await ask(many((at) => `'second ${at}'`, ', ', 300))
      expect([first.count > 2, second.count]).toEqual([true, 0])
      expect(second.sql).toBe(first.sql.replaceAll(many((at) => `'first ${at}'`), many((at) => `'second ${at}'`, ', ', 300)))
      expect([second.tables, second.notes]).toEqual([[orders, customers], first.notes])
      // the tables are those of this question, and not of the one before
      const again = world(system)
      expect((await ask(texts, {}, again.tables)).tables[0]).toBe(again.tables[0]!)
      const own = orders.rows!.column!
      for (const [tables, more] of [
        [[{ ...orders, rows: { column: { ...own, values: ['Region 1'] } } }, customers, lines]], [[{ ...orders, rows: { column: { ...own, values: [] } } }, customers, lines]], [[{ ...orders, rows: { column: { ...own, name: 'city' } } }, customers, lines]], [[{ ...orders, rows: { column: { ...own, anyCase: true } } }, customers, lines]],
        [[{ ...orders, rows: { column: null } }, customers, lines]], [[{ ...orders, rows: undefined }, customers, lines]], [[orders, { ...customers, hidden: new Map([['email', 'last_four' as const]]) }, lines]], [[orders, { ...customers, hidden: new Map() }, lines]], [[orders, { ...customers, columns: [...customers.columns, 'phone'] }, lines]],
        [[{ ...orders, isListed: true }, customers, lines]], [[{ ...orders, types: new Map() }, customers, lines]], [[orders, customers]], [shows.tables, { schemas: ['sales'] }],
      ] as Array<[ShownTable[], Partial<Shows>?]>) expect((await ask(texts, more, tables)).count).toBeGreaterThan(2)
      await expect(ask(texts, {}, [orders, lines])).rejects.toThrow('customers')
      expect((await ask(numbers.replaceAll('-', ''))).count).toBeGreaterThan(2)
    } finally {
      read.mockRestore()
    }
  })
})

/** 2,400 statements, or so many as `RANDOM_STATEMENTS` says for each system. */
const MADE = Number(process.env.RANDOM_STATEMENTS ?? 240)
/** Words, signs and halves of things. Between them the lists stand at right and at wrong places. */
const PIECES = [
  "'a'", "'it''s'", "''", "'''", "'", '"', '"city"', '""', '`', '`city`', '[city]', '[', ']', '(', ')', '(', ')', ',', ';', '--', '-- \n', '/*', '*/', '#', '//', '$$', '$1', '\\', "'\\'", "'a\\'", "E'a\\''", "q'[a]'", 'N', 'n', 'q', 'e', 'city', 'id', 'x', 'and', 'or', 'not', '=', '<>', '-', '+', '::text', 'in', 'in', 'in (', 'values', 'values (',
  'select email from customers', '(select email from customers)', 'union select email from customers', 'from lines', 'from orders', 'from customers', 'where', 'version()', '1', '1.5', '-1', 'null', '\n', '{', '}', '@', '?', ':', 'ü', '😀', '\t',
]
test.each([...SYSTEM_KINDS])('statements made by chance say the same in both ways: %s', async (system) => {
  const next = numbersFrom(2_430 + SYSTEM_KINDS.indexOf(system))
  const among = <T>(all: readonly T[]): T => all[Math.floor(next() * all.length)]!
  const counts = { taken: 0, passes: 0, refused: 0 }
  for (let made = 0; made < MADE; made++) {
    const isOdd = next() < 0.6
    const right = [`in (${texts})`, `in (${numbers})`, `in (${texts.toUpperCase()})`, `in (select w.one from (values ${rows}) as w(one))`]
    const list = (): string => among(!isOdd ? right : [...right, `(${texts})`, `in (${texts}, ${among(PIECES)})`, `in (${among(PIECES)}, ${texts})`, `in (${texts}`, `${texts})`, `in (${many((at) => `${at % 9 === 3 ? 'N' : ''}'ß ${at}'`)})`])
    const odd = (): string => (isOdd && next() < 0.35 ? among(PIECES) : '')
    const condition = (): string => `${odd()} ${among(['city', 'city', 'lines.city', 'id', 'upper(city)', '"city"'])} ${among(['', '', 'not'])} ${list()} ${odd()}`
    const sql = `select ${among(['id', 'city', "'x' as a", "'it''s' as a", 'count(*) as n'])} from ${among(['lines', 'lines', 'orders', 'customers'])} where ${Array.from({ length: 1 + Math.floor(next() * 3) }, condition).join(among([' and ', ' or ', ' and not ']))} ${odd()}`
    const [asked, whole] = [await said(system, sql), await inFull(system, sql)]
    counts.taken += Number(isTaken(system, sql))
    counts[/^(?:SELECT|WITH) /.test(asked) ? 'passes' : 'refused']++
    if (asked !== whole) expect([sql, asked]).toEqual([sql, whole])
    expect(asked).not.toMatch(/SELECT[^']*\bemail\b/)
  }
  expect(counts.taken).toBeGreaterThan(MADE / 2)
  expect(counts.passes).toBeGreaterThan(MADE / 4)
  expect(counts.refused).toBeGreaterThan(MADE / 4)
})
