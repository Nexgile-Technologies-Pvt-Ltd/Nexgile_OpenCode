import { describe, expect, test } from 'bun:test'
import type { ClassifyStep } from '@nexgile/agent-spec/schema'
import { digestOfClasses } from '@nexgile/agent-spec/scores'
import type { StudioClassCase, StudioClassMeasurement } from '@nexgile/platform-client'
import { readFiles } from '../../project/check'
import { classStepsOf, differs, goneOf, isMarked, isSetForOthers, worthOf } from '../steps'
import { bandWords, classTitle } from '../words'
import { caseOf, FILES, measurementOf, STEP } from './made-up'

const model = () => readFiles(FILES).package.model
const cases = (count: number, right: (n: number) => boolean, score = '0.90'): StudioClassCase[] => Array.from({ length: count }, (_, n) => caseOf(n, 'order', right(n) ? 'order' : 'question', score))
const worth = (all: StudioClassCase[], step: ClassifyStep = STEP, results: StudioClassMeasurement | null = measurementOf({ of: digestOfClasses(STEP) })) => worthOf(step, { cases: all, results })

test('the steps that decide between classes are found on each level of a workflow', () => {
  expect(classStepsOf(model()).map(({ workflow, within, step }) => [workflow, within, step.id])).toEqual([['mailbox', 'Mailbox', 'about'], ['mailbox', 'Mailbox', 'tone']])
})

test('cases of a step that is not there any more are named', () => {
  const list = { steps: ['about', 'sort'].map((step) => ({ workflow: 'mailbox', step, cases: 3, marked: 1, measured: null })) }
  expect(goneOf(classStepsOf(model()), list).map(({ step }) => step)).toEqual(['sort'])
})

test('a mark counts as long as the step has its class, and what the model said differs or not', () => {
  expect([caseOf(1, 'order', 'question'), caseOf(2, 'gone', 'order'), caseOf(3, null, null)].map((one) => [isMarked(STEP, one), differs(one)])).toEqual([[true, true], [false, true], [false, false]])
})

describe('what the scores are worth', () => {
  test('is worked out from the cases with a mark and a result, and the others are counted apart', () => {
    const all = [...cases(3, (n) => n < 2), caseOf(9, 'gone', 'order'), { ...caseOf(10, 'order', null), said: null }, { ...caseOf(11, 'order', null), said: { class: null, score: null } }, caseOf(12, null, null)]
    expect(worth(all)).toMatchObject({ compared: [{ said: 0.9, right: true }, { said: 0.9, right: true }, { said: 0.9, right: false }], right: 2, notAsked: 1, isOfStep: true, setRight: null })
  })
  test('goes into the step from 50 cases on, and not with results of other classes', () => {
    expect(worth(cases(49, () => true)).setRight).toBeNull()
    const { setRight, isSet } = worth(cases(50, (n) => n % 5 !== 0))
    expect([setRight?.cases, setRight?.of, isSet]).toEqual([50, digestOfClasses(STEP), false])
    expect(setRight!.points.at(-1)!.right).toBeLessThan(81)
    const others = worth(cases(50, () => true), { ...STEP, question: 'Another one?' })
    expect([others.isOfStep, others.setRight, others.right]).toEqual([false, null, 50])
  })
  test('is in the step already when it was written with the same cases', () => {
    const all = cases(60, (n) => n % 4 !== 0)
    const { setRight } = worth(all)
    expect(worth(all, { ...STEP, set_right: setRight! }).isSet).toBe(true)
    expect(worth(cases(60, () => true), { ...STEP, set_right: setRight! }).isSet).toBe(false)
    expect([isSetForOthers({ ...STEP, set_right: setRight! }), isSetForOthers({ ...STEP, set_right: { ...setRight!, of: `sha256:${'0'.repeat(64)}` } }), isSetForOthers(STEP)]).toEqual([false, true, false])
  })
})

test('a class has its title, also with signs that nobody sees, and its name when it is gone', () => {
  expect([classTitle(STEP, 'order'), classTitle(STEP, 'gone')]).toEqual(['Order', 'gone'])
  const said: unknown[] = []
  bandWords(((key: string, values: object) => { said.push(values); return key }) as never, { from: 0.8, to: 0.9 })
  bandWords(((key: string, values: object) => { said.push(values); return key }) as never, { from: 0.9, to: 1 })
  expect(said).toEqual([{ from: '0.80', to: '0.89' }, { from: '0.90', to: '1.00' }])
})
