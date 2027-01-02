/**
 * What is worked out of the lines of an answer (#2481): the share of each region, a sum that grows, the average of the months, the middle invoice, what the largest customers bought together. Over one
 * database, over two, and of a number of the company. What is right is worked out here from the lists, in cents.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { type AcrossWorld, acrossWorld, ENTRIES, INVOICES, regionOf } from './across-world.ts'

let a: AcrossWorld
beforeAll(async () => { a = await acrossWorld() }, 120_000)
afterAll(async () => { await a?.close() }, 60_000)
beforeEach(async () => { await a.reset() })

/** The customer of the invoices that a test adds. */
const INVOICE_OF = '0000000001'
const shown = (value: number, digits = 4): string => String(Number(value.toFixed(digits)))
const ALL = INVOICES.reduce((sum, { cents }) => sum + cents, 0)
/** Cents by something, the largest first. */
const by = (of: (invoice: (typeof INVOICES)[number]) => string): Array<[string, number]> => [...Map.groupBy(INVOICES, of)].map(([name, all]): [string, number] => [name, all.reduce((sum, { cents }) => sum + cents, 0)])
const rowsOf = async (query: string) => { const { question, answer } = await a.ask(query); return [question.message, answer?.rows ?? null] }
/** As each query asks it: of one table, of two systems, and as the number of the company. */
const REGIONS = [
  ['two systems', 'SELECT c.region, %s FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region ORDER BY c.region', 'sum(i.amount)'],
  ['a number of the company', 'SELECT region, %s FROM customer GROUP BY region ORDER BY region', 'turnover'],
] as const

test('the share of each region in all of them, over two systems and with the number of the company', async () => {
  const shares = by(({ customer }) => regionOf(customer)).toSorted().map(([region, cents]) => [region, shown((100 * cents) / ALL)])
  for (const [name, query, number] of REGIONS) expect([name, await rowsOf(query.replace('%s', `100 * ${number} / sum(${number}) OVER () AS share`))]).toEqual([name, [null, shares]])
  const { answer } = await a.ask(REGIONS[1][1].replace('%s', '100 * turnover / sum(turnover) OVER () AS share'))
  expect(answer!.columns.map(({ title, unit }) => [title, unit])).toEqual([['region', null], ['share', '%']])
  // nobody adds up shares
  expect([JSON.stringify(answer!.facts).includes('sum'), answer!.isCut]).toEqual([false, false])
})

test('by how many percent something has changed has no number where it was a loss before, over two systems and with the number of the company', async () => {
  // as if each region had cost the same: the smaller ones have made a loss
  const regions = by(({ customer }) => regionOf(customer)).toSorted()
  const costs = Math.round(ALL / regions.length / 100)
  const right = regions.map(([region, cents]) => [region, cents <= costs * 100 ? null : shown((100 * costs * 100) / (cents - costs * 100))])
  const lost = right.filter(([, value]) => value === null).length
  expect([lost > 0, lost < right.length]).toEqual([true, true])
  for (const [name, query, number] of REGIONS) {
    const { question, answer } = await a.ask(query.replace('%s', `100 * (${number} - (${number} - ${costs})) / (${number} - ${costs}) AS change`))
    expect([name, question.message, answer?.rows.map(([region, value]) => [region, value === null ? null : shown(Number(value))])]).toEqual([name, null, right])
    const why = answer!.notes.filter((note) => note.includes('has no number'))
    expect([name, why]).toEqual([name, [`"change" has no number in ${lost} of these ${right.length} lines, because what it has changed from is 0 or less there, and from that nothing changes by a percentage. Say so, and do not write 0.`]])
  }
})

