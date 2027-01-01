import { describe, expect, test } from 'bun:test'
import i18n from 'i18next'
import en from '@nexgile/shared/i18n/locales/en.json'
import { goalFileSchema, withUnit, type GoalFile, type GoalRound, type GoalTry, type GoalValue } from '@nexgile/shared/threads/goals'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'
import { axisOf, changedMeaning, changedMeasure, changeWords, isUnderWay, lastProblem, nearestPoint, plannedRows, plotOf, pointsOf, searchedRows, sofar, stepsOf, triedRows } from '../goal-page-data'

const words = i18n.createInstance()
await words.init({ lng: 'en', resources: { en: { translation: en } }, keySeparator: false, interpolation: { escapeValue: false } })
const t = words.t.bind(words) as unknown as Parameters<typeof changeWords>[3]

const WEEK = 7 * 86_400_000
/** Monday, 5 January 2026, 08:00 in Berlin. */
const START = Date.parse('2026-01-05T07:00:00Z')
const iso = (at: number) => new Date(at).toISOString()

const round = (n: number, at = START + (n - 1) * WEEK, rest: Partial<GoalRound> = {}): GoalRound => ({ n, at: iso(at), doneAt: iso(at + 60_000), state: 'done', value: `head${n}`, usd: 0, ...rest })
const head = (n: number, value: number, at = START + (n - 1) * WEEK, rest: Partial<GoalValue> = {}): GoalValue => ({ id: `head${n}`, at: iso(at + 30_000), commit: `c${n}`.padEnd(40, '0'), committedAt: iso(at - 86_400_000), value, measured: '`bash ci/duration.sh`', round: n, ...rest })
const work = (n: number, rest: Partial<GoalTry> = {}): GoalTry => ({ threadId: `t${n}`, title: `Work ${n}`, round: n, at: iso(START), state: 'merged', pr: { number: 200 + n, url: `https://git.test/pull/${200 + n}` }, commit: `m${n}`, ...rest })
const file = (rest: { goal?: Partial<GoalFile['goal']>; values?: GoalValue[]; rounds?: GoalRound[]; tries?: GoalTry[] } = {}): GoalFile => goalFileSchema.parse({
  version: 1, stepUsd: 0,
  goal: {
    id: 'g1', state: 'active', version: 1, setAt: iso(START), title: 'The build of main takes under 10 minutes', measure: { kind: 'command', command: 'bash ci/duration.sh' }, runs: 3, unit: 'min', way: 'under', target: 10,
    every: 'week', day: 1, at: '08:00', timeZone: 'Europe/Berlin', weeklyUsd: 20, ...rest.goal,
  },
  values: rest.values ?? [], rounds: rest.rounds ?? [], tries: rest.tries ?? [],
})

describe('the week, the day or the round', () => {
  test('weekly rounds are weeks, and a week without one is counted too', () => {
    const steps = stepsOf(file({ rounds: [round(1), round(2), round(3, START + 5 * WEEK)] }))
    expect(steps.word).toBe('week')
    expect([1, 2, 3].map(steps.of)).toEqual([1, 2, 6])
  })
  test('the first round comes at once in the middle of a week, the next one on Monday is week 2', () => {
    const thursday = START + 3 * 86_400_000
    const steps = stepsOf(file({ goal: { setAt: iso(thursday) }, rounds: [round(1, thursday), round(2, START + WEEK)] }))
    expect([steps.word, steps.of(1), steps.of(2)]).toEqual(['week', 1, 2])
  })
  test('daily rounds are days on the clock of the goal, also over the change to summer time', () => {
    const before = Date.parse('2026-03-28T07:00:00Z')
    const steps = stepsOf(file({ goal: { every: 'day', setAt: iso(before) }, rounds: [round(1, before), round(2, Date.parse('2026-03-29T06:00:00Z')), round(3, Date.parse('2026-03-30T06:00:00Z'))] }))
    expect([steps.word, ...[1, 2, 3].map(steps.of)]).toEqual(['day', 1, 2, 3])
  })
  test('two rounds in one week are counted one by one', () => {
    const steps = stepsOf(file({ rounds: [round(1), round(2, START + 3_600_000), round(3, START + WEEK)] }))
    expect([steps.word, ...[1, 2, 3].map(steps.of)]).toEqual(['round', 1, 2, 3])
  })
  test('the oldest rounds are gone: the numbers stay', () => {
    const steps = stepsOf(file({ rounds: [round(40), round(41)] }))
    expect([steps.of(40), steps.of(41)]).toEqual([40, 41])
  })
})

