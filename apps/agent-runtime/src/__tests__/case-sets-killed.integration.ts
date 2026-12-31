/**
 * Many real cases that become tests in one go in the real program (EVA-6, #2191), as processes of their own: two people make ten sets of 30 runs while two programs share the database and are killed
 * 50 times at moments that nobody chose, and then the database goes away for half a minute. Each run becomes one test or is left out as a double, and each test reaches Studio once, with the same bytes.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { StudioLinkCaseSet } from '@nexgile/agent-spec/studio-link'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { type Proxy, startProxy } from '@nexgile/agent-runtime/testing'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { type LetterOf, letterOf } from './many-letters.ts'
import { killAll, killProcess, type OwnProcess, startProcess } from './own-process.ts'
import { answered, lettersIn, peopleOf, QualityWorld } from './quality-world.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

// three minutes on a machine of its own, and longer beside other work
setDefaultTimeout(600_000)

const SETS = 10
const RUNS = 30
/** Of each set: the same case as another one of it, from another customer. */
const DOUBLES = 3
const PROGRAMS = 2
const KILLS = 50
/** Made while nobody is killed any more and the database goes away. */
const AT_THE_END = 2

const world = new QualityWorld()
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let settings = ''
let t: TestInstallation
let line: Proxy
let olga: TestCaller
let omar: TestCaller
const sets: Array<Array<LetterOf & { run: string }>> = []
const running: OwnProcess[] = []

beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation((text) => (settings = world.settings(null)(text).replace('https://studio.example.com', server.url)))
  const program = await t.start()
  olga = (await peopleOf(program)).olga
  omar = await addPerson(program, 'Omar', { finance: ['operator'] })
  await lettersIn(program)
  for (let set = 0; set < SETS; set++) {
    const letters = Array.from({ length: RUNS }, (_, at) => letterOf(at < RUNS - DOUBLES ? set * 20 + at : set * 20 + at - 10, set * RUNS + at))
    const runs = await answered(program, olga, letters.map(({ letter }) => letter))
    sets.push(letters.map((one, at) => ({ ...one, run: runs[at]! })))
  }
  await program.stop()
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => { throw new Error(text) } }, t.env)
  const database = new URL(t.env.DB_URL!)
  line = await startProxy({ host: database.hostname, port: Number(database.port || 5432) }, Buffer.from('no statement has these words'))
  database.host = `127.0.0.1:${line.port}`
  t.env.DB_URL = database.href
}, 120_000)
afterAll(async () => {
  killAll()
  await line?.close()
  await t?.drop()
  await Promise.all([world.stop(), server?.stop()])
})

/** By any program that lives. Null: it was killed meanwhile, or none lives. */
async function ask(who: TestCaller, method: string, path: string, body?: unknown): Promise<{ status: number; body: any } | null> {
  const program = running[Math.floor(Math.random() * running.length)]
  if (!program) return null
  const answer = await call({ url: program.url } as Program, who, method, `/api/v1/areas/finance${path}`, body).catch(() => null)
  return answer && answer.status < 500 ? answer : null
}

/** Every refusal. */
const wrong: unknown[] = []
/** One set from the runs to Studio. Each step is asked for until there is an answer, as somebody presses the button once more. */
async function workThrough(id: string, runs: readonly string[], n: number): Promise<void> {
  const say = (answer: { status: number; body: any }, what: string) => {
    if (answer.status >= 400) wrong.push([n, what, answer.status, answer.body])
  }
  while (wrong.length < 20) {
    await Bun.sleep(20 + Math.random() * 80)
    const made = await ask(olga, 'POST', '/case-sets', { id, name: `Letters ${n}`, runs })
    if (!made) continue
    say(made, 'make')
    break
  }
  while (wrong.length < 20) {
    await Bun.sleep(20 + Math.random() * 80)
    const who = Math.random() < 0.5 ? olga : omar
    const seen = await ask(who, 'GET', `/case-sets/${id}`)
    if (!seen) continue
    const { set: { state, revision }, look } = seen.body
    if (state === 'sent') return
    if (state === 'making' || state === 'agreed' || (state === 'draft' ? olga : omar) !== who) continue
    if (look.done < look.need) {
      for (const one of look.tests) {
        const open = await ask(who, 'POST', `/case-sets/${id}/tests/${one}/open`, {})
        if (open) say(open, 'open')
      }
      continue
    }
    const step = await ask(who, 'POST', `/case-sets/${id}/${state === 'draft' ? 'ask' : 'agree'}`, { revision })
    if (step) say(step, state)
  }
}

