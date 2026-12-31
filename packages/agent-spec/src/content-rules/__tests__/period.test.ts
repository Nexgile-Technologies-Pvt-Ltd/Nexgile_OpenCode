/** GRD-1: how it stood with a set in a time, out of what the Runtimes told of each day. */
import { describe, expect, test } from 'bun:test'
import {
  addsOf, answerOfPoint, dayAfter, daysBetween, findLawSet, keeps, type LawSetId, nothingSeen, PERIOD_VERDICTS, PeriodCount, type PeriodDay, type PeriodOf, pointKey, pointsInPeriod, pointsOfSet, type RuleInPeriod, type SetInUse,
  WRONG_DAYS,
} from '../index.ts'

const NOW = '2026-12-01T10:00:00.000Z'
const AREA = { area: 'finance', from: '2026-11-01', settled: '2026-11-02', last: '2026-11-30' }
/** What holds in every area that has nothing wrong. */
const GOOD: NonNullable<PeriodDay['facts']> = {
  rules_version: [3, 3], record_days: [3650, 3650], session_hours: [8, 8], idle_minutes: [15, 15], requests_late: [0, 0], plain_lines: [0, 0], key_age_days: [3, 3], secret_age_days: [10, 10], access_key_days: [30, 30], unused_keys: [0, 0], people_away_days: [9, 9], unused_people: [0, 0],
  administrators: [2, 2], mixed_duties: [0, 0], record_copies: [1, 1], record_stream: [1, 1], alerts_on: [4, 4], budgets_on: [2, 2], files_unscanned: [0, 0], network_limited: [1, 1], class_rules: [2, 2], clock_off_seconds: [0, 0],
}
const COUNTS: NonNullable<PeriodDay['counts']> = { runs: [30, null], texts: [12, 0], approvals: [3, 0], decisions: [9, null], settings: [1, 0], keys: [0, null], roles: [0, null], releases: [1, 0], lists: [24, 0], sign_ins: [5, 0], faults: [0, 0], stops: [0, null], answers: [0, null], deleted: [0, null] }
const dayOf = (day: string, more: Partial<PeriodDay> = {}): PeriodDay => ({ area: 'finance', day, counts: COUNTS, facts: GOOD, whole: true, ...more })
const month = (more: (day: string) => Partial<PeriodDay> | null = () => ({})): PeriodDay[] => Array.from({ length: 30 }, (_, at) => dayAfter('2026-11-01', at)).flatMap((day) => {
  const one = more(day)
  return one === null ? [] : [dayOf(day, one)]
})
function look(id: LawSetId, days: PeriodDay[], { answers, ...more }: Partial<PeriodOf> = {}): { count: PeriodCount; rules: RuleInPeriod[]; of(rule: string): RuleInPeriod } {
  const set = findLawSet(id)
  const count = new PeriodCount({ set, answers, firstVersion: 3, areas: [AREA], keepsIn: (version, rule) => (version > 9 ? null : version >= 3 && keeps(addsOf(set), rule.held.by === 'texts' ? rule.held.adds : {})), seen: nothingSeen(NOW), ...more })
  for (const day of days) count.add(day)
  const rules = count.rules()
  return { count, rules, of: (rule) => rules.find((one) => one.rule.id === rule)! }
}
const ruleWith = (id: LawSetId, by: string, fact?: string): string => findLawSet(id).rules.find(({ held }) => held.by === by && (fact === undefined || ('fact' in held && held.fact === fact)))!.id

test('days follow each other over months, leap days and the days on which the clocks change', () => {
  expect(dayAfter('2028-02-28')).toBe('2028-02-29')
  expect(dayAfter('2026-12-31')).toBe('2027-01-01')
  expect(dayAfter('2026-10-24', 2)).toBe('2026-10-26')
  expect(dayAfter('2026-03-01', -1)).toBe('2026-02-28')
  expect(daysBetween('2026-11-01', '2026-11-30')).toBe(30)
  expect(daysBetween('2026-11-01', '2026-11-01')).toBe(1)
  expect(daysBetween('2026-11-02', '2026-11-01')).toBe(0)
})

