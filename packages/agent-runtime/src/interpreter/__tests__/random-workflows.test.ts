/** Thousands of made-up workflows: each comes to its known end, in the right order, and a stop of the process changes nothing. */
import { describe, expect, test } from 'bun:test'
import { listsInside, type Step } from '@nexgile/agent-spec/schema'
import type { ActionGateway, JsonObject, RunEvent } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows } from '../../testing/index.ts'
import { flow } from './made-up.ts'
import { randomFrom } from '../../testing/random.ts'
import type { InterpreterServices } from '../services.ts'
import { countedIn, expected, type Fate, type FateOf, fateOf, INPUT, type MadeUp, madeUpWorkflow, outsideOf, placeOf, reactOf, roundsOf, RUN, start, worldOf } from './random-workflows.ts'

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
  /** The workers of a plan that are at work. */
  const atWork = new Set<string>()
  events.forEach((event, at) => {
    if (event.type === 'job.asked') return void atWork.add(event.step)
    if (event.type !== 'step.started' && event.type !== 'step.finished') return
    const [plan, worker] = event.step.split('/workers/')
    if (worker !== undefined) {
      if (!atWork.delete(event.step)) problems.push(`${event.step} ended and never began`)
      if (!begins.has(plan!) || ends.has(plan!)) problems.push(`${event.step} ended outside of its plan`)
      return
    }
    const places = event.type === 'step.started' ? begins : ends
    if (places.has(event.step)) problems.push(`${event.type} ${event.step} twice`)
    places.set(event.step, at)
    if (event.type === 'step.finished' && (event.result === 'skipped' || event.result === 'canceled') === false && !begins.has(event.step)) problems.push(`${event.step} ended and never began`)
  })
  for (const key of [...begins.keys(), ...atWork]) if (!ends.has(key)) problems.push(`${key} began and never ended`)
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

/** The events by their names: side by side, one or the other may be written first, a read that is done again is another
 * observation, and of two steps that count at the same moment one or the other has the smaller number. */
