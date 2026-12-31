/** The words and the address of findings (EVA-7): a sentence for each state, reason, line and problem, the choices of a look, and what the address may say. */
import { describe, expect, test } from 'bun:test'
import { STUDIO_FINDING_KINDS, STUDIO_FINDING_STATES, STUDIO_SEVERITIES, type StudioAgentFinding, type StudioFindingEvent, type StudioWatch, type StudioWatchProblem } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { matchStudioRoute, studioAllFindingsPath, studioFindingPath, studioFindingsPath } from '../../paths'
import { askedOf, askedPath, isAsked, queryOf } from '../address'
import { daysBetween } from '../Where'
import { agentName, amounts, becauseWords, dayWords, eventWords, factWords, isSoon, KINDS, MISSES, nextLookWords, PROPOSE_FROM, rhythmKey, rhythms, rhythmWords, shareWords, SIGNS, STATES, WATCH_PROBLEMS, watchProblemInShort } from '../words'

const t = i18n.t.bind(i18n)
setupI18n()

const id = (n: number) => `01934f5e-7a1b-4c3d-8e9f-${String(n).padStart(12, '0')}`
const NOW = Date.parse('2027-01-12T12:00:00.000Z')
const finding = (over: Partial<StudioAgentFinding> = {}) =>
  ({ id: id(1), name: 'Takes the whole sum', agent: 'refunds', agentTitle: 'Refunds', kind: 'value', cases: 31, runs: 412, firstAt: '2027-01-08T00:00:00.000Z', lastAt: '2027-01-12T08:40:00.000Z', ...over }) as StudioAgentFinding
const event = (what: StudioFindingEvent['what'], over: Partial<StudioFindingEvent> = {}) => ({ id: id(2), at: '2027-01-08T14:00:00.000Z', by: { id: id(3), name: 'Eddie Editor' }, what, ...over }) as StudioFindingEvent

describe('the address', () => {
  test('a finding stands under its project, and nothing else is one', () => {
    expect(matchStudioRoute('findings')).toEqual({ page: 'findings' })
    expect(matchStudioRoute('findings/')).toEqual({ page: 'findings' })
    expect(matchStudioRoute(`findings/${id(1).toUpperCase()}/${id(2)}`)).toEqual({ page: 'finding', projectId: id(1), findingId: id(2) })
    for (const wrong of [`findings/${id(1)}`, `findings/${id(1)}/x`, `findings/x/${id(1)}`, `findings/${id(1)}/${id(2)}/more`]) expect(matchStudioRoute(wrong), wrong).toEqual({ page: 'notFound' })
    expect(studioFindingPath('acme', id(1), id(2))).toBe(`/o/acme/studio/findings/${id(1)}/${id(2)}`)
    expect(studioFindingsPath('acme')).toBe('/o/acme/studio/findings')
    expect(studioAllFindingsPath('acme')).toBe('/o/acme/studio/findings/all')
  })
  test('what is searched stands in it, comes back the same, and what nobody can choose is left out', () => {
    const nothing = { search: '', state: null, severity: null, kind: null, project: null, agent: null, unit: null, owner: null, only: null }
    expect(askedOf('')).toEqual(nothing)
    expect(isAsked(nothing)).toBe(false)
    const all = { search: 'gift & <b>', state: 'dismissed', severity: 'high', kind: 'tone', project: id(4), agent: 'refunds', unit: id(5), owner: 'nobody', only: 'late' } as const
    const path = askedPath('acme', all)
    expect(askedOf(path.slice(path.indexOf('?')))).toEqual(all)
    expect(isAsked(all)).toBe(true)
    expect(askedOf('?state=gone&severity=bad&kind=&project=../x&unit=1&owner=<b>&only=all')).toEqual(nothing)
    // the name of an agent says nothing without its project
    expect(askedOf('?agent=refunds')).toEqual(nothing)
    expect(askedOf(`?search=${'x'.repeat(500)}`).search).toHaveLength(200)
  })
  test('the service hears only what was chosen', () => {
    expect(queryOf(askedOf('?search=%20'))).toEqual({})
    expect(queryOf(askedOf(`?search=%20gift%20&state=back&project=${id(4)}`))).toEqual({ q: 'gift', state: 'back', projectId: id(4) })
    expect(queryOf(askedOf('?state=all')).state!.split(',')).toEqual([...STUDIO_FINDING_STATES])
    expect(queryOf(askedOf('?only=mine'))).toMatchObject({ mine: 'yes' })
    expect(queryOf(askedOf('?only=proposals'))).toMatchObject({ proposal: 'yes' })
    expect(Object.keys(queryOf(askedOf('?only=late'))).length).toBeGreaterThan(0)
  })
})

