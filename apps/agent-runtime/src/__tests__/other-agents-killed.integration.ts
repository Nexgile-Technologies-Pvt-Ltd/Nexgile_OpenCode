/**
 * Our agents ask the agent of another company (OPN-3) while the program is killed: two programs, as processes of their own behind one address,
 * fall at places that nobody chose while 50 runs order, ask, are asked back and wait for work that takes long over there. Each order reaches
 * the other company once, and each run ends with what really happened. Then the database is away in the middle.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { dayAhead } from '../../../../infra/dev/fake-apps/a2a/shipments.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { AREA, type Api, asksFreight, beginRun, eventsOf, type ParcelsWorld, parcelsWorld, runWhen, type TaskThere } from './parcels-world.ts'

setDefaultTimeout(300_000)

/** What the other agent does with an order: as usual, with the open line cut in the middle, with a question back, or not before somebody there has done it. */
const WAYS = ['usual', 'line_cut', 'asks', 'never_finished'] as const
type Way = (typeof WAYS)[number] | 'agent'
interface Job { number: string; way: Way; day: string }
const DAY = dayAhead(new Date(), 20)
const jobs = Array.from({ length: 50 }, (_, n): Job => ({ number: String(90_100 + n), way: n % 5 === 4 ? 'agent' : WAYS[n % 5]!, day: DAY }))
/** For the test in which the database is away. */
const later = [...WAYS, 'agent' as const].map((way, n): Job => ({ number: String(90_200 + n), way, day: DAY }))

let w: ParcelsWorld
let settings = ''
let door: Bun.Server<undefined>
let line: Proxy
let olga: TestCaller
let lena: TestCaller
let aldo: TestCaller
const running = new Set<OwnProcess>()
const programs: OwnProcess[] = []
/** One of those that live now. */
const anyone = (): OwnProcess | undefined => [...running][Math.floor(Math.random() * running.size)]

