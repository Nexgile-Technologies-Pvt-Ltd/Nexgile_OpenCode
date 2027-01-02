/** The tables between those that a query names (#2481): "the best product group in each region" names the customer and the product, and the lines of the orders lead to both. */
import { describe, expect, test } from 'bun:test'
import { company, link as linkOf, object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, type AskableLink, askableOf, checkQuestion, nearerGroup } from '../index.ts'
import { ASKABLE, TODAY } from './world.ts'

const askableFor = (map: ReturnType<typeof company>): Askable => askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
const ALL = askableFor(company())
/** With a table that has one row for each article and language. */
const withNames = (): Askable => {
  const map = company()
  const word = { type: 'string' as const, agents_may: ['show' as const, 'group' as const, 'join' as const] }
  map.objects['article-name'] = object('article-name', 'erp', ['product_no', 'language'], { product_no: word, language: { ...word, enum: ['D', 'E'] }, name: word })
  map.links['article-name'] = linkOf('article-name', 'article-name', 'product_no', 'article', 'product_no')
  return askableFor(map)
}
const check = (query: string, askable: Askable = ALL) => checkQuestion(query, askable, { today: TODAY, limit: 1000, overLines: 50_000 })
const no = (query: string, askable?: Askable): string => { const found = check(query, askable); return found.ok ? 'asked' : found.problems.map(({ message }) => message).join(' ') }
/** What is asked, whatever the words for it and the places in the text. */
const asked = (query: string, askable?: Askable): unknown => {
  const found = check(query, askable)
  if (!found.ok) throw new Error(`${query}: ${found.problems.map(({ message }) => message).join(' ')}`)
  const { tables, where, keys, columns, having, order, across, notes } = found.question
  return JSON.parse(JSON.stringify({ tables, where, keys, columns, having, order, across, notes }, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value)))
}
const link = (id: string, from: [string, string], to: [string, string], more: Partial<AskableLink> = {}): AskableLink => ({ id, from: { table: from[0], fields: [from[1]] }, to: { table: to[0], fields: [to[1]] }, many: 'from', when: null, ...more }) as AskableLink
const withLinks = (...links: AskableLink[]): Askable => ({ ...ALL, links: [...ALL.links, ...links] })

const LONG = 'SELECT customer.region, product.group, sum(order_line.pieces) AS pieces FROM order_line LEFT JOIN order ON order.order_no = order_line.order_no LEFT JOIN customer ON customer.account_no = order.buyer_no LEFT JOIN product ON product.product_no = order_line.product_no GROUP BY 1, 2'

