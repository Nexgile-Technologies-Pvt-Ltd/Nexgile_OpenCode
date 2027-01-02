/** What is worked out of the lines of a question (#2481): shares, sums that grow, the average of months, the middle one. Of one system and of two, for each person of their own rows, and never of a part of the lines. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { ActionResult } from '../../contracts/index.ts'
import { type AskedWorld, askedWorld } from './asked-world.ts'

let w: AskedWorld
beforeAll(async () => { w = await askedWorld(1_200, { isAcross: true }) }, 120_000)
afterAll(() => w?.drop(), 60_000)

type Lines = Array<Array<string | null>>
const outputOf = (result: ActionResult) => (result as unknown as { output: { columns: Array<Record<string, string>>; rows: Lines; notes?: string[] }; message?: string }).output
async function asked(person: string, query: string) {
  const { result, scope } = await w.ask(person, query)
  expect([query, result.kind, (result as { message?: string }).message]).toEqual([query, 'done', undefined])
  return { ...outputOf(result), result, scope }
}
const shown = (value: number, digits: number): string => String(Number(value.toFixed(digits)))
const sumOf = (rows: Lines, at = 1): number => rows.reduce((sum, row) => sum + Math.round(Number(row[at] ?? 0) * 100), 0) / 100

const BY_REGION = 'select region, turnover%s from order group by region order by region'
const BY_SEGMENT = 'select c.segment, turnover%s from order o join customer c on o.customer = c.customer_no group by c.segment order by 1'
const MONTHS = "select date_trunc('month', order_day) as month, turnover%s from order where during(order_day, 'last year') group by 1 order by 1"

test('the share of each line, of one system and of two, is the share of what this person may see', async () => {
  const seen = new Map<string, number>()
  for (const person of ['olivia', 'mia']) {
    for (const query of [BY_REGION, BY_SEGMENT]) {
      const plain = await asked(person, query.replace('%s', ''))
      const { rows, columns, scope } = await asked(person, query.replace('%s', ', 100 * turnover / sum(turnover) over () as share'))
      const all = sumOf(plain.rows)
      expect(rows.map(([name, value]) => [name, value])).toEqual(plain.rows.map(([name, value]) => [name, value]))
      for (const [, value, share] of rows) expect(Math.abs(Number(share) - (100 * Number(value ?? 0)) / all)).toBeLessThan(0.0001)
      expect([columns[2]!.unit, 'how' in columns[2]!]).toEqual(['%', false])
      seen.set(`${person} ${query === BY_REGION}`, all)
      // the database is asked for the lines alone
      for (const { sql } of await w.asked(scope)) expect(sql).not.toMatch(/ over ?\(/i)
    }
  }
  expect(seen.get('olivia true')).toBeGreaterThan(seen.get('mia true')!)
})

test('a sum that grows, and the average and the middle one of the months, with a word of what they are made of', async () => {
  const { rows: months } = await asked('olivia', MONTHS.replace('%s', ''))
  const cents = months.map(([, value]) => Math.round(Number(value) * 100))
  const grown = await asked('olivia', MONTHS.replace('%s', ", sum(turnover) over (order by date_trunc('month', order_day)) as so_far"))
  let sum = 0
  expect(grown.rows.map(([, , value]) => value)).toEqual(cents.map((value) => shown((sum += value) / 100, 2)))
  const one = await asked('olivia', `select avg(turnover) as average, median(turnover) as middle, max(turnover) as most, count(*) as months from (${MONTHS.replace('%s', '')})`)
  const sorted = cents.toSorted((a, b) => a - b), half = cents.length / 2
  expect(cents.length).toBe(12)
  const [average, middle, ...others] = one.rows[0]!
  expect(Math.abs(Number(average) - sum / 1200)).toBeLessThan(0.011)
  expect(Math.abs(Number(middle) - (sorted[half - 1]! + sorted[half]!) / 200)).toBeLessThan(0.011)
  expect(others).toEqual([shown(sorted[11]! / 100, 2), '12'])
  expect(JSON.stringify(one.result)).toContain('Worked out of 12 lines, one for each \\"month\\".')
  // the record says what the model has got: one line
  expect((await w.events(one.scope.runId)).find(({ type }) => type === 'action.done')).toMatchObject({ output: { rows: one.rows } })
})

test('of more lines than the read lets through there is no number, of one system and of two', async () => {
  for (const query of ['select median(net_amount) from order', "select median(o.net_amount) from order o join customer c on o.customer = c.customer_no where c.segment is not null"]) {
    const { result } = await w.ask('olivia', query)
    expect([query, result]).toEqual([query, expect.objectContaining({ kind: 'refused', code: 'too_many_rows', message: expect.stringContaining('worked out of all lines') })])
  }
  // fewer of them, and the query says so itself
  const { rows } = await asked('olivia', 'select sum(net_amount) as together from (select order_no, net_amount from order order by net_amount desc nulls last, order_no limit 10)')
  const { rows: ten } = await asked('olivia', 'select order_no, net_amount from order order by net_amount desc nulls last, order_no limit 10')
  expect(rows).toEqual([[shown(sumOf(ten), 2)]])
})
