/**
 * Tests out of real cases in the real program (QUA-3, #2043), as processes of their own: two people work through 50 cases while three programs share
 * the database and are killed 50 times at moments that nobody chose, and then the database goes away. Each case reaches Studio once, with the bytes
 * that both people have seen.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { StudioLinkCase } from '@nexgile/agent-spec/studio-link'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { refundThatWas } from './cases-out.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

// two and a half minutes on a machine of its own, and longer beside other work
setDefaultTimeout(600_000)

const CASES = 50
const PROGRAMS = 3
const KILLS = 50
/** So many are left for the moment when nobody is killed any more and the database goes away: twice as many as are worked on at a time. */
const AT_THE_END = 8

const world = new QualityWorld()
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let settings = ''
let t: TestInstallation
let line: Proxy
let olga: TestCaller
let omar: TestCaller
const runs: string[] = []
const running: OwnProcess[] = []

beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation((text) => (settings = world.settings(null)(text).replace('https://studio.example.com', server.url)))
  const program = await t.start()
  olga = await addPerson(program, 'Olga', { finance: ['operator'] })
  omar = await addPerson(program, 'Omar', { finance: ['operator'] })
  for (let n = 0; n < CASES; n++) runs.push(await refundThatWas(program, { input: { invoiceId: `INV-20${n}`, customer: `customer-${n}@post.test`, reason: `The lamp ${n} came twice` } }))
  await program.stop()
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => { throw new Error(text) } }, t.env)
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 90_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await Promise.all([world.stop(), server?.stop()])
})

/** The first step of a case takes far longer than the others, so whoever kills has to look for both. */
type Kind = 'first' | 'later'
/** How many steps each program is at now. */
const atWork = new Map<OwnProcess, Record<Kind, number>>()
/** By any program that lives. Null: it was killed meanwhile, or none lives. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<{ status: number; body: any } | null> {
  const program = running[Math.floor(Math.random() * running.length)]
  if (!program) return null
  const kind: Kind = path.endsWith('/case-test') ? 'first' : 'later'
  const work = atWork.get(program) ?? { first: 0, later: 0 }
  atWork.set(program, work)
  if (method === 'POST') work[kind]++
  const [begunAway, before] = [isAway, outages]
  const answer = await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body).catch(() => null)
  if (method === 'POST') work[kind]--
  // a program that stops, or whose database has not answered yet. On a slow machine one question lasts longer than all of the time without it
  if (begunAway || outages > before) metAway++
  return answer && answer.status < 500 ? answer : null
}

/** Every refusal. */
const wrong: unknown[] = []
/** Steps whose answer nobody got, and those of them that were done all the same. */
const lost = { steps: 0, done: 0 }
/** Whether the database is away, and how many questions met that. They wait for it, or get no answer. */
let isAway = false
let outages = 0
let metAway = 0
/** How many of the hands have a case before them. */
let atCases = 0

/** One case from the run to the second yes. Each step is asked for until there is an answer, as somebody presses the button once more. */
async function workThrough(run: string, n: number): Promise<void> {
  for (;;) {
    await Bun.sleep(Math.random() * 40)
    const made = await ask(olga, 'POST', `/runs/${run}/case-test`, {})
    if (!made) continue
    if (made.status === 409) return void wrong.push([n, made.body])
    const { id } = made.body as { id: string }
    for (let before = 0; ; ) {
      await Bun.sleep(Math.random() * 40)
      const seen = await ask(olga, 'GET', `/case-tests/${id}`)
      if (!seen) continue
      const { state, revision } = seen.body
      if (before > 0 && before !== revision) lost.done++
      before = 0
      if (state === 'agreed' || state === 'sent') return
      const step = async (who: TestCaller, what: string, body: object) => {
        const answer = await ask(who, 'POST', `/case-tests/${id}/${what}`, { revision, ...body })
        if (answer && answer.status !== 200) wrong.push([n, what, answer.status, answer.body])
        if (answer) return
        lost.steps++
        before = revision
      }
      if (state === 'asked') await step(omar, 'agree', {})
      else if (JSON.stringify(seen.body.open.shown).includes('by_hand')) await step(olga, 'ask', { right: { asItWas: false, text: `Lamp ${n} has to stay`, result: 'refused', actions: [] } })
      else await step(olga, 'replace', { text: `lamp ${n}` })
      if (wrong.length > 20) return
    }
  }
}

