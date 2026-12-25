/**
 * Made-up workflows that fail, and a person who lets the failed step go again after what it needs has been repaired, until the run is done or
 * nothing can be repaired. Each time the run has to stand where it would, had this one thing worked at once.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { Step } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import { expected, type Fate, fateOf, INPUT, type MadeUp, madeUpWorkflow, outsideOf, placeOf, RUN } from '../../interpreter/__tests__/random-workflows.ts'
import { verifyRecord } from '../../record/index.ts'
import type { StoppedBy } from '../../stops/index.ts'
import type { MemoryGateway } from '../../testing/index.ts'
import { innerRunId } from '../index.ts'
import { RunsWorld } from './world.ts'

let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())

const MOST_RETRIES = 12

interface Playing {
  made: MadeUp
  runId: string
  /** What works now, whatever its fate was. */
  repaired: Set<string>
  gateway: MemoryGateway
  /** The steps that belonged to the run at any time. */
  known: Set<string>
  retries: string[]
  isAtWork: boolean
}
const of = ({ made, repaired }: Playing) => (name: string): Fate => (repaired.has(name) ? 'done' : fateOf(made.seed, name))

/** Every step of a workflow by its id. */
function* all(steps: readonly Step[]): Generator<Step> {
  for (const step of steps) {
    yield step
    if ('steps' in step) yield* all(step.steps)
    if ('branches' in step) for (const branch of step.branches) yield* all(branch.steps)
    if (step.kind === 'choose' && step.otherwise) yield* all(step.otherwise.steps)
    if ('on_failure' in step && typeof step.on_failure === 'object') yield* all(step.on_failure.steps)
  }
}

/** Does what people and other systems do, until every run is over. */
async function accompany(runs: readonly Playing[], meanwhile: () => Promise<void>): Promise<void> {
  const byId = new Map(runs.map(run => [run.runId, run]))
  let before = ''
  let quietSince = performance.now()
  while (runs.some(run => run.isAtWork)) {
    for (const run of runs) if (run.isAtWork) run.isAtWork = (await w.engine.result(run.runId)) === null
    for (const { id, run_id, request_key } of (await w.sql`select id, run_id, request_key from questions where state = 'open'`) as Array<{ id: string; run_id: string; request_key: string }>) {
      if (of(byId.get(run_id)!)(RUN + placeOf(request_key)) === 'done') await w.questions.answer({ areaId: 'finance', questionId: id, person: 'lea', answer: { why: 'So.' } })
    }
    for (const { run_id, step } of (await w.sql`select run_id, step from event_waits`) as Array<{ run_id: string; step: string }>) {
      if (of(byId.get(run_id)!)(RUN + placeOf(step)) === 'done') await w.engine.signal({ runId: run_id, name: `event:${step}`, signalId: step, value: {} })
    }
    await meanwhile()
    const [now] = (await w.sql`select (select count(*) from agent_engine.steps) as steps, (select count(*) from run_events) as events, (select count(*) from runs where state in ('queued', 'running')) as busy`) as [{ steps: string; events: string; busy: string }]
    const state = JSON.stringify(now)
    if (state !== before || Number(now.busy) > 0) {
      before = state
      quietSince = performance.now()
    } else if (performance.now() - quietSince > 100) await w.forward(1_800_000)
    await Bun.sleep(10)
  }
}

