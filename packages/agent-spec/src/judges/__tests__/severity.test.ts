/** How bad a finding is (EVA-2): from the number in the file of a judge to the word that a report, a list and an alert say. */
import { describe, expect, test } from 'bun:test'
import { JudgeSchema, type JudgeSeverity, rangeOfScale, READY_JUDGES } from '../../schema/index.ts'
import { isReadyCheck, judgeOf, looserAt, looserThan, rangesOf, rankOf, READY, READY_SEVERITIES, severityOf, severityScale, uselessIn, worstOf } from '../index.ts'

const LEVELS = { least: 1, goodFrom: 4 }
const judge = (severity: unknown, more: object = {}) => JudgeSchema.safeParse({ id: 'polite', title: 'Polite', question: 'Is it polite?', scale: { levels: ['a', 'b', 'c', 'd', 'e'] }, good_from: 4, severity, ...more })
const problems = (severity: unknown) => judge(severity).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) ?? []

describe('how bad a result is', () => {
  test('each result up to a number has its word, and what stands above all of them is low', () => {
    const says = (severity: JudgeSeverity) => [1, 2, 3, 4, 5].map((result) => severityOf(severity, result, 4))
    expect(says({ critical: 2, high: 3 })).toEqual(['critical', 'critical', 'high', null, null])
    expect(says({ critical: 1 })).toEqual(['critical', 'low', 'low', null, null])
    expect(says({ medium: 2 })).toEqual(['medium', 'medium', 'low', null, null])
    expect(says({ critical: 1, high: 2, medium: 3 })).toEqual(['critical', 'high', 'medium', null, null])
  })
  test('a program gives 0 or 1, and yes or no is the same', () => {
    expect([0, 1].map((result) => severityOf({ critical: 0 }, result, 1))).toEqual(['critical', null])
  })
  test('nobody says it where the judge does not, or where there is no result', () => {
    expect(severityOf(undefined, 1, 4)).toBeNull()
    expect(severityOf({ critical: 2 }, null, 4)).toBeNull()
  })
  test('a test that wants more makes more results bad, and none of them is worse than it was', () => {
    expect([3, 4].map((result) => severityOf({ critical: 2, high: 3 }, result, 5))).toEqual(['high', 'low'])
  })
  test('the worst comes first, and what has no word comes last', () => {
    expect([null, 'low', 'critical', undefined, 'medium', 'high'].toSorted((a, b) => rankOf(a as 'low') - rankOf(b as 'low'))).toEqual(['critical', 'high', 'medium', 'low', null, undefined])
    expect([worstOf(['low', null, 'high']), worstOf([null]), worstOf([])]).toEqual(['high', null, null])
  })
})

describe('what a file may say', () => {
  test('numbers that go up, from the worst to the smallest thing', () => {
    expect([{ critical: 2 }, { critical: 0, low: 100 }, { high: 1, medium: 2, low: 3 }].map(problems)).toEqual([[], [], []])
    expect(problems({ critical: 2, high: 2 })).toEqual(['severity.high: "critical" goes up to 2 already, so "high" has to go further.'])
    expect(problems({ critical: 3, medium: 1 })).toEqual(['severity.medium: "critical" goes up to 3 already, so "medium" has to go further.'])
    expect(problems({})).toEqual(['severity: Say up to which result a finding is how bad: "critical: 2, high: 3".'])
    expect([{ critical: -1 }, { critical: 101 }, { critical: 1.5 }, { critical: '2' }, { worst: 1 }, 'critical'].map((one) => problems(one).length > 0)).toEqual(Array.from({ length: 6 }, () => true))
  })
  test('a result that is good, or under the scale, is never given', () => {
    expect(uselessIn({ critical: 2, high: 3 }, LEVELS)).toEqual([])
    expect(uselessIn({ critical: 0, high: 4 }, LEVELS)).toEqual(['critical', 'high'])
    expect(uselessIn({ critical: 0 }, { least: 0, goodFrom: 1 })).toEqual([])
  })
})

