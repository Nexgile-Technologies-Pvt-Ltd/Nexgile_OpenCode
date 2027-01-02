/**
 * Plays made-up workflows that fail: people and other systems do their part, and whenever a run has failed, what its step needs is repaired and
 * an operator lets the step go again, until the run is done or nothing can be repaired. Each time the run has to stand where it would, had this
 * one thing worked at once. The gateway is a double in memory, or the real one with the finance system of `made-up-finance.ts`.
 */
import { expect } from 'bun:test'
import type { Step } from '@nexgile/agent-spec/schema'
import type { JsonObject, ModelRequest } from '../../contracts/index.ts'
import { expected, type Fate, fateOf, INPUT, type MadeUp, madeUpWorkflow, outsideOf, placeOf, RUN } from '../../interpreter/__tests__/random-workflows.ts'
import { MadeUpBoxes } from '../../box/testing/index.ts'
import { verifyRecord } from '../../record/index.ts'
import type { MemoryGateway } from '../../testing/index.ts'
import { innerRunId } from '../index.ts'
import { type MadeUpFinance, optionsOf, paidBy } from './made-up-finance.ts'
import { basesOfRuns, type RunsWorld } from './world.ts'

const MOST_RETRIES = 12

export interface Playing {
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
export const fatesOf = ({ made, repaired }: Playing) => (name: string): Fate => (repaired.has(name) ? 'done' : fateOf(made.seed, name))

/** The lists of steps inside a step. */
export function listsOf(step: Step): Step[][] {
  return [
    ...('steps' in step ? [step.steps] : []),
    ...('branches' in step ? step.branches.map(({ steps }) => steps) : []),
    ...(step.kind === 'choose' && step.otherwise ? [step.otherwise.steps] : []),
    ...('on_failure' in step && typeof step.on_failure === 'object' ? [step.on_failure.steps] : []),
  ]
}
/** Every step of a workflow, those inside other steps too. */
const allSteps = (steps: readonly Step[]): Step[] => steps.flatMap(step => [step, ...listsOf(step).flatMap(allSteps)])
export const stepsOf = ({ workflow }: MadeUp): Step[] => [...allSteps(workflow.steps), ...allSteps(workflow.on_failure?.steps ?? [])]

export class MadeUpPlay {
  /** By the run: its name among the made-up workflows, and what is outside of it. */
  private readonly names = new Map<string, { name: string; outside: ReturnType<typeof outsideOf> }>()

  constructor(
    private readonly w: RunsWorld,
    private readonly finance: MadeUpFinance | null = null,
  ) {}

  /** Plays those that fail at first, or all with the real gateway: there a run that goes well has something to say too. */
  async play(seeds: readonly number[], meanwhile: () => Promise<void> = async () => {}): Promise<Playing[]> {
    const { w, finance, names } = this
    if (!finance) w.outside.gateway = { act: (call, signal) => names.get(call.scope.runId)!.outside.gateway.act(call, signal) }
    w.outside.functions = (call, signal) => names.get(call.scope.runId)!.outside.functions(call, signal)
    const modelsOf = ({ runId }: ModelRequest) => names.get(runId!)!.outside.models
    w.outside.models = { highestCost: (request) => modelsOf(request).highestCost(request), call: (request, signal, watch) => modelsOf(request).call(request, signal, watch) }
    await w.services.code!.turn('finance', true, 'For the tests.', { kind: 'person', id: 'hugo' })
    w.outside.bases = basesOfRuns(runId => names.get(runId)!.outside.bases)
    w.outside.boxes = new MadeUpBoxes((input, call) => names.get(input.run as string)!.outside.boxes.answer(input, call))
    const runs: Playing[] = []
    for (const seed of seeds) {
      const plain = madeUpWorkflow(seed, finance ? optionsOf(seed) : { most: 12 })
      if (!finance && expected(plain).result === 'done') continue
      const made = finance ? await finance.prepare(plain) : plain
      const runId = Bun.randomUUIDv7()
      const run = { made, runId, repaired: new Set<string>(), known: new Set<string>(), retries: [], isAtWork: true } as unknown as Playing
      const outside = outsideOf(made, id => names.get(id)!.name, name => fatesOf(run)(name))
      run.gateway = outside.gateway
      outside.bases.engine = () => w.engine
      this.know(run, runId, outside)
      await w.start(made.pkg, INPUT as unknown as JsonObject, { runId, isStart: true })
      runs.push(run)
    }
    for (let open = runs; open.length > 0; ) {
      await this.accompany(open, meanwhile)
      const next: Playing[] = []
      for (const run of open) {
        await this.look(run)
        if (run.retries.length < MOST_RETRIES && (await this.repair(run, meanwhile))) next.push(run)
      }
      open = next
    }
    expect(await w.sql`select * from event_waits`).toHaveLength(0)
    return runs
  }

  /** Another run does the same work, as somebody has repeated it. */
  again(run: Playing, runId: string): Playing {
    this.know(run, runId, this.names.get(run.runId)!.outside)
    return { ...run, runId, isAtWork: true }
  }

