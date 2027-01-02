/** The day on which another model began to answer for an agent, or for its judges (docs/agents/quality.md#when-the-model-changes-by-itself). */
import { describe, expect, test } from 'bun:test'
import type { ModelChoice } from '../../models/index.ts'
import type { ModelVersionRow } from '../../store/index.ts'
import { changesAround, type ModelChange, rolesAround } from '../model-changes.ts'
import { type DayOfAgent, type QualityWarning, warningsOf, weekOf } from '../numbers.ts'

const at = (day: string): Date => new Date(`2027-01-${day}:00Z`)
const choice = (model: string, more: object = {}): ModelChoice => ({ connection: 'own', model, thinking: 'off', ...more }) as ModelChoice
const version = (model: string, name: string, first: string, connection = 'own'): ModelVersionRow => ({ connection, model, version: name, firstAt: at(first), lastAt: at(first) })

describe('the changes around an agent', () => {
  const models = { main: choice('large', { next: [{ connection: 'own', model: 'second', when: ['away'] }] }), small: choice('tiny'), judge: choice('strict'), twin: choice('large') }
  const versions = [
    version('large', 'large-1', '02T10:00'), version('large', 'large-2', '09T23:30'), version('second', 'second-1', '02T10:00'), version('second', 'second-2', '05T10:00'), version('tiny', 'tiny-1', '02T10:00'), version('tiny', 'tiny-2', '04T10:00'),
    version('strict', 'strict-1', '02T10:00'), version('strict', 'strict-2', '07T10:00'), version('large', 'large-9', '08T10:00', 'another'),
  ]
  const around = (roles: { works: string | null; judge: string[] }, timeZone = 'UTC') => changesAround({ versions, models, roles, timeZone }).map(({ day, model, version, before, judges }) => [day, model, version, before, judges])

  test('are those of its own model, of the one that steps in for it, and of the one that judges, the oldest first and by the clock of the area', () => {
    expect(around({ works: 'main', judge: ['judge'] })).toEqual([['2027-01-05', 'second', 'second-2', 'second-1', false], ['2027-01-07', 'strict', 'strict-2', 'strict-1', true], ['2027-01-09', 'large', 'large-2', 'large-1', false]])
    expect(around({ works: 'small', judge: [] })).toEqual([['2027-01-04', 'tiny', 'tiny-2', 'tiny-1', false]])
    expect(around({ works: 'main', judge: [] }, 'Europe/Berlin').at(-1)![0]).toBe('2027-01-10')
  })
  test('a model that works and judges stands there once, and a role without a model says nothing', () => {
    expect(around({ works: 'main', judge: ['twin'] }).filter(([, model]) => model === 'large')).toEqual([['2027-01-09', 'large', 'large-2', 'large-1', false]])
    expect(around({ works: 'nobody', judge: ['nobody'] })).toEqual([])
    expect(around({ works: null, judge: [] })).toEqual([])
  })
  test('the roles are those of the agent and of its judges that ask a model', () => {
    const pkg = { agents: { clerk: { model: 'main' } }, judges: { polite: { id: 'polite', title: 'Polite', question: 'Is it polite?', model: 'small', scale: 'yes_no' } } } as never
    expect(rolesAround(pkg, 'clerk', [{ judge: 'gone' }])).toEqual({ works: 'main', judge: [] })
    expect(rolesAround(pkg, 'nobody', [])).toEqual({ works: null, judge: [] })
    // the ready ones share the role of the judges, and one that is a program asks nobody
    expect(rolesAround(pkg, 'clerk', [{ ready: 'answers-question', version: 1 }, { ready: 'tone', version: 1 }, { judge: 'polite' }]).judge).toEqual(['judge', 'small'])
  })
})

describe('the work became worse since then', () => {
  const day = (number: number): string => new Date(Date.UTC(2027, 0, 1 + number)).toISOString().slice(0, 10)
  const dayWith = (number: number, scores: number[], version = '1.0.0'): DayOfAgent => ({
    day: day(number), version, judged: scores.length, sum: scores.reduce((sum, one) => sum + one, 0), squares: scores.reduce((sum, one) => sum + one * one, 0), waits: 0, installedAt: null,
  })
  const [good, bad] = [[5, 4, 5, 4, 5], [2, 3, 2, 3, 2]]
  const change = (number: number, more: Partial<ModelChange> = {}): ModelChange => ({ at: at('01T10:00'), day: day(number), model: 'large', version: 'large-2', before: 'large-1', judges: false, ...more })
  const week = Array.from({ length: 7 }, (_, number) => dayWith(number, good))
  const fell = (rows: DayOfAgent[], changes: ModelChange[]) => warningsOf(rows, { changes }) as Array<Extract<QualityWarning, { why: 'fell' }>>

  test('with the same release: it is told within two days, with both names, and the day itself says nothing', () => {
    const rows = [...week, dayWith(7, [1, 1, 5]), dayWith(8, bad), dayWith(9, bad)]
    expect(fell(rows, [change(7)])).toEqual([{ why: 'fell', day: day(9), version: '1.0.0', since: day(7), judged: 10, average: 2.4, before: 4.6, beforeVersion: '1.0.0', model: { model: 'large', version: 'large-2', before: 'large-1', judges: false } }])
    expect(fell(rows, [])).toEqual([])
    expect(fell(rows.slice(0, 8), [change(7)])).toEqual([])
    expect(weekOf(rows, ({ judged }) => judged, day(10), fell(rows, [change(7)])).change).toEqual({ by: -2.2, since: day(7) })
  })
  test('scores that stay, or get better, or fell only a little are no news', () => {
    for (const after of [good, [5, 5, 5, 5, 5], [4, 4, 5, 4, 5]]) expect(fell([...week, dayWith(8, after), dayWith(9, after)], [change(7)])).toEqual([])
  })
  test('fewer than five judged runs after it, or before it, say nothing', () => {
    expect(fell([...week, dayWith(8, [1, 1, 1, 1])], [change(7)])).toEqual([])
    expect(fell([dayWith(5, [5, 5]), dayWith(8, bad), dayWith(9, bad)], [change(7)])).toEqual([])
  })
  test('a new release of the same day is the reason by itself: nothing shows that the model is', () => {
    const rows = [...week, dayWith(7, bad, '1.1.0'), dayWith(8, bad, '1.1.0'), dayWith(9, bad, '1.1.0')]
    expect(fell(rows, [change(7)])).toMatchObject([{ why: 'fell', version: '1.1.0', since: day(7), beforeVersion: '1.0.0' }])
    expect(fell(rows, [change(7)])[0]!.model).toBeUndefined()
  })
  test('a release that came some days later does not get the blame for what the model did before it', () => {
    const rows = [...week, dayWith(8, bad), dayWith(9, bad), dayWith(10, bad, '1.1.0'), dayWith(11, bad, '1.1.0')]
    expect(fell(rows, [])).toMatchObject([{ version: '1.1.0', since: day(10) }])
    expect(fell(rows, [change(7)])).toMatchObject([{ since: day(7), model: { version: 'large-2' } }])
  })
  test('of several changes the newest one that made it worse is named, and after two weeks it is how the agent is', () => {
    const rows = [...week, dayWith(8, bad), dayWith(9, bad)]
    expect(fell(rows, [change(3), change(7, { judges: true })])[0]!.model).toMatchObject({ judges: true })
    const later = [...week, ...Array.from({ length: 15 }, (_, number) => dayWith(8 + number, bad))]
    expect(fell(later.slice(0, -2), [change(7)])).toHaveLength(1)
    expect(fell(later, [change(7)])).toEqual([])
  })
})
