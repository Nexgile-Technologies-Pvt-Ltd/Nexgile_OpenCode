/** What stands on each step of the picture of a run, in both languages, and the picture of a run whose release was deleted. */
import { describe, expect, test } from 'bun:test'
import { RunOnPicture } from '@nexgile/agent-picture'
import { type Language, textsOf } from '../../../i18n/all.ts'
import { timesIn } from '../../times.ts'
import { Words } from '../../words.ts'
import { pictureOfRun } from '../picture-of-run.ts'
import { runSoFar } from '../run-times.ts'
import { slowStep } from '../StepsOnPicture.tsx'
import { inShort, lineOf } from '../words.ts'
import { NAMES, picture, record, type Told, toCompare, type ToldRun } from './told.ts'

const wordsIn = (language: Language, names = NAMES) => new Words(textsOf(language), names, timesIn(language, 'UTC', '2026-12-04T09:00:00Z', '2026-12-04T09:00:00Z'))
const STEPS = [
  { id: 'read', title: 'Read the letter', kind: 'agent' },
  { id: 'lines', title: 'For each line', kind: 'each', steps: [{ id: 'check', title: 'Check', kind: 'read' }] },
  { id: 'allowed', title: 'Allowed or not', kind: 'choose', branches: [{ id: 'yes', title: 'Yes, pay', when: 'x', steps: [{ id: 'book', title: 'Book', kind: 'action' }] }], otherwise: { steps: [{ id: 'tell', title: 'Tell them', kind: 'action' }] } },
]
const REFUND = picture(STEPS)

const linesOf = (language: Language, told: ToldRun): Record<string, string> => {
  const { on } = toCompare(REFUND, told)
  return Object.fromEntries(REFUND.steps.map((step) => [step.id, lineOf(wordsIn(language), on, step, on.standing(step))]))
}

describe('the line on a step', () => {
  const told: ToldRun = {
    steps: [
      { key: 'read', kind: 'agent', output: { amount: '480.00', note: 'x'.repeat(5), more: 1 } },
      { key: 'lines', kind: 'each', inside: [{ key: 'check/1', kind: 'read' }, { key: 'check/2', kind: 'read', result: 'failed', output: null, problem: { code: 'timeout', message: '' } }] },
      { key: 'allowed', kind: 'choose', inside: [{ key: 'tell', kind: 'action', failed: ['timeout', 'timeout'] }] },
    ],
  }
  test('says what came out, how many rounds there were, which way it went and how often it was tried', () => {
    expect(linesOf('en', told)).toEqual({ read: 'amount: 480.00 · note: xxxxx', lines: '2 rounds, 1 failed', check: 'Done 2 times, 1 failed', allowed: 'Otherwise', book: 'Not reached', tell: '3 tries' })
    expect(linesOf('de', told)).toEqual({ read: 'amount: 480.00 · note: xxxxx', lines: '2 Runden, 1 fehlgeschlagen', check: '2-mal ausgeführt, 1 fehlgeschlagen', allowed: 'Sonst', book: 'Nicht erreicht', tell: '3 Versuche' })
  })

  const readAs = (more: Partial<Told>, run: Partial<ToldRun> = {}) => linesOf('en', { steps: [{ key: 'read', kind: 'agent', ...more }], ...run }).read
  test('says why it failed, in words that are known, or as the system said it', () => {
    expect(readAs({ result: 'failed', output: null, problem: { code: 'server_error', message: 'HTTP 503' } })).toBe('The system answered with an error of its own.')
    expect(readAs({ result: 'failed', output: null, problem: { code: 'made_up', message: 'The gate is closed.' } })).toBe('The gate is closed.')
    expect(readAs({ result: 'failed', output: null, problem: { code: 'made_up', message: '' } })).toBe('It failed (made_up).')
  })
  test('says whom it waits for', () => expect(readAs({ asks: 'finance-lead', isOpen: true }, { end: null })).toBe('Waits for “finance lead”'))
  test('says nothing of values that are hidden', () => expect(readAs({ output: { amount: '480.00' } }, { values: 'hidden' })).toBe('Done'))
  test('says of what a repeat has taken over that it did so, also in a loop, and which way it went', () => {
    const repeated: ToldRun = { taken: [{ key: 'read', kind: 'agent' }, { key: 'lines', kind: 'each' }, { key: 'allowed', kind: 'choose' }, { key: 'tell', kind: 'action' }], steps: [] }
    expect(linesOf('en', repeated)).toEqual({ read: 'Taken over', lines: 'Taken over', check: 'Taken over', allowed: 'Otherwise', book: 'Not reached', tell: 'Taken over' })
    expect(linesOf('de', repeated).check).toBe('Übernommen')
  })
  test('says that events are missing here', () => {
    const events = record({ steps: [{ key: 'read', kind: 'agent' }] }).filter(({ number }) => number !== 3).map((view) => view)
    const run = runSoFar([events[0]!, { ...events[1]!, number: 3 }, ...events.slice(2).map((view) => ({ ...view, number: view.number + 1 }))], NAMES)
    const on = new RunOnPicture(REFUND, run.times, null)
    expect(lineOf(wordsIn('en'), on, REFUND.steps[0]!, on.standing(REFUND.steps[0]!))).toBe('Events are missing here')
  })
})