describe('the words', () => {
  test('every state, kind, sign, problem and thing that is missing has some', () => {
    for (const words of [KINDS, STATES, SIGNS, MISSES, PROPOSE_FROM, WATCH_PROBLEMS]) for (const key of Object.values(words)) expect(t(key), key).not.toBe(key)
    expect(Object.keys(KINDS).toSorted()).toEqual([...STUDIO_FINDING_KINDS].toSorted())
    expect(Object.keys(PROPOSE_FROM).toSorted()).toEqual(STUDIO_SEVERITIES.filter((one) => one in PROPOSE_FROM).toSorted())
  })
  test('what stands under the name', () => {
    expect(factWords(t, finding(), NOW)).toMatch(/^Refunds · kind “wrong value” · first on Jan \d, last on Jan 1\d, .+ · 31 of 412 runs \(7\.5%\)$/)
    expect(factWords(t, finding({ agent: null, agentTitle: null }), NOW)).toStartWith('Nobody knows which agent · ')
    // "something else" says nothing beside its sentence
    expect(factWords(t, finding({ kind: 'other' }), NOW)).toMatch(/^Refunds · first on /)
    expect(agentName(finding({ agentTitle: null }))).toBe('refunds')
    // nobody has told how many runs there were
    expect(shareWords(t, finding({ runs: 0, cases: 1 }))).toBe('1 case')
    expect(shareWords(t, finding({ runs: 1, cases: 1 }))).toBe('1 of 1 run (100%)')
  })
  test('a day has its year only when that is another one', () => {
    expect(dayWords('2027-01-08T12:00:00.000Z', NOW)).toBe('Jan 8')
    expect(dayWords('2026-12-30T12:00:00.000Z', NOW)).toBe('Dec 30, 2026')
  })
  test('why it is as bad as it is', () => {
    expect(becauseWords(t, ['money', 'growing'])).toBe('money and more each day')
    expect(becauseWords(t, ['judge', 'share', 'few'])).toBe('a judge says so, in many of its runs, and only a few cases')
  })
  test.each([
    [event('opened', { cases: 6 }), /^opened by the look of .+, 6 cases$/],
    [event('severity', { severity: 'high', because: ['money'] }), 'severity high: money'],
    [event('state', { state: 'seen' }), 'seen by Eddie Editor'],
    [event('state', { state: 'working' }), 'Eddie Editor looks after it'],
    [event('state', { state: 'dismissed' }), 'Eddie Editor says it does not matter'],
    [event('state', { state: 'repaired' }), 'Eddie Editor says it is repaired outside of this project'],
    [event('state', { state: 'repaired', version: 1234 }), 'Eddie Editor says version 1,234 has the repair'],
    [event('proposal'), 'proposal made'],
    [event('nothing_helped'), 'changes were tried, and none of them helped'],
    [event('needs'), 'something is missing that a text cannot repair'],
    [event('taken', { version: 4 }), 'Eddie Editor took the change over as version 4'],
    [event('taken', { version: 4, branch: 'repair' }), 'Eddie Editor took the change over into the branch “repair” as its version 4'],
    [event('arrived', { version: 1234, branch: 'repair' }), 'the branch “repair” came in with the change: version 1,234 has it'],
    [event('refused'), 'Eddie Editor said no to the change'],
    [event('back', { back: 'release', release: '1.9.0', cases: 1 }), 'back again: release 1.9.0 has the repair and does it too, 1 case in all'],
    [event('back', { back: 'taken_back', release: '1.8.0', cases: 12 }), 'back again: the release with the repair was taken back, and 1.8.0 does it still, 12 cases in all'],
    [event('back', { back: 'time', cases: 2 }), 'back again: it happened after the repair, 2 cases in all'],
    [event('back', { back: 'grew', cases: 30 }), 'back again: it is more or worse than it was then, 30 cases in all'],
    [event('joined', { name: 'The whole sum' }), '“The whole sum” turned out to be the same'],
  ] as const)('a line of the history: %#', (one, words) => {
    if (words instanceof RegExp) expect(eventWords(t, one)).toMatch(words)
    else expect(eventWords(t, one)).toBe(words)
  })
})

