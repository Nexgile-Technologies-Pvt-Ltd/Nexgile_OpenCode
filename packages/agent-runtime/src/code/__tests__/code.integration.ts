/**
 * Programs of runs with everything real around them: the engine, the store, the record, the stops, and the service of the boxes over HTTP.
 * Only the boxes themselves are made up. infra/tests/agent-box.test.ts has the real ones.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { join } from 'node:path'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { LIMITS, MadeUpMaker, type SeenCall, until as untilSoon } from '../../box/testing/index.ts'
import { BoxKeeper, serveBoxes } from '../../box/index.ts'
import type { Json, RunEvent, RunScope } from '../../contracts/index.ts'
import { migrateEngine } from '../../engine/index.ts'
import { verifyRecord } from '../../record/index.ts'
import { type StoppedBy, StopKeeper, StopSwitches } from '../../stops/index.ts'
import { getRun, listAreaEvents, sha256 } from '../../store/index.ts'
import { addTestRelease, addTestRun, createTestStore, type TestStore } from '../../store/testing/index.ts'
import { type CodeAnswer, type CodeDesk } from '../index.ts'
import { openRuntime, PROGRAMS, type Work, type WorkerSettings } from './worker.ts'

const KEY = 'made-up-key-of-a-test-0123456789abcdef'
const RUNS = 50
/** Programs of a run, one after the other. */
const EACH = 3
/** Longer by hand: `AWAY_SECONDS=30`. */
const AWAY_MS = Number(process.env.AWAY_SECONDS ?? 6) * 1000
const otto: StoppedBy = { kind: 'person', id: 'otto' }
const olivia = { kind: 'person', id: 'olivia' } as const
const clock = { now: () => new Date(), waitUntil: () => Promise.reject(new Error('Nobody waits here.')) }

let t: TestStore
let sql: SQL
let settings: Omit<WorkerSettings, 'workerId'>
let service: { url: string; stop(): Promise<void> }
let keeper: BoxKeeper
const releases: Record<string, string> = {}
/** The programs that reached a box. */
const ran: string[] = []
/** How long the next programs take. */
let tookMs = 0

/** Adds the length of its files to the number that it prints. */
async function behave({ program, files }: SeenCall, { say }: { say(head: object, body?: string): void }): Promise<void> {
  ran.push(program)
  say({ is: 'begun' })
  if (tookMs > 0) await Bun.sleep(tookMs * Math.random())
  if (program === 'too long') return
  const before = [...files.values()].map((bytes) => bytes.toString()).join()
  say({ is: 'output', of: 'out' }, `${program} after ${before || 'nothing'}`)
  say({ is: 'file', name: 'said.txt' }, program)
  say({ is: 'ended', code: 0, signal: null, broke: null })
}

beforeAll(async () => {
  t = await createTestStore({ connections: 10, acquireTimeoutMs: 60_000 })
  await migrateEngine({ databaseUrl: t.ownerUrl })
  sql = new SQL(t.ownerUrl, { max: 2 })
  for (const area of ['finance', 'sales']) releases[area] = await addTestRelease(t.store, area)
  keeper = new BoxKeeper({ maker: new MadeUpMaker(behave), clock, limits: LIMITS, most: 8, warm: 0, waitMs: 5_000, againMs: 20, log: { info: () => {}, warn: () => {} } })
  service = serveBoxes({ keeper, key: KEY, listen: { host: '127.0.0.1', port: 0 }, onError: (error) => { throw error } })
  keeper.start()
  await untilSoon(() => keeper.state.way !== null)
  settings = { url: t.ownerUrl, folder: t.folder, address: service.url, key: KEY }
}, 60_000)
afterAll(async () => {
  await service?.stop()
  await keeper?.stop()
  await sql?.close()
  await t?.drop()
})
beforeEach(() => {
  ran.length = 0
  tookMs = 0
})

