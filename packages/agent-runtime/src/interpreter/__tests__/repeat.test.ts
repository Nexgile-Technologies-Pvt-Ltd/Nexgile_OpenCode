/**
 * A run once more from one of its steps (FLW-10), in memory: what is taken over from the run before, that nothing of it is done again, and that
 * the new run comes to the same end. The rules about who may do it, and the database, are in `../../repeats`.
 */
import { describe, expect, test } from 'bun:test'
import { listsInside, type Step } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import { MemoryGateway, MemoryWorkflows } from '../../testing/index.ts'
import { checkedWorkflow } from '../checked.ts'
import { beginsAt, differsBefore, keyOfPlace, placeOfKey } from '../repeat.ts'
import { flow, packageWith, workflowFile } from './made-up.ts'
import { expected, type FateOf, fateOf, type MadeUp, madeUpWorkflow, nameOfRun, outsideOf, reactOf, roundsOf, RUN, start } from './random-workflows.ts'

const NEW = `${RUN}~`

/** Where a repeat of this step begins, as `Repeats` finds it: the run says which step of the workflow itself has failed. */
function beginningOf({ pkg, workflow }: MadeUp, steps: Record<string, string>, key: string): string | null {
  const { on_failure: _, ...own } = workflow
  const failed = own.steps.find(({ id }) => steps[id] === 'failed')
  const begins = beginsAt(checkedWorkflow(pkg, workflow.id).workflow, placeOfKey(key)!, failed ? { id: failed.id, loops: [] } : null)
  return begins && keyOfPlace(begins)
}

/** The loops around each step, from the outside to the inside. */
function loopsOf({ workflow }: MadeUp): Map<string, string[]> {
  const found = new Map<string, string[]>()
  const walk = (list: readonly Step[], loops: readonly string[]): void => {
    for (const step of list) {
      found.set(step.id, [...loops])
      for (const { steps, path } of listsInside(step)) walk(steps, (step.kind === 'each' || step.kind === 'repeat') && path[0] !== 'on_failure' ? [...loops, step.id] : loops)
    }
  }
  walk([...workflow.steps, ...(workflow.on_failure?.steps ?? [])], [])
  return found
}

/** What is not told in the new run, because a loop around it is through and was taken over as one: it stands in the run before. */
function insideOf(made: MadeUp, over: ReadonlySet<string>): (key: string) => boolean {
  const loops = loopsOf(made)
  return (key) => {
    const { id, loops: rounds } = placeOfKey(key)!
    return loops.get(id)!.some((loop, depth) => over.has(keyOfPlace({ id: loop, loops: rounds.slice(0, depth) })))
  }
}
const without = <T,>(steps: Record<string, T>, isLeftOut: (key: string) => boolean): Record<string, T> => Object.fromEntries(Object.entries(steps).filter(([key]) => !isLeftOut(key)))
const takenIn = (workflows: MemoryWorkflows, runId: string) => new Set(workflows.record.of(runId, 'steps.taken').flatMap((event) => event.steps.map(({ step }) => step)))

describe('1,000 made-up workflows, repeated from the steps that ended', () => {
  const HUNDREDS = Array.from({ length: 10 }, (_, at) => at * 100)
  let repeats = 0
  let [taken, inLoops, onFailure] = [0, 0, 0]

  test.each(HUNDREDS)('from the seed %i on: the same end, each step once in one of the two runs, and no booking twice', async (first) => {
    for (let seed = 40_000 + first; seed < 40_100 + first; seed++) {
      const made = madeUpWorkflow(seed, { most: 12 })
      const booked: string[] = []
      const workflows = new MemoryWorkflows(made.pkg, outsideOf(made, nameOfRun, undefined, (invoice) => booked.push(invoice)))
      const run = await workflows.play(await start(workflows), reactOf(made))
      const before = workflows.journal.stepsOf(RUN)
      const { steps } = expected(made)
      const [bookedBefore, roundsBefore] = [[...booked], roundsOf(workflows)]
      let runId = RUN
      for (const key of Object.keys(before)) {
        const from = beginningOf(made, before, key)
        if (from === null) throw new Error(`The seed ${seed} cannot be repeated from ${key}`)
        if (from !== key) onFailure++
        if (placeOfKey(key)!.loops.length > 0) inLoops++
        repeats++
        runId += '~'
        const again = await workflows.play(await workflows.repeat(RUN, [from], { runId }), reactOf(made))
        const about = { seed, key, from }
        const over = takenIn(workflows, runId)
        const ended = workflows.record.of(runId, 'step.finished').map(({ step }) => step)
        // the workers of a plan belong to its step: they work again when it is done again, and not when its result was taken over
        const [done, workers] = [ended.filter((one) => !one.includes('/workers/')), ended.filter((one) => one.includes('/workers/'))]
        expect({ ...about, workers: workers.filter((one) => !done.includes(one.split('/workers/')[0]!)) }).toEqual({ ...about, workers: [] })
        taken += over.size
        const seen = without(steps, insideOf(made, over))
        expect({ ...about, result: again.result, steps: workflows.journal.stepsOf(runId) }).toEqual({ ...about, result: run.result, steps: seen })
        // nothing that was taken over is done, and the step itself is
        expect({ ...about, twice: done.filter((one) => over.has(one)), isDone: done.includes(from) }).toEqual({ ...about, twice: [], isDone: true })
        expect({ ...about, all: [...over, ...done].toSorted() }).toEqual({ ...about, all: Object.keys(seen).toSorted() })
        expect({ ...about, booked }).toEqual({ ...about, booked: bookedBefore })
        expect({ ...about, rounds: roundsOf(workflows) }).toEqual({ ...about, rounds: roundsBefore })
      }
    }
  }, 60_000)

  test('they were no toys', () => {
    expect(repeats).toBeGreaterThan(5_000)
    expect(taken).toBeGreaterThan(10_000)
    expect(inLoops).toBeGreaterThan(1_000)
    expect(onFailure).toBeGreaterThan(100)
  })
})

