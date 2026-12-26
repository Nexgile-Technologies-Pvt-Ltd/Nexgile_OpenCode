/** RPL-5: the times of a switch-over plan, also over the night of a clock change, its longest chain, and what a run has reached. */
import { describe, expect, test } from 'bun:test'
import { circleOf, clockChanges, cutoverFindings, forecastOf, instantOf, localAt, MINUTE, openBefore, partsOf, runOf, scheduleOf, toUndo, zonedAt, type CutoverEntryLike, type CutoverKind, type CutoverPlanLike, type CutoverStepLike } from '../cutover'

const step = (id: string, waitsFor: string[] = [], minutes = 10, over: Partial<CutoverStepLike> = {}): CutoverStepLike => ({ id, kind: 'work' as CutoverKind, startsAt: null, minutes, waitsFor, owned: true, undo: true, conditions: 0, ...over })
const plan = (steps: CutoverStepLike[], over: Partial<CutoverPlanLike> = {}): CutoverPlanLike => ({ timeZone: 'Europe/Berlin', startsAt: '2027-05-01T22:00', endsAt: '2027-05-02T06:00', steps, ...over })
const at = (iso: string) => Date.parse(iso)
const ends = (p: CutoverPlanLike) => localAt(scheduleOf(p).end, p.timeZone)

/** 40 steps: a chain of 30 with a side branch of ten beside it, 15 minutes each in the chain and 5 in the branch. */
const forty = (over: Partial<CutoverPlanLike> = {}) =>
  plan([...Array.from({ length: 30 }, (_, n) => step(`c${n}`, n === 0 ? [] : [`c${n - 1}`], 15)), ...Array.from({ length: 10 }, (_, n) => step(`b${n}`, [n === 0 ? 'c0' : `b${n - 1}`], 5))], { startsAt: '2027-05-01T21:00', ...over })