async function newRun(area = 'finance'): Promise<RunScope> {
  const runId = await addTestRun(t.store, area, { releaseId: releases[area]! })
  const run = (await t.store.inArea(area, (tx) => getRun(tx, runId)))!
  return { areaId: area, runId, caseId: run.caseId, releaseDigest: sha256('refunds 1.0.0') }
}
async function until<T>(ready: () => Promise<T | null | false>, withinMs = 20_000): Promise<T> {
  const end = performance.now() + withinMs
  for (;;) {
    const value = await ready()
    if (value) return value
    if (performance.now() > end) throw new Error(`It did not come in time. ${JSON.stringify(await sql`select status, count(*)::int as runs from agent_engine_dbos.workflow_status group by status`)}`)
    await Bun.sleep(20)
  }
}
type Runtime = Awaited<ReturnType<typeof openRuntime>>
const begin = async ({ engine }: Runtime, scope: RunScope, ...programs: string[]) => void (await engine.start({ runId: scope.runId, program: PROGRAMS, input: { scope, programs } satisfies Work as unknown as Json }))
const answersOf = async ({ engine }: Pick<Runtime, 'engine'>, { runId }: RunScope, withinMs?: number): Promise<CodeAnswer[]> => {
  const result = await until(() => engine.result(runId), withinMs)
  if (result.status !== 'done') throw new Error(JSON.stringify(result))
  return result.output as unknown as CodeAnswer[]
}
const eventsOf = async ({ record }: Pick<Runtime, 'record'>, { areaId, runId }: RunScope) => (await record.read({ areaId, runId, after: 0, limit: 100 })).map(({ event }) => event as RunEvent)
const typesOf = async (runtime: Pick<Runtime, 'record'>, scope: RunScope) => (await eventsOf(runtime, scope)).map(({ type }) => type)
const saidBy = (answers: CodeAnswer[]) => answers.map((answer) => (answer.kind === 'ended' ? answer.output : answer.kind))

async function withRuntime(work: (runtime: Runtime) => Promise<void>, more: Partial<WorkerSettings> = {}): Promise<void> {
  const runtime = await openRuntime({ ...settings, workerId: `one-${Bun.randomUUIDv7()}`, ...more })
  try {
    await work(runtime)
  } finally {
    await runtime.close()
  }
}
const allow = async (desk: CodeDesk, area = 'finance') => void (await desk.turn(area, true, 'For the sums of the month.', olivia))

