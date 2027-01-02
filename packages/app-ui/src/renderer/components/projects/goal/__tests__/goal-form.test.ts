import { describe, expect, test } from 'bun:test'
import { goalInputSchema, goalSchema, type GoalInput } from '@nexgile/shared/threads/goals'
import { chosenNumber, draftOf, isUnderMore, keepGoalDraft, keptGoalDraft, linesOf, newGoalDraft, newGuardDraft, nextGoalDraft, readGoalDraft, typedNumber, type GoalDraft, type GoalProblem } from '../goal-form'

const NOW = Date.parse('2026-12-31T12:00:00Z')
const draft = (rest: Partial<GoalDraft> = {}): GoalDraft => ({ ...newGoalDraft('Europe/Berlin'), title: 'The build of main takes under 10 minutes', command: 'bash ci/duration.sh', target: '10', unit: 'min', ...rest })
const read = (rest: Partial<GoalDraft> = {}) => readGoalDraft(draft(rest), NOW)
const problemsOf = (rest: Partial<GoalDraft>) => Object.fromEntries(Object.entries(read(rest).problems ?? {}).map(([field, { why }]) => [field, why]))

describe('the form becomes a goal', () => {
  test('as it is filled in at first: every Monday at 8, three measurements, 20 dollars a week', () => {
    expect(read().goal).toEqual({
      title: 'The build of main takes under 10 minutes', measure: { kind: 'command', command: 'bash ci/duration.sh' }, runs: 3, unit: 'min', way: 'under', target: 10, guards: [], measuredBy: [],
      every: 'week', day: 1, at: '08:00', timeZone: 'Europe/Berlin', weeklyUsd: 20,
    })
  })
  test('a check is measured once: the Git host says how long it took', () => {
    expect(read({ kind: 'check', check: ' build ', what: 'minutes' }).goal).toMatchObject({ measure: { kind: 'check', name: 'build', what: 'minutes' }, runs: 1 })
  })
  test('a source with its tool, what it is given and where the number stands', () => {
    expect(read({ kind: 'source', source: 'errors', tool: 'count', input: '{"project":"shop"}', path: 'data.0.value' }).goal?.measure).toEqual({ kind: 'source', source: 'errors', tool: 'count', input: '{"project":"shop"}', path: 'data.0.value' })
  })
  test('a number of the company map is asked once, over its days or over everything (#2470)', () => {
    const chosen = { kind: 'map' as const, number: 'on-time', numberTitle: 'Delivered on time', runs: 5 as const }
    expect(read(chosen).goal).toMatchObject({ measure: { kind: 'map', number: 'on-time', title: 'Delivered on time', days: 7 }, runs: 1 })
    expect(read({ ...chosen, days: null }).goal).toMatchObject({ measure: { days: null } })
    expect(read({ guards: [{ ...newGuardDraft([]), name: 'On time', ...chosen, days: 1 }] as never }).goal?.guards).toMatchObject([{ name: 'On time', measure: { kind: 'map', number: 'on-time', days: 1 } }])
  })
  test('the number that is chosen brings its unit and its days, and takes away nothing that was typed (#2470)', () => {
    const [onTime, turnover, orders] = [{ id: 'on-time', title: 'On time', unit: '%', noDays: null }, { id: 'turnover', title: 'Turnover', unit: 'EUR', noDays: null }, { id: 'orders', title: 'Orders', unit: null, noDays: 'It has no day.' }]
    const empty = newGoalDraft('UTC')
    expect(chosenNumber(empty, onTime)).toEqual({ number: 'on-time', numberTitle: 'On time', unit: '%' })
    const first = { ...empty, ...chosenNumber(empty, onTime) }
    expect(chosenNumber(first, turnover, onTime)).toMatchObject({ unit: 'EUR' })
    expect(chosenNumber({ ...first, unit: 'per cent' }, turnover, onTime)).not.toHaveProperty('unit')
    expect(chosenNumber(first, orders, onTime)).toEqual({ number: 'orders', numberTitle: 'Orders', days: null, unit: '' })
    expect(chosenNumber({ ...first, days: 30 }, turnover, onTime)).not.toHaveProperty('days')
    // a unit that is longer than a goal can have is no unit of it, and what must not get worse has none
    expect(chosenNumber(empty, { ...onTime, unit: 'deliveries of each working day' })).not.toHaveProperty('unit')
    expect(chosenNumber(newGuardDraft([]), onTime)).toEqual({ number: 'on-time', numberTitle: 'On time' })
  })
  test('what must not get worse, and the files that measure it', () => {
    const guards = [{ ...newGuardDraft([]), name: 'The number of tests', command: 'bash ci/count.sh', from: '1,200' }, { ...newGuardDraft([]), key: 2, name: 'Size', kind: 'check' as const, check: 'size', what: 'number' as const, way: 'not_above' as const }]
    expect(read({ guards, measuredBy: ' ci/** \n\nMakefile\nci/**' }).goal).toMatchObject({
      guards: [{ name: 'The number of tests', measure: { kind: 'command', command: 'bash ci/count.sh' }, way: 'not_below', from: 1200 }, { name: 'Size', measure: { kind: 'check', name: 'size', what: 'number' }, way: 'not_above' }],
      measuredBy: ['ci/**', 'Makefile'],
    })
  })
  test('a goal goes into the form and comes out the same', () => {
    const input: GoalInput = {
      title: '<b>Größe</b> 🎉 مرحبا', measure: { kind: 'source', source: 's', tool: 't', input: '{"a":1}', path: 'x' }, runs: 5, unit: '%', way: 'over', target: -0.5, until: '2027-03-31',
      guards: [{ name: 'n', measure: { kind: 'command', command: 'make count' }, way: 'not_above', from: 0 }], measuredBy: ['ci/**'], every: 'day', day: 3, at: '23:59', timeZone: 'Asia/Kolkata', weeklyUsd: 12.5,
    }
    const goal = goalSchema.parse({ ...goalInputSchema.parse(input), id: 'g', state: 'active', setAt: '2026-12-01T00:00:00Z', version: 1 })
    expect(goalInputSchema.parse(readGoalDraft(draftOf(goal), NOW).goal)).toEqual(goalInputSchema.parse(input))
  })
  test('the next goal after one that is over has its words, and no last day that is gone', () => {
    const goal = goalSchema.parse({ ...goalInputSchema.parse(read({ until: '2027-03-31' }).goal), id: 'g', state: 'over', setAt: '2026-12-01T00:00:00Z', version: 4 })
    expect(nextGoalDraft(goal, NOW).until).toBe('2027-03-31')
    expect(nextGoalDraft(goal, Date.parse('2027-04-02T00:00:00Z')).until).toBe('')
    expect(nextGoalDraft(goal, NOW).title).toBe(goal.title)
  })
})

