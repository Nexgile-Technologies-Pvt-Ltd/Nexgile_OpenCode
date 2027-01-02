/**
 * Quantities in kilograms and in pieces (#2215), in questions over one source and over two. Which quantities belong together is tested in packages/agent-spec/src/asked/__tests__/units.test.ts.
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
const WHOLE = { type: 'integer', ...may('show', 'group') }
const number = (title: string, more: object) => ({ type: 'string', format: 'decimal', title, ...may('show', 'add_up'), ...more })
const inSource = (connection: string) => ({ connection, time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] })
const LINK = (from: string, to: string, field: string) => ({ title: 'is of', from: { object: from, fields: [field] }, to: { object: to, fields: [field] }, many: 'from' })

/** Forty lines. The odd ones are pieces, and the even ones kilograms: 1 piece, 2 kg, 3 pieces, 4 kg ... */
const all = Array.from({ length: 40 }, (_, at) => at + 1)
const total = (of: readonly number[]): number => of.reduce((sum, one) => sum + one, 0)
const [PIECES, KILOS] = [total(all.filter((n) => n % 2 === 1)), total(all.filter((n) => n % 2 === 0))]

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  a = await acrossWorld(async ({ crmShop, erpShop }) => {
    await crmShop.admin.query(`
      create table sales.order_lines (no int primary key, account_no text, qty numeric(12, 2), uom text, in_kg numeric(12, 2));
      insert into sales.order_lines select n, 'C-' || n, n, case when n % 2 = 1 then 'pcs' else 'kg' end, case when n % 2 = 1 then 5 else 1 end from generate_series(1, 40) n;
      grant select on sales.order_lines to ${crmShop.reader};`)
    await erpShop.admin.query(`
      create table sales.shipped (no int primary key, customer_no text, weight numeric(12, 2), pallets int);
      insert into sales.shipped select n, (select customer_no from sales.debtors order by customer_no limit 1 offset n), 2 * n, 1 from generate_series(1, 40) n;
      grant select on sales.shipped to ${erpShop.reader};`)
  }, undefined, { entries: {
    ...ENTRIES,
    'object/order-line': { title: 'Order lines', table: 'sales.order_lines', key: ['no'], questions: inSource('crm'), fields: { no: WHOLE, account_no: TEXT, qty: number('Quantity', { unit_field: 'uom' }), uom: { ...TEXT, title: 'Unit' }, in_kg: number('Kilograms of one', {}) } },
    'object/shipped': { title: 'Shipments', table: 'sales.shipped', key: ['no'], questions: inSource('erp'), fields: { no: WHOLE, customer_no: TEXT, weight: number('Weight', { unit: 'KGM' }), pallets: { ...WHOLE, title: 'Pallets', ...may('show', 'add_up') } } },
    'link/line-account': LINK('order-line', 'account', 'account_no'), 'link/shipped-debtor': LINK('shipped', 'debtor', 'customer_no'),
    'number/ordered-kilos': { title: 'Kilograms ordered', object: 'order-line', formula: 'sum(qty)', where: 'uom == "kg"' },
    'number/ordered-pieces': { title: 'Pieces ordered', object: 'order-line', formula: 'sum(qty)', where: 'uom == "pcs"' },
    'number/shipped-weight': { title: 'Weight shipped', object: 'shipped', formula: 'sum(weight)' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

const numbers = (rows: ReadonlyArray<ReadonlyArray<string | null>>): number[][] => rows.map((row) => row.map(Number))

describe('a question over one source', () => {
  test('never adds up kilograms and pieces, and the sentence says how to ask', async () => {
    for (const query of ['select sum(qty) as x from order_line', 'select avg(qty) as x from order_line', 'select max(qty) as x from order_line', 'select account_no, sum(qty) as x from order_line group by account_no']) {
      const { answer, question } = await a.ask(query)
      expect([query, answer]).toEqual([query, null])
      expect(question.message).toBe('"Quantity" is counted in the unit that "uom" names in each row, and nobody adds up or compares kilograms and pieces. For one unit write WHERE uom = \'kg\', and for all of them one line for each: GROUP BY uom.')
    }
  })
  test('counts one unit and says what it leaves out, or has one line for each', async () => {
    const { answer } = await a.ask("select sum(qty) as x from order_line where uom = 'kg'")
    expect(numbers(answer!.rows)).toEqual([[KILOS]])
    expect(answer!.notes).toContain('Only what is counted in kg is in here, and what "Order lines" has in another unit is left out.')
    const each = (await a.ask('select uom, sum(qty) as x from order_line group by uom order by uom')).answer!
    expect(each.rows.map(([unit, sum]) => [unit, Number(sum)])).toEqual([['kg', KILOS], ['pcs', PIECES]])
  })
  test('with what one of it weighs beside it, all lines are one weight', async () => {
    const { answer } = await a.ask('select sum(qty * in_kg) as x from order_line')
    expect(numbers(answer!.rows)).toEqual([[KILOS + 5 * PIECES]])
  })
})

describe('a question over two sources', () => {
  test('puts one unit together, however each source writes it', async () => {
    const { answer, question } = await a.ask('select ordered_kilos, shipped_weight, shipped_weight - ordered_kilos as more from customer')
    expect([question.message, numbers(answer?.rows ?? [])]).toEqual([null, [[KILOS, 2 * total(all), 2 * total(all) - KILOS]]])
  })
  test('never adds up two units, and the sentence says which one is in what', async () => {
    for (const query of ['select ordered_pieces + shipped_weight as x from customer', 'select ordered_pieces - shipped_weight as x from customer']) {
      const { answer, question } = await a.ask(query)
      expect([query, answer]).toEqual([query, null])
      expect(question.message).toContain('because nothing is converted.')
      expect(question.message).toContain('"Pieces ordered" is counted in pcs')
    }
  })
})

describe('Ask', () => {
  test('a model that adds up all lines hears how to ask, and the card says in what it counts and what is left out', async () => {
    const question = 'How much was ordered?'
    const KILOS_ONLY = "select sum(qty) as ordered from order_line where uom = 'kg'"
    const lines: MapAskLine[] = []
    const count = (query: string, more: object = {}): Call => ['count_with_map', { query, row: 'last', unit: 'kg', question, ...more }] as Call
    model.reset(first([count('select sum(qty) as ordered from order_line')], [count(KILOS_ONLY)], [count(KILOS_ONLY, { no_check: 'No other table has it.' })]))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    const heard = model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n')
    expect(heard).toContain("For one unit write WHERE uom = 'kg'")
    // before it wrote anything, it could read it beside the column
    expect(model.asked[0]!.instructions).toMatch(/uom/)
    const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
    expect([Number(card?.value), card?.unit]).toEqual([KILOS, 'kg'])
    expect((card?.says ?? []).map((note) => noteInWords(note, 'de', (key) => key))).toContain('dataAnswer.says.oneUnit')
  })
})
