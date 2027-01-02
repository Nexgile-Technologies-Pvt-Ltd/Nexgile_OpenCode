/**
 * Numbers that lie in several systems of Lumina Lamps (ACR-7, #2462): worked out from the right map, over the plan that every question takes, and held against a count by hand (`by-hand.ts`) for
 * every group.
 *
 * It needs a PostgreSQL of this machine in TEST_DATABASE_URL (docs/cloud/database.md). With COMPANY_TEST_KINDS=1 the ERP is a SQL Server and Support a MySQL (`own-kinds.ts`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { NoNumber, notAddedUp, type WantedOf, WHOLE, workOut } from '../../../../packages/agent-ontology/src/numbers/index.ts'
import { objectsOf } from '../../../../packages/agent-spec/src/asked/index.ts'
import { type PackageModel, readPackage } from '../../../../packages/agent-spec/src/files/index.ts'
import { type AcrossNumber, checkAcross, fieldOfThing, Reach, splitsOf, whyNotSplit } from '../../../../packages/agent-spec/src/meanings/index.ts'
import { sqlProblem } from '../../../../packages/agent-spec/src/sql/index.ts'
import type { Row } from '../../../../packages/data-across/src/join/index.ts'
import { asking, mayAsk } from '../../../../packages/data-across/src/numbers/index.ts'
import { openWay, type Way } from '../asked-way.ts'
import { ByHand, type Counted, sinceWhen, worked } from '../by-hand.ts'
import { installInPostgres, removeFromPostgres } from '../install.ts'
import { LAST_DAY } from '../numbers.ts'
import { filesOfRightMap } from '../right-map.ts'
import { makeCompany } from '../truth.ts'
import { ownKinds } from './own-kinds.ts'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl) throw new Error('TEST_DATABASE_URL is missing: a PostgreSQL of this machine (docs/cloud/database.md)')
const database = `lumina_numbers_${randomBytes(4).toString('hex')}`
const company = makeCompany({ size: 'small' })
const hand = new ByHand(company, LAST_DAY)
const kinds = ownKinds(company)
/** How the check of SQL names them. */
const DIALECTS = { postgresql: 'postgres', sqlserver: 'sqlserver', mysql: 'mysql' } as const

const text = new TextEncoder()
const files = filesOfRightMap()
/** Numbers that the map of the company does not have: over an amount of the warehouse and one of the ERP, over a number that is itself made of two, and the customers with an order, counted over the customers. */
const MORE: Record<string, { thing: string; formula: string; unit: string; where?: string; day?: string }> = {
  'shipping-share': { thing: 'customer', formula: '100 * shipping_cost / turnover', unit: '%' },
  'returns-per-100-orders': { thing: 'customer', formula: '100 * returns / orders', unit: 'returns' },
  'claims-per-return': { thing: 'customer', formula: '(claims_per_1000_orders / returns_per_100_orders) / 10', unit: 'claims' },
  'customers-with-an-order': { thing: 'customer', formula: 'count_different(customer_no)', where: 'order.state != "X" and not is_test', day: 'order.ordered_on', unit: 'customers' },
}
for (const [id, { thing, formula, unit, where, day }] of Object.entries(MORE)) {
  files.set(`ontology/numbers/${id}.yaml`, text.encode(`id: ${id}\ntitle: ${id}\ndescription: Only for this test.\nthing: ${thing}\nformula: ${formula}\n${where === undefined ? '' : `where: ${where}\n`}${day === undefined ? '' : `day: ${day}\n`}unit: "${unit}"\nstate: approved\nsource: { kind: person, ref: Somebody }\nowner: role:sales-head\nvalid: { from: 2027-01-01, until: null }\n`))
}
const read = readPackage(files)
if (!read.ok) throw new Error(read.problems.map(({ message }) => message).join('\n'))
// the sums that are made by hand know no pairs: what the two matches find is tested in both-worlds.integration.ts
const map: PackageModel = { ...read.package.model, matches: {} }
const reach = new Reach(map)