describe('a month in which everything was right', () => {
  test.each(['soc2', 'iso-27001', 'pci-dss', 'ccpa', 'fedramp', 'mas', 'pdpa-sg', 'privacy-au', 'ism', 'pspf', 'irap', 'gdpr', 'hipaa', 'finance', 'eu-ai-act'] as const)('%s: each rule that the program can prove held', (id) => {
    const { rules } = look(id, month())
    for (const { rule, verdict, why, areas } of rules) {
      const { by } = rule.held
      if (by === 'person') expect({ rule: rule.id, verdict, why }).toEqual({ rule: rule.id, verdict: 'needs_answer', why: 'not_answered' })
      else if (by === 'groups') expect({ rule: rule.id, verdict, why }).toEqual({ rule: rule.id, verdict: 'not_proven', why: 'no_project' })
      else {
        expect({ rule: rule.id, verdict, why }).toEqual({ rule: rule.id, verdict: 'held', why: null })
        expect(areas).toMatchObject([{ area: 'finance', right: 30, wrong: 0, missing: 0, wrongDays: [] }])
      }
    }
  })

  test('the numbers of the days are added up, and what cannot be an exception says so', () => {
    const { rules } = look('pci-dss', month())
    const proof = new Map(rules.flatMap((rule) => rule.proof).map((one) => [one.kind, one]))
    expect(proof.get('texts')).toEqual({ kind: 'texts', count: 360, exceptions: 0 })
    expect(proof.get('runs')).toEqual({ kind: 'runs', count: 900, exceptions: null })
  })

  test('the numbers of all areas are added up', () => {
    const areas = [AREA, { ...AREA, area: 'sales' }]
    const { rules } = look('soc2', [...month(), ...month().map((day) => ({ ...day, area: 'sales' })), dayOf('2026-11-03', { area: 'nobody-asked' })], { areas })
    const rule = rules.find(({ rule: { proof } }) => proof.includes('runs'))!
    expect(rule.proof.find(({ kind }) => kind === 'runs')).toEqual({ kind: 'runs', count: 1800, exceptions: null })
    expect(rule.areas.map(({ area }) => area)).toEqual(['finance', 'sales'])
  })
})

describe('a setting', () => {
  const id = ruleWith('soc2', 'fact', 'plain_lines')
  test('that was wrong for a part of one day broke the rule, and the day is named', () => {
    const { of } = look('soc2', month((day) => (day === '2026-11-12' ? { facts: { ...GOOD, plain_lines: [0, 1] } } : {})))
    expect(of(id)).toMatchObject({ verdict: 'broken', why: 'wrong_days', where: ['finance'], areas: [{ right: 29, wrong: 1, missing: 0, wrongDays: ['2026-11-12'], value: [0, 1] }] })
  })
  test('that is wrong every day names the first ones and counts all', () => {
    const areas = [{ ...AREA, from: '2026-01-01', settled: '2026-01-02' }]
    const days = Array.from({ length: daysBetween('2026-01-01', '2026-11-30') }, (_, at) => dayOf(dayAfter('2026-01-01', at), { facts: { ...GOOD, plain_lines: [2, 2] } }))
    const [area] = look('soc2', days, { areas }).of(id).areas
    expect(area).toMatchObject({ right: 0, wrong: 334, missing: 0 })
    expect(area!.wrongDays).toEqual(Array.from({ length: WRONG_DAYS }, (_, at) => dayAfter('2026-01-01', at)))
  })
  test('that was too small and too large on one day is wrong on one day', () => {
    const { of } = look('iso-27001', month((day) => (day === '2026-11-20' ? { facts: { ...GOOD, administrators: [1, 40] } } : {})))
    expect(of(ruleWith('iso-27001', 'fact', 'administrators')).areas[0]).toMatchObject({ wrong: 1, value: [1, 40] })
  })
  test('without an end is long enough where a rule asks for a least, and never short enough', () => {
    const forEver = month(() => ({ facts: { ...GOOD, record_days: [null, null] } }))
    expect(look('soc2', forEver).of(ruleWith('soc2', 'days')).verdict).toBe('held')
    const ends = findLawSet('gdpr').rules.find(({ held }) => held.by === 'days' && 'ends' in held)!.id
    expect(look('gdpr', forEver).of(ends)).toMatchObject({ verdict: 'broken', areas: [{ wrong: 30, value: [null, null] }] })
    expect(look('gdpr', month()).of(ends).verdict).toBe('held')
  })
  test('is looked at with the number of the organisation', () => {
    const own = findLawSet('soc2').rules.find(({ held }) => held.by === 'fact' && held.own && 'most' in held && held.fact === 'key_age_days')!
    const days = month(() => ({ facts: { ...GOOD, key_age_days: [100, 129] } }))
    expect(look('soc2', days).of(own.id).verdict).toBe('held')
    expect(look('soc2', days, { answers: { [own.id]: { says: 'yes', value: 120 } } }).of(own.id)).toMatchObject({ verdict: 'broken' })
  })
  test('that somebody says is not about them is not asked for', () => {
    const { of } = look('soc2', [], { answers: { [id]: { says: 'not_ours', words: 'We have no lines.' } } })
    expect(of(id)).toMatchObject({ verdict: 'not_ours', why: null, where: [] })
  })
})

