/**
 * A workflow with a system that is older than JSON, with the real program: the example package `freight` moves a delivery in Yardly over SOAP,
 * writes a note in XML and reads tables and texts. Whatever happens to an answer or to the program, each delivery is moved once.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openConnections } from '@nexgile/agent-runtime/store/testing'
import { randomFrom } from '@nexgile/agent-runtime/testing'
import { DEV_YARDLY, startFakeBusiness, type FakeBusiness, type World, type YardlyState } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { addPerson, call as callProgram, type TestCaller } from './callers.ts'
import { installedRelease } from './installed-release.ts'
import { killAll, killProcess, startProcess, type OwnProcess } from './own-process.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(400_000)

const EXAMPLE = join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/freight')
const files = new Map([...new Bun.Glob('**/*').scanSync(EXAMPLE)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(EXAMPLE, file)))]))
const RUNS = 50
const AREA = '/api/v1/areas/finance'

let settings = ''
let business: FakeBusiness
let world: World
let t: TestInstallation
let operator: TestCaller
let program: OwnProcess
let refusedWithoutSwitch = ''

const yard = () => world.state().yardly as YardlyState
const day = (n: number): string => `2027-04-${String((n % 28) + 1).padStart(2, '0')}`

/** One for each run that is killed, and a few for the other tests. */
const deliveries = [
  ...Array.from({ length: RUNS }, (_, n) => ({ number: `K-${n}`, customer: 'C-1' })),
  { number: 'D-1', customer: 'C-1', town: 'Köln', weight: '12.50', note: 'Bitte klingeln' }, { number: 'D-way', state: 'on the way', driver: 'Grüße, 5 € Pfand' },
  ...['lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'].map((fault) => ({ number: `F-${fault}` })),
]

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  world = business.openWorld({ yardly: { deliveries } })
  t = await createInstallation((text) => (settings = text.replace('    roles:\n      administrator: { people: [owner@acme.test] }\n', `    features: [connections]\n    connections:\n      yard: { kind: http, settings: { url: "${world.urls.yardly}", sign_in: { basic: { user: ${DEV_YARDLY.basic.user} } } }, secret: { env: YARD_PASSWORD } }\n    roles:\n      administrator: { people: [owner@acme.test] }\n`)))
  t.env.YARD_PASSWORD = DEV_YARDLY.basic.password
  const activated = async (own: Program): Promise<string> => {
    const releaseId = await installedRelease(own, { files, change: { 'ontology/actions/move-delivery.yaml': ['max: 40,', 'max: 400,'] } })
    const [{ digest }] = (await t.owner`select digest from releases where id = ${releaseId}`) as [{ digest: string }]
    await openConnections(own.runtime.store, 'finance', (await own.runtime.releases.load('finance', digest))!)
    const active = await own.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: operator.id }, reason: 'For a test' })
    return active.kind === 'refused' ? active.message : ''
  }
  const before = await t.start({ env: t.env, fetch: undefined }, t.settings((text) => text.replace('    features: [connections]\n', ''), ['connections']))
  operator = await addPerson(before, 'Otto', { finance: ['operator'] })
  refusedWithoutSwitch = await activated(before)
  await before.stop()
  const own = await t.start({ env: t.env, fetch: undefined })
  expect(await activated(own)).toBe('')
  await own.stop()
  program = await startProcess(t, settings)
})
afterAll(async () => {
  killAll()
  await t?.drop()
  await business?.stop()
})

const call = (method: string, path: string, body?: unknown) => callProgram({ url: program.url } as Program, operator, method, `${AREA}${path}`, body)
async function startRun(number: string, on: string, note?: string): Promise<string> {
  const { status, body } = await call('POST', '/workflows/move-delivery/runs', { input: { number, day: on, ...(note !== undefined && { note }) } })
  expect([status, body.error]).toEqual([201, undefined])
  return body.runId
}
/** How a run has ended, in the words of its package. */
async function ended(runId: string): Promise<{ state: string; result?: string; message?: string }> {
  let state = ''
  const events = async (): Promise<Array<{ event: { type: string; step?: string; output?: { result: string; message: string } } }>> => (await call('GET', `/runs/${runId}/events`)).body.events ?? []
  await until('the run has ended', async () => ['done', 'failed', 'canceled'].includes((state = (await call('GET', `/runs/${runId}`)).body.state)), 60_000).catch(async (err: Error) => {
    throw new Error(`${err.message}. It is ${state}: ${JSON.stringify((await events()).slice(-3))}`)
  })
  const all = await events()
  if (state !== 'done') throw new Error(`The run is ${state}: ${JSON.stringify(all.slice(-4))}`)
  return { state, ...all.findLast(({ event }) => event.type === 'step.finished' && ['moved', 'full'].includes(event.step ?? ''))?.event.output }
}

