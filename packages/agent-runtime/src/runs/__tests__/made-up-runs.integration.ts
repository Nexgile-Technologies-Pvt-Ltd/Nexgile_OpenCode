/** Made-up workflows on the real engine, many at once: each ends as the plain reading of its steps says, also when the process ends again and again. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MadeUpBoxes } from '../../box/testing/index.ts'
import type { JsonObject, ModelRequest } from '../../contracts/index.ts'
import { countedIn, expected, fateOf, INPUT, type MadeUp, madeUpWorkflow, outsideOf, RUN } from '../../interpreter/__tests__/random-workflows.ts'
import { verifyRecord } from '../../record/index.ts'
import { innerRunId } from '../index.ts'
import { basesOfRuns, RunsWorld } from './world.ts'

let w: RunsWorld
beforeAll(async () => {
  w = await RunsWorld.open()
}, 30_000)
afterAll(() => w?.drop())

interface Running {
  made: MadeUp
  runId: string
  bases: ReturnType<typeof outsideOf>['bases']
  isOver: boolean
}

/** Does what people and other systems do in all these runs, until each is over. The time goes on only when every one of them waits for it. */
async function accompany(runs: readonly Running[], meanwhile: () => Promise<void>): Promise<void> {
  const told = new Set<string>()
  const byId = new Map(runs.map(run => [run.runId, run]))
  let before = ''
  let quietSince = performance.now()
  while (runs.some(run => !run.isOver)) {
    for (const run of runs) run.isOver ||= (await w.engine.result(run.runId)) !== null
    const questions = (await w.sql`select id, run_id, request_key from questions where state = 'open'`) as Array<{ id: string; run_id: string; request_key: string }>
    for (const { id, run_id, request_key } of questions) {
      if (fateOf(byId.get(run_id)!.made.seed, RUN + request_key) === 'done') await w.questions.answer({ areaId: 'finance', questionId: id, person: 'lea', answer: { why: 'So.' } })
    }
    const waits = (await w.sql`select run_id, step from event_waits`) as Array<{ run_id: string; step: string }>
    for (const { run_id, step } of waits) {
      const name = `${run_id} ${step}`
      if (told.has(name) || fateOf(byId.get(run_id)!.made.seed, RUN + step) !== 'done') continue
      told.add(name)
      await w.engine.signal({ runId: run_id, name: `event:${step}`, signalId: step, value: {} })
    }
    for (const { bases } of runs) while (await bases.bring());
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

const rounds = async (): Promise<number> => (await w.sql`select value from kept_values where workflow = 'flow' and name = 'rounds'`)[0]?.value ?? 0

async function play(seeds: readonly number[], meanwhile: () => Promise<void> = async () => {}): Promise<void> {
  const names = new Map<string, { name: string; outside: ReturnType<typeof outsideOf> }>()
  const of = (runId: string) => names.get(runId)!
  w.outside.gateway = { act: (call, signal) => of(call.scope.runId).outside.gateway.act(call, signal) }
  w.outside.models = { highestCost: (request) => of(request.runId!).outside.models.highestCost(request), call: (request, signal, watch) => of(request.runId!).outside.models.call(request, signal, watch) }
  w.outside.functions = (call, signal) => of(call.scope.runId).outside.functions(call, signal)
  const modelsOf = ({ runId }: ModelRequest) => of(runId!).outside.models
  w.outside.models = { highestCost: (request) => modelsOf(request).highestCost(request), call: (request, signal, watch) => modelsOf(request).call(request, signal, watch) }
  // a box knows of no run, and these scripts get its id in their input
  await w.services.code!.turn('finance', true, 'For the tests.', { kind: 'person', id: 'hugo' })
  w.outside.bases = basesOfRuns(runId => of(runId).outside.bases)
  w.outside.boxes = new MadeUpBoxes((input, call) => of(String(input.run)).outside.boxes.answer(input, call))
  const runs: Running[] = []
  const before = await rounds()
  for (const seed of seeds) {
    const made = madeUpWorkflow(seed, { most: 12 })
    const outside = outsideOf(made, runId => of(runId).name)
    outside.bases.engine = () => w.engine
    const runId = Bun.randomUUIDv7()
    names.set(runId, { name: RUN, outside })
    for (const key of Object.keys(expected(made).steps)) names.set(innerRunId(runId, key), { name: `${RUN}>${key}`, outside })
    await w.start(made.pkg, INPUT as unknown as JsonObject, { runId })
    runs.push({ made, runId, bases: outside.bases, isOver: false })
  }
  await accompany(runs, meanwhile)
  for (const { made, runId } of runs) {
    expect({ seed: made.seed, result: (await w.over(runId)).result, steps: await w.states(runId) }).toEqual({ seed: made.seed, ...expected(made) })
    expect((await verifyRecord({ store: w.t.store }, { areaId: 'finance', runId })).problem).toBeNull()
    // A step with a score asks models more than once, and scores more than one answer. A plan has versions
    const kept = (await w.kept(runId)).flatMap(({ event }) => (event.type.startsWith('question.') || event.type === 'model.called' ? [] : 'step' in event ? `${event.type} ${event.step}${event.type === 'answer.scored' ? ` ${event.number}` : event.type === 'plan.made' ? ` ${event.version}` : ''}` : event.type))
    // Each step begins once and ends once, whatever became of the process
    expect(kept.filter((name, at) => kept.indexOf(name) !== at)).toEqual([])
    expect(kept.at(-1)).toBe('run.finished')
  }
  expect(await w.sql`select * from event_waits`).toHaveLength(0)
  // all of them count in one value: nothing is lost between them, and no stop counts twice
  expect(await rounds()).toBe(before + runs.reduce((sum, { made }) => sum + countedIn(made, expected(made).steps), 0))
}

test('60 of them side by side', async () => {
  await play(Array.from({ length: 60 }, (_, at) => 9_000 + at))
}, 60_000)

test('30 of them, while the process ends whenever they have come a little further', async () => {
  let last = 0
  let stops = 0
  // On a busy machine they come further between two looks, and the process ends less often: then 30 others follow
  for (let first = 9_100; stops <= 10; first += 30) {
    await play(Array.from({ length: 30 }, (_, at) => first + at), async () => {
      const [{ steps }] = (await w.sql`select count(*)::int as steps from agent_engine.steps`) as [{ steps: number }]
      if (steps < last + 15) return
      last = steps
      stops++
      await w.restart()
    })
  }
}, 120_000)