describe('the times', () => {
  test('40 steps end when they should: on a usual night, on the night the clock jumps ahead and on the one it goes back', () => {
    expect(forty().steps).toHaveLength(40)
    // 30 steps of 15 minutes: seven and a half hours
    expect(ends(forty())).toBe('2027-05-02T04:30')
    expect(ends(forty({ startsAt: '2027-03-27T21:00' }))).toBe('2027-03-28T05:30')
    expect(ends(forty({ startsAt: '2027-10-30T21:00' }))).toBe('2027-10-31T03:30')
    expect(ends(forty({ startsAt: '2027-03-13T21:00', timeZone: 'America/New_York' }))).toBe('2027-03-14T05:30')
    // no change in this zone, and half an hour of one in that
    expect(ends(forty({ startsAt: '2027-03-27T21:00', timeZone: 'Asia/Kolkata' }))).toBe('2027-03-28T04:30')
    expect(ends(forty({ startsAt: '2027-04-03T21:00', timeZone: 'Australia/Lord_Howe' }))).toBe('2027-04-04T04:00')
  })

  test('the window of such a night is as long as it is: the same plan fits in one and not in the other', () => {
    const night = (day: string, next: string) => forty({ startsAt: `${day}T21:00`, endsAt: `${next}T04:45` })
    expect(cutoverFindings(night('2027-05-01', '2027-05-02'))).toEqual([])
    expect(cutoverFindings(night('2027-03-27', '2027-03-28'))).toEqual([{ kind: 'window', minutes: 45 }])
    expect(cutoverFindings(night('2027-10-30', '2027-10-31'))).toEqual([])
  })

  test('a clock changes between two moments when it stands elsewhere from UTC in between', () => {
    const within = (from: string, to: string, zone = 'Europe/Berlin') => clockChanges(at(from), at(to), zone)
    expect(within('2027-03-27T20:00Z', '2027-03-28T04:00Z')).toBe(true)
    expect(within('2027-10-30T20:00Z', '2027-10-31T04:00Z')).toBe(true)
    expect(within('2027-03-27T20:00Z', '2027-03-28T00:59Z')).toBe(false)
    expect(within('2027-03-28T01:00Z', '2027-03-28T04:00Z')).toBe(false)
    expect(within('2027-03-27T20:00Z', '2027-03-28T04:00Z', 'Asia/Kolkata')).toBe(false)
    expect(within('2027-03-27T20:00Z', '2027-03-27T20:00Z')).toBe(false)
  })

  test('a time with its distance from UTC tells the two half past twos of the night in October apart', () => {
    expect(['2027-10-31T00:30Z', '2027-10-31T01:15Z'].map((t) => zonedAt(at(t), 'Europe/Berlin'))).toEqual(['2027-10-31T02:30+02:00', '2027-10-31T02:15+01:00'])
    expect(['Asia/Kolkata', 'America/St_Johns', 'UTC'].map((zone) => zonedAt(at('2027-01-10T12:00Z'), zone))).toEqual(['2027-01-10T17:30+05:30', '2027-01-10T08:30-03:30', '2027-01-10T12:00+00:00'])
  })

  test('a length is days, hours and minutes, and days only from two on', () => {
    const say = (minutes: number) => Object.values(partsOf(minutes))
    expect([0, 59, 60, 95, 2879, 2880, 3061, -95].map(say)).toEqual([[0, 0, 0], [0, 0, 59], [0, 1, 0], [0, 1, 35], [0, 47, 59], [2, 0, 0], [2, 3, 1], [0, 1, 35]])
  })

  test('a time the clock leaves out is as much later, one it shows twice is the first, and both are said', () => {
    expect(instantOf('2027-03-28T02:30', 'Europe/Berlin')).toEqual({ at: at('2027-03-28T01:30:00Z'), clock: 'skipped' })
    expect(instantOf('2027-10-31T02:30', 'Europe/Berlin')).toEqual({ at: at('2027-10-31T00:30:00Z'), clock: 'twice' })
    expect(instantOf('2027-03-28T01:59', 'Europe/Berlin')).toEqual({ at: at('2027-03-28T00:59:00Z'), clock: null })
    expect(instantOf('2027-03-28T03:00', 'Europe/Berlin')).toEqual({ at: at('2027-03-28T01:00:00Z'), clock: null })
    expect(instantOf('2027-10-31T03:00', 'Europe/Berlin')).toEqual({ at: at('2027-10-31T02:00:00Z'), clock: null })
    expect(instantOf('2027-07-01T12:00', 'UTC')).toEqual({ at: at('2027-07-01T12:00:00Z'), clock: null })
    const p = plan([step('a', [], 10, { startsAt: '2027-03-28T02:30' })], { startsAt: '2027-03-27T22:00', endsAt: '2027-03-28T02:10' })
    expect(cutoverFindings(p)).toEqual([{ kind: 'window', minutes: 30 }, { kind: 'skipped', step: null, at: 'end' }, { kind: 'skipped', step: 'a', at: 'start' }])
    expect(cutoverFindings(plan([], { startsAt: '2027-10-31T02:15', endsAt: '2027-10-31T06:00' }))).toEqual([{ kind: 'twice', step: null, at: 'start' }])
  })

  test('a step waits for the last of what it waits for, and for its own start; a start that cannot be held is said', () => {
    const p = plan([step('a', [], 60), step('b', [], 90), step('c', ['a', 'b'], 10), step('d', ['c'], 5, { startsAt: '2027-05-02T01:00' }), step('e', ['c'], 5, { startsAt: '2027-05-01T23:00' })])
    const { steps } = scheduleOf(p)
    const start = (id: string) => localAt(steps.get(id)!.start, p.timeZone)
    expect(['a', 'b', 'c', 'd', 'e'].map(start)).toEqual(['2027-05-01T22:00', '2027-05-01T22:00', '2027-05-01T23:30', '2027-05-02T01:00', '2027-05-01T23:40'])
    expect(cutoverFindings(p)).toEqual([{ kind: 'start_missed', step: 'e', minutes: 40 }])
  })

  test('the longest chain ends with the last step and begins at the start, or where a step has its own', () => {
    expect(scheduleOf(forty()).chain).toEqual(Array.from({ length: 30 }, (_, n) => `c${n}`))
    const p = plan([step('a', [], 60), step('b', [], 90), step('c', ['a', 'b'], 10), step('d', ['c'], 5, { startsAt: '2027-05-02T01:00' }), step('e', ['d'], 5)])
    expect(scheduleOf(p).chain).toEqual(['d', 'e'])
    expect(scheduleOf(plan([]))).toMatchObject({ chain: [], end: at('2027-05-01T20:00:00Z') })
    expect(scheduleOf(plan([step('a', [], 0)])).chain).toEqual(['a'])
  })

  test('the order of the list does not matter, and a circle is found', () => {
    const p = plan([step('c', ['b']), step('b', ['a']), step('a')])
    expect(ends(p)).toBe('2027-05-01T22:30')
    expect(circleOf(p.steps)).toBeNull()
    const round = [step('a', ['c']), step('b', ['a']), step('c', ['b']), step('d', ['c'])]
    expect(circleOf(round)!.toSorted()).toEqual(['a', 'b', 'c'])
    expect(circleOf([step('a', ['a'])])).toEqual(['a'])
    // it is refused when a plan is saved; an answer comes all the same
    expect(scheduleOf(plan(round)).steps.size).toBe(4)
  })
})