test('of the customers with the largest sums, out of more lines than an answer shows', async () => {
  // no line of an answer is left for a share of the whole when the source gives a few at once
  await a.limits(a.erp, { rows: 50 })
  const largest = by(({ customer }) => String(customer).padStart(10, '0')).toSorted(([a_, a1], [b_, b1]) => b1 - a1 || (a_ < b_ ? -1 : 1)).slice(0, 10)
  const LIST = 'SELECT i.customer_no, 100 * sum(i.amount) / sum(sum(i.amount)) OVER () AS share FROM invoice i GROUP BY i.customer_no ORDER BY share DESC, i.customer_no LIMIT 10'
  const list = await a.ask(LIST)
  expect([list.question.message, list.answer?.rows, list.answer?.isCut]).toEqual([null, largest.map(([no, cents]) => [no, shown((100 * cents) / ALL)]), true])
  const together = largest.reduce((sum, [, cents]) => sum + cents, 0)
  expect(await rowsOf(`SELECT sum(share) AS together FROM (${LIST})`)).toEqual([null, [[shown((100 * together) / ALL)]]])
  // and the sum of them alone asks for no more than these
  const sum = await a.ask('SELECT sum(bought) AS together FROM (SELECT i.customer_no, sum(i.amount) AS bought FROM invoice i GROUP BY i.customer_no ORDER BY bought DESC, i.customer_no LIMIT 10)')
  expect([sum.question.message, sum.answer?.rows, sum.answer?.notes, sum.question.parts.map(({ rows }) => rows! <= 11)]).toEqual([null, [[shown(together / 100, 2)]], ['Worked out of 10 lines, one for each "customer_no".', 'The company has a number of its own for this: turnover (Turnover).'], [true]])
  // the first lines are the same when the order is no order of the source, and not one of the keys
  const alone = await a.ask('SELECT i.customer_no, turnover, 100 * turnover / sum(turnover) OVER () AS share FROM invoice i GROUP BY i.customer_no ORDER BY turnover DESC, i.customer_no LIMIT 10')
  expect([alone.question.message, alone.answer?.rows]).toEqual([null, largest.map(([no, cents]) => [no, shown(cents / 100, 2), shown((100 * cents) / ALL)])])
  // and when the source gives fewer of them at once than are wanted, there is no number made of a part
  const few = await a.ask('SELECT avg(bought) AS average FROM (SELECT i.customer_no, sum(i.amount) AS bought FROM invoice i GROUP BY i.customer_no ORDER BY bought DESC LIMIT 60)')
  expect([few.question.state, few.question.reason, few.question.message, few.answer]).toEqual(['over_limit', 'too_much', expect.stringContaining('worked out of all lines'), null])
}, 30_000)

test('the average and the middle of the months, and a sum that grows from month to month', async () => {
  const months = by(({ no }) => `2026-${String(1 + (no % 12)).padStart(2, '0')}`).toSorted().map(([, cents]) => cents)
  const sorted = months.toSorted((x, y) => x - y)
  for (const number of ['turnover', 'sum(amount)']) {
    const LINES = `SELECT date_trunc('month', sent_on) AS month, ${number} AS bought FROM invoice WHERE during(sent_on, '2026') GROUP BY 1`
    const { question, answer } = await a.ask(`SELECT avg(bought) AS average, median(bought) AS middle, max(bought) AS most, count(*) AS months FROM (${LINES})`)
    expect([number, question.message, answer?.rows]).toEqual([number, null, [[shown(ALL / 12 / 100, 2), shown((sorted[5]! + sorted[6]!) / 200, 2), shown(sorted[11]! / 100, 2), '12']]])
    expect(answer!.notes).toContain('Worked out of 12 lines, one for each "month".')
    let sum = 0
    const grown = await a.ask(`SELECT date_trunc('month', sent_on) AS month, sum(${number}) OVER (ORDER BY date_trunc('month', sent_on)) AS so_far FROM invoice WHERE during(sent_on, '2026') GROUP BY 1 ORDER BY 1`)
    expect([number, grown.answer?.rows.map(([, value]) => value)]).toEqual([number, months.map((cents) => shown((sum += cents) / 100, 2))])
  }
})

test('the middle one of all invoices', async () => {
  const sorted = INVOICES.map(({ cents }) => cents).toSorted((x, y) => x - y), half = sorted.length / 2
  expect(await rowsOf('SELECT median(amount) FROM invoice')).toEqual([null, [[shown((sorted[half - 1]! + sorted[half]!) / 200, 2)]]])
})

