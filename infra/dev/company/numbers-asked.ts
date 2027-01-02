/**
 * Questions about numbers that are made of several systems of Lumina Lamps (ACR-7, #2462), each with the lines that a plain program counts by hand (`by-hand.ts`). Whoever answers them, be it the way
 * of `asked-way.ts` or an agent in a Runtime (ACR-4, #2459), has to come to these lines.
 */
import type { ByHand, Key } from './by-hand.ts'

type Line = [Key[], (number | null)[]]
export interface NumbersAsked {
  query: string
  /** So many of its first columns say what it is split by. The others are numbers. */
  keys: number
  hand: () => Line[]
  order?: (a: Line, b: Line) => number
  first?: number
}

/** Sums by hand of these days alone, in the groups of `by`. The last of the splits of `count` is the day. */
type Count = (splits: readonly string[]) => Map<string, bigint>
function within(count: Count, by: readonly string[], from: string, to: string): Map<string, bigint> {
  const all = new Map<string, bigint>()
  for (const [key, value] of count([...by, 'day'])) {
    const keys = JSON.parse(key) as Key[]
    const day = keys.pop()
    if (day === null || day === undefined || day < from || day > to) continue
    const group = JSON.stringify(keys)
    all.set(group, (all.get(group) ?? 0n) + value)
  }
  return all
}
/** In hundredths of a cent. */
const euros = (value: bigint | undefined): number => Number(value ?? 0n) / 1_000_000
const count = (value: bigint | undefined): number => Number(value ?? 0n)
const named = (...keys: Key[]): string => JSON.stringify(keys)
/** The lines by hand: for each group that one of the sums has. Null where nothing can be divided. */
const made = (sums: ReadonlyArray<ReadonlyMap<string, bigint>>, line: (...values: (bigint | undefined)[]) => (number | null)[]): Line[] =>
  [...new Set(sums.flatMap((one) => [...one.keys()]))].map((key) => [JSON.parse(key) as Key[], line(...sums.map((one) => one.get(key)))])
const share = (over: number, under: number): number | null => (under === 0 ? null : over / under)

const [THIS, LAST] = [['2026-01-01', '2026-12-31'], ['2025-01-01', '2025-12-31']] as const

