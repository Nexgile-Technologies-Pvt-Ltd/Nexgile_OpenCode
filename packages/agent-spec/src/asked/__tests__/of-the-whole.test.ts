/** The share of each line, as most models write it: refused, and the small one gave up over it (#2481). */
import { describe, expect, test } from 'bun:test'
import { company, object } from '../../meanings/across/__tests__/company.ts'
import { type Askable, askableOf, checkQuestion, parseQuery } from '../index.ts'
import { OF_OTHER_ROWS } from '../of-the-whole.ts'

const show = (more: object = {}) => ({ type: 'string', agents_may: ['show', 'group'], ...more }) as never
const amount = { type: 'string', format: 'decimal', currency: 'EUR', agents_may: ['show', 'add_up'] } as never
const BILL = askableOf({
  objects: { bill: object('bill', 'erp', ['no'], { no: show(), kind: show(), branch: show(), day: show({ format: 'date' }), net: amount, cost: amount, pieces: { type: 'integer', agents_may: ['show', 'group', 'add_up'] } as never }) }, links: {}, numbers: {}, things: {}, matches: {}, examples: {},
} as never, ['bill'], () => true, ['sales'], { things: [], connections: ['erp'] })
const map = company()
const ALL = askableOf({ ...map, examples: {} }, Object.keys(map.objects), () => true, ['sales'], { things: Object.keys(map.things), connections: ['crm', 'erp', 'support', 'warehouse'] })
/** What comes out without the places in the text, or what is wrong with it. */
const made = (query: string, askable: Askable = BILL): unknown => {
  const found = checkQuestion(query, askable, { today: '2026-12-31', limit: 50, overLines: 1_000 })
  return found.ok ? JSON.parse(JSON.stringify({ ...found.question, notes: [] }, (key, value: unknown) => ((key === 'from' || key === 'to') && typeof value === 'number' ? undefined : value))) : found.problems.map(({ message }) => message).join(' ')
}
const isSame = (one: string, other: string, askable?: Askable): void => { const right = made(other, askable); expect([other, typeof right]).toEqual([other, 'object']); expect([one, made(one, askable)]).toEqual([one, right]) }

