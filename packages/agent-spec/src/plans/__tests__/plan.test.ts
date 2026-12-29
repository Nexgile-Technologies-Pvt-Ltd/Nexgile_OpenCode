import { describe, expect, test } from 'bun:test'
import { afterRoundOf, againFrom, assignedIn, isWhole, missingIn, nextPlan, NO_PLAN, type Plan, type PlanPart, problemOfPlan, resultsOf, type SaidJob, type SaidPlan, stateOfJob, whyNotYet, withOutcome, workersOf } from '../index.ts'

const TOOLS = ['read-prices', 'read-stock']
const LIMITS = { jobs: 50, tools: TOOLS }
const job = (id: string, more: Partial<SaidJob> = {}): SaidJob => ({ id, title: `Title of ${id}`, what: `Do ${id}.`, ...more })
const said = (jobs: SaidJob[], more: Partial<SaidPlan> = {}): SaidPlan => ({ why: 'It is the first plan.', jobs, ...more })
const parts = (count: number): string[] => Array.from({ length: count }, (_, index) => `Part ${index + 1}`)

/** What came of the shares of a job, in their order. The numbers go on as after a round. */
const after = (plan: Plan, id: string, came: Partial<PlanPart>[]): Plan =>
  afterRoundOf(came.reduce<Plan>((now, one, index) => withOutcome(now, { job: id, index }, { state: 'waits', worker: null, result: null, missing: [], problem: null, ...one }), plan), assignedIn(plan))
const done = (result: string): Partial<PlanPart> => ({ state: 'done', result, worker: 1 })
const failed = (message: string): Partial<PlanPart> => ({ state: 'failed', worker: 1, problem: { code: 'timeout', message } })

describe('what a plan is held to', () => {
  const wrong: [string, SaidPlan, RegExp][] = [
    ['no job at all', said([]), /The plan has no job\. Write at least one/],
    ['"enough" and still jobs', said([job('prices')], { enough: true }), /You said "enough", and there are still jobs/],
    ['an id with a slash', said([job('prices/2')]), /"prices\/2" cannot be the id of a job/],
    ['an id in capitals', said([job('Prices')]), /"Prices" cannot be the id/],
    ['an id with 41 letters', said([job('a'.repeat(41))]), /cannot be the id/],
    ['an id twice', said([job('prices'), job('prices')]), /Two jobs have the id "prices"/],
    ['no title', said([job('prices', { title: ' ' })]), /"prices" says nothing of what has to be done/],
    ['nothing to do', said([job('prices', { what: '' })]), /"prices" says nothing of what has to be done/],
    ['a tool that the step does not have', said([job('prices', { tools: ['read-prices', 'pay-invoice'] })]), /"prices" names the tool "pay-invoice", which workers do not have\. They have: read-prices, read-stock\./],
    ['the same share twice', said([job('prices', { parts: ['Part 1', 'Part 1 '] })]), /Two shares of the job "prices" are the same/],
    ['a need that is not there', said([job('prices', { needs: ['stock'] })]), /"prices" needs "stock", and there is no such job/],
    ['a job that needs itself', said([job('prices', { needs: ['prices'] })]), /"prices" needs itself/],
    ['two that wait for each other', said([job('a', { needs: ['b'] }), job('b', { needs: ['a'] })]), /none of them could ever begin: "a" needs "b" needs "a"\./],
    ['three in a circle behind another one', said([job('x', { needs: ['a'] }), job('a', { needs: ['b'] }), job('b', { needs: ['c'] }), job('c', { needs: ['a'] })]), /: "a" needs "b" needs "c" needs "a"\./],
    ['500 jobs', said(Array.from({ length: 500 }, (_, index) => job(`job-${index}`))), /sends 500 workers in all, and at most 50 are allowed.*so that 50 are enough/],
    ['one share too many', said([job('prices', { parts: parts(50) }), job('sum')]), /sends 51 workers in all, and at most 50 are allowed/],
  ]
  for (const [what, plan, words] of wrong) test(`${what} is refused in words`, () => expect(problemOfPlan(NO_PLAN, plan, LIMITS)).toMatch(words))

  test('exactly the most workers is taken, and so is the longest id', () => {
    expect(problemOfPlan(NO_PLAN, said([job('a'.repeat(40), { parts: parts(49) }), job('sum')]), LIMITS)).toBeNull()
  })

  test('a step without tools says so', () => {
    expect(problemOfPlan(NO_PLAN, said([job('prices', { tools: ['read-prices'] })]), { jobs: 5, tools: [] })).toContain('They have no tools here.')
  })

  test('jobs that need the same one are no circle', () => {
    expect(problemOfPlan(NO_PLAN, said([job('a'), job('b', { needs: ['a'] }), job('c', { needs: ['a'] }), job('d', { needs: ['b', 'c'] })]), LIMITS)).toBeNull()
  })
})