describe('days of which nobody told', () => {
  const program = ruleWith('soc2', 'program')
  test('two days without a word: what is about each day is not proven, and the days are named', () => {
    const { count, of } = look('soc2', month((day) => (['2026-11-18', '2026-11-19'].includes(day) ? null : {})))
    expect(count.missing('finance')).toEqual([{ from: '2026-11-18', to: '2026-11-19' }])
    for (const rule of [program, ruleWith('soc2', 'texts'), ruleWith('soc2', 'fact'), ruleWith('soc2', 'days')]) expect(of(rule)).toMatchObject({ verdict: 'not_proven', why: 'days_missing', where: ['finance'], areas: [{ right: 28, missing: 2, wrong: 0 }] })
  })
  test('a day that was told before it was over does not prove the day', () => {
    const { count, of } = look('soc2', month((day) => (day === '2026-11-30' ? { whole: false } : {})))
    expect(count.missing('finance')).toEqual([{ from: '2026-11-30', to: '2026-11-30' }])
    expect(of(program).verdict).toBe('not_proven')
  })
  test('a day on which no program looked at the settings proves the record alone', () => {
    const { of } = look('soc2', month((day) => (day === '2026-11-05' ? { facts: null } : {})))
    expect(of(program).verdict).toBe('held')
    expect(of(ruleWith('soc2', 'fact'))).toMatchObject({ verdict: 'not_proven', areas: [{ missing: 1 }] })
  })
  test('a day that a newer Runtime tells without one of the numbers is missing for that rule alone', () => {
    const { plain_lines: _, ...others } = GOOD
    const { of } = look('iso-27001', month((day) => (day === '2026-11-05' ? { facts: others } : {})))
    expect(of(ruleWith('iso-27001', 'fact', 'plain_lines'))).toMatchObject({ verdict: 'not_proven', areas: [{ missing: 1 }] })
    expect(of(ruleWith('iso-27001', 'fact', 'administrators')).verdict).toBe('held')
  })
  test('a wrong day counts more than a missing one', () => {
    const { of } = look('soc2', month((day) => (day === '2026-11-18' ? null : day === '2026-11-19' ? { facts: { ...GOOD, plain_lines: [1, 1] } } : {})))
    expect(of(ruleWith('soc2', 'fact', 'plain_lines'))).toMatchObject({ verdict: 'broken', why: 'wrong_days' })
  })
  test('nothing at all: not one rule about days held', () => {
    const { rules, count } = look('soc2', [])
    expect(count.missing('finance')).toEqual([{ from: '2026-11-02', to: '2026-11-30' }])
    expect(rules.filter(({ verdict }) => verdict === 'held')).toEqual([])
  })
  test('no area: nobody can say', () => {
    const { of, count } = look('soc2', [], { areas: [] })
    expect(of(program)).toMatchObject({ verdict: 'not_proven', why: 'no_area' })
    expect(count.missing('finance')).toEqual([])
  })
  test('a time in which no day is over yet: until somebody tells, nothing is proven, and one day so far is', () => {
    const areas = [{ area: 'finance', from: '2026-12-01', settled: '2026-12-01', last: '2026-11-30' }]
    expect(look('soc2', [], { areas }).of(program)).toMatchObject({ verdict: 'not_proven', why: 'nothing_told' })
    expect(look('soc2', [dayOf('2026-12-01', { whole: false })], { areas }).of(program)).toMatchObject({ verdict: 'held', areas: [{ right: 1, missing: 0 }] })
  })
})

describe('a set that was switched on in the middle of the month', () => {
  const areas = [{ area: 'finance', from: '2026-11-15', settled: '2026-11-16', last: '2026-11-30' }]
  test('days before it are no part, right or wrong', () => {
    const { of } = look('soc2', month((day) => (day < '2026-11-15' ? { facts: { ...GOOD, plain_lines: [5, 5], rules_version: [1, 1] } } : {})), { areas })
    expect(of(ruleWith('soc2', 'fact', 'plain_lines'))).toMatchObject({ verdict: 'held', areas: [{ right: 16, wrong: 0, missing: 0 }] })
    expect(of(ruleWith('soc2', 'program')).proof.find(({ kind }) => kind === 'runs')?.count ?? 480).toBe(480)
  })
  test('on its first day the version before says nothing against it, and the day after it does', () => {
    const texts = ruleWith('soc2', 'texts')
    const with2 = (until: string) => look('soc2', month((day) => ({ facts: { ...GOOD, rules_version: day < until ? [2, 2] : day === until ? [2, 3] : [3, 3] } })), { areas }).of(texts)
    expect(with2('2026-11-15')).toMatchObject({ verdict: 'held', areas: [{ right: 16, wrong: 0 }] })
    expect(with2('2026-11-16')).toMatchObject({ verdict: 'broken', areas: [{ wrong: 1, wrongDays: ['2026-11-16'] }] })
  })
})

