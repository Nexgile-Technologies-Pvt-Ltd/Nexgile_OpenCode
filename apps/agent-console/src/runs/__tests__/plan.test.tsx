/** The page about a plan: what it makes of the events of a run, at each moment of it, and what each person sees of it. */
import { expect, test } from 'bun:test'
import type { RunEvent } from '@nexgile/agent-runtime/contracts'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Language } from '../../i18n/all.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { ConsoleProvider, createConsole, type ConsoleOptions } from '../../state/console.tsx'
import { createMemory } from '../../state/storage.ts'
import { hasPlan } from '../has-plan.ts'
import { PlanView } from '../pages/PlanView.tsx'
import { jobState, partsOf, plansOf } from '../plan.ts'
import type { RunEventView, RunNames } from '../types.ts'
import { begin, end, finished, NAMES, started, views, wordsFor } from './made-up.ts'

const LIMITS = { goal: 'Work out one offer.', max: 40, atOnce: 8, rounds: 3, money: { amount: '2.00', currency: 'EUR' }, tokens: 90_000, timeoutMs: 30 * 60_000 }
const OFFER: RunNames = { ...NAMES, steps: { offer: { title: 'Work out the offer', kind: 'plan', parent: null, plan: LIMITS } } }
const model = (step: string, costUsd: string | null): RunEvent => ({ type: 'model.called', v: 1, step, role: 'reasoning', model: { connection: 'm', model: 'a', version: null }, usage: null, costUsd, durationMs: 1, failure: null }) as unknown as RunEvent
type Jobs = Extract<RunEvent, { type: 'plan.made' }>['jobs']
const job = (id: string, title: string, parts: string[], needs: string[] = []): Jobs[number] => ({ id, title, what: `Do ${title}.`, parts, needs, tools: ['get-part'] })
const made = (version: number, jobs: Jobs, more: object = {}, step = 'offer'): RunEvent => ({ type: 'plan.made', v: 1, step, version, why: `Reason ${version}.`, enough: false, missing: [], jobs, ...more })
const asks = (number: number, of: string, part = '', plan = 'offer'): RunEvent => ({ type: 'job.asked', v: 1, step: `${plan}/workers/${number}`, plan, version: 1, job: of, part, tools: [] })
const brings = (number: number, result: string, missing: string[] = []): RunEvent => ({ ...end(`offer/workers/${number}`), output: { result, missing } }) as RunEvent
const over = (stopped: 'enough' | 'budget', complete = true, missing: string[] = []): RunEvent => ({ type: 'plan.ended', v: 1, step: 'offer', version: 2, stopped, complete, missing })
const asksPeople = (id: string): RunEvent => ({ type: 'question.asked', v: 1, questionId: id, step: 'offer/look-1', title: 'Is the plan right?', role: 'sales', deadline: '2026-12-06T09:00:00.000Z' })
const answers = (id: string): RunEvent => ({ type: 'question.answered', v: 1, questionId: id, result: 'answered', answer: { answer: 'start' }, person: 'person-3' }) as unknown as RunEvent

const PRICES = job('prices', 'Prices of 3 lines', ['P-1', 'P-2', 'P-3'])
const DAYS = job('days', 'Delivery days', [], ['prices'])
/** A whole run, to be cut where a test wants it. */
const ALL: RunEvent[] = [
  started, begin('offer', 'plan'), model('offer/plan-1', '0.10'), made(1, [PRICES, DAYS]), // 4
  asksPeople('q-1'), answers('q-1'), // 6
  asks(1, 'prices', 'P-1'), asks(2, 'prices', 'P-2'), asks(3, 'prices', 'P-3'), // 9
  model('offer/workers/1', '0.01'), model('offer/workers/1/attempt-2', null), brings(1, '1.50 EUR'), // 12
  { type: 'job.stopped', v: 1, step: 'offer/workers/2', person: 'person-2' }, end('offer/workers/2', 'canceled'), end('offer/workers/3', 'failed'), // 15
  { type: 'plan.told', v: 1, step: 'offer', person: 'person-2', words: 'No blue ones.' }, // 16
  model('offer/plan-2', '0.05'), made(2, [job('prices', 'Prices of 3 lines', ['P-3']), job('days', 'Delivery days', [])]), asks(4, 'prices', 'P-3'), asks(5, 'days'), brings(4, '3.50 EUR', ['The packing']), brings(5, 'In 14 days'), // 22
  made(3, [], { enough: true, missing: ['P-2 has no price.'] }), over('enough', false, ['P-2 has no price.']), model('offer/together-1', '0.20'), { ...end('offer'), output: {} } as RunEvent, finished, // 27
]
const planAfter = (count: number, names = OFFER, events = ALL) => {
  const seen = views(events.slice(0, count))
  return plansOf(seen, wordsFor('en', seen, names))[0]!
}
const jobsOf = (count: number) => { const plan = planAfter(count); return plan.told.plan.jobs.map((one) => `${one.title}: ${jobState(one, plan.stage)}, ${one.workers}`) }