describe('a plan that is looked at once more', () => {
  const first = nextPlan(NO_PLAN, said([job('prices', { parts: ['Part 1', 'Part 2', 'Part 3'] }), job('sum', { needs: ['prices'] })]))
  const looked = after(first, 'prices', [done('10 EUR'), failed('It took too long.'), done('30 EUR')])

  test('what is done stays done, and only what failed is done again', () => {
    const next = nextPlan(looked, said([job('prices', { parts: ['Part 1', 'Part 2', 'Part 3'] }), job('sum', { needs: ['prices'] })], { why: 'One price is missing.' }))
    expect(next.version).toBe(2)
    expect(next.jobs[0]!.parts.map(({ part, state, result }) => [part, state, result])).toEqual([
      ['Part 1', 'done', '10 EUR'],
      ['Part 3', 'done', '30 EUR'],
      ['Part 2', 'waits', null],
    ])
    // the numbers go on: 4 was meant for the sum, which has never begun
    expect(assignedIn(next)).toEqual([{ job: 'prices', index: 2, worker: 5 }, { job: 'sum', index: 0, worker: 6 }])
    expect(workersOf(next)).toBe(5)
  })

  test('a job that is not named any more is taken out, and what was done of it stays', () => {
    const next = nextPlan(looked, said([job('guess', { parts: ['Part 2'] })]))
    expect(next.jobs.map((one) => [one.id, stateOfJob(one)])).toEqual([['prices', 'partly'], ['sum', 'out'], ['guess', 'waits']])
    expect(assignedIn(next)).toEqual([{ job: 'guess', index: 0, worker: 5 }])
    expect(resultsOf(next)).toEqual([{ title: 'Title of prices', part: 'Part 1', result: '10 EUR' }, { title: 'Title of prices', part: 'Part 3', result: '30 EUR' }])
  })

  test('a finished job that is named with the same shares is not done again, with whatever words', () => {
    const all = after(first, 'prices', [done('10'), done('20'), done('30')])
    const next = nextPlan(all, said([job('prices', { title: 'Another title', parts: ['Part 2', 'Part 1', 'Part 3'] }), job('sum', { needs: ['prices'] })]))
    expect(next.jobs[0]).toEqual(all.jobs[0]!)
    // a new share of it is new work
    expect(assignedIn(nextPlan(all, said([job('prices', { parts: ['Part 1', 'Part 4'] })])))).toEqual([{ job: 'prices', index: 3, worker: 5 }])
  })

  test('a person lets it go on: what failed is done again, what is done or was stopped is not', () => {
    const stopped = after(first, 'prices', [done('10 EUR'), failed('It took too long.'), { state: 'stopped', worker: 3 }])
    expect(againFrom(stopped).jobs[0]!.parts.map(({ state }) => state)).toEqual(['done', 'waits', 'stopped'])
    expect(assignedIn(againFrom(stopped)).map(({ job: id, worker }) => [id, worker])).toEqual([['prices', 5], ['sum', 6]])
  })

  test('the workers of before count too', () => {
    const again = said([job('prices', { parts: ['Part 2'] }), job('sum', { needs: ['prices'] })])
    expect(problemOfPlan(looked, again, { ...LIMITS, jobs: 5 })).toBeNull()
    expect(problemOfPlan(looked, again, { ...LIMITS, jobs: 4 })).toBe('This plan sends 5 workers in all, 3 of them before now, and at most 4 are allowed. Give several things to one worker, so that 1 is enough.')
  })

  test('it says that it is enough, or names something new', () => {
    expect(problemOfPlan(looked, said([], { enough: true }), LIMITS)).toBeNull()
    expect(problemOfPlan(looked, said([]), LIMITS)).toContain('you did not say that it is enough')
    const ended = nextPlan(looked, said([], { enough: true }))
    expect(assignedIn(ended)).toEqual([])
    expect(missingIn(ended)).toEqual(['Title of prices (Part 2): It took too long.'])
  })

  test('a job may need one that is done, and none that failed and is gone', () => {
    const all = after(first, 'prices', [done('10'), done('20'), done('30')])
    expect(problemOfPlan(all, said([job('letter', { needs: ['prices'] })]), LIMITS)).toBeNull()
    expect(problemOfPlan(looked, said([job('letter', { needs: ['prices'] })]), LIMITS)).toContain('"letter" needs "prices", which is not done, and it is not in your list any more')
  })
})