describe('what does not fit', () => {
  test('nobody named, no way back, a decision without conditions, a point of no return nobody decided on', () => {
    const p = plan([
      step('stop', [], 5, { owned: false }),
      step('copy', ['stop'], 5, { undo: false }),
      step('look', ['copy'], 5, { kind: 'check', undo: false }),
      step('yes', ['look'], 5, { kind: 'decision', undo: false }),
      step('open', ['copy'], 5, { kind: 'no_return', undo: false }),
      step('mail', ['open'], 5, { undo: false }),
    ])
    expect(cutoverFindings(p)).toEqual([
      { kind: 'no_owner', step: 'stop' },
      { kind: 'no_undo', step: 'copy' },
      { kind: 'no_conditions', step: 'yes' },
      { kind: 'no_decision', step: 'open' },
    ])
    // through another step is enough
    const good = plan([step('yes', [], 5, { kind: 'decision', conditions: 1 }), step('copy', ['yes']), step('open', ['copy'], 5, { kind: 'no_return' })])
    expect(cutoverFindings(good)).toEqual([])
  })
})

const T0 = at('2027-05-01T20:00:00Z')
const entry = (kind: CutoverEntryLike['kind'], step: string | null, minute: number, condition?: number): CutoverEntryLike => ({ kind, step, at: T0 + minute * MINUTE, ...(condition === undefined ? {} : { condition }) })