const DAYS = ['year', 'quarter', 'month', 'week', 'day'] as const
const numberOf = (id: string): AcrossNumber => {
  const { number, problems } = checkAcross(id, map, reach)
  if (!number) throw new Error(problems.map(({ message }) => message).join('\n'))
  return number
}
/** The day comes last, as in an answer. */
function wantedOf(number: AcrossNumber, splits: readonly string[]): WantedOf {
  const { fields } = splitsOf(map, number, reach)
  return {
    ...WHOLE,
    splits: splits.filter((one) => !(DAYS as readonly string[]).includes(one)).map((name) => { const found = fields.find((field) => field.name === name); if (!found) throw new Error(`${number.id} cannot be split by ${name}`); return found }),
    day: DAYS.find((day) => splits.includes(day)) ?? null,
  }
}

const OF_ORDERS = [[], ['customer.region'], ['customer.country'], ['order.channel'], ['month'], ['region.name', 'quarter']]
const OF_TARGETS = [[], ['region.name'], ['year'], ['month'], ['region.name', 'month'], ['region.name', 'quarter']]
type Sums = Parameters<typeof worked>[0][number]
const just = (sum: (splits: readonly string[]) => Sums) => (splits: readonly string[]): Counted => worked([sum(splits)], ([value]) => ({ over: value!, under: 1n }))
/** `times` of a part out of a whole. */
const outOf = (times: bigint, part: (splits: readonly string[]) => Sums, whole: (splits: readonly string[]) => Sums, more = 1n) => (splits: readonly string[]): Counted => worked([part(splits), whole(splits)], ([a, b]) => ({ over: times * a!, under: b! * more }))
const inEuros = (sum: (splits: readonly string[]) => Sums) => (splits: readonly string[]): Counted => worked([sum(splits)], ([value]) => ({ over: value!, under: 1_000_000n }))