describe('what is wrong is said at its field', () => {
  test.each([
    [{ title: ' ', command: '', target: '', weeklyUsd: '' }, { title: 'missing', command: 'missing', target: 'missing', weeklyUsd: 'missing' }],
    [{ title: 'x'.repeat(201), command: 'x'.repeat(2001), unit: 'x'.repeat(21) }, { title: 'long', command: 'long', unit: 'long' }],
    [{ target: 'ten' }, { target: 'number' }], [{ target: '1.2.3' }, { target: 'number' }], [{ target: 'Infinity' }, { target: 'number' }], [{ target: '1e999' }, { target: 'number' }],
    [{ weeklyUsd: 'much' }, { weeklyUsd: 'dollars' }], [{ weeklyUsd: '1.500' }, { weeklyUsd: 'twoWays' }], [{ weeklyUsd: '0' }, { weeklyUsd: 'least' }], [{ weeklyUsd: '-5' }, { weeklyUsd: 'least' }], [{ weeklyUsd: '10,001' }, { weeklyUsd: 'most' }],
    [{ until: '2026-12-30' }, { until: 'past' }], [{ until: '2027-02-31' }, { until: 'date' }], [{ until: 'soon' }, { until: 'date' }],
    [{ at: '' }, { at: 'time' }], [{ at: '24:00' }, { at: 'time' }], [{ timeZone: 'Mars/Base' }, { timeZone: 'zone' }],
    [{ kind: 'map' }, { number: 'missing' }], [{ kind: 'check' }, { check: 'missing' }], [{ kind: 'source' }, { source: 'missing', tool: 'missing' }], [{ kind: 'source', source: 's', tool: 't', input: '[1]' }, { input: 'json' }], [{ kind: 'source', source: 's', tool: 't', input: '{' }, { input: 'json' }],
    [{ measuredBy: Array.from({ length: 21 }, (_, i) => `f${i}`).join('\n') }, { measuredBy: 'many' }], [{ measuredBy: 'x'.repeat(301) }, { measuredBy: 'long' }],
    [{ target: '2.000', guards: [{ ...newGuardDraft([]), name: 'Errors', command: 'bun test', from: '1.500' }] }, { target: 'twoWays', 'guards.0.from': 'twoWays' }],
    [{ guards: [{ ...newGuardDraft([]), from: 'many' }] }, { 'guards.0.name': 'missing', 'guards.0.command': 'missing', 'guards.0.from': 'number' }],
  ] as Array<[Partial<GoalDraft>, Record<string, GoalProblem>]>)('%j', (rest, problems) => {
    expect(problemsOf(rest)).toEqual(problems)
  })
  test('today is still a day for it, on the clock of the goal', () => {
    // In Berlin it is 2027 already
    expect(readGoalDraft(draft({ until: '2026-12-31' }), Date.parse('2026-12-31T22:30:00Z')).problems).toBeNull()
    expect(readGoalDraft(draft({ until: '2026-12-31' }), Date.parse('2026-12-31T23:30:00Z')).problems).toEqual({ until: { why: 'past' } })
  })
  test('two of the fields stand under More', () => {
    expect(['measuredBy', 'timeZone', 'title', 'guards.0.name'].map(isUnderMore)).toEqual([true, true, false, false])
  })
})

