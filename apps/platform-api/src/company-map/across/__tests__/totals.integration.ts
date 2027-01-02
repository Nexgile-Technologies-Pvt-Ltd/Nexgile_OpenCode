/**
 * Tables with a line "Total" among the lines that it adds up (PRV-6, #2481): a list out of a spreadsheet, and the same out of a warehouse. Every number here is held against one that the database counts
 * without these lines.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { MapAskLine } from '@nexgile/platform-client'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { type Call, first, MODEL } from '../../ask/__tests__/ask-world.ts'
import { askTheMap } from '../../ask/answer.ts'
import { askAcross } from '../ask.ts'
import { type AcrossWorld, acrossWorld, ENTRIES } from './across-world.ts'

const may = (...agents_may: string[]) => ({ description: 'Made up.', agents_may })
const TEXT = { type: 'string', ...may('show', 'group', 'join') }
const AMOUNT = { type: 'string', format: 'decimal', title: 'Turnover', unit: 'pcs', ...may('show', 'add_up') }
const LIST = (title: string, table: string, key: string[], fields: object, rows: object[] = [{ who: 'role:sales', all: true }]) => ({ title, table, key, questions: { connection: 'erp', time_zone: 'Europe/Berlin', rows }, fields })
const MARK = 'has lines that hold a total of the others'

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  a = await acrossWorld(async ({ erpShop }) => {
    // 12 months of three regions, and a total for each month: 100, 200, 300 and 600 in every one of them
    await erpShop.admin.query(`
      create table sales.by_region (region text, month text, turnover numeric(12, 2), primary key (region, month));
      insert into sales.by_region select r.name, '2026-' || lpad(m::text, 2, '0'), r.amount from generate_series(1, 12) m, (values ('North', 100), ('South', 200), ('East', 300), ('Total', 600)) r(name, amount);
      create table sales.cube (region text, product text, pieces numeric(12, 2), primary key (region, product));
      insert into sales.cube select coalesce(r, 'All'), coalesce(p, 'All'), sum(n) from (values ('North', 'Lamps', 10), ('North', 'Chairs', 20), ('South', 'Lamps', 30), ('South', 'Chairs', 50)) v(r, p, n) group by cube (r, p);
      create table sales.price_list (id int primary key, customer_group text, product text, price numeric(12, 2));
      insert into sales.price_list values (1, 'All', 'Lamp', 20), (2, 'Dealers', 'Lamp', 15), (3, 'Dealers', 'Chair', 40), (4, 'Hotels', 'Chair', 35), (5, 'All', 'Table', 90);
      create table sales.by_customer (customer text primary key, turnover numeric(12, 2));
      insert into sales.by_customer values ('Total', 30), ('Arbor', 400), ('Birke', 500), ('Cedar', 70);
      create table sales.spread (id int primary key, region text, turnover numeric(12, 2));
      insert into sales.spread values (1, 'North', 10), (2, 'South', 20), (3, 'West', 30), (4, 'Alle Regionen', 60);
      grant select on sales.by_region, sales.cube, sales.price_list, sales.by_customer, sales.spread to ${erpShop.reader};`)
  }, undefined, { entries: {
    ...ENTRIES,
    'object/by-region': LIST('Turnover by region', 'sales.by_region', ['region', 'month'], { region: { ...TEXT, title: 'Region' }, month: { ...TEXT, title: 'Month' }, turnover: AMOUNT }, [{ who: 'role:sales', all: true }]),
    'object/cube': LIST('Pieces by region and product', 'sales.cube', ['region', 'product'], { region: { ...TEXT, title: 'Region' }, product: { ...TEXT, title: 'Product' }, pieces: { ...AMOUNT, title: 'Pieces' } }),
    'object/price-list': LIST('Prices', 'sales.price_list', ['id'], { id: { type: 'integer', ...may('show') }, customer_group: { ...TEXT, title: 'Customer group' }, product: { ...TEXT, title: 'Product' }, price: { ...AMOUNT, title: 'Price' } }),
    'object/by-customer': LIST('Turnover by customer', 'sales.by_customer', ['customer'], { customer: { ...TEXT, title: 'Customer' }, turnover: AMOUNT }),
    'object/spread': LIST('A list out of a spreadsheet', 'sales.spread', ['id'], { id: { type: 'integer', ...may('show') }, region: { ...TEXT, title: 'Region' }, turnover: AMOUNT }),
    'number/turnover-of-regions': { title: 'Turnover of the regions', object: 'by-region', formula: 'sum(turnover)' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

/** The sentence about these lines, and the numbers of the answer. */
async function asked(query: string): Promise<[rows: Array<Array<string | number | null>>, says: string[]]> {
  const { answer, question } = await a.ask(query)
  if (!answer) throw new Error(`${query}: ${question.message}`)
  return [answer.rows.map((row) => row.map((one) => (one !== null && /^-?\d+(\.\d+)?$/.test(one) ? Number(one) : one))), answer.notes.filter((note) => note.includes(MARK))]
}
const told = (field: string, of: string, values: string): string => `"${field}" of "${of}" ${MARK}, ${values}, and they count here like any other line.`