type System = keyof ReturnType<ByHand['firsts']>
/** `of`: the systems of a number that is made of several. */
const NUMBERS: Record<string, { splits?: string[][]; of?: System[]; count: (splits: readonly string[]) => Counted }> = {
  turnover: { count: inEuros((by) => hand.turnover(by)) },
  'average-order': { count: outOf(1n, (by) => hand.turnover(by), (by) => hand.orders(by), 1_000_000n) },
  margin: { count: (by) => worked([hand.turnover(by), hand.cost(by)], ([turnover, cost]) => ({ over: turnover! - cost!, under: 1_000_000n })) },
  orders: { count: just((by) => hand.orders(by)) },
  'cancelled-orders': { count: outOf(100n, (by) => hand.everyOrder(by, true), (by) => hand.everyOrder(by, false)) },
  'orders-on-time': { count: outOf(100n, (by) => hand.onTime(by, true), (by) => hand.onTime(by, false)) },
  // "active" looks back 90 days from the last day, and by months each line has a question of its own (`apps/platform-api/src/company-map/numbers`)
  'active-customers': { splits: [[], ['customer.region'], ['customer.country'], ['order.channel'], ['customer.branch'], ['customer.region', 'order.channel']], count: just((by) => hand.activeCustomers(by, 90)) },
  'customers-with-an-order': { count: just((by) => hand.activeCustomers(by)) },
  'pieces-sold': { splits: [[], ['product.group'], ['customer.region'], ['month'], ['customer.country', 'product.group'], ['order.channel', 'product.group', 'quarter']], count: just((by) => hand.lines(by)) },
  'turnover-of-products': { splits: [[], ['product.group'], ['order.currency'], ['month'], ['customer.country', 'product.group'], ['order.channel', 'product.group', 'quarter']], count: inEuros((by) => hand.sold(by)) },
  'paid-back': { count: inEuros((by) => hand.paidBack(by)) },
  overdue: { splits: [[], ['customer.region'], ['customer.country'], ['order.channel'], ['order.currency'], ['region.name', 'order.channel']], count: inEuros((by) => hand.overdue(by)) },
  'days-to-pay': { count: outOf(1n, (by) => hand.payment(by, true), (by) => hand.payment(by, false)) },
  'paid-late': { count: outOf(100n, (by) => hand.paid(by, true), (by) => hand.paid(by, false)) },
  claims: { splits: [[], ['claim.reason'], ['product.group'], ['customer.region'], ['customer.country', 'month'], ['claim.reason', 'product.group', 'quarter']], count: just((by) => hand.claims(by)) },
  'hours-to-close': { splits: [[], ['claim.reason'], ['product.group'], ['customer.region'], ['customer.country', 'month'], ['claim.reason', 'product.group', 'quarter']], count: outOf(1n, (by) => hand.closed(by, true), (by) => hand.closed(by, false), 60n) },
  'claims-per-1000-orders': { of: ['claims', 'orders'], count: outOf(1_000n, (by) => hand.claims(by), (by) => hand.orders(by)) },
  parcels: { splits: [[], ['parcel.carrier'], ['parcel.site', 'customer.country'], ['order.channel'], ['week'], ['region.name', 'month']], count: just((by) => hand.parcels(by, false)) },
  'shipping-cost': { splits: [[], ['parcel.carrier'], ['customer.region'], ['order.channel'], ['day'], ['parcel.site', 'quarter']], count: outOf(1n, (by) => hand.parcels(by, true), () => new Map(), 1n) },
  returns: { count: just((by) => hand.returns(by, () => true)) },
  'returns-paid-back-on-time': { count: outOf(100n, (by) => hand.returns(by, (days) => days !== null && days <= 5), (by) => hand.returns(by, () => true)) },
  target: { splits: OF_TARGETS, count: just((by) => hand.targets(by)) },
  'target-reached': { of: ['orders', 'targets'], splits: OF_TARGETS, count: outOf(100n, (by) => hand.turnover(by), (by) => hand.targets(by), 1_000_000n) },
  'shipping-share': { of: ['parcels', 'orders'], count: (by) => worked([hand.parcels(by, true), hand.turnover(by)], ([cost, turnover]) => ({ over: 100n * cost! * 10_000n, under: turnover! })) },
  'returns-per-100-orders': { of: ['returns', 'orders'], count: outOf(100n, (by) => hand.returns(by, () => true), (by) => hand.orders(by)) },
  'claims-per-return': { of: ['claims', 'returns', 'orders'], count: (by) => worked([hand.claims(by), hand.returns(by, () => true), hand.orders(by)], ([claims, returns, orders]) => (orders === 0n ? { over: 0n, under: 0n } : { over: claims!, under: returns! })) },
}
NUMBERS['shipping-cost']!.count = (by) => worked([hand.parcels(by, true)], ([cents]) => ({ over: cents!, under: 100n }))

let client: pg.Client
let way: Way
beforeAll(async () => {
  const made = await installInPostgres({ adminUrl, database, company })
  // an account that can read, and a connection that cannot write even if the account could
  client = new pg.Client({ connectionString: made.readerUrl, options: '-c default_transaction_read_only=on' })
  await client.connect()
  way = await openWay(client, kinds ? await kinds.start() : {})
}, 400_000)
afterAll(async () => {
  await way?.close()
  await kinds?.remove()
  await client?.end()
  await removeFromPostgres(adminUrl, database)
})

/** Many numbers have a sum in common. It is asked once in this test, so that the 144 answers come in a minute. */
const answers = new Map<string, ReturnType<Way['run']>>()
const ask = (tables = way.askable.tables) => asking({
  map, tables, today: LAST_DAY,
  run(question, objects) {
    const key = JSON.stringify(question)
    const answer = answers.get(key) ?? way.run(question, objects)
    answers.set(key, answer)
    return answer
  },
})
const titleOf = (id: string): string => map.numbers[id]?.title ?? id

test('there are 26 numbers, and each of them is split in six ways', () => {
  expect(Object.keys(NUMBERS)).toHaveLength(26)
  for (const { splits = OF_ORDERS } of Object.values(NUMBERS)) expect(splits).toHaveLength(6)
})