const kept = ({ record }: MemoryWorkflows) =>
  JSON.parse(JSON.stringify(Object.fromEntries(record.events.map(({ runId, eventKey, event, actor }) => [`${runId} ${eventKey}`, { event, actor }] as const).sort(([a], [b]) => (a < b ? -1 : 1)))).replace(/"observation-\d+"/g, '"observation"').replace(/"(value|before)":\d+/g, '"$1":0')) as unknown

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
      expect({ seed, rounds: roundsOf(workflows) }).toEqual({ seed, rounds: countedIn(made, steps) })
      expect({ seed, problems: orderProblems(made, workflows.record.of(RUN)) }).toEqual({ seed, problems: [] })
      // Whatever failed did so for a reason of the workflow, and not for one of ours
      if (!run.problem?.message.startsWith('results.no_number: ')) expect(['internal', 'cannot_run', 'expression', 'unavailable']).not.toContain(run.problem?.code as string)
      const events = workflows.record.of(RUN)
      expect(events[0]!.type).toBe('run.started')
      expect(events.at(-1)!.type).toBe('run.finished')
      expect(workflows.questions.open).toEqual([])
      count(results, run.result)
      for (const event of events) if (event.type === 'step.started') count(kinds, event.kind)
    }
  }, 30_000)

  test('they were no toys: every kind of step was begun at least 100 times, and many runs failed and many did not', () => {
    expect(kinds.size).toBe(24) // all but "agent", which the tests of the kinds and of the flow have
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

/**
 * The same world, in which other people change what a run has read: up to twice for each action, the gateway finds something new. What is read
 * again is then there in half of all cases, whatever it was before. `of`: what each step met the last time. `inVain`: the actions that came
 * back although the run had not gone back to the step, or to the loop, that had read what had changed. Such an action would be done on old data,
 * or be refused for ever.
 */
function worldThatChanges(made: MadeUp) {
  const { seed } = made
  const met = new Map<string, Fate>()
  const of: FateOf = name => met.get(name) ?? fateOf(seed, name)
  const outside = outsideOf(made, placeOf, of)
  const luck = (key: string, below: number) => randomFrom(seed ^ Bun.hash.crc32(key)).below(below)
  /** By step: the one of the workflow itself in which it stands. */
  const top = new Map<string, string>()
  const under = (step: Step, holder: string): void => {
    top.set(step.id, holder)
    for (const { steps } of listsInside(step)) for (const one of steps) under(one, holder)
  }
  for (const step of [...made.workflow.steps, ...(made.workflow.on_failure?.steps ?? [])]) under(step, step.id)
  const topOf = (key: string) => top.get(/s\d+/.exec(key)![0])!
  /** By the number of an observation: in which step it was read. */
  const readIn = new Map<string, string>()
  const changed = new Set<string>()
  const times = new Map<string, number>()
  /** By action: the steps of which at least one has to read again. */
  const open = new Map<string, Set<string>>()
  const inVain: string[] = []
  const gateway: ActionGateway = {
    act: async (request, signal) => {
      const { scope, requestKey, observationIds, tool } = request
      const key = scope.runId + requestKey
      const place = placeOf(key)
      if (tool.kind === 'read') {
        if (place !== key) met.set(place, luck(key, 2) === 0 ? 'done' : 'refused')
        for (const [action, steps] of open) if (steps.has(topOf(key))) open.delete(action)
        const answer = await outside.gateway.act(request, signal)
        if (answer.kind === 'done') readIn.set(answer.receipt, topOf(key))
        return answer
      }
      if (open.has(place)) inVain.push(key)
      const before = times.get(place) ?? 0
      if (observationIds.length > 0 && before < 2 && luck(`${key} changed`, 3) > 0) {
        times.set(place, before + 1)
        for (const [at, id] of observationIds.entries()) if (at === 0 || luck(`${key} ${id}`, 2) === 0) changed.add(id)
      }
      const old = observationIds.filter(id => changed.has(id))
      if (old.length === 0) return outside.gateway.act(request, signal)
      open.set(place, new Set(old.map(id => readIn.get(id)!)))
      return { kind: 'refused', code: 'data_changed', message: 'It has changed.', changed: old }
    },
  }
  return { workflows: new MemoryWorkflows(made.pkg, { ...outside, gateway }), of, inVain }
}

test('where the data changes under a run, it reads again, and each step ends as the data of today asks for', async () => {
  let same = 0
  let wentBack = 0
  let others = 0
  for (const seed of SEEDS) {
    const made = madeUpWorkflow(20_000 + seed, { doesMore: true })
    const { workflows, of, inVain } = worldThatChanges(made)
    const { run } = await play(made, workflows)
    const last = new Map<string, { round: number; state: string }>()
    for (const [key, state] of Object.entries(workflows.journal.stepsOf(RUN))) {
      expect({ seed, key, isOver: state !== 'running' && state !== 'waiting' }).toEqual({ seed, key, isOver: true })
      const round = Number(/\/back-(\d+)$/.exec(key)?.[1] ?? 0)
      if (round >= (last.get(placeOf(key))?.round ?? 0)) last.set(placeOf(key), { round, state })
    }
    expect({ seed, inVain }).toEqual({ seed, inVain: [] })
    // Rightly another end: the run had changed something with what it would read again, or something beside the action ended the list first
    const ends = workflows.record.of(RUN, 'step.finished')
    const isStale = ends.some(({ result, problem }) => result === 'failed' && problem?.code === 'data_changed') || run.problem?.code === 'data_changed'
    const isCutOff = ends.some(({ step, result, problem }, at) => {
      if (result !== 'canceled') return false
      const again = (problem!.details as { readAgain: string[] }).readAgain.map(id => placeOf(step).replace(/^[^/]+/, id))
      return !ends.slice(at).some(({ step: later }) => later !== placeOf(later) && again.includes(placeOf(later)))
    })
    if (isStale || isCutOff) continue
    same++
    const isBack = [...last.values()].some(({ round }) => round > 0)
    const right = expected(made, of)
    if (isBack) wentBack++
    if (!Bun.deepEquals(right, expected(made))) others++
    // A step that was only done before the run went back, and that nothing asks for today, is no end that counts
    const steps = Object.fromEntries([...last].flatMap(([place, { state }]) => (isBack && !(place in right.steps) ? [] : [[place, state]])))
    expect({ seed, result: run.result, steps }).toEqual({ seed, ...right })
  }
  expect(same).toBeGreaterThan(900)
  expect(wentBack).toBeGreaterThan(20)
  expect(others).toBeGreaterThan(10)
}, 60_000)

test('a try that begins at a step of an earlier one comes to the same end, and does nothing that the earlier one did not', async () => {
  let ended = 0
  for (const seed of SEEDS.slice(0, 500)) {
    const made = madeUpWorkflow(30_000 + seed, { most: 14 })
    const begins: InterpreterServices['tries'] = { isForTests: async () => true, takeKept: async () => {}, keepTold: async () => {}, stepsOf: async () => [] }
    const workflows = new MemoryWorkflows(made.pkg, { ...outsideOf(made), tries: begins })
    const run = await workflows.play(await start(workflows, { trial: {} }), reactOf(made))
    const first = workflows.journal.stepsOf(RUN)
    const rows = [...workflows.journal.steps.values()].filter(({ runId }) => runId === RUN)
    if (rows.some(({ kind, state }) => kind === 'end' && state === 'done')) ended++
    // as the table of the steps gives it: of what was done in a loop, only the ends
    const tries: InterpreterServices['tries'] = {
      ...begins,
      stepsOf: async (_scope, _runId, ids) => rows.filter(({ id, key, kind, state }) => ids.includes(id) && (key === id || (kind === 'end' && state === 'done'))).map(({ id, state, output }) => (
        state === 'skipped' ? { id, end: 'skipped', result: { skipped: true } } : { id, end: 'finished', result: state === 'failed' ? { failed: true } : { output } }
      )),
    }
    // the page offers the steps that were there
    for (const { id: step } of made.workflow.steps) {
      if (first[step] === undefined) continue
      const again = new MemoryWorkflows(made.pkg, { ...outsideOf(made), tries })
      const second = await again.play(await again.start('flow', INPUT, { trial: { from: { runId: RUN, step } } }), reactOf(made))
      expect({ seed, step, result: second.result, problem: second.problem }).toEqual({ seed, step, result: run.result, problem: run.problem })
      expect(first).toMatchObject(again.journal.stepsOf(RUN))
    }
  }
  expect(ended).toBeGreaterThan(30)
}, 60_000)

test('a try begins at once behind many steps that stand side by side', async () => {
  const layers = Array.from({ length: 60 }, (_, at) => ['a', 'b'].map(side => ({ id: `${side}${at}`, after: at === 0 ? [] : [`a${at - 1}`, `b${at - 1}`] })))
  const steps = [...layers.flat(), { id: 'last', after: ['a59', 'b59'] }].map(one => `- ${JSON.stringify({ ...one, title: one.id, kind: 'wait', for: '1s' })}`)
  const tries: InterpreterServices['tries'] = { isForTests: async () => true, takeKept: async () => {}, keepTold: async () => {}, stepsOf: async (_scope, _runId, ids) => ids.map(id => ({ id, end: 'finished', result: { output: null } })) }
  const workflows = new MemoryWorkflows(flow(steps.join('\n')), { tries })
  const { result } = await workflows.play(await workflows.start('flow', INPUT, { trial: { from: { runId: RUN, step: 'last' } } }))
  expect(result).toBe('done')
  expect(workflows.record.of(RUN, 'step.started')).toMatchObject([{ step: 'last' }])
})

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
        expect({ seed, at, rounds: roundsOf(once) }).toEqual({ seed, at, rounds: roundsOf(whole.workflows) })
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