describe('the look at an agent', () => {
  test('every choice is there once, has words, and what is set now is among them', () => {
    const now = { every: 'day', afterLow: 7 } as const
    const all = rhythms(now)
    expect(new Set(all.map(rhythmKey)).size).toBe(all.length)
    expect(all.map(rhythmKey)).toContain(rhythmKey(now))
    expect(all.every((one) => one.every !== null || one.afterLow !== null)).toBe(true)
    expect(rhythms({ every: 'day', afterLow: 20 })).toHaveLength(7)
    expect(rhythmWords(t, now)).toBe('Every day, or after 7 low marks')
    expect(rhythmWords(t, { every: null, afterLow: 1 })).toBe('Only after 1 low mark')
    expect(rhythmWords(t, { every: 'week', afterLow: null })).toBe('Every week')
    expect(amounts('20')).toEqual(['5', '10', '20', '50', '100', '200', '500', '1000'])
    expect(amounts('7.5')).toContain('7.5')
  })
  test('one that is on and due is read again soon, and one that is off never', () => {
    const watch = (over: Partial<StudioWatch>) => isSoon({ isOn: true, isLooking: false, nextAt: '2027-01-12T11:59:00.000Z', ...over }, NOW)
    expect(watch({})).toBe(true)
    expect(watch({ nextAt: '2027-01-13T00:00:00.000Z' })).toBe(false)
    expect(watch({ nextAt: null })).toBe(false)
    expect(watch({ isOn: false })).toBe(false)
    expect(watch({ isOn: false, isLooking: true })).toBe(true)
  })
  test('the next look has a time as long as that is to come, then begins now, and says nothing when something keeps it from it', () => {
    const next = (over: Partial<StudioWatch>) => nextLookWords(t, { isOn: true, isLooking: false, nextAt: '2027-01-12T11:59:00.000Z', problem: null, timeZone: 'Europe/Berlin', ...over }, NOW)
    expect(next({ nextAt: '2027-01-13T05:00:00.000Z' })).toMatch(/^Next look: Jan 13.*Its days begin by the clock of /)
    expect(next({ nextAt: '2027-01-13T05:00:00.000Z', problem: 'failed' })).toMatch(/^Next look: Jan 13/)
    expect(next({})).toBe('The next look begins within a minute.')
    for (const over of [{ problem: 'silent' as const }, { isLooking: true }, { isOn: false }, { nextAt: null }]) expect(next(over)).toBeNull()
  })
  test('in the table a look that came to nothing is one thing, and none that begins another', () => {
    const short = (...problems: StudioWatchProblem[]) => [...new Set(problems.map((problem) => t(watchProblemInShort(problem))))]
    expect(short('failed', 'no_model', 'not_taken')).toEqual(['the last look failed'])
    expect(short('money')).toEqual(['the money of the month is used up'])
    expect(short('silent', 'not_connected', 'not_allowed', 'no_package', 'too_old', 'too_many')).toEqual(['no look at the moment'])
  })
})

describe('the days of a finding', () => {
  test('those without a case are there with nothing, and only the newest 30', () => {
    expect(daysBetween([])).toEqual([])
    expect(daysBetween([{ day: '2027-01-08', cases: 2 }, { day: '2027-01-11', cases: 4 }])).toEqual([{ day: '2027-01-08', cases: 2 }, { day: '2027-01-09', cases: 0 }, { day: '2027-01-10', cases: 0 }, { day: '2027-01-11', cases: 4 }])
    const long = daysBetween([{ day: '2026-11-01', cases: 1 }, { day: '2027-01-11', cases: 4 }])
    expect(long).toHaveLength(30)
    expect(long[0]!.day).toBe('2026-12-13')
    // the clock goes back in between, and no day is there twice
    expect(new Set(daysBetween([{ day: '2026-10-20', cases: 1 }, { day: '2026-11-05', cases: 1 }]).map(({ day }) => day)).size).toBe(17)
  })
})
