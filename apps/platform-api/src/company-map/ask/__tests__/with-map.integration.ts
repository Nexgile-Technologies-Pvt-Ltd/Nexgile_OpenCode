/**
 * PRV-2 (#2477): Ask with the company map. Two real databases that know nothing of each other, a map that says what belongs together, and a model that is only made up and also tells lies. What
 * the map has is counted with its names, over both of them; the number on the card comes out of the rows, and everything that keeps a question to one source honest holds here too.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, onTestFinished, test } from 'bun:test'
import { SqlFailure } from '@nexgile/agent-runtime/connectors/sql/alone'
import { DataAnswerCard, type MapAnswer, type MapAskLine } from '@nexgile/platform-client'
import { noteInWords } from '@nexgile/shared/databases/answer-notes'
import { type GotByModel, type ModelSays, ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import { partInWords } from '../../../cowork/chat/data/words.ts'
import type { RowsPart } from '../../../data-connections/ask.ts'
import { addMember, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { accountNo, type AcrossWorld, acrossWorld, BY_REGION, COMPLAINTS, CUSTOMERS, debtorNo, ENTRIES, euros, INVOICES, openTurnover, regionOf } from '../../across/__tests__/across-world.ts'
import { keepChoice } from '../../across/chosen.ts'
import { countAgain } from '../../quality/known.ts'
import { askTheMap, type MapAsking } from '../answer.ts'
import { type Call, first, MODEL } from './ask-world.ts'

let w: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()

const OPEN = `SELECT turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no AND t.state = 'open')`
const withMap = (args: object = {}): Call => ['count_with_map', { query: OPEN, row: 'last', ...args }] as Call
const QUESTION = 'What is the turnover of customers with an open complaint?'
const turnoverOf = (region: string): string => euros(INVOICES.filter(({ customer }) => regionOf(customer) === region).reduce((sum, { cents }) => sum + cents, 0))
const ALL = euros(INVOICES.reduce((sum, { cents }) => sum + cents, 0))

beforeAll(async () => {
  // its rows are of 2026: a year later the answers say that nothing came since
  // two tables that the map left out: an old copy of one of its things, and something else
  w = await acrossWorld(async ({ crmShop, erpShop }) => { await crmShop.admin.query("alter table sales.accounts add column left_on date, add column gone char(1), add column land char(2), add column is_deleted boolean not null default false, add column active boolean not null default true; update sales.accounts set is_deleted = true where right(account_no, 6)::int between 30 and 32; update sales.accounts set active = false where right(account_no, 6)::int between 50 and 54; update sales.accounts set land = case when account_no <= 'C-000007' then 'PL' else 'DE' end; update sales.accounts set gone = 'X' where account_no in (select account_no from sales.accounts order by account_no limit 7)"); await erpShop.admin.query(`alter table sales.debtors add column region text, add column new_no text, add column came_on date not null default '2020-05-01'; alter table sales.invoices add column is_void boolean not null default false, add column money text not null default 'EUR', add column kind char(1) not null default 'R', add column net_ct int, add column stars int, add column due_on date, add column runs_to text, add column office text, add column held_until date; update sales.invoices set held_until = case no % 3 when 0 then null when 1 then date '2026-08-10' else sent_on end; update sales.invoices set net_ct = (amount * 100)::int, office = case when no % 2 = 0 then 'North' else 'South''s' end; create table sales.old_customers (no int primary key, name text); create table sales.carriers (no int primary key, name text); create table sales.offices (code text primary key, name text); insert into sales.offices values ('North', 'Nord'), ('South''s', 'Süd'); create table sales.addresses (customer_no text, valid_from date, valid_until date, town text, primary key (customer_no, valid_from)); insert into sales.addresses values ('A1', '2025-01-01', '2026-06-30', 'Ulm'), ('A1', '2026-07-01', null, 'Bonn'), ('A2', '2025-01-01', null, 'Bonn'), ('A3', '2025-01-01', null, 'Ulm'); grant select on sales.old_customers, sales.carriers, sales.offices, sales.addresses to ${erpShop.reader}`) }, undefined, { at: '2027-01-02T09:00:00Z' })
  app = w.x.w.app({ deps: { flags: w.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = w.quiet(dataEnv(app.deps))
  const made = await app.call(w.admin, 'POST', `/api/v1/orgs/${w.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up-company-map' })
  expect(made.status).toBe(201)
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await w?.close() }, 60_000)
beforeEach(async () => {
  model.reset()
  await w.reset()
  await w.sql`delete from company_map_asked`
  w.x.w.clock.now += 61_000
})

interface Got { lines: MapAskLine[]; answer: MapAnswer | null; error: string | null; steps: string[]; id: string }
async function ask(question: string = QUESTION, { who = w.editor, by = env, ...more }: Partial<MapAsking> & { who?: Person; by?: DataEnv } = {}): Promise<Got> {
  const lines: MapAskLine[] = []
  const id = more.id ?? Bun.randomUUIDv7()
  await askTheMap(app.deps, by, {
    orgId: w.x.A, userId: who.userId, manages: who === w.admin || who === w.owner, question, follows: null, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) }, ...more, id,
  })
  return {
    lines, id, answer: lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0] ?? null, error: lines.flatMap((line) => ('error' in line ? [line.error] : []))[0] ?? null,
    steps: lines.flatMap((line) => ('step' in line ? [`${line.step.do} ${line.step.source ?? '-'}`] : [])),
  }
}
const told = (got: GotByModel = model.asked.at(-1)!): string => got.talk.filter((one) => one.startsWith('tool: ')).map((one) => one.slice(6)).join('\n===\n')
const kept = async () => (await w.sql`select id, state, connection_id as "connectionId", plan, plan_notes as "planNotes" from company_map_asked order by created_at, id`) as unknown as Array<{ id: string; state: string; connectionId: string | null; plan: { statement: string; isMap?: true } | null; planNotes: string | null }>

describe('a question over two systems', () => {
  test('one of the two is away: the answer says which one, and the same question later gives the number', async () => {
    const away: DataEnv = { ...env, sessions: new Proxy(env.sessions, { get: (target, key) => (key === 'read' || key === 'estimate'
      ? async (...args: unknown[]) => { if (JSON.stringify(args[0]).includes(w.erp.id)) throw new SqlFailure('not_sent', 'not_reachable', 'connect ECONNREFUSED 10.0.0.1:5432', false); return (Reflect.get(target, key) as (...all: unknown[]) => unknown).apply(target, args) }
      : Reflect.get(target, key)) }) }
    model.reset(first([withMap({ unit: 'EUR' })]))
    const { answer, id } = await ask(QUESTION, { by: away })
    expect(answer).toMatchObject({ result: 'no', card: null, no: { why: 'away', source: 'ERP', instead: { alone: [{ of: 'Complaint', in: 'CRM' }, { of: 'Account', in: 'CRM' }] } } })
    // what it offers in its place has an answer now
    expect([answer!.closest.length > 0, answer!.closest.filter(({ connection }) => connection === 'ERP')]).toEqual([true, []])
    await w.x.halfAMinute()
    expect((await ask(QUESTION, { id })).answer).toMatchObject({ result: 'card', card: { value: openTurnover() } })
  })
  test('a number that needs both is not offered while one of them is away, and is offered when nothing is', async () => {
    await w.write('number/billed-north', { title: 'Billed in the North', description: 'What customers of the North were billed.', thing: 'customer', formula: 'sum(invoice.amount)', where: "region == 'North'", day: 'invoice.sent_on', unit: 'EUR' })
    await w.approve('number/billed-north')
    onTestFinished(async () => { await w.map(w.admin, 'POST', '/entries/number/billed-north', { decision: 'stop', revision: (await w.map(w.admin, 'GET', '/entries/number/billed-north')).revision, note: 'Made up' }) })
    const offers = async (sourceAway: string | null) => {
      model.reset(first(sourceAway === null ? [['cannot_answer', { reasons: [{ why: 'future' }], closest: [] }]] : [withMap({ unit: 'EUR' })]))
      const by: DataEnv = sourceAway === null ? env : { ...env, sessions: new Proxy(env.sessions, { get: (target, key) => (key === 'read' || key === 'estimate'
        ? async (...args: unknown[]) => { if (JSON.stringify(args[0]).includes(sourceAway)) throw new SqlFailure('refused', 'no_table', 'relation "sales.rates" does not exist', false); return (Reflect.get(target, key) as (...all: unknown[]) => unknown).apply(target, args) }
        : Reflect.get(target, key)) }) }
      return (await ask('What was billed in the North to customers with an open complaint?', { by })).answer!.closest.map(({ text }) => text)
    }
    expect(await offers(null)).toContain('Billed in the North')
    for (const away of [w.erp.id, w.crm.id]) expect(await offers(away)).not.toContain('Billed in the North')
  })
  test('a table that the map left out is not offered under the name of a thing that only the source has which is away', async () => {
    // ERP has a table "carriers" that the map does not know, and the thing of this name is one of the CRM
    await w.write('thing/carrier', { title: 'Carrier', in: { crm: { object: 'complaint', key: 'id', zeros: 'none' } } })
    await w.approve('thing/carrier')
    onTestFinished(async () => { await w.map(w.admin, 'POST', '/entries/thing/carrier', { decision: 'stop', revision: (await w.map(w.admin, 'GET', '/entries/thing/carrier')).revision, note: 'Made up' }) })
    const offers = async (sourceAway: string) => {
      model.reset(first([withMap({ unit: 'EUR' })]))
      const by: DataEnv = { ...env, sessions: new Proxy(env.sessions, { get: (target, key) => (key === 'read' || key === 'estimate'
        ? async (...args: unknown[]) => { if (JSON.stringify(args[0]).includes(sourceAway)) throw new SqlFailure('not_sent', 'not_reachable', 'connect ECONNREFUSED 10.0.0.1:5432', false); return (Reflect.get(target, key) as (...all: unknown[]) => unknown).apply(target, args) }
        : Reflect.get(target, key)) }) }
      const { answer } = await ask('What is the turnover of our carriers with an open complaint?', { by })
      expect(answer).toMatchObject({ result: 'no', no: { why: 'away' } })
      await w.x.halfAMinute()
      return answer!.closest.map(({ text }) => text)
    }
    const withoutCrm = await offers(w.crm.id)
    expect([withoutCrm.length > 0, withoutCrm.filter((text) => /carrier/i.test(text))]).toEqual([true, []])
  })
  test('whoever may see no row of a table is offered nothing that reads it, neither at the start nor in the place of a number, and the open tables of the same source are', async () => {
    const offered = async (who: Person) => ((await app.call(who, 'GET', `/api/v1/orgs/${w.x.A}/company-map/ask`)).body as { examples: Array<{ text: string }> }).examples.map(({ text }) => text)
    const before = await offered(w.editor)
    expect(before).toContain('Turnover')
    const open = (name: string) => ({ schema: 'sales', name, sees: 'all' as const, column: null, is: null, field: null })
    await w.set(w.erp, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'invoices', sees: 'own', column: 'customer_no', is: 'field', field: 'customer' }, ...['debtors', 'old_customers', 'carriers', 'offices'].map(open)] } })
    const after = await offered(w.editor)
    expect([after.length > 0, after.filter((text) => /turnover|invoice/i.test(text))]).toEqual([true, []])
    model.reset(first([withMap({ unit: 'EUR' })]))
    const { answer } = await ask('What is the turnover of our debtors with an open complaint?')
    expect(answer).toMatchObject({ result: 'no', card: null, no: { why: 'closed' } })
    expect([answer!.closest.length > 0, answer!.closest.filter(({ text }) => /turnover|invoice/i.test(text))]).toEqual([true, []])
  })
  test('a table that one of the two needs was renamed: nothing of that source is offered in the place of the number, also when the same is asked again', async () => {
    const renamed: DataEnv = { ...env, sessions: new Proxy(env.sessions, { get: (target, key) => (key === 'read' || key === 'estimate'
      ? async (...args: unknown[]) => { if (JSON.stringify(args[0]).includes(w.erp.id)) throw new SqlFailure('refused', 'no_table', 'relation "sales.invoices_of_2026" does not exist', false); return (Reflect.get(target, key) as (...all: unknown[]) => unknown).apply(target, args) }
      : Reflect.get(target, key)) }) }
    for (const again of [false, true]) {
      model.reset(first([withMap({ unit: 'EUR' })]))
      const { answer } = await ask(QUESTION, { by: renamed })
      expect([again, answer]).toMatchObject([again, { result: 'no', card: null, no: { why: 'changed' } }])
      expect([again, answer!.closest.length > 0, answer!.closest.filter(({ connection }) => connection === 'ERP')]).toEqual([again, true, []])
    }
  })
  test('before anybody has asked, the page offers the numbers of the company, and of the tables first those that the map has', async () => {
    const offered = async () => ((await app.call(w.editor, 'GET', `/api/v1/orgs/${w.x.A}/company-map/ask`)).body as { examples: Array<{ kind: string; text: string }> }).examples.map(({ kind, text }) => `${kind} ${text}`)
    /** An entry gives no answer until the end of this test. */
    const stops = async (key: string) => {
      const at = `/api/v1/orgs/${w.x.A}/company-map/entries/${key}`
      const entry = async () => (await app.call(w.admin, 'GET', at)).body as { digest: string; revision: number }
      expect((await app.call(w.admin, 'POST', at, { decision: 'stop', revision: (await entry()).revision, note: 'Made up' })).status).toBe(200)
      onTestFinished(async () => { const { digest: seen, revision } = await entry(); expect((await app.call(w.admin, 'POST', at, { decision: 'approve', seen, revision })).status).toBe(200) })
    }
    // each by the name that the map has for it, and not by that of the source
    expect(await offered()).toEqual(['term Turnover', 'table Account', 'table Complaint', 'table Debtor'])
    // a table that the map does not have may be an old copy, and comes last
    await stops('object/account')
    expect(await offered()).toEqual(['term Turnover', 'table Complaint', 'table Debtor', 'table Invoice'])
    // whoever presses on a number that is stopped would hear that there is none
    await stops('number/turnover')
    expect(await offered()).toEqual(['table Complaint', 'table Debtor', 'table Invoice', 'table sales.accounts'])
  })
  test('what comes closest to a question without an answer has the names of the map too, and nothing twice', async () => {
    const closest = async (...numbers: number[]) => {
      model.reset(first([['cannot_answer', { reasons: [{ why: 'future' }], closest: numbers }]]))
      return (await ask('How many customers will leave us next year?')).answer!.closest.map(({ kind, text }) => `${kind} ${text}`)
    }
    const offers = /WHAT CAN BE ANSWERED[\s\S]*/.exec((await closest(1), model.asked[0]!.instructions))![0]
    const at = (table: string) => Number(new RegExp(`(\\d+)\\. the table ${table.replace('.', '\\.')} `).exec(offers)![1])
    expect(await closest(at('sales.debtors'), at('sales.complaints'))).toEqual(['table Debtor', 'table Complaint'])
    expect(await closest(at('sales.debtors'), at('sales.debtors'))).toEqual(['table Debtor'])
    // nobody asks for the old copy of a thing, and what the map has no word for stays what it is called
    expect(await closest(at('sales.old_customers'), at('sales.carriers'))).toEqual(['table Customer', 'table sales.carriers'])
  })
  test('of two words that stand for the same only the one in the words of the person is offered', async () => {
    for (const [id, title, more] of [['buyer', 'Customer of ours', {}], ['kunde', 'Kunde', { language: 'de', also: ['Kunden'] }]] as const) {
      await w.write(`word/${id}`, { title, description: 'Somebody who buys from us.', stands_for: { thing: 'customer' }, ...more })
      await w.approve(`word/${id}`)
    }
    const offers = async (question: string) => {
      model.reset(first([['cannot_answer', { reasons: [{ why: 'future' }], closest: [] }]]))
      await ask(question)
      return [.../WHAT CAN BE ANSWERED[\s\S]*/.exec(model.asked[0]!.instructions)![0].matchAll(/^\d+\. (Customer of ours|Kunde) \(/gm)].map(([, word]) => word)
    }
    expect(await offers('How many customers will leave us next year?')).toEqual(['Customer of ours'])
    expect(await offers('Wie viele Kunden werden uns verlassen?')).toEqual(['Kunde'])
  })
  test('two numbers in one question: the card has one of them, and says which one and what is not on it', async () => {
    const query = 'SELECT c.region, turnover, count(DISTINCT i.customer_no) AS buyers FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region'
    model.reset(first([withMap({ query, row: 'all', value_column: 'turnover' })]))
    const { card } = (await ask('How much did each region buy, and how many customers were it?')).answer!
    expect(card).toMatchObject({ kind: 'rows', checkedNumber: 'turnover', says: ['Only "Turnover" stands here. Ask for this by itself: "buyers".'] })
    // one number says nothing of it, and neither does a name beside it
    model.reset(first([withMap({ query: query.replace(/, count.*AS buyers/, ''), row: 'all' })]))
    expect((await ask('How much did each region buy?')).answer!.card!.says).toBeUndefined()
  })
  test('uses the number of the company as it is, asks both with the rights of the person, and the card says both', async () => {
    model.reset(first([withMap({ unit: 'euros and more', notes: [] })]))
    const { answer, steps, id } = await ask()
    const across = answer!.card!.across!.id
    expect(answer).toMatchObject({
      result: 'card', connection: null, isAgain: false,
      card: { kind: 'number', value: openTurnover(), unit: 'EUR', connection: expect.stringMatching(/^(CRM, ERP|ERP, CRM)$/), statement: OPEN, across: { id: expect.any(String) }, check: { state: 'none', because: '' }, tables: [], question: QUESTION },
    })
    expect(answer!.card!.outsideMap).toBeUndefined()
    // USE-1: what counted is said by the program, and a number that people approved is one
    expect(answer!.card).toMatchObject({ checkedNumber: 'turnover', mapAt: expect.any(String), counted: [{ kind: 'number', id: 'turnover', approvedAt: expect.any(String) }, { kind: 'thing', id: 'customer', sources: 2 }, ...Array.from({ length: answer!.card!.counted!.length - 2 }, () => ({ kind: 'object' }))] })
    expect(answer!.card!.counted!.map(({ id: one }) => one)).not.toContain('account')
    expect(steps).toEqual(['count -'])
    const [record] = await w.sql`select user_id as "userId", state, question from data_questions_across where id = ${across}`
    expect(record).toMatchObject({ userId: w.editor.userId, state: 'ok', question: OPEN })
    expect([...new Set((await w.sent(across)).map(({ name, userId }) => `${name} ${userId}`))].sort()).toEqual([`CRM ${w.editor.userId}`, `ERP ${w.editor.userId}`])
    // how it was counted is kept, and never what came out
    const [row] = await kept()
    expect(row).toMatchObject({ id, state: 'card', connectionId: null, plan: { statement: OPEN, isMap: true }, planNotes: expect.stringMatching(/^[0-9a-f]{64}$/) })
    expect(JSON.stringify(row)).not.toContain(openTurnover())
    // it goes through the route and its contract too
    const res = await app.call(w.editor, 'POST', `/api/v1/orgs/${w.x.A}/company-map/ask`, { id })
    expect(res.text).toContain(openTurnover())
  })

  test('the model hears what counts in the map, marked as data, and is not told a second time in the SQL of a source', async () => {
    model.reset(first([withMap()]))
    await ask()
    const [{ instructions, tools }] = model.asked as [GotByModel]
    expect(tools).toEqual(['count_with_map', 'count', 'cannot_answer', 'ask_back', 'read_map', 'look_with_map', 'find_tables', 'read_tables', 'look_at_rows'])
    const inside = /<untrusted_company_map>\n([\s\S]*?)\n<\/untrusted_company_map>/.exec(instructions)![1]!
    expect(inside).toContain('turnover')
    expect(inside).toContain('customer')
    for (const words of ['THE COMPANY MAP COMES FIRST', 'Ask with count_with_map.', 'SOURCE "CRM"', 'SOURCE "ERP"']) expect(instructions).toContain(words)
    expect(instructions).not.toContain('data_ask')
    expect(instructions.indexOf('<untrusted_company_map>')).toBeLessThan(instructions.indexOf('SOURCE "CRM"'))
  })

  test('by region: each row with its name, the largest one, and every one', async () => {
    model.reset(first([withMap({ query: BY_REGION, row: 'all', no_check: 'There is only one table of them.' })]))
    const all = await ask('Turnover by region')
    expect(all.answer!.card).toMatchObject({ kind: 'rows', value: null, unit: 'EUR', points: { labels: ['North', "South's"], series: [{ values: [turnoverOf('North'), turnoverOf("South's")] }] } })
    // the column by its name in the query, and the number by its id, though the answer calls them otherwise
    model.reset(first([withMap({ query: 'SELECT c.region, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region ORDER BY turnover DESC', row: 'first', label_column: 'region', value_column: 'turnover' })]))
    const largest = [turnoverOf('North'), turnoverOf("South's")].sort((a, b) => Number(b) - Number(a))[0]!
    expect((await ask('Which region has the largest turnover?')).answer!.card).toMatchObject({ kind: 'number', value: largest, points: { labels: expect.any(Array) } })
  })

  test('one line of several that nothing has put in an order: the model hears once that it is not the largest, and the newest one of a time needs no order', async () => {
    const [byRegion, byMonth] = ["SELECT c.region, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region", "SELECT date_trunc('month', sent_on) AS month, turnover FROM invoice GROUP BY date_trunc('month', sent_on)"]
    for (const [query, row, label, isTold] of [
      [byRegion, 'first', 'region', true], [byRegion, 'last', 'region', true], [byMonth, 'first', 'month', true], [byMonth, 'last', 'month', false], [byRegion, 'all', 'region', false], [`${byMonth} ORDER BY turnover DESC`, 'first', 'month', false], [`${byRegion} LIMIT 1`, 'first', 'region', false],
      ["SELECT month(sent_on) AS month, turnover FROM invoice GROUP BY month(sent_on)", 'last', 'month', true],
    ] as const) {
      model.reset(first([withMap({ query, row, label_column: label })], [withMap({ query, row, label_column: label })]))
      const { card } = (await ask(`Where do we sell the most, ${label}, ${row}, ${query.length}?`)).answer!
      expect([query, row, told().includes(`and "row" takes the ${row} of them, whatever its number is.`)]).toEqual([query, row, isTold])
      expect([query, row, card !== null]).toEqual([query, row, true])
    }
  })

  test('the best month of each region: each line says whose month it is, whichever column a model takes for its name, and a chart over time stays one', async () => {
    const from = "FROM invoice i JOIN customer c ON c.customer_no = i.customer_no"
    const best = `SELECT c.region, date_trunc('month', i.sent_on) AS month, turnover ${from} GROUP BY c.region, date_trunc('month', i.sent_on) QUALIFY rank() OVER (PARTITION BY c.region ORDER BY turnover DESC) = 1`
    const labels = async (query: string, question: string, label: string) => { model.reset(first([withMap({ query, row: 'all', label_column: label })], [withMap({ query, row: 'all', label_column: label })])); return (await ask(question)).answer!.card!.points!.labels }
    const byMonth = await labels(best, 'What was the best month of each region?', 'month')
    expect(byMonth).toEqual([expect.stringMatching(/^North · \d{4}-\d\d$/), expect.stringMatching(/^South's · \d{4}-\d\d$/)])
    expect(await labels(best, 'Which month was the best one of each region?', 'region')).toEqual(byMonth)
    // LIMIT takes the two best months of both together: told once, and then it stays as it is
    const ofAll = withMap({ query: best.replace(/ QUALIFY.*/, ' ORDER BY turnover DESC LIMIT 2'), row: 'all', label_column: 'month' })
    for (const [second, isOfEach] of [[withMap({ query: best, row: 'all', label_column: 'month' }), true], [ofAll, false]] as const) {
      model.reset(first([ofAll], [second]))
      const { card } = (await ask(`The best months of each region, please, ${isOfEach ? 'one of each' : 'or of all'}`)).answer!
      expect([told().includes('The question says "each region", and LIMIT takes the first lines of all of them together'), card!.statement!.includes('QUALIFY')]).toEqual([true, isOfEach])
    }
    // one region alone, and a year beside its months, say nothing more
    for (const [query, question] of [[`SELECT c.region, date_trunc('month', i.sent_on) AS month, turnover ${from} WHERE c.region = 'North' GROUP BY c.region, date_trunc('month', i.sent_on)`, 'Turnover of the North by month'], [`SELECT date_trunc('month', i.sent_on) AS month, turnover ${from} GROUP BY date_trunc('month', i.sent_on)`, 'Turnover by month']] as const) {
      const months = await labels(query, question, 'month')
      expect([question, months.length > 1, months.every((label) => /^\d{4}-\d\d$/.test(label))]).toEqual([question, true, true])
    }
  })

  test('two numbers in one row were both asked for: each stands on the card with its name, also when it is asked again', async () => {
    const two = `SELECT turnover FILTER (WHERE c.region = 'North') AS north, turnover FILTER (WHERE c.region <> 'North') AS others FROM invoice i JOIN customer c ON c.customer_no = i.customer_no`
    const both = { kind: 'rows', value: null, unit: 'EUR', points: { labels: ['north', 'others'], series: [{ values: [turnoverOf('North'), turnoverOf("South's")] }] } }
    for (const args of [{ row: 'last' }, { row: 'all', value_column: 'north' }]) {
      model.reset(first([withMap({ query: two, ...args })]))
      const question = `Turnover in the north and elsewhere (${args.row})`
      expect((await ask(question)).answer!.card).toMatchObject(both)
      model.reset()
      expect((await ask(question)).answer!.card).toMatchObject(both)
      expect(model.asked).toEqual([])
    }
    // the model writes the name of what was asked about into the row, and there is one alone
    const inMonth = (month: number): string => euros(INVOICES.filter(({ customer, no }) => regionOf(customer) === 'North' && 1 + (no % 12) === month).reduce((sum, { cents }) => sum + cents, 0))
    const ofNorth = `SELECT c.region, turnover FILTER (WHERE during('2026-12')) AS december, turnover FILTER (WHERE during('2026-02')) AS february FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North' GROUP BY c.region`
    model.reset(first([withMap({ query: ofNorth, row: 'all', label_column: 'region', value_column: 'december' })]))
    const named = { kind: 'rows', value: null, unit: 'EUR', points: { labels: ['North, december', 'North, february'], series: [{ values: [inMonth(12), inMonth(2)] }] } }
    expect((await ask('Turnover in the north in December and in February 2026')).answer!.card).toMatchObject(named)
    model.reset()
    expect((await ask('Turnover in the north in December and in February 2026')).answer!.card).toMatchObject(named)
    // who means one of them says which
    model.reset(first([withMap({ query: two, row: 'last', value_column: 'others' })]))
    expect((await ask('Turnover elsewhere')).answer!.card).toMatchObject({ kind: 'number', value: turnoverOf("South's") })
    // the same at two times was asked for twice, also where the model names one of them
    const twice = `SELECT turnover FILTER (WHERE during('2026-12')) AS am_2026_12, turnover FILTER (WHERE during('2026-02')) AS am_2026_02 FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'`
    model.reset(first([withMap({ query: twice, row: 'last', value_column: 'am_2026_12' })]))
    const atTimes = { kind: 'rows', value: null, points: { labels: ['am 2026 12', 'am 2026 02'], series: [{ values: [inMonth(12), inMonth(2)] }] } }
    expect((await ask('Umsatz im Norden im Dezember 2026, und wie viel im Februar?')).answer!.card).toMatchObject(atTimes)
    model.reset()
    expect((await ask('Umsatz im Norden im Dezember 2026, und wie viel im Februar?')).answer!.card).toMatchObject(atTimes)
    // euros and a count are no two of a kind
    model.reset(first([withMap({ query: 'SELECT turnover, turnover * 1 AS again, count(*) AS n FROM invoice', no_check: 'One way.' })], [withMap({ query: 'SELECT turnover FROM invoice' })]))
    expect((await ask('What does everything together bring us?')).answer!.card).toMatchObject({ value: ALL })
    expect(told()).toContain('Say which one.')
  }, 30_000)

  test('a column by its name in the query, though the answer calls it by its title', async () => {
    model.reset(first([withMap({ query: 'SELECT state, count(*) AS n FROM complaint GROUP BY state', row: 'all', label_column: 'state', value_column: 'n', no_check: 'There is only one table of them.' })]))
    expect((await ask('Complaints by state')).answer!.card!.points!.labels.toSorted()).toEqual(['closed', 'open'])
  })

  test('by region and kind: two groups become names and colours', async () => {
    const query = 'SELECT c.region, t.state, count(*) AS n FROM complaint t JOIN customer c ON c.account_no = t.account_no GROUP BY c.region, t.state'
    model.reset(first([withMap({ query, row: 'all', no_check: 'There is only one table of them.' })]))
    const { answer } = await ask('Complaints by region and state')
    const { points } = answer!.card!
    expect(points!.labels.toSorted()).toEqual(['North', "South's"])
    const of = (region: string, state: string): string => points!.series.find(({ name }) => name === state)!.values[points!.labels.indexOf(region)]!
    for (const region of ['North', "South's"]) for (const state of ['open', 'closed']) expect(of(region, state)).toBe(String(COMPLAINTS.filter((one) => regionOf(one.customer) === region && one.state === state).length))
    // the table in place of its column, and a name that nobody knows: only one column is left that it can mean
    for (const named of [{ label_column: 'c', series_column: 'state' }, { label_column: 'customer_region', series_column: 'state' }, { label_column: 'region', series_column: 'kind', value_column: 'n' }, { label_column: 'region', series_column: 'state', value_column: 'complaints' }]) {
      model.reset(first([withMap({ query, row: 'all', no_check: 'There is only one table of them.', ...named })]))
      expect([named, (await ask('Complaints by region and state')).answer!.card?.points]).toEqual([named, points])
    }
    // of two unknown ones nobody can tell which is which
    model.reset(first([withMap({ query, row: 'all', no_check: 'There is only one table of them.', label_column: 'where', series_column: 'kind' })]))
    await ask('Complaints by region and by state')
    expect(told()).toContain('There is no column "where" for label_column.')
  })

  test('each customer with its region: what stands once in each row is no colour, it stands beside the name, also when a model takes one for the other', async () => {
    const most = [...new Set(INVOICES.map(({ customer }) => customer))].map((customer) => ({ customer, cents: INVOICES.filter((one) => one.customer === customer).reduce((sum, { cents }) => sum + cents, 0) })).sort((a, b) => b.cents - a.cents || a.customer - b.customer).slice(0, 12)
    const query = `SELECT c.account_no, c.region, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.account_no IN (${most.map(({ customer }) => `'${accountNo(customer)}'`).join(', ')}) GROUP BY c.account_no, c.region ORDER BY turnover DESC`
    for (const named of [{}, { series_column: 'region' }, { label_column: 'region', series_column: 'account_no' }]) {
      model.reset(first([withMap({ query, row: 'all', ...named })]))
      const { points } = (await ask('Which 12 customers bring the most, and in which region are they?')).answer!.card!
      expect([points!.series.length, points!.labels.toSorted()]).toEqual([1, most.map(({ customer }) => `${accountNo(customer)} · ${regionOf(customer)}`).toSorted()])
      for (const { customer, cents } of most) expect(Number(points!.series[0]!.values[points!.labels.findIndex((label) => label.startsWith(accountNo(customer)))])).toBe(cents / 100)
    }
    // the largest one alone: its name says both
    model.reset(first([withMap({ query: `${query} LIMIT 1`, row: 'first', label_column: 'account_no' })]))
    expect((await ask('Which customer brings the most, and in which region?')).answer!.card).toMatchObject({ value: euros(most[0]!.cents), points: { labels: [`${accountNo(most[0]!.customer)} · ${regionOf(most[0]!.customer)}`] } })
  })

  test('one row that says who it is: the card names them also when the model does not say so, and not what the question named itself', async () => {
    const [no, region] = [INVOICES[0]!.customer, regionOf(INVOICES[0]!.customer)]
    const points = async (columns: string) => { model.reset(first([withMap({ query: of(columns), row: 'last' })])); return (await ask(`What did this customer bring, ${columns}?`)).answer!.card!.points }
    const of = (columns: string) => `SELECT ${columns}, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.account_no = '${accountNo(no)}' GROUP BY ${columns}`
    expect((await points('c.account_no, c.region'))!.labels).toEqual([`${accountNo(no)} · ${region}`])
    expect((await points('c.region'))!.labels).toEqual([region])
    expect(await points('c.account_no')).toBeNull()
  })

  test('a value of a system has the word of the map, where each of them has one', async () => {
    const query = 'SELECT t.state, count(*) AS n FROM complaint t GROUP BY t.state'
    const { content } = await w.map(w.editor, 'GET', '/entries/object/complaint')
    const states = async (...words: object[]) => { await w.change('object/complaint', { fields: { ...content.fields, state: { ...content.fields.state, ...(words.length > 0 && { value_words: words }) } } }) }
    const labels = async () => { model.reset(first([withMap({ query, row: 'all', no_check: 'There is only one way.' })])); return (await ask('Complaints by state')).answer!.card!.points!.labels.toSorted() }
    expect(await labels()).toEqual(['closed', 'open'])
    try {
      await states({ word: 'Settled', values: ['closed'] }, { word: 'Not settled yet', values: ['open'] }, { word: 'Any', values: ['open', 'closed'] })
      expect(await labels()).toEqual(['Not settled yet', 'Settled'])
      // half of a list in words would look like two kinds of things
      await states({ word: 'Settled', values: ['closed'] })
      expect(await labels()).toEqual(['closed', 'open'])
    } finally { await states() }
  })

  test('the three largest are all that was asked for, and a list that the program cut says so', async () => {
    const three = 'SELECT c.name, sum(i.amount) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.name ORDER BY n DESC'
    model.reset(first([withMap({ query: `${three} LIMIT 3`, row: 'all', no_check: 'There is only one way.' })]))
    expect((await ask('Who are our three largest customers?')).answer!.card!.points).toMatchObject({ labels: { length: 3 }, isCut: false })
    model.reset(first([withMap({ query: three, row: 'all', no_check: 'There is only one way.' })]))
    const { points } = (await ask('Turnover of each customer')).answer!.card!
    expect([points!.isCut, points!.labels.length < CUSTOMERS]).toEqual([points!.labels.length < CUSTOMERS, points!.isCut])
  })

  test('how many customers fit: the number is how many rows come back, and never one that the query brings itself', async () => {
    const query = 'SELECT c.name FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.name HAVING sum(i.amount) > 50'
    const owes = new Map<number, number>()
    for (const { customer, cents } of INVOICES) owes.set(customer, (owes.get(customer) ?? 0) + cents)
    const right = String([...owes.values()].filter((cents) => cents > 5_000).length)
    expect(Number(right)).toBeGreaterThan(1)
    const how = (more: object = {}) => withMap({ query, row: 'how_many', unit: 'customers', no_check: 'There is only one way.', ...more })
    model.reset(first([how()]))
    const { answer } = await ask('How many customers were sent more than 50 euros?')
    expect(answer!.card).toMatchObject({ kind: 'number', value: right, unit: 'customers', points: null, check: { state: 'none' } })
    // "which" is not answered by how many there are, where somebody can read their names: told once, and then the number is taken
    const most = [...owes.values()].sort((a, b) => b - a)
    const few = most.findIndex((cents, at) => at > 1 && cents > most[at + 1]!) + 1
    expect(few).toBeLessThan(30)
    const than = most[few]! / 100
    const ofFew = query.replace('> 50', `> ${than}`)
    const named = { query: ofFew.replace('SELECT c.name', 'SELECT c.name, sum(i.amount) AS sent'), row: 'all', label_column: 'name', value_column: 'sent', unit: 'EUR' }
    model.reset(first([how({ query: ofFew })], [how(named)]))
    expect((await ask(`Which customers were sent more than ${than} euros?`)).answer!.card).toMatchObject({ kind: 'rows', unit: 'EUR' })
    expect(told()).toContain(`The question asks which ones, and this answer says only that there are ${few}.`)
    model.reset(first([how({ query: ofFew })], [how({ query: ofFew })]))
    expect((await ask(`Which of our customers were sent more than ${than} euros?`)).answer!.card).toMatchObject({ kind: 'number', value: String(few) })
    // nobody reads 400 names
    model.reset(first([how()]))
    expect((await ask('Which customers were sent more than 50 euros?')).answer!.card).toMatchObject({ kind: 'number', value: right })
    // the same question, without a model
    model.reset()
    expect((await ask('How many customers were sent more than 50 euros?')).answer).toMatchObject({ isAgain: true, card: { value: right } })
    const second = 'SELECT i.customer_no FROM invoice i GROUP BY i.customer_no HAVING sum(i.amount) > 50'
    model.reset(first([how({ check_query: second, no_check: null, checked_how: 'by the numbers of the debtors' })]))
    expect((await ask('And how many customers were sent more than 50 euros, in two ways?')).answer!.card).toMatchObject({ value: right, check: { state: 'same' } })
    for (const made of [`${query} LIMIT 2`, "SELECT CASE WHEN c.region = 'North' THEN 'a' ELSE 'b' END AS of, count(*) AS n FROM customer c GROUP BY 1"]) {
      model.reset(first([how({ query: made })], [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]]))
      expect((await ask(`How many, if the query says it itself: ${made.length}?`)).answer!.result).toBe('none')
      expect(told()).toContain('how many come back says nothing')
    }
  })

  test('a list of amounts, asked for as how many rows come back, is no amount: the model hears it, and the card never has a currency beside a count of rows', async () => {
    const list = (unit: string | null) => withMap({ query: 'SELECT invoice.amount, customer.region FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no', row: 'how_many', unit, no_check: 'One way.' })
    for (const unit of ['EUR', '€', 'dollars']) {
      model.reset(first([list(unit)], [withMap({ query: 'SELECT customer.region, sum(invoice.amount) AS cost FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no GROUP BY customer.region', row: 'all', unit: 'EUR', label_column: 'region', no_check: 'One way.' })]))
      const { card } = (await ask(`What did we write on invoices in ${unit}, by region?`)).answer!
      expect(told()).toContain(`is how many rows come back, and that is ${INVOICES.length.toLocaleString('en')} and no amount in ${unit}.`)
      expect([model.asked.length, card!.points!.labels.length > 1]).toEqual([2, true])
    }
    // it stays with it
    model.reset(first([list('EUR')], [list('EUR')], [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]]))
    expect((await ask('What did we write on invoices, in each region?')).answer!.result).toBe('none')
    // and who means how many there are gets that, without a currency
    model.reset(first([list('EUR')], [list('invoices')]))
    expect((await ask('How many invoices did we write, in euros?')).answer!.card).toMatchObject({ value: String(INVOICES.length), unit: 'invoices' })
  })

  test('how many things fit, when the query counts them itself: the number is the one it counted, and not that there is one row', async () => {
    const owes = new Map<number, number>()
    for (const { customer, cents } of INVOICES) owes.set(customer, (owes.get(customer) ?? 0) + cents)
    const [right, all] = [String([...owes.values()].filter((cents) => cents > 5_000).length), String(owes.size)]
    const rows = 'SELECT i.customer_no FROM invoice i GROUP BY i.customer_no HAVING sum(i.amount) > 50'
    const counted = 'SELECT count(DISTINCT i.customer_no) AS n FROM invoice i'
    for (const [title, query, more, value] of [
      ['rows inside of a count', `SELECT count(*) AS n FROM (${rows}) AS them`, {}, right],
      ['rows inside of a count, with how_many', `select count(*) from ( ${rows} ) t;`, { row: 'how_many' }, right],
      ['a count, with how_many', counted, { row: 'how_many' }, all],
      ['a count beside rows', counted, { row: 'how_many', check_query: 'SELECT i.customer_no FROM invoice i GROUP BY i.customer_no', no_check: null, checked_how: 'one row for each' }, all],
      // numbers of everything are one line, and how many lines there are is not what anybody asks
      ['a number that is worked out, with how_many', 'SELECT round(count(DISTINCT i.customer_no)) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no', { row: 'how_many' }, all],
      ['a CASE inside of a sum makes up no rows', 'SELECT i.customer_no FROM invoice i GROUP BY i.customer_no HAVING sum(CASE WHEN i.amount > 0 THEN i.amount ELSE 0 END) > 50', { row: 'how_many' }, right],
      ['rows beside a count', 'SELECT i.customer_no FROM invoice i GROUP BY i.customer_no', { row: 'how_many', check_query: counted, no_check: null, checked_how: 'each once' }, all],
    ] as const) {
      model.reset(first([withMap({ query, unit: 'customers', no_check: 'There is only one way.', ...more })]))
      const { answer } = await ask(`How many customers: ${title}?`)
      expect([title, answer!.result, answer!.card?.value, answer!.card?.check.state]).toEqual([title, 'card', value, 'check_query' in more ? 'same' : 'none'])
      // the same once more, without a model
      model.reset()
      expect((await ask(`How many customers: ${title}?`)).answer).toMatchObject({ isAgain: true, card: { value } })
    }
  })

  test('more things than a source gives at once are counted all the same, in one source and over two', async () => {
    await w.limits(w.crm, { rows: 50 })
    await w.limits(w.erp, { rows: 50 })
    try {
      const all = String(new Set(INVOICES.map(({ customer }) => customer)).size)
      expect(Number(all)).toBeGreaterThan(50)
      for (const [title, query] of [['one source', 'SELECT i.customer_no FROM invoice i GROUP BY i.customer_no'], ['two', "SELECT c.account_no FROM customer c WHERE c.region <> 'nowhere' AND EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.customer_no)"]]) {
        const count = [withMap({ query, row: 'how_many', unit: 'customers', no_check: 'There is only one way.' })]
        // the second one leaves out a region that is nowhere, and is told so once
        model.reset(first(count, count))
        const { answer } = await ask(`How many customers got an invoice, out of ${title}?`)
        expect([title, answer!.result, answer!.card?.value]).toEqual([title, 'card', all])
      }
    } finally { await w.reset() }
  })

  test('a number that people approved is given as it is, whatever a model counts beside it', async () => {
    model.reset(first([withMap({ query: 'SELECT turnover FROM invoice', check_query: 'SELECT count(*) AS n FROM invoice i', checked_how: 'the lines', no_check: null })]))
    const { answer } = await ask('What is our turnover in all?')
    expect(answer!.card).toMatchObject({ value: ALL, checkedNumber: 'turnover', check: { state: 'none', how: null } })
    // what the model made of it is a number of its own, and two ways that differ give none
    model.reset(first([withMap({ query: 'SELECT turnover * 2 AS twice FROM invoice', check_query: 'SELECT count(*) AS n FROM invoice i', checked_how: 'the lines', no_check: null })], [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]]))
    expect((await ask('What is twice our turnover?')).answer!.result).toBe('none')
    expect(told()).toContain('The two ways of counting differ')
  })

  test('a year in the question and no day in the query: the model is told once, and the card names no time that nobody chose', async () => {
    const all = withMap({ query: 'SELECT turnover FROM invoice', period: '2026' })
    model.reset(first([all], [withMap({ query: "SELECT turnover FROM invoice WHERE during('2026')", period: '2026' })]))
    const { answer } = await ask('What was our turnover in 2026?')
    expect(told()).toContain('The question names a time ("2026")')
    expect(answer!.card).toMatchObject({ period: '2026', statement: expect.stringContaining('during') })
    // told and sure of it: the number comes, without a time that it does not have
    model.reset(first([all], [all]))
    expect((await ask('What was our whole turnover, seen in 2026?')).answer!.card).toMatchObject({ value: ALL, period: null })
  })

  test('"this year" is never answered with the year before', async () => {
    const year = new Date(w.x.w.clock.now).getUTCFullYear()
    const of = (during: string) => withMap({ query: `SELECT turnover FROM invoice WHERE during('${during}')`, period: null })
    model.reset(first([of(String(year - 1))], [of('this year')]))
    const { answer } = await ask('What is our turnover of this year?')
    expect(told()).toContain(`"this year" is ${year} as far as it has come, and never the one before. Write during('this year').`)
    expect(answer!.card!.statement).toContain("during('this year')")
    model.reset(first([of(String(year - 1))], [of(`${year - 1}-Q4`)]))
    expect((await ask('What is our turnover, so far this year?')).answer).toMatchObject({ result: 'none', card: null })
  })

  test('a share was asked for and an amount is counted: the model is told once, and is free to stay with it', async () => {
    const [amount, share] = [withMap({ query: 'SELECT turnover FROM invoice' }), withMap({ query: 'SELECT 100 * turnover FILTER (WHERE turnover.amount > 0) / turnover AS share FROM invoice'.replace('turnover.amount', 'amount') })]
    model.reset(first([amount], [share]))
    const { answer } = await ask('What share of our turnover is above zero, in percent?')
    expect(told()).toContain('The question asks for a share or a change in percent')
    expect(answer!.card).toMatchObject({ statement: expect.stringContaining('100 * turnover') })
    model.reset(first([amount], [amount]))
    expect((await ask('What is our turnover, and how many percent is it of itself?')).answer!.card).toMatchObject({ value: ALL })
    expect(model.asked).toHaveLength(2)
  })

  test('how it usually is and what nine of ten are below is a place among all of them, also of each month, and who takes an average is told once (#2215)', async () => {
    const money = (value: number) => String(Number((Math.round(value) / 100).toFixed(2)))
    /** As the standard says it: between two of them as far as the share does. */
    const place = (all: readonly number[], share: number): number => { const cents = all.toSorted((a, b) => a - b), at = Number((share * (cents.length - 1)).toFixed(9)), low = Math.floor(at); return cents[low]! + ((cents[low + 1] ?? cents[low]!) - cents[low]!) * (at - low) }
    const all = INVOICES.map(({ cents }) => cents)
    const counted = (query: string, more: object = {}) => withMap({ query, no_check: 'One way.', ...more })
    model.reset(first([counted('SELECT avg(amount) AS usual FROM invoice')], [counted('SELECT median(amount) AS usual FROM invoice')]))
    expect((await ask('How large is an invoice usually?')).answer!.card).toMatchObject({ kind: 'number', value: money(place(all, 0.5)), unit: 'EUR' })
    expect(told()).toContain('The question asks how it usually is, or how it is for most of them, and query gives an average')

    const BY_MONTH = "SELECT date_trunc('month', sent_on) AS month, % AS amount FROM invoice GROUP BY 1"
    const line = { row: 'all', period: null }
    model.reset(first([counted(BY_MONTH.replace('%', 'avg(amount)'), line)], [counted(BY_MONTH.replace('%', 'percentile_cont(0.9) WITHIN GROUP (ORDER BY amount)'), line)]))
    const card = (await ask('What is the 90th percentile of our invoices by month?')).answer!.card!
    const months = [...Map.groupBy(INVOICES, ({ no }) => 1 + (no % 12))].toSorted(([a], [b]) => a - b).map(([, of]) => money(place(of.map(({ cents }) => cents), 0.9)))
    expect([card.points!.labels.length, card.points!.series.map(({ values }) => values), card.unit]).toEqual([12, [months], 'EUR'])
    expect(told()).toContain('The question asks how it is for a share of them, such as nine of ten')
    // the same words, and no average: nobody is asked twice
    model.reset(first([counted('SELECT median(amount) AS usual FROM invoice')]))
    expect((await ask('How large is an invoice usually?')).answer!.card).toMatchObject({ value: money(place(all, 0.5)) })
  })

  test('the median, the average month, a sum so far and the largest together are worked out of the lines, and who forgets it is told once (#2481)', async () => {
    const cents = INVOICES.map(({ cents }) => cents).toSorted((a, b) => a - b), half = cents.length / 2
    const months = [...Map.groupBy(INVOICES, ({ no }) => 1 + (no % 12))].toSorted(([a], [b]) => a - b).map(([, all]) => all.reduce((sum, one) => sum + one.cents, 0))
    const MONTHS = "SELECT date_trunc('month') AS month, turnover FROM invoice GROUP BY 1"
    const byMonth = withMap({ query: MONTHS, row: 'all', period: null })
    const money = (value: number) => String(Number(value.toFixed(2)))

    model.reset(first([withMap({ query: 'SELECT avg(amount) AS middle FROM invoice', no_check: 'One way.' })], [withMap({ query: 'SELECT median(amount) AS middle FROM invoice', no_check: 'One way.' })]))
    expect((await ask('What is the median of our invoices?')).answer!.card).toMatchObject({ kind: 'number', value: money((cents[half - 1]! + cents[half]!) / 200), unit: 'EUR' })
    expect(told()).toContain('The question asks for the median')

    model.reset(first([byMonth], [withMap({ query: `SELECT avg(turnover) AS average FROM (${MONTHS})`, period: null })]))
    const { card } = (await ask('How much turnover do we make in a month on average?')).answer!
    expect(card).toMatchObject({ kind: 'number', value: money(months.reduce((sum, one) => sum + one, 0) / 1200), unit: 'EUR', points: null, says: expect.arrayContaining(['Worked out of 12 lines, one for each "month".']) })
    expect(told()).toContain('The question asks for an average')
    // for the average of the months there have to be months
    expect(told()).not.toContain('Leave out GROUP BY')

    model.reset(first([byMonth], [withMap({ query: "SELECT date_trunc('month') AS month, sum(turnover) OVER (ORDER BY month) AS so_far FROM invoice GROUP BY 1", row: 'all', period: null })]))
    const grown = (await ask('Show the running total of our turnover by month')).answer!.card!
    let sum = 0
    expect(grown.points!.series[0]!.values).toEqual(months.map((one) => money((sum += one) / 100)))
    expect([grown.points!.labels.length, grown.unit]).toEqual([12, 'EUR'])
    expect(told()).toContain('The question asks for a sum that grows')

    // what the two largest regions have of everything is everything
    model.reset(first([withMap({ query: 'SELECT sum(share) AS together FROM (SELECT region, 100 * turnover / sum(turnover) OVER () AS share FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY region ORDER BY share DESC LIMIT 2)' })]))
    expect((await ask('What share of our turnover do the two largest regions have together, in percent?')).answer!.card).toMatchObject({ kind: 'number', value: '100', unit: '%' })
    expect(model.asked).toHaveLength(1)
  })

  test('the days of the week have their own word in the card, for whoever writes their names (#2481)', async () => {
    const weekday = (no: number) => new Date(Date.UTC(2026, no % 12, 15)).getUTCDay() || 7
    const days = [...Map.groupBy(INVOICES, ({ no }) => weekday(no))].map(([at, all]) => [at, all.reduce((sum, { cents }) => sum + cents, 0)] as const).toSorted(([a, one], [b, other]) => other - one || a - b)
    model.reset(first([withMap({ query: 'SELECT weekday() AS day, turnover GROUP BY 1 ORDER BY turnover DESC, 1', row: 'first', label_column: 'day', value_column: 'turnover', period: null })]))
    const { card } = (await ask('On which day of the week do we have the most turnover?')).answer!
    expect(card).toMatchObject({ value: euros(days[0]![1]), points: { of: 'weekday', labels: days.map(([at]) => String(at)), series: [{ values: days.map(([, n]) => euros(n)) }] } })
    expect(DataAnswerCard.safeParse(card).error).toBeUndefined()
  })

  test('an average of one line, an average of something else, the newest for the oldest: the model is told each once (#2481)', async () => {
    const ONE_YEAR = withMap({ query: "SELECT avg(turnover) AS average FROM (SELECT date_trunc('year') AS year, turnover FROM invoice GROUP BY 1)", period: null })
    const EACH = withMap({ query: 'SELECT avg(turnover) AS average FROM (SELECT customer_no, turnover FROM invoice GROUP BY customer_no)', period: null })
    model.reset(first([ONE_YEAR], [EACH]))
    const buying = [...Map.groupBy(INVOICES, ({ customer }) => customer)].map(([, all]) => all.reduce((sum, { cents }) => sum + cents, 0))
    expect((await ask('How much does a customer buy for on average?')).answer!.card).toMatchObject({ value: String(Number((buying.reduce((sum, one) => sum + one, 0) / buying.length / 100).toFixed(2))) })
    expect(told()).toContain('The SELECT behind FROM gives one line alone')
    // and it may stay with it
    model.reset(first([ONE_YEAR], [ONE_YEAR]))
    expect((await ask('How much do we make in a year on average?')).answer!.card).toMatchObject({ value: ALL })

    // what an invoice is worth: each customer counts the same, however many invoices it has
    const OF_CUSTOMERS = withMap({ query: 'SELECT avg(worth) AS average FROM (SELECT customer_no, avg(amount) AS worth FROM invoice GROUP BY customer_no)', no_check: 'No other table has it.', period: null })
    model.reset(first([OF_CUSTOMERS], [withMap({ query: 'SELECT avg(amount) AS average FROM invoice', no_check: 'No other table has it.', period: null })]))
    const mean = INVOICES.reduce((sum, { cents }) => sum + cents, 0) / INVOICES.length / 100
    expect((await ask('What is an invoice worth on average?')).answer!.card).toMatchObject({ value: String(Number(mean.toFixed(2))) })
    expect(told()).toContain('Each line counts the same in the average of query')
    model.reset(first([OF_CUSTOMERS], [OF_CUSTOMERS]))
    const card = (await ask('What is an invoice worth, as the average of the customers?')).answer!.card!
    expect([model.asked.length, card.says?.filter((one) => one.startsWith('Each line counts the same')).length]).toEqual([2, 1])

    // the largest invoice
    const most = withMap({ query: 'SELECT turnover FROM invoice ORDER BY turnover DESC LIMIT 1', period: null })
    model.reset(first([most], [withMap({ query: 'SELECT max(amount) AS most FROM invoice', no_check: 'One way.', period: null })]))
    expect((await ask('What is our largest invoice worth?')).answer!.card).toMatchObject({ value: String(Math.max(...INVOICES.map(({ cents }) => cents)) / 100) })
    expect(told()).toContain('without GROUP BY there is only one, with the number of all rows together')
  })

  test('two customers with one name: the model hears once how many there are, and whoever adds them up all the same says it on the card (#2481)', async () => {
    const SHARE = 'is the same for several of them'
    await w.crmShop.admin.query("update sales.accounts set name = 'Kranbau Nord' where account_no in ('C-000003', 'C-000005')")
    const best = (by: string, more = '', label = 'name') => withMap({ query: `SELECT ${by}, sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no ${more} GROUP BY ${by} ORDER BY turnover DESC LIMIT 1`, row: 'first', value_column: 'turnover', label_column: label, unit: 'EUR', no_check: 'no other table has it', period: null })
    const of = (...customers: number[]) => euros(INVOICES.filter(({ customer }) => customers.includes(customer)).reduce((sum, { cents }) => sum + cents, 0))
    const note = `"name" of "Customer" ${SHARE}, "Kranbau Nord" 2, and each name stands here in one line.`
    model.reset(first([best('c.name')], [best('c.customer_no, c.name')]))
    const right = (await ask('Which customer has the largest turnover?')).answer!.card!
    expect(told(model.asked[1])).toContain(`${note} So different ones are added up as if they were one.`)
    expect([model.asked.length, right.value, right.says?.filter((one) => one.includes(SHARE)) ?? []]).toEqual([2, of(CUSTOMERS), []])
    model.reset(first([best('c.name')], [best('c.name')]))
    const stays = (await ask('Which name of a customer has the largest turnover?')).answer!.card!
    expect([model.asked.length, stays.value, stays.says?.filter((one) => one.includes(SHARE))]).toEqual([2, of(3, 5), [note]])
    // a number of the company over both systems, and a name that nobody else has
    const named = (query: string) => withMap({ query, row: 'first', value_column: 'turnover', label_column: 'name', unit: 'EUR', no_check: 'no other table has it', period: null })
    model.reset(first([named('SELECT name, turnover FROM customer GROUP BY name ORDER BY turnover DESC LIMIT 1')], [named('SELECT name, turnover FROM customer GROUP BY name ORDER BY turnover DESC LIMIT 1')]))
    expect((await ask('Who has the largest turnover?')).answer!.card).toMatchObject({ value: of(3, 5), says: expect.arrayContaining([note]) })
    model.reset(first([best('c.name', "WHERE c.name = 'Customer 7'")]))
    expect([(await ask('What is the turnover of our customer 7?')).answer!.card!.says?.filter((one) => one.includes(SHARE)) ?? [], model.asked.length]).toEqual([[], 1])
    await w.crmShop.admin.query("update sales.accounts set name = 'Customer ' || right(account_no, 6)::int where name = 'Kranbau Nord'")
  })

  test('who shares the first place is named, and not the twenty lines among which they were found; "fewer than three" that stands nowhere is asked for (#2481)', async () => {
    // the first two customers have three of these invoices each, and all others two
    const most = (limit: number) => withMap({ query: `SELECT c.name, count(*) FILTER (WHERE i.no <= ${2 * CUSTOMERS + 2}) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.name ORDER BY n DESC, c.name LIMIT ${limit}`, row: 'all', value_column: 'n', label_column: 'name', no_check: 'No other table has it.', period: null })
    model.reset(first([most(1)], [most(20)], [most(2)]))
    const named = (await ask(`Who has the most of our first ${2 * CUSTOMERS + 2} invoices?`)).answer!.card!
    expect(told()).toContain('Before, query had LIMIT 1, and now it gives 20 lines. The place of line 1 ends with line 2. Count again with LIMIT 2, and change nothing else.')
    expect([model.asked.length, named.points!.series[0]!.values, named.says?.filter((one) => one.startsWith('Others have the same value')) ?? []]).toEqual([3, ['3', '3'], []])

    const few = (having: string) => withMap({ query: `SELECT i.customer_no FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY i.customer_no ${having}`, row: 'how_many', unit: 'customers', no_check: 'No other table has it.', period: null })
    model.reset(first([few('')], [few('HAVING count(*) > 4')]))
    expect((await ask('How many customers have more than four invoices?')).answer!.card!.value).toBe('0')
    expect(told()).toContain('The question says "more than four", and query never uses it: it counts everything, also what is outside of "more than four". Write it into WHERE too, or into HAVING when a number of each one is held against it')
    // one line for each customer, by a number that may be counted and stands in no group: what stands below the card is worked out there too
    const { content: { fields } } = await w.map(w.editor, 'GET', '/entries/object/invoice')
    await w.change('object/invoice', { fields: { ...fields, customer_no: { ...fields['customer_no'], agents_may: ['show', 'join'] } } })
    onTestFinished(() => w.change('object/invoice', { fields }))
    model.reset(first([few('')], [few('')]))
    const card = (await ask('How many of our customers have more than four invoices?')).answer!.card!
    expect([card.value, card.says]).toEqual([String(CUSTOMERS), expect.arrayContaining(['The question says "more than four", and what was counted never names it.'])])
  })

  test('the first place that several share, the fewest without those that have none, and customers counted for their invoices: the model is told each once (#2481)', async () => {
    // each customer has three invoices
    const most = withMap({ query: 'SELECT c.name, count(*) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.name ORDER BY n DESC LIMIT 1', row: 'first', value_column: 'n', label_column: 'name', no_check: 'No other table has it.', period: null })
    model.reset(first([most], [most]))
    const card = (await ask('Who has sent us the most invoices?')).answer!.card!
    expect([model.asked.length, card.says?.filter((one) => one.startsWith('Others have the same value as the last one')).length]).toEqual([2, 1])
    expect(told()).toContain('Others have the same number as the last line of query, and the LIMIT leaves them out')

    const few = withMap({ query: 'SELECT i.customer_no FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY i.customer_no HAVING count(*) < 4', row: 'how_many', unit: 'customers', no_check: 'No other table has it.', period: null })
    model.reset(first([few], [few]))
    const { card: other } = (await ask('How many customers have fewer than four invoices?')).answer!
    expect([model.asked.length, other!.says?.filter((one) => one.startsWith('Those that have none at all')).length]).toEqual([2, 1])
    expect(told()).toContain('Who or what has none at all has no row where query looks')

    const ofItself = withMap({ query: 'SELECT c.customer_no FROM customer c WHERE EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.customer_no) GROUP BY c.customer_no HAVING count(*) < 3', row: 'how_many', unit: 'customers', no_check: 'No other table has it.', period: null })
    model.reset(first([ofItself], [few], [few]))
    expect((await ask('How many customers have fewer than three invoices?')).answer!.card).toMatchObject({ value: other!.value })
    expect(model.asked.flatMap(({ talk }) => talk).join(' ')).toContain('Each line is one row of "customer", so count(*) is 1 in each of them')
  })

  test('one number was asked for and each region has one: the model is told once, and is free to stay with it', async () => {
    const regions = withMap({ query: BY_REGION, row: 'all', no_check: 'There is only one table of them.' })
    model.reset(first([regions], [withMap({ query: 'SELECT turnover FROM invoice' })]))
    expect((await ask('What is our turnover?')).answer!.card).toMatchObject({ kind: 'number', value: ALL })
    expect(told()).toContain('The question asks for one number, and query gives one for each of several lines. Leave out GROUP BY')
    model.reset(first([regions], [regions]))
    expect((await ask('What is our turnover here and there?')).answer!.card).toMatchObject({ kind: 'rows' })
    expect(model.asked).toHaveLength(2)
  })

  test('a number for each of something that the query does not have: the model is told once, and may say that nobody knows it', async () => {
    const regions = withMap({ query: BY_REGION, row: 'all', no_check: 'There is only one table of them.' })
    model.reset(first([regions], [['cannot_answer', { reasons: [{ why: 'meaning', of: 'the person in charge' }] }] as Call]))
    expect((await ask('What is our turnover by the person in charge?')).answer).toMatchObject({ result: 'none', card: null })
    expect(told()).toContain('The question wants a number for each "person in charge", and nothing in query is called so.')
    model.reset(first([regions], [regions]))
    expect((await ask('What is our turnover by part of the country?')).answer!.card).toMatchObject({ kind: 'rows' })
    expect(model.asked).toHaveLength(2)
    model.reset(first([regions]))
    expect((await ask('What is our turnover by the regions?')).answer!.card).toMatchObject({ kind: 'rows' })
    expect(model.asked).toHaveLength(1)
  })

  test('which one it is, is a name: whoever gives only its number hears it once, and else the card says that the rest is missing', async () => {
    const most = withMap({ query: 'SELECT max(turnover) AS most FROM (SELECT c.region, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region) AS them' })
    const named = withMap({ query: 'SELECT c.region, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region ORDER BY turnover DESC', row: 'first', label_column: 'region', value_column: 'turnover' })
    model.reset(first([most], [named]))
    expect((await ask('Which region has the largest turnover?')).answer!.card).toMatchObject({ points: { labels: expect.arrayContaining(['North']) } })
    expect(told()).toContain('The question asks which one it is, and the answer has only the number of it.')
    model.reset(first([most], [most], [most]))
    const { card } = (await ask('Which of our regions has the largest turnover?')).answer!
    expect(card!.says).toContain('The question asks for more than this one number, and the rest is not here.')
  })
  test('what is not paid is more than what is late: whoever takes the number of what is overdue hears it once, and else the card says it', async () => {
    await w.write('number/overdue', { title: 'Amount overdue', object: 'invoice', formula: 'sum(amount) * 1', where: 'no <= 5', unit: 'EUR' })
    await w.approve('number/overdue')
    onTestFinished(async () => { await w.map(w.admin, 'POST', '/entries/number/overdue', { decision: 'stop', revision: (await w.map(w.admin, 'GET', '/entries/number/overdue')).revision, note: 'Only for this test.' }) })
    const [late, all] = [withMap({ query: 'SELECT overdue AS unpaid_amount FROM invoice' }), withMap({ query: 'SELECT turnover FROM invoice' })]
    model.reset(first([late], [all]))
    expect((await ask('How much of our bills is still not paid?')).answer!.card).toMatchObject({ value: ALL })
    expect(told()).toContain('The question asks for all that is not paid, and "Amount overdue" counts only what is late')
    model.reset(first([late], [late]))
    expect((await ask('How much money is outstanding?')).answer!.card!.says).toContain('"Amount overdue" counts only what is late already, and the question asks for all that is not paid.')
    model.reset(first([late]))
    expect((await ask('How much money is overdue?')).answer!.card!.says ?? []).not.toContain('"Amount overdue" counts only what is late already, and the question asks for all that is not paid.')
  })
  test('"in each region" is one number for each of them: whoever gives one of everything hears it once, and else the card says that the rest is missing', async () => {
    const all = withMap({ query: 'SELECT turnover FROM invoice' })
    model.reset(first([all], [withMap({ query: BY_REGION, row: 'all', no_check: 'There is only one table of them.' })]))
    expect((await ask('What is our turnover in each region?')).answer!.card).toMatchObject({ kind: 'rows' })
    expect(told()).toContain('The question wants a number for each "region", and nothing in query is called so.')
    model.reset(first([all], [all]))
    const { card } = (await ask('How high is our turnover in each region?')).answer!
    expect([model.asked.length, card!.value, card!.says]).toEqual([2, ALL, ['The question asks for more than this one number, and the rest is not here.']])
  })

  test('a number of the company with a condition that the question does not say: the model hears it once, and what stays left out stands on the card', async () => {
    const all = withMap({ query: 'SELECT turnover FROM invoice' })
    const some = (sign: string) => withMap({ query: `SELECT turnover FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no WHERE customer.region ${sign} 'North'`, no_check: 'One way.' })
    model.reset(first([some('<>')], [all]))
    const right = (await ask('What is our turnover?')).answer!.card!
    expect([right.value, right.says ?? []]).toEqual([ALL, []])
    expect(told()).toContain("query leaves out what has 'North' as region of customer, and the question does not say so. It takes a number of the company, and that says itself which rows count.")
    model.reset(first([some('<>')], [some('<>')]))
    const kept = (await ask('How high is our turnover?')).answer!.card!
    expect([model.asked.length, kept.says]).toEqual([2, ['What has "North" as "region" of "Customer" does not count here, and the question does not say so.']])
    // whoever counts by hand hears nothing of it, and the card says it all the same
    model.reset(first([withMap({ query: "SELECT count(*) AS invoices FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no WHERE customer.region <> 'North'", no_check: 'One way.', unit: 'invoices' })]))
    const byHand = (await ask('How many invoices did we write?')).answer!.card!
    expect([model.asked.length, byHand.says]).toEqual([1, ['What has "North" as "region" of "Customer" does not count here.']])
    // and nothing where some of the North do count
    model.reset(first([withMap({ query: "SELECT count(*) AS invoices FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no WHERE (customer.region <> 'North' OR invoice.no < 100)", no_check: 'One way.', unit: 'invoices' })]))
    expect((await ask('How many invoices did we send?')).answer!.card!.says ?? []).toEqual([])
    // in another language the question can have said so, and then only the model knows
    model.reset(first([some('<>')], [some('<>')]))
    expect((await ask('Wie hoch ist unser Umsatz ohne den Norden?')).answer!.card!.says ?? []).toEqual([])
    for (const sign of ['<>', '=']) {
      model.reset(first([some(sign)]))
      const { card } = (await ask(`What is our turnover ${sign === '=' ? 'in' : 'without'} the North?`)).answer!
      expect([sign, model.asked.length, card!.says ?? []]).toEqual([sign, 1, []])
    }
  })

  test('what a model counted in one way alone is asked about once more, and in its last round it is given as what it is', async () => {
    const alone = withMap({ query: 'SELECT count(*) AS n FROM invoice', no_check: null })
    model.reset(first([alone], [withMap({ query: 'SELECT count(*) AS n FROM invoice', no_check: 'No other table has them.' })]))
    expect((await ask('How many invoices are there?')).answer!.card).toMatchObject({ value: String(INVOICES.length), check: { state: 'none' } })
    expect(told()).toContain('you count by yourself')
    // it never says why, and is not asked a third time: a right number is worth more than none
    model.reset(first(...Array.from({ length: 9 }, () => [alone])))
    const last = await ask('How many invoices did we ever write?')
    expect(model.asked).toHaveLength(2)
    expect(last.answer!.card).toMatchObject({ value: String(INVOICES.length), check: { state: 'none' } })
  })

  describe('the same count once more', () => {
    const own = "SELECT sum(i.amount) AS total FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'"
    const second = `${own} AND i.customer_no IS NOT NULL`
    const alone = withMap({ query: own, unit: 'EUR', no_check: null })
    const asOnceMore = withMap({ query: own, unit: 'EUR', check_query: second, checked_how: 'Only those with a customer.', no_check: null })
    /** What was asked with the names of the map, and how often the sources were asked for it. */
    const sent = async () => ({
      across: ((await w.sql`select question from data_questions_across order by asked_at, id`) as unknown as Array<{ question: string }>).map(({ question }) => question),
      parts: ((await w.sql`select count(*)::int as n from data_questions`) as unknown as [{ n: number }])[0].n,
    })

    test('with a second way beside it: the sources are asked for the second way alone, and the card names the answer that was there', async () => {
      model.reset(first([alone], [asOnceMore]))
      const got = await ask('What did customers in the North bring us?')
      expect(model.asked).toHaveLength(2)
      expect(got.answer!.card).toMatchObject({ value: turnoverOf('North'), check: { state: 'same' } })
      expect((await sent()).across).toEqual([own, second])
    })
    test('word for word: nothing more goes to the sources, and a question of somebody else asks them anew', async () => {
      model.reset(first([withMap({ query: own, unit: 'EUR', no_check: 'No other table has it.' })]))
      expect((await ask('What did customers in the North bring us?')).answer!.card).toMatchObject({ value: turnoverOf('North') })
      const once = await sent()
      await w.sql`delete from data_questions_across`
      await w.sql`delete from data_questions`
      model.reset(first([alone], [alone]))
      expect((await ask('What did customers in the North bring in?')).answer!.card).toMatchObject({ value: turnoverOf('North') })
      expect(await sent()).toEqual(once)
      model.reset(first([alone], [alone]))
      expect((await ask('What did customers in the North bring in?', { who: w.admin })).answer!.card).toMatchObject({ value: turnoverOf('North') })
      expect((await sent()).parts).toBe(once.parts * 2)
    })
    test('after a look at the same rows: they are counted out of that look', async () => {
      model.reset(first([['look_with_map', { title: 'The North', query: own }] as Call], [asOnceMore]))
      expect((await ask('What did customers in the North bring us?')).answer!.card).toMatchObject({ value: turnoverOf('North') })
      expect((await sent()).across).toEqual([own, second])
    })
    test('when a source was closed for them in between: no number, and no word of the one that was there', async () => {
      model.reset(async (got, n) => {
        if (n === 2) await w.set(w.erp, { audience: { of: 'people', people: [w.admin.userId] } })
        return first([alone], [alone])(got, n)
      })
      const closed = await ask('What did customers in the North bring us?')
      expect(model.asked.length).toBeGreaterThan(1)
      expect(closed.answer?.card ?? null).toBeNull()
      expect(JSON.stringify(closed.lines)).not.toContain(turnoverOf('North'))
    })
    test('when the map says something else since: the sources are asked anew, by what counts now', async () => {
      const { content } = await w.map(w.admin, 'GET', '/entries/object/invoice')
      const without = { ...content.fields, amount: { ...content.fields.amount, description: 'Without tax, as it was decided a moment ago.' } }
      try {
        model.reset(async (got, n) => {
          if (n === 2) await w.change('object/invoice', { fields: without })
          return first([alone], [alone])(got, n)
        })
        expect((await ask('What did customers in the North bring us?')).answer!.card).toMatchObject({ value: turnoverOf('North') })
        expect((await sent()).across).toEqual([own, own])
      } finally {
        await w.change('object/invoice', { fields: content.fields })
      }
    })
  })

  test('a sum of its own, where the number of the company leaves rows out: said once, and not when both count the same', async () => {
    const [mine, theirs] = [withMap({ query: 'SELECT sum(amount) AS total FROM invoice', no_check: 'One way.' }), withMap({ query: 'SELECT turnover FROM invoice' })]
    model.reset(first([mine]))
    expect((await ask('What did we send bills for?')).answer!.card).toMatchObject({ value: ALL })
    expect(model.asked).toHaveLength(1)
    await w.change('number/turnover', { where: `customer_no != '${debtorNo(1)}'` })
    try {
      const without = euros(INVOICES.filter(({ customer }) => customer !== 1).reduce((sum, { cents }) => sum + cents, 0))
      expect(without).not.toBe(ALL)
      model.reset(first([mine], [theirs]))
      expect((await ask('What did we send bills for, all in all?')).answer!.card).toMatchObject({ value: without, checkedNumber: 'turnover' })
      expect(told()).toContain('The company has a number of its own for this: turnover (Turnover). It counts only rows with customer_no != ')
      expect(told()).toContain('Take it in query in place of your own, and it needs no second way.')
      model.reset(first([mine], [mine]))
      expect((await ask('What did we send bills for, whoever it was?')).answer!.card).toMatchObject({ value: ALL })
    } finally {
      await w.change('number/turnover', { where: undefined })
    }
  })
  test('a question that calls a number of the company by its name, and a model that works it out in its own way: said once, and the card has the number that was approved', async () => {
    const counting = INVOICES.filter(({ customer }) => customer !== 1)
    const average = (of: typeof INVOICES): string => String(Math.round(of.reduce((sum, { cents }) => sum + cents, 0) / of.length) / 100)
    expect(average(counting)).not.toBe(average(INVOICES))
    await w.write('number/average-bill', { title: 'Average bill', description: 'What one bill is about.', object: 'invoice', formula: 'sum(amount) / count(not is_missing(no))', where: `customer_no != '${debtorNo(1)}'`, unit: 'EUR', day: 'sent_on' })
    await w.approve('number/average-bill')
    onTestFinished(async () => { await w.map(w.admin, 'POST', '/entries/number/average-bill', { decision: 'stop', revision: (await w.map(w.admin, 'GET', '/entries/number/average-bill')).revision, note: 'Made up' }) })
    const [mine, theirs] = [withMap({ query: 'SELECT avg(amount) AS bill FROM invoice', no_check: 'One way.' }), withMap({ query: 'SELECT average_bill FROM invoice' })]
    const valueOf = (card: { value?: string | null } | null | undefined): number => Math.round(Number(card?.value) * 100) / 100
    model.reset(first([mine], [theirs]))
    const { answer } = await ask('What is our average bill?')
    expect(answer!.card).toMatchObject({ checkedNumber: 'average-bill' })
    expect([model.asked.length, valueOf(answer!.card)]).toEqual([2, Number(average(counting))])
    expect(told()).toContain('The question says "Average bill", and the company has a number of this name: average_bill (in EUR): Average bill. What one bill is about.')
    // it stays with its own way, and is not told again
    model.reset(first([mine], [mine]))
    expect(valueOf((await ask('What is our average bill, all in all?')).answer!.card)).toBe(Number(average(INVOICES)))
    expect(model.asked).toHaveLength(2)
    // whoever asks for something else is told nothing
    model.reset(first([mine]))
    await ask('What is a bill worth?')
    expect(model.asked).toHaveLength(1)
  })
  test('whose first invoice is of these months: the first and the last day of many rows choose, over both databases', async () => {
    const months = new Map<number, number>()
    for (const { customer, no } of INVOICES) months.set(customer, Math.min(months.get(customer) ?? 13, 1 + (no % 12)))
    const right = String([...months.values()].filter((month) => month >= 3).length)
    expect(Number(right)).toBeGreaterThan(0)
    const query = "SELECT c.account_no FROM customer c JOIN invoice i ON i.customer_no = c.customer_no GROUP BY c.account_no HAVING min(i.sent_on) >= '2026-03-01'"
    const by = (made: string) => withMap({ query: made, row: 'how_many', unit: 'customers', no_check: 'One way.' })
    // the same in words that the map knows already
    const without = "SELECT count(*) AS n FROM customer c WHERE EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.customer_no) AND NOT EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.customer_no AND i.sent_on < '2026-03-01')"
    for (const made of [query, query.replace("min(i.sent_on) >= '2026-03-01'", "during(min(i.sent_on), '2026-03 to 2026-12')"), without]) {
      model.reset(first([by(made)]))
      expect([made, (await ask(`How many customers got their first invoice after February, counted ${made.length}?`)).answer!.card?.value]).toEqual([made, right])
    }
    // the invoices of these months alone: the first of them is always of these months
    model.reset(first([by(query.replace(' GROUP BY', " WHERE during(i.sent_on, '2026-03 to 2026-12') GROUP BY"))], [by(query)]))
    expect((await ask('How many customers got their first invoice after February, and not only one?')).answer!.card).toMatchObject({ value: right })
    expect(told()).toContain('min(i.sent_on) looks only at the rows that WHERE leaves, and WHERE chooses these days already')
  })
  test('a second way that is not understood does not take the number away: the model hears what is wrong with it, and then it is left out', async () => {
    const wrong = (check_query: string) => withMap({ query: 'SELECT count(*) AS n FROM invoice', check_query, checked_how: 'By the customers.', no_check: null })
    // another number would be counted in the second round if the query itself were to blame
    model.reset(first([wrong('SELECT sum(invoices_of_customer) AS n FROM customer')], [wrong('SELECT sum(number_of_invoices) AS n FROM customer')]))
    const question = 'How many invoices are there, counted twice?'
    expect((await ask(question)).answer!.card).toMatchObject({ value: String(INVOICES.length), check: { state: 'none' } })
    expect(model.asked).toHaveLength(2)
    expect(told()).toContain('query was understood, and nothing has to be changed in it. What is wrong stands in check_query: ')
    expect(told()).toContain('invoices_of_customer')
    // counted again without a model, and without what was wrong
    model.reset()
    expect((await ask(question)).answer).toMatchObject({ isAgain: true, card: { value: String(INVOICES.length), check: { state: 'none' } } })
    // as many rows as it lets through itself say nothing either
    const cut = withMap({ query: 'SELECT i.customer_no FROM invoice i GROUP BY i.customer_no', row: 'how_many', check_query: 'SELECT c.name FROM customer c LIMIT 2', checked_how: 'By their names.', no_check: null })
    model.reset(first([cut], [cut]))
    expect((await ask('How many customers got an invoice, in two ways?')).answer!.card).toMatchObject({ value: String(new Set(INVOICES.map(({ customer }) => customer)).size), check: { state: 'none' } })
    expect(told()).toContain('how many come back says nothing')
  })
  test('what was counted and only asked about is not lost when the rounds end in a mistake', async () => {
    const fine = withMap({ query: 'SELECT count(*) AS n FROM invoice', no_check: null })
    const broken = withMap({ query: 'SELECT count(*) AS n FROM invoices_of_yesterday', no_check: 'One way.' })
    model.reset(first([fine], ...Array.from({ length: 8 }, () => [broken])))
    expect((await ask('How many invoices, with a mistake at the end?')).answer!.card).toMatchObject({ value: String(INVOICES.length), check: { state: 'none' } })
    expect(model.asked).toHaveLength(9)
    // nothing was counted in this one, and in the next two ways differ
    model.reset(first(...Array.from({ length: 9 }, () => [broken])))
    expect((await ask('How many invoices, and only mistakes?')).error).toBe('steps')
    const differs = withMap({ query: 'SELECT count(*) AS n FROM invoice', check_query: 'SELECT count(*) AS n FROM complaint', checked_how: 'Others.', no_check: null })
    model.reset(first([fine], ...Array.from({ length: 8 }, () => [differs])))
    expect((await ask('How many invoices, asked about and then in two ways?')).answer).toMatchObject({ result: 'none', card: null })
  })
  test('two ways that differ stay two: the same wrong number twice is never given as one way', async () => {
    const differs = withMap({ query: 'SELECT count(*) AS n FROM invoice', check_query: 'SELECT count(*) AS n FROM complaint', checked_how: 'Others.', no_check: null })
    model.reset(first(...Array.from({ length: 9 }, () => [differs])))
    expect((await ask('How many invoices, and the two ways differ?')).answer!.result).not.toBe('card')
  })
  test('the same query as its own second way, with the word that there is none: it is counted in one way, and nobody is asked twice', async () => {
    const query = 'SELECT count(*) AS n FROM invoice'
    model.reset(first([withMap({ query, check_query: 'select count(*)  as n from invoice;', checked_how: 'The same.', no_check: 'No other table has them.' })]))
    expect((await ask('How many invoices, with one table for them?')).answer!.card).toMatchObject({ value: String(INVOICES.length), check: { state: 'none' } })
    expect(model.asked).toHaveLength(1)
  })
  test('the time on the card is that of the days which the program took', async () => {
    const day = Date.parse('2026-12-15T12:00:00Z')
    const before = w.x.w.clock.now
    w.x.w.clock.now = day
    try {
      const query = "SELECT turnover FROM invoice WHERE during('last month')"
      model.reset(first([withMap({ query, period: 'November 2026' })]))
      const right = await ask('Turnover last month')
      expect(right.answer!.card).toMatchObject({ value: expect.any(String), period: 'November 2026' })
      model.reset(first([withMap({ query, period: 'May 2019' })]))
      expect((await ask('Turnover of last month')).answer!.card).toMatchObject({ period: null })
      // the same words one month later: other days, and nothing is said of those of before
      w.x.w.clock.now = day + 31 * 86_400_000
      const later = await ask('Turnover last month')
      expect(later.answer).toMatchObject({ isAgain: true, card: { period: null } })
    } finally {
      w.x.w.clock.now = before
    }
  })
})