async function look(run: Playing): Promise<void> {
  const { made, runId, retries, known, gateway } = run
  const right = expected(made, of(run))
  const rows = await w.steps(runId)
  // What was done because of a failure is done anew after the next one, under another name. The last time counts
  const states: Record<string, string> = {}
  const last = new Map<string, number>()
  for (const { key, state } of rows) {
    const [, place, time] = /^(.*?)(?:\/back-(\d+))?$/.exec(key)!
    if (Number(time ?? 0) < (last.get(place!) ?? 0)) continue
    last.set(place!, Number(time ?? 0))
    states[place!] = state
  }
  expect({ seed: made.seed, retries, open: rows.filter(({ endedAt }) => endedAt === null).map(({ key }) => key) }).toEqual({ seed: made.seed, retries, open: [] })
  const now = Object.fromEntries(Object.entries(states).filter(([key]) => key in right.steps))
  expect({ seed: made.seed, retries, result: (await w.over(runId)).result, steps: now }).toEqual({ seed: made.seed, retries, ...right })
  // What ran only because a step had failed keeps its row, and nothing else is there
  for (const key of Object.keys(right.steps)) known.add(key)
  expect({ seed: made.seed, retries, others: Object.keys(states).filter(key => !known.has(key)) }).toEqual({ seed: made.seed, retries, others: [] })
  expect((await w.row(runId)).state).toBe(right.result)
  expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
  const kept = (await w.kept(runId)).map(({ event }) => event.type)
  expect(kept.filter(type => type === 'run.finished')).toHaveLength(retries.length + 1)
  expect(kept.at(-1)).toBe('run.finished')
  // An action that was done is never done a second time
  const done = gateway.calls.filter(({ kind, input }) => kind === 'action' && of(run)(RUN + input.invoiceId) === 'done').map(({ input }) => input.invoiceId as string)
  const twice = done.filter((id, at) => done.indexOf(id) !== at && !run.repaired.has(RUN + id))
  expect({ seed: made.seed, retries, twice }).toEqual({ seed: made.seed, retries, twice: [] })
}

/** Repairs what the step needs at which the run failed. False: nothing would help. */
async function repair(run: Playing, meanwhile: () => Promise<void>): Promise<boolean> {
  const { made, runId, repaired, retries } = run
  const ended = await w.engine.result(runId)
  if (ended?.status !== 'failed' || ended.step === null) return false
  const own = ended.step.split('@')[0]!
  const key = placeOf(own)
  const [id] = key.split('/')
  const step = [...all(made.workflow.steps), ...all(made.workflow.on_failure?.steps ?? [])].find(one => one.id === id)
  const times = retries.filter(one => placeOf(one.split('@')[0]!) === key).length
  // Every second run is let go again once too early: it fails at the same place, and does anew what it does because of that
  const isTooEarly = times === 0 && made.seed % 2 === 0
  if (!isTooEarly) {
    switch (step?.kind) {
      case 'read': case 'code': case 'ask': case 'wait':
        repaired.add(RUN + key)
        break
      // The rounds of a loop share one action, and the others of them have failed for good
      case 'action':
        if (key.includes('/')) return false
        repaired.add(RUN + id)
        break
      case 'workflow': {
        const inner = innerRunId(runId, own)
        repaired.add(`${RUN}>${key}look`)
        expect(await w.engine.retryStep({ runId: inner, step: 'look', by: 'otto', reason: 'Repaired.' })).toBe('started')
        while ((await w.engine.result(inner)) === null) {
          await meanwhile()
          await Bun.sleep(10)
        }
        expect((await w.over(inner)).result).toBe('done')
        break
      }
      // Such as rounds that are used up: once more changes nothing
      default: if (times > 0) return false
    }
    expect({ seed: made.seed, retries, times }).toEqual({ seed: made.seed, retries, times: made.seed % 2 === 0 ? 1 : 0 })
  }
  expect(await w.engine.retryStep({ runId, step: ended.step, by: 'otto', reason: 'Repaired.' })).toBe('started')
  retries.push(ended.step)
  run.isAtWork = true
  return true
}