test('when somebody has repaired what was wrong, each step from there on ends as it should, and what was done before stays as it was', async () => {
  let other = 0
  for (let seed = 50_000; seed < 50_500; seed++) {
    const made = madeUpWorkflow(seed, { most: 14 })
    let isRepaired = false
    const of: FateOf = (name) => (isRepaired ? 'done' : fateOf(seed, name))
    const booked: string[] = []
    const workflows = new MemoryWorkflows(made.pkg, outsideOf(made, nameOfRun, of, (invoice) => booked.push(invoice)))
    await workflows.play(await start(workflows), reactOf(made, of))
    const before = workflows.journal.stepsOf(RUN)
    const failed = Object.keys(before).filter((key) => before[key] === 'failed')
    if (failed.length === 0) continue
    const from = beginningOf(made, before, failed[seed % failed.length]!)!
    isRepaired = true
    const again = await workflows.play(await workflows.repeat(RUN, [from]), reactOf(made, of))
    const over = takenIn(workflows, NEW)
    const isInside = insideOf(made, over)
    const right = expected(made, (name, key) => (over.has(key!) || isInside(key!) ? fateOf(seed, name) : 'done'))
    expect({ seed, from, result: again.result, steps: workflows.journal.stepsOf(NEW) }).toEqual({ seed, from, result: right.result, steps: without(right.steps, isInside) })
    expect(booked.length).toBe(new Set(booked).size)
    if (!Bun.deepEquals(right.steps, expected(made).steps)) other++
  }
  expect(other).toBeGreaterThan(100)
}, 60_000)

test('a repeat of a repeat takes over what the first run did, and nothing is booked or counted a second time', async () => {
  for (let seed = 60_000; seed < 60_200; seed++) {
    const made = madeUpWorkflow(seed, { most: 12 })
    const booked: string[] = []
    const workflows = new MemoryWorkflows(made.pkg, outsideOf(made, nameOfRun, undefined, (invoice) => booked.push(invoice)))
    const run = await workflows.play(await start(workflows), reactOf(made))
    const rounds = roundsOf(workflows)
    for (let runId = RUN, nth = 0; nth < 4; nth++, runId += '~') {
      const steps = workflows.journal.stepsOf(runId)
      const keys = Object.keys(steps)
      const from = beginningOf(made, steps, keys[(seed * 7 + nth * 3) % keys.length]!)
      if (from === null) break
      const again = await workflows.play(await workflows.repeat(runId, [from], { runId: `${runId}~` }), reactOf(made))
      expect({ seed, nth, from, result: again.result }).toEqual({ seed, nth, from, result: run.result })
      expect(workflows.journal.runs.get(`${runId}~`)!.start.repeats).toMatchObject({ runId, origin: RUN })
    }
    expect({ seed, booked: booked.length, rounds: roundsOf(workflows) }).toEqual({ seed, booked: new Set(booked).size, rounds })
  }
}, 60_000)

