/**
 * A company whose year begins in October (#2215), in questions over its map: one word says it, and then the days of a business year and of its quarters are known in every source, alone and together.
 * How the days are worked out is tested in packages/agent-spec/src/asked/__tests__/business-year.test.ts.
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

const NOW = '2026-12-30T09:00:00Z'
const HEAD = { description: 'Made up.', source: { kind: 'person', ref: 'Adam' }, owner: 'role:finance-lead', valid: { from: '2026-01-01', until: null } }
const may = (...agents_may: string[]) => ({ description: 'Made up.', agents_may })
const TEXT = { type: 'string', ...may('show', 'group', 'join') }
const DAILY = {
  ...HEAD, title: 'Sale', table: 'sales.daily', key: ['no'], questions: { connection: 'erp', time_zone: 'Europe/Berlin', rows: [{ who: 'role:sales', all: true }] },
  fields: { no: { type: 'integer', ...may('show', 'group') }, customer_no: TEXT, total: { type: 'string', format: 'decimal', currency: 'EUR', ...may('show', 'add_up') }, sold_on: { type: 'string', format: 'date', title: 'Sold on', ...may('show', 'group') } },
}
const WORD = { title: 'Fiscal year', description: 'The twelve months by which we count.', also: ['Geschäftsjahr'], business_year: { begins_in: 10, called_after: 'end' } }

/** One sale on each day from 2023-01-01 to 2026-12-30, of as many euros as the day of its month. */
const DAYS = Array.from({ length: (Date.parse('2026-12-30') - Date.parse('2023-01-01')) / 86_400_000 + 1 }, (_, n) => new Date(Date.UTC(2023, 0, 1 + n)).toISOString().slice(0, 10))
const soldIn = (from: string, to: string): string => String(DAYS.filter((day) => day >= from && day <= to).reduce((sum, day) => sum + Number(day.slice(8)), 0))