test('a sum, an average, a count and the largest one say that there is a total among the lines', async () => {
  const of = (values: string) => [told('Region', 'Turnover by region', values)]
  expect(await asked('select sum(turnover) as x from by_region')).toEqual([[[14_400]], of('"Total" 12')])
  expect(await asked("select sum(turnover) as x from by_region where month = '2026-12'")).toEqual([[[1_200]], of('"Total" 1')])
  expect(await asked('select avg(turnover) as x from by_region')).toEqual([[[300]], of('"Total" 12')])
  expect(await asked('select count(distinct region) as x from by_region')).toEqual([[[4]], of('"Total" 12')])
  expect(await asked('select region, sum(turnover) as x from by_region group by region order by x desc limit 1')).toEqual([[['Total', 7_200]], of('"Total" 12')])
  expect(await asked('select region, by_region.turnover from by_region order by by_region.turnover desc limit 1')).toEqual([[['Total', 600]], of('"Total" 12')])
  // a number that somebody has approved without seeing it
  expect(await asked('select turnover_of_regions from by_region')).toEqual([[[14_400]], of('"Total" 12')])
})
test('whoever leaves them out, takes them alone, or looks at the lines themselves hears nothing', async () => {
  expect(await asked("select sum(turnover) as x from by_region where region <> 'Total'")).toEqual([[[7_200]], []])
  expect(await asked("select sum(turnover) as x from by_region where region = 'Total'")).toEqual([[[7_200]], []])
  expect(await asked("select sum(turnover) as x from by_region where region = 'North'")).toEqual([[[1_200]], []])
  expect(await asked("select region, by_region.turnover from by_region where month = '2026-01'")).toEqual([expect.any(Array) as never, []])
})
test('"All" is a total where it holds what the others have together, in each of two columns, and a price for everybody is none', async () => {
  const [[[all]], says] = await asked('select sum(pieces) as x from cube') as [number[][], string[]]
  expect([all, says]).toEqual([440, [told('Region', 'Pieces by region and product', '"All" 3'), told('Product', 'Pieces by region and product', '"All" 3')]])
  expect(await asked("select sum(pieces) as x from cube where region <> 'All' and product <> 'All'")).toEqual([[[110]], []])
  expect((await asked('select sum(price) as x from price_list'))[1]).toEqual([])
  expect((await asked('select avg(price) as x from price_list'))[1]).toEqual([])
  expect((await asked('select count(*) as x from price_list'))[1]).toEqual([])
})
test('a customer who is called "Total" has a part of the turnover, and is no total', async () => {
  expect(await asked('select sum(turnover) as x from by_customer')).toEqual([[[1_000]], []])
})
test('"Alle Regionen" in a list with a number for each line', async () => {
  expect(await asked('select sum(turnover) as x from spread')).toEqual([[[120]], [told('Region', 'A list out of a spreadsheet', '"Alle Regionen" 1')]])
})
test('a table that belongs to another one is not asked, and one without a total is asked once an hour', async () => {
  const env = { ...a.x.env }
  const many = async (question: string): Promise<number> => {
    const id = Bun.randomUUIDv7()
    await askAcross(env, { orgId: a.x.A, id, userId: a.editor.userId, workspaceId: null, sessionId: null, title: 'How many', question }, new AbortController().signal)
    return (await a.sent(id)).length
  }
  expect([await many('select count(*) as x from invoice'), await many('select count(*) as x from invoice')]).toEqual([1, 1])
  // its two texts. One of them says "All", so the rows of the question are looked at each time
  expect([await many('select sum(price) as x from price_list where id < 100'), await many('select sum(price) as x from price_list where id < 101')]).toEqual([5, 4])
  a.x.w.clock.now += 3_700_000
  try { expect(await many('select sum(price) as x from price_list where id < 102')).toBe(5) } finally { a.x.w.clock.now -= 3_700_000 }
})
test('the model hears it once and leaves them out, and a card that keeps them says so', async () => {
  const ask = async (question: string, queries: readonly string[]) => {
    const lines: MapAskLine[] = []
    const count = (query: string): Call => ['count_with_map', { query, no_check: 'No other table has it.', row: 'last', unit: 'pcs', question }] as Call
    model.reset(first(...queries.map((query) => [count(query)])))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
    return { heard: model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n'), value: Number(card?.value), says: (card?.says ?? []).map((note) => noteInWords(note, 'de', (key) => key)) }
  }
  const [WITH, WITHOUT] = ['select sum(turnover) as turnover from by_region', "select sum(turnover) as turnover from by_region where region <> 'Total'"]
  const right = await ask('What is our turnover over all regions?', [WITH, WITHOUT])
  expect(right.heard).toContain(`${told('Region', 'Turnover by region', '"Total" 12')} Such a line adds up what the others say`)
  expect([right.value, right.says.includes('dataAnswer.says.totals')]).toEqual([7_200, false])
  const kept = await ask('What does everything in the list add up to?', [WITH, WITH])
  expect([kept.value, kept.says.includes('dataAnswer.says.totals')]).toEqual([14_400, true])
})
