/**
 * Amounts that a source keeps in cents, in thousands and in the smallest coin of each currency (#2215), in questions over one source and over two. How each database is asked for them is tested in
 * packages/agent-runtime/src/ontology-checks/__tests__/kept-in-tests.ts.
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
const amount = (title: string, more: object) => ({ type: 'string', format: 'decimal', title, ...may('show', 'add_up'), ...more })
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const LINK = (from: string, to: string, field: string) => ({ title: 'is of', from: { object: from, fields: [field] }, to: { object: to, fields: [field] }, many: 'from' })

/** Forty offers of 1.11, 2.22, 3.33 … euros. The books have the same amounts in full, and the plan of each customer is two thousand euros. */
const all = Array.from({ length: 40 }, (_, at) => at + 1)
const cents = (of: readonly number[]): number => of.reduce((sum, one) => sum + 111 * one, 0)
const TOTAL = cents(all) / 100

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`
      create table sales.offers (no int primary key, account_no text, net_ct bigint, paid bigint, currency text);
      insert into sales.offers select n, 'C-' || n, 111 * n, 5000, case when n % 4 = 0 then 'JPY' else 'EUR' end from generate_series(1, 40) n;
      grant select on sales.offers to ${crmShop.reader};`)
    await erpShop.admin.query(`
      create table sales.booked (no int primary key, customer_no text, net numeric(12, 2), plan_teur int);
      insert into sales.booked select n, (select customer_no from sales.debtors order by nullif(regexp_replace(customer_no, '\\D', '', 'g'), '')::bigint limit 1 offset n - 1), 1.11 * n, 2 from generate_series(1, 40) n;
      grant select on sales.booked to ${erpShop.reader};`)
  }, undefined, { entries: {
    ...ENTRIES,
    'object/offer': { title: 'Offers', table: 'sales.offers', key: ['no'], questions: inSource('crm'), fields: {
      no: WHOLE, account_no: TEXT, net: amount('Net', { column: 'net_ct', currency: 'EUR', kept_in: 'hundredths' }), paid: amount('Paid', { currency_field: 'currency', kept_in: 'minor_units' }), currency: TEXT,
    } },
    'object/booked': { title: 'Booked', table: 'sales.booked', key: ['no'], questions: inSource('erp'), fields: { no: WHOLE, customer_no: TEXT, net: amount('Net booked', { currency: 'EUR' }), plan: amount('Plan', { column: 'plan_teur', currency: 'EUR', kept_in: 'thousands' }) } },
    'link/offer-account': LINK('offer', 'account', 'account_no'), 'link/booked-debtor': LINK('booked', 'debtor', 'customer_no'), 'link/booked-offer': { title: 'is for the offer', from: { object: 'booked', fields: ['no'] }, to: { object: 'offer', fields: ['no'] }, many: 'from' },
    'number/offered': { title: 'Offered', object: 'offer', formula: 'sum(net)' },
    'number/large-offers': { title: 'Large offers', object: 'offer', formula: 'count()', where: 'net > 40' },
    'number/booked-net': { title: 'Booked net', object: 'booked', formula: 'sum(net)' },
    'number/planned': { title: 'Planned', object: 'booked', formula: 'sum(plan)' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

const numbers = (rows: ReadonlyArray<ReadonlyArray<string | null>>): number[][] => rows.map((row) => row.map(Number))
const asked = async (query: string) => { const { answer, question } = await a.ask(query); expect([query, question.message]).toEqual([query, null]); return numbers(answer!.rows) }

describe('a question over one source', () => {
  test('has the amounts in full, and its limits are in full', async () => {
    expect(await asked('select sum(net) as x, max(net) as most from offer')).toEqual([[TOTAL, 44.4]])
    expect(await asked('select count(*) as n from offer where net > 40')).toEqual([[all.filter((n) => 111 * n > 4000).length]])
    expect(await asked('select no, net from offer where net = 2.22')).toEqual([[2, 2.22]])
    expect(await asked('select sum(plan) as x from booked')).toEqual([[80_000]])
  })
  test('has whole yen where the row says yen', async () => {
    const { answer } = await a.ask('select currency, sum(paid) as x from offer group by currency order by currency')
    expect(answer!.rows.map(([currency, sum]) => [currency, Number(sum)])).toEqual([['EUR', 30 * 50], ['JPY', 10 * 5000]])
  })
  test('that divides by 100 itself hears that nobody has to', async () => {
    const { answer, question } = await a.ask('select sum(net) / 100 as x from offer')
    expect([answer, question.message]).toEqual([null, '"Net" comes in full, in EUR: the map knows in what its source keeps it. Take "/ 100" out.'])
  })
})

describe('a question over two sources', () => {
  test('holds cents against euros and thousands, for all of them and for each customer', async () => {
    expect(await asked('select offered, booked_net, offered - booked_net as more, planned from customer')).toEqual([[TOTAL, TOTAL, 0, 80_000]])
    const each = await asked('select count(*) as n from booked b join offer o on o.no = b.no where b.net = o.net')
    expect(each).toEqual([[40]])
    expect(await asked('select large_offers from customer')).toEqual([[all.filter((n) => 111 * n > 4000).length]])
  })
})

describe('Ask', () => {
  test('a model that divides the cents itself hears it once, and the card has euros', async () => {
    const question = 'How much did we offer?'
    const lines: MapAskLine[] = []
    const count = (query: string, more: object = {}): Call => ['count_with_map', { query, row: 'last', unit: 'EUR', question, ...more }] as Call
    model.reset(first([count('select sum(net) / 100 as offered from offer')], [count('select sum(net) as offered from offer')], [count('select sum(net) as offered from offer', { no_check: 'No other table has it.' })]))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    expect(model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n')).toContain('Take "/ 100" out.')
    expect(model.asked[0]!.instructions).toContain('in full: never divide it by 100')
    const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
    expect([Number(card?.value), card?.unit]).toEqual([TOTAL, 'EUR'])
    expect(JSON.stringify(card?.says ?? [])).not.toMatch(/cents/i)
  })
})
