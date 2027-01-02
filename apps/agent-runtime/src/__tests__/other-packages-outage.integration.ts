/**
 * PostgreSQL is away for 30 seconds while one package calls the other (FLW-5, #2066), in the real program as a process of its own: while each of the
 * agents of both packages waits for its model, while the other package books something, and while a person of the other team is asked. Afterwards
 * each offer is there, each call has happened once, and the money is counted once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, type OwnProcess, startProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'
import { askedBy, ENQUIRY, officesIn, OfficesWorld, usualWords } from './two-packages.ts'

setDefaultTimeout(240_000)

/** So long PostgreSQL is away. */
const AWAY = Number(process.env.AWAY_MS ?? 30_000)
/** Each of them holds one offer: an agent before its question to another one, or before its answer, and the booking of the other package. */
const MOMENTS = ['writer asks', 'payment-reader asks', 'credit-expert answers', 'writer answers', 'the other package books'] as const
type Moment = (typeof MOMENTS)[number]

const world = new OfficesWorld()
let t: TestInstallation
let line: Proxy
let copy: OwnProcess
let bob: TestCaller
let fiona: TestCaller
let ada: TestCaller

beforeAll(async () => {
  let settings = ''
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text)))
  const first = await t.start({ fetch: undefined })
  await officesIn(first)
  bob = await addPerson(first, 'Bob', { finance: ['builder', 'operator'] })
  fiona = await addPerson(first, 'Fiona', { finance: ['finance-lead', 'operator'] })
  ada = await addPerson(first, 'Ada', { finance: ['administrator', 'operator'] })
  await first.stop()
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
  copy = await startProcess(t, settings)
}, 90_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await world.stop()
})

async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const answer = await call({ url: copy.url } as Program, who, method, `/api/v1/areas/finance${path}`, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}
const begin = async (enquiryId: string, total = '1200.00'): Promise<string> => (await ask(bob, 'POST', '/workflows/new-offer/runs', { input: { ...ENQUIRY, enquiryId, total } })).runId

test(`the database is away for ${AWAY / 1000} seconds in the middle of six calls: every offer is written, and nothing happens twice`, async () => {
  const held = new Set<Moment>()
  const back = Promise.withResolvers<void>()
  let isHolding = false
  const hold = async (moment: string): Promise<void> => {
    if (!isHolding || !(MOMENTS as readonly string[]).includes(moment) || held.has(moment as Moment)) return
    held.add(moment as Moment)
    await back.promise
  }
  world.model.script = async (heard) => {
    await hold(`${askedBy(heard)} ${heard.answers.length > 0 ? 'answers' : 'asks'}`)
    return usualWords(heard)
  }
  world.offices.before = (called) => hold(called === 'PUT ledgerly/customers/C-1/note' ? 'the other package books' : '')

  // the large one waits for the person before the others begin, so that it takes the place of none of them
  const large = begin('E-large', '9000.00')
  const isAsked = async (): Promise<boolean> => (await t.owner`select 1 from questions where state = 'open'`).length === 1
  await until('a person of the other team is asked', isAsked, 60_000)
  isHolding = true
  const runs = await Promise.all([large, ...['E-1', 'E-2', 'E-3', 'E-4', 'E-5'].map((id) => begin(id))])
  await until('each moment holds one offer', () => held.size === MOMENTS.length, 60_000)
  const before = (await t.owner`select count(*)::int as n from runs`)[0].n

  await line.fault('not_reachable')
  // the models and the other system go on in the middle of it
  await Bun.sleep(AWAY / 3)
  back.resolve()
  await Bun.sleep((AWAY * 2) / 3)
  await line.fault('none')
  await until('the program answers again', () => ask(fiona, 'GET', `/runs/${runs[0]}`).then(() => true, () => false), 60_000)
  const [{ id: question }] = (await t.owner`select id from questions where state = 'open'`) as [{ id: string }]
  await ask(fiona, 'POST', `/questions/${question}/answer`, { answer: { may: 'yes' } })

  const open = (): Promise<unknown[]> => t.owner`select r.id, r.package, r.workflow, r.state, (select string_agg(concat(s.step_key, ' try ', s.attempt, ' ', s.failures, ' failures ', s.away, ' pauses, since ', s.started_at, ': ' || s.error), ', ') from agent_engine.steps s where s.run_id = r.id::text and not s.done) as at from runs r where r.ended_at is null order by r.id`
  await until('every offer is over', async () => (await open()).length === 0, 120_000).catch(async () => expect(await open()).toEqual([]))
  const all = (await t.owner`select id, package, workflow, state, parent_run_id as parent, error from runs order by id`) as Array<{ id: string; package: string; workflow: string; state: string; parent: string | null; error: unknown }>
  expect(all.filter(({ state }) => state !== 'done')).toEqual([])
  for (const id of runs) expect(all.filter(({ parent }) => parent === id).map(({ workflow }) => workflow).toSorted()).toEqual(['ask:credit-expert', 'check-customer'])
  expect(all).toHaveLength(runs.length * 3)
  // it was in the middle of it: not all of them had asked the other package when the database went away
  expect(before).toBeLessThan(all.length)
  expect(world.offices.shared.booked.toSorted()).toEqual([...['E-1', 'E-2', 'E-3', 'E-4', 'E-5', 'E-large'].map((id) => `PUT offer ${id}`), ...runs.map(() => 'PUT note C-1')].toSorted())

  await until('all of the record is counted', async () => (await ask(ada, 'GET', '/usage')).isComplete, 60_000)
  const [{ usd }] = (await t.owner`select sum((details ->> 'costUsd')::numeric)::text as usd from run_events where type = 'model.called'`) as [{ usd: string }]
  const { total, lines } = await ask(ada, 'GET', '/usage?by=package')
  expect(Number(total.costUsd)).toBeCloseTo(Number(usd), 9)
  expect(lines.map((one: any) => one.package).toSorted()).toEqual(['credit-check', 'new-offer'])
})
