import { describe, expect, test } from 'bun:test'
import { type Refusal, REFUSALS } from '../../contracts/index.ts'
import { type DoneOutside, pauseAfter, timesAfter, type TryThatFailed, whatNext, whyNotSafe } from '../next.ts'
import { type Beginning, lastMoment, ofPackage, seriesOf, type SeriesSetting, tryAgainSchema, whyNotBegins } from '../setting.ts'
import { type FailedAs, failedAs } from '../why.ts'

const MINUTE = 60_000
const NOTHING: DoneOutside = { done: 0, unknown: 0, open: 0 }
const ENDED = new Date('2027-01-04T01:00:00Z')
const after = (minutes: number) => new Date(ENDED.getTime() + minutes * MINUTE)
const setting = (more: Partial<SeriesSetting> = {}): SeriesSetting => ({ times: 3, pauseMs: 30 * MINUTE, longer: false, errors: ['system_away', 'time_up'], begins: 'unchanged', tellsEach: false, notAfter: null, ...more })
const next = ({ setting: own, outside, ...more }: Partial<Omit<TryThatFailed, 'setting' | 'outside'>> & { setting?: Partial<SeriesSetting>; outside?: Partial<DoneOutside> } = {}) =>
  whatNext({ setting: setting(own), number: 1, endedAt: ENDED, notAfter: null, as: 'away', step: 'look', outside: { ...NOTHING, ...outside }, ...more })

describe('when a try is safe', () => {
  test('without a word of the package, only while nothing was changed outside', () => {
    expect(whyNotSafe({ begins: 'unchanged' }, 'book', NOTHING)).toBeNull()
    expect(whyNotSafe({ begins: 'unchanged' }, 'book', { ...NOTHING, done: 1 })).toBe('changed')
  })

  test('from the start or from the step that failed, when the package calls that safe', () => {
    for (const begins of ['from_start', 'from_failed_step'] as const) expect(whyNotSafe({ begins }, 'book', { ...NOTHING, done: 3 })).toBeNull()
    // it failed at no step, so nobody knows with which one it goes on
    expect(whyNotSafe({ begins: 'from_failed_step' }, null, { ...NOTHING, done: 3 })).toBe('changed')
    expect(whyNotSafe({ begins: 'from_failed_step' }, null, NOTHING)).toBeNull()
  })

  test('never while nobody knows whether an action happened, whatever the package says', () => {
    for (const begins of ['unchanged', 'from_start', 'from_failed_step'] as Beginning[]) for (const done of [0, 2]) expect(whyNotSafe({ begins }, 'book', { done, unknown: 1, open: 0 })).toBe('unknown')
  })
})

