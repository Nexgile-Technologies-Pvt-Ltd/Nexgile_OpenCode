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

test('by how many percent something has changed has no number where it was a loss, of one system and of two', async () => {
  // as if each had cost the same: the smaller ones have made a loss
  for (const query of [BY_REGION, BY_SEGMENT]) {
    const turnover = (await asked('olivia', query.replace('%s', ''))).rows.map(([, value]) => Number(value ?? 0))
    const costs = Math.round(turnover.reduce((sum, one) => sum + one, 0) / turnover.length)
    const before = `(turnover - ${costs})`, change = `100 * (turnover - ${before}) / ${before}`
    const { rows, result } = await asked('olivia', query.replace('%s', `, ${change} as change`))
    const lost = turnover.filter((one) => one <= costs).length
    expect([lost > 0, lost < turnover.length]).toEqual([true, true])
    for (const [at, [, , value]] of rows.entries()) {
      if (turnover[at]! <= costs) expect([at, value]).toEqual([at, null])
      else expect(Math.abs(Number(value) - (100 * costs) / (turnover[at]! - costs))).toBeLessThan(0.001)
    }
    expect(JSON.stringify(result)).toContain(`\\"change\\" has no number in ${lost} of these ${rows.length} lines, because what it has changed from is 0 or less there, and from that nothing changes by a percentage. Say so, and do not write 0.`)
    // the largest change is that of one that has earned something, and no line with a loss fits a condition
    const [by] = query.split(',')
    const most = await asked('olivia', query.replace('%s', `, ${change} as change`).replace(/ order by .*$/, ` having ${change} > -1000000000 order by 3 desc`))
    expect([by, most.rows.length, most.rows.every(([, , value]) => Number(value) > 0)]).toEqual([by, turnover.length - lost, true])
  }
})

