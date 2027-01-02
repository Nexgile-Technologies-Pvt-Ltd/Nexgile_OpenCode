import { describe, expect, test } from 'bun:test'
import { parseQuery } from '../parse.ts'

const said = (text: string): string => { const found = parseQuery(text); return found.ok ? 'ok' : `${found.problem.code}: ${found.problem.message}` }
const queryOf = (text: string) => { const found = parseQuery(text); if (!found.ok) throw new Error(`${text}: ${found.problem.message}`); return found.query }
/** Without the places. */
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (key, inside: unknown) => ((key === 'from' && typeof inside === 'number') || key === 'to' ? undefined : inside)))

describe('a query', () => {
  test('is one SELECT with its parts in their order', () => {
    const query = queryOf(`SELECT DISTINCT o.Region AS "The region", count(*) n FROM orders AS o LEFT OUTER JOIN customer c ON o.customer = c.customer_no WHERE region = 'O''Neill' GROUP BY 1, o.region HAVING count(*) > 3 ORDER BY 2 DESC NULLS LAST, 1 ASC LIMIT 10;`)
    expect(plain(query)).toEqual({
      isDistinct: true, limit: 10,
      items: [{ as: 'The region', expr: { kind: 'name', table: 'o', name: 'Region' } }, { as: 'n', expr: { kind: 'call', name: 'count', args: [{ kind: 'all', table: null }], isDistinct: false, only: null } }],
      from: { name: 'orders', as: 'o' }, joins: [{ name: 'customer', as: 'c', isLeft: true, on: { kind: 'compare', op: '=', left: { kind: 'name', table: 'o', name: 'customer' }, right: { kind: 'name', table: 'c', name: 'customer_no' } } }],
      where: { kind: 'compare', op: '=', left: { kind: 'name', table: null, name: 'region' }, right: { kind: 'text', value: "O'Neill" } },
      groupBy: [{ kind: 'number', value: '1' }, { kind: 'name', table: 'o', name: 'region' }],
      having: { kind: 'compare', op: '>', left: { kind: 'call', name: 'count', args: [{ kind: 'all', table: null }], isDistinct: false, only: null }, right: { kind: 'number', value: '3' } },
      orderBy: [{ expr: { kind: 'number', value: '2' }, isDescending: true }, { expr: { kind: 'number', value: '1' }, isDescending: false }],
    })
  })

  test('has the same meaning in the ways of all systems', () => {
    const same = (...texts: string[]) => { const [first, ...others] = texts.map((text) => plain(queryOf(text))); for (const [at, other] of others.entries()) expect([texts[at + 1], other]).toEqual([texts[at + 1], first]) }
    same('select region from order limit 5', 'select top 5 region from order', 'SELECT TOP (5) region FROM order', 'select region from order fetch first 5 rows only', 'select region from order fetch next 5 row only;')
    same("select region from order where order_day < date '2026-01-01'", "select region from order where order_day < timestamp '2026-01-01'")
    same('select net_amount from order', 'select net_amount::numeric from order', 'select cast(net_amount as decimal(14, 2)) from order', 'select all (net_amount) from order')
    same('select year(order_day) from order', 'select extract(year from order_day) from order')
    same("select region from order where order_day > current_date - interval '3 months'", "select region from order where order_day > current_date - interval 3 month", "select region from order where order_day > current_date - interval '3' month")
    same("select sum(net_amount) filter (where state = 'open') from order", "select sum(net_amount) filter(where state = 'open') from order")
    same("select case when state = 'open' then 'x' end from order", "select case state when 'open' then 'x' end from order")
  })

  test('compares also as a page writes it, and never inside of a text', () => {
    for (const sign of ['<', '<=', '<>', '>', '>=']) expect([sign, plain(queryOf(`select a from b where c ${sign.replaceAll('<', '&lt;').replaceAll('>', '&gt;')} 3`))]).toEqual([sign, plain(queryOf(`select a from b where c ${sign} 3`))])
    expect(queryOf("select a from b where c = '&lt;'").where).toMatchObject({ right: { kind: 'text', value: '&lt;' } })
    for (const wrong of ['c &amp; 3', 'c & 3', 'c &lt 3']) expect([wrong, said(`select a from b where ${wrong}`)]).toEqual([wrong, expect.stringContaining('"&"')])
  })
  test('names that are words of SQL', () => {
    // a table of orders is called "order", and a column "group"
    expect(plain(queryOf('select group, order.region from order join product group by group order by group').items)).toEqual([{ as: null, expr: { kind: 'name', table: null, name: 'group' } }, { as: null, expr: { kind: 'name', table: 'order', name: 'region' } }])
    expect(plain(queryOf('select count(*) from order group').from)).toEqual({ name: 'order', as: 'group' })
    expect(queryOf('select date, user from order where "select" = 1').items.length).toBe(2)
  })

  test('binds NOT, AND and OR as SQL does, and - before a number', () => {
    const where = (text: string) => plain(queryOf(`select a from b where ${text}`).where)
    expect(where('a = 1 or b = 2 and not c = 3')).toEqual(where('a = 1 or (b = 2 and (not (c = 3)))'))
    expect(where('a + 2 * 3 - 1 > 0')).toEqual(where('((a + (2 * 3)) - 1) > 0'))
    expect(where('a not between 1 and 2 and b')).toEqual(where('(not (a between 1 and 2)) and b'))
    expect(where('a = -5')).toEqual({ kind: 'compare', op: '=', left: { kind: 'name', table: null, name: 'a' }, right: { kind: 'number', value: '-5' } })
    expect(where('a is not null')).toEqual(where('not a is null'))
    expect(where('a <> true')).toEqual(where('a is not true'))
  })
})