describe('what comes after a try that failed', () => {
  test('the next one, after the pause that begins when it ended', () => {
    expect(next()).toEqual({ state: 'waits', nextAt: after(30) })
    expect(next({ number: 3 })).toEqual({ state: 'waits', nextAt: after(30) })
  })

  test('the first run is no try: 3 times are 4 runs', () => {
    expect(next({ number: 4 })).toEqual({ state: 'over', why: 'last' })
    expect(next({ setting: { times: 1 }, number: 1 })).toMatchObject({ state: 'waits' })
    expect(next({ setting: { times: 1 }, number: 2 })).toEqual({ state: 'over', why: 'last' })
  })

  test('longer pauses double, and none is longer than a day', () => {
    const longer = { pauseMs: 30 * MINUTE, longer: true }
    expect([1, 2, 3, 4].map((number) => pauseAfter(longer, number) / MINUTE)).toEqual([30, 60, 120, 240])
    expect(pauseAfter(longer, 10)).toBe(24 * 60 * MINUTE)
    expect(next({ setting: longer, number: 2 })).toEqual({ state: 'waits', nextAt: after(60) })
  })

  test('no try begins after the last moment, and one at that moment does', () => {
    expect(next({ notAfter: after(30) })).toEqual({ state: 'waits', nextAt: after(30) })
    expect(next({ notAfter: after(29) })).toEqual({ state: 'over', why: 'too_late' })
  })

  test('only the failures that were named', () => {
    const all: FailedAs[] = ['away', 'time_up', 'other']
    const isTried = (errors: SeriesSetting['errors']) => all.filter((as) => next({ as, setting: { errors } }).state === 'waits')
    expect(isTried(['system_away'])).toEqual(['away'])
    expect(isTried(['time_up'])).toEqual(['time_up'])
    expect(isTried(['system_away', 'time_up'])).toEqual(['away', 'time_up'])
    expect(isTried(['any'])).toEqual(all)
    expect(next({ as: 'other' })).toEqual({ state: 'over', why: 'other_failure' })
  })

  test('what a rule, a limit or a person refused, never', () => {
    expect(next({ as: 'refused', setting: { errors: ['any'], begins: 'from_start' } })).toEqual({ state: 'over', why: 'refused' })
    expect(next({ as: 'canceled', setting: { errors: ['any'] } })).toEqual({ state: 'stopped', why: 'canceled' })
  })

  test('a person is asked when it is not known, or when something was changed outside', () => {
    expect(next({ outside: { unknown: 1 }, setting: { begins: 'from_start' } })).toEqual({ state: 'asks', why: 'unknown' })
    expect(next({ as: 'unknown', setting: { errors: ['any'] } })).toEqual({ state: 'asks', why: 'unknown' })
    expect(next({ outside: { done: 2 } })).toEqual({ state: 'asks', why: 'changed' })
    expect(next({ outside: { done: 2 }, setting: { begins: 'from_start' } })).toMatchObject({ state: 'waits' })
    // the last one asks for nobody: there is none to let go on
    expect(next({ outside: { done: 2 }, number: 4 })).toEqual({ state: 'over', why: 'last' })
  })

  test('nothing is decided while a system still has to say what became of a call', () => {
    expect(next({ outside: { open: 1 } })).toEqual({ state: 'runs' })
    expect(next({ outside: { open: 1 }, as: 'canceled' })).toEqual({ state: 'stopped', why: 'canceled' })
  })

  test('the times after the next one, as far as they are not too late', () => {
    const at = (list: Date[]) => list.map((one) => (one.getTime() - ENDED.getTime()) / MINUTE)
    expect(at(timesAfter(setting({ longer: true }), { number: 2, nextAt: after(30), notAfter: null }))).toEqual([90, 210])
    expect(at(timesAfter(setting({ longer: true }), { number: 2, nextAt: after(30), notAfter: after(100) }))).toEqual([90])
    expect(timesAfter(setting(), { number: 4, nextAt: after(30), notAfter: null })).toEqual([])
  })
})