test('a value in short has two of its fields', () => {
  expect(inShort(wordsIn('en'), { a: 1, b: { c: 'x' }, d: 3 })).toBe('a: 1 · b.c: x')
  expect(inShort(wordsIn('en'), 'only this')).toBe('only this')
  expect(inShort(wordsIn('en'), {})).toBe('')
})

describe('the step in which the time went by', () => {
  const slow = (steps: Told[]) => slowStep(toCompare(REFUND, { steps }).on, REFUND)
  const key = (id: string) => REFUND.steps.find((step) => step.id === id)!.key
  test('is the one with more than half of it', () => expect(slow([{ key: 'read', kind: 'agent', ms: 1_100 }, { key: 'book', kind: 'action', ms: 9_000 }])).toBe(key('book')))
  test('is none when none stands out, when all was quick, or when it was the only one', () => {
    expect(slow([{ key: 'read', kind: 'agent', ms: 5_000 }, { key: 'book', kind: 'action', ms: 5_000 }])).toBeNull()
    expect(slow([{ key: 'read', kind: 'agent', ms: 10 }, { key: 'book', kind: 'action', ms: 900 }])).toBeNull()
    expect(slow([{ key: 'read', kind: 'agent', ms: 9_000 }])).toBeNull()
  })
  test('is none that waited for a person', () => expect(slow([{ key: 'read', kind: 'agent', ms: 300 }, { key: 'book', kind: 'action', asks: 'finance' }, { key: 'tell', kind: 'action', ms: 200 }])).toBeNull())
})

describe('a run whose release was deleted', () => {
  test('has the picture of what its record says: the steps in their order, those of a loop inside of it', () => {
    const told = record({ steps: [{ key: 'read', kind: 'agent' }, { key: 'lines', kind: 'each', inside: [{ key: 'check/1', kind: 'read' }, { key: 'check/2', kind: 'read' }] }, { key: 'book', kind: 'action', isOpen: true }], end: null })
    const run = runSoFar(told, NAMES)
    const drawn = pictureOfRun(null, 'refund', run.index, wordsIn('en'))
    expect(drawn.steps.map(({ id, kind, lanes }) => [id, kind, lanes.flatMap(({ steps }) => steps.map((step) => step.id))])).toEqual([['read', 'agent', []], ['lines', 'each', ['check']], ['check', 'read', []], ['book', 'action', []]])
    expect(drawn.title).toBe('Refund a customer')
    const on = new RunOnPicture(drawn, run.times, null)
    expect(on.elsewhere).toEqual([])
    expect(drawn.steps.map((step) => on.standing(step).state)).toEqual(['done', 'done', 'done', 'open'])
  })
  test('and with its release it has that one', () => expect(pictureOfRun({ id: 'refund', title: 'Refund', steps: STEPS }, 'refund', runSoFar(record({ steps: [] }), NAMES).index, wordsIn('en')).steps.map(({ id }) => id)).toEqual(REFUND.steps.map(({ id }) => id)))
})