test('what is not possible is said in a sentence that helps', () => {
  for (const [text, wanted] of [
    ['', 'empty: The query is empty.'], ['   ', 'empty: The query is empty.'], ['select', 'unfinished: The query ends here, and something is missing.'], ['select a from', 'unexpected: The name of a table has to stand here. Here stands the end of the query.'],
    ['how much is it', 'unexpected: A query begins with SELECT.'], ['delete from order', 'not_allowed: Only SELECT is possible here. Nothing can be changed, and nothing about the database itself can be asked.'],
    ['select a from b; select a from b', 'more_than_one: One query at a time. Something stands behind the first one.'], ['with x as (select 1) select a from x', 'more_than_one: A query is one SELECT, without WITH.'], ['select a from b union select a from c', 'more_than_one: UNION is not possible'],
    ['select a from (select b from c)', 'more_than_one: A query cannot stand in another one.'], ['select a from b where c in (select d from e)', 'more_than_one: A query cannot stand in another one.'], ['select a from b, c', 'unknown_link: Two tables are brought together with JOIN'],
    ['select a from b right join c', 'not_allowed: RIGHT JOIN is not possible.'], ['select a from b join c using (d)', 'unexpected: Write ON with both columns'], ['select a from b.c', 'unknown_table: A table has one name'], ['select a.b.c from a', 'unknown_field: A column has one name with its table in front'],
    ['select a from b join c ...', 'unexpected: "..." leaves a part of the query out. Write all of it.'], ['select a from b join c on …', 'unexpected: "..." leaves a part'],
    ['select a from b -- c', 'not_allowed: A query has no comments.'], ['select a /* c */ from b', 'not_allowed: A query has no comments.'], ["select a from b where c = 'd", 'unfinished: A text begins here and has no end.'], ['select "a from b', 'unfinished: A name begins here and has no end.'], ["select a from b where c = E'd'", 'not_allowed: Write a text in single quotes, without "E" in front of it.'],
    ['select a from b where c = ?', 'unexpected: A value has no place holder.'], ['select a from b where c = :d', 'unexpected: A value has no place holder.'], ['select a || b from c', 'not_allowed: Texts are not put together in a query.'], ['select a from b where c ~ \'x\'', 'not_allowed: Patterns are not possible.'], ["select a from b where c not like 'x' escape '!'", 'not_allowed: ESCAPE is not possible.'],
    ['select sum(a) over (partition by b) from c', 'not_allowed: Window functions are not possible.'], ['select a from b limit 10 offset 5', 'not_allowed: Only the first rows can be asked for'], ['select a from b limit 5, 10', 'not_allowed: Only the first rows can be asked for'], ['select a from b limit 0', 'bad_number: Say how many rows'], ['select a from b limit 1.5', 'bad_number: Say how many rows'], ['select a from b limit x', 'bad_number: Say how many rows'],
    ['select a from b where c = 1 = 2', 'chained_comparison: Two comparisons cannot follow each other.'], ['select a from b group by rollup(a)', 'not_allowed: Totals of groups are not possible in one query.'], ['select a from b order by a nulls first', 'not_allowed: Rows without a value always come last.'], ['select a::text from b', 'not_allowed: Nothing can be turned into "text".'],
    ['select case end from b', 'unexpected:'], ['select case when a then b from c', 'unexpected: CASE has no END.'], ['select (a from b', 'unexpected: This bracket has no end.'], ['select a from b where c in 1', 'unexpected: Behind IN stands a list in brackets.'], ['select a from b where (a, b) = (1, 2)', 'unexpected: A list stands behind IN alone.'], ['select distinct on (a) b from c', 'not_allowed: DISTINCT ON is not possible.'],
    ['select a from b where c > interval \'3 fortnights\'', 'bad_date: Write INTERVAL'], ['select 1.2.3 from a', 'bad_number: A number has only digits'], ['select 12e3 from a', 'bad_number: A number has only digits'], ['select a % 2 from b', 'not_allowed: % is not possible.'], ['select string_agg(a, \',\' order by b) from c', 'not_allowed: The values inside a function have no order.'], ['select a from b where c is 5', 'unexpected: Behind IS stands NULL or NOT NULL.'],
    [`select ${'('.repeat(40)}a${')'.repeat(40)} from b`, 'too_deep:'], [`select ${'a, '.repeat(30)}a from b`, 'too_large: At most 30 columns can stand here.'], [`select a from b where c = '${'x'.repeat(6_000)}'`, 'too_long: A query has at most 6,000 characters.'], ['select a from b where c > 12345678901234567890123456', 'bad_number: A number has at most 25 digits.'],
    [`select a from b ${'join c '.repeat(7)}`, 'too_large: A query joins at most 6 tables to the first one.'], ['select a from b where c = \'\0\'', 'bad_text: A text holds a character that no database keeps.'], ['select \u200b from b', 'unexpected: The sign'],
  ] as const) expect([text.slice(0, 80), said(text).slice(0, wanted.length)]).toEqual([text.slice(0, 80), wanted])
})