test('a stop of the program at any place of a repeat changes nothing about it', async () => {
  for (let seed = 70_000; seed < 70_050; seed++) {
    const made = madeUpWorkflow(seed, { most: 10 })
    const play = async (stopAt: number | null) => {
      const booked: string[] = []
      const workflows = new MemoryWorkflows(made.pkg, outsideOf(made, nameOfRun, undefined, (invoice) => booked.push(invoice)))
      await workflows.play(await start(workflows), reactOf(made))
      const before = workflows.journal.stepsOf(RUN)
      const keys = Object.keys(before)
      const from = beginningOf(made, before, keys[seed % keys.length]!)!
      const begun = workflows.engine.begun.length
      if (stopAt !== null) workflows.engine.stopAt(stopAt, stopAt % 2 === 0 ? 'during' : 'after')
      const { engine: _, ...run } = await workflows.play(await workflows.repeat(RUN, [from]), reactOf(made))
      return { run, booked, steps: workflows.journal.stepsOf(NEW), rounds: roundsOf(workflows), taken: workflows.record.of(NEW, 'steps.taken').length, count: workflows.engine.begun.length - begun }
    }
    const { count, ...whole } = await play(null)
    for (let at = 1; at <= Math.min(count, 25); at++) {
      const { count: _, ...stopped } = await play(at)
      expect({ seed, at, ...stopped }).toEqual({ seed, at, ...whole })
    }
  }
}, 60_000)

const INNER = workflowFile(
  'inner',
  `- { id: find, title: Find, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
- { id: book, title: Book, kind: action, action: book-refund, with: { invoiceId: "\${input.invoiceId}", amount: "\${steps.find.output.amount}" } }
- { id: say, title: Say, kind: data, results: { refund: "\${steps.book.output.refundId}", day: "\${run.startedAt}", run: "\${run.id}" } }`,
  'output: { refund: "${steps.say.output.refund}", day: "${steps.say.output.day}", run: "${steps.say.output.run}" }',
)
/** Two orders, each in a run of its own, and then a note. */
const PAY = packageWith(
  workflowFile('flow', `- { id: first, title: First, kind: read, read: get-invoice, with: { invoiceId: "\${input.invoiceId}" } }
- id: pay
  title: Pay
  kind: each
  items: \${input.list}
  at_once: 2
  max: 10
  steps:
    - { id: own, title: Own, kind: workflow, workflow: inner, with: { invoiceId: "\${item}" } }
- { id: note, title: Note, kind: data, results: { day: "\${run.startedAt}", run: "\${run.id}" } }`),
  INNER,
)
const shop = () => {
  const [read, booked]: [string[], JsonObject[]] = [[], []]
  const gateway = new MemoryGateway({
    reads: { 'get-invoice': { run: ({ invoiceId }) => { read.push(invoiceId as string); return { invoiceId: invoiceId!, amount: '40.00', status: 'paid' } } } },
    actions: { 'book-refund': { key: ['invoiceId'], run: (input) => { booked.push(input); return { refundId: `G-${booked.length}` } } } },
  })
  return { read, booked, gateway }
}

const rowOf = (workflows: MemoryWorkflows, runId: string, key: string) => [...workflows.journal.steps.values()].findLast((row) => row.runId === runId && row.key === key)