test(`${SETS} sets of ${RUNS} runs reach Studio once each, while ${PROGRAMS} programs are killed ${KILLS} times, and the database is away for half a minute`, async () => {
  let kills = 0
  let isQuiet = false
  let isOver = false
  let sent = 0
  // Studio has a part for longer than the program lives that sent it, now and then: it comes again from another one
  studio.casesTakeMs = () => (sent++ % 3 === 0 && !isOver ? 3_000 : 100 + Math.random() * 400)
  /** What a program had in its hands when it was killed goes to another one when its time is over, a minute later. Nobody waits so long here: whoever lives says so every two seconds. */
  let interrupted = 0
  const freeing = (async () => {
    while (!isOver) {
      await Bun.sleep(500)
      interrupted += [...(await t.owner`update case_sets set taken_until = now() where taken_until > now() and taken_until < now() + interval '56 seconds' returning id`)].length
      await t.owner`update receivers set taken_until = now() where taken_until > now()`
      await t.owner`update case_sets set next_at = now() where state = 'agreed' and next_at > now()`
    }
  })()
  const start = async () => {
    const program = await startProcess(t, settings)
    running.push(program)
    return program
  }
  const atWork = async (state: string) => (await t.owner`select 1 from case_sets where state = ${state} and taken_until > now()`).length > 0
  const killing = Promise.all(Array.from({ length: PROGRAMS }, async () => {
    for (let program = await start(); kills < KILLS; program = await start()) {
      // by turns while a set is made and while one goes to Studio, as long as there is one
      const state = kills % 2 === 0 ? 'making' : 'agreed'
      for (const from = Date.now(); Date.now() - from < 2_500 && !(await atWork(state)); ) await Bun.sleep(10)
      await Bun.sleep(Math.random() * 1_200)
      if (kills++ >= KILLS) return
      running.splice(running.indexOf(program), 1)
      studio.does = kills < KILLS - 5 && Math.random() < 0.2 ? 503 : 'work'
      await killProcess(program)
    }
  }))
  const left = sets.map((runs, n) => ({ id: crypto.randomUUID(), runs: runs.map(({ run }) => run), n }))
  const all = [...left]
  const working = Promise.all(Array.from({ length: 2 }, async () => {
    for (let one = left.shift(); one; one = left.shift()) {
      await until('it is time for the next one', () => (one!.n < SETS - AT_THE_END && kills >= ((one!.n - 1) / (SETS - AT_THE_END)) * KILLS) || isQuiet, 540_000)
      await workThrough(one.id, one.runs, one.n)
    }
  }))
  await killing
  studio.does = 'work'
  // nobody is killed any more. The last sets are made, and in the middle of it the database is away
  isQuiet = true
  await until('the last sets are made', () => atWork('making'), 120_000)
  await line.fault('not_reachable')
  const [{ read }] = (await t.owner`select sum(read)::int as read from case_sets where state = 'making'`) as [{ read: number }]
  await Bun.sleep(30_000)
  await line.fault('none')
  await working
  isOver = true
  await freeing
  const lines = running.flatMap((one) => one.lines.filter(({ level }) => level === 'error'))
  console.log(`${SETS} sets, ${kills} kills, ${interrupted} of them in the middle of a set, ${studio.caseSets.length} times a part came to Studio, ${read} runs of the last sets were read when the database went away, ${lines.length} mistakes in the log`)

  expect(wrong).toEqual([])
  expect(interrupted).toBeGreaterThan(5)
  const rows = (await t.owner`select id::text as id, state, problem from case_sets`) as Array<{ id: string; state: string; problem: string | null }>
  expect(rows.map(({ id }) => id).sort()).toEqual(all.map(({ id }) => id).sort())
  expect(new Set(rows.map(({ state, problem }) => `${state} ${problem}`))).toEqual(new Set(['sent null']))

  // each run once: a test, or a double of another one of its set
  const became = (await t.owner`select set_id::text as set, run_id as run, state, test_id::text as test from case_set_runs`) as Array<{ set: string; run: string; state: string; test: string | null }>
  const tests = (await t.owner`select id::text as id, set_id::text as set, run_id as run, state from case_tests`) as Array<{ id: string; set: string; run: string; state: string }>
  for (const { id, runs } of all) {
    const its = became.filter(({ set }) => set === id)
    expect([its.map(({ run }) => run).sort(), its.filter(({ state }) => state === 'made').length, its.filter(({ state }) => state === 'double').length]).toEqual([runs.toSorted(), RUNS - DOUBLES, DOUBLES])
  }
  expect(tests.map((one) => `${one.id} ${one.set} ${one.run} ${one.state}`).sort()).toEqual(became.filter(({ state }) => state === 'made').map(({ test, set, run }) => `${test} ${set} ${run} sent`).sort())

  // what came more than once is the same, and nobody stands in it
  const real = sets.flat().flatMap((one) => one.real)
  const came = Map.groupBy(studio.caseSets, ({ id }: StudioLinkCaseSet) => id)
  expect([...came.keys()].sort()).toEqual(all.map(({ id }) => id).sort())
  for (const [id, parts] of came) {
    const its = Map.groupBy(parts.flatMap((part) => part.rows), (row) => row.id)
    expect([id, its.size, parts.some(({ isLast }) => isLast)]).toEqual([id, RUNS - DOUBLES, true])
    for (const [row, versions] of its) expect([row, new Set(versions.map((one) => JSON.stringify(one))).size]).toEqual([row, 1])
    const text = JSON.stringify(parts)
    expect(real.filter((one) => text.includes(one))).toEqual([])
  }
  // and the records say each thing once
  const events = (await t.owner`select run_id as run, count(*)::int as n from run_events where type = 'case.given_out' group by 1`) as Array<{ run: string; n: number }>
  expect(events.map(({ run, n }) => [run, n]).sort()).toEqual(tests.map(({ run }) => [run, 1]).sort())
  const said = (await t.owner`select type, count(*)::int as n from area_events where type like 'case_set.%' group by 1 order by 1`) as Array<{ type: string; n: number }>
  expect(said.map(({ type, n }) => [type, n])).toEqual([['case_set.agreed', SETS], ['case_set.asked', SETS], ['case_set.started', SETS]])
})