let a: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
beforeAll(async () => {
  a = await acrossWorld(async ({ erpShop }) => {
    await erpShop.admin.query(`
      create table sales.daily (no int primary key, customer_no text, total numeric(12, 2), sold_on date);
      insert into sales.daily select n, lpad((1 + n % 400)::text, 10, '0'), extract(day from date '2023-01-01' + n), date '2023-01-01' + n from generate_series(0, date '2026-12-30' - date '2023-01-01') n;
      grant select on sales.daily to ${erpShop.reader};`)
  }, undefined, { at: NOW, entries: {
    ...ENTRIES, 'object/daily': DAILY, 'word/fiscal-year': WORD,
    'link/daily-debtor': { title: 'is for', from: { object: 'daily', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' },
    'number/sold': { title: 'Sold', object: 'daily', formula: 'sum(total)', unit: 'EUR', day: 'sold_on' },
  } })
  app = a.x.w.app({ deps: { flags: a.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = a.quiet(dataEnv(app.deps))
  expect((await app.call(a.admin, 'POST', `/api/v1/orgs/${a.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up' })).status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await a?.close() }, 60_000)
beforeEach(async () => { model.reset(); await a.reset(); await a.sql`delete from company_map_asked` })

const revisionOf = async (name: string): Promise<number> => (await a.map(a.admin, 'GET', `/entries/${name}`)).revision
const decide = async (name: string, decision: 'stop' | 'approve'): Promise<void> => { await a.map(a.admin, 'POST', `/entries/${name}`, { decision, revision: await revisionOf(name), ...(decision === 'stop' && { note: 'Made up' }) }) }

describe('a question of a business year', () => {
  test('has its days worked out, for one year, for its quarters, and up to today', async () => {
    for (const [words, from, to] of [
      ['this business year', '2026-10-01', '2026-12-30'], ['last business year', '2025-10-01', '2026-09-30'], ['business year 2025', '2024-10-01', '2025-09-30'], ['business year 2024/25 q2', '2025-01-01', '2025-03-31'],
      ['last business year to date', '2025-10-01', '2025-12-30'], ['last business quarter', '2026-07-01', '2026-09-30'], ['FY24', '2023-10-01', '2024-09-30'],
    ] as const) {
      const { answer, question } = await a.ask(`select sold from daily where during('${words}')`)
      expect([words, answer?.rows]).toEqual([words, [[soldIn(from, to)]]])
      expect(answer!.facts[0]).toStartWith(`"${words}" is ${from} to `)
      expect(question.uses.map(({ kind, id }) => `${kind}/${id}`).sort()).toEqual(['number/sold', 'object/daily', 'word/fiscal-year'])
    }
    // nobody asked for one: the word is no part of the answer
    const { question } = await a.ask("select sold from daily where during('this year')")
    expect(question.uses.map(({ kind }) => kind).sort()).toEqual(['number', 'object'])
  })

  test('over two systems, and beside the year before it', async () => {
    const { answer, question } = await a.ask("select c.region, sum(d.total) filter (where during(d.sold_on, 'this business year to date')) as now, sum(d.total) filter (where during(d.sold_on, 'last business year to date')) as before from daily d join customer c on c.customer_no = d.customer_no where during(d.sold_on, 'this business year', 'last business year') group by c.region order by 1")
    expect(question.parts.filter(({ isExtra }) => !isExtra).map(({ name }) => name).sort()).toEqual(['CRM', 'ERP'])
    const all = (at: number) => answer!.rows.reduce((sum, row) => sum + Number(row[at]), 0).toString()
    expect([all(1), all(2)]).toEqual([soldIn('2026-10-01', '2026-12-30'), soldIn('2025-10-01', '2025-12-30')])
    expect(question.uses.some(({ kind }) => kind === 'word')).toBe(true)
  })

  test('split by its quarters, each line says which one it is, also to whoever reads the card', async () => {
    const { answer } = await a.ask("select date_trunc('quarter', sold_on) as quarter, sold from daily where during('last business year') group by 1 order by 1")
    expect(answer!.rows).toEqual([['2025-Q4', soldIn('2025-10-01', '2025-12-31')], ['2026-Q1', soldIn('2026-01-01', '2026-03-31')], ['2026-Q2', soldIn('2026-04-01', '2026-06-30')], ['2026-Q3', soldIn('2026-07-01', '2026-09-30')]])
    const said = (notes: readonly string[]) => notes.map((note) => noteInWords(note, 'de', (key, values) => `${key} ${JSON.stringify(values)}`))
    expect(said(answer!.notes)).toContain('dataAnswer.says.quartersOf {"year":"2025/26","first":"2025-Q4","second":"2026-Q1","third":"2026-Q2","fourth":"2026-Q3"}')
    const years = await a.ask("select date_trunc('year', sold_on) as year, sold from daily where during('last 2 business years') group by 1 order by 1")
    expect(said(years.answer!.notes)).toContain('dataAnswer.says.splitByYears {"month":"Oktober"}')
  })
})

describe('without one word that counts', () => {
  const REFUSED = "select sold from daily where during('this fiscal year')"
  const messageOf = async (): Promise<string | null> => { const { question, answer } = await a.ask(REFUSED); expect(answer).toBeNull(); return question.message }

  test('two that differ answer nothing, and both are named', async () => {
    await a.write('word/tax-year', { title: 'Tax year', description: 'Of the tax office.', business_year: { begins_in: 1 } })
    await a.approve('word/tax-year')
    try { expect(await messageOf()).toContain('The words of the map say different things about the business year: "Fiscal year" says that it begins in October and is called after the year in which it ends, and "Tax year" says that it begins in January.') }
    finally { await decide('word/tax-year', 'stop') }
    // what was stopped says nothing any more
    expect((await a.ask(REFUSED)).answer?.rows).toEqual([[soldIn('2026-10-01', '2026-12-30')]])
  })

  test('one that somebody stopped gives no answer, and where there is none the person is asked', async () => {
    const [{ at }] = (await a.sql`select version_at as at from company_maps where org_id = ${a.x.A}`) as unknown as [{ at: Date }]
    a.x.w.clock.now += 60_000
    await decide('word/fiscal-year', 'stop')
    try {
      expect(await messageOf()).toContain("The map does not say when the business year of the company begins, so nobody knows these days. Ask the person from when to when it goes, and write its days then, such as '2025-10 to 2026-09'.")
      // whoever tries the map as it was before counts as it was said then
      expect((await a.ask(REFUSED, { mapAt: at.toISOString() })).answer?.rows).toEqual([[soldIn('2026-10-01', '2026-12-30')]])
    } finally { await a.approve('word/fiscal-year') }
  })
})

describe('Ask', () => {
  const ask = async (question: string, calls: Call[]) => {
    const lines: MapAskLine[] = []
    model.reset(first(...calls.map((call) => [call])))
    await askTheMap(app.deps, env, { orgId: a.x.A, userId: a.editor.userId, manages: false, id: Bun.randomUUIDv7(), question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) } })
    return { answer: lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0] ?? null, heard: model.asked.at(-1)!.talk.filter((one) => one.startsWith('tool: ')).join('\n') }
  }
  const sold = (words: string, question: string): Call => ['count_with_map', { query: `select sold from daily where during('${words}')`, row: 'last', unit: 'EUR', question }] as Call

  test('a model that counts the year of the calendar hears of the other one, and counts again', async () => {
    const QUESTION = 'What did we sell in fiscal year 2026?'
    const { answer, heard } = await ask(QUESTION, [sold('2026', QUESTION), sold('business year 2026', QUESTION)])
    expect(heard).toContain('The question speaks of a business year, and query counts other days. "Fiscal year": the business year of the company goes from the first of October to the end of September.')
    expect(heard).toContain('Today is in the business year 2026/27 (2026-10-01 to 2027-09-30).')
    expect([answer?.card?.value, answer?.card?.says ?? []]).toEqual([soldIn('2025-10-01', '2026-09-30'), []])
  })

  test('what is counted by the calendar all the same says so beside the number', async () => {
    const QUESTION = 'Was haben wir im Geschäftsjahr 2026 verkauft?'
    const { answer } = await ask(QUESTION, [sold('2026', QUESTION), sold('2026', QUESTION)])
    expect(answer?.card).toMatchObject({ value: soldIn('2026-01-01', '2026-12-30') })
    expect(answer!.card!.says).toContain('The question speaks of a business year, and these are not the days of one.')
  })

  test('where the map does not say it, the model is told to ask, and a number of the calendar says what is missing', async () => {
    await decide('word/fiscal-year', 'stop')
    try {
      const QUESTION = 'What did we sell in business year 2026?'
      const { answer, heard } = await ask(QUESTION, [sold('2026', QUESTION), sold('2026', QUESTION)])
      expect(heard).toContain('The map does not say when the business year of the company begins.')
      expect(heard).toContain('use ask_back and ask for it')
      expect(answer!.card!.says).toContain('The question speaks of a business year, and this is counted by the calendar: the company map does not say when the business year begins.')
      // days that somebody wrote by themselves are those of the question
      const OWN = 'What did we sell in the business year that ended in September 2026?'
      const own = await ask(OWN, [sold('2025-10 to 2026-09', OWN)])
      expect([own.answer?.card?.value, own.answer?.card?.says ?? []]).toEqual([soldIn('2025-10-01', '2026-09-30'), []])
    } finally { await a.approve('word/fiscal-year') }
  })
})
