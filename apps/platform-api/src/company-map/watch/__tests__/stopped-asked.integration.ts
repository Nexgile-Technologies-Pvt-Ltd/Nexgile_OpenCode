/**
 * The page "Ask" and a source that changed (CMP-8): a question about something that gives no answer now ends with the reason, in whichever way it is found out, and no model looks for another way to it.
 * In two databases that answer, with a model that is only made up.
 */
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { MapAnswer, MapAskLine } from '@nexgile/platform-client'
import { type GotByModel, ScriptedChat } from '../../../../test/helpers/scripted-chat.ts'
import type { Person, WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { HERE } from '../../../data-connections/__tests__/data-world.ts'
import { type DataEnv, dataEnv } from '../../../data-connections/env.ts'
import { type AcrossWorld, acrossWorld, openTurnover } from '../../across/__tests__/across-world.ts'
import { type Call, first, MODEL } from '../../ask/__tests__/ask-world.ts'
import { askTheMap } from '../../ask/answer.ts'
import { watchEnv } from '../env.ts'
import { lookAfterRead } from '../jobs.ts'

let w: AcrossWorld
let app: WorldApp
let env: DataEnv
const model = new ScriptedChat()
const GONE = 'The column "amount" of the table "sales.invoices" is gone.'

beforeAll(async () => {
  w = await acrossWorld()
  const watch = watchEnv(w.x.w.deps)
  w.x.hooks.afterCheck = (orgId, connectionId) => lookAfterRead(watch, orgId, connectionId)
  app = w.x.w.app({ deps: { flags: w.x.w.deps.flags }, config: { rateLimitFactor: 1_000, dataHosts: { allowPrivateAddresses: HERE } } })
  env = w.quiet(dataEnv(app.deps))
  const made = await app.call(w.admin, 'POST', `/api/v1/orgs/${w.x.A}/ai-connections`, { slug: 'quick', name: 'Quick', providerType: 'pi', presetId: 'deepseek', models: [MODEL], defaultModel: MODEL, workspaceScope: 'all', apiKey: 'sk-made-up-0000000000000000' })
  expect(made.status).toBe(201)
  await w.write('word/sales', { title: 'Sales', description: 'What people in the sales team call our turnover.', also: ['Umsatz'], stands_for: { number: 'turnover' } })
  await w.approve('word/sales')
  await readAgain()
  await w.erpShop.admin.query('alter table sales.invoices rename column amount to gross')
  await readAgain()
}, 180_000)
afterAll(async () => { model.close(); env?.sessions.close(); await w?.close() }, 60_000)
beforeEach(async () => {
  model.reset()
  await w.sql`delete from company_map_asked`
  w.x.w.clock.now += 61_000
})

async function readAgain(): Promise<void> {
  w.x.w.clock.now += 120_000
  await w.x.call(w.admin, 'POST', `${w.x.at(w.erp.id)}/check`, undefined, 202)
  await w.x.work()
}
async function ask(question: string, { who = w.editor, follows = null }: { who?: Person; follows?: string | null } = {}): Promise<{ id: string; answer: MapAnswer }> {
  const lines: MapAskLine[] = []
  const id = Bun.randomUUIDv7()
  await askTheMap(app.deps, env, {
    orgId: w.x.A, userId: who.userId, manages: who === w.admin || who === w.owner, question, follows, timeZone: 'Europe/Berlin', mayGoOn: async () => true, signal: AbortSignal.timeout(60_000), emit: (line) => { lines.push(line) }, id,
  })
  const answer = lines.flatMap((line) => ('answer' in line ? [line.answer] : []))[0]
  if (!answer) throw new Error(JSON.stringify(lines))
  return { id, answer }
}
const stoppedFor = (answer: MapAnswer) => { expect(answer).toMatchObject({ result: 'no', card: null, no: { why: 'stopped', message: expect.stringContaining(GONE) } }) }
const sent = async () => (await w.sql`select statement from data_questions where org_id = ${w.x.A} and statement ilike '%sales.invoices%'`).length
const countOpen: Call = ['count', { source: 'CRM', sql: "select count(*) as n from sales.complaints where state = 'open'", check_sql: null, no_check: 'There is only one table of them.', row: 'last', unit: 'complaints' }]
/** The id in square brackets before what gives no answer. */
const idOfStopped = ({ instructions }: GotByModel): string => /\[([^\]]+)\][^\n]*no answer/i.exec(instructions)?.[1] ?? ''

test('whoever names it hears why at once, and no model is asked', async () => {
  for (const question of ['What is our turnover?', 'Wie hoch ist der Umsatz?', 'Sales of last month']) stoppedFor((await ask(question)).answer)
  expect([model.asked.length, await sent()]).toEqual([0, 0])
})