export function numbersAsked(hand: ByHand): Record<string, NumbersAsked> {
  const turnover: Count = (by) => hand.turnover(by)
  const orders: Count = (by) => hand.orders(by)
  const claims: Count = (by) => hand.claims(by)
  const parcels: Count = (by) => hand.parcels(by, false)
  return {
    'the turnover of this year by region, the largest first': {
      query: "SELECT c.region, turnover, orders FROM customer c WHERE during('this year') GROUP BY c.region ORDER BY turnover DESC", keys: 1,
      hand: () => made([within(turnover, ['customer.region'], ...THIS), within(orders, ['customer.region'], ...THIS)], (a, b) => [euros(a), count(b)]), order: ([, [a]], [, [b]]) => b! - a!,
    },
    'this year beside the last one, and how much it grew': {
      query: "SELECT country, turnover FILTER (WHERE during('this year')) AS now, turnover FILTER (WHERE during('last year')) AS before, 100 * (now - before) / before AS growth FROM customer GROUP BY country", keys: 1,
      hand: () => made([within(turnover, ['customer.country'], ...THIS), within(turnover, ['customer.country'], ...LAST)], (a, b) => [euros(a), euros(b), share(100 * (euros(a) - euros(b)), euros(b))]),
    },
    'claims for each 1,000 orders in the months of this year': {
      query: "SELECT date_trunc('month'), claims, orders, claims_per_1000_orders FROM customer WHERE during('this year') GROUP BY 1", keys: 1,
      hand: () => made([claims(['month']), orders(['month'])].map((all) => new Map([...all].filter(([key]) => key.includes('2026')))), (a, b) => [count(a), count(b), share(1_000 * count(a), count(b))]),
    },
    'the share of each channel in the turnover of a country': {
      query: "SELECT o.channel, 100 * turnover FILTER (WHERE c.country = 'AT') / turnover AS share FROM order o JOIN customer c ON o.customer_no = c.account_no GROUP BY o.channel HAVING turnover > 0", keys: 1,
      hand: () => {
        const all = turnover(['order.channel', 'customer.country'])
        const channels = new Map<string, [bigint, bigint]>()
        for (const [key, value] of all) { const [channel, country] = JSON.parse(key) as Key[]; const own = channels.get(channel!) ?? [0n, 0n]; channels.set(channel!, [own[0] + (country === 'AT' ? value : 0n), own[1] + value]) }
        return [...channels].map(([channel, [a, b]]) => [[channel], [share(100 * euros(a), euros(b))]])
      },
    },
    'parcels for each order of the customers in the north, by quarter': {
      query: "SELECT date_trunc('quarter'), parcels / orders FROM customer WHERE region = 'North' AND during('this year') GROUP BY 1", keys: 1,
      hand: () => made([parcels, orders].map((one) => new Map([...one(['customer.region', 'quarter'])].flatMap(([key, value]) => { const [region, quarter] = JSON.parse(key) as string[]; return region === 'North' && quarter!.startsWith('2026') ? [[named(quarter!), value] as const] : [] }))), (a, b) => [share(count(a), count(b))]),
    },
    'the three countries with the most orders': {
      query: 'SELECT country, orders FROM customer WHERE country IS NOT NULL GROUP BY country ORDER BY orders DESC LIMIT 3', keys: 1, first: 3,
      hand: () => made([new Map([...orders(['customer.country'])].filter(([key]) => key !== '[null]'))], (a) => [count(a)]), order: ([[x], [a]], [[y], [b]]) => b! - a! || (x! < y! ? -1 : 1),
    },
    'regions above an amount, without the amount': {
      query: "SELECT region FROM customer WHERE during('2026') GROUP BY region HAVING turnover > 1000000 AND orders > 100", keys: 1,
      hand: () => made([within(turnover, ['customer.region'], ...THIS), within(orders, ['customer.region'], ...THIS)], (a, b) => [euros(a), count(b)]).flatMap(([keys, [a, b]]) => (a! > 1_000_000 && b! > 100 ? [[keys, []] as Line] : [])),
    },
    'customers who owe more than their limit, each with both': {
      query: 'SELECT name, overdue, max(credit_limit) AS at_most FROM customer GROUP BY name HAVING overdue > max(credit_limit)', keys: 1,
      hand: () => { const limits = hand.highestLimit(['customer.name']); return made([hand.overdue(['customer.name'])], (owed) => [euros(owed)]).flatMap(([keys, [owed]]) => { const most = limits.get(named(...keys)); return most !== undefined && owed! > euros(most) ? [[keys, [owed!, euros(most)]] as Line] : [] }) },
    },
    'the regions with the largest limit of a customer there, and what is overdue for each euro of it': {
      query: 'SELECT region, overdue / max(credit_limit), max(credit_limit) FROM customer GROUP BY region', keys: 1,
      hand: () => made([hand.overdue(['customer.region']), hand.highestLimit(['customer.region'])], (owed, most) => [share(euros(owed), euros(most)), euros(most)]),
    },
    'one number, for two spans of time together': {
      query: "SELECT turnover, orders FROM order WHERE during('2026-Q1', '2025-Q1')", keys: 0,
      hand: () => { const both = (one: Count) => [...within(one, [], '2026-01-01', '2026-03-31').values(), ...within(one, [], '2025-01-01', '2025-03-31').values()].reduce((a, b) => a + b, 0n); return [[[], [euros(both(turnover)), count(both(orders))]]] },
    },
  }
}

/** What is wrong in an answer, or nothing. `units`: of each column. An amount of money is read to the cent, and a share to four digits. */
export function differencesOf({ keys, hand, order, first }: NumbersAsked, units: ReadonlyArray<string | null | undefined>, rows: ReadonlyArray<ReadonlyArray<string | null>>): unknown[] {
  const near = units.slice(keys).map((unit) => (unit === 'EUR' ? 0.0051 : 0.000051))
  const found = rows.map((row): Line => [row.slice(0, keys), row.slice(keys).map((value) => (value === null ? null : Number(value)))])
  const byKeys = ([a]: Line, [b]: Line): number => (named(...a) < named(...b) ? -1 : 1)
  const wanted = hand().sort(order ?? byKeys).slice(0, first)
  const got = order ? found : found.sort(byKeys)
  if (got.length === 0 || got.length !== wanted.length) return [{ lines: got.length, wanted: wanted.length }]
  return wanted.flatMap(([key, values], at): unknown[] => {
    const [own, numbers] = got[at]!
    if (named(...own) !== named(...key)) return [{ at, own, key }]
    return values.flatMap((value, column) => {
      const one = numbers[column] ?? null
      return (value === null || one === null ? value === one : Math.abs(one - value) < near[column]!) ? [] : [{ key, column, own: one, value }]
    })
  })
}
