/**
 * PRV-6: the actual figures of controlling beside the budget and the forecast, three versions of one budget, and an offer with its order and its invoice, each in one table of a real database. "What was our turnover?"
 * adds all of it up. The source says what stands there, a model that is made up hears it once, and a person who gets such a number reads it on the card.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { DataAnswerCard, MapAskLine } from '@nexgile/platform-client'
import { ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import type { WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { type AcrossWorld, acrossWorld, CUSTOMERS } from '../../across/__tests__/across-world.ts'
import { askTheMap } from '../answer.ts'
import { type Call, first, MODEL } from './ask-world.ts'

let w: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
const text = (title: string, ...more: string[]) => ({ type: 'string', title, agents_may: ['show', 'group', ...more] })
const day = (title: string) => ({ ...text(title), format: 'date' })
const amount = (title: string) => ({ type: 'string', format: 'decimal', title, agents_may: ['show', 'add_up'] })
const FIGURE = { account: text('Account'), month: day('Month'), scenario_no: { type: 'integer', title: 'Scenario number', agents_may: ['show', 'group', 'join'] }, scenario: text('Scenario'), version: text('Version'), value: amount('Value') }
const DOCUMENT = { no: text('Number', 'join'), customer_no: text('Customer number', 'join'), doc_type: text('Type'), net: amount('Net amount') }

beforeAll(async () => {
  w = await acrossWorld(async ({ erpShop }) => {
    await erpShop.admin.query(`
      create table sales.scenarios (no int primary key, name text);
      insert into sales.scenarios values (1, 'Actual'), (2, 'Budget'), (3, 'Forecast');
      create table sales.figures (account text, month date, scenario_no int, scenario text, version text, value numeric(12, 2), primary key (account, month, scenario, version));
      insert into sales.figures
        select account, make_date(2026, month, 1), no, name, version, case name when 'Actual' then 100 when 'Budget' then 100 + 10 * version::int else 90 end
          from (values ('4000'), ('5000')) a (account), generate_series(1, 12) month, sales.scenarios join (values (1, '0'), (2, '1'), (2, '2'), (2, '3'), (3, '1')) v (of, version) on of = no
         where name <> 'Forecast' or month > 6;
      create table sales.documents (no text primary key, customer_no text, doc_type text, net numeric(12, 2));
      insert into sales.documents select 'Q' || n, lpad(n::text, 10, '0'), 'quote', 100 from generate_series(1, 40) n;
      insert into sales.documents select 'O' || n, lpad(n::text, 10, '0'), 'order', 100 from generate_series(1, 30) n;
      insert into sales.documents select 'I' || n, lpad(n::text, 10, '0'), 'invoice', 100 from generate_series(1, 20) n;
      insert into sales.documents select 'C' || n, lpad(n::text, 10, '0'), 'credit_note', 100 from generate_series(1, 5) n;
      create table sales.document_lines (no text, pos int, net numeric(12, 2), primary key (no, pos));
      insert into sales.document_lines select no, pos, 50 from sales.documents, generate_series(1, 2) pos;
      grant select on sales.scenarios, sales.figures, sales.documents, sales.document_lines to ${erpShop.reader}`)
  })
  app = w.x.w.app({ deps: { flags: w.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = w.quiet(dataEnv(app.deps))
  const made = await app.call(w.admin, 'POST', `/api/v1/orgs/${w.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up-company-map' })
  expect(made.status).toBe(201)
  const questions = { connection: 'erp', rows: [{ who: 'role:staff', all: true }] }
  await w.write('object/figure', { title: 'Figure', table: 'sales.figures', key: ['account', 'month', 'scenario', 'version'], fields: FIGURE, questions })
  await w.write('object/scenario', { title: 'Scenario', table: 'sales.scenarios', key: ['no'], fields: { no: { type: 'integer', title: 'Number', agents_may: ['show', 'group', 'join'] }, name: text('Name') }, questions })
  await w.write('link/figure-scenario', { title: 'is of', from: { object: 'figure', fields: ['scenario_no'] }, to: { object: 'scenario', fields: ['no'] }, many: 'from' })
  await w.write('object/document', { title: 'Document', table: 'sales.documents', key: ['no'], fields: DOCUMENT, questions })
  await w.write('link/document-debtor', { title: 'is for', from: { object: 'document', fields: ['customer_no'] }, to: { object: 'debtor', fields: ['customer_no'] }, many: 'from' })
  await w.write('object/document-line', { title: 'Document line', table: 'sales.document_lines', key: ['no', 'pos'], fields: { no: text('Number', 'join'), pos: { type: 'integer', title: 'Line', agents_may: ['show'] }, net: amount('Net amount') }, questions })
  await w.write('link/line-document', { title: 'is a line of', from: { object: 'document-line', fields: ['no'] }, to: { object: 'document', fields: ['no'] }, many: 'from' })
  for (const key of ['object/figure', 'object/scenario', 'link/figure-scenario', 'object/document', 'link/document-debtor', 'object/document-line', 'link/line-document']) await w.approve(key)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await w?.close() }, 60_000)
beforeEach(async () => {
  model.reset()
  await w.reset()
  await w.sql`delete from company_map_asked`
  w.x.w.clock.now += 61_000
})

const count = (query: string, more: object = {}): Call => ['count_with_map', { query, row: 'last', no_check: 'No other table has it.', ...more }] as Call
/** What the model was told before its last step, and the card. */
async function ask(question: string, ...queries: Array<string | Call>): Promise<{ told: string[]; card: DataAnswerCard; rounds: number; value: number; says: string[] }> {
  model.reset(first(...queries.map((query) => [typeof query === 'string' ? count(query) : query])))
  const lines: MapAskLine[] = []
  await askTheMap(app.deps, env, { orgId: w.x.A, userId: w.editor.userId, manages: false, question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) }, id: Bun.randomUUIDv7() })
  const card = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]?.card
  const told = (model.asked.at(-1)?.talk ?? []).filter((one) => one.startsWith('tool: ')).map((one) => one.slice(6))
  if (!card) throw new Error(JSON.stringify([lines, told]).slice(0, 3_000))
  return { told, card, rounds: model.asked.length, value: Number(card.value), says: card.says ?? [] }
}
const ALL = 'SELECT sum(value) AS turnover FROM figure'
const over = (by: string, values: string, of = '"Value" of "Figure"', place = 'Figure'): string => `${of} is added up over every "${by}" of "${place}", and the same can be in it more than once: ${values}.`