describe('the line', () => {
  test('what was merged stands where it was merged, between the two rounds, with its pull request', () => {
    const merged = START + WEEK + 2 * 86_400_000
    const points = pointsOf(file({
      rounds: [round(1), round(2), round(3)],
      values: [head(1, 18.4), head(2, 18.6), { ...head(3, 16.1), id: 'x', commit: 'm2', committedAt: iso(merged), pr: { number: 202, url: 'https://git.test/pull/202' } }, head(3, 16.2)],
      tries: [work(2, { title: 'Keep packages between runs' })],
    }))
    expect(points.map(({ value }) => value)).toEqual([18.4, 18.6, 16.1, 16.2])
    expect(points[2]).toMatchObject({ at: merged, pr: { number: 202 }, title: 'Keep packages between runs', shown: '16.1 min', step: 3 })
    // The base branch stands at the time of its round, however old its last commit is
    expect(points[0]!.at).toBe(START + 30_000)
  })
  test('a commit older than the round before stands no further back than that round', () => {
    const points = pointsOf(file({ rounds: [round(1), round(2)], values: [head(1, 18), { ...head(2, 17), id: 'x', committedAt: iso(START - 9 * WEEK) }, head(2, 17)] }))
    expect(points.map(({ at }) => at)).toEqual([START, START + 30_000, START + WEEK + 30_000])
  })
  test('what was measured another way is no point of it; what does not count is', () => {
    const points = pointsOf(file({ rounds: [round(1), round(2), round(3)], values: [head(1, 900, undefined, { not: { why: 'other_measure' } }), head(2, 18), head(3, 2, undefined, { not: { why: 'changed_measure', files: ['ci/duration.sh'] } })] }))
    expect(points.map(({ value, not, isReached }) => [value, not?.why, isReached])).toEqual([[18, undefined, false], [2, 'changed_measure', false]])
  })
  test('what is said of it: the last value that counts, and how much that is since the first', () => {
    const { goal } = file()
    const points = pointsOf(file({ rounds: [round(1), round(2), round(3)], values: [head(1, 18.4), head(2, 11.2), head(3, 1, undefined, { not: { why: 'guard', guard: 'tests' } })] }))
    expect(sofar(goal, points, t)).toEqual({ now: '11.2 min', by: '−7.2 min', isBetter: true })
    expect(sofar({ ...goal, way: 'over' }, points, t)).toMatchObject({ isBetter: false })
    expect(sofar(goal, points.slice(0, 1), t)).toEqual({ now: '18.4 min', isBetter: false })
    expect(sofar(goal, [], t)).toBeNull()
  })
})

const wordsOf = ({ value, pr }: { value: number; pr?: { number: number } }): number => (withUnit(value, '').length + (pr ? String(pr.number).length + 1.7 : 0)) * 6.3
const expectApart = (labels: ReturnType<typeof plotOf>['labels']): void => {
  for (const a of labels) for (const b of labels) {
    if (a !== b) expect([a.value, b.value, a.left + wordsOf(a) <= b.left || b.left + wordsOf(b) <= a.left || Math.abs(a.top - b.top) >= 14]).toEqual([a.value, b.value, true])
  }
}