describe('a SELECT in a column that takes the same rows is the whole of them', () => {
  const RIGHT = 'SELECT branch, 100 * sum(net) / sum(sum(net)) OVER () AS share FROM bill'
  test('a sum, with what stands around it', () => {
    isSame('SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill) AS share FROM bill GROUP BY branch', `${RIGHT} GROUP BY branch`)
    isSame('SELECT b.branch, 100 * sum(b.net) / (SELECT sum(x.net) FROM bill AS x) AS share FROM bill b GROUP BY b.branch', 'SELECT b.branch, 100 * sum(b.net) / sum(sum(b.net)) OVER () AS share FROM bill b GROUP BY b.branch')
    isSame('SELECT branch, 100 * sum(net) / (SELECT sum(bill.net) / 1 FROM bill) AS share FROM bill GROUP BY branch', 'SELECT branch, 100 * sum(net) / (sum(sum(net)) OVER () / 1) AS share FROM bill GROUP BY branch')
    isSame('SELECT branch, 100 * sum(net) / (SELECT nullif(sum(net), 0) FROM bill) AS share FROM bill GROUP BY branch', `${RIGHT} GROUP BY branch`)
    isSame('SELECT branch, round(100 * sum(net) / (SELECT sum(net) FROM bill), 1) AS share, (SELECT sum(net) FROM bill) AS whole FROM bill GROUP BY branch ORDER BY share DESC', 'SELECT branch, round(100 * sum(net) / sum(sum(net)) OVER (), 1) AS share, sum(sum(net)) OVER () AS whole FROM bill GROUP BY branch ORDER BY share DESC')
  })
  test('the same conditions, in whatever order they stand and whatever the table is called', () => {
    const own = "WHERE during(day, '2026') AND kind <> 'X'"
    for (const inside of [own, "WHERE kind <> 'X' AND during(day, '2026')", "WHERE bill.KIND <> 'X' AND during(bill.day, '2026')"]) isSame(`SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill ${inside}) AS share FROM bill ${own} GROUP BY branch`, `${RIGHT} ${own} GROUP BY branch`)
  })
  test('how many there are, the smallest and the largest', () => {
    isSame('SELECT branch, 100 * count(*) / (SELECT count(*) FROM bill) AS share FROM bill GROUP BY branch', 'SELECT branch, 100 * count(*) / sum(count(*)) OVER () AS share FROM bill GROUP BY branch')
    isSame('SELECT branch, max(net) - (SELECT max(net) FROM bill) AS off FROM bill GROUP BY branch', 'SELECT branch, max(net) - max(max(net)) OVER () AS off FROM bill GROUP BY branch')
    isSame("SELECT branch, sum(net) / (SELECT sum(net) FILTER (WHERE kind = 'R') FROM bill) AS x FROM bill GROUP BY branch", "SELECT branch, sum(net) / sum(sum(net) FILTER (WHERE kind = 'R')) OVER () AS x FROM bill GROUP BY branch")
  })
  test('the groups that HAVING leaves out are in the whole all the same', () => {
    isSame('SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill) AS share FROM bill GROUP BY branch HAVING sum(net) > 100', `${RIGHT} GROUP BY branch QUALIFY sum(net) > 100`)
    isSame('SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill) AS share FROM bill GROUP BY branch HAVING count(*) > 3 QUALIFY rank() OVER (ORDER BY sum(net) DESC) < 3', `${RIGHT} GROUP BY branch QUALIFY count(*) > 3 AND rank() OVER (ORDER BY sum(net) DESC) < 3`)
    isSame('WITH whole AS (SELECT sum(net) AS w FROM bill) SELECT branch, 100 * sum(net) / (SELECT w FROM whole) AS share FROM bill GROUP BY branch HAVING sum(net) > 100', `${RIGHT} GROUP BY branch QUALIFY sum(net) > 100`)
    // whoever writes OVER has said of which ones
    expect(made(`${RIGHT} GROUP BY branch HAVING sum(net) > 100`)).not.toEqual(made(`${RIGHT} GROUP BY branch QUALIFY sum(net) > 100`))
  })
  test('of rows that stand there one by one', () => {
    isSame('SELECT no, 100 * net / (SELECT sum(net) FROM bill) AS share FROM bill', 'SELECT no, 100 * net / sum(net) OVER () AS share FROM bill')
    isSame('SELECT no, net - (SELECT avg(net) FROM bill) AS off, (SELECT count(*) FROM bill) AS n FROM bill', 'SELECT no, net - avg(net) OVER () AS off, count(*) OVER () AS n FROM bill')
  })
  test('a number of the company, and tables that are joined', () => {
    isSame('SELECT channel, 100 * turnover / (SELECT turnover FROM order) AS share FROM order GROUP BY channel', 'SELECT channel, 100 * turnover / sum(turnover) OVER () AS share FROM order GROUP BY channel', ALL)
    const both = 'FROM order_line l JOIN order o ON l.order_no = o.order_no'
    isSame(`SELECT o.channel, 100 * sum(l.pieces) / (SELECT sum(i.pieces) FROM order_line i JOIN order k ON i.order_no = k.order_no) AS share ${both} GROUP BY o.channel`, `SELECT o.channel, 100 * sum(l.pieces) / sum(sum(l.pieces)) OVER () AS share ${both} GROUP BY o.channel`, ALL)
  })
  test('written with WITH', () => {
    isSame('WITH whole AS (SELECT sum(net) AS w FROM bill) SELECT branch, 100 * sum(net) / (SELECT w FROM whole) AS share, (SELECT w FROM whole) AS w FROM bill GROUP BY branch', 'SELECT branch, 100 * sum(net) / sum(sum(net)) OVER () AS share, sum(sum(net)) OVER () AS w FROM bill GROUP BY branch')
    isSame('WITH b AS (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) SELECT branch, t, 100 * t / (SELECT sum(t) FROM b) AS share, t - (SELECT avg(t) FROM b) AS off FROM b', 'WITH b AS (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) SELECT branch, t, 100 * t / sum(t) OVER () AS share, t - avg(t) OVER () AS off FROM b')
  })
})

