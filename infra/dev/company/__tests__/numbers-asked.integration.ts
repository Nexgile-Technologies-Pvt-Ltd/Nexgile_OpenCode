/**
 * Questions in the question language about numbers that lie in several systems of Lumina Lamps (ACR-7, #2462): from the text, over the check, the plan and the systems, to the lines that somebody reads.
 * Each line is held against a count by hand (`by-hand.ts`).
 *
 * It needs a PostgreSQL of this machine in TEST_DATABASE_URL (docs/cloud/database.md).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { type Askable, checkQuestion } from '../../../../packages/agent-spec/src/asked/index.ts'
import { answerNumbers, isAcross } from '../../../../packages/data-across/src/numbers/index.ts'
import { openWay, rightAskable, type Way } from '../asked-way.ts'
import { ByHand, type Key } from '../by-hand.ts'
import { installInPostgres, removeFromPostgres } from '../install.ts'
import { LAST_DAY } from '../numbers.ts'
import { makeCompany } from '../truth.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_asked_numbers_${randomBytes(4).toString('hex')}`
const company = makeCompany({ size: 'small' })
const hand = new ByHand(company, LAST_DAY)
const askable = rightAskable(true)

let client: pg.Client
let way: Way
beforeAll(async () => {
  const made = await installInPostgres({ adminUrl, database, company })
  client = new pg.Client({ connectionString: made.readerUrl, options: '-c default_transaction_read_only=on' })
  await client.connect()
  way = await openWay(client)
}, 120_000)
afterAll(async () => {
  await client?.end()
  await removeFromPostgres(adminUrl, database)
})

async function ask(query: string, over: Askable = askable) {
  const checked = checkQuestion(query, over, { today: LAST_DAY, limit: 500 })
  if (!checked.ok) throw new Error(checked.problems.map(({ message }) => message).join('\n'))
  if (!isAcross(checked.question)) throw new Error('This is an ordinary question.')
  return answerNumbers(checked.question, over, (question, tables) => way.run(question, tables), { letters: 'en' })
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
const turnover: Count = (by) => hand.turnover(by)
const orders: Count = (by) => hand.orders(by)
const claims: Count = (by) => hand.claims(by)
const parcels: Count = (by) => hand.parcels(by, false)
/** In hundredths of a cent. */
const euros = (value: bigint | undefined): number => Number(value ?? 0n) / 1_000_000
const count = (value: bigint | undefined): number => Number(value ?? 0n)
const named = (...keys: Key[]): string => JSON.stringify(keys)
/** The lines by hand: for each group that one of the sums has. Null where nothing can be divided. */
const made = (sums: ReadonlyArray<ReadonlyMap<string, bigint>>, line: (...values: (bigint | undefined)[]) => (number | null)[]): Array<[Key[], (number | null)[]]> =>
  [...new Set(sums.flatMap((one) => [...one.keys()]))].map((key) => [JSON.parse(key) as Key[], line(...sums.map((one) => one.get(key)))])
const share = (over: number, under: number): number | null => (under === 0 ? null : over / under)

interface Asked { query: string; keys: number; hand: () => Array<[Key[], (number | null)[]]>; order?: (a: [Key[], (number | null)[]], b: [Key[], (number | null)[]]) => number; first?: number }
const [THIS, LAST] = [['2026-01-01', '2026-12-31'], ['2025-01-01', '2025-12-31']] as const
const ASKED: Record<string, Asked> = {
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
    hand: () => made([within(turnover, ['customer.region'], ...THIS), within(orders, ['customer.region'], ...THIS)], (a, b) => [euros(a), count(b)]).flatMap(([keys, [a, b]]) => (a! > 1_000_000 && b! > 100 ? [[keys, []] as [Key[], []]] : [])),
  },
  'one number, for two spans of time together': {
    query: "SELECT turnover, orders FROM order WHERE during('2026-Q1', '2025-Q1')", keys: 0,
    hand: () => { const both = (one: Count) => [...within(one, [], '2026-01-01', '2026-03-31').values(), ...within(one, [], '2025-01-01', '2025-03-31').values()].reduce((a, b) => a + b, 0n); return [[[], [euros(both(turnover)), count(both(orders))]]] },
  },
}
describe('the lines of a query are those that somebody counts by hand', () => {
  for (const [name, { query, keys, hand: byHand, order, first }] of Object.entries(ASKED)) {
    test(name, async () => {
      const { columns, rows } = await ask(query)
      const lines = byHand()
      const isNumber = columns.map(({ from }) => 'formula' in from)
      // an amount of money is read to the cent, and a share to four digits
      const near = columns.filter((_, at) => isNumber[at]).map(({ unit }) => (unit === 'EUR' ? 0.0051 : 0.000051))
      const found = rows.map((row) => [row.filter((_, at) => !isNumber[at]), row.filter((_, at) => isNumber[at]).map((value) => (value === null ? null : Number(value)))] as [Key[], (number | null)[]])
      const byKeys = ([a]: [Key[], unknown], [b]: [Key[], unknown]): number => (named(...a) < named(...b) ? -1 : 1)
      const wanted = (order ? [...lines].sort(order) : [...lines].sort(byKeys)).slice(0, first)
      const got = order ? found : [...found].sort(byKeys)
      expect(got.map(([key]) => key)).toEqual(wanted.map(([key]) => key))
      expect(got.length).toBeGreaterThan(0)
      expect(got.every(([key]) => key.length === keys)).toBe(true)
      for (const [line, [key, values]] of wanted.entries()) for (const [at, value] of values.entries()) {
        const own = got[line]![1][at]
        if (value === null) expect({ key, at, own }).toEqual({ key, at, own: null })
        else expect({ key, at, isNear: Math.abs(own! - value) < near[at]!, own, value }).toMatchObject({ isNear: true })
      }
    }, 60_000)
  }
  test('a number of the map and the same formula in the query say the same', async () => {
    const { rows } = await ask('SELECT region, average_order, turnover / orders, claims_per_1000_orders, 1000 * claims / orders FROM customer GROUP BY region')
    expect(rows.length).toBeGreaterThan(3)
    for (const [, a, b, c, d] of rows) expect([a, c]).toEqual([b!, d!])
  })
})

describe('the answer says what somebody has to know', () => {
  test('that dollars were changed, and since when the warehouse counts its parcels', async () => {
    const { rows, notes } = await ask("SELECT date_trunc('year'), turnover, parcels FROM order GROUP BY 1")
    expect(rows.find(([year]) => year === '2025')![2]).toBeNull()
    expect(notes).toEqual([
      expect.stringMatching(/^"Number of parcels" has no number in \d of these \d lines, because one of its sources has nothing of that time yet, and that is not 0\./),
      expect.stringMatching(/^The first row of "Number of parcels" is of 2026-01-01\./), expect.stringMatching(/^Amounts in USD were changed into EUR with the rates of "/),
    ])
  })
  test('nothing at all to whoever may not ask one of the sources, before anything is asked', async () => {
    const before = way.statements.length
    const over: Askable = { ...askable, tables: askable.tables.filter(({ connection }) => connection === 'erp') }
    const checked = checkQuestion('SELECT claims_per_1000_orders', askable, { today: LAST_DAY, limit: 500 })
    if (!checked.ok || !isAcross(checked.question)) throw new Error('This has to be a question.')
    await expect(answerNumbers(checked.question, over, (question, tables) => way.run(question, tables))).rejects.toThrow('is made of several sources, and you may not ask all of them')
    expect(way.statements.length).toBe(before)
  })
})