describe('each number is the one that was counted by hand, in every group', () => {
  const firsts = hand.firsts()
  for (const [id, { splits = OF_ORDERS, of = [], count }] of Object.entries(NUMBERS)) {
    test(id, async () => {
      const number = numberOf(id)
      const whole = (await workOut([number], [WHOLE], ask(), titleOf)).lines[0]!
      for (const by of splits) {
        const wanted = wantedOf(number, by)
        const { lines } = await workOut([number], [wanted], ask(), titleOf)
        const counted = of.length > 0 ? sinceWhen(count(by), by, of.map((one) => firsts[one])) : count(by)
        const wrong: string[] = []
        const seen = new Set<string>()
        for (const { keys, values: [value] } of lines) {
          const key = JSON.stringify(keys)
          seen.add(key)
          const own = counted.get(key)
          const isRight = own === undefined ? false : own === null ? value!.value === null : value!.value !== null && value!.value.over * own.under === own.over * value!.value.under
          if (!isRight) wrong.push(`${key}: ${value!.value === null ? value!.why : Number(value!.value.over) / Number(value!.value.under)}, by hand ${own ? Number(own.over) / Number(own.under) : own === null ? 'none' : 'no such group'}`)
        }
        for (const key of counted.keys()) if (!seen.has(key)) wrong.push(`${key} is missing`)
        expect({ by, wrong: wrong.slice(0, 5), many: wrong.length }).toEqual({ by, wrong: [], many: 0 })
        // the second way: the groups add up to the whole
        expect({ by, not: notAddedUp(number, lines.map(({ sums }) => sums[0]!), whole.sums[0]!) }).toEqual({ by, not: [] })
      }
    }, 60_000)
  }
})