test('the largest, the middle and the average of more lines than an answer shows, and no number when there are too many', async () => {
  // an invoice is a line of its own, and there are more than 10,000 of them
  const ask = (part: string) => [`SELECT ${part} FROM (SELECT no, turnover AS worth FROM invoice GROUP BY no)`, `SELECT ${part} FROM (SELECT no, sum(amount) AS worth FROM invoice GROUP BY no)`]
  const more = (from: number, to: number) => a.erpShop.admin.query(`insert into sales.invoices select no, '${INVOICE_OF}', no / 100.0, '2026-03-01' from generate_series(${from}, ${to}) no`)
  try {
    await more(100_001, 112_000)
    const all = [...INVOICES.map(({ cents }) => cents), ...Array.from({ length: 12_000 }, (_, at) => 100_001 + at)].toSorted((x, y) => x - y), half = all.length / 2
    const sum = all.reduce((so, cents) => so + cents, 0)
    for (const query of ask('max(worth) AS most, median(worth) AS middle, avg(worth) AS average, count(*) AS n')) {
      const { question, answer } = await a.ask(query)
      expect([query, question.message, answer?.rows]).toEqual([query, null, [[shown(all.at(-1)! / 100, 2), shown((all[half - 1]! + all[half]!) / 200, 2), shown(sum / all.length / 100, 2), String(all.length)]]])
    }
    await more(200_001, 240_000)
    for (const query of ask('max(worth) AS most')) {
      const { question, answer } = await a.ask(query)
      expect([query, question.state, question.reason, question.message, answer]).toEqual([query, 'over_limit', 'too_much', expect.stringContaining('50,000'), null])
    }
  } finally { await a.erpShop.admin.query('delete from sales.invoices where no > 100000') }
}, 120_000)

test('what means nothing is refused with the way to ask it, and no source is asked', async () => {
  const { question } = await a.ask('SELECT sum(share) FROM (SELECT c.region, 100 * sum(i.amount) FILTER (WHERE i.amount > 100) / sum(i.amount) AS share FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region)')
  expect([question.state, question.reason, question.message, question.parts]).toEqual(['refused', 'not_understood', expect.stringContaining('cannot be added up'), []])
})

