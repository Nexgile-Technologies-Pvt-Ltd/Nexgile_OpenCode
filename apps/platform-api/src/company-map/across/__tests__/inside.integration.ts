/**
 * Groups that lie in groups (#2215), in questions over one source and over two: the books have the tree of the product groups, and the offers of the CRM name only the number of one of them. How each
 * database goes up the tree is tested in packages/agent-runtime/src/ontology-checks/__tests__/inside-tests.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { MapAskLine } from '@nexgile/platform-client'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { type Call, first, MODEL } from '../../ask/__tests__/ask-world.ts'
import { askTheMap } from '../../ask/answer.ts'
import { type AcrossWorld, acrossWorld, ENTRIES } from './across-world.ts'

const may = (...agents_may: string[]) => ({ description: 'Made up.', agents_may })
const TEXT = { type: 'string', ...may('show', 'group', 'join') }
const WHOLE = { type: 'integer', ...may('show', 'group', 'join') }
const EUROS = { type: 'string', format: 'decimal', currency: 'EUR', ...may('show', 'add_up') }
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const LINK = (from: string, to: string, field: string, other = field) => ({ title: 'is of', from: { object: from, fields: [field] }, to: { object: to, fields: [other] }, many: 'from' })

const GROUPS = [['G', 'Garden', null], ['GF', 'Furniture', 'G'], ['GFC', 'Chairs', 'GF'], ['GT', 'Tools', 'G'], ['H', 'House', null], ['HK', 'Kitchen', 'H']] as const
type Group = (typeof GROUPS)[number][0]
const titles = (no: string): string[] => { const [, title, upper] = GROUPS.find(([own]) => own === no)!; return [title, ...(upper ? titles(upper) : [])] }
/** Sixty bookings of 1, 2, 3 …, and sixty offers of ten times as much, each for the next one of the groups. */
const all = Array.from({ length: 60 }, (_, at) => ({ n: at + 1, group: GROUPS[at % GROUPS.length]![0] as Group }))
const sum = (is: (titles: string[]) => boolean): number => all.reduce((total, { n, group }) => total + (is(titles(group)) ? n : 0), 0)
const inGarden = (one: string[]): boolean => one.includes('Garden')
const [GARDEN, HOUSE, TOTAL] = [sum(inGarden), sum((one) => !inGarden(one)), sum(() => true)]

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  const groupOf = `(array[${GROUPS.map(([no]) => `'${no}'`).join(', ')}])[1 + (n - 1) % ${GROUPS.length}]`
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`
      create table sales.offers (no int primary key, account_no text, group_no text, amount numeric(12, 2));
      insert into sales.offers select n, 'C-' || n, ${groupOf}, 10 * n from generate_series(1, 60) n;
      grant select on sales.offers to ${crmShop.reader};`)
    await erpShop.admin.query(`
      create table sales.groups (no text primary key, title text, upper_no text);
      insert into sales.groups values ${GROUPS.map(([no, title, upper]) => `('${no}', '${title}', ${upper === null ? 'null' : `'${upper}'`})`).join(', ')};
      create table sales.booked (no int primary key, customer_no text, group_no text, net numeric(12, 2));
      insert into sales.booked select n, (select customer_no from sales.debtors order by nullif(regexp_replace(customer_no, '\\D', '', 'g'), '')::bigint limit 1 offset n - 1), ${groupOf}, n from generate_series(1, 60) n;
      grant select on sales.groups, sales.booked to ${erpShop.reader};`)
  }, undefined, { entries: {
    ...ENTRIES,
    'object/product-group': { title: 'Product group', table: 'sales.groups', key: ['no'], questions: inSource('erp'), fields: { no: TEXT, title: TEXT, upper_no: { ...TEXT, nullable: true } } },
    'object/offer': { title: 'Offers', table: 'sales.offers', key: ['no'], questions: inSource('crm'), fields: { no: WHOLE, account_no: TEXT, group_no: TEXT, amount: EUROS } },
    'object/booked': { title: 'Booked', table: 'sales.booked', key: ['no'], questions: inSource('erp'), fields: { no: WHOLE, customer_no: TEXT, group_no: TEXT, net: EUROS } },
    'link/group-in-group': { ...LINK('product-group', 'product-group', 'upper_no', 'no'), inside: true },
    'link/offer-account': LINK('offer', 'account', 'account_no'), 'link/booked-debtor': LINK('booked', 'debtor', 'customer_no'),
    'link/booked-group': LINK('booked', 'product-group', 'group_no', 'no'), 'link/offer-group': LINK('offer', 'product-group', 'group_no', 'no'),
    'number/offered': { title: 'Offered', object: 'offer', formula: 'sum(amount)', unit: 'EUR' },
    'number/booked-net': { title: 'Booked net', object: 'booked', formula: 'sum(net)', unit: 'EUR' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

const cells = (rows: ReadonlyArray<ReadonlyArray<string | null>>): Array<Array<string | number | null>> => rows.map((row) => row.map((cell) => (cell === null || !/^-?[\d.]+$/.test(cell) ? cell : Number(cell))))
const asked = async (query: string) => { const { answer, question } = await a.ask(query); expect([query, question.message]).toEqual([query, null]); return cells(answer!.rows) }
const notes = async (query: string): Promise<string[]> => { const { answer, question } = await a.ask(query); expect([query, question.message]).toEqual([query, null]); return answer!.notes.filter((note) => /lies? below|^Below/.test(note)) }
const BOOKED = 'from booked b join product_group g on g.no = b.group_no'
const OFFERED = 'from offer o join product_group g on g.no = o.group_no'
const LEFT = 'Below "Garden" of "Product group" lie 3 others, "Furniture", "Tools" and "Chairs", and what belongs to them does not count here.'

describe('a question over one source', () => {
  test('takes a group with everything below it, and has the main group of each row', async () => {
    expect(await asked(`select sum(b.net) as x ${BOOKED} where inside(g.title, 'Garden')`)).toEqual([[GARDEN]])
    expect(await asked(`select level(g.title, 1) as main, sum(b.net) as x ${BOOKED} group by 1 order by 1`)).toEqual([['Garden', GARDEN], ['House', HOUSE]])
    expect(await asked('select level(product_group.title, 1) as main, booked_net from booked group by 1 order by 1')).toEqual([['Garden', GARDEN], ['House', HOUSE]])
  })
  test('works on its lines: the share of each, the best one of each, and the average of them', async () => {
    expect(await asked(`select level(g.title, 1) as main, round(100 * sum(b.net) / sum(sum(b.net)) over (), 1) as share ${BOOKED} group by 1 order by 1`)).toEqual([['Garden', Number((100 * GARDEN / TOTAL).toFixed(1))], ['House', Number((100 * HOUSE / TOTAL).toFixed(1))]])
    const parts = (name: string): number => sum((one) => inGarden(one) && (one.at(-2) ?? 'Garden') === name)
    const best = ['Garden', 'Furniture', 'Tools'].map((name) => [name, parts(name)] as const).toSorted(([, x], [, y]) => y - x)[0]!
    expect(await asked(`select level(g.title, 1) as main, level(g.title, 2) as part, sum(b.net) as x ${BOOKED} where inside(g.title, 'Garden') group by 1, 2 qualify rank() over (partition by level(g.title, 1) order by sum(b.net) desc) = 1`)).toEqual([['Garden', ...best]])
    expect(await asked(`select avg(x) as middle from (select level(g.title, 1) as main, sum(b.net) as x ${BOOKED} group by 1)`)).toEqual([[TOTAL / 2]])
  })
  test('says what lies below a group that it asks for alone', async () => {
    expect(await asked(`select sum(b.net) as x ${BOOKED} where g.title = 'Garden'`)).toEqual([[sum(([own]) => own === 'Garden')]])
    expect(await notes(`select sum(b.net) as x ${BOOKED} where g.title = 'Garden'`)).toEqual([LEFT])
    expect(await notes("select booked_net from booked where group_no = 'H'")).toEqual(['Below "H" of "Product group" lies 1 other, "Kitchen", and what belongs to it does not count here.'])
    expect(await notes(`select g.title, sum(b.net) as x ${BOOKED} group by g.title`)).toEqual(['Each line is one "Product group" alone, without what lies below it.'])
    for (const where of ["g.title = 'Chairs'", "inside(g.title, 'Garden')", "b.no = 3"]) expect([where, await notes(`select sum(b.net) as x ${BOOKED} where ${where}`)]).toEqual([where, []])
  })
})

describe('a question over two sources', () => {
  test('the offers of one system by the groups of the other', async () => {
    expect(await asked(`select sum(o.amount) as x ${OFFERED} where inside(g.title, 'Garden')`)).toEqual([[10 * GARDEN]])
    expect(await asked(`select level(g.title, 1) as main, sum(o.amount) as x ${OFFERED} group by 1 order by 1`)).toEqual([['Garden', 10 * GARDEN], ['House', 10 * HOUSE]])
    expect(await asked('select level(product_group.title, 1) as main, offered from offer group by 1 order by 1')).toEqual([['Garden', 10 * GARDEN], ['House', 10 * HOUSE]])
    expect(await asked(`select sum(o.amount) as x ${OFFERED} where not inside(g.no, 'GF', 'H')`)).toEqual([[10 * sum((one) => !one.includes('Furniture') && !one.includes('House'))]])
  })
  test('says what lies below a group that it asks for alone', async () => {
    expect(await notes(`select sum(o.amount) as x ${OFFERED} where g.title = 'Garden'`)).toEqual([LEFT])
    expect(await notes(`select sum(o.amount) as x ${OFFERED} where inside(g.title, 'Garden')`)).toEqual([])
  })
  test('the customers that bought something of a group', async () => {
    const [[many]] = await asked("select count(*) as n from debtor d where exists (select 1 from booked b join product_group g on g.no = b.group_no where b.customer_no = d.customer_no and inside(g.title, 'Garden'))") as [[number]]
    expect(many).toBe(all.filter(({ group }) => inGarden(titles(group))).length)
  })
  test('the numbers of both systems beside each other', async () => {
    expect(await asked('select level(product_group.title, 1) as main, booked_net, offered from product_group group by 1 order by 1')).toEqual([['Garden', GARDEN, 10 * GARDEN], ['House', HOUSE, 10 * HOUSE]])
    expect(await asked("select booked_net, offered from product_group where inside(product_group.title, 'Garden')")).toEqual([[GARDEN, 10 * GARDEN]])
    expect(await asked("select booked_net filter (where inside(product_group.title, 'Garden')) as garden, booked_net filter (where inside(product_group.title, 'House')) as house, offered from product_group")).toEqual([[GARDEN, HOUSE, 10 * TOTAL]])
    expect(await asked("select offered from product_group where title = 'Garden'")).toEqual([[10 * sum(([own]) => own === 'Garden')]])
    expect(await notes("select booked_net, offered from product_group where title = 'Garden'")).toEqual([LEFT])
    expect(await notes('select title, booked_net, offered from product_group group by title')).toEqual(['Each line is one "Product group" alone, without what lies below it.'])
  })
})

describe('Ask', () => {
  test('a model that asks for one group alone hears what lies below it, once', async () => {
    const question = 'How much did we book in Garden?'
    const lines: MapAskLine[] = []
    const count = (query: string, more: object = {}): Call => ['count_with_map', { query, row: 'last', unit: 'EUR', question, no_check: 'No other table has it.', ...more }] as Call
    const whole = count(`select sum(b.net) as booked ${BOOKED} where inside(g.title, 'Garden')`)
    model.reset(first([count(`select sum(b.net) as booked ${BOOKED} where g.title = 'Garden'`)], [whole]))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    expect(model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n')).toContain("Write inside(g.title, 'Garden') in place of g.title = 'Garden'")
    expect(model.asked[0]!.instructions).toContain("inside(product_group.title, 'X') is a condition for X with everything below it")
    const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
    expect([Number(card?.value), card?.unit]).toEqual([GARDEN, 'EUR'])
  })
})