describe('of other rows nothing is guessed', () => {
  test('and the way to write it is said', () => {
    for (const query of [
      "SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill) AS share FROM bill WHERE kind = 'R' GROUP BY branch", "SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill WHERE kind = 'X') AS share FROM bill WHERE kind = 'R' GROUP BY branch",
      "SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill WHERE kind = 'R' OR kind = 'X') AS share FROM bill WHERE kind = 'X' OR kind = 'G' GROUP BY branch",
      'SELECT branch, 100 * sum(net) / (SELECT sum(net) FROM bill GROUP BY kind) AS share FROM bill GROUP BY branch', 'SELECT branch, sum(net) / (SELECT avg(net) FROM bill) AS x FROM bill GROUP BY branch', 'SELECT branch, count(*) / (SELECT count(DISTINCT kind) FROM bill) AS x FROM bill GROUP BY branch',
      'SELECT branch, sum(net) / (SELECT 1) AS x FROM bill GROUP BY branch', 'SELECT branch, sum(net) / (SELECT (SELECT sum(net) FROM bill) FROM bill) AS x FROM bill GROUP BY branch', 'SELECT branch, sum(net) / (SELECT lower(kind) FROM bill) AS x FROM bill GROUP BY branch',
      "WITH whole AS (SELECT sum(net) AS w FROM bill WHERE kind = 'X') SELECT branch, 100 * sum(net) / (SELECT w FROM whole) AS share FROM bill GROUP BY branch", 'WITH b AS (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) SELECT branch, t / (SELECT sum(net) FROM bill) AS share FROM b',
      "WITH b AS (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) SELECT branch, t / (SELECT sum(t) FROM b WHERE branch = 'N') AS share FROM b", 'SELECT branch, t / (SELECT sum(net) FROM bill) AS share FROM (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) x',
      "SELECT branch, sum(net) / (SELECT sum(net) FROM bill WHERE kind = 'R' OR branch = 'X') AS x FROM bill WHERE kind = 'R' AND branch = 'X' GROUP BY branch", 'SELECT no, net / (SELECT net FROM bill) AS x FROM bill',
      // what stands in WITH is more than one line, or not all of it is taken
      ...['GROUP BY branch', 'HAVING sum(net) > 1', 'LIMIT 1'].map((more) => `WITH whole AS (SELECT sum(net) AS w FROM bill ${more}) SELECT branch, sum(net) / (SELECT w FROM whole) AS x FROM bill GROUP BY branch`),
      'WITH whole AS (SELECT DISTINCT sum(net) AS w FROM bill) SELECT branch, sum(net) / (SELECT w FROM whole) AS x FROM bill GROUP BY branch',
      ...['WHERE w > 5', 'JOIN bill ON w = net'].map((more) => `WITH whole AS (SELECT sum(net) AS w FROM bill) SELECT branch, sum(net) / (SELECT w FROM whole ${more}) AS x FROM bill GROUP BY branch`),
      "WITH b AS (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) SELECT branch, t / (SELECT sum(t) FILTER (WHERE branch = 'N') FROM b) AS share FROM b",
      // WHERE takes lines away before OVER looks at them
      'WITH b AS (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) SELECT branch, t / (SELECT sum(t) FROM b) AS share FROM b WHERE t > 5', 'WITH b AS (SELECT branch, sum(net) AS t FROM bill GROUP BY branch) SELECT branch, t / (SELECT sum(t) FROM b) AS share FROM b QUALIFY t > 5',
      'SELECT no, sum(net) / (SELECT sum(net) FILTER (WHERE kind = \'R\') FROM bill) AS x FROM bill',
    ]) expect([query, made(query)]).toEqual([query, OF_OTHER_ROWS])
    const [both, inside] = ['SELECT o.channel, sum(l.pieces) / (SELECT sum(i.pieces) FROM order_line i', 'AS x FROM order_line l']
    for (const query of [`${both} LEFT JOIN order k ON i.order_no = k.order_no) ${inside} JOIN order o ON l.order_no = o.order_no GROUP BY o.channel`, `${both} JOIN order k ON i.order_no = k.order_no) ${inside} JOIN order o ON l.order_no = o.channel GROUP BY o.channel`, `${both}) ${inside} JOIN order o ON l.order_no = o.order_no GROUP BY o.channel`]) expect([query, made(query, ALL)]).toEqual([query, OF_OTHER_ROWS])
    // in WHERE and HAVING it chooses rows, and a sentence about shares leads away from that
    for (const query of ['SELECT branch FROM bill WHERE net > (SELECT avg(net) FROM bill)', 'SELECT branch, sum(net) / (SELECT sum(net) FROM bill) AS x FROM bill GROUP BY branch HAVING sum(net) > (SELECT avg(net) FROM bill)']) expect([query, String(made(query)).startsWith('A query cannot stand in another one. Bring the tables together with JOIN')]).toEqual([query, true])
    // a column alone is no whole
    expect(made('SELECT branch, sum(net) / (SELECT net FROM bill) AS x FROM bill GROUP BY branch')).toBeString()
    // a WITH that nothing takes stays a mistake
    expect(made('WITH whole AS (SELECT sum(net) AS w FROM bill) SELECT branch, sum(net) AS t FROM bill GROUP BY branch')).toContain('Two SELECTs never stand beside each other')
    // and where nothing is worked out of lines there is none
    const alone = parseQuery('SELECT sum(net) / (SELECT sum(net) FROM bill) AS x FROM bill')
    expect(alone.ok ? '' : alone.problem.message).toStartWith('A query cannot stand in another one. Bring the tables together with JOIN, or ask twice.')
  })
})