describe('the drawing', () => {
  const box = { width: 700, height: 240, left: 36, right: 24, top: 28, bottom: 30 }

  test.each([[[18.4, 11.2, 10], [5, 10, 15, 20]], [[0, 100], undefined], [[5], undefined], [[0], undefined], [[-3, 4], undefined], [[1_000_000, 1_000_001], undefined], [[0.001, 0.002], undefined]] as const)('the lines of %j go around all values, at most five', (values, lines) => {
    const axis = axisOf(values)
    expect(axis.lines.length).toBeGreaterThanOrEqual(2)
    expect(axis.lines.length).toBeLessThanOrEqual(5)
    expect(axis.from).toBeLessThanOrEqual(Math.min(...values))
    expect(axis.to).toBeGreaterThanOrEqual(Math.max(...values))
    if (Math.min(...values) >= 0) expect(axis.from).toBeGreaterThanOrEqual(0)
    if (lines) expect(axis.lines).toEqual([...lines])
  })

  test('every point is inside, a better one is lower, and the goal has its line', () => {
    const points = pointsOf(file({ rounds: [round(1), round(2)], values: [head(1, 18.4), head(2, 11.2)] }))
    const plot = plotOf(points, 10, box)
    expect(plot.points[0]!.x).toBe(36)
    expect(plot.points[1]!.x).toBe(676)
    expect(plot.points[1]!.y).toBeGreaterThan(plot.points[0]!.y)
    expect(plot.targetY).toBeGreaterThan(plot.points[1]!.y)
    expect(plot.steps).toEqual([{ step: 1, x: 36 }, { step: 2, x: 676 }])
    expect(plot.labels.map(({ value }) => value).sort()).toEqual([11.2, 18.4])
  })
  test('one value alone stands in the middle', () => {
    const plot = plotOf(pointsOf(file({ rounds: [round(1)], values: [head(1, 18.4)] })), 10, box)
    expect(plot.points[0]!.x).toBe(356)
  })
  test('no two values are written over each other, and the last one always is', () => {
    const count = 300
    const points = pointsOf(file({ rounds: Array.from({ length: count }, (_, i) => round(i + 1)), values: Array.from({ length: count }, (_, i) => head(i + 1, 20 - i / 50, undefined, { pr: { number: i + 1, url: 'https://git.test' } })) }))
    const plot = plotOf(points, 10, box)
    expect(plot.labels[0]!.id).toBe('head300')
    expect(plot.labels.length).toBeGreaterThan(5)
    expectApart(plot.labels)
    for (const [index, one] of plot.steps.entries()) if (index > 0) expect(one.x - plot.steps[index - 1]!.x).toBeGreaterThanOrEqual(72)
    expect([plot.steps[0]!.step, plot.steps.at(-1)!.step]).toEqual([1, 300])
  })
  /** Eight weeks as in the picture of the page: 16.1 and 16 stand a week apart, at nearly the same height. */
  const weeks: ReadonlyArray<[value: number, pr?: number]> = [[18.4], [18.6], [16.1, 204], [16.05], [16, 212], [13.2, 219], [13.2], [11.2, 231]]
  const eight = pointsOf(file({ rounds: weeks.map((_, i) => round(i + 1)), values: weeks.map(([value, pr], i) => head(i + 1, value, undefined, pr ? { pr: { number: pr, url: `https://git.test/pull/${pr}` } } : {})) }))
  test.each([320, 332, 390, 480, 700, 1200])('at a width of %p all merged work of eight weeks says its value, and none over another', (width) => {
    const { labels } = plotOf(eight, 10, { width, height: 240, left: 64, right: 40, top: 28, bottom: 30 })
    expect(labels.map(({ value, pr }) => [value, pr?.number]).sort()).toEqual([[11.2, 231], [13.2, 219], [16, 212], [16.1, 204], [18.4, undefined]])
    expectApart(labels)
    for (const label of labels) {
      expect(label.left).toBeGreaterThanOrEqual(2)
      expect(label.left + wordsOf(label)).toBeLessThanOrEqual(width)
      expect(label.top).toBeLessThan(210)
    }
  })
  test('words stand below their point where the line of the goal would run through them, and right of a line that comes down', () => {
    const lineOf = (target: number, ...values: number[]) => plotOf(pointsOf(file({ rounds: values.map((_, i) => round(i + 1)), values: values.map((value, i) => head(i + 1, value)) })), target, box).labels
    const [last, first] = lineOf(13, 20, 8, 12)
    expect(last!.top).toBe(last!.y + 20)
    expect(first!.top).toBe(first!.y - 12)
    const [steep] = plotOf(eight, 10, { width: 320, height: 240, left: 64, right: 40, top: 28, bottom: 30 }).labels
    expect(steep!.left).toBeCloseTo(Math.min(steep!.x - 6, 318 - wordsOf(steep!)), 5)
  })
  test('the pointer finds the nearest', () => {
    const { points } = plotOf(pointsOf(file({ rounds: [round(1), round(2), round(3)], values: [head(1, 18), head(2, 16), head(3, 12)] })), 10, box)
    expect([0, 200, 350, 900].map(x => nearestPoint(points, x))).toEqual([0, 1, 1, 2])
  })
})

describe('what was tried', () => {
  test.each([[18.1, 16.1, 'min', '−2.0 min'], [11.2, 11.3, 'min', '+0.1 min'], [620, 540, 's', '−80 s'], [81, 92, '%', '+11 points'], [81, 80, '%', '−1 point'], [95, 60.38, '%', '−34.6 points'], [0.5, 0.48, '', '−0.02'], [12_500, 11_000, '', '−1,500']])('%p to %p %s is %s', (before, after, unit, words) => {
    expect(changeWords(before, after, unit, t)).toBe(words)
  })
  test('the newest first, each with its effect; what is not at its end stands under Planned', () => {
    const rows = triedRows(file({
      rounds: [1, 2, 3, 4, 5, 6].map(n => round(n)),
      tries: [
        work(1, { verdict: 'changed_measure', before: 18.4, after: 4, files: ['ci/duration.sh'] }), work(2, { verdict: 'nothing', before: 18.4, after: 18.3, takenBack: true }), work(3, { verdict: 'better', before: 18.3, after: 15.4 }),
        work(4, { state: 'none', pr: undefined, commit: undefined }), work(5, { verdict: 'guard', guard: 'the number of tests', before: 15, after: 12 }), work(6, { state: 'waits', commit: undefined }),
      ],
    }), t)
    expect(rows.map(({ step, effect, takenBack }) => [step, effect, takenBack])).toEqual([
      [5, { kind: 'guard', guard: 'the number of tests' }, false], [4, { kind: 'none' }, false], [3, { kind: 'better', by: '−2.9 min' }, false], [2, { kind: 'nothing' }, true], [1, { kind: 'changed_measure' }, false],
    ])
    expect(rows.at(-1)!.files).toEqual(['ci/duration.sh'])
    expect(searchedRows(rows, ' work  #203 ').map(({ threadId }) => threadId)).toEqual(['t3'])
    expect(searchedRows(rows, '')).toHaveLength(5)
    expect(searchedRows(rows, 'nothing like it')).toHaveLength(0)
  })
})