beforeAll(async () => {
  w = await parcelsWorld({ settings: { call_back: true, seconds: 10 } })
  const program = await w.start()
  // 50 orders on one day. Of an order whose program was killed before it left, the ledger is sure after this time and not after five minutes
  await w.install(program, { 'ontology/actions/move-delivery.yaml': (text) => text.replace('max: 20', 'max: 500').replace('check: { read: get-shipment,', 'check: { read: get-shipment, late: 5s,') })
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  lena = await addPerson(program, 'Lena', { finance: ['shipping-lead'] })
  aldo = await addPerson(program, 'Aldo', { finance: ['auditor'] })
  const { port } = new URL(program.url)
  await program.stop()
  // both programs stand behind the address of the installation, where the other agent calls back
  settings = w.settingsText().replace(`listen: 127.0.0.1:${port}`, 'listen: 127.0.0.1:0')
  door = Bun.serve({
    port: Number(port), hostname: '127.0.0.1',
    async fetch(request) {
      const { pathname, search } = new URL(request.url)
      const body = await request.arrayBuffer()
      const one = anyone()
      return one ? await fetch(`${one.url}${pathname}${search}`, { method: request.method, headers: request.headers, body }).catch(() => new Response(null, { status: 502 })) : new Response(null, { status: 503 })
    },
  })
  const database = new URL(w.t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  w.t.env.DB_URL = database.href
  w.model.script = asksFreight('88213')
  await w.apps.do('a2a', 'habits', { pace_ms: 150 })
  for (const { number, way } of [...jobs, ...later]) {
    if (way === 'agent') continue
    await w.apps.do('a2a', 'shipment', { number })
    if (way !== 'usual') await w.next(way, { contains: `shipment ${number} on` })
  }
}, 120_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await door?.stop(true)
  await w?.drop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(w.t, settings)
  running.add(program)
  programs.push(program)
  return program
}
/** The same request with the same key, until a program that lives answers it. */
const ask: Api = async (who, method, path, body) => {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    const program = anyone()
    const answer = program && (await call({ url: program.url } as Program, who, method, `${AREA}${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 500) return answer
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
  }
  throw new Error(`Nobody has answered ${method} ${path}: ${got}`)
}

/** What the run waits for, or null when it is over. */
async function waitsFor(runId: string, ...about: string[]): Promise<{ about: string; id: string } | null> {
  const waits = (run: any) => run.waitsFor.find((one: { about: string }) => about.includes(one.about))
  const run = await comesTo(runId, (run) => waits(run) !== undefined)
  return waits(run) ?? null
}
/** What happened in a run, for the message of a test that fails. */
async function storyOf(runId: string): Promise<string> {
  const rows = await Promise.all([
    w.t.owner`select state, turn, task_id, look_at, looks, silences, is_given_up from a2a_talks where run_id = ${runId}`,
    w.t.owner`select id, turn, told_at from a2a_waits where run_id = ${runId}`,
    w.t.owner`select state, waits_for, sent_at, answer_by, changed_at from action_attempts where run_id = ${runId}`,
  ])
  return [...(await eventsOf(ask, aldo, runId)), ...rows].map((one) => JSON.stringify(one).slice(0, 700)).join('\n')
}
/** The run when it is over or `holds`: what a killed program had sent is looked for by another one after 20 seconds. */
const comesTo = (runId: string, holds: (run: any) => boolean = () => false): Promise<any> =>
  runWhen(ask, olga, runId, (run) => ['done', 'failed', 'canceled', 'timed_out'].includes(run.state) || holds(run), 150_000).catch(async (err: Error) => {
    throw new Error(`${err.message}\n${await storyOf(runId)}`)
  })
const ordersOf = (number: string): TaskThere[] => w.tasks().filter(({ asked }) => asked[0]!.words.startsWith(`Please deliver shipment ${number} on`))

/** One run from its beginning to its end, with what people do for it here and over there. */
async function work({ number, way, day }: Job): Promise<string> {
  if (way === 'agent') return await beginRun(ask, olga, 'parcel', { questionId: `Q-${number}`, question: 'Where is my parcel? Send me the delivery note too.' })
  const runId = await beginRun(ask, olga, 'move', { questionId: `Q-${number}`, number, day })
  const approval = await waitsFor(runId, 'approval')
  if (approval === null) throw new Error(`Nobody was asked for a yes to ${number}`)
  const yes = await ask(lena, 'POST', `/approvals/${approval.id}/decide`, { answer: 'yes' })
  expect(['taken', 'late']).toContain(yes.body.outcome)
  if (way === 'asks') {
    const question = await waitsFor(runId, 'question')
    if (question === null) throw new Error(`Nobody was asked the question about ${number}: ${await storyOf(runId)}`)
    const { body } = await ask(olga, 'POST', `/questions/${question.id}/answer`, { answer: { answer: 'Austria' } })
    expect(['taken', 'late']).toContain(body.outcome)
  }
  if (way === 'never_finished') {
    for (const last = Date.now() + 90_000; ordersOf(number).length === 0 && Date.now() < last;) await Bun.sleep(100)
    await Bun.sleep(Math.random() * 6_000)
    const [task] = ordersOf(number)
    if (!task) throw new Error(`The order for ${number} did not arrive`)
    await w.apps.do('a2a', 'shipment', { number, day })
    await w.apps.do('a2a', 'go_on', { task: task.id, state: 'completed', text: `Shipment ${number} comes on ${day}.`, data: { number, day } })
  }
  return runId
}

/** What the record of a run and the other company say about it. */
async function expectOnce({ number, way, day }: Job, runId: string): Promise<void> {
  const run = await comesTo(runId)
  const events = await eventsOf(ask, aldo, runId)
  if (run.state !== 'done') throw new Error(`${number} (${way}) is ${run.state}: ${JSON.stringify(run.error)} ${events.map(({ type }) => type).join(', ')}`)
  const count = (type: string, about: (event: any) => boolean = () => true) => events.filter((event) => event.type === type && about(event)).length
  if (way === 'agent') {
    // it only asks, so a run may ask again after its program was killed. Its answer is there once, with the file
    const ends = events.filter(({ type }) => type === 'run.finished')
    expect([number, ends.map(({ output }) => /Shipment 88213 is in Linz/.test(JSON.stringify(output)))]).toEqual([number, [true]])
    expect(count('file.came')).toBeGreaterThan(0)
    return
  }
  const asked = events.find(({ type, tool }) => type === 'action.asked' && tool.id === 'move-delivery')
  const ofOrder = ({ requestKey }: any) => requestKey === asked.requestKey
  expect([number, count('approval.decided'), count('action.done', ofOrder), count('question.answered')]).toEqual([number, 1, 1, way === 'asks' ? 1 : 0])
  // over there: one task with one order in it, done once
  expect(ordersOf(number).map(({ state, asked }) => [state, asked.length])).toEqual([['TASK_STATE_COMPLETED', way === 'asks' ? 2 : 1]])
  expect(w.shipment(number)).toMatchObject({ day, changes: way === 'never_finished' ? 0 : 1 })
}

test('two programs are killed at random places while 50 runs ask the agent of another company: no order is lost, and none is given twice', async () => {
  const calm = Date.now() + 25_000
  let falls = 0
  const falling = Array.from({ length: 2 }, async (_, n) => {
    await Bun.sleep(n * 700)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(300 + Math.random() * 1_800)
      // on a slow machine a program needs so long to start that the time alone would leave too few falls
      if (Date.now() > calm && falls > 5) return program
      running.delete(program)
      await killProcess(program)
      falls++
    }
  })
  const runs = await Promise.all(jobs.map(async (job) => {
    await Bun.sleep(Math.random() * 15_000)
    return await work(job)
  }))
  await Promise.all(falling)
  for (const [n, runId] of runs.entries()) await expectOnce(jobs[n]!, runId)
  expect(falls).toBeGreaterThan(5)
  // no task waits for anybody any more, here or over there
  expect([...(await w.t.owner`select distinct state from a2a_talks where state <> 'over'`)]).toEqual([])
  expect(w.tasks().filter(({ lines }) => lines > 0)).toEqual([])
  // no key and no word of a task in what the programs have written about themselves
  const said = JSON.stringify([...w.t.lines, ...programs.flatMap(({ lines }) => lines)])
  expect(said.length).toBeGreaterThan(5_000)
  expect(said).not.toContain(w.t.env.FREIGHT_KEY!)
  console.info(`${falls} kills, ${w.tasks().length} tasks over there for ${jobs.length} runs`)
})

test('the database is away for 30 seconds in the middle: the programs go on by themselves, and each order is there once', async () => {
  const all = Promise.all(later.map(work))
  for (const last = Date.now() + 60_000; ordersOf(later[0]!.number).length === 0 && Date.now() < last;) await Bun.sleep(50)
  await line.fault('not_reachable')
  await Bun.sleep(30_000)
  await line.fault('none')
  for (const [n, runId] of (await all).entries()) await expectOnce(later[n]!, runId)
})