test('what holds at each moment of the run', () => {
  const stages = [2, 4, 5, 6, 9, 13, 16, 20, 22, 23, 24, 25, 26].map((count) => { const { stage, atWork, begun } = planAfter(count); return `${count} ${stage} ${atWork}/${begun}` })
  expect(stages).toEqual(['2 plans 0/0', '4 looks 0/0', '5 waits 0/0', '6 looks 0/0', '9 works 3/3', '13 works 2/3', '16 looks 0/3', '20 works 2/5', '22 looks 0/5', '23 looks 0/5', '24 whole 0/5', '25 whole 0/5', '26 done 0/5'])
  expect(jobsOf(4)).toEqual(['Prices of 3 lines: waits, 0', 'Delivery days: waits, 0'])
  expect(jobsOf(9)).toEqual(['Prices of 3 lines: works, 3', 'Delivery days: waits, 0'])
  expect(jobsOf(16)).toEqual(['Prices of 3 lines: partly, 3', 'Delivery days: waits, 0'])
  // the second plan has let go of the part whose worker was stopped, and says itself that it is missing
  expect(jobsOf(26)).toEqual(['Prices of 3 lines: done, 4', 'Delivery days: done, 1'])
})

test('a run that is broken off while its workers work: nothing waits any more, and nobody is at work', () => {
  const canceled = { ...finished, result: 'canceled', output: null } as RunEvent
  const at = (count: number) => { const seen = views([...ALL.slice(0, count), canceled]); return plansOf(seen, wordsFor('en', seen, OFFER))[0]! }
  expect(at(9).stage).toBe('over')
  expect(at(9).told.plan.jobs.map((one) => jobState(one, 'over'))).toEqual(['broken', 'not_begun'])
  expect(at(12).told.plan.jobs.map((one) => jobState(one, 'over'))).toEqual(['partly', 'not_begun'])
  // it failed, and a person lets it go on: then it is at work again
  const why = { code: 'plan_refused', message: 'A person does not want this work to be done.' }
  const again = views([...ALL.slice(0, 9), { ...end('offer', 'failed'), problem: why } as RunEvent, { ...finished, result: 'failed', output: null } as RunEvent, { type: 'step.retried', v: 1, step: 'offer@nothing-done-1', person: 'person-2', reason: 'Once more.' } as RunEvent])
  expect(plansOf(again.slice(0, -1), wordsFor('en', again, OFFER))[0]!).toMatchObject({ stage: 'failed', problem: why })
  expect(plansOf(again, wordsFor('en', again, OFFER))[0]!).toMatchObject({ stage: 'works', problem: null })
})

test('the costs of the plans, of the workers together and each, and of putting it together', () => {
  const { cost } = planAfter(27)
  expect(cost.planner).toEqual({ calls: 2, usd: '0.15', unpriced: 0 })
  expect(cost.workers).toEqual({ calls: 2, usd: '0.01', unpriced: 1 })
  expect(cost.whole).toEqual({ calls: 1, usd: '0.20', unpriced: 0 })
  expect(cost.all).toEqual({ calls: 5, usd: '0.36', unpriced: 1 })
  expect([...cost.of]).toEqual([[1, { calls: 2, usd: '0.01', unpriced: 1 }]])
})