test('the actual figures beside the budget and the forecast: the model hears it once with the numbers, and the card says it when nothing is changed', async () => {
  const NOTE = over('Scenario', '"Budget" 72, "Actual" 24 and "Forecast" 12')
  const right = await ask('What was our turnover?', ALL, `${ALL} WHERE scenario = 'Actual'`)
  expect(right.told[0]).toContain(NOTE)
  expect(right.told[0]).toContain('What came and what was planned, an offer with its order and its invoice, and two versions of one budget are no one number. Choose one of them in WHERE')
  expect([right.rounds, right.value, right.says]).toEqual([2, 2_400, []])
  const wrong = await ask('What was our whole turnover?', ALL, ALL)
  expect([wrong.rounds, wrong.value, wrong.says.filter((says) => says.includes('"Scenario"'))]).toEqual([2, 2_400 + 24 * 360 + 12 * 90, [NOTE]])
})
test('only the rows that count are looked at, and each line of a list', async () => {
  // the plan against what came, each with a number of its own
  const both = count("SELECT month, sum(value) FILTER (WHERE scenario = 'Actual') AS actual, sum(value) FILTER (WHERE scenario = 'Budget' AND version = '3') AS budget FROM figure GROUP BY month", { row: 'all', label_column: 'month', value_column: 'actual' })
  const held = await ask('Actual against budget by month', both, both)
  expect([held.told.some((one) => one.includes('the same can be in it')), held.says.filter((says) => says.includes('the same can be in it'))]).toEqual([false, []])
  const each = (by: string): Call => count(`SELECT ${by}, sum(value) AS turnover FROM figure GROUP BY ${by}`, { row: 'all', label_column: by })
  const accounts = await ask('Turnover by account', each('account'), each('account'))
  expect([accounts.rounds, accounts.says.filter((says) => says.includes('"Scenario"')).length]).toEqual([2, 1])
  const scenarios = await ask('Values by scenario', each('scenario'), each('scenario'))
  expect(scenarios.told.join(' ')).toContain('"Version"')
  expect(scenarios.told.join(' ')).not.toContain('every "Scenario"')
})
test('three versions of one budget: each month is there three times', async () => {
  const budget = `${ALL.replace('turnover', 'budget')} WHERE scenario = 'Budget' AND during(month, '2026')`
  const NOTE = over('Version', '"1" 24, "2" 24 and "3" 24')
  const right = await ask('What is our budget for 2026?', budget, `${budget} AND version = '3'`)
  expect(right.told[0]).toContain(`${NOTE} What came and what was planned`)
  expect([right.rounds, right.value, right.says]).toEqual([2, 24 * 130, []])
  const wrong = await ask('What is the whole budget for 2026?', budget, budget)
  expect([wrong.value, wrong.says]).toEqual([24 * 360, [NOTE]])
  // what came has one version alone
  const actual = await ask('What was our turnover?', `${ALL} WHERE scenario = 'Actual'`)
  expect([actual.rounds, actual.says]).toEqual([1, []])
})
test('the scenario has a table of its own, as in a warehouse', async () => {
  const { scenario: _, version: __, ...rest } = FIGURE
  await w.change('object/figure', { key: ['account', 'month', 'scenario_no'], fields: rest })
  try {
    const NOTE = over('Scenario', '"Budget" 72, "Actual" 24 and "Forecast" 12', undefined, 'Scenario')
    const right = await ask('What was our turnover?', ALL, "SELECT sum(f.value) AS turnover FROM figure f JOIN scenario s ON f.scenario_no = s.no WHERE s.name = 'Actual'")
    expect(right.told[0]).toContain(NOTE)
    expect([right.rounds, right.value, right.says]).toEqual([2, 2_400, []])
    expect((await ask('What was our whole turnover?', ALL, ALL)).says).toEqual([NOTE])
  } finally { await w.change('object/figure', { key: ['account', 'month', 'scenario', 'version'], fields: FIGURE }) }
})
test('offers, orders and invoices in one table, also where the customers stand in another system', async () => {
  const all = 'SELECT sum(net) AS turnover FROM document'
  const NOTE = over('Type', '"quote" 40, "order" 30, "invoice" 20 and "credit_note" 5', '"Net amount" of "Document"', 'Document')
  const right = await ask('What was our turnover?', all, `${all} WHERE doc_type = 'invoice'`)
  expect(right.told[0]).toContain(NOTE)
  // the credit notes are said beside it, and the source was asked once for both
  expect(right.told[0]).toContain('"Net amount" of "Document" is added up without a minus, whatever "Type" of "Document" says: "quote" 40, "order" 30, "invoice" 20 and "credit_note" 5.')
  expect((await w.sql`select count(*)::int as n from data_questions where statement ilike '%sum(%documents%group by%'`)[0]!.n).toBe(1)
  expect([right.rounds, right.value, right.says]).toEqual([2, 2_000, []])
  const regions = count('SELECT c.region, sum(d.net) AS turnover FROM document d JOIN customer c ON c.customer_no = d.customer_no GROUP BY c.region', { row: 'all', label_column: 'region' })
  const { told, says, card } = await ask('Turnover by region', regions, regions)
  expect(told[0]).toContain('"Net amount" of "Document" is added up over every "Type" of "Document", and the same can be in it more than once. What came')
  expect([card.points?.series[0]?.values.map(Number).reduce((sum, one) => sum + one, 0), says.filter((one) => one.includes('the same can be in it')).length, CUSTOMERS > 40]).toEqual([9_500, 1, true])
})
test('the lines of an offer, and the offer says what it is: the query never reads that table', async () => {
  const all = 'SELECT sum(net) AS turnover FROM document_line'
  const says = ['is added up over every "Type" of "Document", and the same can be in it more than once: "quote" 80, "order" 60, "invoice" 40 and "credit_note" 10.', 'is added up without a minus, whatever "Type" of "Document" says: "quote" 80, "order" 60, "invoice" 40 and "credit_note" 10.']
  const right = await ask('What was our turnover?', all, "SELECT sum(l.net) AS turnover FROM document_line l JOIN document d ON l.no = d.no WHERE d.doc_type = 'invoice'")
  for (const one of says) expect(right.told[0]).toContain(`"Net amount" of "Document line" ${one}`)
  expect([right.rounds, right.value, right.says]).toEqual([2, 2_000, []])
  const wrong = await ask('What was our whole turnover?', all, all)
  expect([wrong.value, wrong.says.toSorted()]).toEqual([9_500, says.map((one) => `"Net amount" of "Document line" ${one}`).toSorted()])
})
test('a number of the company that looks there says nothing, and one that does not is said too', async () => {
  await w.write('number/actual-turnover', { title: 'Actual turnover', object: 'figure', formula: "sum(value, scenario == 'Actual')", day: 'month' })
  await w.write('number/all-figures', { title: 'Sum of figures', object: 'figure', formula: 'sum(value)', day: 'month' })
  await w.approve('number/actual-turnover')
  await w.approve('number/all-figures')
  const own = await ask('What was our actual turnover?', 'SELECT actual_turnover FROM figure')
  expect([own.rounds, own.value, own.says]).toEqual([1, 2_400, []])
  const past = await ask('What is the sum of figures?', 'SELECT all_figures FROM figure', 'SELECT all_figures FROM figure')
  expect([past.rounds, past.says.filter((says) => says.includes('every "Scenario"')).length]).toEqual([2, 1])
})