test('a query in another one and a way over a link are refused with what can be written in their place', () => {
  expect(said("select count(*) from customer c where c.credit < (select sum(i.amount) from invoice i)")).toBe('more_than_one: A query cannot stand in another one. Bring the tables together with JOIN, or ask twice. To hold a sum for each one against a column of it, JOIN its rows, GROUP BY its key, and write HAVING sum(…) > max(the column).')
  expect(said('select count(*) from order o where not o.customer.is_test')).toBe('unknown_field: A column has one name with its table in front: order.region. A schema or a database never stands there. For a column of another table bring it in with JOIN customer ON …, and write customer.is_test.')
})

test('a mistake names its place', () => {
  const found = parseQuery('select region from order where region = @x')
  expect(found.ok ? null : 'select region from order where region = @x'.slice(found.problem.from, found.problem.to)).toBe('@')
})

test('a text of any length and any signs ends, and never in an error of the program', () => {
  let seed = 4_711
  const next = (below: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % below }
  const bits = ['select', 'from', 'where', 'group by', 'order by', 'limit', 'join', 'on', 'case', 'when', 'then', 'end', 'and', 'or', 'not', 'in', 'is', 'null', 'like', 'between', 'interval', 'extract(', 'cast(', 'a', 'order', 'b.c', '"x"', "'y'", "'", '"', '1', '2.5', '(', ')', ',', '*', '=', '<', '-', '--', ';', '::', '.', '%', '😀', '\u0000', '\\', '`', '[', 'count(', 'distinct', 'filter (where', 'top 3', 'as', 'date', 'union', 'with']
  for (let at = 0; at < 3_000; at++) {
    const text = `${next(3) > 0 ? 'select a from b where ' : ''}${Array.from({ length: next(14) }, () => bits[next(bits.length)]).join(next(4) === 0 ? '' : ' ')}`
    const found = parseQuery(text)
    if (!found.ok) expect(found.problem.message.length).toBeGreaterThan(5)
  }
})