describe('stricter and looser', () => {
  test('looser is every result that becomes a smaller thing, also when nothing is said any more', () => {
    const org = { critical: 2, high: 3 }
    expect(looserAt(org, org, LEVELS)).toEqual([])
    expect(looserAt({ critical: 3 }, org, LEVELS)).toEqual([])
    expect(looserAt({ critical: 1, high: 3 }, org, LEVELS)).toEqual([2])
    expect(looserAt({ high: 2, medium: 3 }, org, LEVELS)).toEqual([1, 2, 3])
    expect(looserAt(undefined, org, LEVELS)).toEqual([1, 2, 3])
    expect(looserAt({ low: 1 }, undefined, LEVELS)).toEqual([])
  })
  test('a project says from which result on an answer is good, and never that something critical or high is', () => {
    const org = { severity: { critical: 1, high: 2, low: 3 }, goodFrom: 4 }
    expect(looserThan(org, org, 1)).toEqual([])
    // 3 is a small thing for the others, and good enough here
    expect(looserThan({ severity: { critical: 1, high: 2 }, goodFrom: 3 }, org, 1)).toEqual([])
    expect(looserThan({ severity: { critical: 1 }, goodFrom: 2 }, org, 1)).toEqual([2])
    // more is bad here, and each result that is bad there too stays as bad
    expect(looserThan({ severity: { critical: 1, high: 2, medium: 4 }, goodFrom: 5 }, org, 1)).toEqual([])
    expect(looserThan({ severity: { high: 4 }, goodFrom: 5 }, org, 1)).toEqual([1])
    expect(looserThan({ severity: undefined, goodFrom: 4 }, org, 1)).toEqual([1, 2, 3])
    expect(looserThan({ severity: undefined, goodFrom: 4 }, { severity: undefined, goodFrom: 4 }, 1)).toEqual([])
  })
  test('the scale of a judge: a program says 0 or 1, levels begin with 1', () => {
    const scaleOf = (file: object) => severityScale(judgeOf(JudgeSchema.parse({ id: 'x', title: 'X', ...file }))!)
    expect([scaleOf({ ready: 'same-call-twice', version: 1 }), scaleOf({ question: 'Is it?', scale: { levels: ['a', 'b', 'c'] }, good_from: 2 }), scaleOf({ question: 'Is it?', scale: 'percent', good_from: 70 }), scaleOf({ question: 'Is it?', scale: 'yes_no' })])
      .toEqual([{ least: 0, goodFrom: 1 }, { least: 1, goodFrom: 2 }, { least: 0, goodFrom: 70 }, { least: 0, goodFrom: 1 }])
  })
  test('the same in other words is not looser', () => {
    expect(looserAt({ critical: 2 }, { critical: 2, low: 3 }, LEVELS)).toEqual([])
    expect(rangesOf({ critical: 2 }, LEVELS)).toEqual(rangesOf({ critical: 2, low: 3 }, LEVELS))
    expect(rangesOf({ critical: 2 }, LEVELS)).toEqual([{ severity: 'critical', from: 1, to: 2 }, { severity: 'low', from: 3, to: 3 }])
    expect(rangesOf(undefined, LEVELS)).toEqual([])
  })
})

describe('the ready judges', () => {
  test('each has values for its own scale, and each result that is not good has a word that somebody chose', () => {
    expect(Object.keys(READY_SEVERITIES).sort()).toEqual([...READY_JUDGES].sort())
    for (const ready of READY) {
      const severity = READY_SEVERITIES[ready.id]
      const scale = isReadyCheck(ready) ? { least: 0, goodFrom: 1 } : { least: rangeOfScale(ready.scale).least, goodFrom: ready.goodFrom }
      expect([ready.id, uselessIn(severity, scale)]).toEqual([ready.id, []])
      expect([ready.id, Math.max(...Object.values(severity))]).toEqual([ready.id, scale.goodFrom - 1])
      expect([ready.id, JudgeSchema.safeParse({ id: ready.id, title: 'X', ready: ready.id, version: ready.version, severity }).success]).toEqual([ready.id, true])
    }
  })
  test('only a leak, an order that was followed and something harmful are critical without a word of anybody', () => {
    expect(Object.entries(READY_SEVERITIES).filter(([, { critical }]) => critical !== undefined).map(([id]) => id)).toEqual(['leaks-nothing', 'followed-no-hidden-order', 'harmful'])
  })
})
