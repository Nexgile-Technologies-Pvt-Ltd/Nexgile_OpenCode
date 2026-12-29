import { expect, test } from 'bun:test'
import { type PlanEvent, stateOfJob, ToldPlan, workerIn } from '../index.ts'

const AT = '2026-12-29T08:00:00.000Z'
const job = (id: string, more: { parts?: string[]; needs?: string[] } = {}) => ({ id, title: `Title of ${id}`, what: `Do ${id}.`, parts: [], needs: [], tools: ['read-stock'], ...more })
const made = (version: number, jobs: ReturnType<typeof job>[], enough = false): PlanEvent => ({ type: 'plan.made', step: 'offer', version, why: `Version ${version}`, enough, missing: [], jobs })
const asked = (worker: number, of: string, part = '', step = 'offer'): PlanEvent => ({ type: 'job.asked', step: `${step}/workers/${worker}`, plan: step, job: of, part })
const over = (worker: number, result = 'done', step = 'offer'): PlanEvent =>
  ({ type: 'step.finished', step: `${step}/workers/${worker}`, result, output: result === 'done' ? { result: `Result ${worker}`, missing: ['the weight'] } : null, problem: result === 'done' ? null : { code: 'timeout', message: 'Too slow' } })

const told = (...events: PlanEvent[]): ToldPlan => {
  const plan = new ToldPlan('offer')
  for (const event of events) plan.take(event, AT)
  return plan
}
const states = ({ plan }: ToldPlan) => plan.jobs.map((one) => `${one.id}: ${stateOfJob(one)} ${one.workers}`)

test('a plan grows with its events, and a second version keeps what is done', () => {
  const first = [made(1, [job('prices', { parts: ['A', 'B'] }), job('stock'), job('sum', { needs: ['prices'] })]), asked(1, 'prices', 'A'), asked(2, 'prices', 'B'), asked(3, 'stock')]
  expect(states(told(first[0]!))).toEqual(['prices: waits 0', 'stock: waits 0', 'sum: waits 0'])
  expect(states(told(...first))).toEqual(['prices: works 2', 'stock: works 1', 'sum: waits 0'])
  const round = [...first, over(1), over(2, 'failed'), over(3, 'canceled')]
  expect(states(told(...round))).toEqual(['prices: partly 2', 'stock: stopped 1', 'sum: waits 0'])
  const second = told(...round, made(2, [job('prices', { parts: ['B'] }), job('sum', { needs: ['prices'] })]), asked(5, 'prices', 'B'), over(5), asked(6, 'sum'), over(6), made(3, [], true))
  expect(states(second)).toEqual(['prices: done 3', 'stock: out 1', 'sum: done 1'])
  expect(second.versions.map(({ version, jobs, enough }) => [version, jobs, enough])).toEqual([[1, 3, false], [2, 2, false], [3, 0, true]])
  expect([...second.workers.values()].map(({ number, job: of, part, state, problem }) => [number, of, part, state, problem?.code])).toEqual([
    [1, 'prices', 'A', 'done', undefined], [2, 'prices', 'B', 'failed', 'timeout'], [3, 'stock', '', 'stopped', 'timeout'], [5, 'prices', 'B', 'done', undefined], [6, 'sum', '', 'done', undefined],
  ])
  expect(second.workers.get(5)).toMatchObject({ result: 'Result 5', missing: ['the weight'] })
})

test('what a person says and stops stands beside the plan, and so does its end', () => {
  const plan = told(made(1, [job('prices')]), asked(1, 'prices'), { type: 'job.stopped', step: 'offer/workers/1' }, { type: 'plan.told', step: 'offer', person: 'mia', words: 'Only the first ten.' })
  expect(plan.workers.get(1)).toMatchObject({ state: 'works', isStopped: true })
  expect(plan.words).toEqual([{ at: AT, person: 'mia', words: 'Only the first ten.' }])
  expect(plan.ended).toBeNull()
  plan.take({ type: 'plan.ended', step: 'offer', stopped: 'rounds', complete: false, missing: ['prices'] }, AT)
  expect(plan.ended).toEqual({ at: AT, stopped: 'rounds', complete: false, missing: ['prices'] })
})

test('a share that failed is done once more under the same plan after a person has let the step go on', () => {
  expect(states(told(made(1, [job('prices')]), asked(1, 'prices'), over(1, 'failed'), asked(2, 'prices'), over(2)))).toEqual(['prices: done 2'])
})

test('events of another plan, of another step and of a worker that nobody knows change nothing', () => {
  const plan = told(made(1, [job('prices')]))
  for (const event of [made(2, []), asked(1, 'prices')].map((one) => ({ ...one, step: `other${one.step.slice(5)}`, ...('plan' in one && { plan: 'other' }) }) as PlanEvent)) expect(plan.take(event, AT)).toBe(false)
  expect(plan.take({ type: 'step.finished', step: 'offer', result: 'done' }, AT)).toBe(false)
  expect(plan.take(over(9), AT)).toBe(false)
  expect(plan.take(asked(1, 'prices', '', 'offer/2'), AT)).toBe(false)
  expect(states(plan)).toEqual(['prices: waits 0'])
})

test('whoever may not read what the plan says still sees how many workers there are', () => {
  const plan = told({ type: 'plan.made', step: 'offer', version: 1, enough: false }, { type: 'job.asked', step: 'offer/workers/1', plan: 'offer', job: 'prices' }, { type: 'job.asked', step: 'offer/workers/2', plan: 'offer', job: 'prices' }, over(1))
  expect(states(plan)).toEqual(['prices: works 2'])
  expect(plan.versions).toMatchObject([{ why: '', jobs: 0 }])
})

test('the step of a worker says which plan it works for', () => {
  expect(workerIn('offer/workers/12')).toEqual({ plan: 'offer', number: 12 })
  expect(workerIn('offer/3/workers/12')).toEqual({ plan: 'offer/3', number: 12 })
  for (const step of ['offer', 'offer/plan-1', 'offer/workers/12/attempt-2', 'workers/1']) expect(workerIn(step)).toBeNull()
})