describe('the switch of an area', () => {
  test('is off until somebody turns it on, holds from the next call on, and each change stands in the record of the area with its reason', async () => {
    await withRuntime(async (runtime) => {
      const { desk, store } = runtime
      expect(await desk.look('sales')).toMatchObject({ switch: null, service: { way: 'gvisor', most: 8 }, brokenOff: [] })
      const first = await newRun('sales')
      await begin(runtime, first, 'one')
      expect(await answersOf(runtime, first)).toMatchObject([{ kind: 'refused', code: 'not_allowed' }])
      expect(await desk.turn('sales', true, 'For the forecast.', olivia)).toBe('done')
      expect(await desk.turn('sales', true, 'Pressed twice.', olivia)).toBe('same')
      const second = await newRun('sales')
      await begin(runtime, second, 'one')
      expect(saidBy(await answersOf(runtime, second))).toEqual(['one after nothing'])
      expect(await desk.turn('sales', false, 'Not any more.', olivia)).toBe('done')
      expect(await desk.turn('sales', false, 'Pressed twice.', olivia)).toBe('same')
      const third = await newRun('sales')
      await begin(runtime, third, 'one')
      expect(await answersOf(runtime, third)).toMatchObject([{ kind: 'refused', code: 'not_allowed' }])
      expect((await desk.look('sales')).switch).toMatchObject({ isOn: false, reason: 'Not any more.', by: 'olivia' })
      expect(ran).toEqual(['one'])
      const events = (await store.inArea('sales', (tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('code.')).reverse()
      expect(events.map(({ type, details, actor }) => [type, details, actor])).toEqual([['code.turned_on', { reason: 'For the forecast.' }, olivia], ['code.turned_off', { reason: 'Not any more.' }, olivia]])
      // of this area alone
      expect((await desk.look('finance')).switch).toBeNull()
    })
  }, 60_000)

  test('two people who press at the same moment change it once', async () => {
    await withRuntime(async ({ desk }) => {
      for (const isOn of [true, false, true, false]) {
        const results = await Promise.all(Array.from({ length: 8 }, (_, index) => desk.turn('sales', isOn, `Person ${index}.`, { kind: 'person', id: `person-${index}` })))
        expect(results.filter((result) => result === 'done')).toHaveLength(1)
      }
    })
  })

  test('the row of an area is not seen by another one, and the program cannot delete it', async () => {
    const seen = await sql.begin(async (tx) => {
      await tx`set local role nexgile_agents`
      await tx`select set_config('agent_runtime.area_id', 'finance', true)`
      return (await tx`select area_id from code_switches where area_id <> 'finance'`).length
    })
    expect(seen).toBe(0)
    const [{ may }] = (await sql`select has_table_privilege('nexgile_agents', 'code_switches', 'delete') as may`) as [{ may: boolean }]
    expect(may).toBe(false)
  })

  test('what came to its limit is counted since midnight in the time zone of the area', async () => {
    await withRuntime(async (runtime) => {
      await allow(runtime.desk)
      const scope = await newRun()
      await begin(runtime, scope, 'too long', 'fine')
      expect(await answersOf(runtime, scope)).toMatchObject([{ kind: 'broke_off', limit: 'time' }, { kind: 'ended' }])
      expect((await runtime.desk.look('finance')).brokenOff).toEqual([{ limit: 'time', times: 1 }])
      const { brokenOffToday } = await import('../../store/index.ts')
      const tomorrow = new Date(Date.now() + 86_400_000)
      expect(await t.store.inArea('finance', (tx) => brokenOffToday(tx, tomorrow))).toEqual([])
      expect((await runtime.desk.look('sales')).brokenOff).toEqual([])
    })
  }, 60_000)
})

describe('a stop', () => {
  test('in the middle of a run lets the program at work come to its end, holds the next one, and lets it go when it is over', async () => {
    await withRuntime(async (runtime) => {
      const { desk, engine, store, record, stops } = runtime
      await allow(desk)
      const switches = new StopSwitches({ store, clock })
      const stopKeeper = new StopKeeper({ store, record, engine, clock, cancel: async () => true, log: { warn: () => {} } })
      tookMs = 1_500
      const scope = await newRun()
      await begin(runtime, scope, 'one', 'two')
      await until(async () => ran.length === 1)
      const set = await switches.set('finance', { covers: 'run', id: scope.runId, form: 'pause', reason: 'Odd numbers.' }, otto)
      if (set.kind !== 'set') throw new Error(set.message)
      await until(async () => ((await sql`select 1 from stopped_runs where run_id = ${scope.runId}`) as unknown[]).length === 1)
      expect(ran).toEqual(['one'])
      expect(await typesOf(runtime, scope)).toEqual(['code.asked', 'code.ended', 'code.asked', 'run.stopped'])
      expect(await stops.open('finance')).toHaveLength(1)
      expect(await switches.lift('finance', set.stop.stopId, 'They are right.', otto)).toBe('lifted')
      await stopKeeper.round()
      expect(saidBy(await answersOf(runtime, scope))).toEqual(['one after nothing', 'two after one'])
      expect(await typesOf(runtime, scope)).toEqual(['code.asked', 'code.ended', 'code.asked', 'run.stopped', 'run.continued', 'code.ended'])
      expect((await verifyRecord({ store }, scope)).problem).toBeNull()
    })
  }, 60_000)

  test('that ends the run takes the box away at once', async () => {
    await withRuntime(async (runtime) => {
      await allow(runtime.desk)
      const scope = await newRun()
      const maker = keeper.state.atWork
      await begin(runtime, scope, 'too long')
      await until(async () => keeper.state.atWork === maker + 1)
      const at = performance.now()
      await runtime.engine.cancel(scope.runId, 'A person ended it.')
      await until(async () => keeper.state.atWork === maker)
      expect(performance.now() - at).toBeLessThan(LIMITS.seconds * 1000)
      expect((await until(() => runtime.engine.result(scope.runId))).status).toBe('canceled')
    })
  }, 60_000)
})

test('a value that was hidden in what a program printed is hidden in the database too, and the files are in the answer', async () => {
  const iban = 'DE89370400440532013000'
  await withRuntime(async (runtime) => {
    await allow(runtime.desk)
    const scope = await newRun()
    await begin(runtime, scope, `pay ${iban}`)
    const [answer] = await answersOf(runtime, scope)
    expect(answer).toMatchObject({ kind: 'ended', output: expect.stringMatching(/^pay \[iban 1 \w+\] after nothing$/), files: [{ name: 'said.txt' }] })
    const events = await eventsOf(runtime, scope)
    expect(events.map(({ type }) => type)).toEqual(['code.asked', 'content.checked', 'code.ended'])
    // the program itself is what the package or the model gave: it was not taken from outside
    expect(JSON.stringify(events.slice(1))).not.toContain(iban)
    const kept = JSON.stringify(await sql`select e::text from run_events e where run_id = ${scope.runId}`)
    expect(kept).not.toContain(iban)
    expect(kept).not.toContain('after nothing')
  })
}, 60_000)

test(`${RUNS} runs of two Runtimes that are killed again and again: each program has one end in the record, and each run its right answers`, async () => {
  await withRuntime(async ({ desk }) => allow(desk))
  tookMs = 1_500
  const works = await Promise.all(Array.from({ length: RUNS }, async (): Promise<Work> => {
    const scope = await newRun()
    return { scope, programs: Array.from({ length: EACH }, (_, index) => `${scope.runId.slice(-6)} ${index}`) }
  }))
  let spawned = 0
  // the runs that a killed one had not begun yet are begun by the next
  const spawn = () => Bun.spawn([process.execPath, join(import.meta.dir, 'worker.ts'), JSON.stringify({ ...settings, workerId: `worker-${spawned++}`, start: works } satisfies WorkerSettings)], { stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' })
  const workers = [spawn(), spawn()]
  let kills = 0
  try {
    const runIds = works.map(({ scope }) => scope.runId)
    const isOver = async () => {
      const [{ runs }] = (await sql`select count(*)::int as runs from agent_engine_dbos.workflow_status where workflow_uuid in ${sql(runIds)} and status in ('SUCCESS', 'ERROR', 'CANCELLED')`) as [{ runs: number }]
      return runs === RUNS
    }
    const end = performance.now() + 100_000
    while (!(await isOver())) {
      if (performance.now() > end) throw new Error(`Not over after ${kills} kills`)
      await Bun.sleep(400 + Math.random() * 800)
      if (kills >= 25) continue
      const which = kills % 2
      workers[which]!.kill('SIGKILL')
      await workers[which]!.exited
      workers[which] = spawn()
      kills++
    }
  } finally {
    for (const worker of workers) worker.kill('SIGKILL')
  }
  await withRuntime(async (runtime) => {
    for (const { scope, programs } of works) {
      expect(saidBy(await answersOf(runtime, scope))).toEqual(programs.map((program, index) => `${program} after ${programs[index - 1] ?? 'nothing'}`))
      expect(await typesOf(runtime, scope)).toEqual(programs.flatMap(() => ['code.asked', 'code.ended'] as const))
      expect((await verifyRecord({ store: runtime.store }, scope)).problem).toBeNull()
    }
  })
  // a program whose answer was lost with its Runtime ran again
  console.log(`${kills} times a Runtime was killed, ${ran.length} boxes for ${RUNS * EACH} programs`)
  expect(kills).toBeGreaterThan(8)
  expect(new Set(ran).size).toBe(RUNS * EACH)
}, 150_000)

test(`PostgreSQL is away for ${AWAY_MS / 1000} seconds: the runs wait, and then go on where they were`, async () => {
  const { hostname, port } = new URL(t.ownerUrl)
  const proxy = startTcpProxy({ host: hostname, port: Number(port || 5432) })
  const url = Object.assign(new URL(t.ownerUrl), { hostname: '127.0.0.1', port: String(proxy.port) }).href
  try {
    await withRuntime(async (runtime) => {
      await allow(runtime.desk)
      tookMs = 1_000
      const scopes = await Promise.all(Array.from({ length: 10 }, () => newRun()))
      for (const scope of scopes) await begin(runtime, scope, 'one', 'two', 'three')
      await until(async () => ran.length >= 5)
      proxy.down()
      await Bun.sleep(AWAY_MS)
      proxy.up()
      for (const scope of scopes) {
        expect(saidBy(await answersOf(runtime, scope, 90_000))).toEqual(['one after nothing', 'two after one', 'three after two'])
        expect(await typesOf(runtime, scope)).toEqual(['code.asked', 'code.ended', 'code.asked', 'code.ended', 'code.asked', 'code.ended'])
      }
    }, { url })
  } finally {
    proxy.stop()
  }
}, 150_000)
