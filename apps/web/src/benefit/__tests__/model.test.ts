/** CTL-11: which time and part the page asks for, the numbers in words, and the calculation of the hours. */
import { describe, expect, test } from 'bun:test'
import { BENEFIT_BY, BENEFIT_LIMITS, BENEFIT_WORKS, BenefitMonth, type BenefitLine, type BenefitReport, type BenefitSettings } from '@nexgile/platform-client'
import { en, i18n } from '../../specs/__tests__/fixtures'
import {
  addressOf, BY_KEYS, byChoices, daysOf, daysUsed, filtersOf, goneKey, hoursAfter, hoursBody, hoursForm, hoursOf, hoursProblems, hourWords, isEmpty, isHoursChanged, isTime, lineName, minutesOf, minutesOfHours, monthNow, monthsBefore, monthsOf,
  benefitProblem, shareOfAll, shareWords, timeChoices, timeWords, viewOf, weekWords, WORK_KEYS, type View,
} from '../model'

const say = (key: string, values?: Record<string, unknown>) => en(key, values)
const ID = '0197d1c0-0000-7000-8000-000000000001'
const NOW = '2026-12'
const settings = (of: Partial<BenefitSettings> = {}): BenefitSettings => ({ requestMinutes: 120, lookMinutes: 9, peopleShown: false, version: 3, ...of })