test('without the switch, a release with SOAP and XML is not active', () => {
  expect(refusedWithoutSwitch).toBe('This release uses the part "connections" of the Runtime, and it is switched off in this area. An administrator of the area opens the page "New parts" in the Console and presses "Turn on" beside "Connections". Whoever runs the Runtime can do the same with "features: [connections]" in its settings file.')
})

test('a delivery is moved over SOAP, and the driver gets a note in XML, letter for letter', async () => {
  const note = 'Tor <hinten> & "links" ]]> 🙂 </Text><Text>9999'
  const run = await ended(await startRun('D-1', '2027-05-03', note))
  expect([run.state, run.result, run.message]).toEqual(['done', 'moved', 'Delivery D-1 comes on 2027-05-03.'])
  const { moves, notes } = yard()
  expect(moves.filter(({ number }) => number === 'D-1')).toEqual([expect.objectContaining({ from: '2027-03-01', to: '2027-05-03', cancelled: false, messageId: expect.stringMatching(/.{8}/) })])
  expect(notes).toEqual([expect.objectContaining({ number: 'D-1', text: note, language: 'en', phone: null, key: expect.stringMatching(/.{8}/) })])
})

test('a delivery that is on its way is not moved, and the text of the driver is read in its character set', async () => {
  const run = await ended(await startRun('D-way', '2027-05-04'))
  expect([run.result, run.message]).toEqual(['not-possible', 'This day has no room. The driver writes: Grüße, 5 € Pfand'])
})

test.each(['lost_answer', 'late', 'twice', 'error_500', 'limit_429', 'wrong_shape'])('the fault %s of the system: the delivery is moved once', async (fault) => {
  const order = await fetch(`${world.url}/_dev/faults`, { method: 'POST', body: JSON.stringify({ fault, system: 'yardly', path: '/services/planning', ...(fault === 'late' && { after_ms: 1500 }), ...(fault === 'limit_429' && { retry_after: 1 }) }) })
  expect(order.status).toBe(201)
  const number = `F-${fault}`
  const run = await ended(await startRun(number, '2027-05-05'))
  expect([run.state, run.result, yard().moves.filter((move) => move.number === number).map(({ to }) => to)]).toEqual(['done', 'moved', ['2027-05-05']])
})

test(`${RUNS} runs, and the program is killed again and again: each delivery is moved once, and each driver gets one note`, async () => {
  const random = randomFrom(20_211)
  const runs: string[] = []
  let kills = 0
  const isDone = () => runs.length === RUNS && yard().notes.filter(({ number }) => number.startsWith('K-')).length >= RUNS
  while (!isDone()) {
    // some start while others work, and the program ends in the middle of both
    // 10 seconds after a kill another copy takes the runs of the dead one: every fourth program works longer than that, and is killed while they work
    const wait = Bun.sleep(kills % 4 === 3 ? 11_500 + random.below(2_500) : 150 + random.below(900))
    const starts = (async () => {
      for (let n = 0; n < 6 && runs.length < RUNS; n++) {
        const at = runs.length
        const answer = await call('POST', '/workflows/move-delivery/runs', { input: { number: `K-${at}`, day: day(at), note: `Note ${at}` } }).catch(() => null)
        // 200: the program ended before its answer came, and the case has its run already
        if (answer?.status === 201 || answer?.status === 200) runs.push(answer.body.runId)
      }
    })()
    await wait
    if (kills < 24) {
      await killProcess(program)
      kills++
      await starts
      program = await startProcess(t, settings)
    } else await starts
  }
  const results = await Promise.all(runs.map(ended))
  expect(results.map(({ state, result }) => `${state} ${result}`).filter((one) => one !== 'done moved')).toEqual([])
  const { moves, notes, deliveries: now } = yard()
  const times = (of: ReadonlyArray<{ number: string }>) => Array.from({ length: RUNS }, (_, n) => of.filter(({ number }) => number === `K-${n}`).length)
  expect({ moves: times(moves), notes: times(notes) }).toEqual({ moves: Array(RUNS).fill(1), notes: Array(RUNS).fill(1) })
  expect(now.filter(({ number }) => number.startsWith('K-')).map((one) => one.day)).toEqual(Array.from({ length: RUNS }, (_, n) => day(n)))
  expect(kills).toBeGreaterThan(5)
})

test('no key and no password stands in the log', () => {
  const said = JSON.stringify(program.lines)
  expect(said).not.toContain(DEV_YARDLY.basic.password)
})