/** Which kinds of steps went again, and how the runs ended after it. */
async function play(seeds: readonly number[], meanwhile: () => Promise<void> = async () => {}): Promise<Playing[]> {
  const names = new Map<string, { name: string; outside: ReturnType<typeof outsideOf> }>()
  w.outside.gateway = { act: (call, signal) => names.get(call.scope.runId)!.outside.gateway.act(call, signal) }
  w.outside.functions = (call, signal) => names.get(call.scope.runId)!.outside.functions(call, signal)
  const runs: Playing[] = []
  for (const seed of seeds) {
    const made = madeUpWorkflow(seed, { most: 12 })
    if (expected(made).result === 'done') continue
    const runId = Bun.randomUUIDv7()
    const run = { made, runId, repaired: new Set<string>(), known: new Set<string>(), retries: [], isAtWork: true } as unknown as Playing
    const outside = outsideOf(made, id => names.get(id)!.name, name => of(run)(name))
    run.gateway = outside.gateway
    names.set(runId, { name: RUN, outside })
    for (const step of [...all(made.workflow.steps), ...all(made.workflow.on_failure?.steps ?? [])]) {
      if (step.kind !== 'workflow') continue
      for (const loops of ['', ...[1, 2, 3].flatMap(a => [`/${a}`, ...[1, 2, 3].flatMap(b => [`/${a}/${b}`, ...[1, 2, 3].map(c => `/${a}/${b}/${c}`)])])]) {
        for (const time of ['', ...Array.from({ length: MOST_RETRIES }, (_, at) => `/back-${at + 1}`)]) names.set(innerRunId(runId, step.id + loops + time), { name: `${RUN}>${step.id}${loops}`, outside })
      }
    }
    await w.start(made.pkg, INPUT as unknown as JsonObject, { runId })
    runs.push(run)
  }
  for (let open = runs; open.length > 0; ) {
    await accompany(open, meanwhile)
    const next: Playing[] = []
    for (const run of open) {
      await look(run)
      if (run.retries.length < MOST_RETRIES && (await repair(run, meanwhile))) next.push(run)
    }
    open = next
  }
  expect(await w.sql`select * from event_waits`).toHaveLength(0)
  return runs
}

test('100 of them side by side', async () => {
  const runs = await play(Array.from({ length: 100 }, (_, at) => 11_000 + at))
  const again = runs.filter(({ retries }) => retries.length > 0)
  expect(again.length).toBeGreaterThan(20)
  expect(again.filter(run => expected(run.made, of(run)).result === 'done').length).toBeGreaterThan(5)
  // What a step had asked for and started because of a failure is done anew in some of them
  expect((await w.sql`select count(*)::int as n from questions where request_key like '%/back-%'`)[0].n).toBeGreaterThan(0)
  expect((await w.sql`select count(*)::int as n from run_steps where kind = 'workflow' and key like '%/back-%'`)[0].n).toBeGreaterThan(0)
}, 90_000)

test('others of them, while the process ends whenever they have come a little further', async () => {
  let last = 0
  let stops = 0
  // On a busy machine they come further between two looks, and the process ends less often: then others follow
  for (let first = 11_100; stops <= 10; first += 30) {
    await play(Array.from({ length: 30 }, (_, at) => first + at), async () => {
      const [{ steps }] = (await w.sql`select count(*)::int as steps from agent_engine.steps`) as [{ steps: number }]
      if (steps < last + 15) return
      last = steps
      stops++
      await w.restart()
    })
  }
}, 120_000)

test('others of them, while an operator pauses a run, a workflow or the whole area again and again', async () => {
  const otto: StoppedBy = { kind: 'person', id: 'otto' }
  const COVERS = ['area', 'run', 'area', 'workflow'] as const
  let held: { stopId: string; rounds: number } | null = null
  let count = 0
  const [before] = (await w.sql`select count(*)::int as n from run_events where type = 'run.stopped'`) as [{ n: number }]
  await play(Array.from({ length: 50 }, (_, at) => 13_000 + at), async () => {
    if (held && --held.rounds === 0) {
      // the stop of a run ends with it
      expect(await w.switches.lift('finance', held.stopId, 'Repaired.', otto)).toBeOneOf(['lifted', 'over'])
      held = null
    } else if (!held) {
      const [open] = (await w.sql`select id, workflow from runs where ended_at is null order by state = 'running' desc, id limit 1`) as Array<{ id: string; workflow: string }>
      const covers = COVERS[count++ % COVERS.length]!
      const result = open && (await w.switches.set('finance', { covers, id: { run: open.id, workflow: open.workflow, area: null }[covers], form: 'pause', reason: 'Odd amounts.' }, otto))
      if (result?.kind === 'set') held = { stopId: result.stop.stopId, rounds: 2 + (count % 3) }
    }
    await w.keeper.round()
  })
  const [after] = (await w.sql`select count(*)::int as n from run_events where type = 'run.stopped'`) as [{ n: number }]
  expect(after.n - before.n).toBeGreaterThan(10)
  expect(await w.sql`select * from stopped_runs`).toHaveLength(0)
  expect(w.warnings).toEqual([])
}, 90_000)