describe('a run', () => {
  const p = plan([step('stop', [], 10), step('copy', ['stop'], 60), step('yes', ['copy'], 10, { kind: 'decision', conditions: 2, undo: false }), step('open', ['yes'], 5, { kind: 'no_return', undo: false }), step('mail', ['open'], 5)])
  const of = (...entries: CutoverEntryLike[]) => runOf(p.steps, entries)

  test('stands where its entries say', () => {
    const run = of(entry('started', 'stop', 0), entry('done', 'stop', 12), entry('started', 'copy', 12), entry('problem', 'copy', 40), entry('note', null, 41))
    expect([...run.steps.values()].map((s) => s.state)).toEqual(['done', 'problem', 'waiting', 'waiting', 'waiting'])
    expect(openBefore(p.steps[2]!, run)).toEqual(['copy'])
    expect(openBefore(p.steps[1]!, run)).toEqual([])
    expect(run).toMatchObject({ phase: 'running', outcome: null, passed: null })
    expect(of(entry('started', 'stop', 0), entry('problem', 'stop', 1), entry('solved', 'stop', 2)).steps.get('stop')!.state).toBe('running')
  })

  test('a step pressed by mistake is one state back, and a decision can be taken again with its ticks', () => {
    const done = [entry('started', 'stop', 0), entry('done', 'stop', 1)]
    expect(of(...done, entry('reopened', 'stop', 2)).steps.get('stop')).toMatchObject({ state: 'running', startedAt: T0, endedAt: null })
    expect(of(...done, entry('reopened', 'stop', 2), entry('reopened', 'stop', 3)).steps.get('stop')).toMatchObject({ state: 'waiting', startedAt: null })
    const decided = of(entry('ticked', 'yes', 1, 1), entry('ticked', 'yes', 1, 0), entry('ticked', 'yes', 2, 0), entry('no_go', 'yes', 3))
    expect(decided.steps.get('yes')).toMatchObject({ state: 'no_go', ticked: [0, 1] })
    expect(openBefore(p.steps[3]!, decided)).toEqual(['yes'])
    expect(of(entry('ticked', 'yes', 1, 1), entry('unticked', 'yes', 2, 1), entry('ticked', 'yes', 2, 0), entry('no_go', 'yes', 3), entry('reopened', 'yes', 4), entry('go', 'yes', 5)).steps.get('yes')).toMatchObject({ state: 'done', ticked: [0], endedAt: T0 + 5 * MINUTE })
  })

  test('goes back over what was begun, the last first, and not once the point of no return is passed', () => {
    const run = of(entry('started', 'stop', 0), entry('done', 'stop', 1), entry('started', 'copy', 2), entry('ticked', 'yes', 3, 0), entry('no_go', 'yes', 4), entry('going_back', null, 5), entry('undone', 'copy', 6))
    expect(toUndo(p.steps, run).map((s) => s.id)).toEqual(['copy', 'stop'])
    expect(run.steps.get('copy')!.undoneAt).toBe(T0 + 6 * MINUTE)
    expect(run.phase).toBe('going_back')
    expect(of(entry('going_back', null, 5), entry('finished', null, 6))).toMatchObject({ phase: 'ended', outcome: 'went_back' })
    expect(of(entry('started', 'open', 5))).toMatchObject({ passed: 'open' })
    expect(of(entry('finished', null, 6)).outcome).toBe('done')
    expect(of(entry('stopped', null, 6)).outcome).toBe('stopped')
  })

  test('says how far behind it is and whether the window still holds', () => {
    // 90 minutes in all, in a window of eight hours
    const started = [entry('started', 'stop', 0), entry('done', 'stop', 28), entry('started', 'copy', 28)]
    const say = (entries: CutoverEntryLike[], minute: number, over: Partial<CutoverPlanLike> = {}, rehearsal = false, startedAt = T0) => {
      const f = forecastOf({ ...p, ...over }, runOf(p.steps, entries), { startedAt, rehearsal, now: T0 + minute * MINUTE })
      return [f.behind, f.spare]
    }
    expect(say([], 0)).toEqual([0, 390])
    expect(say([], 7)).toEqual([7, 383])
    expect(say(started, 30)).toEqual([18, 372])
    // the copy should take an hour: past that, every minute counts
    expect(say(started, 88)).toEqual([18, 372])
    expect(say(started, 100)).toEqual([30, 360])
    expect(say(started, 100, { endsAt: '2027-05-01T23:45' })).toEqual([30, -15])
    expect(say([entry('started', 'stop', 0), entry('done', 'stop', 4)], 4)).toEqual([-6, 396])
    // a rehearsal two weeks earlier has the plan's times from its own start
    const early = T0 - 14 * 24 * 60 * MINUTE
    expect(say([], -14 * 24 * 60 + 3, {}, true, early)).toEqual([3, 387])
    expect(forecastOf(p, of(), { startedAt: early, rehearsal: true, now: early }).planned.steps.get('copy')).toEqual({ start: early + 10 * MINUTE, end: early + 70 * MINUTE })
    // over: as it was
    const all = [...started, entry('done', 'copy', 80), entry('go', 'yes', 85), entry('started', 'open', 85), entry('done', 'open', 86), entry('started', 'mail', 86), entry('done', 'mail', 95)]
    expect(say(all, 500)).toEqual([5, 385])
  })
})
