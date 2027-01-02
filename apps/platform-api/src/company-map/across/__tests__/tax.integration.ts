/**
 * What people have paid in the shop, with the tax in it, and the same orders in the books without it (#2215), in questions over one source and over two. Which amounts belong together is tested
 * in packages/agent-spec/src/asked/__tests__/tax.test.ts.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { MapAskLine } from '@nexgile/platform-client'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { type Call, first, MODEL } from '../../ask/__tests__/ask-world.ts'
import { askTheMap } from '../../ask/answer.ts'
import { type AcrossWorld, acrossWorld, ENTRIES } from './across-world.ts'

const may = (...agents_may: string[]) => ({ description: 'Made up.', agents_may })
const TEXT = { type: 'string', ...may('show', 'group', 'join') }
const amount = (title: string, tax?: string) => ({ type: 'string', format: 'decimal', currency: 'EUR', title, ...may('show', 'add_up'), ...(tax !== undefined && { tax }) })
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const LINK = (from: string, to: string, field: string) => ({ title: 'is of', from: { object: from, fields: [field] }, to: { object: to, fields: [field] }, many: 'from' })

/** Forty orders. Each is of 100 euros more than the one before it, and 19 % comes on top. */
const NET = Array.from({ length: 40 }, (_, n) => 100 * (n + 1)).reduce((sum, one) => sum + one, 0)
const [VAT, PAID] = [NET * 0.19, NET * 1.19]

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`
      create table sales.web_orders (no int primary key, account_no text, paid numeric(12, 2), discount numeric(12, 2));
      insert into sales.web_orders select n, 'C-' || n, 119 * n, 1 from generate_series(1, 40) n;
      grant select on sales.web_orders to ${crmShop.reader};`)
    await erpShop.admin.query(`
      create table sales.booked (no int primary key, customer_no text, net numeric(12, 2), vat numeric(12, 2));
      insert into sales.booked select n, (select customer_no from sales.debtors order by customer_no limit 1 offset n), 100 * n, 19 * n from generate_series(1, 40) n;
      grant select on sales.booked to ${erpShop.reader};`)
  }, undefined, { entries: {
    ...ENTRIES,
    'object/web-order': { title: 'Web order', table: 'sales.web_orders', key: ['no'], questions: inSource('crm'), fields: { no: { type: 'integer', ...may('show', 'group') }, account_no: TEXT, paid: amount('Paid', 'included'), discount: amount('Discount') } },
    'object/booked': { title: 'Booked order', table: 'sales.booked', key: ['no'], questions: inSource('erp'), fields: { no: { type: 'integer', ...may('show', 'group') }, customer_no: TEXT, net: amount('Net', 'excluded'), vat: amount('VAT', 'alone') } },
    'link/web-order-account': LINK('web-order', 'account', 'account_no'), 'link/booked-debtor': LINK('booked', 'debtor', 'customer_no'),
    'number/web-turnover': { title: 'Turnover of the shop', object: 'web-order', formula: 'sum(paid)', unit: 'EUR' },
    'number/book-turnover': { title: 'Turnover of the books', object: 'booked', formula: 'sum(net)', unit: 'EUR' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

const numbers = (rows: ReadonlyArray<ReadonlyArray<string | null>>): number[][] => rows.map((row) => row.map(Number))

describe('a question over one source', () => {
  test('adds the tax to the price without it, and says what came out', async () => {
    const { answer } = await a.ask('select sum(net) as net, sum(vat) as vat, sum(net) + sum(vat) as gross from booked')
    expect(numbers(answer!.rows)).toEqual([[NET, VAT, PAID]])
    expect(answer!.notes).toContain('Without the tax: "net".')
    expect(answer!.notes).toContain('With the tax in it: "gross".')
  })
  test('says of an amount of which nobody has said it that the sum can be wrong', async () => {
    const { answer } = await a.ask('select sum(paid) - sum(discount) as after from web_order')
    expect(numbers(answer!.rows)).toEqual([[PAID - 40]])
    expect(answer!.notes.filter((note) => note.includes('nobody has said whether the tax is in'))).toHaveLength(1)
  })
})

describe('a question over two sources', () => {
  test('with one of each kind beside the other gives both, and says which one is which, also in the language of whoever reads it', async () => {
    const { answer, question } = await a.ask('select web_turnover, book_turnover from customer')
    expect([question.message, numbers(answer?.rows ?? [])]).toEqual([null, [[PAID, NET]]])
    const said = answer!.notes.map((note) => noteInWords(note, 'de', (key, values) => `${key} ${JSON.stringify(values)}`))
    expect(said.filter((one) => one.startsWith('dataAnswer.says.tax') || one.includes('ax'))).toHaveLength(2)
  })
  test('never adds the two up, and the sentence says which one has the tax in it', async () => {
    for (const query of ['select web_turnover + book_turnover as x from customer', 'select web_turnover - book_turnover as x from customer', 'select web_turnover / book_turnover as x from customer', 'select region, web_turnover, book_turnover from customer group by region having web_turnover > book_turnover']) {
      const { answer, question } = await a.ask(query)
      expect([query, answer]).toEqual([query, null])
      expect(question.message).toMatch(/has the tax in it, and ".+" is without the tax/)
    }
  })
})

describe('Ask', () => {
  test('a model that adds the two up hears why not, and the card says what its number is', async () => {
    const question = 'What did the shop turn over?'
    const lines: MapAskLine[] = []
    const count = (query: string): Call => ['count_with_map', { query, row: 'last', unit: 'EUR', question }] as Call
    model.reset(first([count('select web_turnover + book_turnover as all from customer')], [count('select web_turnover from web_order')]))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    const heard = model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n')
    expect(heard).toContain('They are never added up')
    // before it wrote anything, it could read it beside the numbers
    expect(model.asked[0]!.instructions).toContain('with the tax in it')
    const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
    expect([Number(card?.value), card?.says]).toEqual([PAID, ['With the tax in it: "Turnover of the shop".']])
  })
})