describe('a run inside of a run', () => {
  const INPUT = { invoiceId: 'R-0', list: ['R-1', 'R-2', 'R-3'] }

  test('the new run goes in where it was, and all others are taken over', async () => {
    const { read, booked, gateway } = shop()
    const workflows = new MemoryWorkflows(PAY, { gateway })
    const first = await workflows.run('flow', INPUT)
    expect([first.result, read, booked.length]).toEqual(['done', ['R-0', 'R-1', 'R-2', 'R-3'], 3])
    const outputOf = (runId: string, step: string) => rowOf(workflows, runId, step)?.output
    const again = await workflows.play(await workflows.repeat('run-flow', ['own/2', 'say'], { runId: 'again' }))
    expect(again.result).toBe('done')
    // nothing was read or booked: "Find" and "Book" of the second order stand before "Say"
    expect([read.length, booked.length]).toEqual([4, 3])
    expect([...takenIn(workflows, 'again')]).toEqual(['first', 'own/1', 'own/3'])
    expect([...takenIn(workflows, 'again>own/2')]).toEqual(['find', 'book'])
    expect([workflows.journal.runs.has('again>own/1'), outputOf('again', 'own/1')]).toEqual([false, outputOf('run-flow', 'own/1')])
    // the day and the number of the run are still those of the first one
    expect(outputOf('again', 'own/2')).toEqual(outputOf('run-flow', 'own/2'))
    expect(outputOf('again', 'note')).toEqual(outputOf('run-flow', 'note'))
  })

  test('from a step before it, it is done anew as a whole, and the ledger still has what was booked', async () => {
    const { read, booked, gateway } = shop()
    const workflows = new MemoryWorkflows(PAY, { gateway })
    await workflows.run('flow', INPUT)
    workflows.clock.advance(3 * 24 * 3600_000)
    const again = await workflows.play(await workflows.repeat('run-flow', ['first'], { runId: 'again' }))
    expect([again.result, read.length, booked.length]).toEqual(['done', 8, 3])
    expect([...takenIn(workflows, 'again'), ...takenIn(workflows, 'again>own/2')]).toEqual([])
    expect(rowOf(workflows, 'again', 'note')?.output).toEqual(rowOf(workflows, 'run-flow', 'note')!.output!)
    expect(workflows.journal.runs.get('again>own/2')!.start.repeats).toMatchObject({ runId: 'run-flow>own/2', origin: 'run-flow>own/2' })
  })

  test('two repeats of one run are the same piece of work: what the other one booked is not booked again', async () => {
    const { booked, gateway } = shop()
    const workflows = new MemoryWorkflows(PAY, { gateway })
    await workflows.run('flow', INPUT)
    const other = await workflows.play(await workflows.repeat('run-flow', ['own/2', 'book'], { runId: 'other', input: { invoiceId: 'R-9', amount: '12.00' } }))
    const again = await workflows.play(await workflows.repeat('run-flow', ['own/2', 'book'], { runId: 'again', input: { invoiceId: 'R-9', amount: '12.00' } }))
    expect([other.result, again.result, booked.length]).toEqual(['done', 'done', 4])
    expect(rowOf(workflows, 'again', 'own/2')?.output).toEqual(rowOf(workflows, 'other', 'own/2')!.output!)
  })

  test('other values for the step inside reach it, and nothing else', async () => {
    const { booked, gateway } = shop()
    const workflows = new MemoryWorkflows(PAY, { gateway })
    await workflows.run('flow', INPUT)
    const again = await workflows.play(await workflows.repeat('run-flow', ['own/2', 'book'], { runId: 'again', input: { invoiceId: 'R-9', amount: '12.00' } }))
    expect([again.result, booked.length, booked.at(-1)]).toEqual(['done', 4, { invoiceId: 'R-9', amount: '12.00' }])
    expect(rowOf(workflows, 'again', 'own/2')?.output).toMatchObject({ refund: 'G-4' })
    expect(rowOf(workflows, 'again>own/2', 'book')?.input).toEqual({ invoiceId: 'R-9', amount: '12.00' })
    // a repeat of the repeat that begins later goes on with them, and one that begins earlier does not know them
    const third = await workflows.play(await workflows.repeat('again', ['own/2', 'say'], { runId: 'third' }))
    expect([third.result, booked.length, rowOf(workflows, 'third', 'own/2')?.output]).toEqual(['done', 4, expect.objectContaining({ refund: 'G-4' })])
    const fourth = await workflows.play(await workflows.repeat('again', ['own/2', 'find'], { runId: 'fourth' }))
    expect([fourth.result, booked.length, rowOf(workflows, 'fourth', 'own/2')?.output]).toEqual(['done', 4, expect.objectContaining({ refund: 'G-2' })])
  })
})

describe('where a repeat begins', () => {
  const pkg = flow(`- { id: a, title: A, kind: read, read: get-invoice, with: { invoiceId: R-1 } }
- id: b
  title: B
  kind: each
  items: \${input.list}
  at_once: 2
  max: 10
  steps:
    - id: c
      title: C
      kind: action
      action: book-refund
      with: { invoiceId: "\${item}", amount: "1.00" }
      on_failure: { steps: [{ id: d, title: D, kind: data, results: { x: "\${input.day}" } }], then: continue }
    - { id: e, title: E, kind: data, results: { x: "\${input.day}" } }
- { id: f, title: F, kind: data, results: { x: "\${input.day}" } }`, 'on_failure: { steps: [{ id: g, title: G, kind: data, results: { x: "\${input.day}" } }] }')
  const { workflow } = checkedWorkflow(pkg, 'flow')
  const at = (key: string, failedAt: string | null = null) => {
    const begins = beginsAt(workflow, placeOfKey(key)!, failedAt === null ? null : placeOfKey(failedAt))
    return begins && keyOfPlace(begins)
  }
  test.each([
    ['a', null, 'a'], ['b', null, 'b'], ['c/2', null, 'c/2'], ['e/7', null, 'e/7'], ['f', 'a', 'f'],
    // what is done because of a failure begins with what failed
    ['d/2', null, 'c/2'], ['g', 'f', 'f'], ['g', 'b', 'b'], ['g', null, null],
    // no such place
    ['x', null, null], ['c', null, null], ['a/1', null, null], ['c/1/1', null, null], ['g', 'g', null],
  ] as const)('asked for %s, when %s failed: %s', (key, failedAt, begins) => {
    expect(at(key, failedAt)).toBe(begins)
  })
})