describe('the time', () => {
  test('is some last months, a quarter or a month, and nothing else', () => {
    for (const time of ['1m', '3m', '6m', '12m', '24m', '2026-q4', '2026-01', '2026-12']) expect(isTime(time)).toBe(true)
    for (const time of ['', '2m', '36m', '2026-q5', '2026-q0', '2026-13', '2026-00', '1026-12', '2026-1', '2026-12-01', ' 3m', '3M', "2026-12'--"]) expect(isTime(time)).toBe(false)
  })
  test('asks for whole months; the last three are what the platform gives without a question', () => {
    expect(monthsOf('3m', NOW)).toEqual({})
    expect(monthsOf('1m', NOW)).toEqual({ from: '2026-12' })
    expect(monthsOf('6m', NOW)).toEqual({ from: '2026-07' })
    expect(monthsOf('12m', '2027-01')).toEqual({ from: '2026-02' })
    expect(monthsOf('24m', NOW)).toEqual({ from: '2025-01' })
    expect(monthsOf('2026-03', NOW)).toEqual({ from: '2026-03', to: '2026-03' })
    expect(monthsOf('2026-q1', NOW)).toEqual({ from: '2026-01', to: '2026-03' })
  })
  test('a quarter that goes on ends with this month, and one that has not begun is one month', () => {
    expect(monthsOf('2026-q4', '2026-11')).toEqual({ from: '2026-10', to: '2026-11' })
    expect(monthsOf('2027-q1', NOW)).toEqual({ from: '2027-01', to: '2027-01' })
  })
  test('whatever time there is, the platform takes it', () => {
    for (const time of ['1m', '6m', '12m', '24m', '2026-q1', '2026-q4', '2025-12']) {
      const { from, to } = monthsOf(time, NOW)
      expect(BenefitMonth.safeParse(from).success).toBe(true)
      if (to) expect(BenefitMonth.safeParse(to).success).toBe(true)
    }
  })
  test('the choices go back as far as something is known, and never further than one question may', () => {
    const { last, quarters, months } = timeChoices('2026-08', NOW, 'en', say)
    expect(last.map(({ name }) => name)).toEqual(['Last 3 months', 'This month', 'Last 6 months', 'Last 12 months', 'Last 24 months'])
    expect(quarters).toEqual([{ value: '2026-q4', name: 'Quarter 4 of 2026' }, { value: '2026-q3', name: 'Quarter 3 of 2026' }])
    expect(months.map(({ value }) => value)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09', '2026-08'])
    expect(months[0]!.name).toBe('December 2026')
    expect(timeChoices('2020-01', NOW, 'en', say).months).toHaveLength(BENEFIT_LIMITS.months)
    expect(timeChoices(null, NOW, 'en', say).months).toHaveLength(1)
    for (const { value } of [...last, ...quarters, ...months]) expect(isTime(value)).toBe(true)
  })
  test('the month that it is now depends on the time zone', () => {
    const at = Date.parse('2026-12-31T23:30:00Z')
    expect([monthNow(at, 'UTC'), monthNow(at, 'Europe/Berlin'), monthNow(at, 'America/New_York')]).toEqual(['2026-12', '2027-01', '2026-12'])
  })
  test('numbers can be worked out again for this month and twelve before it', () => {
    const months = monthsBefore('2027-01')
    expect([months.length, months[0], months[1], months.at(-1)]).toEqual([13, '2027-01', '2026-12', '2026-01'])
  })
})

describe('the address', () => {
  const plain: View = { time: '3m', group: '', repository: '', work: '', by: 'group' }
  test('says nothing for what the page shows by itself, and everything else', () => {
    expect(addressOf(plain, false)).toBe('')
    const view: View = { time: '2026-q4', group: ID, repository: ID, work: 'ticket', by: 'repository' }
    expect(addressOf(view, false)).toBe(`?time=2026-q4&group=${ID}&repository=${ID}&work=ticket&by=repository`)
    expect(viewOf(addressOf(view, false), false)).toEqual(view)
  })
  test('what it says wrongly is left out, so that the page opens', () => {
    expect(viewOf('?time=yesterday&group=1&repository=<b>&work=sleep&by=boss', false)).toEqual(plain)
    expect(viewOf("?time=2026-12'%20or%201=1", false)).toEqual(plain)
    expect(viewOf('?group=none', false).group).toBe('none')
  })
  test('a personal space has no groups and no single people', () => {
    expect(byChoices(true)).toEqual(['month', 'repository', 'work'])
    expect(byChoices(false)).toEqual(BENEFIT_BY)
    expect(viewOf(`?group=${ID}&by=person`, true)).toEqual({ ...plain, by: 'month' })
    expect(addressOf({ ...plain, by: 'month' }, true)).toBe('')
  })
  test('the platform is asked only for what was chosen', () => {
    expect(filtersOf(plain, NOW)).toEqual({})
    expect(filtersOf({ ...plain, time: '1m', group: 'none', work: 'api' }, NOW)).toEqual({ from: '2026-12', group: 'none', work: 'api' })
  })
})

describe('days', () => {
  test('a week names only its days that are in the numbers', () => {
    // how much room there is around the dash is the browser's own business
    const weekOf = (...of: Parameters<typeof weekWords>) => weekWords(...of).replace(/\s*–\s*/g, '–')
    expect(weekOf('2026-10-05', '2026-10-01', '2026-12-30', 'en-GB')).toBe('5–11 Oct 2026')
    expect(weekOf('2026-09-28', '2026-10-01', '2026-12-30', 'en-GB')).toBe('1–4 Oct 2026')
    expect(weekOf('2026-12-28', '2026-10-01', '2026-12-30', 'en-GB')).toBe('28–30 Dec 2026')
    expect(weekOf('2026-12-28', '2026-10-01', '2026-12-28', 'en-GB')).toBe('28 Dec 2026')
  })
  test('the time of a report ends with its last month, or with the last day that was counted', () => {
    const used = { days: [{ startsOn: '2026-10-12', n: 1, of: 2 }], weeks: [], months: [] }
    expect(daysOf({ from: '2026-10', to: '2026-12', countedUntil: '2026-12-30', used })).toEqual({ first: '2026-10-12', last: '2026-12-30' })
    expect(daysOf({ from: '2026-10', to: '2026-11', countedUntil: '2026-12-30', used: { ...used, days: [] } })).toEqual({ first: '2026-10-01', last: '2026-11-30' })
    expect(daysOf({ from: '2026-12', to: '2026-12', countedUntil: null, used: { ...used, days: [] } }).last).toBe('2026-12-31')
  })
})

describe('numbers in words', () => {
  test('a time in minutes, hours or days', () => {
    const of = (minutes: number, locale = 'en') => timeWords(minutes, locale, say)
    expect([0, 0.4, 45, 59.6, 204, 90, 4_319, 4_320, 7_200, 1_440 * 40.04].map((n) => of(n))).toEqual(['0 min', '0 min', '45 min', '1 h', '3.4 h', '1.5 h', '72 h', '3 days', '5 days', '40 days'])
    expect(of(204, 'de')).toBe('3,4 h')
  })
  test('hours: one digit until there are ten; never minus nothing', () => {
    expect([2, 1.25, 9.96, 31.8, 391.6, -0.01, -12.4].map((n) => hourWords(n, 'en', say))).toEqual(['2 h', '1.3 h', '10 h', '32 h', '392 h', '0 h', '-12 h'])
  })
  test('a share: of nothing it is no number, a little is not none, and nearly all is not all', () => {
    const of = (n: number, all: number) => shareWords({ n, of: all }, 'en', say)
    expect([of(0, 0), of(0, 9), of(1, 1_000), of(1, 200), of(6, 100), of(999, 1_000), of(9, 9)]).toEqual([null, '0%', 'under 1%', '1%', '6%', '99%', '100%'])
  })
  test('the share of all counts other programs too', () => {
    const numbers = { merged: 0, opened: 0, minutesToMerge: null, changed: { n: 0, of: 0 }, takenBack: { n: 0, of: 0 } }
    expect(shareOfAll({ agents: { ...numbers, merged: 2, usd: 0, usdForEach: null, finished: 0 }, people: { ...numbers, merged: 5 }, programsMerged: 3 })).toEqual({ n: 2, of: 10 })
    expect(shareOfAll({ agents: null, people: null, programsMerged: null })).toEqual({ n: 0, of: 0 })
  })
  test('days with an agent are those of the last month', () => {
    const day = (startsOn: string, n: number) => ({ startsOn, n, of: 1 })
    expect(daysUsed({ used: { days: [day('2026-11-30', 1), day('2026-12-01', 1), day('2026-12-02', 0), day('2026-12-03', 1)], weeks: [], months: [day('2026-11-01', 1), day('2026-12-01', 1)] } })).toBe(2)
    expect(daysUsed({ used: { days: [], weeks: [], months: [] } })).toBe(0)
  })
  test('nothing happened: no pull request, no finished thread, and nobody used an agent', () => {
    const none = { opened: 0, merged: 0, minutesToMerge: null, changed: { n: 0, of: 0 }, takenBack: { n: 0, of: 0 }, usd: 0, usdForEach: null, finished: 0 }
    const report = (agents: object | null, n = 0) => ({ agents, used: { days: [], weeks: [], months: [{ startsOn: '2026-12-01', n, of: 5 }] } }) as unknown as BenefitReport
    expect(isEmpty(report(none))).toBe(true)
    for (const part of [{ opened: 1 }, { merged: 1 }, { finished: 1 }]) expect(isEmpty(report({ ...none, ...part }))).toBe(false)
    expect(isEmpty(report(none, 1))).toBe(false)
    // left out is not empty
    expect(isEmpty(report(null))).toBe(false)
  })
})

describe('the lines', () => {
  const line = (of: Partial<BenefitLine> = {}): Pick<BenefitLine, 'key' | 'kind' | 'name'> => ({ key: ID, kind: 'named', name: 'Shop team', ...of })
  const name = (of: Partial<BenefitLine>, by: (typeof BENEFIT_BY)[number]) => lineName(line(of), by, 'en', say)
  test('have the name that somebody chose, or words of ours', () => {
    expect(name({}, 'group')).toEqual({ name: 'Shop team', isTyped: true })
    expect(name({ key: '2026-10', name: null }, 'month')).toEqual({ name: 'October 2026', isTyped: false })
    expect(name({ key: 'ticket', name: null }, 'work').name).toBe('Tickets and work items')
    expect(name({ key: 'something new', name: null }, 'work').name).toBe('Other work')
    expect(name({ name: null }, 'group').name).toBe('This group was deleted')
    expect(name({ name: null }, 'person').name).toBe('Not here any more')
  })
  test('of nobody in particular say so, also where their numbers are left out', () => {
    expect(name({ key: 'none', kind: 'none', name: null }, 'group').name).toBe('In no group')
    expect(name({ key: 'none', kind: 'covers', name: null }, 'group').name).toBe('In no group')
    expect(name({ key: 'none', kind: 'none', name: null }, 'repository').name).toBe('Without a repository')
    expect(name({ key: 'none', kind: 'none', name: null }, 'person').name).toBe('Nobody known')
  })
  test('every way to order them and every kind of work has its own words', () => {
    for (const by of BENEFIT_BY) expect(i18n.exists(BY_KEYS[by])).toBe(true)
    expect(new Set(BENEFIT_WORKS.map((work) => en(WORK_KEYS[work]))).size).toBe(BENEFIT_WORKS.length)
    for (const by of ['group', 'repository', 'person'] as const) expect(i18n.exists(goneKey(by))).toBe(true)
  })
})

describe('the hours', () => {
  test('are read as they are typed; what could mean two numbers is refused', () => {
    expect(['2', '1.5', '1,5', ' 2 ', '0.25', '100'].map(minutesOfHours)).toEqual([120, 90, 90, 120, 15, 6_000])
    expect(['', '1,400', '2h', '-1', '1.555', '1e2', '.5', '1.'].map(minutesOfHours)).toEqual(Array.from({ length: 8 }, () => null))
    expect(['9', '0', '6000'].map(minutesOf)).toEqual([9, 0, 6_000])
    expect(['', '9.5', '-1', '12345'].map(minutesOf)).toEqual([null, null, null, null])
  })
  test('an empty field is allowed; a wrong one says what to enter', () => {
    expect(hoursProblems({ request: '', look: ' ' }, 'en')).toEqual({})
    expect(hoursProblems({ request: '2', look: '0' }, 'en')).toEqual({})
    expect(Object.keys(hoursProblems({ request: '0', look: '6001' }, 'en'))).toEqual(['request', 'look'])
    expect(hoursProblems({ request: '101', look: '' }, 'en').request!.values).toEqual({ max: '100' })
    expect(hoursProblems({ request: 'two', look: '' }, 'en').request).toBeDefined()
  })
  test('what nobody touched stays to the minute, though the field has two digits', () => {
    const was = settings({ requestMinutes: 100 })
    expect(hoursForm(was)).toEqual({ request: '1.67', look: '9' })
    expect(hoursBody({ request: '1.67', look: '10' })).toEqual({ requestMinutes: 100, lookMinutes: 10 })
    for (let minutes = 1; minutes <= BENEFIT_LIMITS.requestMinutes; minutes++) if (minutesOfHours(hoursForm(settings({ requestMinutes: minutes })).request) !== minutes) throw new Error(`${minutes} minutes come back as another number`)
    expect(isHoursChanged(hoursForm(was), was)).toBe(false)
  })
  test('two texts for one number are no change, and an emptied field is one', () => {
    expect(isHoursChanged({ request: '2,0', look: '9' }, settings())).toBe(false)
    expect(isHoursChanged({ request: '', look: '9' }, settings())).toBe(true)
    expect(hoursBody({ request: '', look: '' })).toEqual({ requestMinutes: null, lookMinutes: null })
    expect(isHoursChanged({ request: '', look: '' }, settings({ requestMinutes: null, lookMinutes: null }))).toBe(false)
  })
  test('after somebody else saved: their value where nobody typed, and what was typed here', () => {
    const before = settings()
    const now = settings({ requestMinutes: 180, lookMinutes: 12, version: 4 })
    expect(hoursAfter({ request: '2', look: '20' }, before, now)).toEqual({ request: '3', look: '20' })
    expect(hoursAfter({ request: '5', look: '9' }, before, now)).toEqual({ request: '5', look: '12' })
  })
  test('the calculation of the target picture, and none without both values', () => {
    expect(hoursOf(212, settings())).toEqual({ merged: 212, requestHours: 2, lookHours: 31.8, hours: 392.2 })
    expect(hoursOf(0, settings())!.hours).toBe(0)
    // looking took longer than doing: less than nothing is said as it is
    expect(hoursOf(10, settings({ requestMinutes: 6, lookMinutes: 12 }))!.hours).toBe(-1)
    expect(hoursOf(5, settings({ lookMinutes: 0 }))!.hours).toBe(10)
    expect(hoursOf(212, settings({ requestMinutes: null }))).toBeNull()
    expect(hoursOf(212, settings({ lookMinutes: null }))).toBeNull()
  })
})

test('what the platform refuses is said in words', () => {
  const refused = (reason: string, code = 'conflict', status = 409) => benefitProblem({ code, status, details: { reason } })
  expect(refused('version_conflict')).toEqual({ key: 'web.benefit.problem.changedMeanwhile', isConflict: true })
  expect(refused('people_not_shown', 'forbidden', 403).key).toBe('web.benefit.problem.peopleNotShown')
  expect(i18n.exists(benefitProblem(new Error('x')).key)).toBe(true)
})