describe('the tables between', () => {
  test('are brought along as if somebody had written them, each of them once', () => {
    for (const query of [
      'SELECT customer.region, product.group, sum(order_line.pieces) AS pieces FROM order_line GROUP BY 1, 2', 'select customer.region, product.group, sum(pieces) as pieces from order_line group by customer.region, product.group',
      'SELECT customer.region, product.group, sum(order_line.pieces) AS pieces FROM order_line JOIN customer ON TRUE JOIN product ON 1 = 1 GROUP BY 1, 2', 'SELECT c.region, p.group, sum(l.pieces) AS pieces FROM order_line l JOIN customer c JOIN product p GROUP BY 1, 2',
    ]) expect([query, asked(query)]).toEqual([query, asked(LONG)])
  })
  test('of a number of the company, which has its own table, whatever stands behind FROM', () => {
    const turnover = asked('SELECT customer.region, turnover FROM order LEFT JOIN customer ON customer.account_no = order.buyer_no GROUP BY 1')
    for (const query of ['SELECT customer.region, turnover FROM order GROUP BY 1', 'SELECT customer.region, turnover GROUP BY 1', 'SELECT customer.region, turnover FROM order JOIN customer ON TRUE GROUP BY 1']) expect([query, asked(query)]).toEqual([query, turnover])
  })
  test('of a number that counts the orders, FROM their lines: they say nothing, and a refusal comes as far as what is wrong', () => {
    expect(asked('SELECT customer.region, turnover FROM order_line GROUP BY 1')).toEqual(asked('SELECT customer.region, turnover FROM order GROUP BY 1'))
    for (const [query, says] of [
      ['SELECT customer.region, product.group, turnover FROM order_line GROUP BY 1, 2', '"Turnover" cannot be split by "group".'], ['SELECT customer.region, turnover FROM order_line WHERE pieces > 3 GROUP BY 1', 'The rows of "Turnover" cannot be chosen by "pieces".'],
      // the turnover of the customers with a claim is another one
      ['SELECT customer.region, turnover FROM claim GROUP BY 1', 'takes no part in "Turnover".'],
    ] as const) expect([query, no(query)]).toEqual([query, expect.stringContaining(says)])
    // the same from any other table, and without one: the product lies behind the lines
    for (const from of ['FROM order', 'FROM customer', 'FROM product', '']) expect([from, no(`SELECT customer.region, product.group, turnover ${from} GROUP BY 1, 2`)]).toEqual([from, expect.stringContaining('"Turnover" cannot be split by "group".')])
  })
  test('a number in the place of a table says nothing more than the number, as long as nothing else is counted', () => {
    for (const query of ['SELECT customer.region, turnover FROM turnover GROUP BY 1', 'SELECT customer.region, turnover FROM "Turnover" GROUP BY 1']) expect([query, asked(query)]).toEqual([query, asked('SELECT customer.region, turnover GROUP BY 1')])
    for (const query of ['SELECT count(*) FROM turnover', 'SELECT customer.region, turnover FROM turnover JOIN customer ON TRUE GROUP BY 1', 'SELECT turnover FROM sales']) expect([query, no(query)]).toEqual([query, expect.stringContaining('There is no table')])
  })
  test('and a condition or an order may name them too', () => {
    expect(no("SELECT count(*) FROM order_line WHERE customer.region = 'North'")).toBe('asked')
    expect(no('SELECT product_no, sum(pieces) FROM order_line GROUP BY product_no QUALIFY rank() OVER (ORDER BY sum(pieces) DESC) <= 3')).not.toContain('is no table of this query')
  })
  test('a table with a row for each language, where WHERE takes one of them or the refusal says how', () => {
    const named = withNames()
    const both = ['SELECT article_name.name, sum(pieces) FROM order_line', 'SELECT n.name, sum(pieces) FROM order_line JOIN article_name n ON TRUE']
    for (const [query, called] of [[both[0]!, 'article_name'], [both[1]!, 'n']] as const) {
      expect([query, no(`${query} WHERE ${called}.language = 'E' GROUP BY 1`, named)]).toEqual([query, 'asked'])
      expect(no(`${query} WHERE 'E' = ${called}.language AND pieces > 1 GROUP BY 1`, named)).toBe('asked')
      for (const where of ['', `WHERE ${called}.language <> 'E'`, `WHERE ${called}.language = 'E' OR pieces > 1`]) expect([query, where, no(`${query} ${where} GROUP BY 1`, named)]).toEqual([query, where, expect.stringContaining(`${called} has a row for each language. Take one of them with ${called}.language = 'D'.`)])
    }
    // a number that cannot be split by the product in any language is not helped by one of them
    for (const where of ['', "WHERE article_name.language = 'E'"]) {
      const says = no(`SELECT article_name.name, turnover FROM product JOIN article_name ON article_name.product_no = product.product_no ${where} GROUP BY 1`, named)
      expect([where, says]).toEqual([where, expect.stringContaining('cannot be split by')])
      expect([where, says.includes('Take one of them')]).toEqual([where, false])
    }
    // a list would show each product once for each language, without a word about it
    expect(no('SELECT product_no, article_name.name FROM product', named)).toContain('"article_name" is no table of this query')
    expect(no("SELECT product_no, article_name.name FROM product WHERE article_name.language = 'E'", named)).toBe('asked')
  })
  test('a join whose ON names a table that stands nowhere, or nothing but its own', () => {
    const byRegion = 'SELECT customer.region, sum(order_line.pieces) AS pieces FROM order_line'
    const whole = `${byRegion} LEFT JOIN order ON order.order_no = order_line.order_no JOIN customer ON order.buyer_no = customer.account_no`
    expect(asked(`${byRegion} JOIN customer ON order.buyer_no = customer.account_no GROUP BY 1`)).toEqual(asked(`${whole} GROUP BY 1`))
    // the same as in WHERE, where no row of the first table would stay without it
    const north = asked(`${byRegion} LEFT JOIN order ON order.order_no = order_line.order_no LEFT JOIN customer ON customer.account_no = order.buyer_no WHERE customer.region = 'North' GROUP BY 1`)
    for (const query of [`${byRegion} JOIN customer ON customer.region = 'North' GROUP BY 1`, `${byRegion} JOIN customer c ON c.region = 'North' GROUP BY 1`.replaceAll('customer.region', 'c.region')]) expect([query, asked(query)]).toEqual([query, north])
    // with LEFT JOIN each row stays, and it says another thing than WHERE
    expect(no(`${byRegion} LEFT JOIN customer ON customer.region = 'North' GROUP BY 1`)).not.toBe('asked')
    expect(no(`${byRegion} JOIN customer ON claim.client_ref = customer.account_no GROUP BY 1`)).toContain('"claim" is no table of this query')
    expect(no(`${byRegion} JOIN customer ON nowhere.x = customer.account_no GROUP BY 1`)).toContain('nowhere')
  })
  test('not where two ways are equally short, where a row leads to several, where a link holds for some rows alone, or where it is too far', () => {
    const query = 'SELECT customer.region, sum(order_line.pieces) FROM order_line GROUP BY 1'
    expect(no(query)).toBe('asked')
    for (const askable of [withLinks(link('sent-to', ['order', 'channel'], ['customer', 'region'])), { ...ALL, links: ALL.links.map((one) => (one.id === 'order-buyer' ? { ...one, many: 'both' as const } : one)) }, { ...ALL, links: ALL.links.map((one) => (one.id === 'line-order' ? { ...one, when: {} as never } : one)) }]) expect(no(query, askable)).toContain('"customer" is no table of this query')
    expect(no('SELECT order_line.pieces, count(*) FROM order GROUP BY 1')).toContain('"order_line" is no table of this query')
    const chain = withLinks(link('1', ['customer', 'country'], ['rate', 'currency']), link('2', ['rate', 'kind'], ['target', 'region']))
    expect([no('SELECT rate.kind, count(*) FROM order_line GROUP BY 1', chain), no('SELECT target.month, count(*) FROM order_line GROUP BY 1', chain)]).toEqual(['asked', 'asked'])
    const longer: Askable = { ...chain, links: [...chain.links, link('3', ['target', 'month'], ['letter', 'id'])] }
    expect(no('SELECT letter.stars, count(*) FROM order_line GROUP BY 1', longer)).toContain('"letter" is no table of this query')
  })
  test('a column without its table is never looked for in another one: whoever asks for a day that orders do not have would get that of their customers', () => {
    expect(no("SELECT count(*) FROM order WHERE since >= DATE '2026-01-01'")).toContain('There is no column "since" in order. There is account.since and customer.since.')
    expect(no('SELECT region, count(*) FROM order GROUP BY region')).toContain('There is account.region and target.region and customer.region. Write it with its table, such as customer.region, everywhere in the query. The tables between are brought along.')
    expect(no('SELECT customer.region, count(*) FROM order GROUP BY customer.region')).toBe('asked')
    // the table itself, where one of its columns was meant
    expect(no('SELECT article_name FROM article_name', withNames())).toContain('article_name is the table here, and no column of it.')
    // a table to which no link leads is no help
    expect(no('SELECT region, count(*) FROM order GROUP BY region', { ...ALL, links: [] })).not.toContain('Write it with its table')
  })
  test('rows that nobody asked to count are never put in front of a sum of somebody', () => {
    expect(no('SELECT customer.region, turnover, sum(product.cost) FROM product GROUP BY 1')).not.toBe('asked')
    expect(no('SELECT customer.region, turnover, count(*) FROM product GROUP BY 1')).not.toBe('asked')
  })
  test('what is wrong with the tables brought along is said, and not that they are missing', () => {
    expect(no('SELECT order.net_amount, sum(pieces) FROM order_line GROUP BY 1')).toBe(no('SELECT order.net_amount, sum(pieces) FROM order_line JOIN order ON order.order_no = order_line.order_no GROUP BY 1'))
    const closed = { ...ALL, tables: ALL.tables.map((one) => (one.id === 'order' ? { ...one, seen: null } : one)) }
    expect(no('SELECT customer.region, sum(order_line.pieces) FROM order_line GROUP BY 1', closed)).toContain('may see no row of "order"')
  })
  test('what can be asked as it stands stays as it is', () => {
    expect(asked('SELECT region, count(*) FROM order GROUP BY region', ASKABLE)).toEqual(asked('SELECT order.region, count(*) FROM order GROUP BY 1', ASKABLE))
    expect(no('SELECT count(*) FROM order JOIN customer ON TRUE', { ...ALL, links: [] })).not.toBe('asked')
  })
})

test('another table with the same groups that lies nearer', () => {
  const regions = withLinks(link('of-customer', ['customer', 'region'], ['target', 'region']), link('of-order', ['order', 'channel'], ['target', 'region']))
  const nearer = (query: string, askable: Askable = regions) => { const found = check(query, askable); return found.ok ? nearerGroup(found.question, askable) : found }
  const query = 'SELECT customer.region, turnover FROM order JOIN customer ON customer.account_no = order.buyer_no GROUP BY 1'
  expect(nearer(query)).toEqual({ column: 'customer.region', without: 'customer', by: 'target', on: 'order.channel = target.region' })
  expect([nearer(query, ALL), nearer(query.replace('region', 'country')), nearer('SELECT channel, turnover FROM order GROUP BY 1'), nearer('SELECT customer.region, count(*) FROM customer GROUP BY 1')]).toEqual([null, null, null, null])
})
