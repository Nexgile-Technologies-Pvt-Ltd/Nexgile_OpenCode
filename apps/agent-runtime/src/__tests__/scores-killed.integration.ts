/**
 * The steps that work with scores (FLW-6) in the real program, as processes of their own: two of them share the runs, and they are killed at moments that
 * nobody chose. Every run comes to its end once, with the scores that the model gave, and no call counts twice. `RUNS=50` has more runs than every run of
 * the tests does.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { lettersIn, lettersModel, lettersSettings, lettersWorld } from './letters-world.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

setDefaultTimeout(300_000)

const RUNS = Number(process.env.RUNS ?? 16)
const world = lettersWorld()
const running = new Set<OwnProcess>()
let settings = ''
let t: TestInstallation
let olga: TestCaller

beforeAll(async () => {
  t = await createInstallation((text) => (settings = lettersSettings(world.settingsOfProcess(text))))
  const program = await t.start({ fetch: undefined })
  await lettersIn(program)
  olga = await addPerson(program, 'Olga', { finance: ['operator', 'auditor'] })
  await program.stop()
}, 60_000)
afterAll(async () => {
  killAll()
  await t?.drop()
  await world.stop()
})

/** Asks as a browser does: the same request with the same key, until somebody answers it. */
async function ask(method: string, path: string, body?: unknown): Promise<any> {
  const key = crypto.randomUUID()
  let got = 'nobody was there'
  for (const last = Date.now() + 120_000; Date.now() < last; await Bun.sleep(100)) {
    const program = [...running][Math.floor(Math.random() * running.size)]
    const answer = program && (await call({ url: program.url } as Program, olga, method, `/api/v1/areas/finance${path}`, body, { 'idempotency-key': key }).catch(() => null))
    if (answer && answer.status < 300) return answer.body
    if (answer) got = `${answer.status} ${JSON.stringify(answer.body)}`
    if (answer && answer.status < 500) break
  }
  throw new Error(`${method} ${path}: ${got}`)
}
async function ended(runId: string): Promise<any> {
  for (const last = Date.now() + 240_000; ; await Bun.sleep(300)) {
    const run = await ask('GET', `/runs/${runId}`)
    if (!['queued', 'running', 'waiting'].includes(run.state)) return run
    if (Date.now() > last) throw new Error(`No end: ${JSON.stringify(run).slice(0, 500)}`)
  }
}

test(`programs are killed at random places while ${RUNS} letters are sorted, ranked and answered in several drafts: nothing is lost, and nothing counts twice`, async () => {
  // the first two drafts are worth 3 of 5. The next round knows what was missing, and is good enough
  const says = lettersModel(async (given) => {
    const before = [...given.matchAll(/worth (\d) of 5/g)].map(([, worth]) => Number(worth))
    return `${/letter \d+/.exec(given)![0]}, worth ${Math.min(5, before.length === 0 ? 3 : 5)} of 5`
  })
  world.script = async (heard) => {
    await Bun.sleep(100 + Math.random() * 500)
    return says(heard)
  }
  let isOver = false
  let kills = 0
  const loops = [0, 1].map(async (n) => {
    await Bun.sleep(n * 700)
    for (let program = await startProcess(t, settings); ; program = await startProcess(t, settings)) {
      running.add(program)
      await Bun.sleep(300 + Math.random() * 1_700)
      if (isOver || kills === RUNS) return
      running.delete(program)
      await killProcess(program)
      kills++
    }
  })
  const earlier = Array.from({ length: 30 }, (_, n) => ({ id: `A-${n}`, text: `Earlier answer ${n}` }))
  const runs = await Promise.all(Array.from({ length: RUNS }, async (_, n) => {
    await Bun.sleep(n * 900)
    const { runId } = await ask('POST', '/workflows/letter/runs', { input: { number: `L-${n}`, letter: `This is letter ${n}: 93 % order, 5 % question.`, earlier } })
    return ended(runId)
  }))
  isOver = true
  await Promise.all(loops)
  expect(kills).toBeGreaterThan(5)

  // of the record: a call that was cut off is made again, and stands there once
  const calls = new Set<number>()
  for (const [n, run] of runs.entries()) {
    if (run.state !== 'done') throw new Error(`Letter ${n} is ${run.state}: ${JSON.stringify((await ask('GET', `/runs/${run.id}/events?limit=500`)).events.slice(-4)).slice(0, 3_000)}`)
    const { events } = await ask('GET', `/runs/${run.id}/events?limit=500`)
    const all = events.map(({ event }: { event: object }) => event) as Array<Record<string, any>>
    expect({ n, last: all.at(-1) }).toMatchObject({ n, last: { type: 'run.finished', result: 'done', output: { about: 'order', answer: `letter ${n}, worth 5 of 5`, score: '5' } } })
    const of = (type: string) => all.filter((event) => event.type === type)
    expect(of('answer.scored').map(({ number, round, score }) => [number, round, score]).toSorted()).toEqual([[1, 1, '3'], [2, 1, '3'], [3, 2, '5'], [4, 2, '5']])
    expect(of('step.finished').map(({ step }) => step)).toEqual(['about', 'sure', 'best', 'write', 'done'])
    calls.add(of('model.called').length)
  }
  expect([...calls]).toEqual([3 + 5 + 8])
  console.log(`${kills} programs killed, ${runs.length} runs, ${world.heard.length} calls reached the model`)
})