test('who has the most and who has the fewest: of several with the same number the answer says so, and that those with none are missing, of one system and of two', async () => {
  const shared = 'Others have the same value as the last one here', none = 'Those that have none at all are not in this answer'
  for (const from of ["select order_day, count(*) as n from order where during(order_day, 'last year') group by order_day order by n", 'select c.since, count(*) as n from order o join customer c on o.customer = c.customer_no group by c.since order by n']) {
    const all = (await asked('olivia', `${from} desc`)).rows.map(([, n]) => Number(n))
    for (const [way, counts] of [[' desc', all], ['', all.toReversed()]] as const) {
      // up to the last one of the first number that several have, and up to the one before
      const last = counts.findIndex((n, at) => at > 0 && n === counts[at - 1] && n !== counts[at + 1])
      expect([from, way, last > 0]).toEqual([from, way, true])
      for (const [limit, isShared] of [[last, true], [last + 1, false]] as const) {
        const { rows, result } = await asked('olivia', `${from}${way} limit ${limit}`)
        const said = JSON.stringify(result)
        expect([from, way, limit, rows.map(([, n]) => Number(n)), said.includes(shared), said.includes(none)]).toEqual([from, way, limit, counts.slice(0, limit), isShared, way === ''])
      }
    }
  }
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

test('the middle one and nine of ten of each region, of one system and of two, as they are counted by hand out of the single rows, of what this person may see (#2215)', async () => {
  const placed = (all: readonly number[], share: number): number | null => {
    const sorted = all.toSorted((a, b) => a - b), place = Number((share * (sorted.length - 1)).toFixed(9)), low = Math.floor(place)
    return sorted.length === 0 ? null : sorted[low]! + ((sorted[low + 1] ?? sorted[low]!) - sorted[low]!) * (place - low)
  }
  const DAYS = 'days_between(o.order_day, o.shipped_day)'
  for (const person of ['olivia', 'mia']) for (const [by, tables] of [['o.region', 'order o'], ['c.segment', 'order o join customer c on o.customer = c.customer_no']] as const) {
    const from = `from ${tables} where during(o.order_day, 'last year')`
    const [least, most] = (await asked(person, `select min(${DAYS}), max(${DAYS}) ${from}`)).rows[0]!.map(Number) as [number, number]
    // days are no group of a query, so each number of them is counted by itself
    const all = new Map<string | null, number[]>()
    for (let first = least; first <= most; first += 10) {
      const ten = Array.from({ length: 10 }, (_, at) => first + at)
      for (const [name, ...counts] of (await asked(person, `select ${by}, ${ten.map((day) => `count(*) filter (where ${DAYS} = ${day})`).join(', ')} ${from} group by 1`)).rows) all.set(name!, [...(all.get(name!) ?? []), ...counts.flatMap((n, at) => Array.from({ length: Number(n) }, () => ten[at]!))])
    }
    const { rows, result } = await asked(person, `select ${by}, median(${DAYS}) as middle, percentile_cont(0.9) within group (order by ${DAYS}) as nine, count(o.shipped_day) as shipped, avg(${DAYS}) as average ${from} group by 1`)
    expect([person, by, result.kind, rows.length > 0]).toEqual([person, by, 'done', true])
    for (const [name, middle, nine, shipped, average] of rows) {
      const own = all.get(name!) ?? []
      expect([person, name, middle && shown(Number(middle), 2), nine && shown(Number(nine), 2), shipped, average && shown(Number(average), 1)]).toEqual([person, name, ...[placed(own, 0.5), placed(own, 0.9)].map((one) => (one === null ? null : shown(one, 2))), String(own.length), own.length === 0 ? null : shown(own.reduce((sum, one) => sum + one, 0) / own.length, 1)])
    }
  }
})

test('the best month of each region, the place of one region and the share of the two largest, of what this person may see', async () => {
  for (const person of ['olivia', 'mia']) {
    const { rows: all } = await asked(person, "select region, date_trunc('month', order_day) as month, turnover from order where during(order_day, 'last year') group by 1, 2")
    const best = new Map<string, number>()
    for (const [region, , value] of all) if (value !== null) best.set(region!, Math.max(best.get(region!) ?? -Infinity, Number(value)))
    const { rows, result } = await asked(person, "select region, date_trunc('month', order_day) as month, turnover from order where during(order_day, 'last year') group by 1, 2 qualify rank() over (partition by region order by turnover desc) = 1")
    expect(new Map(rows.map(([region, , value]) => [region!, Number(value)]))).toEqual(best)
    expect(result.kind).toBe('done')

    const regions = (await asked(person, BY_REGION.replace('%s', ''))).rows.toSorted((a, b) => Number(b[1] ?? 0) - Number(a[1] ?? 0))
    const placed = 'select region, turnover, rank() over (order by turnover desc) as place from order group by region'
    const { rows: [[share]] } = await asked(person, `select 100 * sum(turnover) filter (where place <= 2) / sum(turnover) as share from (${placed})`) as unknown as { rows: [[string]] }
    expect(Math.abs(Number(share) - (100 * sumOf(regions.slice(0, 2))) / sumOf(regions))).toBeLessThan(0.0001)
    const at = regions.findIndex(([name]) => name !== null)
    expect((await asked(person, `select region, place from (${placed}) where region = '${regions[at]![0]}'`)).rows).toEqual([[regions[at]![0]!, String(at + 1)]])
  }
})

test('what a typical order is worth, with more different amounts than the read lets through lines, of one system and of two, for each person of their own rows (#2215)', async () => {
  for (const person of ['olivia', 'mia']) for (const [by, from] of [['o.region', 'from order o'], ['c.segment', 'from order o join customer c on o.customer = c.customer_no']] as const) {
    const { rows, result } = await asked(person, `select ${by}, median(o.net_amount) as middle, percentile_disc(0.9) within group (order by o.net_amount) as nine, sum(o.net_amount) as together, count(o.net_amount) as n ${from} group by 1`)
    expect([person, by, result.kind, rows.length > 0]).toEqual([person, by, 'done', true])
    for (const [name, middle, nine, together, n] of rows) {
      const own = name === null ? `${by} is null` : `${by} = '${name}'`
      if (middle === null) { expect([name, nine, n]).toEqual([name, null, '0']); continue }
      // how many are below it and above it, and the two between which it lies
      const { rows: [[below, above, low, high, upToNine, belowNine, sum]] } = await asked(person, `select count(*) filter (where o.net_amount < ${middle}), count(*) filter (where o.net_amount > ${middle}), max(o.net_amount) filter (where o.net_amount <= ${middle}), min(o.net_amount) filter (where o.net_amount >= ${middle}), count(*) filter (where o.net_amount <= ${nine}), count(*) filter (where o.net_amount < ${nine}), sum(o.net_amount) ${from} where ${own}`) as unknown as { rows: [string[]] }
      const half = Number(n) / 2
      expect([person, name, Number(below) <= half, Number(above) <= half, Math.abs((Number(low) + Number(high)) / 2 - Number(middle)) < 0.0051, sum]).toEqual([person, name, true, true, true, together])
      expect([person, name, Number(upToNine) >= 0.9 * Number(n), Number(belowNine) < 0.9 * Number(n)]).toEqual([person, name, true, true])
    }
  }
})

test('of more lines than the read lets through there is no number, of one system and of two', async () => {
  for (const query of ['select median(net_amount), count(distinct customer) from order', "select median(o.net_amount), count(distinct o.customer) from order o join customer c on o.customer = c.customer_no where c.segment is not null"]) {
    const { result } = await w.ask('olivia', query)
    expect([query, result]).toEqual([query, expect.objectContaining({ kind: 'refused', code: 'too_many_rows', message: expect.stringMatching(/among all different values.*in a query of its own/) })])
  }
  // fewer of them, and the query says so itself
  const { rows } = await asked('olivia', 'select sum(net_amount) as together from (select order_no, net_amount from order order by net_amount desc nulls last, order_no limit 10)')
  const { rows: ten } = await asked('olivia', 'select order_no, net_amount from order order by net_amount desc nulls last, order_no limit 10')
  expect(rows).toEqual([[shown(sumOf(ten), 2)]])
})

test('the days of the week and the months of every year, of one system and of two, as they are counted by hand out of the single days', async () => {
  const days = (await asked('olivia', "select date_trunc('day', order_day) as day, turnover from order where during(order_day, 'last year') group by 1 order by 1")).rows
  const together = (by: (day: Date) => number): Lines => {
    const sums = new Map<number, number>()
    for (const [day, value] of days) { const at = by(new Date(`${day!}T12:00:00Z`)); sums.set(at, (sums.get(at) ?? 0) + Math.round(Number(value ?? 0) * 100)) }
    return [...sums].toSorted(([a], [b]) => a - b).map(([at, cents]) => [String(at), shown(cents / 100, 2)])
  }
  const WANTED = [['weekday', together((day) => day.getUTCDay() || 7)], ['month', together((day) => day.getUTCMonth() + 1)], ['quarter', together((day) => Math.floor(day.getUTCMonth() / 3) + 1)]] as const
  expect(WANTED.map(([, { length }]) => length)).toEqual([7, 12, 4])
  for (const [part, wanted] of WANTED) {
    for (const from of ['order o', 'order o join customer c on o.customer = c.customer_no']) {
      const query = `select ${part}(o.order_day) as part, turnover from ${from} where during(o.order_day, 'last year')${from === 'order o' ? '' : " and (c.segment is not null or c.segment is null)"} group by 1 order by 1`
      expect([query, (await asked('olivia', query)).rows]).toEqual([query, wanted])
    }
  }
  const { rows: weekend } = await asked('olivia', "select turnover from order where weekday(order_day) in (6, 7) and during(order_day, 'last year')")
  expect(weekend).toEqual([[shown(sumOf(WANTED[0][1].slice(5)), 2)]])
})

test('the largest order is the worth of one of them, and a total that was sorted is refused with the way to it', async () => {
  const { rows: [line] } = await asked('olivia', "select order_no, net_amount from order where during(order_day, 'last month') order by net_amount desc nulls last limit 1")
  const { rows } = await asked('olivia', "select max(turnover) as largest from (select order_no, turnover from order where during(order_day, 'last month') group by order_no)")
  expect(rows).toEqual([[shown(Number(line![1]), 2)]])
  const { result } = await w.ask('olivia', 'select turnover from order order by turnover desc limit 1')
  expect(result).toMatchObject({ kind: 'refused', message: expect.stringContaining('without GROUP BY there is only one') })
})
