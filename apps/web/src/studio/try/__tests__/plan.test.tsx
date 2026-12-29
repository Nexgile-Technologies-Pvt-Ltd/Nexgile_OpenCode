/** The plan of a step that plans its own work (FLW-7), on its card, in its side page and in the view of a try. */
import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import type { TryPlan, TryStep } from '@nexgile/agent-spec/studio-link'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { lastScoresOf, scoresOf } from '../../classes/last-scores'
import { linesOf, linesOnCard, madeWords, PlanBox, planLine, PlanOnCard } from '../Plan'
import { AT, step } from './made-up'

setupI18n()
const { t } = i18n
type Job = TryPlan['jobs'][number]
const job = (id: string, state: Job['state'], workers: number, title = id): Job => ({ id, title, state, workers })
const JOBS = [job('prices', 'done', 3, 'Prices of 40 lines'), job('days', 'done', 2, 'Delivery days of 2 plants'), job('discount', 'works', 1, 'Rules for the discount')]
const plan = (more: Partial<TryPlan> = {}): TryPlan => ({ version: 2, madeAt: AT, changed: 1, why: 'The customer asked for a discount too.', isOver: false, jobs: JOBS, more: 0, ...more })
const planned = (more: Partial<TryPlan> = {}, state: TryStep['state'] = 'running'): TryStep => step({ key: 'work-out', kind: 'plan', state, plan: plan(more) })
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const words = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
const MOST = { workers: 'at most 8 workers', money: 'at most 2 USD' }
const card = (one: TryStep | null, goal = 'Work out the offer.') => html(<PlanOnCard step={one} most={MOST} goal={goal} what="What it does" />)

test('the end of the step stands below its parts: it waits, somebody puts together, and it is done', () => {
  const last = (more: Partial<TryPlan>, state: TryStep['state']) => linesOf(t, plan(more), state).at(-1)
  expect(last({}, 'running')).toEqual({ key: '', title: 'Put it together', state: 'waits', workers: 0 })
  expect(last({}, 'waiting')!.state).toBe('waits')
  expect(last({ isOver: true }, 'running')!.state).toBe('works')
  expect(last({ isOver: true }, 'done')!.state).toBe('done')
  expect(last({ isOver: true }, 'failed')!.state).toBe('failed')
  expect(last({}, 'canceled')!.state).toBe('stopped')
})

test('when it was made and how often it was changed: the day stands there when it was another one', () => {
  const at = Date.parse(AT)
  expect(madeWords(t, plan(), { now: at })).toMatch(/^made \d{1,2}:\d{2}(\s[AP]M)? · changed once$/)
  expect(madeWords(t, plan({ changed: 0 }), { now: at })).toMatch(/^made \d{1,2}:\d{2}(\s[AP]M)?$/)
  expect(madeWords(t, plan({ changed: 3 }), { now: at + 3 * 86_400_000 })).toMatch(/^made .*2027.* · changed 3 times$/)
  // a card has room for the day only
  expect(madeWords(t, plan(), { isShort: true, now: at + 3 * 86_400_000 })).toMatch(/^made (\w{3} \d{1,2}|\d{1,2} \w{3}) · changed once$/)
  expect(madeWords(t, plan(), { isShort: true, now: at + 700 * 86_400_000 })).toMatch(/^made .*20\d\d · changed once$/)
})

test('the closed card of the step says it in one line, and counts no workers of parts that were not sent', () => {
  expect(planLine(t, plan())).toBe('3 parts · 6 workers · changed once')
  expect(planLine(t, plan({ jobs: [job('one', 'done', 1)], changed: 0 }))).toBe('1 part · 1 worker')
  expect(planLine(t, plan({ more: 12, changed: 0 }))).toBe('15 parts')
})

test('the card has the limits, the parts with their workers, and says that this comes from the newest try', () => {
  const said = words(card(planned()))
  expect(said).toStartWith('What it does at most 8 workers at most 2 USD In the newest try: Plan made ')
  expect(said).toEndWith('Prices of 40 lines done, 3 workers Delivery days of 2 plants done, 2 workers Rules for the discount at work, 1 worker Put it together waits')
  // a card is a button: nothing in it may be a list, a heading or something to press
  expect(card(planned())).not.toMatch(/<(?!\/?(span|svg|path|polyline)\b)/)
})

test('without a try the card says what has to come out', () => {
  expect(words(card(null))).toBe('What it does at most 8 workers at most 2 USD Plan made when the step begins Work out the offer.')
  expect(words(card(step({ key: 'work-out', kind: 'plan' })))).toContain('Work out the offer.')
})

test('of many parts the card has those that somebody works on or that went wrong first, in the order of the plan', () => {
  const jobs = [job('a', 'done', 1), job('b', 'done', 1), job('c', 'failed', 2), job('d', 'waits', 0), job('e', 'works', 1)]
  const { shown, more } = linesOnCard(linesOf(t, plan({ jobs }), 'running'))
  expect(shown.map(({ key }) => key)).toEqual(['a', 'c', 'e'])
  expect(more).toBe(3)
  expect(words(card(planned({ jobs })))).toEndWith('c failed e at work, 1 worker and 3 more')
  expect(linesOnCard(linesOf(t, plan(), 'running')).more).toBe(0)
})

test('the whole plan has a word for each state, the reason of the planner, and what its workers may do', () => {
  const jobs = (['waits', 'works', 'done', 'partly', 'failed', 'stopped', 'out'] as const).map((state, at) => job(state, state, at))
  const markup = html(<PlanBox step={planned({ jobs, more: 2 })} />)
  const said = words(markup)
  expect(said).toContain('changed once The customer asked for a discount too.')
  expect(said).toContain('waits waits works at work · 1 worker done done · 2 workers partly partly done · 3 workers failed failed · 4 workers stopped stopped · 5 workers out taken out · 6 workers Put it together waits and 2 more')
  expect(said).toEndWith('The plan is in the record. Workers may only use the tools of this step.')
  expect(markup).toContain('data-plan="2"')
  expect(html(<PlanBox step={step({ key: 'a', kind: 'plan' })} />)).toBe('')
})

test('of a try the step of the flow shows its newest plan, and not when it is a step of another kind now', () => {
  const last = lastScoresOf({ tryId: 'one', startedAt: AT, steps: [planned(), step({ key: 'other', kind: 'plan' }), planned({}, 'skipped')] })
  expect([...last.steps.keys()]).toEqual(['work-out'])
  expect(scoresOf({ id: 'work-out', known: 'plan', value: {} }, last)?.plan?.version).toBe(2)
  expect(scoresOf({ id: 'work-out', known: 'agent', value: {} }, last)).toBeNull()
})
