/**
 * #2215: a number of the company that is the one in the middle, such as the typical amount of an invoice. Two real databases that know nothing of each other, the value that a program gets, and the
 * one that Ask puts on its card: all of them have to be what somebody counts by hand, alone, by month, and by the region that only the other database knows.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { DataAnswerCard, MapAskLine } from '@nexgile/platform-client'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { askTheMap } from '../../ask/answer.ts'
import { type Call, first, MODEL } from '../../ask/__tests__/ask-world.ts'
import { INVOICES, linesOf, monthOf, type NumbersWorld, numbersWorld, regionOfInvoice } from './numbers-world.ts'

type Invoice = (typeof INVOICES)[number]
/** The place between two values, as a person works it out with a pocket calculator. */
function placeOf(values: readonly number[], share: number): number {
  const all = values.toSorted((a, b) => a - b)
  const at = share * (all.length - 1)
  const [low, high] = [all[Math.floor(at)]!, all[Math.ceil(at)]!]
  return low + (high - low) * (at - Math.floor(at))
}
function byHand(share: number, group: (one: Invoice) => string = () => 'all', which: (one: Invoice) => boolean = () => true): Record<string, number> {
  return Object.fromEntries([...Map.groupBy(INVOICES.filter(which), group)].map(([name, all]) => [name, Math.round(placeOf(all.map(({ cents }) => cents), share)) / 100] as const).sort(([a], [b]) => (a < b ? -1 : 1)))
}
const month = (one: Invoice): string => `2026-${String(monthOf(one)).padStart(2, '0')}`
/** An amount is given to the cent. */
const rounded = (value: unknown): number => Math.round(Number(value) * 100) / 100
const eachRounded = (lines: Record<string, string | null>): Record<string, number> => Object.fromEntries(Object.entries(lines).map(([name, value]) => [name, rounded(value)] as const).sort(([a], [b]) => (a < b ? -1 : 1)))

let m: NumbersWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  m = await numbersWorld()
  await m.write('number/usual-bill', { title: 'Usual bill', description: 'The bill in the middle.', object: 'invoice', formula: 'median(amount)', unit: 'EUR', day: 'sent_on' })
  await m.approve('number/usual-bill')
  await m.write('number/nine-of-ten', { title: 'Nine of ten bills', object: 'invoice', formula: 'percentile(amount, 0.9, no > 7)', unit: 'EUR', day: 'sent_on' })
  await m.approve('number/nine-of-ten')
  app = m.x.w.app({ deps: { flags: m.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = m.quiet(dataEnv(app.deps))
  const made = await app.call(m.admin, 'POST', `/api/v1/orgs/${m.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })
  expect(made.status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await m?.close() }, 60_000)

describe('the value that a program gets', () => {
  const value = async (id: string, query = '') => {
    const answer = await m.x.api.call(m.editor, 'GET', m.value(id, query))
    expect([answer.status, answer.status === 200 ? '' : answer.text]).toEqual([200, ''])
    return answer
  }
  test('is the one in the middle, of all and of a time', async () => {
    expect(rounded((await value('usual-bill')).body.value)).toBe(byHand(0.5).all!)
    expect(rounded((await value('usual-bill', 'from=2026-03-01&to=2026-04-30')).body.value)).toBe(byHand(0.5, undefined, (one) => [3, 4].includes(monthOf(one))).all!)
    expect(rounded((await value('nine-of-ten')).body.value)).toBe(byHand(0.9, undefined, ({ no }) => no > 7).all!)
    // of nothing there is none
    expect((await value('usual-bill', 'from=2020-01-01&to=2020-12-31')).body.value).toBeNull()
  })
  test('has its own one in each month, and in each region that only the other database knows', async () => {
    expect(eachRounded(linesOf(await value('usual-bill', 'by=month')))).toEqual(byHand(0.5, month))
    expect(eachRounded(linesOf(await value('usual-bill', 'by=customer.region')))).toEqual(byHand(0.5, regionOfInvoice))
    expect(eachRounded(linesOf(await value('nine-of-ten', 'by=customer.region,month')))).toEqual(byHand(0.9, (one) => `${regionOfInvoice(one)} | ${month(one)}`, ({ no }) => no > 7))
  })
})

describe('in Ask', () => {
  const ask = async (question: string, query: string, more: object = {}): Promise<{ card: DataAnswerCard; told: string[] }> => {
    const lines: MapAskLine[] = []
    m.x.w.clock.now += 61_000
    model.reset(first([['count_with_map', { query, row: 'last', no_check: 'No other table has it.', ...more }] as Call]))
    await askTheMap(app.deps, env, { orgId: m.x.A, userId: m.editor.userId, manages: false, question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) }, id: Bun.randomUUIDv7() })
    const told = (model.asked.at(-1)?.talk ?? []).filter((one) => one.startsWith('tool: ')).map((one) => one.slice(6))
    const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
    if (!card) throw new Error(JSON.stringify([lines, told]).slice(0, 3_000))
    return { card, told }
  }
  test('the card has the number of the company', async () => {
    const { card } = await ask('What is our usual bill?', 'SELECT usual_bill FROM invoice', { unit: 'EUR' })
    expect([rounded(card.value), card.checkedNumber, card.unit]).toEqual([byHand(0.5).all!, 'usual-bill', 'EUR'])
  })
  test('by month, and by a region of the other database', async () => {
    const byMonth = (await ask('What is our usual bill by month?', "SELECT date_trunc('month', sent_on) AS month, usual_bill FROM invoice GROUP BY 1 ORDER BY 1", { unit: 'EUR' })).card
    expect(rounded(byMonth.value)).toBe(byHand(0.5, month)['2026-12']!)
    const regions = (await ask('What is our usual bill by region?', 'SELECT c.region, usual_bill FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region ORDER BY c.region', { unit: 'EUR' })).card
    expect(rounded(regions.value)).toBe(byHand(0.5, regionOfInvoice)["South's"]!)
  })
  test('the usual bill of a month is the one in the middle of that month', async () => {
    const { card } = await ask('What was our usual bill in May 2026?', "SELECT usual_bill FROM invoice WHERE sent_on BETWEEN '2026-05-01' AND '2026-05-31'", { unit: 'EUR' })
    expect(rounded(card.value)).toBe(byHand(0.5, undefined, (one) => monthOf(one) === 5).all!)
  })
})