describe('what another release may do otherwise', () => {
  const FLOW = `- { id: a, title: A, kind: read, read: get-invoice, with: { invoiceId: R-1 } }
- id: b
  title: B
  kind: each
  items: \${input.list}
  at_once: 2
  max: 10
  steps:
    - { id: c, title: C, kind: read, read: get-invoice, with: { invoiceId: "\${item}" } }
    - { id: d, title: D, kind: action, action: book-refund, with: { invoiceId: "\${item}", amount: "1.00" } }
- { id: e, title: E, kind: data, results: { x: "\${input.day}" } }
- { id: f, title: F, kind: data, results: { x: "\${input.day}" } }`
  const old = checkedWorkflow(flow(FLOW), 'flow')
  const differs = (from: string, change: (text: string) => string, more?: string) => differsBefore(old, checkedWorkflow(flow(change(FLOW), more), 'flow'), placeOfKey(from)!)
  const as = (a: string, b: string) => (text: string) => {
    if (!text.includes(a)) throw new Error(`No ${a}`)
    return text.replace(a, b)
  }

  test.each<[string, string, (text: string) => string, unknown]>([
    ['nothing', 'f', (text) => text, null],
    ['a step behind it', 'e', as('id: f, title: F, kind: data, results: { x: "\${input.day}" }', 'id: f, title: F, kind: data, results: { x: "\${input.amount}" }'), null],
    ['the step itself', 'e', as('id: e, title: E, kind: data, results: { x: "\${input.day}" }', 'id: e, title: E, kind: data, results: { x: "\${input.amount}" }'), null],
    ['a new step behind it', 'f', (text) => `${text}\n- { id: g, title: G, kind: data, results: { x: "\${input.day}" } }`, null],
    ['a step before it', 'e', as('invoiceId: R-1', 'invoiceId: R-2'), { step: 'a' }],
    ['a step in a loop before it', 'e', as('amount: "1.00"', 'amount: "2.00"'), { step: 'b' }],
    ['a step that is not there any more', 'f', as('- { id: e, title: E, kind: data, results: { x: "\${input.day}" } }\n', ''), { step: 'e' }],
    ['a new step before it', 'f', as('- { id: f', '- { id: n, title: N, kind: data, results: { x: "\${input.day}" } }\n- { id: f'), { step: 'n' }],
    ['a step after it in its loop, because other rounds are through with it', 'c/2', as('amount: "1.00"', 'amount: "2.00"'), { step: 'd' }],
    ['how the loop around it goes', 'c/2', as('max: 10', 'max: 20'), { step: 'b' }],
    ['the step itself, which has another one around it now', 'a', as('- { id: a, title: A, kind: read, read: get-invoice, with: { invoiceId: R-1 } }', '- { id: z, title: Z, kind: parallel, branches: [{ id: one, title: One, steps: [{ id: a, title: A, kind: read, read: get-invoice, with: { invoiceId: R-1 } }] }, { id: two, title: Two, steps: [{ id: y, title: Y, kind: data, results: { x: "\${input.day}" } }] }] }'), { step: 'a' }],
    ['the step itself, which is gone', 'e', as('- { id: e, title: E, kind: data, results: { x: "\${input.day}" } }\n', ''), { step: 'e' }],
  ])('%s', (_, from, change, expected) => {
    expect(differs(from, change)).toEqual(expected as never)
  })

  test('what a read gives, and the days of another time zone', () => {
    const [path, text] = workflowFile('flow', FLOW)
    expect(differsBefore(old, checkedWorkflow(packageWith([path, text.replace('Europe/Berlin', 'Europe/Lisbon')]), 'flow'), placeOfKey('a')!)).toEqual({ field: 'time_zone' })
    const other = flow(FLOW)
    const read = other.reads['get-invoice']!
    const now = checkedWorkflow({ ...other, reads: { ...other.reads, 'get-invoice': { ...read, output: { type: 'object', properties: { status: { type: 'string' } } } } } } as typeof other, 'flow')
    expect([differsBefore(old, now, placeOfKey('e')!), differsBefore(old, now, placeOfKey('a')!)]).toEqual([{ step: 'a' }, null])
  })
})
