/**
 * The exchange rate that stands in the row of each invoice (#2215), in questions over one source and over two: the books say what one unit of the currency is worth in euros, and the offers how many
 * units one euro is worth. How each database is asked for them is tested in packages/agent-runtime/src/ontology-checks/__tests__/rate-tests.ts.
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
const rate = (title: string, from: string, to: string) => ({ type: 'string', format: 'decimal', title, ...may('show'), rate: { from, to } })
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const LINK = (from: string, to: string, field: string) => ({ title: 'is of', from: { object: from, fields: [field] }, to: { object: to, fields: [field] }, many: 'from' })

/** Forty invoices of 10, 20, 30 … Every second one is in dollars, worth half a euro, and the books leave the rate of those in euros at 0. Nobody has entered the rate of the last one in dollars. */
const all = Array.from({ length: 40 }, (_, at) => at + 1)
const euros = (n: number): number | null => (n % 2 === 1 ? 10 * n : n === 40 ? null : 5 * n)
const sum = (of: readonly number[]): number => of.reduce((total, n) => total + (euros(n) ?? 0), 0)
const TOTAL = sum(all)

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`
      create table sales.offers (no int primary key, account_no text, amount numeric(12, 2), currency_code text, currency_factor numeric(18, 10));
      insert into sales.offers select n, 'C-' || n, 10 * n, case when n % 2 = 0 then 'USD' end, case when n = 40 then null when n % 2 = 0 then 2 else 0 end from generate_series(1, 40) n;
      grant select on sales.offers to ${crmShop.reader};`)
    await erpShop.admin.query(`
      create table sales.booked (no int primary key, customer_no text, net numeric(12, 2), waers text, kursf numeric(9, 5), home text);
      insert into sales.booked select n, (select customer_no from sales.debtors order by nullif(regexp_replace(customer_no, '\\D', '', 'g'), '')::bigint limit 1 offset n - 1), 10 * n, case when n % 2 = 0 then 'USD' else 'EUR' end,
        case when n = 40 then null when n % 2 = 0 then 0.5 else 0 end, 'EUR' from generate_series(1, 40) n;
      grant select on sales.booked to ${erpShop.reader};`)
  }, undefined, { entries: {
    ...ENTRIES,
    'object/offer': { title: 'Offers', table: 'sales.offers', key: ['no'], questions: inSource('crm'), fields: {
      no: WHOLE, account_no: TEXT, currency_code: TEXT, amount: amount('Offered', { currency_field: 'currency_code' }), currency_factor: rate('Currency factor', 'EUR', 'currency_code'),
    } },
    'object/booked': { title: 'Booked', table: 'sales.booked', key: ['no'], questions: inSource('erp'), fields: { no: WHOLE, customer_no: TEXT, waers: TEXT, net: amount('Net booked', { currency_field: 'waers' }), kursf: rate('Exchange rate', 'waers', 'EUR') } },
    'link/offer-account': LINK('offer', 'account', 'account_no'), 'link/booked-debtor': LINK('booked', 'debtor', 'customer_no'), 'link/booked-offer': { title: 'is for the offer', from: { object: 'booked', fields: ['no'] }, to: { object: 'offer', fields: ['no'] }, many: 'none' },
    'number/offered': { title: 'Offered', object: 'offer', formula: 'sum(amount / currency_factor)', unit: 'EUR' },
    'number/booked-net': { title: 'Booked net', thing: 'customer', formula: 'sum(booked.net * booked.kursf)', unit: 'EUR' },
    'number/large-offers': { title: 'Large offers', object: 'offer', formula: 'count()', where: 'amount / currency_factor > 100' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

const numbers = (rows: ReadonlyArray<ReadonlyArray<string | null>>): Array<Array<number | null>> => rows.map((row) => row.map((cell) => (cell === null ? null : Number(cell))))
const asked = async (query: string) => { const { answer, question } = await a.ask(query); expect([query, question.message]).toEqual([query, null]); return numbers(answer!.rows) }

describe('a question over one source', () => {
  test('has each amount with the rate of its row, and its own currency at 1', async () => {
    expect(await asked('select sum(net * kursf) as x, max(net * kursf) as most from booked')).toEqual([[TOTAL, 390]])
    expect(await asked('select sum(amount / currency_factor) as x from offer')).toEqual([[TOTAL]])
    expect(await asked('select no, net, net * kursf as eur from booked where no < 4 order by no')).toEqual([[1, 10, 10], [2, 20, 10], [3, 30, 30]])
    expect(await asked('select count(*) as n from booked where net * kursf > 100')).toEqual([[all.filter((n) => (euros(n) ?? 0) > 100).length]])
  })
  test('says how many amounts it left out because nobody has entered their rate', async () => {
    const notes = async (query: string): Promise<string[]> => (await a.ask(query)).answer!.notes.filter((note) => note.includes('exchange rate'))
    expect(await notes('select sum(net * kursf) as x from booked')).toEqual(['1 row of "Booked" in another currency has no exchange rate in "Exchange rate", so its amount is left out here.'])
    expect(await notes('select sum(amount / currency_factor) as x from offer where no > 20')).toEqual(['1 row of "Offers" in another currency has no exchange rate in "Currency factor", so its amount is left out here.'])
    expect(await notes('select sum(net * kursf) as x from booked where no < 40')).toEqual([])
    expect(await notes('select sum(net) as x from booked where waers = \'USD\'')).toEqual([])
    expect(await notes('select booked_net from customer')).toEqual(['1 row of "Booked" in another currency has no exchange rate in "Exchange rate", so its amount is left out here.'])
  })
  test('with two currencies in a sum names the column that has the rate', async () => {
    const { answer, question } = await a.ask('select sum(net) as x from booked')
    expect(answer).toBeNull()
    expect(question.message).toContain('take net * kursf, with the rate of each row: it is in EUR.')
    expect((await a.ask('select sum(amount * currency_factor) as x from offer')).question.message).toContain('For the amount in EUR write amount / currency_factor.')
  })
})

describe('a question over two sources', () => {
  test('holds the euros of both systems against each other', async () => {
    expect(await asked('select offered, booked_net, offered - booked_net as more from customer')).toEqual([[TOTAL, TOTAL, 0]])
    expect(await asked('select large_offers from customer')).toEqual([[all.filter((n) => (euros(n) ?? 0) > 100).length]])
    expect(await asked('select count(*) as n from booked b join offer o on o.no = b.no where b.net * b.kursf = o.amount / o.currency_factor')).toEqual([[39]])
  })
  test('adds up and has an average of what both systems say', async () => {
    const known = all.filter((n) => euros(n) !== null)
    const [[total, middle, both]] = await asked('select sum(b.net * b.kursf) as total, avg(b.net * b.kursf) as middle, sum(b.net * b.kursf + o.amount / o.currency_factor) as twice from booked b join offer o on o.no = b.no') as [[number, number, number]]
    expect([total, Number(middle.toFixed(2)), both]).toEqual([TOTAL, Number((TOTAL / known.length).toFixed(2)), 2 * TOTAL])
    const regions = await a.ask('select c.region, sum(b.net * b.kursf) as eur from customer c join booked b on b.customer_no = c.customer_no group by c.region order by c.region')
    expect(regions.question.message).toBeNull()
    expect(regions.answer!.rows.reduce((whole, [, one]) => whole + Number(one), 0)).toBe(TOTAL)
  })
  test('has an invoice in euros at its own amount behind ON too, whatever its rate says', async () => {
    const wanted = all.filter((n) => (euros(n) ?? Infinity) < 100).length
    expect(await asked('select count(*) as n from offer o join booked b on b.no = o.no and b.net * b.kursf < 100')).toEqual([[wanted]])
    expect(await asked('select count(b.no) as n from offer o left join booked b on b.no = o.no and b.net * b.kursf < 100')).toEqual([[wanted]])
  })
  test('rounds no amount before all of them are added up, and shows cents, as one source alone does', async () => {
    // a third of a cent in each row is a cent and a half in all of them
    const third = (of: string) => `sum(${of} * b.net * b.kursf / 3000)`
    const [[one]] = await asked(`select ${third('1')} as x from booked b`) as [[number]]
    const { answer } = await a.ask(`select c.region, ${third('1')} as x from customer c join booked b on b.customer_no = c.customer_no group by c.region`)
    expect(answer!.rows.every(([, value]) => /^-?\d+(?:\.\d{1,2})?$/.test(value!))).toBe(true)
    expect(Number((TOTAL / 3000).toFixed(2))).toBe(one)
    expect(await asked(`select count(distinct c.region) as n, ${third('1')} as x from customer c join booked b on b.customer_no = c.customer_no`)).toEqual([[expect.any(Number), one]])
  })
})

describe('Ask', () => {
  test('a model that adds up two currencies hears of the rate, and the card has euros', async () => {
    const question = 'How much did we book?'
    const lines: MapAskLine[] = []
    const count = (query: string, more: object = {}): Call => ['count_with_map', { query, row: 'last', unit: 'EUR', question, ...more }] as Call
    model.reset(first([count('select sum(net) as booked from booked')], [count('select sum(net * kursf) as booked from booked')], [count('select sum(net * kursf) as booked from booked', { no_check: 'No other table has it.' })]))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    expect(model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n')).toContain('take net * kursf')
    expect(model.asked[0]!.instructions).toContain('an amount in the currency that waers names * kursf is in EUR')
    const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
    expect([Number(card?.value), card?.unit]).toEqual([TOTAL, 'EUR'])
  })
})