test(`${CASES} cases go to Studio once each, while ${PROGRAMS} programs are killed ${KILLS} times, Studio is away now and then, and the database goes away`, async () => {
  // the work of a program that is gone goes to another one after a minute, and so long Studio is not asked again. Nobody waits for it here
  const aMinuteLater = async () => {
    await t.owner`update receivers set taken_until = now()`
    await t.owner`update case_tests set next_at = now() where state = 'agreed'`
  }
  let kills = 0
  let isOver = false
  // Studio thinks about every tenth one for longer than a program lives here: it has the test, and its answer finds nobody. By chance alone no
  // program was killed at that moment on a slow machine
  let sent = 0
  studio.casesTakeMs = () => (sent++ % 10 === 0 && kills < KILLS - 2 * PROGRAMS ? 10_000 : 20 + Math.random() * 200)
  const start = async () => {
    const program = await startProcess(t, settings)
    running.push(program)
    return program
  }
  const killing = Promise.all(Array.from({ length: PROGRAMS }, async () => {
    for (let program = await start(); kills < KILLS; program = await start()) {
      await Bun.sleep(100 + Math.random() * 1_600)
      // when it is in the middle of a step, as long as somebody works on a case. By turns in the first one of a case and in another: on a slow machine no case would come behind its first
      const kind: Kind = kills % 2 === 0 ? 'later' : 'first'
      for (const from = Date.now(); Date.now() - from < 5_000 && atCases > 0 && !atWork.get(program)?.[kind]; ) await Bun.sleep(2)
      await Bun.sleep(Math.random() * 150)
      if (kills++ >= KILLS) return
      running.splice(running.indexOf(program), 1)
      // whoever finds it away asks it again after a minute: the last ones find it there
      studio.does = kills < KILLS - 2 * PROGRAMS && Math.random() < 0.2 ? 503 : 'work'
      await killProcess(program)
      await aMinuteLater()
    }
  }))
  // four pairs of hands, spread over all of the time
  const left = runs.map((run, n) => ({ run, n }))
  const working = Promise.all(Array.from({ length: 4 }, async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      await until('it is time for the next one', () => (one!.n < CASES - AT_THE_END && kills >= ((one!.n - 4) / (CASES - AT_THE_END)) * KILLS) || isOver, 540_000)
      atCases++
      await workThrough(one.run, one.n)
      atCases--
    }
  }))
  await killing
  isOver = true
  // now the database is away for the three that are left, while the last cases are worked on
  await until('the last cases are begun', () => left.length <= AT_THE_END / 2)
  await line.fault('not_reachable')
  isAway = true
  outages++
  await Bun.sleep(3_000)
  const inBetween = left.length
  isAway = false
  await line.fault('none')
  await working
  studio.does = 'work'
  await aMinuteLater()
  await until('Studio has all of them', async () => ((await t.owner`select count(*)::int as n from case_tests where state = 'sent'`) as [{ n: number }])[0].n === CASES, 180_000).catch(async (error: Error) => {
    const stood = await t.owner`select state, problem, tried_at is not null as tried, next_at <= now() as due, count(*)::int as n from case_tests group by 1, 2, 3, 4`
    throw new Error(`${error.message}: ${JSON.stringify([stood, studio.cases.length, wrong.slice(0, 3), running.map(({ child, lines }) => [child.exitCode, lines.filter(({ level }) => level !== 'info').slice(-4)])])}`)
  })
  console.log(`${CASES} cases, ${kills} kills, ${lost.steps} steps without an answer, ${lost.done} of them done, ${studio.cases.length} times a test came to Studio`)

  expect(wrong).toEqual([])
  expect(lost.steps).toBeGreaterThan(5)
  // it was away in the middle of the work, and not after it
  expect([inBetween > 0, metAway > 0]).toEqual([true, true])
  expect(studio.cases.length).toBeGreaterThan(CASES)
  const rows = (await t.owner`select id::text as id, run_id as run, state from case_tests`) as Array<{ id: string; run: string; state: string }>
  expect(rows.map(({ run }) => run).sort()).toEqual(runs.toSorted())
  // what came more than once is the same test with the same number, which Studio takes once (../../../platform-api/src/studio/runtimes)
  const came = Map.groupBy(studio.cases, ({ id }: StudioLinkCase) => id)
  expect([...came.keys()].sort()).toEqual(rows.map(({ id }) => id).sort())
  for (const [id, all] of came) expect([id, new Set(all.map((one) => JSON.stringify(one))).size]).toEqual([id, 1])
  for (const { id, run } of rows) {
    const [{ test }] = came.get(id) as [StudioLinkCase]
    const n = runs.indexOf(run)
    expect([n, test.includes('has to stay'), test.includes(`customer-${n}@post.test`), test.includes(`lamp ${n}`), test.includes(`INV-20${n}`)]).toEqual([n, true, false, false, false])
  }
  // and the record of each run says once who gave it out
  const events = (await t.owner`select run_id as run, count(*)::int as n from run_events where type = 'case.given_out' group by 1`) as Array<{ run: string; n: number }>
  expect(events.map(({ run, n }) => [run, n]).sort()).toEqual(runs.toSorted().map((run) => [run, 1]))
  expect(((await t.owner`select count(*)::int as n from run_events where type = 'case.kept_back'`) as [{ n: number }])[0].n).toBe(0)
})
