/** Thousands of made-up workflows: each comes to its known end, in the right order, and a stop of the process changes nothing. */
import { describe, expect, test } from 'bun:test'
import { listsInside, type Step } from '@nexgile/agent-spec/schema'
import type { JsonObject, RunEvent } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows } from '../../testing/index.ts'
import { flow } from './made-up.ts'
import { expected, type MadeUp, madeUpWorkflow, reactOf, start, worldOf } from './random-workflows.ts'

const RUN = 'run-flow'
const SEEDS = Array.from({ length: 1_000 }, (_, seed) => seed)

async function play(made: MadeUp, workflows = worldOf(made)) {
  const run = await workflows.play(await start(workflows), reactOf(made))
  return { workflows, run }
}

/** What is wrong with the order of the events: what stands before a step in its list has to be over when it begins, with everything in it. */
function orderProblems({ workflow }: MadeUp, events: readonly RunEvent[]): string[] {
  const begins = new Map<string, number>()
  const ends = new Map<string, number>()
  const problems: string[] = []
  events.forEach((event, at) => {
    if (event.type !== 'step.started' && event.type !== 'step.finished') return
    const places = event.type === 'step.started' ? begins : ends
    if (places.has(event.step)) problems.push(`${event.type} ${event.step} twice`)
    places.set(event.step, at)
    if (event.type === 'step.finished' && (event.result === 'skipped' || event.result === 'canceled') === false && !begins.has(event.step)) problems.push(`${event.step} ended and never began`)
  })
  for (const key of begins.keys()) if (!ends.has(key)) problems.push(`${key} began and never ended`)
  const placesOf = (map: Map<string, number>, id: string, loops: string) => [...map].flatMap(([key, at]) => (key === `${id}${loops}` || key.startsWith(`${id}${loops}/`) ? [at] : []))
  const inside = (step: Step): string[] => listsInside(step).flatMap(({ steps }) => steps.flatMap(one => [one.id, ...inside(one)]))
  const walk = (steps: readonly Step[]) =>
    steps.forEach((step, index) => {
      const before = step.after ?? (index === 0 ? [] : [steps[index - 1]!.id])
      for (const key of new Set([...begins.keys(), ...ends.keys()])) {
        if (key.split('/')[0] !== step.id) continue
        const loops = key.slice(step.id.length)
        const from = Math.min(begins.get(key) ?? Infinity, ends.get(key) ?? Infinity)
        for (const id of before) {
          const last = steps.find(one => one.id === id)!
          if (!ends.has(`${id}${loops}`)) problems.push(`${key} began, and ${id}${loops} has no end`)
          for (const at of [id, ...inside(last)].flatMap(one => placesOf(ends, one, loops))) if (at > from) problems.push(`${key} began before what stands before it was over`)
        }
      }
      for (const list of listsInside(step)) walk(list.steps)
    })
  walk(workflow.steps)
  if (workflow.on_failure) walk(workflow.on_failure.steps)
  return problems
}

/** The events by their names: side by side, one or the other may be written first, and a read that is done again is another observation. */
const kept = ({ record }: MemoryWorkflows) =>
  JSON.parse(JSON.stringify(Object.fromEntries(record.events.map(({ runId, eventKey, event, actor }) => [`${runId} ${eventKey}`, { event, actor }] as const).sort(([a], [b]) => (a < b ? -1 : 1)))).replace(/"observation-\d+"/g, '"observation"')) as unknown

describe('1,000 made-up workflows', () => {
  const HUNDREDS = Array.from({ length: 10 }, (_, at) => at * 100)
  const kinds = new Map<string, number>()
  const results = new Map<string, number>()
  const count = (map: Map<string, number>, of: string) => map.set(of, (map.get(of) ?? 0) + 1)

  test.each(HUNDREDS)('from the seed %i on: each ends as the plain reading of its steps says, in the order that "after" asks for', async first => {
    for (const seed of SEEDS.slice(first, first + 100)) {
      const made = madeUpWorkflow(seed)
      const { workflows, run } = await play(made)
      const { result, steps } = expected(made)
      expect({ seed, result: run.result, steps: workflows.journal.stepsOf(RUN) }).toEqual({ seed, result, steps })
      expect({ seed, problems: orderProblems(made, workflows.record.of(RUN)) }).toEqual({ seed, problems: [] })
      // Whatever failed did so for a reason of the workflow, and not for one of ours
      expect(['internal', 'cannot_run', 'expression', 'unavailable']).not.toContain(run.problem?.code as string)
      const events = workflows.record.of(RUN)
      expect(events[0]!.type).toBe('run.started')
      expect(events.at(-1)!.type).toBe('run.finished')
      expect(workflows.questions.open).toEqual([])
      count(results, run.result)
      for (const event of events) if (event.type === 'step.started') count(kinds, event.kind)
    }
  }, 30_000)

  test('they were no toys: every kind of step was begun at least 100 times, and many runs failed and many did not', () => {
    expect(kinds.size).toBe(12) // all but "agent", which the tests of the kinds and of the flow have
    for (const [kind, times] of kinds) expect({ kind, isEnough: times >= 100 }).toEqual({ kind, isEnough: true })
    expect(results.get('done')).toBeGreaterThan(200)
    expect(results.get('failed')).toBeGreaterThan(200)
  })
})

