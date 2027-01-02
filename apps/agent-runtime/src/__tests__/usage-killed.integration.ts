/**
 * The sums of what agents cost (OBS-3, #2049) in the real program, as processes of their own: three of them are killed at fifty moments that nobody
 * chose while messages come in and the record from before is counted. Nothing is lost and nothing is counted twice.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(600_000)

const KILLS = 50
const PEOPLE = 6
const BEFORE = 12

const world = new HelpdeskWorld()
let settings = ''
let t: TestInstallation
let people: TestCaller[]
let ada: TestCaller
const running = new Set<OwnProcess>()

beforeAll(async () => {
  world.script = async ({ asked }) => `You said: ${asked.at(-1)!.split('\n')[0]}`
  t = await createInstallation((text) => (settings = world.settingsOfProcess(text)))
  const program = await t.start({ fetch: undefined })
  await helpdeskIn(program)
  people = await Promise.all(Array.from({ length: PEOPLE }, (_, n) => addPerson(program, `Person ${n}`, { finance: ['employee'] })))
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  // the record of before: the part is not on yet
  await Promise.all(people.map(async (who) => {
    const talker = new Talker(() => program, who)
    for (let n = 0; n < BEFORE / PEOPLE; n++) await talker.answer(await talker.begin(`before ${n}`))
  }))
  await program.stop()
  settings = settings.replace('    features: [chat]\n', '    features: [chat, usage]\n')
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

async function start(): Promise<OwnProcess> {
  const program = await startProcess(t, settings)
  running.add(program)
  // it lives from its first answer on: with every part on it is busy for a moment after it listens, and three that fall in that moment answer nobody for minutes
  for (const last = Date.now() + 10_000; Date.now() < last; await Bun.sleep(50)) if (await call({ url: program.url } as Program, ada, 'GET', '/api/v1/me').then(({ status }) => status < 500, () => false)) break
  return program
}
/** As long as programs are killed. */
let isFalling = false
/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (let last = Date.now() + 90_000; Date.now() < last; await Bun.sleep(50)) {
    // on a slow computer the programs live too shortly to answer everybody: this is patient from the last fall on
    if (isFalling) last = Date.now() + 90_000
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
async function answered(who: TestCaller, conversation: string): Promise<any> {
  for (let last = Date.now() + 180_000; ; await Bun.sleep(150)) {
    if (isFalling) last = Date.now() + 180_000
    const answer = (await ask(who, 'GET', `/conversations/${conversation}/messages?after=0&limit=2`)).messages[1]
    if (['answered', 'failed', 'stopped'].includes(answer.state)) return answer
    if (Date.now() > last) throw new Error(`No answer: ${JSON.stringify(answer)}`)
  }
}

test(`three programs are killed at ${KILLS} moments while messages come in: the sums are those of the record`, async () => {
  let kills = 0
  isFalling = true
  const loops = [0, 1, 2].map(async (n) => {
    await Bun.sleep(n * 400)
    for (let program = await start(); ; program = await start()) {
      await Bun.sleep(300 + Math.random() * 1_500)
      if (kills >= KILLS) return
      kills++
      running.delete(program)
      await killProcess(program)
    }
  })
  // nobody waits for the answer before the next one asks, so that there is always something at work when a program dies
  const answers: Array<Promise<void>> = []
  await Promise.all([...loops, ...people.map(async (who, n) => {
    for (let sent = 0; kills < KILLS; sent++) {
      const text = `message ${n} ${sent}`
      const { conversation } = await ask(who, 'POST', '/conversations', { package: 'helpdesk', agent: 'refunds', text })
      answers.push(answered(who, conversation).then((answer) => expect(wordsOf(answer)).toBe(`You said: ${text}`)))
      await Bun.sleep(Math.random() * 1_200)
    }
  })])
  isFalling = false
  await Promise.all(answers)
  const sent = answers.length
  expect(sent).toBeGreaterThan(KILLS)
  await until('all of the record is counted', async () => (await ask(ada, 'GET', '/usage')).isComplete, 60_000)

  // a program that was killed after the model answered asks it again: both calls are in the record, and both were paid
  const [record] = (await t.owner`
    select count(*)::int as calls, count(distinct run_id)::int as runs, sum((details #>> '{usage,input}')::bigint)::int as "tokensIn", sum((details #>> '{usage,output}')::bigint)::int as "tokensOut", sum((details ->> 'costUsd')::numeric)::text as "costUsd"
    from run_events where area_id = 'finance' and type = 'model.called'`) as [{ calls: number; runs: number; tokensIn: number; tokensOut: number; costUsd: string }]
  expect(record.runs).toBe(sent + BEFORE)
  for (const by of ['agent', 'person', 'model', 'day', 'all']) {
    const { total, lines } = await ask(ada, 'GET', `/usage?by=${by}`)
    expect({ by, ...total, costUsd: Number(total.costUsd) }).toMatchObject({ by, runs: record.runs, tokensIn: record.tokensIn, tokensOut: record.tokensOut, costUsd: Number(record.costUsd) })
    expect(lines.length).toBeGreaterThan(0)
  }
  const each = (await t.owner`
    select s.for_person as id, count(distinct r.id)::int as runs, sum((e.details #>> '{usage,input}')::bigint)::int as "tokensIn"
    from run_events e join runs r on r.area_id = e.area_id and r.id = e.run_id join starts s on s.area_id = e.area_id and s.run_id = e.run_id where e.type = 'model.called' group by 1 order by 1`) as Array<{ id: string; runs: number; tokensIn: number }>
  const { lines } = await ask(ada, 'GET', '/usage?by=person')
  expect(lines.map(({ payer, runs, tokensIn }: any) => ({ id: payer.id, runs, tokensIn })).sort((a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : 1))).toEqual([...each].sort((a, b) => (a.id < b.id ? -1 : 1)))
  expect(((await t.owner`select sum(calls)::int as n from usage_days`) as [{ n: number }])[0].n).toBe(record.calls)
})