test.each([['10', 10], ['10.5', 10.5], ['10,5', 10.5], ['1,000', 1000], ['-1,500', -1500], ['1.000', NaN], ['1.1250', 1.125], ['1.234,5', 1234.5], ['12,345.5', 12_345.5], ['-3', -3], ['−3', -3], ['.5', 0.5], [' 7 ', 7], ['', NaN], ['1 0', NaN], ['0x10', NaN], ['1e3', NaN]])('%j is %p', (text, number) => {
  expect(typedNumber(text)).toBe(number)
})
test('lines', () => expect(linesOf('a\n\n b \na')).toEqual(['a', 'b']))

describe('what was typed waits in the tab', () => {
  const storage = () => {
    const kept = new Map<string, string>()
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value) }, removeItem: (key: string) => { kept.delete(key) } }
  }
  test('for its workstream only, until it is saved', () => {
    const own = storage()
    const kept = { draft: draft({ guards: [newGuardDraft([])] }), version: 3 }
    keepGoalDraft('w', 'p', kept, () => own)
    expect(keptGoalDraft('w', 'p', () => own)).toEqual(kept)
    expect(keptGoalDraft('w', 'other', () => own)).toBeNull()
    keepGoalDraft('w', 'p', null, () => own)
    expect(keptGoalDraft('w', 'p', () => own)).toBeNull()
  })
  test('what an app of before #2470 kept is still there', () => {
    const own = storage()
    const old = ({ number: _n, numberTitle: _t, days: _d, ...rest }: Record<string, unknown>) => rest
    const typed = draft({ guards: [newGuardDraft([])] })
    own.setItem('nexgile:goal-typed:w:p', JSON.stringify({ draft: { ...old({ ...typed }), guards: typed.guards.map(guard => old({ ...guard })) }, version: 2 }))
    expect(keptGoalDraft('w', 'p', () => own)).toEqual({ draft: typed, version: 2 })
  })
  test.each(['{', 'null', '[]', '{"draft":{}}', '{"draft":{"title":1}}', JSON.stringify({ draft: { ...draft(), guards: [{}] }, version: 1 }), JSON.stringify({ draft: { ...draft(), runs: 2 }, version: 1 })])('what cannot be read is nothing: %s', text => {
    const own = storage()
    own.setItem('nexgile:goal-typed:w:p', text)
    expect(keptGoalDraft('w', 'p', () => own)).toBeNull()
  })
  test('a browser that keeps nothing breaks nothing', () => {
    const none = () => { throw new Error('no storage') }
    expect(() => keepGoalDraft('w', 'p', { draft: draft(), version: null }, none)).not.toThrow()
    expect(keptGoalDraft('w', 'p', none)).toBeNull()
  })
})