/** What the database itself works out of the same words. `%t`: the table, as the map and as the database calls it. */
const AS_THE_DATABASE = [
  "SELECT date_trunc('month', sent_on) AS m, sum(amount) AS s, 100 * sum(amount) / sum(sum(amount)) OVER () AS p FROM %t GROUP BY 1 ORDER BY p DESC, 1",
  "SELECT date_trunc('month', sent_on) AS m, sum(sum(amount)) OVER (ORDER BY date_trunc('month', sent_on)) AS r, count(*) AS n FROM %t GROUP BY 1 ORDER BY r DESC",
  "SELECT date_trunc('month', sent_on) AS m, sum(sum(amount)) OVER (ORDER BY date_trunc('month', sent_on) DESC) AS r FROM %t GROUP BY 1 ORDER BY 1 LIMIT 5",
  'SELECT customer_no, sum(amount) - avg(sum(amount)) OVER () AS d FROM %t GROUP BY customer_no ORDER BY d, customer_no LIMIT 30',
  "SELECT customer_no, date_trunc('month', sent_on) AS m, 100 * sum(amount) / sum(sum(amount)) OVER (PARTITION BY customer_no) AS p FROM %t GROUP BY 1, 2 ORDER BY p DESC, 1, 2 LIMIT 40",
  "SELECT customer_no, date_trunc('month', sent_on) AS m, sum(sum(amount)) OVER (PARTITION BY customer_no ORDER BY date_trunc('month', sent_on)) AS r FROM %t GROUP BY 1, 2 ORDER BY 1 DESC, 2 LIMIT 40",
  'SELECT customer_no, max(sum(amount)) OVER () - sum(amount) AS behind, count(*) OVER () AS n FROM %t GROUP BY customer_no ORDER BY behind, customer_no LIMIT 20',
  'SELECT no, amount, 100 * amount / sum(amount) OVER () AS p FROM %t ORDER BY amount DESC, no LIMIT 15',
  'SELECT avg(s) AS a, min(s) AS b, max(s) AS c, count(*) AS d, sum(s) AS e FROM (SELECT customer_no, sum(amount) AS s FROM %t GROUP BY customer_no) x',
  'SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY s) AS m FROM (SELECT customer_no, sum(amount) AS s FROM %t GROUP BY customer_no) x',
  "SELECT max(s) - min(s) AS d, 100 * max(s) / sum(s) AS p FROM (SELECT date_trunc('month', sent_on) AS m, sum(amount) AS s FROM %t GROUP BY 1) x",
  'WITH few AS (SELECT customer_no, sum(amount) AS s FROM %t GROUP BY customer_no ORDER BY s DESC, customer_no LIMIT 7) SELECT avg(s) AS a, sum(s) AS b FROM few',
  'SELECT sum(p) AS together FROM (SELECT customer_no, 100 * sum(amount) / sum(sum(amount)) OVER () AS p FROM %t GROUP BY customer_no ORDER BY p DESC, customer_no LIMIT 25) x',
  'SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY amount) AS m FROM %t',
  'SELECT avg(n) AS a FROM (SELECT sent_on, count(*) AS n FROM %t GROUP BY sent_on) x',
  'SELECT sum(s) AS none FROM (SELECT customer_no, sum(amount) AS s FROM %t WHERE amount < 0 GROUP BY customer_no) x',
]
test('the same words say the same to a database, and the order of the lines is the same', async () => {
  const isNumber = (value: unknown): boolean => /^-?\d+(\.\d+)?$/.test(String(value))
  // a month is its first day here, and an answer has fewer digits
  const isSame = (is: unknown, wanted: unknown): boolean => is === wanted || (isNumber(is) && isNumber(wanted) ? Math.abs(Number(is) - Number(wanted)) <= 0.0051 : is !== null && String(is).slice(0, 7) === wanted)
  const wrong: unknown[] = []
  for (const query of AS_THE_DATABASE) {
    const { rows } = await a.erpShop.admin.query({ text: query.replace('%t', 'sales.invoices').replaceAll("date_trunc('month', sent_on)", "to_char(date_trunc('month', sent_on), 'YYYY-MM')"), rowMode: 'array' })
    const { question, answer } = await a.ask(query.replace('%t', 'invoice').replace(') x', ')'))
    const [is, wanted] = [answer?.rows ?? [], rows as unknown[][]]
    if (answer === null || is.length !== wanted.length || !is.every((line, at) => line.every((value, n) => isSame(value, wanted[at]![n])))) wrong.push([query, question.message, is.slice(0, 3), wanted.slice(0, 3)])
  }
  expect(wrong).toEqual([])
}, 60_000)

test('an amount that may be shown and not added up has an average and a middle, over one system and over two, and no sum', async () => {
  const { fields } = ENTRIES['object/invoice'] as { fields: Record<string, object> }
  await a.change('object/invoice', { fields: { ...fields, amount: { ...fields.amount, agents_may: ['show'] } } })
  const averages = [...Map.groupBy(INVOICES, ({ customer }) => regionOf(customer))].map(([region, all]) => [region, shown(all.reduce((sum, { cents }) => sum + cents, 0) / all.length / 100, 2)]).toSorted(([x], [y]) => (x! < y! ? -1 : 1))
  const two = await a.ask(REGIONS[0][1].replace('%s', 'avg(i.amount) AS average'))
  expect([two.question.message, two.answer?.rows.map(([region, value]) => [region, shown(Number(value), 2)])]).toEqual([null, averages])
  const one = await a.ask('SELECT avg(amount) AS average FROM invoice')
  expect([one.question.message, one.answer?.rows.map(([value]) => shown(Number(value), 2))]).toEqual([null, [shown(ALL / INVOICES.length / 100, 2)]])
  expect((await a.ask('SELECT median(amount) AS middle FROM invoice')).question.message).toBeNull()
  for (const query of ['SELECT sum(amount) FROM invoice', 'SELECT sum(amount) FROM (SELECT no, amount FROM invoice)']) expect([query, (await a.ask(query)).question.message]).toEqual([query, expect.stringContaining('may not be added up')])
})