test('each share has its newest worker, and the workers of earlier plans stand behind', () => {
  const { told } = planAfter(27)
  const { now, before } = partsOf(told.plan.jobs[0]!, told)
  expect(now.map(({ part, state, by }) => [part, state, by?.number])).toEqual([['P-1', 'done', 1], ['P-3', 'done', 4]])
  expect(before.map(({ number, state }) => [number, state])).toEqual([[2, 'stopped'], [3, 'failed']])
})

test('two plans in a loop, and one of a run whose release is gone', () => {
  const names: RunNames = { ...NAMES, steps: { lots: { title: 'Each lot', kind: 'each', parent: null }, offer: { title: 'Work out the offer', kind: 'plan', parent: 'lots', plan: LIMITS } } }
  const seen = views([started, begin('lots', 'each'), begin('offer/1', 'plan'), begin('offer/2', 'plan'), made(1, [PRICES], {}, 'offer/2'), asks(1, 'prices', 'P-1', 'offer/2'), model('offer/2/workers/1', '0.01')])
  expect(plansOf(seen, wordsFor('en', seen, names)).map(({ key, title, place, stage, cost }) => [key, title, place, stage, cost.all.calls])).toEqual([['offer/1', 'Work out the offer', '1', 'plans', 0], ['offer/2', 'Work out the offer', '2', 'works', 1]])
  expect(planAfter(9, NAMES)).toMatchObject({ title: 'offer', limits: null })
  expect(hasPlan({}, seen)).toBe(true)
  expect(hasPlan(names.steps, [])).toBe(true)
  expect(hasPlan(NAMES.steps, views([started]))).toBe(false)
})

const AREA = { id: 'sales', name: 'Sales', roles: ['operator'], features: {} } as unknown as AreaOfMe
function html(count: number, { language = 'en', roles = ['operator'], names = OFFER, change = (events) => events }: { language?: Language; roles?: string[]; names?: RunNames; change?(events: RunEventView[]): RunEventView[] } = {}): string {
  const memory = createMemory()
  memory.set('language', language)
  const window = { location: { pathname: '/agents/', search: '' }, history: {}, addEventListener() {}, removeEventListener() {} } as unknown as ConsoleOptions['window']
  const events = change(views(ALL.slice(0, count)))
  const words = wordsFor(language, events, names)
  return renderToStaticMarkup(
    <ConsoleProvider console={createConsole({ base: 'http://runtime.test/agents/', build: '', memory, window })}>
      <PlanView area={{ ...AREA, roles } as AreaOfMe} me="person-2" run="run-1" isGoing={count < 26} events={events} words={words} times={words.times} ask={async () => {}} at={null} />
    </ConsoleProvider>,
  )
}
const textOf = (markup: string): string => markup.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|').replaceAll('\u00A0', ' ')

test('the page while the workers work: the limits, the jobs, the plan and its reason', () => {
  const text = textOf(html(12))
  for (const part of [
    '|Work out the offer|2 workers are at work, 3 of at most 40 have begun|Work out one offer.|at most 40 workers, 8 at the same time|at most EUR 2.00|at most 90,000 tokens|at most 3 plans|at most 30 min|', '|Plan|made 10:03|',
    '|Prices of 3 lines|at work · 3 workers|', '|Delivery days|waits|Put it together|waits|', '|Say something to the planner|', '|First plan| |10:03|Reason 1.|', '|The plans|1|USD 0.10|The workers|2|USD 0.01 + 1 call without a price|Together|3|USD 0.11 + 1 call without a price|',
  ]) expect(text).toContain(part)
})

test('the page when all is over, in German: why, what is missing, and who said what in between', () => {
  const text = textOf(html(27, { language: 'de' }))
  for (const part of [
    '|Fertig|', '|gemacht 10:03 · einmal geändert|', '|Prices of 3 lines|fertig · 4 Teilagenten|', '|Zusammenstellen|fertig|', '|Der Planer sagt, dass nichts mehr zu tun ist.|Es fehlt|P-2 has no price.|',
    '|Olivia Owner sagte| |10:15|No blue ones.|Version 2| |10:17|Reason 2.|',
  ]) expect(text).toContain(part)
  expect(text).not.toContain('Dem Planer etwas sagen')
})