describe('sum(net) OVER () beside GROUP BY', () => {
  test('is the sum of the sums', () => {
    isSame('SELECT branch, 100 * sum(net) / sum(net) OVER () AS share FROM bill GROUP BY branch', 'SELECT branch, 100 * sum(net) / sum(sum(net)) OVER () AS share FROM bill GROUP BY branch')
    isSame('SELECT branch, kind, 100 * sum(bill.net) / sum(bill.net) OVER (PARTITION BY branch) AS share FROM bill GROUP BY branch, kind ORDER BY sum(net) OVER () DESC', 'SELECT branch, kind, 100 * sum(bill.net) / sum(sum(bill.net)) OVER (PARTITION BY branch) AS share FROM bill GROUP BY branch, kind ORDER BY sum(sum(net)) OVER () DESC')
    isSame('SELECT branch, sum(net - cost) / sum(net - cost) OVER () AS share FROM bill GROUP BY branch', 'SELECT branch, sum(net - cost) / sum(sum(net - cost)) OVER () AS share FROM bill GROUP BY branch')
    isSame('SELECT branch, sum(net) AS t FROM bill GROUP BY branch QUALIFY sum(net) / sum(net) OVER () > 0.1', 'SELECT branch, sum(net) AS t FROM bill GROUP BY branch QUALIFY sum(net) / sum(sum(net)) OVER () > 0.1')
  })
  test('and what has a meaning of its own stays', () => {
    isSame('SELECT branch, sum(net) AS net, sum(net) OVER () AS whole FROM bill GROUP BY branch', 'SELECT branch, sum(net) AS net, sum(sum(net)) OVER () AS whole FROM bill GROUP BY branch')
    isSame('SELECT branch, sum(net - cost) AS net, sum(net) OVER () AS whole FROM bill GROUP BY branch', 'SELECT branch, sum(net - cost) AS net, sum(sum(net - cost)) OVER () AS whole FROM bill GROUP BY branch')
    expect(made('SELECT pieces, sum(pieces) OVER () AS whole FROM bill GROUP BY pieces')).not.toEqual(made('SELECT pieces, sum(sum(pieces)) OVER () AS whole FROM bill GROUP BY pieces'))
    isSame('SELECT channel, sum(turnover) OVER () AS whole FROM order GROUP BY channel', 'SELECT channel, sum(turnover()) OVER () AS whole FROM order GROUP BY channel', ALL)
    expect(made('SELECT no, net / sum(net) OVER () AS share FROM bill')).toBeObject()
    for (const query of ['SELECT branch, sum(net) / avg(net) OVER () AS x FROM bill GROUP BY branch', 'SELECT branch, sum(net) / sum(DISTINCT net) OVER () AS x FROM bill GROUP BY branch', 'SELECT net, sum(net) OVER () AS x FROM bill GROUP BY net']) expect([query, typeof made(query)]).toEqual([query, 'string'])
  })
})