test('a question that does not name it: the model says which one is meant, and the app says why', async () => {
  let told = ''
  model.reset((got, n) => {
    told = idOfStopped(got)
    return first([['cannot_answer', { reasons: [{ why: 'missing' }], closest: [], stopped: told }] as Call])(got, n)
  })
  const { answer } = await ask('How much money did our customers bring us?')
  expect(told).not.toBe('')
  stoppedFor(answer)
  expect(await sent()).toBe(0)
})

test('a question that goes on from another one names it only together with that one', async () => {
  // it hears once that the map has this source
  model.reset(first([countOpen], [countOpen]))
  const before = await ask('How many complaints are open?')
  expect(before.answer.result).toBe('card')
  model.reset(first([['count', { ...(countOpen[1] as object), source: 'ERP', sql: 'select sum(gross) as n from sales.invoices', unit: 'euros', whole_question: 'What is the turnover of customers with open complaints?' }] as Call]))
  stoppedFor((await ask('And what did those bring us?', { follows: before.id })).answer)
  expect([model.asked.length, await sent()]).toEqual([1, 0])
})

test('with the names of the map nothing is counted either, and the reason is the same', async () => {
  model.reset(first([['count_with_map', { query: 'SELECT turnover FROM invoice', row: 'last', no_check: 'There is only one table of them.' }] as Call]))
  stoppedFor((await ask('How much money did our customers bring us?')).answer)
  expect(await sent()).toBe(0)
})

test('of whom the source is not hears nothing of it, and the same question counts again once the column has its name back', async () => {
  await w.set(w.erp, { audience: { of: 'people', people: [w.owner.userId] } })
  try {
    model.reset(first([['cannot_answer', { reasons: [{ why: 'missing' }], closest: [] }] as Call]))
    const { answer } = await ask('What is our turnover?')
    expect(answer.result).toBe('none')
    // the rules that every model gets speak of "open invoices" too, whatever the map has
    expect(JSON.stringify([answer, model.asked]).replaceAll('whose open invoices are more', '')).not.toMatch(/\bamount\b|invoice|ERP/)
  } finally { await w.set(w.erp, { audience: { of: 'everyone', people: [] } }) }

  await w.erpShop.admin.query('alter table sales.invoices rename column gross to amount')
  await readAgain()
  const at = `/api/v1/orgs/${w.x.A}/company-map/source-changes`
  const { items } = (await app.call(w.admin, 'GET', at)).body as { items: Array<{ source: string; mark: string; changes: Array<{ id: string; answers: string[] }> }> }
  const [{ source, mark, changes }] = items as [typeof items[0]]
  expect(changes.flatMap(({ answers }) => answers)).toEqual(['again'])
  expect((await app.call(w.admin, 'POST', `${at}/${source}`, { mark, answers: changes.map(({ id }) => ({ id, is: 'again' })) })).status).toBe(200)
  model.reset(first([['count_with_map', { query: `SELECT turnover FROM invoice i JOIN customer c ON c.customer_no = i.customer_no WHERE EXISTS (SELECT 1 FROM complaint t WHERE t.account_no = c.account_no AND t.state = 'open')`, row: 'last', no_check: 'There is only one table of them.' }] as Call]))
  expect((await ask('What is the turnover of customers with an open complaint?')).answer.card?.value).toBe(openTurnover())
})

test('the question that finds out that a column is gone offers nothing that hangs on it', async () => {
  const turnover: Call = ['count_with_map', { query: 'SELECT turnover FROM invoice', row: 'last', no_check: 'There is only one table of them.' }]
  model.reset(first([turnover]))
  const question = 'What is the turnover of our invoices?'
  // somebody who may ask this one system alone: of two, nothing of the one that broke is offered at all
  await w.set(w.crm, { audience: { of: 'people', people: [w.owner.userId] } })
  expect((await ask(question)).answer.result).toBe('card')
  await w.erpShop.admin.query('alter table sales.invoices rename column amount to gross')
  // nothing has looked at the ERP since: the question has it read again, and waits for that
  model.reset(first([turnover]))
  let isAsking = true
  const works = (async () => { while (isAsking) { await w.x.work(); await Bun.sleep(100) } })()
  const { answer } = await ask(question).finally(() => { isAsking = false })
  await works
  expect(answer).toMatchObject({ result: 'no', card: null })
  expect(answer.no!.message).toContain(GONE)
  const offers = answer.closest.map(({ text }) => text)
  expect(offers.length).toBeGreaterThan(0)
  expect(offers.filter((text) => /turnover|sales$|umsatz|^invoice/i.test(text))).toEqual([])
}, 60_000)
