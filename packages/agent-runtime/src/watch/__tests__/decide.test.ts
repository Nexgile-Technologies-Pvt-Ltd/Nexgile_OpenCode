/** What changes mean by the clock: the table of the rules, without a database. */
import { describe, expect, test } from 'bun:test'
import { nameOfChanges, type Change } from '@nexgile/agent-ontology/evidence'
import { DAY, decide, nextLook, SECOND_LOOK_MS, type Decision } from '../decide.ts'
import { reasonOfFinding } from '../words.ts'

const at = new Date('2027-01-04T08:00:00Z')
const later = (ms: number) => new Date(at.getTime() + ms)
const change = (effect: Change['effect'], text: string, more: Partial<Change> = {}): Change => ({ effect, code: 'gone', place: 'x', text, ...more })
const WORDS = change('maybe', 'Other words.')
const GONE = change('broken', 'The column is gone.')
const TABLE = change('broken', 'The table is gone.', { isWhole: true })
const ask = (changes: Change[], before: (Decision & { digest?: string }) | null, now = at, digest = 'a') => decide(changes, before && { digest: 'a', ...before }, { at: now, digest, askForMs: 14 * DAY })
/** `toMatchObject` takes any two dates for the same, so a decision is compared as text. */
const say = (decision: Decision | null) => decision && `${decision.state}${decision.until ? ` until ${decision.until.toISOString()}` : ''}, found ${decision.foundAt.toISOString()}${decision.isNews ? ', news' : ''}`
const is = (state: string, { until, foundAt = at, isNews = false }: { until?: Date; foundAt?: Date; isNews?: boolean } = {}) => `${state}${until ? ` until ${until.toISOString()}` : ''}, found ${foundAt.toISOString()}${isNews ? ', news' : ''}`

test('nothing has changed', () => {
  expect(ask([], null)).toBeNull()
  expect(ask([], ask([GONE], null))).toBeNull()
})

describe('broken', () => {
  test('stops at once, and is news once', () => {
    const first = ask([GONE], null)
    expect(first).toEqual({ state: 'stopped', seen: nameOfChanges([GONE])!, until: null, foundAt: at, isNews: true })
    expect(say(ask([GONE], first, later(DAY)))).toBe(is('stopped'))
    expect(say(ask([GONE, WORDS], first, later(DAY)))).toBe(is('stopped', { isNews: true }))
    // a new version of the entry that is wrong in the same way
    expect(say(ask([GONE], first, later(DAY), 'b'))).toBe(is('stopped', { isNews: true }))
  })
  test('a whole table waits for a second look, unless something else is broken too', () => {
    const until = later(SECOND_LOOK_MS)
    const first = ask([TABLE, WORDS], null)
    expect(say(first)).toBe(is('waiting', { until }))
    expect(say(ask([TABLE], first, later(SECOND_LOOK_MS - 1)))).toBe(is('waiting', { until }))
    expect(say(ask([TABLE], first, until))).toBe(is('stopped', { isNews: true }))
    expect(say(ask([TABLE, GONE], null))).toBe(is('stopped', { isNews: true }))
    // what is stopped already does not go back to waiting
    expect(say(ask([TABLE], ask([GONE], null)))).toBe(is('stopped', { isNews: true }))
    expect(say(ask([TABLE], ask([WORDS], null), later(DAY)))).toBe(is('waiting', { until: later(DAY + SECOND_LOOK_MS) }))
  })
})

describe('maybe', () => {
  const first = ask([WORDS], null)!
  const until = later(14 * DAY)
  test('asks for a time that begins with the first change', () => {
    expect(say(first)).toBe(is('asked', { until, isNews: true }))
    expect(say(ask([WORDS], first, later(DAY)))).toBe(is('asked', { until }))
    expect(say(ask([change('maybe', 'Other words again.')], first, later(DAY)))).toBe(is('asked', { until, isNews: true }))
    expect(say(ask([WORDS], first, later(14 * DAY - 1)))).toBe(is('asked', { until }))
    expect(say(ask([WORDS], first, until))).toBe(is('stopped', { until, isNews: true }))
  })
  test('a new version of the entry has a time of its own', () => {
    expect(say(ask([WORDS], first, later(20 * DAY), 'b'))).toBe(is('asked', { until: later(34 * DAY), isNews: true }))
  })
  test('after something that was broken, or a table that was away, it is asked anew', () => {
    for (const before of [GONE, TABLE]) expect(say(ask([WORDS], ask([before], null), later(DAY)))).toBe(is('asked', { until: later(15 * DAY), isNews: true }))
  })
  test('when the time was over, what is still another one stays stopped', () => {
    const over = ask([WORDS], first, until)
    expect(say(ask([WORDS], over, later(15 * DAY)))).toBe(is('stopped', { until }))
  })
})

test('the next look', () => {
  const ended = later(5000)
  expect(nextLook(at, ended, [])).toEqual(later(DAY))
  expect(nextLook(at, ended, [{ state: 'asked', until: later(1000) }])).toEqual(later(DAY))
  expect(nextLook(at, ended, [{ state: 'stopped', until: null }, { state: 'asked', until: null }])).toEqual(later(5000 + 30 * 60_000))
  expect(nextLook(at, ended, [{ state: 'stopped', until: null }, { state: 'waiting', until: later(60_000) }])).toEqual(later(60_000))
})

test('the reason names what is broken first, and how much more there is', () => {
  const say = (changes: Change[], more: Partial<Parameters<typeof reasonOfFinding>[0]> = {}) => reasonOfFinding({ changes, kind: 'database', state: 'stopped', until: null, ...more })
  expect(say([WORDS])).toBe('Other words.')
  expect(say([WORDS, GONE])).toBe('The column is gone. And 1 more change.')
  expect(say([WORDS, WORDS, WORDS])).toBe('Other words. And 2 more changes.')
  expect(say([WORDS], { until: at })).toBe('Its owner did not confirm it in time. Other words.')
  expect(say([WORDS], { until: at, state: 'asked' })).toBe('Other words.')
  expect(say([WORDS], { until: at, kind: 'dates' })).toBe('Other words.')
})