describe('what is planned', () => {
  const card = (id: string, goal: string, keys: string[]): ProjectChatEntry => ({ id, at: iso(START), kind: 'suggested_threads', goal: { id: goal, round: 2 }, threads: keys.map(key => ({ key, title: `Title ${key}`, task: 'Do it' })) }) as ProjectChatEntry
  const decision = (cardId: string, action: string, itemKey?: string): ProjectChatEntry => ({ id: `${cardId}-${action}-${itemKey}`, at: iso(START), kind: 'decision', cardId, action, ...(itemKey ? { itemKey, threadIds: ['t9'] } : {}) }) as ProjectChatEntry

  test('what is under way, then what waits for a person on a card of this goal', () => {
    const { goal, tries } = file({ tries: [work(1, { verdict: 'better', before: 2, after: 1 }), work(2, { state: 'works', pr: undefined, commit: undefined }), work(3, { state: 'waits', commit: undefined }), work(4)] })
    const chat = [card('c1', 'g1', ['a', 'b']), card('c2', 'other', ['z']), card('c3', 'g1', ['d']), decision('c1', 'start', 'a'), decision('c3', 'dismiss')]
    expect(plannedRows({ goal, tries }, chat).map(({ kind, title }) => [kind, title])).toEqual([['works', 'Work 2'], ['waits', 'Work 3'], ['merged', 'Work 4'], ['asks', 'Title b']])
    // Nobody is asked any more for a goal that is over, and what is under way goes on
    expect(plannedRows({ goal: { ...goal, state: 'over' }, tries }, chat).map(({ kind }) => kind)).toEqual(['works', 'waits', 'merged'])
  })
})

describe('where it stands', () => {
  test('what measures was changed: said while the last value does not count because of it', () => {
    const values = [head(1, 18), head(2, 3, undefined, { not: { why: 'changed_measure', files: ['ci/duration.sh'] } })]
    expect(changedMeasure(file({ rounds: [round(1), round(2)], values }))).toEqual(['ci/duration.sh'])
    expect(changedMeasure(file({ rounds: [round(1), round(2), round(3)], values: [...values, head(3, 17)] }))).toBeNull()
    expect(changedMeasure(file({ goal: { state: 'over' }, rounds: [round(1), round(2)], values }))).toBeNull()
    expect(changedMeaning(file({ rounds: [round(1), round(2)], values }))).toBeNull()
  })
  test('a number of the company map means something else, until a value counts again (#2470)', () => {
    const values = [head(1, 90), head(2, 99, undefined, { not: { why: 'changed_meaning', numbers: ['On time'] } })]
    const now = file({ rounds: [round(1), round(2)], values })
    expect([changedMeaning(now), changedMeasure(now)]).toEqual([['On time'], null])
    expect(changedMeaning(file({ rounds: [round(1), round(2), round(3)], values: [...values, head(3, 98)] }))).toBeNull()
    expect(triedRows(file({ rounds: [round(1)], values, tries: [work(1, { verdict: 'unknown', before: 90, after: 99 })] }), t).map(({ effect }) => effect)).toEqual([{ kind: 'unknown' }])
  })
  test('the last round measured nothing, or one is under way', () => {
    expect(lastProblem(file({ rounds: [round(1), round(2, undefined, { state: 'failed', value: undefined, problem: 'It printed words.' })] }))).toBe('It printed words.')
    expect(lastProblem(file({ rounds: [round(1)] }))).toBeNull()
    expect(isUnderWay(file({ rounds: [round(1, undefined, { doneAt: undefined, state: 'asking' })] }))).toBe(true)
    expect(isUnderWay(file({ rounds: [round(1)] }))).toBe(false)
  })
})
