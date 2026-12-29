/** What the story of a run says about the steps that work with scores (FLW-6). */
import { expect, test } from 'bun:test'
import type { Json } from '@nexgile/agent-runtime/contracts'
import type { Language } from '../../i18n/index.ts'
import { textsOf } from '../../i18n/all.ts'
import { scoredFacts } from '../scored.ts'
import { NO_NAMES, type RunNames } from '../types.ts'
import { timesIn } from '../times.ts'
import { Words } from '../words.ts'

const NAMES: RunNames = {
  ...NO_NAMES,
  steps: {
    about: { title: 'What is it about?', kind: 'classify', parent: null, classes: { order: 'Order', question: 'A question' } }, before: { title: 'Without titles', kind: 'classify', parent: null },
    first: { title: 'Which first?', kind: 'rank', parent: null }, write: { title: 'Write it', kind: 'improve', parent: null }, read: { title: 'Read', kind: 'read', parent: null }, offer: { title: 'Work it out', kind: 'plan', parent: null },
  },
}
/** Each fact as one line, as a person reads it. */
function said(step: string, output: Json, language: Language = 'en'): string[] | null {
  const words = new Words(textsOf(language), NAMES, timesIn(language, 'UTC', '2026-12-28T09:00:00Z', '2026-12-28T09:00:00Z'))
  return scoredFacts(step, output, words)?.map(({ label, values, more }) => `${label}: ${values.map(({ name, value }) => (name === '' ? value : `${name}: ${value}`)).join(' · ')}${more ? ` ${more}` : ''}`) ?? null
}
const ABOUT = { class: 'order', score: '0.93', scores: [{ class: 'order', score: '0.93' }, { class: 'question', score: '0.05' }, { class: 'gone', score: '0.02' }], reason: 'It asks for 200 pieces.' }

test('each class with its title and its score, and what the model said before the scores were set right', () => {
  expect(said('about', ABOUT)).toEqual(['How sure: Order: 0.93 · A question: 0.05 · gone: 0.02', 'Reason: It asks for 200 pieces.'])
  expect(said('about/2', { ...ABOUT, said: '0.99' }, 'de')).toEqual(['Wie sicher: Order: 0,93 · A question: 0,05 · gone: 0,02', 'Bevor die Punktzahlen richtiggestellt wurden: 0,99', 'Begründung: It asks for 200 pieces.'])
  expect(said('before', ABOUT)![0]).toBe('How sure: order: 0.93 · question: 0.05 · gone: 0.02')
})

test('a list in its order, the first eight of it, and one without entries', () => {
  const entries = Array.from({ length: 11 }, (_, n) => ({ place: n + 1, entry: { id: `A-${n}`, text: n === 0 ? 'x'.repeat(400) : 'Short' }, score: `0.${90 - n}`, reason: 'Why.', before: 1 }))
  const [line, ...others] = said('first', { best: entries[0]!.entry, entries })!
  expect(others).toEqual([])
  expect(line).toStartWith('In this order: 1: A-0 · xxx')
  expect(line).toContain('x… (0.9) · 2: A-1 · Short (0.89)')
  expect(line).toEndWith('8: A-7 · Short (0.83) and 3 more')
  expect(line!.length).toBeLessThan(400)
  expect(said('first', { entries: [{ place: 1, entry: 'A text', score: '1', reason: '', before: 1 }] })).toEqual(['In this order: 1: A text (1)'])
  expect(said('first', { entries: [] }, 'de')).toEqual(['Ergebnis: Die Liste ist leer.'])
})

test('the best answer, its score, and why there was no other round', () => {
  expect(said('write', { best: { text: 'Dear customer' }, score: '4.6', most: '5', stopped: 'good', answers: [] })).toEqual(['The best answer: text: Dear customer', 'Its score: 4.6 of 5', 'Why it stopped: This answer is good enough.'])
  // a rule scored it, which names no highest score
  expect(said('write', { best: 'Dear customer', score: '-12', stopped: 'budget', answers: [] })).toEqual(['The best answer: Dear customer', 'Its score: -12', 'Why it stopped: The budget is not enough for one more round. None was good enough.'])
  const whys = ['good', 'most', 'no_gain', 'budget'].map((stopped) => said('write', { best: 'a', score: '1', stopped }, 'de')!.at(-1))
  expect(new Set(whys).size).toBe(4)
  // a Runtime that is newer than the page
  expect(said('write', { best: 'a', score: '1', stopped: 'constructor' })).toEqual(['The best answer: a', 'Its score: 1'])
})

test('what came of a plan: the result, what is missing, each job with its workers, and why nobody planned any more', () => {
  const output = { result: { total: '12.50' }, complete: false, missing: ['The price of P-7'], stopped: 'time', rounds: 2, jobs: [{ id: 'prices', title: 'Prices', state: 'partly', workers: 4 }, { id: 'days', title: 'Days', state: 'done', workers: 1 }, { id: 'sums', title: 'Sums', state: 'newer', workers: 0 }] }
  expect(said('offer', output)).toEqual([
    'Result: total: 12.50', 'Everything is there: no', 'Missing: The price of P-7', 'Jobs: Prices: done in part, 4 workers · Days: done, 1 worker · Sums: newer, 0 workers', 'Why it stopped: The time for the work was over.',
  ])
  expect(said('offer', { ...output, complete: true, missing: [], jobs: [], stopped: 'enough' }, 'de')).toEqual(['Ergebnis: total: 12.50', 'Alles ist da: ja', 'Warum Schluss war: Der Planer sagt, dass nichts mehr zu tun ist.'])
  // a Runtime that is newer than the page
  expect(said('offer', { ...output, stopped: 'constructor' })).toHaveLength(4)
  expect(said('offer', { total: 1 })).toBeNull()
})

test('another kind of step, a step that nobody knows and an output that is not all there stay as they are', () => {
  for (const [step, output] of [['read', ABOUT], ['gone', ABOUT], ['about', null], ['about', 'order'], ['about', { class: 'order' }], ['first', { best: 1 }], ['write', { score: '1' }]] as const) expect(said(step, output)).toBeNull()
})