test('only an operator says something to the planner, and nobody does while a person has to look at the first plan or after the work is over', () => {
  const form = 'Say something to the planner'
  expect(html(12)).toContain(form)
  for (const roles of [['auditor'], ['builder'], []]) expect(html(12, { roles })).not.toContain(form)
  for (const count of [2, 5, 24, 25, 26]) expect([count, html(count).includes(form)]).toEqual([count, false])
})

test('whoever may not read the values sees the jobs by their names in the plan, their states and the costs, and none of the words', () => {
  const change = (events: RunEventView[]) => events.map((view) => ({ ...view, values: 'hidden' as const, event: { ...view.event, ...(view.event.type === 'plan.made' && { why: '', jobs: [], missing: [] }), ...(view.event.type === 'job.asked' && { part: '' }), ...(view.event.type === 'step.finished' && { output: null }), ...(view.event.type === 'plan.told' && { words: '' }) } as RunEvent }))
  const text = textOf(html(22, { change }))
  expect(text).toContain('|prices|done in part · 4 workers|')
  expect(text).toContain('|USD 0.16 + 1 call without a price|')
  for (const hidden of ['Prices of', 'P-1', 'Reason 1', 'No blue ones', '1.50 EUR']) expect(text).not.toContain(hidden)
})

test('a worker that waits for a person says so, until the person has answered or somebody stops it', () => {
  const asked = (worker: number, id: string): RunEvent => ({ type: 'approval.asked', v: 3, approvalId: id, requestKey: `offer/workers/${worker}/tool-6`, askedBy: 'action:book-refund', role: 'role:sales', deadline: '2026-12-06T09:00:00.000Z', peopleNeeded: 1, title: '', digest: '' }) as unknown as RunEvent
  const decided = (id: string): RunEvent => ({ type: 'approval.decided', v: 1, approvalId: id, result: 'approved', person: 'person-3' }) as unknown as RunEvent
  const question: RunEvent = { type: 'question.asked', v: 1, questionId: 'q-7', step: 'offer/workers/3', title: 'Which one?', role: 'sales', deadline: '2026-12-06T09:00:00.000Z' }
  const waiting = (...events: RunEvent[]): number[] => [...planAfter(99, OFFER, [...ALL.slice(0, 9), ...events]).waiting]
  expect(waiting()).toEqual([])
  expect(waiting(asked(1, 'a-1'), question)).toEqual([1, 3])
  expect(waiting(asked(1, 'a-1'), asked(1, 'a-2'), decided('a-1'))).toEqual([1])
  expect(waiting(asked(1, 'a-1'), decided('a-1'))).toEqual([])
  expect(waiting(asked(2, 'a-1'), end('offer/workers/2', 'canceled'))).toEqual([])
  // the question about the plan itself is not one of a worker
  expect(waiting(asksPeople('q-1'))).toEqual([])
})

test('the tools of a job stand there by their titles, also when an id is there twice, and by their names when the release is gone', () => {
  const words = wordsFor('en', views([started]), { ...OFFER, tools: { 'read:refund': 'Read a refund', 'action:refund': 'Book a refund', 'read:get-part': 'Read a part' } })
  expect(['get-part', 'read-refund', 'action-refund', 'refund-allowed', 'constructor', 'gone'].map((name) => words.toolOfModel(name))).toEqual(['“Read a part”', '“Read a refund”', '“Book a refund”', '“When a refund is allowed”', '“constructor”', '“gone”'])
})

test('a planner that could not write a plan: there is none, and nobody writes one any more', () => {
  const cut = (count: number): string => textOf(html(count))
  expect(cut(2)).toContain('|Plan|The planner writes the plan|')
  const failed = views([started, begin('offer', 'plan'), end('offer', 'failed'), finished])
  expect(textOf(html(2, { change: () => failed }))).toContain('|Plan|There is no plan.|Put it together|failed|')
})