describe('what is said about tries', () => {
  test('without words, half an hour, and only for a system that was away or a time that was up', () => {
    expect(seriesOf({ times: 2 }, undefined)).toEqual({ times: 2, pauseMs: 30 * MINUTE, longer: false, errors: ['system_away', 'time_up'], begins: 'unchanged', tellsEach: false, notAfter: null })
    expect(seriesOf({ times: 0 }, 'from_start')).toBeNull()
    expect(seriesOf(null, 'from_start')).toBeNull()
  })

  test('the package says how a try begins. An area makes it stricter, and never looser', () => {
    expect(seriesOf({ times: 1 }, 'from_failed_step')?.begins).toBe('from_failed_step')
    expect(seriesOf({ times: 1, begins: 'unchanged' }, 'from_failed_step')?.begins).toBe('unchanged')
    // a new release has taken its word back since the area said so
    expect(seriesOf({ times: 1, begins: 'from_start' }, undefined)?.begins).toBe('unchanged')
    expect(seriesOf({ times: 1, begins: 'from_start' }, 'from_failed_step')?.begins).toBe('unchanged')
    expect([whyNotBegins(undefined, undefined), whyNotBegins('unchanged', undefined), whyNotBegins('from_start', 'from_start')]).toEqual([null, null, null])
    expect(whyNotBegins('from_start', undefined)).toContain('safe_again: from_start')
    expect(whyNotBegins('from_failed_step', 'from_start')).toContain('safe_again: from_failed_step')
  })

  test('the file of a package has the same words', () => {
    expect(tryAgainSchema.parse(ofPackage({ times: 3, pause: '10m', longer: true, not_after: '06:00', errors: ['any'], tell_each: true }))).toEqual({ times: 3, pause: '10m', longer: true, notAfter: '06:00', errors: ['any'], tellEach: true })
    expect(ofPackage({ times: 3 })).toEqual({ times: 3 })
  })

  test('its limits', () => {
    const isRight = (value: object) => tryAgainSchema.safeParse(value).success
    expect([0, 10, 11, -1, 1.5].map((times) => isRight({ times }))).toEqual([true, true, false, false, false])
    expect(['10s', '9s', '24h', '25h', 'soon'].map((pause) => isRight({ times: 1, pause }))).toEqual([true, false, true, false, false])
    expect(['06:00', '4h', '6:00', '24:00', 'late'].map((notAfter) => isRight({ times: 1, notAfter }))).toEqual([true, true, false, false, false])
    expect([[], ['any'], ['any', 'any'], ['refused']].map((errors) => isRight({ times: 1, errors }))).toEqual([false, true, false, false])
    expect(isRight({ times: 1, often: true })).toBe(false)
  })

  test('the last moment is the next time that a clock shows it, or so long after the planned time', () => {
    const planned = new Date('2027-01-04T01:00:00Z') // 02:00 in Berlin
    const until = (words: string | null, at = planned) => lastMoment(words, at, 'Europe/Berlin')?.toISOString() ?? null
    expect(until(null)).toBeNull()
    expect(until('06:00')).toBe('2027-01-04T05:00:00.000Z')
    expect(until('4h')).toBe('2027-01-04T05:00:00.000Z')
    // before the planned time: the next morning
    expect(until('01:30')).toBe('2027-01-05T00:30:00.000Z')
  })

  test('on the night on which the clock changes, 06:00 is what the clock shows, and 4h are four hours', () => {
    const spring = new Date('2027-03-28T00:30:00Z') // 01:30, and at 02:00 it is 03:00
    expect(lastMoment('06:00', spring, 'Europe/Berlin')).toEqual(new Date('2027-03-28T04:00:00Z'))
    expect(lastMoment('4h', spring, 'Europe/Berlin')).toEqual(new Date('2027-03-28T04:30:00Z'))
    const autumn = new Date('2027-10-31T00:30:00Z') // 02:30, and at 03:00 it is 02:00 again
    expect(lastMoment('06:00', autumn, 'Europe/Berlin')).toEqual(new Date('2027-10-31T05:00:00Z'))
  })
})

describe('as what a run failed', () => {
  test('each refusal of the gateway is sorted: none that a rule or a person said counts as something that passes', () => {
    const passes = (Object.keys(REFUSALS) as Refusal[]).filter((code) => failedAs('failed', code) !== 'refused')
    expect(passes.toSorted()).toEqual(['address_not_read', 'another_day', 'arrives_otherwise', 'asked_otherwise', 'bad_input', 'came_earlier', 'changed_since', 'confirms_promise', 'data_changed', 'days_moved', 'for_colleagues', 'key_reused', 'letter_waits', 'mixed_papers', 'nobody_allowed', 'nobody_reads', 'not_answered', 'not_attached', 'not_complete', 'not_finished', 'not_true', 'odd_phone', 'odd_time', 'of_somebody_else', 'one_of_several', 'only_claimed', 'only_promised', 'other_language', 'speaks_for', 'stands_otherwise', 'strangers', 'unavailable', 'would_be_cut', 'wrong_amount'])
    expect(failedAs('failed', 'unavailable')).toBe('away')
  })

  test('a text that belongs to no topic of the agent, or means nothing, is as foreign the next time', () => {
    expect([failedAs('failed', 'off_topic'), failedAs('failed', 'no_sense'), failedAs('failed', 'content_refused')]).toEqual(['refused', 'refused', 'refused'])
  })

  test('the time of a run or of a step was up', () => {
    expect([failedAs('overdue', null), failedAs('failed', 'timeout'), failedAs('failed', 'still_at_work')]).toEqual(['time_up', 'time_up', 'time_up'])
  })

  test('nobody knows whether an action happened, a person has canceled it, and a word that nobody knows', () => {
    expect([failedAs('failed', 'action_unknown'), failedAs('canceled', 'canceled'), failedAs('failed', 'made_up_word'), failedAs('failed', null)]).toEqual(['unknown', 'canceled', 'other', 'other'])
  })
})