describe('the version of the rules', () => {
  const texts = ruleWith('pci-dss', 'texts')
  const versions = (range: [number, number], keepsIn?: PeriodOf['keepsIn']) => look('pci-dss', month((day) => (day === '2026-11-10' ? { facts: { ...GOOD, rules_version: range } } : {})), keepsIn && { keepsIn }).of(texts)
  test('an area that takes none has nothing of it', () => expect(versions([0, 0])).toMatchObject({ verdict: 'broken', areas: [{ wrongDays: ['2026-11-10'] }] }))
  test('one in the middle of the day without the rule breaks it, and a number that nobody signed does not', () => {
    expect(versions([3, 5], (version) => version !== 4)).toMatchObject({ verdict: 'broken' })
    expect(versions([3, 5], (version) => (version === 4 ? null : true))).toMatchObject({ verdict: 'held' })
  })
  test('one that nobody knows proves nothing', () => expect(versions([12, 12])).toMatchObject({ verdict: 'not_proven', why: 'days_missing' }))
  test('a Runtime that tells of a billion versions costs no time', () => {
    let asked = 0
    versions([3, 1_000_000_000], () => { asked++; return true })
    expect(asked).toBeLessThan(5_000)
  })
})

test('exceptions of the record are named, and a broken setting counts more than they do', () => {
  const rule = findLawSet('pci-dss').rules.find(({ held, proof }) => held.by === 'texts' && proof.includes('texts'))!.id
  const { of } = look('pci-dss', month((day) => (day === '2026-11-07' ? { counts: { ...COUNTS, texts: [12, 2] } } : {})))
  expect(of(rule)).toMatchObject({ verdict: 'exceptions', why: null, proof: expect.arrayContaining([{ kind: 'texts', count: 360, exceptions: 2 }]) })
})

describe('what only a person can say', () => {
  const again = findLawSet('soc2').rules.find(({ held }) => held.by === 'person' && held.again !== undefined)!
  const answered = (answer: NonNullable<SetInUse['answers']>[string]) => look('soc2', month(), { answers: { [again.id]: answer } }).of(again.id)
  test('stands as somebody said it, and an answer gets old', () => {
    expect(answered({ says: 'yes', words: 'Done.', at: '2026-11-20T10:00:00.000Z' })).toMatchObject({ verdict: 'said', why: null })
    expect(answered({ says: 'yes', at: '2020-11-20T10:00:00.000Z' })).toMatchObject({ verdict: 'needs_answer', why: 'answer_old' })
    expect(answered({ says: 'no', at: '2026-11-20T10:00:00.000Z' })).toMatchObject({ verdict: 'broken', why: 'said_no' })
    expect(answered({ says: 'not_ours', words: 'We have no building.' })).toMatchObject({ verdict: 'not_ours' })
  })
})

test('every point of a standard is in the report, and stands as the worst of its rules', () => {
  const set = findLawSet('pci-dss')
  const id = set.rules.find(({ held }) => held.by === 'fact' && held.fact === 'plain_lines')!
  const yours = pointsOfSet(set).filter(({ list, rules }) => list === 'yours' && rules.length === 0)
  const answers: SetInUse['answers'] = { [answerOfPoint(yours[0]!.id)]: { says: 'yes', words: 'With the provider of the building.' }, [answerOfPoint(yours[1]!.id)]: { says: 'no' }, [answerOfPoint(yours[2]!.id)]: { says: 'not_ours', words: 'No shops.' } }
  const points = pointsInPeriod(set, look('pci-dss', month(() => ({ facts: { ...GOOD, plain_lines: [1, 1] } }))).rules, answers)
  expect(points.map((point) => point.id)).toEqual([...set.points!.all])
  const at = (point: string) => points.find((one) => one.id === point)!.verdict
  for (const point of id.points!) expect(at(point), point).toBe('broken')
  expect([at(yours[0]!.id), at(yours[1]!.id), at(yours[2]!.id), at(yours[3]!.id)]).toEqual(['said', 'broken', 'not_ours', 'needs_answer'])
  for (const { list, verdict } of points) expect(verdict === null).toBe(list === 'not_touched')
  for (const { verdict } of points) if (verdict !== null) expect(PERIOD_VERDICTS).toContain(verdict)
  expect(pointKey(yours[0]!.id)).toMatch(/^[a-z0-9-]+$/)
})