describe('when a job begins', () => {
  const plan = nextPlan(NO_PLAN, said([job('prices', { parts: ['Part 1', 'Part 2'] }), job('sum', { needs: ['prices'] })]))
  const half = after(plan, 'prices', [done('10'), failed('It took too long.')])

  test('it waits for all that it needs', () => {
    expect(whyNotYet(plan, 'prices', false)).toBeNull()
    expect(whyNotYet(after(plan, 'prices', [done('10'), done('20')]), 'sum', false)).toBeNull()
    expect(whyNotYet(half, 'sum', false)).toBe('It needs "Title of prices", which has no whole result.')
  })

  test('in the last round it begins with what is there, and never with nothing', () => {
    expect(whyNotYet(half, 'sum', true)).toBeNull()
    expect(whyNotYet(after(plan, 'prices', [failed('a'), failed('b')]), 'sum', true)).not.toBeNull()
    expect(missingIn(half, ['prices'])).toEqual(['Title of prices (Part 2): It took too long.'])
    expect(resultsOf(half, ['prices'])).toEqual([{ title: 'Title of prices', part: 'Part 1', result: '10' }])
  })
})

describe('what is said about a job', () => {
  const plan = nextPlan(NO_PLAN, said([job('prices', { parts: ['Part 1', 'Part 2'] })]))
  const states: [string, Partial<PlanPart>[], string][] = [
    ['nobody has begun', [], 'waits'],
    ['one works', [{ state: 'works' }], 'works'],
    ['one is done, one waits', [done('1')], 'works'],
    ['both are done', [done('1'), done('2')], 'done'],
    ['one is done, one failed', [done('1'), failed('no')], 'partly'],
    ['both failed', [failed('no'), failed('no')], 'failed'],
    ['a person stopped both', [{ state: 'stopped' }, { state: 'stopped' }], 'stopped'],
  ]
  for (const [what, came, state] of states) test(`${what}: ${state}`, () => expect(stateOfJob(after(plan, 'prices', came).jobs[0]!)).toBe(state as never))

  test('what a worker did not find out is missing, though its job is done', () => {
    const whole = after(plan, 'prices', [done('1'), done('2')])
    expect(isWhole(whole)).toBe(true)
    const gap = after(plan, 'prices', [done('1'), { ...done('2'), missing: ['No price for 7 pieces.'] }])
    expect(isWhole(gap)).toBe(false)
    expect(missingIn(gap)).toEqual(['Title of prices (Part 2): No price for 7 pieces.'])
    expect(isWhole(NO_PLAN)).toBe(false)
  })

  test('who was stopped, and what nobody has begun', () => {
    expect(missingIn(after(plan, 'prices', [{ state: 'stopped' }]))).toEqual(['Title of prices (Part 1): A person has stopped it.', 'Title of prices (Part 2): Nobody has done it.'])
  })
})