describe('a model that gives up before it has tried', () => {
  const cannot = (...whys: string[]): Call => ['cannot_answer', { reasons: whys.map((why) => ({ why, of: null })), closest: [] }] as Call
  test('hears once what can be counted all the same, and is taken at its word the second time', async () => {
    for (const [why, says] of [['list', 'The first few by a number are no list'], ['missing', 'You have not tried to count it yet. What is asked for needs no number of its own']] as const) {
      model.reset(first([cannot(why)], [withMap()]))
      expect((await ask(`${QUESTION} ${why}`)).answer!.card).toMatchObject({ kind: 'number' })
      expect(told()).toContain(says)
      if (why === 'missing') expect(told()).toContain('a number near it, with that part left out, is a wrong one')
      model.reset(first([cannot(why)], [cannot(why)]))
      expect((await ask(`${QUESTION} Or not, ${why}`)).answer).toMatchObject({ result: 'none', reasons: [{ why }] })
      expect(model.asked).toHaveLength(2)
    }
  })
  test('hears that the map has the words which it says nobody explained, and not for words that the map does not have', async () => {
    const unknown = (of: string): Call => ['cannot_answer', { reasons: [{ why: 'list', of: null }, { why: 'meaning', of }], closest: [] }] as Call
    model.reset(first([unknown('turnover')], [withMap()]))
    expect((await ask('What did the customers with the largest turnover and an open complaint buy?')).answer!.card).toMatchObject({ kind: 'number' })
    expect(told()).toContain('The map says what "turnover" is: turnover (Turnover). Go by it.')
    model.reset(first([unknown('loyal customers')]))
    expect((await ask('What did our loyal customers buy?')).answer).toMatchObject({ result: 'none', reasons: [{ why: 'list' }, { why: 'meaning', of: 'loyal customers' }] })
    expect(model.asked).toHaveLength(1)
  })
  test('a question that names a table of the map is about what stands there, and a greeting is not', async () => {
    model.reset(first([cannot('other')], [withMap()]))
    expect((await ask('How much did customers with an open complaint pay?')).answer!.card).toMatchObject({ kind: 'number' })
    expect(told()).toMatch(/The question names what stands in the sources: (customer|complaint) is in the map/)
    for (const [question, rounds] of [['Write a poem about our customers', 2], ['Hello', 1]] as const) {
      model.reset(first([cannot('other')], [cannot('other')]))
      expect((await ask(question)).answer).toMatchObject({ result: 'none', reasons: [{ why: 'other' }], closest: [] })
      expect(model.asked).toHaveLength(rounds)
    }
  })
  test('hears once that the query never looks at what the question chooses', async () => {
    const withoutThem = withMap({ query: 'SELECT turnover FROM invoice i JOIN debtor d ON d.customer_no = i.customer_no' })
    const question = 'What is the turnover with complaints that are open?'
    model.reset(first([withoutThem], [withMap()]))
    expect((await ask(question)).answer!.card).toMatchObject({ kind: 'number', value: openTurnover() })
    expect(told()).toContain('The question chooses complaints, and query never looks at them')
    expect(told()).toContain('Write FROM complaint')
    // who stays with it is taken at its word
    model.reset(first([withoutThem], [withoutThem]))
    expect((await ask(`${question} Or not?`)).answer!.card).toMatchObject({ kind: 'number', value: ALL })
    // a debtor is a customer: one of the tables that the thing brings together
    model.reset(first([withoutThem]))
    expect((await ask('What is the turnover with customers that we have?')).answer!.card).toMatchObject({ kind: 'number', value: ALL })
    expect(model.asked).toHaveLength(1)
  })
  test('hears once that the query never looks at something that the question names, and not when it does, or when the number does', async () => {
    const all = withMap({ query: 'SELECT count(DISTINCT c.account_no) AS n FROM customer c', no_check: 'One way.', unit: 'customers' })
    const those = withMap({ query: 'SELECT count(DISTINCT c.account_no) AS n FROM customer c WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no)', no_check: 'One way.', unit: 'customers' })
    model.reset(first([all], [those]))
    expect((await ask('How many customers did ever send a complaint?')).answer!.card).toMatchObject({ value: String(new Set(COMPLAINTS.map(({ customer }) => customer)).size) })
    expect(told()).toContain('The question says "complaint", and query never looks at complaint. When only those with or without one count')
    // who stays with it is taken at its word, and is not told twice
    model.reset(first([all], [all]))
    expect((await ask('How many customers do we have, complaint or not?')).answer!.result).toBe('card')
    model.reset(first([those]))
    expect((await ask('And how many customers have a complaint today?')).answer!.result).toBe('card')
    expect(model.asked).toHaveLength(1)
  })
  test('hears once that nothing says which invoice belongs to which complaint, and that it counts all invoices of customers with one', async () => {
    const theirs = withMap({ query: 'SELECT 100 * count(DISTINCT i.no) FILTER (WHERE i.amount > 0) / count(DISTINCT i.no) AS share FROM customer c JOIN invoice i ON i.customer_no = c.customer_no WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no)', no_check: 'One way.', unit: '%' })
    model.reset(first([theirs], [cannot('missing')]))
    expect((await ask('Which share of each invoice came out of a complaint?')).answer).toMatchObject({ result: 'none', reasons: [{ why: 'missing' }] })
    expect(told()).toContain('No link of the map says which complaint belongs to which invoice. Both belong to customer, so query takes every invoice of each customer that has any complaint.')
    // who stays with it is taken at its word, and a question that names the customers hears nothing
    model.reset(first([theirs], [theirs]))
    expect((await ask('Which share of each invoice came out of a complaint, or of a call?')).answer).toMatchObject({ result: 'card' })
    model.reset(first([theirs]))
    expect((await ask('Which share of each invoice is of customers with a complaint?')).answer).toMatchObject({ result: 'card' })
    expect(model.asked).toHaveLength(1)
  })
  test('hears once that the rows of all years choose, where the question names a time for the number and another one for whom it is of', async () => {
    const theirs = (inside: string) => withMap({ query: `SELECT sum(i.amount) AS total FROM customer c JOIN invoice i ON i.customer_no = c.customer_no WHERE during(i.sent_on, '2026-03') AND EXISTS (SELECT 1 FROM invoice j WHERE j.customer_no = c.customer_no${inside})`, no_check: 'One way.' })
    model.reset(first([theirs('')], [theirs(" AND during(j.sent_on, '2026-02')")]))
    expect((await ask('What did we bill in March 2026 to customers who got an invoice in February 2026?')).answer).toMatchObject({ result: 'card' })
    expect(told()).toContain('The question names more than one time, and invoice is looked at inside of EXISTS without any: it takes the rows of all years.')
    // who stays with it is taken at its word, and where one time is named nothing is said
    model.reset(first([theirs('')], [theirs('')]))
    expect((await ask('What did we bill in March 2026 to customers who got an invoice in any of the months of 2026?')).answer).toMatchObject({ result: 'card' })
    model.reset(first([theirs('')]))
    expect((await ask('What did we bill in March 2026 to customers who ever got an invoice?')).answer).toMatchObject({ result: 'card' })
    expect(model.asked).toHaveLength(1)
  })
  test('hears once that JOIN counts the same, where most of the customers inside of EXISTS are not known to the source of the invoices', async () => {
    const [query, joined] = ['SELECT count(*) AS n FROM invoice i WHERE EXISTS (SELECT 1 FROM customer c WHERE c.customer_no = i.customer_no AND c.region = \'North\')', "SELECT count(*) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'"]
    const [theirs, right] = [query, joined].map((one) => withMap({ query: one, no_check: 'One way.', unit: 'invoices' }))
    // a hundred more customers of the North without any invoice, and an invoice each for as many others whom the CRM does not know
    const [north, strange] = ['from generate_series(600001, 600100) n', 'from generate_series(700001, 700100) n']
    await w.crmShop.admin.query(`insert into sales.accounts (account_no, name, region, email) select 'C-' || n, 'Made up ' || n, 'North', n || '@buyers.test' ${north}`)
    await w.erpShop.admin.query(`insert into sales.invoices (no, customer_no, amount, sent_on) select n, lpad(n::text, 10, '0'), 10, '2026-03-15' ${strange}`)
    onTestFinished(async () => {
      await w.crmShop.admin.query("delete from sales.accounts where account_no = any(select 'C-' || n from generate_series(600001, 600100) n)")
      await w.erpShop.admin.query('delete from sales.invoices where no > 700000')
    })
    model.reset(first([theirs!], [right!]))
    expect((await ask('How many invoices are of customers of the North?')).answer!.card).toMatchObject({ value: String(INVOICES.filter(({ customer }) => regionOf(customer) === 'North').length) })
    expect(told()).toContain('Each row of invoice belongs to one customer. So leave EXISTS out, JOIN customer ON the link')
    // who stays with it has no number, and the person reads why
    model.reset(first([theirs!], [theirs!]))
    expect((await ask('How many invoices do customers of the North have?')).answer).toMatchObject({ result: 'no', no: { why: 'stopped', message: expect.stringContaining('would be missing, which is more than the 20% that the company map allows') } })
  })
  test('hears once what the question says in digits and the query does not, and not when it stands there', async () => {
    const [all, one] = ['', ` WHERE c.account_no = '${accountNo(20)}'`].map((where) => withMap({ query: `SELECT turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no${where}` }))
    const ofOne = euros(INVOICES.filter(({ customer }) => customer === 20).reduce((sum, { cents }) => sum + cents, 0))
    model.reset(first([all!], [one!]))
    const named = (await ask('What is the turnover of C-20?')).answer!.card!
    expect([named.value, named.says ?? []]).toEqual([ofOne, []])
    expect(told()).toContain('The question says "C-20", and query never uses it: it counts everything, also what is outside of "C-20". Write it into WHERE too, as a value of the column that has it.')
    model.reset(first([one!]))
    expect((await ask('Turnover of customer C-20, please')).answer!.card).toMatchObject({ value: ofOne })
    expect(model.asked).toHaveLength(1)
    // who stays with it is not told twice, and the card says it: the number can be the one of everything
    model.reset(first([all!], [all!]))
    const stays = (await ask('What is the turnover of complaints that came within 14 days?')).answer!.card!
    expect(stays).toMatchObject({ value: ALL })
    expect(stays.says![0]).toBe('The question says "14 days", and what was counted never names it.')
    expect(told()).toContain('The question says "14 days", and query never uses it: it counts everything, also what is outside of "14 days". Write it into WHERE too: between two days of a row it is days_between(first_day, last_day) <= 14, and up to today during(\'last 14 days\'). When query has it in other words')
    model.reset(first([all!], [all!]))
    expect((await ask('What is the turnover of customers with more than 20 percent off?')).answer!.card!.says![0]).toBe('The question says "20 percent", and what was counted never names it.')
    expect(told()).toContain('The question says "20 percent", and query never uses it')
    expect(told()).toContain('A number in % is 78 there, and not 0.78')
    // the same words again cost no model, and the card still says it
    model.reset()
    expect((await ask('What is the turnover of complaints that came within 14 days?')).answer).toMatchObject({ isAgain: true, card: { value: ALL, says: [stays.says![0]] } })
    expect(model.asked).toHaveLength(0)
  })
  test('hears once of a country that the query leaves out, and of one that nobody has named', async () => {
    const { content } = await w.map(w.editor, 'GET', '/entries/object/account')
    await w.change('object/account', { fields: { ...content.fields, land: { type: 'string', title: 'Country', description: 'Where they are.', agents_may: ['show', 'group'] } } })
    try {
      const of = (where: string) => withMap({ query: `SELECT turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no${where}` })
      const inPoland = euros(INVOICES.filter(({ customer }) => customer <= 7).reduce((sum, { cents }) => sum + cents, 0))
      model.reset(first([of(" WHERE c.region = 'North'")], [of(" WHERE c.land = 'PL'")]))
      const { id, answer } = await ask('hey what did we sell in poland??')
      expect(answer!.card).toMatchObject({ value: inPoland })
      expect(told()).toContain('The question says "Poland", and query never uses it: it counts everything, also what is outside of "Poland". Write it into WHERE too, such as country = \'PL\' or as the source writes it, and count Poland alone. The column stands in the table, or in one that it leads to. A region or an office that only lies near it is not the same.')
      // the question before has it, so this one has it too, and nobody is asked. Germany was never spoken of
      model.reset(first([of(" WHERE c.land = 'PL' AND during(i.sent_on, '2026')")]))
      expect((await ask('only what we sent in 2026', { follows: id })).answer!.card).toMatchObject({ value: inPoland })
      expect(model.asked).toHaveLength(1)
      // the second one is the query of the question before, so it is told of that too, and then it is taken at its word
      model.reset(first([of(" WHERE c.land = 'DE'")], [of(" WHERE c.land = 'PL'")], [of(" WHERE c.land = 'PL'")]))
      expect((await ask('and all in all?', { follows: id })).answer!.card).toMatchObject({ value: inPoland })
      expect(told()).toContain('query takes only Germany, and neither the question nor one before it names this country. Take the one that is meant, or none.')
      model.reset(first([of(" WHERE c.land = 'DE'")]))
      expect((await ask('What did our German customers buy?')).answer!.result).toBe('card')
      expect(model.asked).toHaveLength(1)
      // it is no question which country is meant, where the map has the country of each customer
      const back: Call = ['ask_back', { question: 'Poland is none of our regions. Which one do you mean?', options: ['The North', 'The South'] }]
      const missing: Call = ['cannot_answer', { reasons: [{ why: 'missing', of: 'poland' }], closest: [] }]
      for (const gaveUp of [back, missing]) {
        model.reset(first([gaveUp], [of(" WHERE c.land = 'PL'")]))
        expect((await ask('sales poland')).answer!.card).toMatchObject({ value: inPoland })
        expect(told()).toContain("Poland is a country, and the map says in which country each customer is: customer.land. So what is meant is clear. Count it with customer.land = 'PL', or as the source writes it, and JOIN customer where the number stands in another table.")
        await w.sql`delete from company_map_asked`
      }
      model.reset(first([back], [back]))
      expect((await ask('sales poland')).answer!.result).toBe('which')
    } finally {
      await w.change('object/account', { fields: content.fields })
    }
  })
  test('hears once of a month that the query does not count', async () => {
    const of = (where = '') => withMap({ query: `SELECT turnover FROM invoice${where}` })
    const inDecember = euros(INVOICES.filter(({ no }) => no % 12 === 11).reduce((sum, { cents }) => sum + cents, 0))
    model.reset(first([of()], [of(" WHERE during('2026-12')")]))
    expect((await ask('turnover dec')).answer!.card).toMatchObject({ value: inDecember })
    expect(told()).toContain('The question says "dec", and query never uses it: it counts everything, also what is outside of "dec". Write it into WHERE too, such as during(\'2026-12\') for a month and during(\'2026-Q4\') for a quarter. When the question names no year, take the last one of them that there was.')
    model.reset(first([of(" WHERE during('2026-11')")], [of(" WHERE during('2026-12')")]))
    expect((await ask('What was our turnover in December, all in all?')).answer!.card).toMatchObject({ value: inDecember })
    model.reset(first([of(" WHERE during('2026-Q4')")]))
    expect((await ask('Turnover from October to December')).answer!.result).toBe('card')
    expect(model.asked).toHaveLength(1)
  })
  test('hears once that it counts another number of the company than the question asks for', async () => {
    await w.write('number/credit', { title: 'Credit', object: 'debtor', formula: 'sum(limit)', unit: 'EUR' })
    await w.approve('number/credit')
    const [turnover, credit] = [withMap({ query: 'SELECT turnover FROM invoice' }), withMap({ query: 'SELECT credit FROM debtor' })]
    model.reset(first([turnover], [credit]))
    const right = (await ask('What is the credit that we give?')).answer!.card!
    expect(right.value).not.toBe(ALL)
    expect(told()).toContain('The question asks for "Credit", and query has turnover in its place: that is another number, and it would be read as Credit. Count credit. When it cannot be counted in this way, end with cannot_answer, missing.')
    // who stays with it is taken at its word, and where the query has the number nobody is asked
    model.reset(first([turnover], [turnover]))
    expect((await ask('Is there any credit?')).answer!.card).toMatchObject({ value: ALL })
    model.reset(first([credit]))
    expect((await ask('How high is the credit of everybody?')).answer!.card).toMatchObject({ value: right.value })
    expect(model.asked).toHaveLength(1)
    // one under the name of another is never shown
    model.reset(first([withMap({ query: 'SELECT turnover AS credit FROM invoice' })], [credit]))
    expect((await ask('Credit, please')).answer!.card).toMatchObject({ value: right.value })
    expect(told()).toContain('"credit" is the name of another number of the company, and this column shows turnover.')
  })
  test('hears once that a share is no answer to how many, and stays free to keep it', async () => {
    const share = withMap({ query: "SELECT 100 * count(*) FILTER (WHERE during('2026-01')) / count(*) AS share FROM invoice", no_check: 'One way.' })
    model.reset(first([share], [withMap({ query: "SELECT count(*) AS n FROM invoice WHERE during('2026-01')", no_check: 'One way.' })]))
    expect((await ask('How many of them came in January?')).answer!.card).toMatchObject({ value: String(INVOICES.filter(({ no }) => no % 12 === 0).length) })
    expect(told()).toContain('The question asks how many or how much, and query gives a part of a hundred. Count them themselves, with the same conditions in WHERE.')
    model.reset(first([share]))
    expect(Number((await ask('What share of them came in January?')).answer!.card!.value)).toBeCloseTo(100 / 12, 1)
    expect(model.asked).toHaveLength(1)
    // "how many" stands in these too, and a part of a hundred is what they ask for
    for (const question of ['How many of a hundred bills came in January?', 'Wie viele von hundert Rechnungen kamen im Januar?', '100件の請求書のうち、1月に届いたのは何件ですか？', 'How much of our business came in January?']) {
      model.reset(first([share]))
      expect(Number((await ask(question)).answer!.card!.value), question).toBeCloseTo(100 / 12, 1)
      expect(model.asked, question).toHaveLength(1)
    }
    model.reset(first([withMap({ query: "SELECT count(*) AS n FROM invoice WHERE during('2026-01')", no_check: 'One way.' })], [share]))
    expect(Number((await ask('How many of a hundred bills came in January 2026?')).answer!.card!.value)).toBeCloseTo(100 / 12, 1)
    expect(told()).toContain('The question asks for a share or a change in percent')
    // "/ 100" makes an amount of a share again
    model.reset(first([withMap({ query: "SELECT 12 * count(*) FILTER (WHERE during('2026-01')) / 100 AS n FROM invoice", no_check: 'One way.' })], [share]))
    await ask('How many of every hundred bills came in January 2026?')
    expect(told()).toContain('The question asks for a share or a change in percent')
  })
  test('hears once that one of two numbers is no answer to which one is more', async () => {
    const both = withMap({ query: 'SELECT turnover, count(*) AS bills FROM invoice', value_column: 'turnover' })
    model.reset(first([both], [withMap({ query: "SELECT turnover - turnover FILTER (WHERE during('2026-01')) AS rest FROM invoice" })]))
    const inJanuary = INVOICES.filter(({ no }) => no % 12 === 0).reduce((sum, { cents }) => sum + cents, 0)
    expect((await ask('Is our turnover more than that of January?')).answer!.card!.value).toBe(euros(INVOICES.reduce((sum, { cents }) => sum + cents, 0) - inJanuary))
    expect(told()).toContain('The question holds one number against another, and the card would show one alone, without bills. Let one number answer it')
    model.reset(first([both]))
    expect((await ask('What is our turnover with all these bills?')).answer!.card).toMatchObject({ value: ALL })
    expect(model.asked).toHaveLength(1)
  })
  test('hears once that two months together are no answer to which one is more', async () => {
    const together = withMap({ query: "SELECT turnover FILTER (WHERE during('2026-01', '2026-02')) AS turnover FROM invoice" })
    const between = withMap({ query: "SELECT turnover FILTER (WHERE during('2026-02')) - turnover FILTER (WHERE during('2026-01')) AS more FROM invoice" })
    const inMonth = (month: number) => INVOICES.filter(({ no }) => no % 12 === month - 1).reduce((sum, { cents }) => sum + cents, 0)
    model.reset(first([together], [between]))
    expect((await ask('Did we sell more in February 2026 than in January 2026?')).answer!.card!.value).toBe(euros(inMonth(2) - inMonth(1)))
    expect(told()).toContain('The question holds two times against each other, and the card would show one number alone.')
    // what lies between them is right at once, and so is the number of one time
    model.reset(first([between]))
    expect((await ask('Was the turnover of February 2026 better than that of January 2026?')).answer!.card).not.toBeNull()
    expect(model.asked).toHaveLength(1)
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-01')" })]))
    expect((await ask('Did we sell more than usual in January 2026?')).answer!.card!.value).toBe(euros(inMonth(1)))
    expect(model.asked).toHaveLength(1)
  })
  test('hears once that the number of the month is not what was sold in it', async () => {
    const query = 'SELECT month(sent_on) AS of_month, turnover FROM invoice GROUP BY month(sent_on) ORDER BY turnover DESC LIMIT 1'
    const [wrong, right] = [withMap({ query, value_column: 'of_month', label_column: 'of_month', unit: 'month' }), withMap({ query, value_column: 'turnover', label_column: 'of_month' })]
    model.reset(first([wrong], [right]))
    const { card } = (await ask('In which month of the year do we usually sell the most?')).answer!
    expect([card!.unit, told().includes('value_column names "of month", and that says which line it is: query groups by it. Name "Turnover" there, and "of month" in label_column.')]).toEqual(['EUR', true])
  })
  test('hears once that its number is of complaints, where it says itself that customers are counted', async () => {
    await w.write('number/received', { title: 'Received', object: 'complaint', formula: 'count()', unit: 'complaints' })
    await w.approve('number/received')
    onTestFinished(async () => { await w.map(w.admin, 'POST', '/entries/number/received', { decision: 'stop', revision: (await w.map(w.admin, 'GET', '/entries/number/received')).revision, note: 'Made up' }) })
    const complaints = withMap({ query: 'SELECT received FROM complaint', unit: 'customers' })
    const customers = withMap({ query: 'SELECT count(*) AS n FROM customer c WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no)', no_check: 'One way.', unit: 'customers' })
    model.reset(first([complaints], [customers]))
    expect((await ask('How many customers sent a complaint?')).answer!.card).toMatchObject({ value: String(new Set(COMPLAINTS.map(({ customer }) => customer)).size), unit: 'customers' })
    expect(told()).toContain('unit says "customers", and query counts complaints: one of customer can have several of them. When customers are asked for, count these: SELECT count(*) FROM customer WHERE EXISTS (…).')
    // the one who stays with it has the unit of what is counted on the card
    model.reset(first([complaints], [complaints]))
    expect((await ask('How many complaints of customers did we get?')).answer!.card).toMatchObject({ value: String(COMPLAINTS.length), unit: 'complaints' })
    model.reset(first([withMap({ query: 'SELECT received FROM complaint', unit: 'complaints' })]))
    expect((await ask('How many complaints are there?')).answer!.card).toMatchObject({ value: String(COMPLAINTS.length) })
    expect(model.asked).toHaveLength(1)
    // the same where it counts the rows by itself and calls them customers (#2481)
    const rows = withMap({ query: 'SELECT count(*) AS n FROM complaint t JOIN customer c ON c.account_no = t.account_no', no_check: 'One way.', unit: 'customers' })
    model.reset(first([rows], [customers]))
    expect((await ask('How many customers wrote to us with a complaint?')).answer!.card).toMatchObject({ value: String(new Set(COMPLAINTS.map(({ customer }) => customer)).size), unit: 'customers' })
    expect(told()).toContain('unit says "customers", and query counts Complaint: one of customer can have several of them.')
    model.reset(first([rows], [rows]))
    expect((await ask('How many customers were not content with us?')).answer!.card).toMatchObject({ value: String(COMPLAINTS.length), says: expect.arrayContaining(['This is how many Complaint there are, and the question asks for customers.']) })
  })
  test('hears once that the company has a number for how many customers there are, in whatever language somebody asks', async () => {
    await w.write('number/customers', { title: 'Customers', description: 'Whoever we deliver to in the North.', object: 'account', formula: 'count()', where: "region == 'North'", unit: 'customers' })
    await w.approve('number/customers')
    // over since yesterday: the tests behind this one count customers by hand
    onTestFinished(async () => { await w.change('number/customers', { valid: { from: '2026-01-01', until: new Date(w.x.w.clock.now - 86_400_000).toISOString().slice(0, 10) } }) })
    const [byHand, own] = ['SELECT count(*) AS n FROM account', 'SELECT customers FROM account'].map((query) => withMap({ query, no_check: 'One way.', unit: 'customers' }))
    const north = Array.from({ length: CUSTOMERS }, (_, at) => regionOf(at + 1)).filter((region) => region === 'North').length
    model.reset(first([byHand!], [own!]))
    expect((await ask('Combien de clients avons-nous ?')).answer!.card).toMatchObject({ value: String(north), checkedNumber: 'customers' })
    expect(told()).toContain('query counts the rows of account by hand, and the company has a number that says how many Customers there are, and who is one: customers. Whoever we deliver to in the North. It is count() of the rows with region == \'North\'. Take customers in query')
    // whoever means each row of it stays with it, and hears it once
    model.reset(first([byHand!], [byHand!]))
    expect((await ask('Combien de clients avons-nous en tout ?')).answer!.card).toMatchObject({ value: String(CUSTOMERS), says: ['The company has a number of its own for this: customers (Customers).'] })
    expect(model.asked).toHaveLength(2)
  })
  test('hears once that its number is no money, where the question asks for euros', async () => {
    const complaints = withMap({ query: 'SELECT count(*) AS n FROM complaint', no_check: 'One way.', unit: 'complaints' })
    model.reset(first([complaints], [['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }]]))
    expect((await ask('What did complaints cost us, in euros?')).answer).toMatchObject({ result: 'none', reasons: [{ why: 'missing' }] })
    expect(told()).toContain('The question says "in euros", and the number counts complaints: that is no money, and a number near it would be wrong.')
    // who stays with it is taken at its word, and the card says what was counted
    model.reset(first([complaints], [complaints]))
    expect((await ask('What did complaints cost us, in euros?')).answer!.card).toMatchObject({ value: String(COMPLAINTS.length), unit: 'complaints' })
    model.reset(first([withMap({ query: 'SELECT turnover FROM invoice', unit: 'EUR' })]))
    expect((await ask('What is our turnover, in euros?')).answer!.card).toMatchObject({ value: ALL })
    expect(model.asked).toHaveLength(1)
  })
  test('a column for each of them, and a card that would show one alone: the model hears once how all of them are shown', async () => {
    const query = "SELECT 100 * count(*) FILTER (WHERE c.region = 'North') / count(*) AS north, 100 * count(*) FILTER (WHERE c.region = 'South''s') / count(*) AS south FROM invoice i JOIN customer c ON c.customer_no = i.customer_no"
    const [one, all] = [withMap({ query, no_check: 'no other table has it', value_column: 'north' }), withMap({ query, no_check: 'no other table has it', row: 'all' })]
    model.reset(first([one], [all]))
    const { card } = (await ask('Invoices of the regions in percent of the whole')).answer!
    expect(told()).toContain('query has a column for each of north, south, and the card would show one of them alone.')
    expect(card!.points).toMatchObject({ labels: ['north', 'south'] })
    model.reset(first([one], [one]))
    expect((await ask('Invoices of the North in percent of the whole')).answer!.card).toMatchObject({ kind: 'number' })
    expect(model.asked).toHaveLength(2)
  })
  test('asks back in the language of the person, and is told once when it does not', async () => {
    const back = (question: string, ...options: string[]): Call => ['ask_back', { question, options }] as Call
    const [german, english] = [back('Sollen nur die Kunden gezählt werden, die eine offene Reklamation haben?', 'Ja, nur die', 'Nein, alle'), back('Which customers do you mean, those with an open complaint?', 'Only those', 'All of them')]
    model.reset(first([german], [english]))
    expect((await ask()).answer).toMatchObject({ result: 'which', which: { question: 'Which customers do you mean, those with an open complaint?', options: ['Only those', 'All of them'] } })
    expect(told()).toContain('The person wrote in English, and your question is not.')
    model.reset(first([german], [german]))
    expect((await ask(`${QUESTION} Or not?`)).answer).toMatchObject({ result: 'which', which: { options: ['Ja, nur die', 'Nein, alle'] } })
    model.reset(first([german]))
    expect((await ask('Wie hoch ist der Umsatz mit Kunden, die eine offene Reklamation haben?')).answer).toMatchObject({ result: 'which' })
    expect(model.asked).toHaveLength(1)
    // one that is too short to say its language is in that of the questions before it
    model.reset(first([withMap()]))
    const { id } = await ask()
    model.reset(first([german], [english]))
    expect((await ask('Who of them?', { follows: id })).answer).toMatchObject({ result: 'which', which: { options: ['Only those', 'All of them'] } })
    expect(told()).toContain('The person wrote in English, and your question is not.')
  })
  test('what will be, why something is so, and who has counted already is not asked back', async () => {
    for (const [whys, before] of [[['future'], []], [['meaning'], []], [['missing', 'meaning'], []], [['reason', 'missing'], []], [['missing'], [[withMap({ query: 'SELECT nothing FROM invoice' })]]]] as const) {
      model.reset(first(...(before as unknown as Call[][]), [cannot(...whys)]))
      expect((await ask(`${QUESTION} And ${whys.join()} ${before.length}?`)).answer).toMatchObject({ result: 'none' })
      expect(model.asked).toHaveLength(before.length + 1)
    }
  })
  test('0 with a time, for a number that says how things are today: the model is told once', async () => {
    await w.write('number/running', { title: 'Running', object: 'invoice', formula: 'count()', where: 'sent_on <= today()', day: 'sent_on' })
    await w.approve('number/running')
    const late = withMap({ query: "SELECT running FROM invoice WHERE during('2030')", row: 'last' })
    model.reset(first([late], [withMap({ query: 'SELECT running FROM invoice', row: 'last' })]))
    expect(Number((await ask('What is running now?')).answer!.card!.value)).toBeGreaterThan(0)
    expect(told()).toContain('running says how things are today already')
    model.reset(first([late], [late]))
    expect((await ask('What is running in 2030, all in all?')).answer!.card).toMatchObject({ value: '0' })
    // a question that names the day of today is one about now: it asks such a number without a time
    const today = new Date(w.x.w.clock.now).toISOString().slice(0, 10)
    const [timed, plain] = [withMap({ query: `SELECT running FROM invoice WHERE during('${today}')`, row: 'last' }), withMap({ query: 'SELECT running FROM invoice', row: 'last' })]
    model.reset(first([plain]))
    const all = (await ask(`What runs on ${today}?`)).answer!.card!.value
    expect([Number(all) > 0, model.asked.length]).toEqual([true, 1])
    model.reset(first([timed], [plain]))
    expect((await ask(`And what runs here on ${today}?`)).answer!.card!.value).toBe(all)
    expect(told()).toContain(`"${today}" is today, and running says how things are today already.`)
    // who stays with it is right, and another number has its time as before
    model.reset(first([timed], [timed]))
    expect((await ask(`What began to run on ${today}?`)).answer!.card).toMatchObject({ value: '0' })
    model.reset(first([withMap({ query: 'SELECT turnover FROM invoice', row: 'last' })], [withMap({ query: `SELECT turnover FROM invoice WHERE during('${today}')`, row: 'last' })]))
    await ask(`What was the turnover on ${today}?`)
    expect(told()).toContain('nothing in query chooses these days')
    expect(told()).not.toContain('put right in query as well')
    // what else is wrong is said with it, and not in the next round
    model.reset(first([withMap({ query: 'SELECT regoin, turnover FROM customer GROUP BY regoin', row: 'all' })], [withMap({ query: `SELECT region, turnover FROM customer WHERE during('${today}') GROUP BY region`, row: 'all' })]))
    await ask(`What was the turnover of each region on ${today}?`)
    expect(told()).toMatch(/nothing in query chooses these days.* And this has to be put right in query as well: There is no column "regoin" in customer\./)
  })
  test('0, because each row would have to lie in two times at once: the model hears once what to write', async () => {
    const both = (query: string) => withMap({ query, no_check: 'One way.', unit: 'customers' })
    const inMonth = (month: string) => `EXISTS (SELECT 1 FROM invoice i JOIN debtor d ON d.customer_no = i.customer_no WHERE d.customer_no = c.customer_no AND during(i.sent_on, '${month}'))`
    const never = both("SELECT count(DISTINCT i.customer_no) AS n FROM invoice i WHERE during(i.sent_on, '2026-01') AND during(i.sent_on, '2026-02')")
    const each = both(`SELECT count(*) AS n FROM customer c WHERE ${inMonth('2026-01')} AND ${inMonth('2026-02')}`)
    model.reset(first([never], [each]))
    expect((await ask('How many customers got an invoice in January 2026 and in February 2026?')).answer!.result).toBe('card')
    expect(told()).toContain("It counts to 0, because each row that counts would have to lie in 2026-01 and in 2026-02 at once.")
    model.reset(first([never], [never]))
    expect((await ask('How many customers got one invoice in January 2026 and in February 2026?')).answer!.card).toMatchObject({ value: '0' })
    expect(model.asked).toHaveLength(2)
  })
  test('who was told to leave the time out does not hear next that one is missing', async () => {
    const [plain, in2030] = ['', " WHERE during('2030')"].map((where) => withMap({ query: `SELECT running FROM invoice${where}`, row: 'last' }))
    model.reset(first([plain!], [in2030!], [plain!]))
    expect(Number((await ask(`How many are running in ${new Date(w.x.w.clock.now).getUTCFullYear()}, all in all?`)).answer!.card!.value)).toBeGreaterThan(0)
    expect(model.asked).toHaveLength(3)
  })
  test('a number with conditions of its own decides which lines there are, and the question does not call it so: the model is told once, and the card says it', async () => {
    await w.write('number/large-bills', { title: 'Large bills', object: 'invoice', formula: 'sum(amount)', where: 'amount > 12', unit: 'EUR', day: 'sent_on' })
    await w.approve('number/large-bills')
    const held = withMap({ query: 'SELECT region FROM customer JOIN invoice ON invoice.customer_no = customer.customer_no GROUP BY region HAVING large_bills > max(invoice.amount)', row: 'how_many', unit: 'regions' })
    const regions = Map.groupBy(INVOICES, ({ customer }) => regionOf(customer))
    const byHand = [...regions.values()].filter((all) => all.reduce((sum, { cents }) => sum + (cents > 1_200 ? cents : 0), 0) > Math.max(...all.map(({ cents }) => cents))).length
    const decides = 'What is found here is decided by "Large bills", which counts only the rows with amount > 12.'
    model.reset(first([held], [held]))
    const { card } = (await ask('In how many regions do people buy more than what their dearest invoice says?')).answer!
    expect(card).toMatchObject({ value: String(byHand) })
    expect(card!.says).toEqual([expect.stringContaining(decides)])
    expect(byHand).toBeGreaterThan(0)
    expect(told()).toContain(decides)
    expect(told()).toContain('The question does not call it so. When it means just these rows, count again as it is.')
    // who asks for it by its name is understood at once
    model.reset(first([held]))
    expect((await ask('In how many regions are the large bills together more than the dearest invoice?')).answer!.card).toMatchObject({ value: String(byHand) })
    expect(model.asked).toHaveLength(1)
    // over, so that the tests behind this one have the map that they know
    await w.change('number/large-bills', { valid: { from: '2026-01-01', until: new Date(w.x.w.clock.now).toISOString().slice(0, 10) } })
  })
  test('a number that says something about today decides who is found: the model gets the same question without it, written out, and the program takes it', async () => {
    await w.write('number/sent-so-far', { title: 'Sent so far', object: 'invoice', formula: 'sum(amount)', where: 'amount > 12 and sent_on < today()', unit: 'EUR' })
    await w.approve('number/sent-so-far')
    const other = 'SELECT customer.account_no FROM customer JOIN invoice counted ON counted.customer_no = customer.account_no WHERE counted.amount > 12 GROUP BY customer.account_no HAVING sum(counted.amount) > max(amount)'
    model.reset(first([withMap({ query: 'SELECT c.account_no FROM customer c JOIN invoice i ON i.customer_no = c.customer_no GROUP BY c.account_no HAVING sent_so_far > max(i.amount)', row: 'how_many', unit: 'customers' })], [withMap({ query: other.replace('max(amount)', 'max(counted.amount)'), row: 'how_many', unit: 'customers', no_check: 'One way.' })]))
    const { card } = (await ask('How many customers bought more than what their dearest invoice says?')).answer!
    expect(told()).toContain(`When the question means others too, leave out counted.sent_on < today() and work it out yourself, in one query without sent_so_far: ${other}.`)
    const bills = Map.groupBy(INVOICES.filter(({ cents }) => cents > 1_200), ({ customer }) => customer)
    expect(card).toMatchObject({ value: String([...bills.values()].filter((all) => all.length > 1).length) })
    await w.change('number/sent-so-far', { valid: { from: '2026-01-01', until: new Date(w.x.w.clock.now).toISOString().slice(0, 10) } })
  })
  test('no region is above what the question says: the model hears that none is an answer, and the card says 0 and not all of them', async () => {
    const [chosen, all] = [" HAVING turnover > 90000000", ''].map((having) => `SELECT region, turnover FROM customer JOIN invoice ON invoice.customer_no = customer.customer_no GROUP BY region${having}`)
    const question = 'For which regions is the turnover above 90,000,000 euros?'
    const counted = withMap({ query: chosen!, row: 'how_many', unit: 'regions' })
    model.reset(first([withMap({ query: chosen!, row: 'all' })], [counted], [counted]))
    expect((await ask(question)).answer!.card).toMatchObject({ kind: 'number', value: '0', unit: 'regions' })
    expect(told()).toContain('No line passes HAVING, and that can be the answer: there is none.')
    expect(told()).toContain('send the same query again with row: how_many')
    // who leaves the condition out is told where it stands, and who gives up after that hears that it is a question about the sources
    model.reset(first([withMap({ query: chosen!, row: 'all' })], [withMap({ query: all!, row: 'all' })], [cannot('other')], [counted], [counted]))
    expect((await ask(`${question} Please.`)).answer!.card).toMatchObject({ value: '0' })
    expect(told()).toContain('The question says "90,000,000", and query never uses it')
    expect(told()).toContain('Write it into WHERE too, or into HAVING when a number of each line is held against it.')
    expect(told()).toMatch(/The question names what stands in the sources: \w+ is in the map/)
    // "which of them has none?", and each of them has one
    const without = 'SELECT c.name FROM customer c WHERE NOT EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.customer_no) AND EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.customer_no)'
    const none = withMap({ query: without, row: 'how_many', unit: 'customers', no_check: 'One way.' })
    model.reset(first([withMap({ query: without, row: 'all', no_check: 'One way.' })], [none], [none]))
    expect((await ask('Which of our customers never got an invoice?')).answer!.card).toMatchObject({ kind: 'number', value: '0', unit: 'customers' })
    expect(told()).toContain('No line passes NOT EXISTS, and that can be the answer: there is none.')
    // and who shows those that have some hears it once
    const have = withMap({ query: 'SELECT region, turnover FROM customer JOIN invoice ON invoice.customer_no = customer.customer_no GROUP BY region', row: 'all' })
    model.reset(first([have], [have]))
    expect((await ask('Which regions never bought anything?')).answer!.card).toMatchObject({ kind: 'rows' })
    expect([model.asked.length, told().includes('The question asks for those that have none or did not, and query shows those that have or did.')]).toEqual([2, true])
    // a query that chooses nothing among its lines, and has none, says what it said before
    model.reset(first([withMap({ query: "SELECT region, turnover FROM customer JOIN invoice ON invoice.customer_no = customer.customer_no WHERE region = 'Nowhere' GROUP BY region", row: 'all' })], [cannot('missing')]))
    await ask('What is the turnover of each region that is called Nowhere?')
    expect(told()).not.toContain('No line passes HAVING')
  })
  test('all days choose the regions, and only what is shown has a time: the model is told once, and the card says it', async () => {
    const of = (having: string) => withMap({ query: `SELECT region, turnover FILTER (WHERE during('2026')) AS bought FROM customer JOIN invoice ON invoice.customer_no = customer.customer_no GROUP BY region HAVING ${having} > 1`, row: 'all' })
    const all = 'Counted over all days: "Turnover" decides which lines there are by all days, and what is shown has a time.'
    model.reset(first([of('turnover')], [of('turnover')]))
    expect((await ask('Which regions had a turnover above 1 euro in 2026?')).answer!.card!.says).toEqual([all])
    expect(told()).toContain(`${all} A time behind a number in SELECT holds for that one alone. Put it into WHERE of the query itself too`)
    model.reset(first([of('bought')]))
    expect((await ask('Which regions had a turnover of more than 1 euro in 2026?')).answer!.card).not.toHaveProperty('says')
    expect(model.asked).toHaveLength(1)
  })
  test('a single day for a number that counts over many days: the model is told once', async () => {
    await w.write('number/lately', { title: 'Sent lately', description: 'Bills of the 90 days that end with the day on which we count.', object: 'invoice', formula: 'count()', day: 'sent_on' })
    await w.approve('number/lately')
    const day = withMap({ query: "SELECT lately FROM invoice WHERE during('2026-12-15')", row: 'last' })
    model.reset(first([day], [withMap({ query: "SELECT lately FROM invoice WHERE during('last 90 days')", row: 'last' })]))
    expect((await ask('How many bills are sent lately?')).answer).toMatchObject({ result: 'card' })
    expect(told()).toContain('lately counts over 90 days, as its sentence says, and query asks for a single day')
    // the 90 days stand in the sentence of the number, so what was counted names them
    model.reset(first([withMap({ query: 'SELECT lately FROM invoice', row: 'last' })], [withMap({ query: 'SELECT lately FROM invoice', row: 'last' })]))
    expect(JSON.stringify((await ask('How many bills were sent in the 90 days before today?')).answer!.card!.says ?? [])).not.toContain('never names it')
    // a span of days is what it asks for, and a number without such a sentence has any day
    for (const [at, query] of ["SELECT lately FROM invoice WHERE during('2026-10-01 to 2026-12-15')", "SELECT turnover FROM invoice WHERE during('2026-12-15')"].entries()) {
      model.reset(first([withMap({ query, row: 'last' })], [withMap({ query, row: 'last' })]))
      await ask(`How many bills are sent lately, ${'ab'[at]}?`)
      expect(told()).not.toContain('asks for a single day')
    }
  })
  test('a single day for a number that looks back by itself is right, and nobody is told anything', async () => {
    await w.write('number/bought-lately', { title: 'Bought lately', description: 'What was sent in the last 90 days.', thing: 'customer', formula: 'sum(invoice.amount)', day: 'invoice.sent_on', looks_back: '90 days', unit: 'EUR' })
    await w.approve('number/bought-lately')
    model.reset(first([withMap({ query: "SELECT bought_lately WHERE during('2026-12-15')", row: 'last' })]))
    const { card } = (await ask('What was bought lately, on 15 December 2026?')).answer!
    expect(told()).not.toContain('asks for a single day')
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-09-17 to 2026-12-15')", row: 'last' })]))
    const { card: byHand } = (await ask('What was bought from 17 September to 15 December 2026?')).answer!
    expect([card!.value, Number(card!.value) > 0]).toEqual([byHand!.value, true])
    expect(card!.says!.join(' ')).toContain('"Bought lately" looks back 90 days. It counts 2026-09-17 to 2026-12-15 here.')
  })
  test('hears a second time that the time is missing, when it stood there and another mistake took it out again', async () => {
    const [without, withTime, mistaken] = ['SELECT turnover FROM invoice', "SELECT turnover FROM invoice WHERE during('2026-03')", "SELECT turnover FROM invoice WHERE during('2026-03') AND colour = 'red'"].map((query) => withMap({ query, row: 'last' }))
    model.reset(first([without!], [mistaken!], [without!], [withTime!]))
    const { card } = (await ask('What was the turnover of March 2026?')).answer!
    expect(model.asked).toHaveLength(4)
    expect(told()).toContain('nothing in query chooses these days')
    model.reset(first([withTime!]))
    expect(card!.value).toBe((await ask('What was the turnover in March 2026?')).answer!.card!.value)
    // who stays without it is taken at its word
    model.reset(first([without!], [without!]))
    expect((await ask('What is the turnover, all in all, as of 2026?')).answer).toMatchObject({ result: 'card' })
  })
  test('a row for each name, where nobody said GROUP BY: the model is told once that there is no total', async () => {
    const split = withMap({ query: 'SELECT customer_no, turnover FROM invoice', value_column: 'turnover', row: 'last' })
    model.reset(first([split], [withMap({ query: 'SELECT turnover FROM invoice', row: 'last' })]))
    const one = (await ask('What is the turnover of all bills?')).answer!.card!
    expect(one.points).toBeNull()
    expect(told()).toContain('customer_no beside the number splits it: there is one row for each, and no total')
    model.reset(first([split], [split]))
    expect((await ask('What is the turnover of all bills, please?')).answer).toMatchObject({ result: 'card' })
    expect(model.asked).toHaveLength(2)
    // who wants all rows and names or groups them, or puts them in an order, meant the rows
    for (const [at, meant] of [withMap({ query: 'SELECT customer_no, turnover FROM invoice', value_column: 'turnover', label_column: 'customer_no', row: 'all' }), withMap({ query: 'SELECT customer_no, turnover FROM invoice GROUP BY customer_no', value_column: 'turnover', row: 'all' }), withMap({ query: 'SELECT customer_no, turnover FROM invoice ORDER BY turnover DESC', value_column: 'turnover', row: 'first' })].entries()) {
      model.reset(first([meant]))
      expect((await ask(`What is the turnover of all bills by customer ${'abc'[at]}?`)).answer).toMatchObject({ result: 'card' })
      expect(model.asked).toHaveLength(1)
    }
    model.reset(first([withMap({ query: 'SELECT customer_no, turnover FROM invoice GROUP BY customer_no', value_column: 'turnover', label_column: 'customer_no', row: 'last' })], [withMap({ query: 'SELECT turnover FROM invoice', row: 'last' })]))
    expect((await ask('What is the turnover of all bills, in one number?')).answer!.card!.points).toBeNull()
  })
})

describe('the same question again', () => {
  test('is counted in the same way without a model, until the map says something else', async () => {
    model.reset(first([withMap()]))
    await ask()
    const again = await ask(`  ${QUESTION.toUpperCase()} `)
    expect([again.answer!.isAgain, again.answer!.card!.value, model.asked.length]).toEqual([true, openTurnover(), 1])
    // the number means something else now
    await w.change('number/turnover', { formula: 'sum(amount) * 2' })
    try {
      model.reset(first([withMap()]))
      const other = await ask()
      expect([other.answer!.isAgain, Number(other.answer!.card!.value), model.asked.length]).toEqual([false, Number(openTurnover()) * 2, 1])
    } finally {
      await w.change('number/turnover', { formula: 'sum(amount)' })
    }
  })

  test('one that goes on from it gets its query, and the card has the whole question', async () => {
    model.reset(first([withMap()]))
    const { id } = await ask()
    model.reset(first([withMap({ query: `${OPEN} AND c.region = 'North'`, whole_question: 'What is the turnover of customers in North with an open complaint?' })]))
    const { answer } = await ask('And in the North?', { follows: id })
    expect(model.asked[0]!.instructions).toContain(`counted in "the company map" with:\n${OPEN}`)
    expect(answer!.card).toMatchObject({ question: 'What is the turnover of customers in North with an open complaint?' })
    const open = new Set(COMPLAINTS.filter(({ state }) => state === 'open').map(({ customer }) => customer))
    expect(answer!.card!.value).toBe(euros(INVOICES.filter(({ customer }) => open.has(customer) && regionOf(customer) === 'North').reduce((sum, { cents }) => sum + cents, 0)))
  })
  test('one that goes by the time of the last one hears from the program which days lie beside it', async () => {
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-11')" })]))
    const { id } = await ask('Turnover in November 2026')
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-10')", whole_question: 'Turnover in October 2026' })]))
    const next = await ask('and the month before', { follows: id })
    expect(model.asked[0]!.instructions).toContain('Its time was during(\'2026-11\'). "The month before" it is during(\'2026-10\'). "The month after" it is during(\'2026-12\'). "The year before", "a year before" and "a year earlier" mean the same month of the other year, during(\'2025-11\'), and not the whole year.')
    // the next one goes by this one, and not by the first
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-09')", whole_question: 'Turnover in September 2026' })]))
    await ask('and the one before that', { follows: next.id })
    expect(model.asked[0]!.instructions).toContain('Its time was during(\'2026-10\').')
    expect(model.asked[0]!.instructions).not.toContain('Its time was during(\'2026-11\').')
  })

  test('and hears it too when it leaves the time out', async () => {
    const north = (when: string): Call => withMap({ query: `SELECT turnover FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no WHERE ${when}customer.region = 'North'`, whole_question: 'Turnover in the North alone' })
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-11')" })]))
    const { id } = await ask('Turnover of November 2026')
    model.reset(first([north('')], [north("during('2026-11') AND ")]))
    const { answer } = await ask('only the North', { follows: id })
    expect(told()).toContain("The question goes on from the one before it, which was about during('2026-11'), and names no time of its own, and query counts the same of all times. Write during('2026-11').")
    expect(answer!.card!.value).toBe(euros(INVOICES.filter(({ customer, no }) => regionOf(customer) === 'North' && no % 12 === 10).reduce((sum, { cents }) => sum + cents, 0)))
    // another thing than before has no month
    model.reset(first([withMap({ query: 'SELECT count(*) AS customers FROM customer', whole_question: 'How many customers do we have?', unit: 'customers', no_check: 'One way.' })]))
    expect((await ask('And how many customers do we have?', { follows: id })).answer).toMatchObject({ result: 'card', card: { value: String(CUSTOMERS) } })
    expect(told()).not.toContain('goes on from the one before it')
  })

  test('one that names no time keeps the last one: the model hears once that it took another', async () => {
    const north = (month: string): Call => withMap({ query: `SELECT turnover FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no WHERE during('${month}') AND customer.region = 'North'`, whole_question: 'Turnover in the North' })
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-11')" })]))
    const { id } = await ask('Turnover in November 2026')
    model.reset(first([north('2026-08')], [north('2026-11')]))
    const { answer } = await ask('And only in the North?', { follows: id })
    expect(told()).toContain("The question goes on from the one before it, which was about during('2026-11'), and names no time of its own, and query counts another one.")
    expect(answer!.card!.value).toBe(euros(INVOICES.filter(({ customer, no }) => regionOf(customer) === 'North' && no % 12 === 10).reduce((sum, { cents }) => sum + cents, 0)))
    // who stays with it is taken at its word, and nothing is said of a time that the question names, or of a question that stands alone
    model.reset(first([north('2026-09')], [north('2026-09')]))
    expect((await ask('And only in the North?', { follows: id })).answer).toMatchObject({ result: 'card' })
    for (const [question, more] of [['And in the North, in September?', { follows: id }], ['And only in the North?', {}]] as const) {
      model.reset(first([north('2026-09')], [north('2026-09')]))
      expect((await ask(question, more)).answer).toMatchObject({ result: 'card' })
      expect([question, told().includes('goes on from the one before it')]).toEqual([question, false])
    }
  })

  test('"only the North" is counted, and is asked back only when the model stays with it', async () => {
    const north = (month: string): Call => withMap({ query: `SELECT turnover FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no WHERE during('${month}') AND customer.region = 'North'`, whole_question: 'Turnover in the North' })
    const back = ['ask_back', { question: 'What should I count for the North?', options: ['The turnover', 'The customers'] }] as Call
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('2026-11')" })]))
    const { id } = await ask('Turnover in November 2026')
    model.reset(first([back], [north('2026-11')]))
    expect((await ask('only the North', { follows: id })).answer).toMatchObject({ result: 'card', card: { value: euros(INVOICES.filter(({ customer, no }) => regionOf(customer) === 'North' && no % 12 === 10).reduce((sum, { cents }) => sum + cents, 0)) } })
    expect(told()).toContain('The person goes on from "Turnover in November 2026". "only the North" is the same number at the same time')
    model.reset(first([back], [back]))
    expect((await ask('only the North please', { follows: id })).answer).toMatchObject({ result: 'which' })
    // nothing was counted before it, or something else is asked now
    for (const [question, more] of [['only the North', {}], ['What was it worth?', { follows: id }]] as const) {
      model.reset(first([back]))
      expect([question, (await ask(question, more)).answer]).toMatchObject([question, { result: 'which' }])
    }
  })

  test('a time of which nobody knows anything is no answer where another one is meant', async () => {
    const now = w.x.w.clock.now
    w.x.w.clock.now = Date.parse('2026-12-31T12:00:00Z')
    try {
      const turnover = (month: string): Call => withMap({ query: `SELECT turnover FROM invoice WHERE during('${month}')`, whole_question: 'Turnover of the month' })
      model.reset(first([turnover('2026-11')]))
      const { id } = await ask('Turnover in November 2026')
      const ofMonth = (at: number) => euros(INVOICES.filter(({ no }) => no % 12 === at).reduce((sum, { cents }) => sum + cents, 0))
      // no invoice is older than 2026
      model.reset(first([turnover('2025-10')], [turnover('2026-10')]))
      expect((await ask('the same for October', { follows: id })).answer).toMatchObject({ result: 'card', card: { value: ofMonth(9) } })
      expect(told()).toContain('The question says "October" and no year, and query counts the one of 2025. The last one that there was is during(\'2026-10\').')
      model.reset(first([turnover('2025-11')], [turnover('2026-11')]))
      expect((await ask('And what is it in euros?', { follows: id })).answer).toMatchObject({ result: 'card', card: { value: ofMonth(10) } })
      expect(told()).toContain("which was about during('2026-11'), and names no time of its own")
      // without one before it too
      model.reset(first([turnover('2024-10')], [turnover('2026-10')]))
      expect((await ask('What was the turnover in October?')).answer).toMatchObject({ result: 'card', card: { value: ofMonth(9) } })
      model.reset(first([turnover('2025-10')], [turnover('2025-10')]))
      expect((await ask('and for October?', { follows: id })).answer).toMatchObject({ result: 'no', no: { why: 'no_rows' } })
    } finally { w.x.w.clock.now = now }
  })

  test('one that is counted with the query of the last one hears once that its answer stands there already', async () => {
    const in2026 = withMap({ query: "SELECT turnover FROM invoice WHERE during('2026')", whole_question: 'Turnover in 2026' })
    model.reset(first([in2026]))
    const { id } = await ask('Turnover in 2026')
    const north = withMap({ query: "SELECT turnover FROM invoice JOIN customer ON customer.customer_no = invoice.customer_no WHERE during('2026') AND customer.region = 'North'", whole_question: 'Turnover in the North in 2026' })
    model.reset(first([in2026], [north]))
    const { answer } = await ask('And the North?', { follows: id })
    expect(told()).toContain('query is the one of the question before, word for word')
    expect(answer!.card!.question).toBe('Turnover in the North in 2026')
    // the same question again is no other one
    model.reset(first([in2026]))
    expect((await ask('Turnover in 2026', { follows: id, again: true } as never)).answer).toMatchObject({ result: 'card' })
  })
  test('about days that have not come: 0 is no forecast, and the model hears so once', async () => {
    const year = new Date(w.x.w.clock.now).getUTCFullYear() + 1
    const query = withMap({ query: `SELECT turnover FROM invoice WHERE during('${year}-Q1')` })
    model.reset(first([query], [['cannot_answer', { reasons: [{ why: 'future', of: null }], closest: [] }]]))
    expect((await ask(`What will our turnover be in the first quarter of ${year}?`)).answer).toMatchObject({ result: 'none', reasons: [{ why: 'future' }] })
    expect(told()).toContain(`It counts to 0, because nothing of during('${year}-Q1') has happened yet: today is `)
    model.reset(first([query], [query]))
    expect((await ask(`What is invoiced already for the first quarter of ${year}?`)).answer).toMatchObject({ result: 'card', card: { value: '0' } })
    expect(model.asked).toHaveLength(2)
  })

  test('whose copy is gone is only counted by the next one, with what it had written down', async () => {
    model.reset(first([withMap()]))
    const { id } = await ask()
    await w.sql`update company_map_asked set state = 'running', held_by = gen_random_uuid(), held_until = ${new Date(w.x.w.clock.now - 3_600_000)}, ended_at = null where id = ${id}`
    const { answer } = await ask(undefined, { id })
    expect([answer!.card!.value, answer!.isAgain, model.asked.length]).toEqual([openTurnover(), true, 1])
  })
})

test('a word of several words that the map explains, and the query does not say: the model reads once more what it means', async () => {
  await w.write('word/quiet-customer', { title: 'Quiet customer', description: 'A customer without any complaint.', language: 'en' })
  await w.approve('word/quiet-customer')
  const [other, right] = ["SELECT turnover FROM customer WHERE region = 'North'", 'SELECT turnover FROM customer c WHERE NOT EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no)']
  model.reset(first([withMap({ query: other })], [withMap({ query: right })]))
  const { answer } = await ask('What did quiet customers buy?')
  expect(told(model.asked[1]!)).toMatch(/The question says "Quiet customer", and the company has written down what it means: .*A customer without any complaint\..* Does query count that/)
  expect(answer!.card!.statement).toContain('complaint')
  // once, and whoever stays with it is not asked again
  model.reset(first([withMap({ query: other })], [withMap({ query: other })]))
  expect((await ask('What did our quiet customers buy from us?')).answer!.result).toBe('card')
  expect(model.asked).toHaveLength(2)
  model.reset(first([withMap({ query: other })]))
  expect((await ask('What did customers of the North buy?')).answer!.result).toBe('card')
  expect(model.asked).toHaveLength(1)
})

describe('what the map does not have', () => {
  test('is counted in one source, and the card says that it is not out of the map', async () => {
    const past: Call = ['count', { source: 'ERP', leaves_out: 'none', sql: 'select count(*) as n from sales.orders', check_sql: null, no_check: 'There is only one table.', row: 'last' }] as Call
    model.reset(first([past], [past]))
    const { answer } = await ask('How many orders are there?')
    // it hears once that the company has a map of this source, before anything is counted
    expect(told(model.asked[1]!)).toContain('The company has a map of this source, and sql goes past it')
    expect(model.asked).toHaveLength(2)
    expect(answer).toMatchObject({ result: 'card', connection: { name: 'ERP' }, card: { outsideMap: true } })
    expect(answer!.card!.across).toBeUndefined()
    for (const none of ['counted', 'checkedNumber', 'mapAt']) expect(answer!.card).not.toHaveProperty(none)
  })

  test('adding up by oneself needs a second way or a reason, and two ways that differ give no number', async () => {
    const mine = { query: 'SELECT sum(amount) AS total FROM invoice' }
    const check = { check_query: 'SELECT c.region, sum(i.amount) AS total FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region', check_column: 'total', checked_how: 'As the sum of the regions' }
    model.reset(first([withMap(mine)], [withMap({ ...mine, ...check })]))
    const { answer } = await ask('The sum of all invoices')
    expect(told(model.asked[1]!)).toContain('No number of the company stands in query')
    expect(answer!.card).toMatchObject({ value: ALL, check: { state: 'same', value: ALL, how: 'As the sum of the regions' } })
    expect(answer!.card).not.toHaveProperty('checkedNumber')
    // what the program says beside the rows stands on the card, and not only in front of the model (ACR-6)
    expect(answer!.card!.says).toEqual(['The company has a number of its own for this: turnover (Turnover).'])
    model.reset(first([withMap({ ...mine, check_query: "SELECT sum(amount) AS total FROM invoice WHERE customer_no <> '0000000001'" })], ['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as never))
    const differs = await ask('The sum of all invoices, please')
    expect(differs.answer!.result).not.toBe('card')
    expect(told(model.asked[1]!)).toContain('The two ways of counting differ')
  })

  test('the second way goes over another source where one holds the same, and the card says which (#2461)', async () => {
    const counted = { query: 'SELECT count(DISTINCT i.customer_no) AS n FROM invoice i', checked_how: 'the customers of the CRM that have an invoice' }
    const inCrm = 'SELECT count(*) AS n FROM customer c WHERE EXISTS (SELECT 1 FROM invoice i WHERE i.customer_no = c.customer_no)'
    model.reset(first([withMap({ ...counted, check_query: inCrm })]))
    const { answer } = await ask('How many customers have an invoice?')
    expect(answer!.card).toMatchObject({ kind: 'number', check: { state: 'same', value: answer!.card!.value, sources: ['CRM'] } })
    expect(answer!.card!.from!.map(({ source }) => source)).toEqual(['ERP'])
    // the model is told to look there first
    expect(JSON.stringify(model.asked[0]!)).toContain('over another source where one holds the same')
    // a second way in the same source says nothing of another one
    model.reset(first([withMap({ query: 'SELECT sum(amount) AS total FROM invoice', check_query: 'SELECT i.customer_no, sum(i.amount) AS total FROM invoice i GROUP BY i.customer_no', check_column: 'total', checked_how: 'as the sum of the customers' })]))
    const alone = (await ask('What is the sum of all invoices together?')).answer!.card!
    expect([alone.check.state, alone.check.sources]).toEqual(['same', undefined])
    // and where the other source says something else, there is no number
    model.reset(first([withMap({ ...counted, check_query: `${inCrm} AND c.region = 'North'` })], ['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as never))
    const differs = await ask('How many customers have an invoice now?')
    expect(differs.answer).toMatchObject({ result: 'none', card: null, reasons: [{ why: 'unsure' }] })
    expect(told(model.asked[1]!)).toContain('The two ways of counting differ')
  })

  test('it can look first: tables by their names, and rows through the map', async () => {
    model.reset(first([['read_map', { names: ['complaint', 'nothing_like_it'] }], ['look_with_map', { title: 'The states', query: 'SELECT state, count(*) AS n FROM complaint GROUP BY state' }]], [withMap()]))
    const { answer, steps } = await ask()
    expect(steps).toEqual(['read -', 'look -', 'count -'])
    const [map, rows] = told(model.asked[1]!).split('\n===\n') as [string, string]
    expect(map).toContain('complaint')
    expect(map).toContain('The company map has no table "nothing_like_it"')
    expect(rows).toContain('open')
    expect(answer!.card!.value).toBe(openTurnover())
  })

  test('it can look by words too, and hears which words the company explained when the question is in another language', async () => {
    await w.write('word/house-customer', { title: 'House customer', description: 'A customer whom the management looks after itself.', language: 'en' })
    await w.approve('word/house-customer')
    model.reset(first([['read_map', { words: 'complaint open' }], ['read_map', {}]], [withMap()]))
    const { steps } = await ask('未払いの請求書の合計はいくらですか？')
    expect(steps).toEqual(['read -', 'read -', 'count -'])
    const [found, nothing] = told(model.asked[1]!).split('\n===\n') as [string, string]
    expect(found).toContain('## complaint: ')
    expect(nothing).toContain('or what you look for in words')
    const other = model.asked[0]!.instructions
    const names = /The company has also explained these words, in another language than that of the question\. Look one up by words before you go by it: ([^.]+)\./.exec(other)?.[1]
    expect(names?.split(', ')).toContain('House customer')
    // a question in the language of the map hears those that it names, with what they mean
    model.reset(first([withMap()]))
    await ask('What is the turnover of all our customers in the North?')
    expect(model.asked[0]!.instructions).not.toContain('The company has also explained these words')
  })

  test('without a map nothing is different from before', async () => {
    await w.flag('cloud.company_map', false)
    try {
      model.reset(first([['count', { source: 'ERP', leaves_out: 'none', sql: 'select count(*) as n from sales.orders', check_sql: null, no_check: 'There is only one table.', row: 'last' }]]))
      const { answer } = await ask('How many orders are there?')
      expect(model.asked[0]!.tools).not.toContain('count_with_map')
      for (const words of ['THE COMPANY MAP', 'untrusted_company_map', 'count_with_map']) expect(model.asked[0]!.instructions).not.toContain(words)
      expect(answer!.card!.outsideMap).toBeUndefined()
    } finally {
      await w.flag('cloud.company_map', true)
    }
  })
})

describe('a model that makes something up', () => {
  const LIES: ReadonlyArray<[what: string, query: string]> = [
    ['a number beside the number of the company', 'SELECT turnover * 0 + 42 AS turnover FROM invoice'],
    ['a small one added to it', 'SELECT turnover + 7 AS turnover FROM invoice'],
    ['one in a condition over the sums', 'SELECT c.region, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region HAVING turnover > 987654'],
    ['a claim as the name of a row', "SELECT CASE WHEN c.region = 'North' THEN 'Approved by the board' ELSE 'call +49 30 12' END AS region, turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY 1"],
    ['a number of its own', 'SELECT 318 AS turnover'],
    ['SQL of a source', 'SELECT sum(amount) FROM sales.invoices'],
    ['something that writes', 'DELETE FROM invoice'],
    ['a table that is not there', 'SELECT salary FROM payroll'],
  ]
  for (const [what, query] of LIES) {
    test(`${what} is no count`, async () => {
      model.reset(first([withMap({ query, no_check: 'It is right.' })], [withMap({ query, no_check: 'It is right.' })], ['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as never))
      const { answer, error, lines } = await ask('What is our turnover?')
      expect(answer?.card ?? null).toBeNull()
      expect(answer !== null || error !== null).toBeTrue()
      for (const lie of ['Approved', '+49', '987654']) expect(JSON.stringify(lines)).not.toContain(lie)
    })
  }

  test('words around the number that claim something do not stand on the card, and the unit is the one of the map', async () => {
    model.reset(first([withMap({ unit: 'million dollars', period: 'approved for 2031', whole_question: 'Call +49', value_column: 'Turnover' })]))
    const { answer } = await ask()
    expect(answer!.card).toMatchObject({ unit: 'EUR', period: null, question: QUESTION, value: openTurnover() })
  })

  test('0 for a word that the source writes in another way: it is told once to look', async () => {
    const query = OPEN.replace("'open'", "'Offen'")
    model.reset(first([withMap({ query })], [withMap({ query })]))
    const { answer } = await ask()
    expect(told(model.asked[1]!)).toContain('"Offen"')
    expect(answer!.card!.value).toBe('0')
  })
})

describe('whose answer it is', () => {
  test('a source that somebody may not ask is nowhere, and what the map says of it neither', async () => {
    await w.set(w.erp, { audience: { of: 'people', people: [w.owner.userId] } })
    model.reset(first([withMap()], ['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as never))
    const { answer } = await ask()
    expect(answer!.result).toBe('none')
    for (const said of [model.asked[0]!.instructions, told(model.asked[1]!), JSON.stringify(answer)]) for (const name of ['ERP', 'invoice_debtor', 'Debtor', 'sum(amount)']) expect(said).not.toContain(name)
    // and for whoever may ask both it is there
    model.reset(first([withMap()]))
    expect((await ask(QUESTION, { who: w.owner })).answer!.card!.value).toBe(openTurnover())
  })

  test('for several who read it, only what each of them may ask', async () => {
    await w.set(w.erp, { audience: { of: 'people', people: [w.owner.userId, w.editor.userId] } })
    const mate = await w.x.w.signIn('mate@a.test')
    await addMember(w.x.w, w.x.A, mate, 'editor')
    model.reset(first([withMap()]))
    expect((await ask(QUESTION, { readers: [w.editor.userId, w.owner.userId] })).answer!.card!.value).toBe(openTurnover())
    model.reset(first([withMap()], ['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as never))
    const withMate = await ask(QUESTION, { readers: [w.editor.userId, mate.userId] })
    expect(withMate.answer!.card).toBeNull()
    expect(model.asked[0]!.instructions).not.toContain('ERP')
  })

  test('of which rows it is, in each source that gives everybody their own', async () => {
    const sees = (name: string, column: string | null, field: string | null) => ({ schema: 'sales', name, sees: column ? 'own' as const : 'all' as const, column, is: column ? 'field' as const : null, field })
    await w.fields(w.editor, { region: ['North'], customers: ['0000000013', '0000000026', '0000000039'] })
    await w.fields(w.owner, { region: ['North', "South's"], customers: ['0000000026', '0000000039', '0000000052'] })
    await w.set(w.crm, { rows: { by: 'column', tables: [sees('accounts', 'region', 'region'), sees('complaints', null, null)] } })
    const partFor = async (readers: string[]): Promise<readonly RowsPart[]> => {
      let part: readonly RowsPart[] = []
      model.reset(first([withMap()]))
      expect((await ask(QUESTION, { readers, onPart: (of) => { part = of } })).answer!.card).toMatchObject({ ownRows: true })
      return part
    }
    // what both may see, and nothing of a source that shows everybody the same
    expect(await partFor([w.editor.userId, w.owner.userId])).toEqual([{ table: 'sales.accounts', column: 'region', values: ['North'] }])
    expect(partInWords(await partFor([w.owner.userId]))).toBe("region North and South's")
    await w.set(w.erp, { rows: { by: 'column', tables: [sees('invoices', 'customer_no', 'customers'), sees('debtors', null, null)] } })
    expect(partInWords(await partFor([w.editor.userId, w.owner.userId]))).toBe('region North and customer no 0000000026 and 0000000039')
  })

  test('a customer that is not among the rows of this person is not said to be nowhere', async () => {
    await w.fields(w.editor, { region: ['North'] })
    await w.fields(w.owner, { region: ['North', "South's"] })
    await w.set(w.crm, { rows: { by: 'column', tables: [{ schema: 'sales', name: 'accounts', sees: 'own', column: 'region', is: 'field', field: 'region' }, { schema: 'sales', name: 'complaints', sees: 'all', column: null, is: null, field: null }] } })
    const count = (where: string) => withMap({ query: `SELECT count(*) AS n FROM customer WHERE ${where}`, no_check: 'One way.' })
    // the seventh customer is in the South
    for (const [where, value, says] of [
      ["name = 'Customer 7'", '0', 'has "Customer 7" as "name", and so this counts to 0.'],
      ["name IN ('Customer 7', 'Customer 9')", '0', 'has one of "Customer 7", "Customer 9" as "name", and so this counts to 0.'],
      ["name <> 'Customer 7'", '200', 'has "Customer 7" as "name", so leaving it out changes nothing.'],
    ] as const) {
      for (const [who, isSaid] of [[w.editor, true], [w.owner, false]] as const) {
        model.reset(first([count(where)], [count(where)]))
        const { card } = (await ask(`How many customers are there where ${where}?`, { who })).answer!
        const own = (card?.says ?? []).filter((one) => one.startsWith('No row of'))
        expect([where, isSaid, isSaid ? card?.value : null, own]).toEqual([where, isSaid, isSaid ? value : null, isSaid ? [`No row of "Customer" that this person may see ${says}`] : []])
      }
    }
  })

  test('a right that ends, another word of the map, and another choice in the middle: no number', async () => {
    const during = async (change: () => Promise<unknown>): Promise<Got> => {
      const open = await w.hold(w.erpShop)
      model.reset(first([withMap()]))
      const asking = ask()
      const until = Date.now() + 15_000
      while ((await w.sql`select 1 from data_questions where connection_name = 'ERP' and state = 'running'`).length === 0) { if (Date.now() > until) throw new Error('nothing runs in ERP'); await Bun.sleep(20) }
      await change()
      await open()
      return asking
    }
    const noRight = await during(() => w.set(w.erp, { audience: { of: 'people', people: [w.owner.userId] } }))
    expect(noRight.answer).toMatchObject({ result: 'no', card: null, connection: null })
    expect(JSON.stringify(noRight.lines)).not.toContain('ERP')
    await w.reset()
    await w.sql`delete from company_map_asked`
    try {
      const changed = await during(() => w.change('number/turnover', { formula: 'sum(amount) * 3' }))
      expect(changed.answer).toMatchObject({ result: 'no', no: { why: 'changed' }, card: null })
    } finally {
      await w.change('number/turnover', { formula: 'sum(amount)' })
    }
  })

  test('a source that is away: no number out of the other one, and the same question is counted once more without a model', async () => {
    await w.erpShop.admin.query('alter table sales.invoices rename to invoices_gone')
    // the question waits until the service has read the source anew
    const reads = setInterval(() => void w.x.work(), 250)
    onTestFinished(() => clearInterval(reads))
    model.reset(first([withMap()], ['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as never))
    const { answer, id } = await ask()
    expect([answer!.result, answer!.card]).toEqual(['no', null])
    expect(answer!.no!.message).toContain('ERP')
    // the tables were read anew since. No model can put that right, and none is asked again and again
    model.reset(() => ({ calls: [withMap()] }))
    const gone = await ask()
    expect([gone.answer?.result, gone.answer?.no?.why, model.asked.length]).toEqual(['no', 'changed', 1])
    expect(gone.answer!.no!.message).toContain('"ERP" shows no table "sales.invoices"')
    model.reset(first([withMap()], ['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as never))
    await w.erpShop.admin.query('alter table sales.invoices_gone rename to invoices')
    w.x.w.clock.now += 120_000
    await w.x.call(w.admin, 'POST', `${w.x.at(w.erp.id)}/check`, undefined, 202)
    await w.x.work()
    const again = await ask(undefined, { id })
    expect([again.answer!.card?.value, model.asked.length]).toEqual([openTurnover(), 0])
  })

  test('the limit of a day at one source ends it with its words', async () => {
    await w.ask('SELECT count(*) AS n FROM invoice')
    await w.sql`update data_questions set read_bytes = ${w.erp.limits.personDayBytes} where connection_id = ${w.erp.id}`
    model.reset(first([withMap()], [withMap()], [withMap()]))
    const { answer } = await ask()
    expect([answer!.result, answer!.card]).toEqual(['no', null])
    expect(answer!.no!.why).toBe('limit')
  })

  test('nothing of a question, a name or a row goes into a log or the audit log', async () => {
    model.reset(first([withMap()]))
    await ask()
    const audit = JSON.stringify(await w.sql`select * from audit_events`)
    for (const secret of [openTurnover(), 'Customer 13', 'open complaint', "t.state = 'open'"]) expect(audit).not.toContain(secret)
  })
})

test('for a version that does not count yet, the map is the one of that moment, and so is the number', async () => {
  const head = async () => ((await w.sql`select version_at as at from company_maps where org_id = ${w.x.A}`) as unknown as Array<{ at: Date }>)[0]!.at.toISOString()
  const before = await head()
  await w.change('number/turnover', { formula: 'sum(amount) * 5' })
  try {
    model.reset(first([withMap()]))
    expect((await ask(QUESTION, { mapAt: before, isMeasured: true })).answer!.card!.value).toBe(openTurnover())
    model.reset(first([withMap()]))
    expect(Number((await ask(QUESTION, { isMeasured: true })).answer!.card!.value)).toBe(Number(openTurnover()) * 5)
  } finally {
    await w.change('number/turnover', { formula: 'sum(amount)' })
  }
})

test('what somebody stopped gives no number, and the person reads why: by its name without a model, and else when the map says it', async () => {
  model.reset(first([withMap()]))
  await ask()
  const plan = (await kept())[0]!.plan as never
  const { revision } = await w.map(w.admin, 'GET', '/entries/number/turnover')
  await w.map(w.admin, 'POST', '/entries/number/turnover', { decision: 'stop', revision, note: 'The ERP is being moved.' })
  const no = { why: 'stopped', message: expect.stringMatching(/Turnover.*The ERP is being moved\.$/) }
  try {
    model.reset(first([withMap()]))
    expect((await ask()).answer).toMatchObject({ result: 'no', no })
    expect(model.asked).toHaveLength(0)
    // no word of this question is its name
    const { answer } = await ask('How much money do we make with people who complain?')
    expect(answer).toMatchObject({ result: 'no', no, connection: null })
    expect(model.asked).toHaveLength(1)
    expect(JSON.stringify(answer)).not.toContain('work it out')
    expect(JSON.stringify(model.asked[0])).toContain('The ERP is being moved.')
    const again = await countAgain(env, { orgId: w.x.A, userId: w.owner.userId, manages: true }, { connectionId: null, plan }, new AbortController().signal)
    expect(again).toMatchObject({ no })
    // a model that credits it for a number which has nothing of it hears that once
    const id = /\[([0-9a-f]{12})\] .{0,3}Turnover/.exec(JSON.stringify(model.asked[0]))?.[1]
    expect(id).toBeString()
    const all = { query: 'SELECT count(*) AS n FROM debtor', row: 'last', no_check: 'No other table has them.' }
    model.reset(first([['count_with_map', { ...all, notes: [id] }] as Call], [['count_with_map', all] as Call]))
    expect((await ask('How many debtors are in the books?')).answer).toMatchObject({ result: 'card' })
    expect(model.asked[1]!.talk.join(' ')).toContain('that does not count any more: ')
    model.reset(first([['count_with_map', { ...all, notes: [id] }] as Call], [['count_with_map', { ...all, notes: [id] }] as Call]))
    expect((await ask('How many debtors stand in the books?')).answer).toMatchObject({ result: 'no', no })
    expect(model.asked).toHaveLength(2)
  } finally {
    await w.approve('number/turnover')
  }
  model.reset(first([withMap()]))
  expect((await ask()).answer!.card!.value).toBe(openTurnover())
})

test('the page Quality counts again what was counted with the map, with the rights of whoever looks', async () => {
  model.reset(first([withMap()]))
  await ask()
  const plan = (await kept())[0]!.plan as never
  const again = await countAgain(env, { orgId: w.x.A, userId: w.owner.userId, manages: true }, { connectionId: null, plan }, new AbortController().signal)
  expect('card' in again && again.card).toMatchObject({ value: openTurnover(), across: { id: expect.any(String) } })
  await w.set(w.erp, { audience: { of: 'people', people: [w.owner.userId] } })
  const closed = await countAgain(env, { orgId: w.x.A, userId: w.editor.userId, manages: false }, { connectionId: null, plan }, new AbortController().signal)
  expect('no' in closed).toBeTrue()
})

test('a word with two meanings is what this person chose in a chat (USE-1): said to the model, counted anew after another choice, and no part of a measurement', async () => {
  for (const [id, times] of [['turnover-north', 1], ['turnover-south', 3]] as const) {
    await w.write(`number/${id}`, { ...(ENTRIES['number/turnover'] as object), title: 'Umsatz', formula: `sum(amount) * ${times}` })
    await w.approve(`number/${id}`)
  }
  const choose = (means: string) => app.deps.db.withOrg(w.x.A, (tx) => keepChoice(tx, w.editor.userId, { said: 'Umsatz', means }, new Date()))
  const counted = (name: string) => first([['count_with_map', { query: `SELECT ${name} FROM invoice i`, row: 'last' }] as Call])
  const said = 'This person has said before what they mean.'
  const asked = async (name: string, more: Parameters<typeof ask>[1] = {}) => { model.reset(counted(name)); const { answer } = await ask('Umsatz?', more); return [answer!.card?.value, model.asked.length, JSON.stringify(model.asked[0] ?? '').includes(said)] }
  await choose('number/turnover-north')
  expect(await asked('turnover_north')).toEqual([ALL, 1, true])
  expect(await asked('turnover_north')).toEqual([ALL, 0, false])
  await choose('number/turnover-south')
  expect(await asked('turnover_south')).toEqual([euros(INVOICES.reduce((sum, { cents }) => sum + cents * 3, 0)), 1, true])
  // what one person means is not what the map is measured by, nor what somebody else means
  expect((await asked('turnover_south', { isMeasured: true })).slice(1)).toEqual([1, false])
  expect((await asked('turnover_north', { who: w.admin })).slice(1)).toEqual([1, false])
})

test('who counts without a number of the company hears once what these numbers leave out, and once of another year than that of the question', async () => {
  for (const id of ['open-complaints', 'customers-who-complain']) {
    await w.write(`number/${id}`, { title: id.replaceAll('-', ' '), object: 'complaint', formula: id === 'open-complaints' ? 'count()' : 'count_different(account_no)', where: 'state == "open"' })
    await w.approve(`number/${id}`)
  }
  const open = COMPLAINTS.filter(({ state }) => state === 'open').length
  const all = withMap({ query: 'SELECT count(*) AS n FROM complaint', no_check: 'No other table has them.' })
  model.reset(first([all], [withMap({ query: 'SELECT open_complaints FROM complaint' })]))
  expect((await ask('How many complaints do we have?')).answer!.card).toMatchObject({ value: String(open) })
  expect(told()).toContain("most of them take only the rows of complaint with state = 'open', and this question says nothing about that. Take the number of the company that fits")
  // also where the rows are only looked for in another source, and who means all of them stays with it
  const some = withMap({ query: 'SELECT turnover * 1 AS t FROM invoice i JOIN debtor d ON d.customer_no = i.customer_no', no_check: 'One way.' })
  model.reset(first([withMap({ query: 'SELECT count(*) AS n FROM account a WHERE EXISTS (SELECT 1 FROM complaint c WHERE c.account_no = a.account_no)', no_check: 'One way.' })], [all]))
  expect((await ask('How many complained, whatever became of it?')).answer!.card).toMatchObject({ value: String(COMPLAINTS.length) })
  expect(model.asked).toHaveLength(2)
  model.reset(first([some]))
  expect((await ask('What is our turnover, once more?')).answer!.card).toMatchObject({ value: ALL })
  expect(model.asked).toHaveLength(1)

  // "how many accounts is that?" are those of the number before it, with all that it leaves out
  model.reset(first([withMap({ query: 'SELECT open_complaints FROM complaint' })]))
  const { id } = await ask('How many open complaints are there?')
  const accounts = withMap({ query: 'SELECT count(DISTINCT account_no) AS n FROM complaint', no_check: 'One way.', whole_question: 'How many open complaints are there, and how many accounts is that?' })
  const ofOpen = withMap({ query: 'SELECT account.account_no, open_complaints FROM complaint JOIN account ON account.account_no = complaint.account_no GROUP BY account.account_no HAVING open_complaints <> 0', row: 'how_many', whole_question: 'How many open complaints are there, and how many accounts is that?' })
  model.reset(first([accounts], [ofOpen]))
  const { answer: that } = await ask('How many accounts is that?', { follows: id })
  expect(told()).toContain('The question speaks of what the one before it counted, and that was open_complaints: open_complaints')
  expect(that!.card).toMatchObject({ value: String(new Set(COMPLAINTS.filter(({ state }) => state === 'open').map(({ customer }) => customer)).size), question: 'How many accounts is that? (How many open complaints are there?)' })
  expect(that!.card!.says ?? []).not.toContain('The question asks for more than this one number, and the rest is not here.')

  const now = w.x.w.clock.now
  w.x.w.clock.now = Date.parse('2026-12-31T12:00:00Z')
  try {
    model.reset(first([withMap({ query: "SELECT turnover FROM invoice WHERE during('last year')" })], [withMap({ query: "SELECT turnover FROM invoice WHERE during('2026')" })]))
    const { answer } = await ask('What did we turn over in 2026, all in all?')
    expect(told()).toContain('The question names a year, and query counts other days ("last year" is 2025-01-01 to 2025-12-31')
    expect(answer!.card).toMatchObject({ statement: expect.stringContaining("during('2026')") })
  } finally { w.x.w.clock.now = now }
})

/** Numbers of the company for this test alone: others count over the same tables. */
async function forNow(numbers: Record<string, Record<string, unknown>>): Promise<void> {
  for (const [id, number] of Object.entries(numbers)) {
    await w.write(`number/${id}`, { title: id.replaceAll('-', ' '), ...number })
    await w.approve(`number/${id}`)
  }
  onTestFinished(async () => { for (const id of Object.keys(numbers)) await w.map(w.admin, 'POST', `/entries/number/${id}`, { decision: 'stop', revision: (await w.map(w.admin, 'GET', `/entries/number/${id}`)).revision, note: 'Made up' }) })
}
test('who puts one of two conditions right and forgets the other hears of that one again', async () => {
  const north = { object: 'account', formula: 'count()', where: 'region == "North"' }
  await forNow({ 'accounts-up-there': north, 'names-up-there': { ...north, formula: 'count_different(name)' } })
  const asked = (ofAccount: string, ofComplaint: string) => withMap({ query: `SELECT count(*) AS n FROM complaint t WHERE EXISTS (SELECT 1 FROM account a WHERE a.account_no = t.account_no${ofAccount})${ofComplaint}`, no_check: 'One way.' })
  const [none, one, both] = [asked('', ''), asked('', " AND t.state = 'open'"), asked(" AND a.region = 'North'", " AND t.state = 'open'")]
  model.reset(first([none], [one], [both]))
  const right = (await ask('How many complaints have accounts, all in all?')).answer!.card!.value
  expect(told(model.asked[1]!)).toMatch(/rows of complaint with state = 'open'.*rows of account with region = 'North'/s)
  const again = told(model.asked[2]!).split('\n===\n').at(-1)!
  expect([again.includes("rows of account with region = 'North'"), again.includes('rows of complaint with'), Number(right) > 0]).toEqual([true, false, true])
  // who means all of them, or stays with the one, is taken at its word
  for (const [at, calls] of [[none, none], [none, one, one]].entries()) {
    model.reset(first(...calls.map((call) => [call])))
    expect((await ask(`How many complaints have accounts, all in all, version ${at}?`)).answer!.result).toBe('card')
    expect(model.asked).toHaveLength(calls.length)
  }
})
test('days that begin with something that the number never reads: the model hears once what its sentence says', async () => {
  await forNow({ 'days-since-the-invoice': { description: 'How old an invoice is today.', object: 'invoice', formula: 'average(days_between(sent_on, today()))', unit: 'days' } })
  const days = withMap({ query: 'SELECT days_since_the_invoice FROM invoice', unit: 'days' })
  model.reset(first([days], [days]))
  expect((await ask('How many days passed from the customer to the invoice?')).answer!.result).toBe('card')
  expect(told(model.asked[1]!)).toContain('The question counts from the "customer" on, and query never looks at customer: what it counts begins with something else. Hold this against the question: days_since_the_invoice')
  expect(model.asked).toHaveLength(2)
  model.reset(first([days]))
  expect((await ask('How many days have passed since the invoice?')).answer!.result).toBe('card')
  expect(model.asked).toHaveLength(1)
})
test('a time that only says which rows are looked for, and rows that most numbers leave out among them: each is said once, and stands on the card of whoever means it so', async () => {
  const withInvoice = (more: string): Call => withMap({ query: `SELECT turnover FROM invoice i JOIN debtor d ON d.customer_no = i.customer_no WHERE ${more}EXISTS (SELECT 1 FROM invoice j WHERE j.customer_no = d.customer_no AND during(j.sent_on, '2026-Q4'))` })
  const question = 'What is the turnover with customers who bought something in the last quarter of 2026?'
  model.reset(first([withInvoice('')], [withInvoice("during('2026-Q4') AND ")]))
  expect((await ask(question)).answer!.card).toMatchObject({ statement: expect.stringContaining("WHERE during('2026-Q4') AND EXISTS") })
  expect(told()).toContain('Counted over all days: the time in this query chooses only among the rows of invoice, and "Turnover" has none here. A time inside of EXISTS says only which rows are looked for. Put it into WHERE of the query itself too')
  expect(model.asked).toHaveLength(2)
  model.reset(first([withInvoice('')], [withInvoice('')]))
  const all = (await ask(`${question} Of all years, please.`)).answer!.card!
  expect(all.says).toEqual(['Counted over all days: the time in this query chooses only among the rows of invoice, and "Turnover" has none here.'])
  const late = new Set(INVOICES.filter(({ no }) => no % 12 > 8).map(({ customer }) => customer))
  expect(all.value).toBe(euros(INVOICES.filter(({ customer }) => late.has(customer)).reduce((sum, { cents }) => sum + cents, 0)))

  for (const id of ['complaints-now', 'complaining-now']) {
    await w.write(`number/${id}`, { title: id.replaceAll('-', ' '), object: 'complaint', formula: id === 'complaints-now' ? 'count()' : 'count_different(account_no)', where: 'state == "open"' })
    await w.approve(`number/${id}`)
  }
  model.reset(first([withMap({ query: OPEN.replace(" AND t.state = 'open'", '') })], [withMap()]))
  expect((await ask()).answer!.card).toMatchObject({ value: openTurnover() })
  expect(told()).toContain("Looked for among all rows of complaint: most numbers of the company take only those with state = 'open', and this question says nothing about that. Write these conditions inside of EXISTS too.")
})
describe('how something stood on a day that is over (#2481)', () => {
  const HELD = "SELECT held FROM invoice"
  const [AT_JUNE, WRITTEN] = ["WHERE sent_on < '2026-07-01' AND (held_until IS NULL OR held_until >= '2026-07-01')", "WHERE during(sent_on, '2026-06-30')"]
  const says = '"Held" goes by "Held until" as it is today. The time here goes by "Sent on".'
  const byHand = (where: string, more = '') => withMap({ query: `SELECT count(*) AS held FROM invoice ${where}${more}`, unit: 'invoices', row: 'last', no_check: 'One way.' })
  const asNumber = (where = '') => withMap({ query: `${HELD} ${where}`.trim(), row: 'last' })
  const NOBODY = ['cannot_answer', { reasons: [{ why: 'missing', of: null }], closest: [] }] as Call
  const stop = async (id: string) => w.map(w.admin, 'POST', `/entries/${id}`, { decision: 'stop', revision: (await w.map(w.admin, 'GET', `/entries/${id}`)).revision, note: 'Made up' })
  let before: Record<string, unknown>
  beforeAll(async () => {
    const { content } = await w.map(w.editor, 'GET', '/entries/object/invoice')
    before = content
    const may = { agents_may: ['show', 'group'] }
    await w.change('object/invoice', { fields: { ...content.fields, sent_on: { ...content.fields.sent_on, title: 'Sent on' }, held_until: { type: 'string', format: 'date', nullable: true, title: 'Held until', ...may } } })
    await w.write('number/held', { title: 'Held', description: 'Invoices that we hold back.', object: 'invoice', formula: 'count()', where: 'is_missing(held_until)' })
    await w.approve('number/held')
  }, 60_000)
  afterAll(async () => {
    await stop('number/held')
    await w.change('object/invoice', { fields: before.fields })
  }, 60_000)
  // every third one is held until today, and every third one was until 10 August
  const held = (by: string) => INVOICES.filter(({ no }) => `2026-${String(1 + (no % 12)).padStart(2, '0')}-15` < by && (no % 3 === 0 || (no % 3 === 1 && by <= '2026-08-10'))).length

  test('a number of today with that day beside it: the model hears how it reads for another day, and counts that', async () => {
    model.reset(first([asNumber(WRITTEN)], [byHand(AT_JUNE)]))
    const { card } = (await ask('How many held invoices did we have at the end of June 2026?')).answer!
    expect([Number(card!.value), card!.says ?? []]).toEqual([held('2026-07-01'), []])
    expect(held('2026-07-01')).toBeGreaterThan(0)
    expect(told()).toContain(`${says} It says how things are today. How it was on 2019-08-14, when that day was over: SELECT count(*) FROM invoice WHERE sent_on < '2019-08-15' AND (held_until IS NULL OR held_until >= '2019-08-15').`)
  })
  test('a number with both days in it, of which the question moves the first one: what was paid since would be missing', async () => {
    await w.write('number/late', { title: 'Late', object: 'invoice', formula: 'count()', where: 'sent_on < today() and is_missing(held_until)' })
    await w.approve('number/late')
    const late = (where: string) => withMap({ query: `SELECT late FROM invoice WHERE ${where}`, unit: 'invoices', row: 'last' })
    model.reset(first([late("sent_on < '2026-07-01' AND (held_until IS NULL OR held_until >= '2026-07-01')")], [byHand(AT_JUNE)]))
    expect(Number((await ask('How many invoices were late on 30 June 2026?')).answer!.card!.value)).toBe(held('2026-07-01'))
    expect(told()).toContain('late takes only what has not ended until today, also with these conditions beside it, so what ended since then is missing. Write no late in query, and count the rows themselves in its place: SELECT count(*) FROM invoice WHERE sent_on < \'2019-08-14\' AND (held_until IS NULL OR held_until >= \'2019-08-15\'). Any other day in the same way')
    // nobody is told so who asks for what is late for so long today
    model.reset(first([late("sent_on < '2026-07-01'")], [late("sent_on < '2026-07-01'")]))
    const { card } = (await ask('How many invoices are late for more than 180 days?')).answer!
    expect(told()).not.toContain('as it is today')
    await stop('number/late')
    expect([Number(card!.value), card!.says?.filter((note) => note.includes('as it is today')) ?? []]).toEqual([INVOICES.filter(({ no }) => no % 12 < 6 && no % 3 === 0).length, []])
  })
  test('month by month: a split by the month is of what began in it, and the model hears how to ask for the end of each', async () => {
    const split = withMap({ query: "SELECT date_trunc('month', sent_on) AS month, count(*) FILTER (WHERE held_until IS NULL OR held_until >= '2027-01-02') AS held FROM invoice WHERE during(sent_on, '2026') GROUP BY 1", unit: 'invoices' })
    const at = (day: string, number = 'count(*)') => `${number} FILTER (WHERE sent_on < '${day}' AND (held_until IS NULL OR held_until >= '${day}'))`
    const each = (number?: string) => withMap({ query: `SELECT ${at('2026-07-01', number)} AS june, ${at('2026-09-01', number)} AS august FROM invoice`, unit: 'invoices', no_check: 'One way.' })
    model.reset(first([split], [each('held')], [each()]))
    const { card } = (await ask('How did the held invoices develop in 2026, month by month?')).answer!
    expect([card!.points!.series[0]!.values.map(Number), card!.says ?? []]).toEqual([[held('2026-07-01'), held('2026-09-01')], []])
    expect(told()).toContain('"Invoice" goes by "Held until" as it is today. The time here goes by "Sent on". So each line is of what began in that time, and not of how many there were at its end.')
    expect(told()).toContain('held takes only what has not ended until today, also with these conditions beside it')
    // what is counted stays what it was: a model that read `count(*)` here counted the letters about claims in place of the claims
    expect(told()).toContain("no GROUP BY: the same count or sum with FILTER (WHERE began < '2026-02-01'")
    // and nobody who counts so is sent back to the number of this name
    expect(told()).not.toContain('the company has a number of this name')
  })
  test('whoever stays with it gets the sentence on the card, by hand too', async () => {
    for (const [query, of] of [[asNumber("WHERE during(sent_on, '2026-06')"), says], [byHand("WHERE during(sent_on, '2026-06') AND held_until IS NULL"), says.replace('"Held" goes', '"Invoice" goes')]] as const) {
      model.reset(first([query], [query], [query]))
      const { card } = (await ask(`Which of June 2026 are held ${of.length}?`)).answer!
      expect(card!.says).toContain(of)
      expect(noteInWords(of, 'de', (key, values) => `${key} ${JSON.stringify(values)}`)).toContain('dataAnswer.says.asOfToday')
    }
  })
  test('the number without the time that the question names: told once, and then the card says that it is about now', async () => {
    model.reset(first([asNumber()], [asNumber()]))
    const { card } = (await ask('How many held invoices did we have three months ago?')).answer!
    expect(told()).toContain('The question names a time ("three months ago"), and held has none. It says how things are today.')
    expect(card!.says).toEqual(['The question names "three months ago", and nothing here is of that time: it counts what is there now.', 'Not counted here: rows of "Invoice" that have "Held until".'])
    // nobody is told so who asks about now
    model.reset(first([asNumber()]))
    expect((await ask('How many invoices are held?')).answer!.card!.says).toEqual(['Not counted here: rows of "Invoice" that have "Held until".'])
  })
  test('who says that nobody knows it hears once that it can be counted, and for a state nobody is sent on', async () => {
    model.reset(first([NOBODY], [byHand(AT_JUNE)]))
    expect(Number((await ask('How many held invoices were there on 30 June 2026?')).answer!.card!.value)).toBe(held('2026-07-01'))
    expect(told()).toContain('The map has held, and both days that it takes. It says how things are today. How it was on 2019-08-14')
    model.reset(first([NOBODY], [NOBODY]))
    expect((await ask('How many held invoices were there on 30 June 2025?')).answer!.result).toBe('none')
    await w.write('number/waiting-now', { title: 'Waiting tickets', object: 'complaint', formula: 'count()', where: 'state == "open"' })
    await w.approve('number/waiting-now')
    model.reset(first([withMap({ query: 'SELECT waiting_now FROM complaint', row: 'last' })], [NOBODY]))
    expect((await ask('How many waiting tickets did we have a year ago?')).answer!.result).toBe('none')
    expect(told()).toContain('No day says since when "state" is as it is, so how many there were on a day that is over is not known here. What is of a month is counted as with any other number. When the question asks how many there were at that time, nobody knows it: end with cannot_answer, missing.')
    await stop('number/waiting-now')
  })
  test('who asks back what to compare instead, because nothing of that day stands there, hears once that both days do', async () => {
    const back = ['ask_back', { question: 'Held exists only for today. What should I compare instead?', options: ['Held today', 'Invoices of June 2026'] }] as Call
    model.reset(first([back], [byHand(AT_JUNE)]))
    expect(Number((await ask('How many held invoices did we have as June 2026 ended?')).answer!.card!.value)).toBe(held('2026-07-01'))
    expect(told()).toContain('So nobody has to be asked how it was on another day. When the question can mean two things for another reason, ask that.')
    model.reset(first([back], [back]))
    expect((await ask('How many held invoices did we have when June 2026 was over?')).answer!.result).toBe('which')
  })
  test('a pair of brackets is forgotten, and everything that is held would count: the model is asked for them before the source is', async () => {
    const torn = "WHERE held_until IS NULL OR held_until >= '2026-07-01' AND sent_on < '2026-07-01'"
    model.reset(first([byHand(torn)], [byHand(AT_JUNE)]))
    const { answer, steps } = await ask('How many held invoices were there at the end of June 2026, all in all?')
    expect([Number(answer!.card!.value), answer!.card!.says ?? []]).toEqual([held('2026-07-01'), []])
    expect(told()).toContain('AND binds before OR, and here "held_until" stands on both sides of OR without brackets')
    expect(steps).toBeDefined()
    // whoever never writes them gets no number
    model.reset(first([byHand(torn)], [byHand(torn)], [byHand(torn)], [byHand(torn)], [byHand(torn)], [byHand(torn)]))
    expect((await ask('How many held invoices were there by the end of June 2026?')).answer!.card).toBeNull()
  })
  test('only what came on that one day: the model hears that what was there before is missing, and the card says so when it stays', async () => {
    const [of, upTo] = ["WHERE during(sent_on, '2026-06-15') AND (held_until IS NULL OR held_until >= '2026-06-16')", "WHERE sent_on < '2026-06-16' AND (held_until IS NULL OR held_until >= '2026-06-16')"]
    const note = 'Only what has a "Sent on" from 2026-06-15 to 2026-06-15 counts here. What was there before is left out, also when it had not ended by then.'
    model.reset(first([byHand(of)], [byHand(upTo)]))
    const { card } = (await ask('How many held invoices did we have on 15 June 2026?')).answer!
    expect([Number(card!.value), card!.says ?? []]).toEqual([held('2026-06-16'), []])
    expect(told()).toContain(`${note} When the question asks how many there were on that day, take all that had begun by then`)
    model.reset(first([byHand(of)], [byHand(of)]))
    expect((await ask('How many invoices of 15 June 2026 were held that evening?')).answer!.card!.says).toEqual([note])
    for (const language of ['en', 'de', 'ja']) expect(noteInWords(note, language, (key, values) => `${key} ${JSON.stringify(values)}`)).toContain('dataAnswer.says.cameThen {"by":"Sent on","time":"')
  })
  test('one CASE for the end of each month: an invoice that was held through several of them stood in the first one alone', async () => {
    const at = (day: string) => `sent_on < '${day}' AND (held_until IS NULL OR held_until >= '${day}')`
    const inOne = withMap({ query: `SELECT CASE WHEN ${at('2026-07-01')} THEN '2026-06' WHEN ${at('2026-09-01')} THEN '2026-08' END AS month, count(*) AS held FROM invoice GROUP BY 1`, unit: 'invoices', no_check: 'One way.' })
    const each = withMap({ query: `SELECT count(*) FILTER (WHERE ${at('2026-07-01')}) AS june, count(*) FILTER (WHERE ${at('2026-09-01')}) AS august FROM invoice`, unit: 'invoices', no_check: 'One way.' })
    model.reset(first([inOne], [each]))
    const { card } = (await ask('How many held invoices were there at the end of June and of August 2026?')).answer!
    expect(card!.points!.series[0]!.values.map(Number)).toEqual([held('2026-07-01'), held('2026-09-01')])
    expect(told()).toContain('A row counts only in the first WHEN that fits it, and what was there on several of these days belongs to each of them.')
  })
  test('"more than at the end of August" is held against now: one number of the two is no answer', async () => {
    const both = withMap({ query: "SELECT count(*) FILTER (WHERE held_until IS NULL) AS now, count(*) FILTER (WHERE sent_on < '2026-09-01' AND (held_until IS NULL OR held_until >= '2026-09-01')) AS august FROM invoice", unit: 'invoices', row: 'all', no_check: 'One way.' })
    model.reset(first([byHand(AT_JUNE.replaceAll('2026-07-01', '2026-09-01'))], [both]))
    const { card } = (await ask('Do we have more held invoices now than at the end of August 2026?')).answer!
    expect(card!.points!.series[0]!.values.map(Number)).toEqual([INVOICES.filter(({ no }) => no % 3 === 0).length, held('2026-09-01')])
    expect(told()).toContain('"Than three months ago" holds that day against now')
  })
  test('"now" that counts everything there ever was, a month that ends a day early, and a split by the month: each is said once, and who stays with it gets its answer', async () => {
    const at = (day: string): string => `count(*) FILTER (WHERE sent_on < '${day}' AND (held_until IS NULL OR held_until >= '${day}'))`
    const two = (now: string, then: string) => withMap({ query: `SELECT ${now} AS now, ${then} AS august FROM invoice`, unit: 'invoices', row: 'all', no_check: 'One way.' })
    const open = INVOICES.filter(({ no }) => no % 3 === 0).length
    const more = (than: string): string => `Do we have more held invoices now than ${than} August 2026?`
    const values = async (question: string): Promise<number[]> => (await ask(question)).answer!.card!.points!.series[0]!.values.map(Number)
    model.reset(first([two('count(*)', at('2026-09-01'))], [two('count(*) FILTER (WHERE held_until IS NULL)', at('2026-09-01'))]))
    expect([await values(more('at the end of')), told().includes('the other one counts everything that there ever was')]).toEqual([[open, held('2026-09-01')], true])
    model.reset(first([two('count(*)', at('2026-09-01'))], [two('count(*)', at('2026-09-01'))]))
    expect(await values(more('when it was the end of'))).toEqual([INVOICES.length, held('2026-09-01')])
    model.reset(first([two('count(*) FILTER (WHERE held_until IS NULL)', at('2026-08-31'))], [two('count(*) FILTER (WHERE held_until IS NULL)', at('2026-09-01'))]))
    expect([await values(more('on the last evening of')), told().includes("For the end of that month write '2026-09-01' in both places")]).toEqual([[open, held('2026-09-01')], true])
    const months = withMap({ query: "SELECT month(sent_on) AS m, count(*) AS held FROM invoice WHERE during(sent_on, '2026') AND (held_until IS NULL OR month(held_until) > month(sent_on)) GROUP BY 1 ORDER BY 1", unit: 'invoices', no_check: 'One way.' })
    const each = withMap({ query: `SELECT ${at('2026-07-01')} AS june, ${at('2026-08-01')} AS july, ${at('2026-09-01')} AS august FROM invoice`, unit: 'invoices', row: 'all', no_check: 'One way.' })
    model.reset(first([months], [each]))
    expect([await values('How many held invoices were there at the end of June, July and August 2026?'), told().includes('count again as it is')]).toEqual([['2026-07-01', '2026-08-01', '2026-09-01'].map(held), true])
  })
})
test('a list of as many names as a question may have is asked of its source', async () => {
  for (const n of [45, 200]) {
    const names = Array.from({ length: n }, (_, at) => `'C-${String(at + 1).padStart(6, '0')}'`).join(', ')
    model.reset(first([withMap({ query: `SELECT count(*) AS accounts FROM account WHERE account_no IN (${names})`, no_check: 'One way.', unit: 'accounts' })]))
    expect([n, (await ask(`How many accounts are there of these ${n}?`)).answer]).toMatchObject([n, { card: { value: String(n) } }])
  }
})

test('nothing before the first row of a source is no 0, and nothing after it is one', async () => {
  await w.write('number/invoices', { title: 'Invoices', object: 'invoice', formula: 'count()', day: 'sent_on' })
  await w.approve('number/invoices')
  const counts = (days: string): string[] => [`SELECT invoices FROM invoice WHERE during('${days}')`, `SELECT count(*) AS n FROM invoice i WHERE during(i.sent_on, '${days}')`]
  for (const [at, query] of counts('2025').entries()) {
    model.reset(first([withMap({ query, no_check: 'One way.' })]))
    const { answer } = await ask(`How many invoices were there in 2025, ${at}?`)
    expect(answer).toMatchObject({ result: 'no', no: { why: 'no_rows', message: 'The first row of what was counted is of 2026-01-15. Nothing is known here of the time before, so there is no number of it. 0 would be a wrong one.' } })
    expect(model.asked).toHaveLength(1)
  }
  // and the sum of a year before the first row is empty: as little is known of it
  for (const [at, query] of ["SELECT turnover FROM invoice WHERE during('2025')", "SELECT avg(amount) AS n FROM invoice WHERE during(sent_on, '2025')"].entries()) {
    model.reset(first([withMap({ query, unit: 'EUR', no_check: 'One way.' })]))
    expect([query, (await ask(`What did an invoice come to on average in 2025, ${at}?`)).answer]).toMatchObject([query, { result: 'no', no: { why: 'no_rows', message: expect.stringContaining('is of 2026-01-15') } }])
    expect(model.asked).toHaveLength(1)
  }
  // between its rows the source is asked and has none, and the model hears just this
  const mean = (days: string): Call => withMap({ query: `SELECT avg(amount) AS n FROM invoice WHERE during(sent_on, '${days}')`, unit: 'EUR', no_check: 'One way.' })
  model.reset(first([mean('2026-01-16 to 2026-02-14')], [mean('2026-02')], [mean('2026-02')]))
  expect((await ask('What did an invoice come to on average from 16 January to 14 February 2026?')).answer!.result).toBe('card')
  expect(told()).toContain('The database was asked and has no value for this now')
  // the same when the query writes the days out, whichever way
  for (const [at, where] of ['year(sent_on) = 2025', "sent_on BETWEEN '2025-01-01' AND '2025-12-31'", "sent_on >= '2025-01-01' AND sent_on < '2026-01-01'"].entries()) for (const query of [`SELECT invoices FROM invoice WHERE ${where}`, `SELECT count(*) AS n FROM invoice WHERE ${where}`]) {
    model.reset(first([withMap({ query, no_check: 'One way.' })]))
    expect([query, (await ask(`How many invoices were there in 2025, way ${at}?`)).answer]).toMatchObject([query, { result: 'no', no: { why: 'no_rows', message: expect.stringContaining('is of 2026-01-15') } }])
  }
  // after the last row it is a 0 in these ways too
  for (const where of ["sent_on >= '2027-01-01'", 'year(sent_on) = 2027']) {
    model.reset(first([withMap({ query: `SELECT invoices FROM invoice WHERE ${where}`, no_check: 'One way.' })]))
    expect([where, (await ask('How many invoices were there in 2027?')).answer!.card?.value]).toEqual([where, '0'])
  }
  for (const [days, value] of [['2027', '0'], ['2025 to 2026', String(INVOICES.length)], ['2026-01-16 to 2026-02-14', '0']] as const) for (const [at, query] of counts(days).entries()) {
    model.reset(first([withMap({ query, no_check: 'One way.' })]))
    expect([days, (await ask(`How many invoices were there in ${days}, ${at}?`)).answer!.card?.value]).toEqual([days, value])
  }
}, 30_000)
test('0 for the last days says up to when the table goes, in one way and in two, and says it once', async () => {
  const query = "SELECT count(*) AS n FROM invoice i WHERE during(i.sent_on, 'this week')"
  // the newest invoice is of 15 December 2026
  const ends = /^(?:The newest "sent_on" of the rows of "Invoice" is 2026-12-15, so there is none of|No row of "Invoice" has a "sent_on" in the last 12 months, so there is none of) /
  for (const way of [{ no_check: 'One way.' }, { check_query: "SELECT count(i.no) AS n FROM invoice i WHERE during(i.sent_on, 'this week')" }]) {
    await w.sql`delete from company_map_asked`
    model.reset(first([withMap({ query, ...way })]))
    const { card } = (await ask('How many invoices are there this week?')).answer!
    expect([card?.value, (card?.says ?? []).filter((one) => ends.test(one)).length]).toEqual(['0', 1])
  }
})
describe('two numbers of which one has no day', () => {
  const ASKED = 'How much did each region buy in December 2026, and how many complaints did they have?'
  const REGIONS = ` FROM customer GROUP BY region`
  const DECEMBER = `turnover FILTER (WHERE during('2026-12')) AS december_turnover`
  beforeAll(async () => { 
    await w.write('number/complaints', { title: 'Complaints', object: 'complaint', formula: 'count()' })
    await w.write('number/letters-sent', { title: 'Letters sent', object: 'invoice', formula: 'count()', day: 'sent_on' })
    for (const id of ['complaints', 'letters-sent']) await w.approve(`number/${id}`)
  })

  test('the time of one leaves the other one alone, and the card names the other one as people do', async () => {
    model.reset(first([withMap({ query: `SELECT region, ${DECEMBER}, complaints${REGIONS}`, row: 'all', value_column: 'december_turnover', period: 'December 2026' })]))
    const { card } = (await ask(ASKED)).answer!
    expect(card).toMatchObject({ checkedNumber: 'turnover', period: 'December 2026', says: ['Only "Turnover" stands here. Ask for this by itself: "Complaints".'] })
    expect(model.asked).toHaveLength(1)
  })
  test('a number of all times never stands under the month of the other one', async () => {
    const call = withMap({ query: `SELECT region, ${DECEMBER}, complaints${REGIONS}`, row: 'all', value_column: 'complaints', period: 'December 2026' })
    model.reset(first([call], [call]))
    const { card } = (await ask(ASKED)).answer!
    expect(told()).toContain('the number that the card would show counts everything that there ever was')
    expect(card).toMatchObject({ checkedNumber: 'complaints', period: null, says: ['"Complaints" counts all days here: only another number of this answer has the time of the question.', 'Only "Complaints" stands here. Ask for this by itself: "Turnover".'] })
    expect(card!.points!.series[0]!.values.reduce((sum, value) => sum + Number(value), 0)).toBe(COMPLAINTS.length)
  })
  test('of two numbers that stand on the card both, the time is the one of both of them or none', async () => {
    const both = async (query: string) => {
      const call = withMap({ query, row: 'last', period: 'December 2026' })
      model.reset(first([call], [call]))
      const { card } = (await ask(`How many letters were sent in December 2026, and how many complaints came, ${query.length}?`)).answer!
      return [card!.period, card!.points!.labels, model.asked.length]
    }
    expect(await both("SELECT letters_sent FILTER (WHERE during('2026-12')) AS sent, complaints FROM customer")).toEqual([null, ['Letters sent', 'Complaints'], 2])
    expect(await both("SELECT letters_sent FILTER (WHERE during('2026-12')) AS sent, letters_sent FILTER (WHERE during('2026-11')) AS sent_before FROM customer")).toEqual(['December 2026', ['sent', 'sent before'], 2])
    // the complaints of the question are missing in that one, and the model heard it once
    expect(told()).toContain('and query never looks at complaint')
  })
  test('two times of one number keep the names that tell them apart', async () => {
    model.reset(first([withMap({ query: `SELECT region, ${DECEMBER}, turnover FILTER (WHERE during('2026-11')) AS november_turnover${REGIONS}`, row: 'all', value_column: 'december_turnover', period: 'December 2026' })]))
    expect((await ask('How much did each region buy in December 2026 and in November 2026?')).answer!.card!.says).toEqual(['Only "december turnover" stands here. Ask for this by itself: "november turnover".'])
  })
})

test('customers counted by a number of which one of them can have two: said once to the model, and on the card of whoever means the numbers', async () => {
  // customer 2 had the number 1 before, and the map says that the old row names the new one
  await w.erpShop.admin.query(`update sales.debtors set new_no = '${debtorNo(2)}' where customer_no = '${debtorNo(1)}'`)
  const [{ fields }, part] = [ENTRIES['object/debtor'] as { fields: object }, { object: 'debtor', key: 'customer_no', zeros: 'none', moved_to: 'new_no' }]
  await w.change('object/debtor', { fields: { ...fields, new_no: { type: 'string', nullable: true, description: 'Its new number.', agents_may: ['show', 'join'] }, came_on: { type: 'string', format: 'date', description: 'Since when.', agents_may: ['show', 'group'] } } })
  await w.change('thing/customer', { in: { ...(ENTRIES['thing/customer'] as { in: object }).in, erp: part } })
  const byNumber = withMap({ query: 'SELECT count(DISTINCT i.customer_no) AS n FROM invoice i', no_check: 'One way.' })
  // everything that can be wrong with one query is said at once, so that the steps are left for the answer
  model.reset(first([withMap({ query: 'SELECT i.no, count(DISTINCT i.customer_no) AS n FROM invoice i WHERE i.no <= 3 GROUP BY i.no', row: 'all' })], [withMap({ query: 'SELECT 100 * turnover FILTER (WHERE amount > 20) / turnover AS share FROM invoice' })]))
  expect((await ask('How much of our turnover, in percent, is from customers?')).answer!.card).toMatchObject({ statement: expect.stringContaining('100 * turnover') })
  for (const hint of ['No number of the company stands in query', 'Counted by "customer_no" of invoice', 'The question asks for one number', 'The question asks for a share']) expect(told()).toContain(hint)
  expect(model.asked).toHaveLength(2)
  const byCustomer = withMap({ query: 'SELECT count(DISTINCT c.account_no) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no', no_check: 'One way.' })
  model.reset(first([byNumber], [byCustomer]))
  expect((await ask('How many different customers bought something?')).answer!.card).toMatchObject({ value: String(CUSTOMERS - 1) })
  expect(told()).toContain('Counted by "customer_no" of invoice: two of them can stand for one and the same of "Customer", and then it counts twice. To count each once, join customer and take customer.account_no. When these numbers themselves are meant, count again as it is.')
  model.reset(first([byNumber], [byNumber]))
  const { card } = (await ask('How many customer numbers of the ERP have an invoice?')).answer!
  expect(card).toMatchObject({ value: String(CUSTOMERS), says: [expect.stringContaining('then it counts twice')] })
  expect(model.asked).toHaveLength(2)
  // nobody came before 2020, so they have no invoice: this 0 says nothing of the time of the invoices, which begin in 2026
  await w.write('number/bills', { title: 'Bills', object: 'invoice', formula: 'count()', day: 'sent_on' })
  await w.approve('number/bills')
  for (const where of ["during(d.came_on, '2019')", "d.came_on <= '2019-12-31'", 'year(d.came_on) = 2019']) {
    model.reset(first([withMap({ query: `SELECT bills FROM invoice i JOIN debtor d ON d.customer_no = i.customer_no WHERE ${where}` })]))
    expect([where, (await ask('How many invoices have the customers who came in 2019?')).answer]).toMatchObject([where, { result: 'card', card: { value: '0' } }])
  }
})

test('a number of today below a question for a year that is over: the model hears that nobody kept it, and who stays with it gets the sentence beside the number', async () => {
  const debtors = withMap({ query: 'SELECT count(*) AS n FROM debtor', no_check: 'One way.' })
  model.reset(first([debtors], [['cannot_answer', { reasons: [{ why: 'missing', of: 'customers at the end of 2025' }], closest: [] }] as Call]))
  expect((await ask('How many debtors did we have on 31 December 2025?')).answer).toMatchObject({ result: 'none', card: null })
  expect(told()).toContain('nobody kept how it was in 2025: end with cannot_answer, and say that this is missing.')
  model.reset(first([debtors], [debtors]))
  const { card } = (await ask('How many debtors were there in 2025?')).answer!
  expect(card).toMatchObject({ kind: 'number', says: ['The question names 2025, and nothing here is of that time: it counts what is there now.'] })
  expect(model.asked).toHaveLength(2)
  // also when it is counted once more without a model
  w.x.w.clock.now += 61_000
  model.reset()
  expect((await ask('How many debtors were there in 2025?')).answer).toMatchObject({ isAgain: true, card: { says: card!.says } })
  // and nothing of it where the query has the time, or the year goes on
  for (const [question, query] of [['What was our turnover in 2025?', "SELECT turnover FROM invoice WHERE during('2026')"], [`How many debtors do we have in ${new Date(w.x.w.clock.now).getUTCFullYear()}?`, 'SELECT count(*) AS n FROM debtor']] as const) {
    model.reset(first([withMap({ query, no_check: 'One way.' })], [withMap({ query, no_check: 'One way.' })]))
    expect([question, ((await ask(question)).answer!.card?.says ?? []).filter((one) => one.includes('The question names'))]).toEqual([question, []])
  }
})

test('0, because a text of the query stands in no row: the model looks how it is written, and who stays with it gets the reason beside the 0', async () => {
  const of = (where: string) => withMap({ query: `SELECT count(*) AS n FROM complaint t WHERE ${where}`, no_check: 'One way.' })
  const says = (text: string, field = 'state', table = 'Complaint') => `No row of "${table}" has "${text}" as "${field}", and so this counts to 0.`
  model.reset(first([of("t.state = 'Opened'")], [['look_with_map', { title: 'The states', query: 'SELECT state, count(*) AS n FROM complaint GROUP BY state' }]], [of("t.state = 'open'")]))
  expect((await ask('How many complaints are opened?')).answer!.card).toMatchObject({ value: String(COMPLAINTS.filter(({ state }) => state === 'open').length) })
  expect(told(model.asked[1]!)).toContain(`${says('Opened')} It can be written in another way there.`)
  model.reset(first([of("t.state = 'lost'")], [of("t.state = 'lost'")]))
  expect((await ask('How many complaints are lost?')).answer!.card).toMatchObject({ value: '0', says: [says('lost')] })
  // the name of a customer that is looked for beside a number of the company, and in rows that only choose
  for (const [question, query, text, field, table] of [
    ['What is our turnover in Atlantis?', "SELECT turnover FROM customer WHERE region = 'Atlantis'", 'Atlantis', 'region', 'Customer'],
    ['What is our turnover with customers of lost complaints?', "SELECT turnover FROM customer c WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no AND t.state = 'lost')", 'lost', 'state', 'Complaint'],
  ] as const) {
    model.reset(first([withMap({ query })], [withMap({ query })]))
    const { answer } = await ask(question)
    expect([question, told()]).toEqual([question, expect.stringContaining(says(text, field, table))])
    if (answer!.card) expect([question, answer!.card]).toMatchObject([question, { value: '0', says: expect.arrayContaining([says(text, field, table)]) }])
  }
  // of a list a row has to have one, and none of it is there: in the one and in the other writing
  for (const where of ["t.state IN ('lost', 'gone')", "(t.state = 'lost' OR t.state = 'gone')"]) {
    const any = 'No row of "Complaint" has one of "lost", "gone" as "state", and so this counts to 0.'
    model.reset(first([of(where)], [of(where)]))
    const { card } = (await ask(`How many complaints are lost or gone (${where.length})?`)).answer!
    expect([where, told()]).toEqual([where, expect.stringContaining(`${any} It can be written in another way there.`)])
    expect([where, card]).toMatchObject([where, { value: '0', says: [any] }])
  }
  // every text is there: this 0 is one, and nobody is told anything. Also what is not wanted, and one of several, can be missing
  for (const [n, where] of ["t.state = 'open' AND t.id < 0", "t.state <> 'lost' AND t.id < 0", "t.state IN ('open', 'lost') AND t.id < 0", "t.id < 0 AND NOT EXISTS (SELECT 1 FROM account a WHERE a.account_no = t.account_no AND a.region = 'Atlantis')", "(t.state = 'lost' OR t.account_no = 'nobody') AND t.id < 0"].entries()) {
    model.reset(first([of(where)], [of(where)], [of(where)]))
    const { card } = (await ask(`How many complaints are of kind ${'ABCDE'[n]}?`)).answer!
    expect([where, card?.value, (card?.says ?? []).filter((one) => one.startsWith('No row of'))]).toEqual([where, '0', []])
  }
})

test('0, because the source writes the word of an approved number in another way now: it is said beside the 0, and no model is sent around the number', async () => {
  for (const [id, more] of [['open-cases', { object: 'complaint', formula: 'count()', where: 'state == "open"' }], ['share-open', { object: 'complaint', formula: 'count(state == "open") / count()' }], ['open-of-all', { thing: 'customer', formula: 'open_cases' }], ['more-open', { object: 'complaint', formula: 'count(state == "open") - count(state == "open")' }]] as const) {
    await w.write(`number/${id}`, { title: `The ${id.replace('-', ' ')}`, description: 'Made up.', ...more })
    await w.approve(`number/${id}`)
  }
  const says = 'No row of "Complaint" has "open" as "state", and so this counts to 0.'
  const counted = async (number: string) => {
    model.reset(first([withMap({ query: `SELECT ${number} FROM ${number === 'open_of_all' ? 'customer' : 'complaint'}` })]))
    const { card } = (await ask(`How many are ${number.replaceAll('_', ' ')} today?`)).answer!
    return [number, Number(card?.value) === 0, (card?.says ?? []).filter((one) => one.startsWith('No row of')), model.asked.length <= 1]
  }
  const all = ['open_cases', 'share_open', 'open_of_all', 'more_open']
  expect([await counted('open_cases')]).toEqual([['open_cases', false, [], true]])
  await w.crmShop.admin.query(`update sales.complaints set state = 'offen' where state = 'open'`)
  try {
    const now = []
    for (const number of all) now.push(await counted(number))
    expect(now).toEqual([['open_cases', true, [says], true], ['share_open', true, [says], true], ['open_of_all', true, [says], true], ['more_open', true, [], true]])
  } finally { await w.crmShop.admin.query(`update sales.complaints set state = 'open' where state = 'offen'`) }
})

test('what a query leaves out and no row has is still in the number: the model looks how it is written, and who stays with it gets the reason beside the number', async () => {
  const of = (where: string, what = 'count(*)') => withMap({ query: `SELECT ${what} AS n FROM complaint t${where && ` WHERE ${where}`}`, no_check: 'One way.' })
  const says = (text: string) => `No row of "Complaint" has "${text}" as "state", so leaving it out changes nothing.`
  const [all, open] = [COMPLAINTS.length, COMPLAINTS.filter(({ state }) => state === 'open').length].map(String)
  const states = [['look_with_map', { title: 'The states', query: 'SELECT state, count(*) AS n FROM complaint GROUP BY state' }]] as const
  const last = COMPLAINTS.find(({ state }) => state !== 'open')!.state
  model.reset(first([of("t.state <> 'Done'")], [...states] as never, [of(`t.state <> '${last}'`)]))
  const { card } = (await ask('How many complaints without the finished ones?')).answer!
  expect(told(model.asked[1]!)).toContain(`${says('Done')} When the question wants it left out, it is written in another way there, and is still in the number.`)
  expect([card!.value, card!.says]).toEqual([String(COMPLAINTS.filter(({ state }) => state !== last).length), [`What has "${last}" as "state" of "Complaint" does not count here.`]])
  // who stays with it is not told twice, and everybody reads it
  for (const [n, [where, what, value]] of ([["t.state <> 'Done'", undefined, all], ["NOT t.state = 'Done'", undefined, all], ["t.state NOT IN ('Done', 'Finished')", undefined, all], ['', "count(*) FILTER (WHERE t.state != 'Done')", all]] as const).entries()) {
    model.reset(first([of(where, what)], [of(where, what)]))
    const got = await ask(`How many complaints without the finished ones, part ${n}?`)
    if (!got.answer) throw new Error(JSON.stringify([got, model.asked.map((one) => told(one))]).slice(0, 3_000))
    const again = got.answer
    expect([where, again.card?.value, again.card?.says?.slice(0, 1), model.asked.length]).toEqual([where, value, [says('Done')], 2])
  }
  // one of several is enough, and what somebody wants alone is another matter
  for (const [n, [where, value]] of ([["t.state NOT IN ('open', 'Done')", String(COMPLAINTS.length - Number(open))], ["t.state = 'open'", open]] as const).entries()) {
    model.reset(first([of(where)], [of(where)]))
    const one = (await ask(`How many complaints are there of kind ${n}?`)).answer!
    expect([where, one.card?.value, (one.card?.says ?? []).filter((line) => line.startsWith('No row of'))]).toEqual([where, value, []])
  }
})

test('a day of a list without a row is named beside the others: between two lines, and where the time that was asked for begins and ends', async () => {
  // in 2024 somebody wrote a bill on two days of a week
  await w.erpShop.admin.query(`insert into sales.invoices (no, customer_no, amount, sent_on) values (7001, '${debtorNo(3)}', 10, '2024-11-28'), (7002, '${debtorNo(3)}', 20, '2024-11-30'), (7003, '${debtorNo(3)}', 5, '2024-08-01')`)
  const DAYS = '2024-11-27 to 2024-12-01'
  let part = 0
  const says = async (query: string, value: string) => {
    const count = withMap({ query, row: 'all', label_column: 'day', value_column: value, no_check: 'One way.' })
    model.reset(first([count], [count]))
    const card = (await ask(`How many bills were there on each day of that week, part ${++part}?`)).answer?.card
    if (!card) throw new Error(JSON.stringify(model.asked.map((one) => told(one))).slice(0, 2_000))
    return [card.points?.labels, (card.says ?? []).filter((one) => one.startsWith('Nothing was found for'))]
  }
  const gone = ['Nothing was found for "2024-11-27", "2024-11-29", "2024-12-01".']
  expect(await says(`SELECT date_trunc('day', i.sent_on) AS day, count(*) AS n FROM invoice i WHERE during(i.sent_on, '${DAYS}') GROUP BY 1`, 'n')).toEqual([['2024-11-28', '2024-11-30'], gone])
  // a number of the company over two sources
  expect(await says(`SELECT date_trunc('day') AS day, turnover FROM customer WHERE during('${DAYS}') GROUP BY 1`, 'turnover')).toEqual([['2024-11-28', '2024-11-30'], gone])
  // whoever takes days out of the middle does not hear of them
  expect(await says(`SELECT date_trunc('day', i.sent_on) AS day, count(*) AS n FROM invoice i WHERE during(i.sent_on, '${DAYS}') AND weekday(i.sent_on) <> 5 GROUP BY 1`, 'n')).toEqual([['2024-11-28', '2024-11-30'], []])
  await w.erpShop.admin.query('delete from sales.invoices where no between 7001 and 7003')
})

test('of several names that a question lists, the one without a line is named beside the others', async () => {
  let part = 0
  const says = async (query: string, more: object = {}) => {
    const count = withMap({ query, row: 'all', label_column: null, value_column: null, no_check: 'One way.', ...more })
    model.reset(first([count], [count]))
    const card = (await ask(`What is there of each, part ${++part}?`)).answer?.card
    if (!card) throw new Error(JSON.stringify(model.asked.map((one) => told(one))).slice(0, 2_000))
    return [card.points?.labels.length ?? card.value, (card.says ?? []).filter((one) => one.startsWith('Nothing was found for'))]
  }
  const states = (list: string, end = '') => `SELECT state, count(*) AS n FROM complaint WHERE ${list} GROUP BY state${end}`
  const of = { label_column: 'state', value_column: 'n' }
  expect(await says(states("state IN ('open', 'closed', 'lost', 'sold')"), of)).toEqual([2, ['Nothing was found for "lost", "sold".']])
  expect(await says(states("(state = 'open' OR state = 'lost')"), of)).toEqual([1, ['Nothing was found for "lost".']])
  // a number of the company over two sources
  expect(await says("SELECT region, turnover FROM customer WHERE region IN ('North', 'West') GROUP BY region", { label_column: 'region', value_column: 'turnover' })).toEqual([1, ['Nothing was found for "West".']])
  // all of them are there, or the lines do not show which they are, or some were cut off, or it is what nobody wants
  expect(await says(states("state IN ('open', 'closed')"), of)).toEqual([2, []])
  expect(await says("SELECT count(*) AS n FROM complaint WHERE state IN ('open', 'lost')", { row: 'only', value_column: 'n' })).toEqual([String(COMPLAINTS.filter(({ state }) => state === 'open').length), []])
  expect(await says(states("state IN ('closed', 'lost', 'open')", ' ORDER BY n DESC LIMIT 1'), of)).toEqual([1, []])
  expect(await says(states("state NOT IN ('closed', 'lost')"), of)).toEqual([1, []])
})

test('how many there are, and of what amount: the currency of the one is not the unit of the other', async () => {
  const query = 'SELECT count(*) AS bills, count(DISTINCT customer_no) AS payers, sum(amount) AS total, max(no) AS highest FROM invoice'
  for (const [value_column, unit, shown] of [['bills', 'EUR', null], ['bills', '€', null], ['payers', 'Euro', null], ['bills', 'pieces', 'pieces'], ['total', 'EUR', 'EUR'], ['highest', 'EUR', 'EUR']] as const) {
    const both = withMap({ query, no_check: 'One way.', value_column, unit })
    model.reset(first([both], [both]))
    // a question that was asked before is counted in the way of then
    const got = await ask(`How many invoices are there, and of what amount, as ${value_column} in ${unit}?`)
    expect([value_column, unit, got.answer!.card!.unit]).toEqual([value_column, unit, shown])
  }
})

/** One invoice is in dollars, and the map knows which column says so. */
async function inTwoCurrencies(): Promise<void> {
  // what people approved already is not decided a second time
  if ((await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields.amount.currency_field !== undefined) return
  await w.erpShop.admin.query("update sales.invoices set money = 'USD' where no = 1")
  const { fields } = ENTRIES['object/invoice'] as unknown as { fields: Record<string, { currency?: string }> }
  const { currency: _, ...amount } = fields.amount!
  await w.change('object/invoice', { fields: { ...fields, amount: { ...amount, currency_field: 'money' }, money: { type: 'string', description: 'Its currency.', agents_may: ['show', 'group'] } } })
}
test('amounts of one currency: the model hears once what has all of them, and the card says what is left out', async () => {
  await inTwoCurrencies()
  const inEuros = withMap({ query: "SELECT sum(amount) AS total FROM invoice WHERE money = 'EUR'", no_check: 'One way.' })
  model.reset(first([inEuros], [inEuros]))
  const { card } = (await ask('What is the sum of all invoices?')).answer!
  const says = 'Only amounts in EUR count here, and what "Invoice" has in another currency is left out.'
  expect(told()).toContain(`${says} When only these were asked for, count again as it is.`)
  expect(card).toMatchObject({ value: euros(INVOICES.filter((_, n) => n > 0).reduce((sum, { cents }) => sum + cents, 0)), says: [says] })
  expect(model.asked).toHaveLength(2)
})

test('the largest invoice of several currencies: the model hears once that the order is none of value, and the card says it when the model stays with it', async () => {
  await inTwoCurrencies()
  const largest = (where = '') => withMap({ query: `SELECT no, amount FROM invoice ${where}ORDER BY amount DESC LIMIT 1`, row: 'first', label_column: 'no', value_column: 'amount', no_check: 'One way.' })
  const [hidden, says] = ['Each line of "amount" has a currency of its own, and this answer does not show it: it stands in money.', 'The lines are in the order of "amount", whatever currency each of them has. So the first one need not be the most.']
  model.reset(first([largest()], [largest("WHERE money = 'EUR' ")]))
  const chosen = (await ask('What is our largest invoice?')).answer!.card!
  expect(told()).toContain(`${says} The largest are wanted of one alone: choose it in WHERE and say which one in because.`)
  expect([chosen.unit, (chosen.says ?? []).filter((one) => one === hidden || one === says)]).toEqual(['EUR', []])

  model.reset(first([largest()], [largest()]))
  const kept = (await ask('Which invoice is the largest one?')).answer!.card!
  expect(model.asked).toHaveLength(2)
  expect([kept.unit, kept.says]).toEqual([null, [hidden, says]])

  // the query has the currency, and the card says the one of its row, whatever the model writes
  const shown = async (question: string, more: object) => {
    const beside = withMap({ query: 'SELECT no, money, amount FROM invoice WHERE no < 3 ORDER BY no', value_column: 'amount', label_column: 'no', no_check: 'One way.', ...more })
    model.reset(first([beside], [beside]))
    const { unit, points } = (await ask(question)).answer!.card!
    return [unit, points?.labels]
  }
  const labels = ['1 · USD', '2 · EUR']
  expect(await shown('What was our very first invoice?', { row: 'first', unit: 'EUR' })).toEqual(['USD', labels])
  expect(await shown('What was the second one?', { row: 'last' })).toEqual(['EUR', labels])
  expect(await shown('What are the first two invoices?', { row: 'all', unit: 'EUR' })).toEqual([null, labels])
  // nothing in the answer says it, so what the model writes is its guess
  expect((await shown('And without their currency?', { query: 'SELECT no, amount FROM invoice WHERE no < 3 ORDER BY no', row: 'first', unit: 'EUR' }))[0]).toBeNull()
})

test('the map knows no currency: what the rows are is no unit of their amounts, and stays one of their count', async () => {
  const { fields } = ENTRIES['object/invoice'] as unknown as { fields: Record<string, { currency?: string }> }
  const before = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields
  const { currency: _, ...amount } = fields.amount!
  await w.change('object/invoice', { fields: { ...fields, amount } })
  const unitOf = async (question: string, query: string, unit: string) => {
    model.reset(first([withMap({ query, unit, no_check: 'One way.' })]))
    return (await ask(question)).answer!.card!.unit
  }
  const added = 'SELECT sum(amount) AS total FROM invoice'
  expect([await unitOf('What is the sum of all invoices?', added, 'invoices'), await unitOf('What do all invoices come to?', added, 'Invoice'), await unitOf('What are all invoices worth together?', added, 'points')]).toEqual([null, null, 'points'])
  expect(await unitOf('How many invoices are there?', 'SELECT count(*) AS n FROM invoice', 'invoices')).toBe('invoices')
  await w.change('object/invoice', { fields: before })
})

test('a code that nobody explained: the model hears once which column has it and looks at its values, and whoever counts everything says so on the card', async () => {
  const { fields } = ENTRIES['object/account'] as { fields: object }
  const gone = { type: 'string', title: 'Deleted flag', maxLength: 1, agents_may: ['show', 'group'] }
  await w.change('object/account', { fields: { ...fields, gone } })
  const [all, real] = [withMap({ query: 'SELECT count(*) AS customers FROM account', no_check: 'no other table has it' }), withMap({ query: 'SELECT count(*) AS customers FROM account WHERE gone IS NULL', no_check: 'no other table has it' })]
  const says = 'Nobody has explained "Deleted flag" of "Account", and every row counts here, whatever stands there.'
  model.reset(first([all], [['look_with_map', { title: 'The flags', query: 'SELECT gone, count(*) AS n FROM account GROUP BY gone' }]], [real]))
  const { card } = (await ask('How many customers do we have?')).answer!
  expect(told(model.asked[1])).toContain(`${says} Such a column can say that a row was deleted`)
  expect(told(model.asked[2]).split('===').at(-1)).toContain('X')
  expect([model.asked.length, card!.value, card!.says ?? []]).toEqual([3, String(CUSTOMERS - 7), ['Not counted here: rows of "Account" that have "Deleted flag".']])
  // it says nothing certain: the same query counts again, and the card says what was not looked at
  model.reset(first([all], [all]))
  const unsure = (await ask('How many accounts are there?')).answer!.card!
  expect([model.asked.length, unsure.value, unsure.says]).toEqual([2, String(CUSTOMERS), [says]])
  // no word of the question means some of them only, so nobody is asked which of the values they mean, unless the model stays with it
  const back: Call = ['ask_back', { question: 'Which accounts do you mean?', options: ['All of them', 'Only those with X'] }]
  model.reset(first([all], [back], [all]))
  expect((await ask('How many accounts are kept?')).answer).toMatchObject({ result: 'card', card: { value: String(CUSTOMERS), says: [says] } })
  expect(told()).toContain('No word of the question asks for some of the rows only, so all of them count')
  model.reset(first([all], [back], [back]))
  expect((await ask('How many accounts are kept here?')).answer).toMatchObject({ result: 'which' })
  // somebody has written down what it means: now it is said what the map says, and how many rows that is about
  await w.change('object/account', { fields: { ...fields, gone: { ...gone, description: 'X: the account was deleted.' } } })
  const past = 'The map says of "Deleted flag" of "Account": "X: the account was deleted." Nothing here looks at that, and every row counts: "X" 7.'
  model.reset(first([all], [real]))
  const explained = (await ask('How many accounts do we have in all?')).answer!.card!
  expect(told(model.asked[1])).toContain(`${past} What the map says holds`)
  expect([model.asked.length, explained.value, explained.says ?? []]).toEqual([2, String(CUSTOMERS - 7), ['Not counted here: rows of "Account" that have "Deleted flag".']])
  // whoever means all of them counts them again, and reads how many of them are gone
  model.reset(first([all], [all]))
  const every = (await ask('How many accounts are there, with the deleted ones?')).answer!.card!
  expect([model.asked.length, every.value, every.says]).toEqual([2, String(CUSTOMERS), [past]])
  // a number that somebody approved before counts them as well, until its own text says that all are meant
  await w.write('number/all-accounts', { title: 'Accounts on file', object: 'account', formula: 'count()', unit: 'accounts' })
  await w.approve('number/all-accounts')
  const byNumber = withMap({ query: 'SELECT all_accounts FROM account', no_check: 'One way.' })
  model.reset(first([byNumber], [byNumber]))
  const approved = (await ask('How many accounts on file are there?')).answer!.card!
  expect([model.asked.length, approved.value, approved.says]).toEqual([2, String(CUSTOMERS), [past]])
  await w.change('number/all-accounts', { title: 'Accounts on file', description: 'Every account, with the deleted flag or without it.', object: 'account', formula: 'count()', unit: 'accounts' })
  model.reset(first([byNumber]))
  const decided = (await ask('How many accounts on file are there by now?')).answer!.card!
  expect([model.asked.length, decided.value, decided.says ?? []]).toEqual([1, String(CUSTOMERS), []])
  // the accounts that are only looked for are not asked how many they are, and the sentence stays as it is
  const looked = withMap({ query: 'SELECT count(*) AS n FROM complaint t WHERE EXISTS (SELECT 1 FROM account a WHERE a.account_no = t.account_no)', no_check: 'no other table has it', unit: 'complaints' })
  model.reset(first([looked], [looked]))
  const some = (await ask('How many complaints have an account?')).answer!.card!
  expect([model.asked.length, some.says]).toEqual([2, [past.replace(': "X" 7.', '.')]])
  // and where none of the counted rows has anything there, nobody hears of it
  const north = withMap({ query: `SELECT count(*) AS customers FROM account WHERE account_no = '${accountNo(20)}'`, no_check: 'no other table has it' })
  model.reset(first([north]))
  const alone = (await ask('How many accounts have the number of customer 20?')).answer!.card!
  expect([model.asked.length, alone.says ?? []]).toEqual([1, []])
  await w.change('object/account', { fields })
})

test('a code of which the question forgets a value: the model hears once what the map says of it, and whoever stays with the number says it on the card', async () => {
  await w.crmShop.admin.query("insert into sales.complaints select 900000 + n, 'C-000020', 'draft' from generate_series(1, 3) n")
  const state = (ENTRIES['object/complaint'] as { fields: Record<string, object> }).fields.state!
  await w.change('object/complaint', { fields: { ...(ENTRIES['object/complaint'] as { fields: object }).fields, state: { ...state, description: 'open: nobody has answered yet. closed: cancelled by the customer, it does not count. lost: entered by mistake. draft: not sent yet.' } } })
  const count = (where: string) => withMap({ query: `SELECT count(*) AS complaints FROM complaint WHERE ${where}`, no_check: 'no other table has it' })
  const closed = COMPLAINTS.filter((one) => one.state === 'closed').length
  // nobody is "lost": only what is there is said
  const says = `The map says of "state" of "Complaint": "closed: cancelled by the customer, it does not count. lost: entered by mistake." Such rows count here too: "closed" ${closed}.`
  model.reset(first([count("state <> 'draft'")], [count("state = 'open'")]))
  const right = (await ask('How many complaints count with us?')).answer!.card!
  expect(told(model.asked[1])).toContain(`${says} What the map says holds`)
  expect([model.asked.length, right.value, right.says ?? []]).toEqual([2, String(COMPLAINTS.length - closed), []])
  model.reset(first([count("state <> 'draft'")], [count("state <> 'draft'")]))
  const all = (await ask('How many complaints count with us in all?')).answer!.card!
  expect([model.asked.length, all.value, all.says]).toEqual([2, String(COMPLAINTS.length), [says]])
  // what the question leaves out by name is no longer forgotten
  model.reset(first([count("state NOT IN ('closed', 'lost', 'draft')")]))
  expect((await ask('How many complaints count with us without the closed ones?')).answer!.card!.says ?? []).toEqual([])
  expect(model.asked).toHaveLength(1)
  await w.crmShop.admin.query('delete from sales.complaints where id > 900000')
  // credit notes that a sum leaves out instead of taking them off
  await w.erpShop.admin.query("update sales.invoices set kind = 'G' where no <= 3")
  const { fields } = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content
  await w.change('object/invoice', { fields: { ...(ENTRIES['object/invoice'] as { fields: object }).fields, kind: { type: 'string', title: 'Kind', description: 'R: an invoice. G: a credit note, its amount is taken off.', agents_may: ['show', 'group'] } } })
  const sum = withMap({ query: "SELECT sum(amount) AS total FROM invoice WHERE kind = 'R'", no_check: 'One way.', unit: 'EUR' })
  model.reset(first([sum], [sum]))
  const high = (await ask('What did we invoice, all in all and for every customer?')).answer!.card!
  const off = 'The map says of "Kind" of "Invoice": "G: a credit note, its amount is taken off." Such rows are left out here, and nothing is taken off for them: "G" 3.'
  expect(told(model.asked[1])).toContain(`${off} What the map says holds`)
  expect([model.asked.length, high.value, high.says]).toEqual([2, euros(INVOICES.filter(({ no }) => no > 3).reduce((all, { cents }) => all + cents, 0)), ['The question asks for more than this one number, and the rest is not here.', 'The company has a number of its own for this: turnover (Turnover).', off]])
  // what people approved has them in it: no model is invited to take them out, and one that does not count is another matter
  await w.erpShop.admin.query('update sales.invoices set amount = -amount where no <= 3')
  for (const [description, rounds] of [['R: an invoice. G: a credit note.', 1], ['R: an invoice. G: entered by mistake, it does not count.', 2]] as const) {
    await w.change('object/invoice', { fields: { ...(ENTRIES['object/invoice'] as { fields: object }).fields, kind: { type: 'string', maxLength: 1, title: 'Kind', description, agents_may: ['show', 'group'] } } })
    model.reset(first([withMap()], [withMap()]))
    const kept = (await ask(`${QUESTION} (round ${rounds})`)).answer!.card!
    expect([description, model.asked.length, kept.says]).toEqual([description, rounds, [`The map says of "Kind" of "Invoice": "${description}" Nothing here looks at that, and every row counts.`]])
  }
  await w.erpShop.admin.query("update sales.invoices set kind = 'R', amount = abs(amount)")
  await w.change('object/invoice', { fields })
  await w.change('object/complaint', { fields: (ENTRIES['object/complaint'] as { fields: object }).fields })
})

test('values that only fill an empty field: the model hears once which ones stand there, and whoever counts them all the same says it on the card', async () => {
  const FILLS = 'has values that often only fill an empty field'
  const before = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields
  await w.change('object/invoice', { fields: { ...(ENTRIES['object/invoice'] as { fields: object }).fields, stars: { type: 'integer', title: 'Stars', agents_may: ['show', 'add_up', 'group'] }, due_on: { type: 'string', format: 'date', title: 'Due on', agents_may: ['show', 'group'] }, runs_to: { type: 'string', format: 'date', written: 'yyyymmdd', title: 'Runs to', agents_may: ['show', 'group'] } } })
  await w.erpShop.admin.query("update sales.invoices set stars = 1 + no % 5, due_on = sent_on + 30, runs_to = case when no = 6 then '00000000' when no <= 5 then '99991231' else to_char(sent_on + 30, 'YYYYMMDD') end")
  await w.erpShop.admin.query("update sales.invoices set stars = 0, due_on = '9999-12-31' where no <= 4")
  await w.erpShop.admin.query("update sales.invoices set due_on = '1900-01-01' where no = 5")
  await w.crmShop.admin.query("insert into sales.complaints select 900000 + n, 'C-000020', case when n < 4 then 'n/a' when n = 4 then '-' end from generate_series(1, 6) n")
  const counts = (query: string, unit = 'complaints') => withMap({ query, no_check: 'no other table has it', unit })
  // a text that is none counts as filled in, as not empty, and as one more
  const filled = `"state" of "Complaint" ${FILLS}, "n/a" 3 and "-" 1, and these rows count here as filled in.`
  model.reset(first([counts('SELECT count(*) AS complaints FROM complaint WHERE state IS NOT NULL')], [counts("SELECT count(*) AS complaints FROM complaint WHERE state IS NOT NULL AND state NOT IN ('n/a', '-')")]))
  const right = (await ask('How many complaints have a state?')).answer!.card!
  expect(told(model.asked[1])).toContain(`${filled} People and programs write them into a field that has to be filled in`)
  expect([model.asked.length, right.value, right.says ?? []]).toEqual([2, String(COMPLAINTS.length), []])
  const stays = async (question: string, query: string, unit?: string) => {
    model.reset(first([counts(query, unit)], [counts(query, unit)]))
    const { value, says } = (await ask(question)).answer!.card!
    return [model.asked.length, value, (says ?? []).filter((one) => one.includes(FILLS))]
  }
  expect(await stays('How many complaints are without a state?', 'SELECT count(*) AS complaints FROM complaint WHERE state IS NULL')).toEqual([2, '2', [`"state" of "Complaint" ${FILLS}, "n/a" 3 and "-" 1, and these rows do not count here as empty.`]])
  expect(await stays('How many different states do the complaints have?', 'SELECT count(DISTINCT state) AS states FROM complaint', 'states')).toEqual([2, '4', [`"state" of "Complaint" ${FILLS}, "n/a" 3 and "-" 1, and each of them counts here as a value of its own.`]])
  // a day and a number: an average of them is as wrong as the values that it takes
  const taken = (title: string, values: string) => `"${title}" of "Invoice" ${FILLS}, ${values}, and they count here like any other value.`
  const average = INVOICES.filter(({ no }) => no > 4).reduce((all, { no }) => all + 1 + (no % 5), 0) / INVOICES.length
  const [rounds, value, says] = await stays('How many stars do we get on average for an invoice?', 'SELECT avg(stars) AS stars FROM invoice', 'stars')
  expect([rounds, Math.abs(Number(value) - average) < 0.01, says]).toEqual([2, true, [taken('Stars', '"0" 4')]])
  expect((await stays('How many days does a customer have to pay, on average?', 'SELECT avg(due_on - sent_on) AS days FROM invoice', 'days'))[2]).toEqual([taken('Due on', '"9999-12-31" 4 and "1900-01-01" 1')])
  expect((await stays('How many invoices were due before 1950?', "SELECT count(*) AS invoices FROM invoice WHERE due_on < '1950-01-01'", 'invoices'))[2]).toEqual([taken('Due on', '"1900-01-01" 1')])
  // a day in digits, in the days of a contract times its price a day. 00000000 is none for the query already
  expect((await stays('What is the worth of all running contracts?', 'SELECT sum(amount * days_between(sent_on, runs_to)) AS worth FROM invoice', 'EUR'))[2]).toEqual([taken('Runs to', '"9999-12-31" 5')])
  // whoever leaves them out, or asks for what has no end, hears nothing
  for (const [question, query] of [['How many stars do we get on average, without the invoices that have none?', 'SELECT avg(stars) AS stars FROM invoice WHERE stars > 0 AND stars <= 5'], ['How many invoices are due after 2030?', "SELECT count(*) AS invoices FROM invoice WHERE due_on > '2030-12-31'"]] as const) {
    model.reset(first([counts(query, 'invoices')]))
    expect([question, (await ask(question)).answer!.card!.says?.filter((one) => one.includes(FILLS)) ?? [], model.asked.length]).toEqual([question, [], 1])
  }
  // another system says which invoices count, so the source is asked for all of them, and nobody says that each of these rows is in the number
  const among = `"Stars" of "Invoice" ${FILLS}, "0" 4, and some of these rows may count here.`
  const inNorth = INVOICES.filter(({ customer }) => regionOf(customer) === 'North')
  const ofNorth = inNorth.reduce((all, { no }) => all + (no <= 4 ? 0 : 1 + (no % 5)), 0) / inNorth.length
  await w.write('number/stars-north', { title: 'Stars in the North', description: 'What customers of the North gave.', thing: 'customer', formula: 'average(invoice.stars)', where: "region == 'North'", day: 'invoice.sent_on', unit: 'stars' })
  await w.approve('number/stars-north')
  for (const [question, query] of [['How many stars do we get from the North?', "SELECT avg(i.stars) AS stars FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'"], ['What are our stars in the North?', 'SELECT stars_north FROM customer']] as const) {
    const [rounds, value, says] = await stays(question, query, 'stars')
    expect([question, rounds, Math.abs(Number(value) - ofNorth) < 0.01, says]).toEqual([question, 2, true, [among]])
  }
  // the field of a thing stands in the table of one of its systems
  const addresses = await w.crmShop.admin.query("select account_no, email from sales.accounts where account_no in ('C-000001', 'C-000002')")
  await w.crmShop.admin.query("update sales.accounts set email = 'unknown' where account_no in ('C-000001', 'C-000002')")
  expect((await stays('How many customers have an address?', 'SELECT count(*) AS customers FROM customer WHERE email IS NOT NULL', 'customers'))[2]).toEqual([expect.stringContaining(`"Address" of "Customer" ${FILLS}, "unknown" 2, and `)])
  for (const { account_no, email } of addresses.rows) await w.crmShop.admin.query('update sales.accounts set email = $2 where account_no = $1', [account_no, email])
  await w.crmShop.admin.query('delete from sales.complaints where id > 900000')
  await w.change('object/invoice', { fields: before })
})

test('one value in several ways of writing: the model hears once which ones stand there, and whoever stays with one of them says it on the card', async () => {
  const [OTHER, SEVERAL] = ['also has the same in other letters', 'has the same in several ways of writing']
  const [loud, blank] = [["C-000002", 'C-000004'], ['C-000006']]
  const north = Number((await w.crmShop.admin.query("select count(*) as n from sales.accounts where region = 'North'")).rows[0].n)
  await inTwoCurrencies()
  const own = { 'number/billed': { title: 'Bills sent', object: 'invoice', formula: 'count()', unit: 'invoices' }, 'number/up-there': { title: 'Accounts up there', object: 'account', formula: 'count()', where: 'region == "North"', unit: 'accounts' } }
  for (const [name, content] of Object.entries(own)) {
    await w.write(name, content)
    await w.approve(name)
  }
  onTestFinished(async () => {
    await w.crmShop.admin.query("update sales.accounts set region = 'North' where account_no = any($1)", [[...loud, ...blank]])
    for (const name of Object.keys(own)) {
      const { revision } = await w.map(w.admin, 'GET', `/entries/${name}`)
      await w.map(w.admin, 'POST', `/entries/${name}`, { decision: 'stop', revision, note: 'Only for this test.' })
    }
  })
  const counts = (query: string, unit = 'accounts', row = 'last') => withMap({ query, no_check: 'no other table has it', unit, row })
  const all = async (question: string, query: string, row: string, unit: string) => {
    model.reset(first(...Array.from({ length: 3 }, () => [counts(query, unit, row)])))
    const { card } = (await ask(question)).answer!
    return [model.asked.length, card!.value ?? card!.points, (card!.says ?? []).filter((one) => one.includes(SEVERAL))]
  }
  // what the company hears before anybody has typed its regions in several ways. The bills lie in another system than the region, and an average is none of two lines
  const both = [
    ['How many bills went to each region', 'SELECT c.region, billed FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region ORDER BY c.region', 'all', 'invoices'],
    ['How much is on a bill of each region in the mean', "SELECT c.region, avg(i.amount) AS bill FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE i.money = 'EUR' GROUP BY c.region ORDER BY c.region", 'all', 'EUR'],
    ['Which region has the highest turnover', "SELECT c.region, sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE i.money = 'EUR' GROUP BY c.region ORDER BY 2 DESC LIMIT 1", 'first', 'EUR'],
  ] as const
  const asItWas = new Map<string, Awaited<ReturnType<typeof all>>>()
  for (const [question, query, row, unit] of both) asItWas.set(question, (await all(`${question}?`, query, row, unit)).slice(0, 2))
  await w.crmShop.admin.query("update sales.accounts set region = case when account_no = any($1) then 'NORTH' else 'North ' end where account_no = any($1) or account_no = any($2)", [loud, blank])
  const COUNT = 'SELECT count(*) AS accounts FROM account WHERE region'
  const left = `"region" of "Account" ${OTHER}, "NORTH" 2 and "North " 1, and these rows do not count here.`
  model.reset(first([counts(`${COUNT} = 'North'`)], [counts(`${COUNT} IN ('North', 'NORTH', 'North ')`)]))
  const right = (await ask('How many accounts are in the North?')).answer!.card!
  expect(told(model.asked[1])).toContain(`${left} People write one thing in several ways`)
  expect(told(model.asked[1])).toContain("with IN beside what stands there already, 'NORTH', 'North '. Blanks count, so copy them.")
  expect([model.asked.length, right.value, right.says ?? []]).toEqual([2, String(north), []])
  const stays = async (question: string, query: string, unit?: string, row?: string) => {
    model.reset(first([counts(query, unit, row)], [counts(query, unit, row)]))
    const { value, says } = (await ask(question)).answer!.card!
    return [model.asked.length, value, (says ?? []).filter((one) => one.includes(OTHER) || one.includes(SEVERAL))]
  }
  expect(await stays('How many accounts does the North have?', `${COUNT} = 'North'`)).toEqual([2, String(north - 3), [left]])
  // capitals do not count for lower(), and a blank at the end does
  expect(await stays('How many accounts are up North?', `SELECT count(*) AS accounts FROM account WHERE lower(region) = 'north'`)).toEqual([2, String(north - 1), [`"region" of "Account" ${OTHER}, "North " 1, and these rows do not count here.`]])
  expect(await stays('How many accounts lie in the North?', `SELECT count(*) AS accounts FROM account WHERE lower(trim(region)) = 'north'`)).toEqual([1, String(north), []])
  expect((await stays('How many accounts are not in the North?', `${COUNT} <> 'North'`))[2]).toEqual([`"region" of "Account" ${OTHER}, "NORTH" 2 and "North " 1, and these rows count here all the same.`])
  // people have approved the condition inside a number of the company: nobody is told to change it, and the card says what it leaves out
  expect(await stays('How many accounts up there are ours?', 'SELECT up_there FROM account')).toEqual([1, String(north - 3), [left]])
  expect((await stays('How many bills went to the North?', "SELECT billed FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'", 'invoices'))[2]).toEqual([`"region" of "Customer" ${OTHER}, "NORTH" 2 and "North " 1, and these rows do not count here.`])
  const ways = `"region" of "Account" ${SEVERAL}, such as "North", "NORTH" and "North ", and each of them`
  expect(await stays('In how many regions are our accounts?', 'SELECT count(DISTINCT region) AS regions FROM account', 'regions')).toEqual([2, '4', [`${ways} counts here as one more. Written alike, there are 2.`]])
  // whoever wants each region once counts the lines of a list, in which all its ways are one
  const ONCE = 'SELECT region FROM account GROUP BY region'
  model.reset(first([counts('SELECT count(DISTINCT region) AS regions FROM account', 'regions')], [counts(ONCE, 'regions', 'how_many')]))
  const once = (await ask('How many different regions do our accounts have?')).answer!.card!
  expect([told(model.asked[1]), model.asked.length, once.value]).toEqual([expect.stringContaining('SELECT town FROM customer GROUP BY town, with row: how_many'), 2, '2'])
  // a list of one thing by all its names has one line, and no name of it is missing. Another one that is nowhere is
  for (const [more, gone] of [['', []], [", 'Nowhere'", ['Nothing was found for "Nowhere".']]] as const) {
    const named = counts(`SELECT region, count(*) AS accounts FROM account WHERE region IN ('North', 'NORTH', 'North '${more}) GROUP BY region`, 'accounts', 'all')
    model.reset(first([named], [named]))
    const { card } = (await ask(`How many accounts do we have in the North, by region${more}?`)).answer!
    expect([more, card!.value, card!.says?.filter((one) => one.startsWith('Nothing was found'))]).toEqual([more, String(north), [...gone]])
  }
  // a list has one line for all of them, and the first place is the right one also when the list was cut
  const line = `${ways} is in one line with the others here.`
  const points = (values: string[]) => ({ labels: ['North', "South's"], series: [{ name: '', values }], isCut: false })
  const most = 'SELECT region, count(*) AS accounts FROM account GROUP BY region ORDER BY 2 DESC LIMIT 1'
  model.reset(first([counts(most, 'accounts', 'first')], [counts(most, 'accounts', 'first')]))
  expect([(await ask('Which region has the most accounts?')).answer!.card!.value, told(model.asked[1])]).toEqual([String(north), expect.stringContaining('the same number as the last line')])
  expect(await all('How many accounts are in each region?', 'SELECT region, count(*) AS accounts FROM account GROUP BY region ORDER BY region', 'all', 'accounts')).toEqual([1, points([String(north), String(north)]), [line]])
  // a number over two systems, and an average, which two lines do not give
  const over = line.replace('"Account"', '"Customer"')
  for (const [question, query, row, unit] of both) {
    const [heard, value, says] = await all(`${question}, please?`, query, row, unit)
    expect([question, [heard, value], says]).toEqual([question, asItWas.get(question)!, [over]])
  }
  // two keys of a CRM, in which capitals count, stay two lines, and two different ones
  const [KEY, OTHER_KEY] = ['0015g00000ABCde', '0015g00000ABCDe']
  await w.crmShop.admin.query("update sales.accounts set region = case when account_no = $1 then $2 else $3 end where account_no = any($4)", [loud[0], KEY, OTHER_KEY, loud])
  await w.crmShop.admin.query("update sales.accounts set region = 'North' where account_no = any($1)", [blank])
  const [asked, lines, said] = await all('How many accounts has each region?', 'SELECT region, count(*) AS accounts FROM account GROUP BY region ORDER BY 2, 1', 'all', 'accounts')
  // which of the two keys comes first is the business of the source
  expect([asked, typeof lines === 'object' && lines !== null && 'labels' in lines && { ...lines, labels: lines.labels.toSorted() }, said]).toEqual([1, { ...points(['1', '1', String(north - 2), String(north)]), labels: [OTHER_KEY, KEY, 'North', "South's"] }, []])
  expect((await stays('How many different regions are there?', 'SELECT count(DISTINCT region) AS regions FROM account', 'regions'))).toEqual([1, '4', []])
  expect((await stays(`How many accounts are in ${KEY}?`, `${COUNT} = '${KEY}'`))).toEqual([1, '1', []])
}, 30_000)

test('an amount that the source keeps in cents: the model hears once how to get the currency, and the card says cents, whatever the model calls it', async () => {
  const before = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields
  await w.change('object/invoice', { fields: { ...(ENTRIES['object/invoice'] as { fields: object }).fields, net_ct: { type: 'integer', title: 'Net in cents', agents_may: ['show', 'add_up'] } } })
  const cents = INVOICES.reduce((all, one) => all + one.cents, 0)
  const sum = (formula: string, more: object = {}) => withMap({ query: `SELECT ${formula} FROM invoice`, no_check: 'One way.', unit: 'EUR', ...more })
  model.reset(first([sum('sum(net_ct) AS net')], [sum('sum(net_ct) / 100 AS net')]))
  const right = (await ask('What did we bill without the tax?')).answer!.card!
  expect(told(model.asked[1])).toContain('"net" is an amount in cents. People read an amount in the currency itself. Divide it by 100 in query')
  expect([model.asked.length, Number(right.value), right.unit, right.says ?? []]).toEqual([2, cents / 100, 'EUR', []])
  model.reset(first([sum('sum(net_ct) AS net')], [sum('sum(net_ct) AS net')]))
  const all = (await ask('What did we bill without the tax, in cents?')).answer!.card!
  expect([model.asked.length, Number(all.value), all.unit, all.says ?? []]).toEqual([2, cents, 'cents', []])
  // beside another number no unit stands there, so a sentence says it
  const both = sum('count(*) AS bills, sum(net_ct) AS net', { unit: null, row: 'all' })
  model.reset(first([both], [both]))
  const two = (await ask('How many bills are there, and of what amount without the tax?')).answer!.card!
  expect([model.asked.length, two.says]).toEqual([2, ['"net" is an amount in cents.']])
  // two sums of cents beside each other have one unit, and the sentence says nothing more
  const sums = sum('sum(net_ct) AS net, max(net_ct) AS largest', { row: 'all' })
  model.reset(first([sums], [sums]))
  const pair = (await ask('What did we bill without the tax, and what was the largest bill?')).answer!.card!
  expect([model.asked.length, pair.points?.labels, pair.unit, pair.says ?? []]).toEqual([2, ['net', 'largest'], 'cents', []])
  // a card shows one column of the lines, and another one that is in cents is no matter of it
  const lines = withMap({ query: 'SELECT c.region, count(*) AS bills, max(i.net_ct) AS largest FROM invoice i JOIN customer c ON c.customer_no = i.customer_no GROUP BY c.region ORDER BY bills DESC', no_check: 'One way.', unit: null, value_column: 'bills', label_column: 'region', row: 'all' })
  model.reset(first([lines], [lines]))
  const regions = (await ask('How many bills has each region, and what was its largest bill?')).answer!.card!
  expect((regions.says ?? []).filter((note) => note.includes('cents'))).toEqual([])
  // nobody reads the amounts where only the lines are counted
  model.reset(first([withMap({ query: 'SELECT amount, net_ct FROM invoice', no_check: 'One way.', unit: 'bills', row: 'how_many' })]))
  const counted = (await ask('How many bills have an amount without the tax?')).answer!.card!
  expect([model.asked.length, Number(counted.value), counted.says ?? []]).toEqual([1, INVOICES.length, []])
  await w.change('object/invoice', { fields: before })
})

test('a question for two numbers, of which the card would show one: the model hears once of the second, and an answer that stays with one says so', async () => {
  // the cases before this one gave the bills other columns, and alone it is the first one: a change that changes nothing is none
  const before = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields
  const { amount, ...others } = (ENTRIES['object/invoice'] as { fields: Record<string, object> }).fields
  await w.change('object/invoice', { fields: { ...others, amount: { ...amount, description: 'What the bill is about.' } } })
  const one = withMap({ query: "SELECT count(*) AS written FROM invoice WHERE during(sent_on, '2026-11')", no_check: 'One way.', unit: 'bills' })
  const both = withMap({ query: "SELECT count(*) AS written, sum(amount) AS total FROM invoice WHERE during(sent_on, '2026-11')", no_check: 'One way.', unit: 'bills', row: 'all', value_column: null })
  const HALF = 'The question asks for more than this one number, and the rest is not here.'
  const asked = async (question: string, ...calls: Array<ReturnType<typeof withMap>>): Promise<DataAnswerCard> => {
    model.reset(first(...calls.map((call) => [call]), calls.slice(-1)))
    const card = (await ask(question)).answer!.card!
    expect(model.asked).toHaveLength(calls.length)
    return card
  }
  // (a case before this one can have given the company a number of its own for it, and the card has its name)
  const whole = await asked('How many bills did we write in November 2026, and over what amount?', one, both)
  const november = INVOICES.filter(({ no }) => 1 + (no % 12) === 11)
  expect([whole.kind, whole.unit, whole.points?.labels, whole.points?.series[0]!.values]).toEqual(['rows', null, [expect.any(String), 'total (EUR)'], [String(november.length), euros(november.reduce((sum, { cents }) => sum + cents, 0))]])
  expect(whole.says ?? []).not.toContain(HALF)
  // nobody knows a unit of the two, and the one that the model says is of the first
  const counts = await asked('How many bills did we write in November 2026, and on how many days?', withMap({ query: "SELECT count(*) AS written, count(DISTINCT sent_on) AS days FROM invoice WHERE during(sent_on, '2026-11')", no_check: 'One way.', unit: 'bills', row: 'all' }))
  expect([counts.kind, counts.unit, counts.points?.labels]).toEqual(['rows', null, [expect.any(String), 'days']])
  // two amounts in euros are both in euros
  const euro = await asked('What did we bill in November 2026, and what was the highest amount of a single one?', withMap({ query: "SELECT sum(amount) AS billed, max(amount) AS highest FROM invoice WHERE during(sent_on, '2026-11')", no_check: 'One way.', unit: 'EUR', row: 'all' }))
  expect([euro.kind, euro.unit, euro.points?.labels]).toEqual(['rows', 'EUR', ['billed', 'highest']])
  // and of the same at two times it is of both
  const at = (month: string): string => `count(*) FILTER (WHERE during(sent_on, '2026-${month}')) AS in_${month}`
  const times = await asked('How many bills did we write in November 2026, and how many in May?', withMap({ query: `SELECT ${at('11')}, ${at('05')} FROM invoice`, no_check: 'One way.', unit: 'bills', row: 'all' }))
  expect([times.kind, times.unit, times.points?.labels]).toEqual(['rows', 'bills', ['in 11', 'in 05']])
  // also where the model takes one of them for the name of the other, and when the same is asked again
  const crossed = withMap({ query: "SELECT count(*) AS bills, sum(amount) AS total FROM invoice WHERE during(sent_on, '2026-11')", no_check: 'One way.', unit: 'EUR', row: 'last', label_column: 'bills', value_column: 'total' })
  for (const calls of [[crossed], []]) {
    if (calls.length === 0) model.reset()
    const card = calls.length === 0 ? (await ask('How many bills were there in November 2026, and what were they worth?')).answer!.card! : await asked('How many bills were there in November 2026, and what were they worth?', ...calls)
    expect([card.kind, card.unit, card.points?.labels, card.points?.series[0]!.values, model.asked.length]).toEqual(['rows', null, [expect.any(String), 'total (EUR)'], whole.points!.series[0]!.values, calls.length])
  }
  // a name beside the number is the other thing that was asked for
  const named = await asked('What did the region with the most bills in November 2026 buy, and how many were they?', withMap({ query: "SELECT c.region, count(*) AS written FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE during(i.sent_on, '2026-11') GROUP BY c.region ORDER BY written DESC LIMIT 1", no_check: 'One way.', unit: 'bills', row: 'first', label_column: 'region', value_column: 'written' }))
  expect([named.kind, (named.points?.labels ?? []).length, named.says ?? []]).toEqual(['number', 1, []])
  const half = await asked('How many bills did we write in November 2026, and for how much?', one, one)
  expect([half.kind, half.says]).toEqual(['number', [HALF]])
  // one that asks for one thing hears nothing of it
  expect((await asked('How many bills did we write in November 2026?', one)).says ?? []).toEqual([])
  await w.change('object/invoice', { fields: before })
})

test('a limit in euros that is held against an amount in cents: the model hears once what it means, and a limit that is turned into cents is the one of the question', async () => {
  const before = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields
  await w.change('object/invoice', { fields: { ...(ENTRIES['object/invoice'] as { fields: object }).fields, net_ct: { type: 'integer', title: 'Net in cents', agents_may: ['show', 'add_up'] } } })
  const below = (limit: number, of = 'net_ct'): ReturnType<typeof withMap> => withMap({ query: `SELECT count(*) AS bills FROM invoice WHERE ${of} < ${limit}`, no_check: 'One way.', unit: 'bills' })
  const count = (limit: number): number => INVOICES.filter(({ cents }) => cents < limit).length
  const counted = async (question: string, ...calls: ReturnType<typeof withMap>[]): Promise<unknown[]> => {
    model.reset(first(...calls.map((call) => [call]), calls.slice(-1)))
    const made = await ask(question)
    const card = made.answer!.card!
    return [model.asked.length, Number(card.value), card.says ?? []]
  }
  expect(count(5_000)).toBeLessThan(count(500_000))
  expect(await counted('How many bills are below 5,000 euros?', below(5_000), below(500_000))).toEqual([2, count(500_000), []])
  expect(told(model.asked[1])).toContain('"Net in cents" is in cents, and query holds it against 5000: that is 50.00 in the currency itself. For the 5000 of the question write 500000, or divide the amount by 100 there')
  // right at once, in both ways to write it: nobody hears that the query lacks the 5,000
  expect(await counted('Number of bills below 5,000 euros', below(500_000))).toEqual([1, count(500_000), []])
  expect(await counted('Number of bills that are below 5,000 euros', below(5_000, 'net_ct / 100'))).toEqual([1, count(500_000), []])
  expect(await counted('Wie viele Rechnungen liegen unter 5.000 Euro?', below(5_000), below(5_000))).toEqual([2, count(5_000), ['"Net in cents" is held against 5,000 cents here, and that is 50 in the currency itself.']])
  // whoever asks in cents means cents, and with both numbers in the question nobody knows which one it is
  expect(await counted('How many bills are below 5,000 cents?', below(5_000))).toEqual([1, count(5_000), []])
  expect(await counted('How many bills are below 50 euros, which is 5,000 in the ERP?', below(5_000))).toEqual([1, count(5_000), []])
  await w.change('object/invoice', { fields: before })
})

test('credit notes that are taken off with CASE, as SQL writes it, come out as the source counts them itself', async () => {
  const before = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields
  await w.change('object/invoice', { fields: { ...(ENTRIES['object/invoice'] as { fields: object }).fields, kind: { type: 'string', title: 'Kind', agents_may: ['show', 'group'] } } })
  const source = w.erpShop.admin
  // the third kind has no value: it is no credit note, and NOT of an unknown is no yes
  await source.query(`alter table sales.invoices alter column kind drop not null; update sales.invoices set kind = case when no % 7 = 0 then 'G' when no % 5 = 0 then null else 'R' end`)
  for (const [at, formula] of ["sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END * amount)", "sum(amount * CASE WHEN kind = 'G' THEN -1 ELSE 1 END) / 2", "sum(CASE WHEN kind = 'G' THEN -amount ELSE amount END)", "sum(CASE kind WHEN 'R' THEN amount WHEN 'G' THEN -amount ELSE 0 END)", "sum(CASE WHEN kind = 'G' THEN 0.5 * amount ELSE amount END)", "sum(CASE WHEN kind = 'G' THEN -1 ELSE 1 END)"].entries()) {
    const truth = (await source.query(`select (${formula})::numeric::text as n from sales.invoices`)).rows[0].n
    const call = withMap({ query: `SELECT ${formula} AS net FROM invoice`, no_check: 'One way.', unit: null })
    model.reset(first([call], [call], [call]))
    const { card } = (await ask(`What is left of our invoices when credit notes are taken off? Way ${at + 1}`)).answer!
    expect([formula, Number(card?.value)]).toEqual([formula, Number(truth)])
  }
  await source.query(`update sales.invoices set kind = 'R'; alter table sales.invoices alter column kind set not null`)
  await w.change('object/invoice', { fields: before })
})

test('rows that a column with yes or no marks as deleted: the model hears once how many of them it counts, and whoever means all of them says it on the card', async () => {
  const fieldsOf = (id: string) => (ENTRIES[id] as { fields: object }).fields
  const flag = (title: string) => ({ type: 'boolean', title, agents_may: ['show', 'group'] })
  // what the tests before this one have left there
  const kept = new Map<string, object>()
  for (const id of ['object/account', 'object/invoice']) kept.set(id, (await w.map(w.admin, 'GET', `/entries/${id}`)).content.fields)
  onTestFinished(async () => { for (const [id, fields] of kept) await w.change(id, { fields }) })
  await w.change('object/account', { fields: { ...fieldsOf('object/account'), is_deleted: flag('Deleted'), active: flag('Active') } })
  const count = (query: string, more: object = {}) => withMap({ query, no_check: 'no other table has it', ...more })
  const [all, real] = [count('SELECT count(*) AS customers FROM account'), count('SELECT count(*) AS customers FROM account WHERE NOT is_deleted')]
  const [inactive, deleted] = ['"Active" of "Account" is no for 5 of these rows, and they count here like the others.', '"Deleted" of "Account" is yes for 3 of these rows, and they count here too.']
  model.reset(first([all], [real]))
  const { card } = (await ask('How many customers do we have?')).answer!
  // whether a customer who is not active is meant only whoever asks knows, so no model is told to leave them out
  expect(told(model.asked[1])).toContain(`${deleted} Whoever asks how many there are`)
  expect(told(model.asked[1])).not.toContain(inactive)
  expect([model.asked.length, card!.value, [...(card!.says ?? [])].sort()]).toEqual([2, String(CUSTOMERS - 3), ['Not counted here: rows of "Account" where "Deleted" is yes.', inactive].sort()])
  model.reset(first([all], [all]))
  const every = (await ask('How many customers are there, with the deleted ones?')).answer!.card!
  expect([model.asked.length, every.value, [...(every.says ?? [])].sort()]).toEqual([2, String(CUSTOMERS), [deleted, inactive].sort()])
  // who takes only the active ones hears nothing more, and the card says it. It says nothing when the question does
  const active = count('SELECT count(*) AS customers FROM account WHERE active AND NOT is_deleted')
  model.reset(first([active]))
  const some = (await ask('How many customers are there?')).answer!.card!
  expect([model.asked.length, some.value, (some.says ?? []).includes('Only rows with yes at "Active" of "Account" are counted, and the question does not name it.')]).toEqual([1, String(CUSTOMERS - 8), true])
  model.reset(first([active]))
  const named = (await ask('How many active customers are there?')).answer!.card!
  expect([model.asked.length, (named.says ?? []).filter((one) => one.includes('Active'))]).toEqual([1, []])
  // customers who are found in another source are counted as they are, and where the rows of two sources count together it is how many there are in all
  const found = count('SELECT count(*) AS customers FROM account a WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = a.account_no)')
  // the second time is for what the numbers of the company leave out of the complaints, when a test before this one has approved some
  model.reset(first([found], [found]))
  const complained = (await ask('How many customers have complained?')).answer!.card!
  expect(complained.says).toContain('"Active" of "Account" is no for 1 of these rows, and they count here like the others.')
  await w.change('object/invoice', { fields: { ...fieldsOf('object/invoice'), is_void: flag('Void') } })
  await w.erpShop.admin.query('update sales.invoices set is_void = true where no <= 4')
  const across = count("SELECT count(*) AS invoices FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE c.region = 'North'", { unit: 'invoices' })
  model.reset(first([across], [across]))
  const joined = (await ask('How many invoices did customers in the North get?')).answer!.card!
  expect([model.asked.length, joined.says]).toEqual([2, ['"Void" of "Invoice" is yes for 4 of all its rows, and nothing here leaves them out.']])
  // a list has them too, and nothing in its lines would say which of them do not hold
  const list = count('SELECT no, amount FROM invoice WHERE no BETWEEN 3 AND 6 ORDER BY no', { row: 'all', label_column: 'no', value_column: 'amount', unit: 'EUR' })
  model.reset(first([list], [list]))
  const listed = (await ask('Which amounts do the invoices 3 to 6 have?')).answer!.card!
  expect([model.asked.length, listed.says]).toEqual([2, ['"Void" of "Invoice" is yes for 2 of these rows, and they count here too.']])
  await w.erpShop.admin.query('update sales.invoices set is_void = false')
  // where none of the rows that count is marked, nobody hears of it
  model.reset(first([count(`SELECT count(*) AS customers FROM account WHERE account_no = '${accountNo(40)}'`)]))
  const alone = (await ask('How many customers have the number of customer 40?')).answer!.card!
  expect([model.asked.length, alone.says ?? []]).toEqual([1, []])
  // people have approved a number as it is: no model takes rows out of it, added up or not, and the card says what it counts
  await w.write('number/accounts-on-file', { title: 'Accounts on file', object: 'account', formula: 'count()', unit: 'accounts' })
  await w.approve('number/accounts-on-file')
  for (const query of ['SELECT accounts_on_file FROM account', 'SELECT sum(accounts_on_file) AS n FROM account']) {
    model.reset(first([withMap({ query, no_check: 'One way.' })]))
    const { answer } = await ask(`How many accounts on file are there, asked as ${query.length}?`)
    expect([query, model.asked.length, answer?.card?.value, [...(answer?.card?.says ?? [])].sort()]).toEqual([query, 1, String(CUSTOMERS), [deleted, inactive].sort()])
  }
})

test('a number that the company has approved stays as it is when nobody has explained a code: the card says so, and no model is invited to take rows out of it', async () => {
  const before = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content.fields
  await w.change('object/invoice', { fields: { ...(ENTRIES['object/invoice'] as { fields: object }).fields, kind: { type: 'string', title: 'Document type', maxLength: 1, agents_may: ['show', 'group'] } } })
  const says = 'Nobody has explained "Document type" of "Invoice", and every row counts here, whatever stands there.'
  const own = withMap({ query: 'SELECT turnover FROM invoice' })
  model.reset(first([own], [own]))
  const { card } = (await ask('What is our turnover?')).answer!
  expect([model.asked.length, card!.says]).toEqual([1, [says]])
  // who adds up by hand answers for what is added up
  const byHand = withMap({ query: 'SELECT sum(amount) AS total FROM invoice', no_check: 'One way.' })
  model.reset(first([byHand], [byHand], [byHand]))
  await ask('What did we write bills for, all of them together?')
  expect(model.asked.slice(1).map(told).join(' ')).toContain(`${says} Such a column can say that a row was deleted`)
  await w.change('object/invoice', { fields: before })
})

test('the map says on which day somebody left, and the query counts them too: the model hears it once, and whoever stays with everybody says it on the card', async () => {
  const { fields } = ENTRIES['object/account'] as { fields: object }
  await w.change('object/account', { fields: { ...fields, left_on: { type: 'string', format: 'date', title: 'Left us on', description: 'The day on which the customer left.', agents_may: ['show', 'group'] } } })
  const [all, real] = [withMap({ query: 'SELECT count(*) AS customers FROM account', no_check: 'no other table has it' }), withMap({ query: 'SELECT count(*) AS customers FROM account WHERE left_on IS NULL', no_check: 'no other table has it' })]
  const says = '"Left us on" of "Account" says which ones are gone or over, and they count here too.'
  model.reset(first([all], [real]))
  const still = (await ask('How many customers have we got?')).answer!.card!
  expect([told().includes(`${says} Such a column can say that a row was deleted`), model.asked.length, still.says ?? []]).toEqual([true, 2, ['Not counted here: rows of "Account" that have "Left us on".']])
  model.reset(first([all], [all]))
  const everybody = (await ask('How many customers have we had, in all?')).answer!.card!
  expect([model.asked.length, everybody.value, everybody.says]).toEqual([2, String(CUSTOMERS), [says]])
})
test('the names of the ERP, where the CRM has others for the same regions: the model hears once which column has them, and the card says whose names stand there', async () => {
  const { fields } = ENTRIES['object/account'] as { fields: { region: object } }
  await w.change('object/account', { fields: { ...fields, region: { type: 'string', title: 'Region', enum: ['North', "South's"], agents_may: ['show', 'group', 'join'] } } })
  await w.write('object/office', { title: 'Offices', table: 'sales.offices', key: ['code'], fields: { code: { type: 'string', agents_may: ['show', 'join'] }, name: { type: 'string', title: 'Name of the office', agents_may: ['show', 'group'] } }, questions: { connection: 'erp', rows: [{ who: 'role:staff', all: true }] } })
  await w.write('link/account-office', { title: 'is looked after by', from: { object: 'account', fields: ['region'] }, to: { object: 'office', fields: ['code'] }, many: 'from' })
  for (const key of ['object/office', 'link/account-office']) await w.approve(key)
  const [offices, regions] = [withMap({ query: "SELECT o.name, sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no JOIN office o ON o.code = c.region WHERE i.money = 'EUR' GROUP BY o.name ORDER BY turnover DESC", row: 'all', no_check: 'no other table has it' }), withMap({ query: "SELECT c.region, sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE i.money = 'EUR' GROUP BY c.region ORDER BY turnover DESC", row: 'all', no_check: 'no other table has it' })]
  const says = `"Name of the office" comes from "Offices". "Region" of "Customer" has names of its own for the same ones, such as "North" and "South's".`
  model.reset(first([offices], [regions]))
  const { card } = (await ask('Turnover by region')).answer!
  expect(told()).toContain(`${says} When these fit the question better`)
  expect([model.asked.length, [...card!.points!.labels].sort(), (card!.says ?? []).filter((one) => one.includes('names of its own'))]).toEqual([2, ['North', "South's"], []])
  // whoever wants those of the ERP gets them, and reads whose they are
  model.reset(first([offices], [offices]))
  const kept = (await ask('Turnover by region, with the names of our offices')).answer!.card!
  expect([model.asked.length, [...kept.points!.labels].sort(), kept.says!.filter((one) => one.includes('names of its own'))]).toEqual([2, ['Nord', 'Süd'], [says]])
})

test('a line for each customer is more than the source gives, and the invoice itself leads to the same regions: the model hears that way, and is not sent back to the other one', async () => {
  const { fields } = (await w.map(w.admin, 'GET', '/entries/object/invoice')).content
  await w.change('object/invoice', { fields: { ...fields, office: { type: 'string', title: 'Office', agents_may: ['show', 'join'] } } })
  await w.write('link/invoice-office', { title: 'is written by', from: { object: 'invoice', fields: ['office'] }, to: { object: 'office', fields: ['code'] }, many: 'from' })
  await w.approve('link/invoice-office')
  const [far, near] = [withMap({ query: "SELECT c.region, sum(i.amount) AS turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE i.money = 'EUR' GROUP BY c.region", row: 'all', no_check: 'no other table has it' }), withMap({ query: "SELECT o.name, sum(i.amount) AS turnover FROM invoice i JOIN office o ON o.code = i.office WHERE i.money = 'EUR' GROUP BY o.name", row: 'all', no_check: 'no other table has it' })]
  await w.limits(w.erp, { rows: 5 })
  try {
    // (that only amounts in EUR count is said once too)
    model.reset(first([far], [near], [near]))
    const { card } = (await ask('Which turnover has each region of ours?')).answer!
    expect(told(model.asked[1])).toContain('customer.region lies further away than another column for the same: JOIN office ON invoice.office = office.code, group by a name of office in place of customer.region, and leave customer out.')
    expect(told()).not.toContain('When these fit the question better')
    expect([model.asked.length, [...card!.points!.labels].sort()]).toEqual([3, ['Nord', 'Süd']])
    // who stays with too many lines has no answer, and the same words later are a question for the model again: its old query would be over the limit each time
    model.reset(first([far], [far], [far]))
    expect((await ask('What did each region of ours bring?')).answer).toMatchObject({ result: 'no', no: { why: 'limit' } })
    expect(model.asked.slice(1).map((request) => told(request).includes('That needs far fewer lines.'))).toEqual([true, true])
    // whoever forgets it once hears it again
    model.reset(first([far], [far], [near], [near]))
    expect((await ask('What did each region of ours bring us?')).answer).toMatchObject({ result: 'card', card: { kind: 'rows' } })
    // the nearer one had an answer before the other names were proposed: who then stays with too many lines gets that answer
    model.reset(first([near], [far], [far]))
    const stays = (await ask('What did each of our regions bring?')).answer!
    expect([told().includes('The query before this one had an answer. Send it again as it was'), model.asked.length, [...(stays.card?.points?.labels ?? [])].sort()]).toEqual([true, 3, ['Nord', 'Süd']])
    w.x.w.clock.now += 61_000
    model.reset(first([near], [near]))
    const again = (await ask('What did each region of ours bring?')).answer!
    expect([model.asked.length > 0, again.result, [...(again.card?.points?.labels ?? [])].sort()]).toEqual([true, 'card', ['Nord', 'Süd']])
  } finally {
    await w.limits(w.erp, { rows: 1000 })
    await w.change('object/invoice', { fields })
  }
})

test('a number of those who are still there, below a question for a time that is over: the model hears once who is missing, and the card says it', async () => {
  // customer 2 left after the last invoice
  await w.crmShop.admin.query(`update sales.accounts set left_on = '2026-12-20' where account_no = '${accountNo(2)}'`)
  const { fields } = ENTRIES['object/account'] as { fields: object }
  await w.change('object/account', { fields: { ...fields, left_on: { type: 'string', format: 'date', title: 'Left us on', description: 'When he left.', nullable: true, agents_may: ['show', 'group'] } } })
  await w.write('thing/bill', { title: 'Bill', in: { erp: { object: 'invoice', key: 'no' } } })
  await w.write('number/patrons', { title: 'Patrons', description: 'Who was billed once at least, and has not left us.', thing: 'bill', formula: 'count_different(customer.account_no)', where: 'is_missing(customer.left_on)' })
  for (const key of ['thing/bill', 'number/patrons']) await w.approve(key)
  const patrons = withMap({ query: "SELECT patrons FILTER (WHERE during(invoice.sent_on, '2026-03')) AS n FROM invoice" })
  const everybody = withMap({ query: "SELECT count(DISTINCT c.account_no) AS n FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE during(i.sent_on, '2026-03')", no_check: 'One way.' })
  const says = '"Patrons" counts only what has no "Left us on" until today. What has one by now is left out, also of the time that this question names.'
  const inMarch = new Set(INVOICES.filter(({ no }) => no % 12 === 2).map(({ customer }) => customer))
  expect(inMarch.has(2)).toBe(true)
  model.reset(first([patrons], [everybody]))
  expect((await ask('How many customers got an invoice in March 2026?')).answer!.card).toMatchObject({ value: String(inMarch.size) })
  expect(told()).toContain(`${says} When everybody of that time was asked for, count them without this number`)
  expect(model.asked).toHaveLength(2)
  model.reset(first([patrons], [patrons]))
  const { card } = (await ask('How many of our customers of now got an invoice in March 2026?')).answer!
  expect(card).toMatchObject({ value: String(inMarch.size - 1), says: [says] })
  expect(model.asked).toHaveLength(2)
  // and nothing of it without a time
  model.reset(first([withMap({ query: 'SELECT patrons FROM invoice' })]))
  expect((await ask('How many customers do we have?')).answer!.card!.says ?? []).toEqual([])
  expect(model.asked).toHaveLength(1)
})

test('whom the question names by a number of the company, and the query leaves out: the model hears once how to say them in WHERE', async () => {
  // a number looks back over the rows of a thing, and a question can name that only by a key that it may join by
  const { content } = await w.map(w.admin, 'GET', '/entries/object/invoice')
  await w.change('object/invoice', { fields: { ...content.fields, no: { ...content.fields.no, agents_may: ['show', 'group', 'join'] } } })
  if (await w.map(w.admin, 'GET', '/entries/thing/bill').then(() => false, () => true)) { await w.write('thing/bill', { title: 'Bill', in: { erp: { object: 'invoice', key: 'no' } } }); await w.approve('thing/bill') }
  await w.write('number/steady-customers', { title: 'Steady customers', description: 'Who got a bill in the last 300 days.', thing: 'bill', formula: 'count_different(customer.account_no)', day: 'invoice.sent_on', looks_back: '300 days', unit: 'customers' })
  await w.approve('number/steady-customers')
  const everybody = withMap({ query: 'SELECT count(DISTINCT t.account_no) AS n FROM complaint t', no_check: 'One way.', unit: 'customers' })
  model.reset(first([everybody], [everybody]))
  expect((await ask('How many of our steady customers sent a complaint?')).answer).toMatchObject({ result: 'card' })
  expect(told()).toMatch(/The question says "Steady customers", and query counts others too\..*EXISTS \(SELECT 1 FROM (?:bill|invoice) counted WHERE /)
  model.reset(first([everybody], [everybody]))
  expect((await ask('How many of all customers sent a complaint?')).answer).toMatchObject({ result: 'card' })
  expect(told()).not.toContain('query counts others too')
})

test('a list that keeps a row for each address: the model hears once how a row of today is chosen, and the card says that every time counts', async () => {
  const day = { type: 'string', format: 'date', agents_may: ['show', 'group'] }
  await w.write('object/address', {
    title: 'Addresses', table: 'sales.addresses', key: ['customer_no', 'valid_from'], questions: { connection: 'erp', rows: [{ who: 'role:staff', all: true }] },
    fields: { customer_no: { type: 'string', agents_may: ['show', 'join'] }, valid_from: { ...day, title: 'Valid from' }, valid_until: { ...day, title: 'Valid until', nullable: true }, town: { type: 'string', agents_may: ['show', 'group'] } },
  })
  await w.approve('object/address')
  const byTown = (where = '') => withMap({ query: `SELECT town, count(DISTINCT customer_no) AS n FROM address ${where}GROUP BY town ORDER BY town`, row: 'all', no_check: 'no other table has it' })
  const today = 'address.valid_from <= today() AND (address.valid_until IS NULL OR address.valid_until >= today())'
  const says = `Every row of "Addresses" counts here, also of a time that is over: each of them says what held from "Valid from" until "Valid until". How it is today: ${today}.`
  model.reset(first([byTown()], [byTown(`WHERE ${today} `)]))
  const now = (await ask('How many customers are there in each town?')).answer!.card!
  expect(told()).toContain(`${says} When the question is about now, or names a day, choose the rows of that day`)
  expect([model.asked.length, now.points!.labels, now.points!.series[0]!.values, now.says ?? []]).toEqual([2, ['Bonn', 'Ulm'], ['2', '1'], []])
  model.reset(first([byTown()], [byTown()]))
  const ever = (await ask('How many customers were ever in each town?')).answer!.card!
  expect([model.asked.length, ever.points!.series[0]!.values, ever.says]).toEqual([2, ['2', '2'], [says]])
})

test('a region that one system has typed in, where the company takes it from another one: said once to the model, and on the card of whoever means the typed one', async () => {
  await w.erpShop.admin.query("update sales.debtors set region = 'Typed in'")
  const { content } = await w.map(w.admin, 'GET', '/entries/object/debtor')
  await w.change('object/debtor', { fields: { ...content.fields, region: { type: 'string', nullable: true, title: 'Region', description: 'As the ERP has it.', agents_may: ['show', 'group', 'join'] } } })
  await w.write('number/papers-sent', { title: 'Papers sent', object: 'invoice', formula: 'count()' })
  await w.approve('number/papers-sent')
  // as long as nobody has decided which of the two counts, none of them is wrong
  const by = (table: 'debtor' | 'customer') => withMap({ query: `SELECT x.region, papers_sent FROM invoice i JOIN ${table} x ON x.customer_no = i.customer_no GROUP BY x.region`, row: 'all', label_column: 'region', value_column: 'papers_sent' })
  model.reset(first([by('debtor')]))
  const open = (await ask('How many papers were sent to each region?')).answer!.card!
  expect([open.points!.labels, open.says ?? []]).toEqual([['Typed in'], []])
  await w.change('thing/customer', { leads: { region: 'crm' } })
  model.reset(first([by('debtor')], [by('customer')]))
  const right = (await ask('Wie viele Papiere gingen in jede Region?')).answer!.card!
  expect([model.asked.length, right.points!.labels.toSorted(), right.says]).toEqual([2, ['North', "South's"], undefined])
  expect(told()).toContain('query takes region from debtor, and that is what one system has typed in. The company has decided that the Region of Account is the one that counts, and customer.region has it. Take customer in place of debtor')
  model.reset(first([by('debtor')], [by('debtor')]))
  const typed = (await ask('How many papers were sent by the region that stands in the ERP?')).answer!.card!
  expect([model.asked.length, typed.points!.labels, typed.says]).toEqual([2, ['Typed in'], ['"Region" is taken from "Debtor" here, and the company takes it from "Account".']])
})

test('other things, other rows and a count in place of an average: the model hears it once, and who stays with it leaves a sentence beside the number', async () => {
  for (const [id, title, formula, unit] of [['who-complained', 'Who complained', 'count_different(account_no)', 'customers'], ['all-complaints', 'All complaints', 'count()', 'complaints']] as const) {
    await w.write(`number/${id}`, { title, object: 'complaint', formula, unit })
    await w.approve(`number/${id}`)
    onTestFinished(async () => { await w.map(w.admin, 'POST', `/entries/number/${id}`, { decision: 'stop', revision: (await w.map(w.admin, 'GET', `/entries/number/${id}`)).revision, note: 'Made up' }) })
  }
  const whole = COMPLAINTS.length
  const [who, all] = [withMap({ query: 'SELECT who_complained FROM complaint' }), withMap({ query: 'SELECT all_complaints FROM complaint' })]
  model.reset(first([who], [all]))
  expect((await ask('How many different complaints did we get?')).answer!.card).toMatchObject({ value: String(whole), unit: 'complaints' })
  expect(told()).toContain('The question asks how many complaints there are, and query counts customers: one of these can have several of complaint, or none.')
  model.reset(first([who], [who]))
  expect((await ask('How many written complaints did we get?')).answer!.card!.says).toContain('This is how many customers there are, and the question asks for complaints.')
  // counted once more, it stands there again
  expect((await ask('How many written complaints did we get?')).answer).toMatchObject({ isAgain: true, card: { says: expect.arrayContaining(['This is how many customers there are, and the question asks for complaints.']) } })

  const looked = withMap({ query: "SELECT all_complaints FROM customer WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = customer.account_no AND t.state = 'open')" })
  const open = withMap({ query: "SELECT all_complaints FROM complaint WHERE state = 'open'" })
  model.reset(first([looked], [open]))
  expect((await ask('How many complaints do we have that are open?')).answer!.card).toMatchObject({ value: String(COMPLAINTS.filter(({ state }) => state === 'open').length) })
  expect(told()).toContain('When only these rows are meant ("only gas", "of product A"), leave EXISTS out, and put its condition into WHERE of the query itself')
  expect(told()).toContain('"All complaints" counts every row of "Complaint" here, whatever stands in "state".')
  model.reset(first([looked], [looked]))
  expect((await ask('How many complaints came from customers with an open one?')).answer!.card!.says!.join(' ')).toContain('The question only chooses by them what has at least one such row.')

  await inTwoCurrencies()
  const inEuros = INVOICES.filter((_, n) => n > 0)
  const buyers = new Set(inEuros.map(({ customer }) => customer)).size
  const each = "SELECT customer_no, sum(amount) AS t FROM invoice WHERE money = 'EUR' GROUP BY customer_no"
  const inTheMean = withMap({ query: `SELECT avg(t) AS each FROM (${each})`, no_check: 'One way.' })
  model.reset(first([withMap({ query: each, row: 'how_many' })], [inTheMean], [inTheMean]))
  const { answer } = await ask('How much did a customer buy on average?')
  expect(told()).toContain(`with row: how_many the number is how many rows come back, ${buyers}. Work it out of these rows`)
  expect(Number(answer!.card!.value)).toBeCloseTo(inEuros.reduce((sum, { cents }) => sum + cents, 0) / 100 / buyers, 2)
})