/** What a careless program would make a number of. `change` makes the mistake in a copy of the map. The answer is a sentence that says what is wrong. */
interface Trap { id: string; by?: string; day?: WantedOf['day']; days?: WantedOf['days']; change?: (map: PackageModel) => void; asker?: 'of the ERP'; limit?: number; says: string }
const write = (own: PackageModel, id: string, more: Partial<PackageModel['numbers'][string]>): void => { own.numbers[id] = { ...own.numbers.orders!, id, title: id, known: undefined, ...more } as PackageModel['numbers'][string] }
const TRAPS: Record<string, Trap> = {
  'turnover by product: an order has several lines': { id: 'turnover', by: 'product.group', says: 'One row of "Orders" can have several of "Lines of orders", so it would count once for each of them.' },
  'turnover by what is claimed: an order has several letters': { id: 'turnover', by: 'claim.reason', says: 'One row of "Order" can have several of "Letters about claims", so it would count once for each of them.' },
  'orders by the contract of the customer, who can have two': { id: 'orders', by: 'contract.kind', says: 'so it would count once for each of them.' },
  'pieces by the name of a product, which has one in each language': { id: 'pieces-sold', by: 'product-name.language', says: 'so it would count once for each of them.' },
  'turnover of a group of products, as a condition': { id: 'of-tables', change: (own) => write(own, 'of-tables', { formula: 'sum(net_amount)', where: 'product.group == "TIS"', rates: { object: 'rate' }, unit: 'EUR' }), says: 'so it would count once for each of them.' },
  'pieces times parcels in one sum': { id: 'mixed', change: (own) => write(own, 'mixed', { formula: 'sum(order_line.pieces * parcel.cost)' }), says: 'several' },
  'euros and dollars without a table of rates': { id: 'turnover', change: (own) => { delete own.numbers.turnover!.rates }, says: 'two currencies cannot be added up' },
  'euros and dollars, and the map does not say that an amount has a currency': { id: 'turnover', change: (own) => { delete own.numbers.turnover!.rates; delete (own.objects.order!.fields.net_amount as { currency_field?: string }).currency_field }, says: 'so this could add up two currencies and call them EUR' },
  'a month for which nobody has written a rate': { id: 'turnover', day: 'month', change: (own) => { own.objects.rate!.rates!.where = 'month != 2026-11-01' }, says: 'no rate from USD on 2026-11 into EUR' },
  'dollars, and the table of rates has none for them': { id: 'margin', change: (own) => { own.objects.rate!.rates!.where = 'currency == "GBP"' }, says: 'no rate from USD on 2024-01 into EUR' },
  'months of two clocks': { id: 'per-parcel', day: 'month', change: (own) => { own.objects.parcel!.questions!.time_zone = 'UTC'; write(own, 'per-parcel', { thing: 'customer', formula: 'claims / parcels', where: undefined, day: undefined, unit: 'claims' }) }, says: 'begins by the clock of' },
  'months of a source that does not say its clock': { id: 'claims-per-1000-orders', day: 'month', change: (own) => { delete own.objects['claim-letter']!.questions!.time_zone }, says: 'nobody has said by which clock a day begins there' },
  'new customers by month, and no day is named': { id: 'new-customers', day: 'month', says: 'Nobody has said on which day a row of "New customers" counts' },
  'a number that is made of itself': { id: 'target-reached', change: (own) => { own.numbers.target!.object = undefined; own.numbers.target!.thing = 'region'; own.numbers.target!.formula = 'target_reached * 2' }, says: 'circle' },
  'claims for each order, and the person may not see Support': { id: 'claims-per-1000-orders', asker: 'of the ERP', says: 'is made of several sources, and you may not ask all of them' },
  'more groups than an answer puts together': { id: 'orders', by: 'customer.name', limit: 1_000, says: 'There are more than 1,000 groups' },
  'the share of parcels in a time in which the warehouse had none': { id: 'shipping-share', days: [{ from: '2025-01-01', to: '2025-12-31' }], says: 'not_begun' },
  'a share of a target that nobody has set': { id: 'of-nothing', days: [{ from: '2026-01-01', to: '2026-12-31' }], change: (own) => { write(own, 'no-target', { object: 'target', thing: undefined, formula: 'sum(amount)', where: 'amount < 0', day: 'month', unit: 'EUR' }); write(own, 'of-nothing', { thing: 'region', formula: '100 * turnover / no_target', where: undefined, day: undefined, unit: '%' }) }, says: 'divided_by_zero' },
}
describe('no number comes out of', () => {
  for (const [name, { id, by, day = null, days = null, change, asker, limit, says }] of Object.entries(TRAPS)) {
    test(name, async () => {
      const own = structuredClone(map)
      change?.(own)
      const said = async (): Promise<string> => {
        const paths = new Reach(own)
        const { number, problems } = checkAcross(id, own, paths)
        if (!number) return problems.map(({ message }) => message).join('\n')
        const { fields, days: months } = splitsOf(own, number, paths)
        const split = fields.find((one) => one.name === by)
        if (by !== undefined && !split) { const [object, field] = by.split('.') as [string, string]; return whyNotSplit(own, number, { object: own.things[object] ? fieldOfThing(own, own.things[object]!, field)!.object : object, field }, paths) ?? 'It can be split.' }
        if (day !== null && !months.isPossible) return months.why
        const tables = way.askable.tables.filter(({ connection }) => asker === undefined || connection === 'erp')
        const before = way.statements.length
        try {
          mayAsk([number], objectsOf(tables), titleOf)
          const { lines } = await workOut([number], [{ ...WHOLE, splits: split ? [split] : [], day, days }], asking({ map: own, tables, today: LAST_DAY, run: (question, objects) => way.run(question, objects), ...(limit && { limit }) }), titleOf)
          return lines.every(({ values: [value] }) => value!.value === null) ? lines[0]!.values[0]!.why! : `gave ${lines.length} numbers`
        } catch (error) {
          if (!(error instanceof NoNumber)) throw error
          // who may not ask is refused before a source hears of it
          if (asker) expect(way.statements.length).toBe(before)
          return error.message
        }
      }
      expect(await said()).toContain(says)
    })
  }
})

test('every statement that went to a system only reads', () => {
  expect(way.statements.length).toBeGreaterThan(100)
  expect([...new Set(way.statements.map(({ engine }) => engine))].sort()).toEqual(kinds ? ['mysql', 'postgresql', 'sqlserver'] : ['postgresql'])
  for (const { text, engine } of way.statements) expect({ text, problem: sqlProblem(text, DIALECTS[engine as keyof typeof DIALECTS]) }).toEqual({ text, problem: null })
})