  private know(run: Playing, runId: string, outside: ReturnType<typeof outsideOf>): void {
    const know = (id: string, name: string) => {
      this.names.set(id, { name, outside })
      this.finance?.runs.set(id, { name, playing: run })
    }
    know(runId, RUN)
    for (const step of stepsOf(run.made)) {
      if (step.kind !== 'workflow') continue
      for (const loops of ['', ...[1, 2, 3].flatMap(a => [`/${a}`, ...[1, 2, 3].flatMap(b => [`/${a}/${b}`, ...[1, 2, 3].map(c => `/${a}/${b}/${c}`)])])]) {
        for (const time of ['', ...Array.from({ length: MOST_RETRIES }, (_, at) => `/back-${at + 1}`)]) know(innerRunId(runId, step.id + loops + time), `${RUN}>${step.id}${loops}`)
      }
    }
  }

  /** Does what people and other systems do, until every run is over. */
  async accompany(runs: readonly Playing[], meanwhile: () => Promise<void>): Promise<void> {
    const { w } = this
    const byId = new Map(runs.map(run => [run.runId, run]))
    let before = ''
    let quietSince = performance.now()
    while (runs.some(run => run.isAtWork)) {
      for (const run of runs) if (run.isAtWork) run.isAtWork = (await w.engine.result(run.runId)) === null
      for (const { id, run_id, request_key } of (await w.sql`select id, run_id, request_key from questions where state = 'open'`) as Array<{ id: string; run_id: string; request_key: string }>) {
        if (fatesOf(byId.get(run_id)!)(RUN + placeOf(request_key)) === 'done') await w.questions.answer({ areaId: 'finance', questionId: id, person: 'lea', answer: { why: 'So.' } })
      }
      for (const { run_id, step } of (await w.sql`select run_id, step from event_waits`) as Array<{ run_id: string; step: string }>) {
        if (fatesOf(byId.get(run_id)!)(RUN + placeOf(step)) === 'done') await w.engine.signal({ runId: run_id, name: `event:${step}`, signalId: step, value: {} })
      }
      for (const { bases } of new Set([...this.names.values()].map(({ outside }) => outside))) while (await bases.bring());
      await this.finance?.decide()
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

  private async look(run: Playing): Promise<void> {
    const { w, finance } = this
    const { made, runId, retries, known, gateway } = run
    const right = expected(made, fatesOf(run), finance ? paidBy(made) : undefined)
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
    if (finance) {
      // What a step was told stands in the books of the business system, once, and nothing else does
      const isDone = (id: string) => rows.some(({ key, state }) => key.split('/')[0] === id && state === 'done')
      const actions = stepsOf(made).filter(({ kind }) => kind === 'action').map(({ id }) => id)
      const books = (count: (id: string) => number) => ({ seed: made.seed, retries, books: Object.fromEntries(actions.map(id => [id, count(id)])) })
      expect(books(id => finance.timesBooked(runId, id))).toEqual(books(id => (isDone(id) ? 1 : 0)))
      return
    }
    // An action that was done is never done a second time
    const done = gateway.calls.filter(({ kind, input }) => kind === 'action' && fatesOf(run)(RUN + input.invoiceId) === 'done').map(({ input }) => input.invoiceId as string)
    const twice = done.filter((id, at) => done.indexOf(id) !== at && !run.repaired.has(RUN + id))
    expect({ seed: made.seed, retries, twice }).toEqual({ seed: made.seed, retries, twice: [] })
  }

  /** Repairs what the step needs at which the run failed. False: nothing would help. */
  private async repair(run: Playing, meanwhile: () => Promise<void>): Promise<boolean> {
    const { w } = this
    const { made, runId, repaired, retries } = run
    const ended = await w.engine.result(runId)
    if (ended?.status !== 'failed' || ended.step === null) return false
    const own = ended.step.split('@')[0]!
    const key = placeOf(own)
    const [id] = key.split('/')
    const step = stepsOf(made).find(one => one.id === id)
    const times = retries.filter(one => placeOf(one.split('@')[0]!) === key).length
    // Every second run is let go again once too early: it fails at the same place, and does anew what it does because of that
    const isTooEarly = times === 0 && made.seed % 2 === 0
    if (!isTooEarly) {
      switch (step?.kind) {
        case 'read': case 'code': case 'ask': case 'wait':
          repaired.add(RUN + key)
          break
        // The rounds of a loop share one action, and the others of them have failed for good
        case 'action': case 'script':
          if (key.includes('/')) return false
          repaired.add(RUN + id)
          break
        case 'workflow': {
          const inner = innerRunId(runId, own)
          repaired.add(`${RUN}>${key}look`)
          // After a stop its step has another name at the engine
          const { step: look } = (await w.engine.result(inner)) as { step: string }
          expect(look.split('@')[0]).toBe('look')
          expect(await w.engine.retryStep({ runId: inner, step: look, by: 'otto', reason: 'Repaired.' })).toBe('started')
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
}