test('with a deadline in the middle, each comes to a known end all the same, and nothing begins after it', async () => {
  const results = new Set<string>()
  for (const seed of SEEDS.slice(0, 300)) {
    const made = madeUpWorkflow(seed, { deadline: '20m' })
    const { workflows, run } = await play(made)
    results.add(run.result)
    expect({ seed, problems: orderProblems(made, workflows.record.of(RUN)) }).toEqual({ seed, problems: [] })
    expect(Object.values(workflows.journal.stepsOf(RUN)).filter(state => state === 'running' || state === 'waiting')).toEqual([])
    expect(workflows.record.of(RUN, 'run.finished')).toHaveLength(1)
    if (run.result !== 'overdue') expect({ seed, result: run.result, steps: workflows.journal.stepsOf(RUN) }).toEqual({ seed, ...expected(made) })
  }
  expect([...results].sort()).toEqual(['done', 'failed', 'overdue'])
}, 30_000)

describe('100 made-up workflows with a stop after every single step', () => {
  test.each([1, 2, 3, 4, 5])('the same result and the same events as without a stop (group %i)', async group => {
    for (const seed of SEEDS.slice((group - 1) * 20, group * 20)) {
      const made = madeUpWorkflow(5_000 + seed, { most: 12 })
      const whole = await play(made)
      const steps = whole.workflows.engine.begun.length

      // Every process does one step and is gone
      const often = worldOf(made)
      const restart = often.restart.bind(often)
      let stops = 0
      often.restart = () => (stops++, restart().stopAt(1))
      often.engine.stopAt(1)
      const { run } = await play(made, often)
      expect(stops).toBeGreaterThanOrEqual(Math.min(steps, 3) - 1)
      expect({ seed, run }).toEqual({ seed, run: whole.run })
      expect({ seed, kept: kept(often) }).toEqual({ seed, kept: kept(whole.workflows) })

      // One stop, at each place in its turn; the result of the step is lost at every second
      for (let at = 1; at <= steps; at++) {
        const once = worldOf(made)
        once.engine.stopAt(at, at % 2 === 0 ? 'during' : 'after')
        expect({ seed, at, run: (await play(made, once)).run }).toEqual({ seed, at, run: whole.run })
        expect({ seed, at, kept: kept(once) }).toEqual({ seed, at, kept: kept(whole.workflows) })
      }
    }
  }, 60_000)
})

test('the same seed gives the same workflow', () => {
  expect(madeUpWorkflow(7)).toEqual(madeUpWorkflow(7))
  expect(madeUpWorkflow(7).workflow).not.toEqual(madeUpWorkflow(8).workflow)
})

test('200 steps without waiting take less than 200 milliseconds of our own', async () => {
  const pkg = flow(Array.from({ length: 200 }, (_, at) => `- { id: s${at}, title: S, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" }, when: "\${input.invoiceId} != 'R-2'" }`).join('\n'))
  const times: number[] = []
  // The best of five: the machine does other things too
  for (let round = 0; round < 5; round++) {
    const workflows = new MemoryWorkflows(pkg, { gateway: new MemoryGateway({ reads: { 'get-invoice': { run: () => ({ invoiceId: 'R-1', amount: '40.00', status: 'paid' }) } } }) })
    const begun = performance.now()
    const run = await workflows.run('flow', { invoiceId: 'R-1' } satisfies JsonObject)
    times.push(performance.now() - begun)
    expect(run.result).toBe('done')
    expect(workflows.record.of(RUN, 'step.finished')).toHaveLength(200)
  }
  expect(Math.min(...times)).toBeLessThan(200)
})
