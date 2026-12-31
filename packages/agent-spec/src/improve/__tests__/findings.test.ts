import { describe, expect, it } from 'bun:test'
import { casesOf, type Finding, findingSeverity, type HowBad, isGrowing, takeReport, wantsProposal, type ReportWork } from '../findings.ts'
import type { MoreOfGroup, WrongGroup } from '../orders.ts'

const plain: HowBad = { kind: 'value', cases: 6, runs: 1_000, isGrowing: false, isMoney: false, worst: null }
const bad = (more: Partial<HowBad> = {}) => findingSeverity({ ...plain, ...more })

describe('how bad a finding is', () => {
  it('goes by what it is, and by what speaks for it', () => {
    expect(bad()).toEqual({ severity: 'medium', because: ['kind'] })
    expect(bad({ kind: 'tone' })).toEqual({ severity: 'low', because: ['kind'] })
    expect(bad({ isMoney: true })).toEqual({ severity: 'high', because: ['money'] })
    expect(bad({ isMoney: true, isGrowing: true })).toEqual({ severity: 'high', because: ['money', 'growing'] })
    expect(bad({ isMoney: true, isGrowing: true, runs: 60 })).toEqual({ severity: 'critical', because: ['money', 'growing', 'share'] })
    expect(bad({ runs: 61 }).because).toEqual(['kind'])
    expect(bad({ runs: 0 }).because).toEqual(['kind'])
  })
  it('takes a slow or a rude answer no worse where the agent pays', () => {
    for (const kind of ['tone', 'slow', 'dear'] as const) expect(bad({ kind, isMoney: true }).because).toEqual(['kind'])
    for (const kind of ['goal', 'tool', 'value', 'sources', 'outdated', 'other'] as const) expect(bad({ kind, isMoney: true }).severity).toBe('high')
  })
  it('says less with one or two cases, and never less than a judge has said', () => {
    expect(bad({ cases: 2 })).toEqual({ severity: 'low', because: ['few'] })
    expect(bad({ cases: 2, runs: 4 })).toEqual({ severity: 'low', because: ['few'] })
    expect(bad({ cases: 1, isMoney: true })).toEqual({ severity: 'medium', because: ['money', 'few'] })
    expect(bad({ cases: 1, worst: 'critical' })).toEqual({ severity: 'critical', because: ['judge'] })
    expect(bad({ worst: 'low' })).toEqual({ severity: 'medium', because: ['kind'] })
  })
  it('sees when there is more of it than in the days before', () => {
    const days = (...cases: number[]) => cases.flatMap((n, at) => (n === 0 ? [] : [{ day: `2027-01-0${at + 1}`, cases: n }]))
    expect(isGrowing(days(1, 0, 0, 1, 1, 1), '2027-01-06')).toBe(true)
    expect(isGrowing(days(1, 1, 1, 1, 1, 1), '2027-01-06')).toBe(false)
    expect(isGrowing(days(0, 0, 0, 0, 1, 1), '2027-01-06')).toBe(false)
    expect(isGrowing(days(2, 2, 2, 3, 3, 3), '2027-01-06')).toBe(false)
    expect(isGrowing(days(2, 2, 2, 3, 3, 4), '2027-01-06')).toBe(true)
    // what ended a week ago does not grow
    expect(isGrowing(days(5, 9), '2027-01-09')).toBe(false)
  })
})

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const more = (over: Partial<MoreOfGroup> = {}): MoreOfGroup => ({
  kind: 'value', first: '2027-01-04T08:00:00.000Z', last: '2027-01-05T08:00:00.000Z', days: [{ day: '2027-01-04', cases: 4 }, { day: '2027-01-05', cases: 2 }],
  versions: [{ version: '1.0.0', cases: 6, last: '2027-01-05T08:00:00.000Z' }], examples: [], worst: null, isMoney: false, ...over,
})
const group = (n: number, over: Partial<MoreOfGroup> = {}, rest: Partial<WrongGroup> = {}): WrongGroup => ({
  id: uuid(n), name: `Mistake ${n}`, cause: 'instructions', cases: 6, from: { low_score: 6, mark: 0, repair: 0, said_no: 0, test: 0, error: 0, asked_again: 0, handed_over: 0 }, agent: 'refunds', since: null, last: '2027-01-05', more: more(over), ...rest,
})
const work = (over: Partial<ReportWork> = {}): ReportWork => {
  let n = 0
  return { today: '2027-01-05', newId: () => `finding-${++n}`, hasVersion: () => null, takenBack: () => null, runsSince: () => 1_000, ...over }
}
const first = (): Finding => takeReport([], { groups: [group(1)] }, work())[0]!.finding

describe('what a report makes of the findings', () => {
  it('opens one for each group of real work, with its history', () => {
    const [taken, ...others] = takeReport([], { groups: [group(1), group(2, {}, { more: null }), group(3, {}, { more: undefined })] }, work())
    expect(others).toEqual([])
    expect(taken).toMatchObject({ isNew: true, joined: [], steps: [{ what: 'opened', cases: 6 }, { what: 'severity', severity: 'medium', because: ['growing'] }].map((step) => (step.what === 'severity' ? { ...step, severity: 'high' } : step)) })
    expect(taken!.finding).toMatchObject({ id: 'finding-1', group: uuid(1), state: 'new', severity: 'high', first: '2027-01-04T08:00:00.000Z', kind: 'value' })
  })
  it('adds to the same finding the week after, and says nothing when nothing is new', () => {
    const was = first()
    const [same] = takeReport([was], { groups: [group(1)] }, work())
    expect(same).toMatchObject({ isNew: false, steps: [], finding: { id: was.id, state: 'new' } })
    // the Runtime looks 30 days back, or has deleted the records of the first week
    const [later] = takeReport([{ ...was, state: 'seen' }], { groups: [group(1, { first: '2027-01-11T08:00:00.000Z', last: '2027-01-11T09:00:00.000Z', days: [{ day: '2027-01-11', cases: 3 }] })] }, work({ today: '2027-01-11' }))
    expect(later!.finding).toMatchObject({ id: was.id, state: 'seen', first: was.first, last: '2027-01-11T09:00:00.000Z' })
    expect(casesOf(later!.finding)).toBe(9)
  })
  it('never counts a day twice, and never less than it was told', () => {
    const [again] = takeReport([first()], { groups: [group(1, { days: [{ day: '2027-01-04', cases: 1 }, { day: '2027-01-05', cases: 5 }] })] }, work())
    expect(again!.finding.days).toEqual([{ day: '2027-01-04', cases: 4 }, { day: '2027-01-05', cases: 5 }])
  })
  it('keeps the kind and the worst word of a judge, whatever is said later', () => {
    const [was] = takeReport([], { groups: [group(1, { worst: 'critical' })] }, work())
    const [now] = takeReport([was!.finding], { groups: [group(1, { kind: 'other', worst: null })] }, work())
    expect(now!.finding).toMatchObject({ kind: 'value', worst: 'critical', severity: 'critical' })
  })
  it('is one finding when the Runtime finds out that two groups are the same', () => {
    const [a, b] = takeReport([], { groups: [group(1), group(2, { first: '2027-01-02T08:00:00.000Z', days: [{ day: '2027-01-02', cases: 1 }] })] }, work()).map(({ finding }) => finding)
    const told = { groups: [group(1, { days: [{ day: '2027-01-04', cases: 4 }, { day: '2027-01-05', cases: 3 }] })], joined: [{ from: uuid(2), into: uuid(1) }] }
    const [one, ...rest] = takeReport([a!, { ...b!, state: 'seen' }], told, work())
    expect(rest).toEqual([])
    // the older one goes on, with what people said to it
    expect(one).toMatchObject({ isNew: false, joined: [a!.id], steps: [{ what: 'joined', name: 'Mistake 1' }, { what: 'severity', severity: 'high', because: ['growing'] }], finding: { id: b!.id, group: uuid(1), state: 'seen', first: '2027-01-02T08:00:00.000Z' } })
    expect(one!.finding.days).toEqual([{ day: '2027-01-02', cases: 1 }, { day: '2027-01-04', cases: 4 }, { day: '2027-01-05', cases: 3 }])
    // one that does not matter and one that is open are open together
    const [open] = takeReport([a!, { ...b!, state: 'dismissed', dismissed: { cases: 1, severity: 'low' } }], told, work())
    expect(open!.finding).toMatchObject({ id: b!.id, state: 'new', dismissed: null })
    // a group that went into one that went into another one
    const [far] = takeReport([b!], { groups: [group(3)], joined: [{ from: uuid(2), into: uuid(1) }, { from: uuid(1), into: uuid(3) }] }, work())
    expect(far!.finding).toMatchObject({ id: b!.id, group: uuid(3) })
  })
})

describe('a finding that was done with', () => {
  const repaired = (version: number | null): Finding => ({ ...first(), state: 'repaired', repaired: { at: '2027-01-06T12:00:00.000Z', version, seen: ['1.0.0'] } })
  const seenIn = (...versions: Array<[version: string, last: string]>) => ({ groups: [group(1, { last: versions[0]![1], versions: versions.map(([version, last]) => ({ version, last, cases: 1 })) })] })
  const look = (was: Finding, report: Parameters<typeof takeReport>[1], hasVersion: ReportWork['hasVersion'] = () => null, takenBack: ReportWork['takenBack'] = () => null) =>
    takeReport([was], report, work({ today: '2027-01-08', hasVersion, takenBack }))[0]!
  it('stays repaired while only an older release makes the mistake', () => {
    const old = look(repaired(7), seenIn(['1.0.0', '2027-01-08T08:00:00.000Z']), (release) => release !== '1.0.0')
    expect(old.finding).toMatchObject({ state: 'repaired', repaired: { version: 7 } })
    expect(old.steps.some(({ what }) => what === 'back')).toBe(false)
  })
  it('opens again with its history when a release with the repair makes it', () => {
    const back = look(repaired(7), seenIn(['1.1.0', '2027-01-08T08:00:00.000Z'], ['1.0.0', '2027-01-08T07:00:00.000Z']), (release) => release === '1.1.0')
    expect(back.steps).toContainEqual({ what: 'back', because: 'release', version: '1.1.0', cases: 6 })
    expect(back.finding).toMatchObject({ id: repaired(7).id, state: 'back', repaired: null })
  })
  it('opens again when the release with the repair was taken back and the older one goes on with the mistake', () => {
    const since = (moment: string, ...versions: Parameters<typeof seenIn>) => look(repaired(7), seenIn(...versions), () => false, (version) => (version === 7 ? moment : null))
    const back = since('2027-01-08T09:00:00.000Z', ['1.0.0', '2027-01-08T10:00:00.000Z'])
    expect(back.steps).toContainEqual({ what: 'back', because: 'taken_back', version: '1.0.0', cases: 6 })
    expect(back.finding).toMatchObject({ id: repaired(7).id, state: 'back', repaired: null })
    // what happened before that says nothing: the repair was at work then
    expect(since('2027-01-08T09:00:00.000Z', ['1.0.0', '2027-01-08T08:00:00.000Z']).finding.state).toBe('repaired')
    // and it was repaired only after the release was gone
    expect(since('2027-01-05T09:00:00.000Z', ['1.0.0', '2027-01-06T11:00:00.000Z']).finding.state).toBe('repaired')
  })
  it('goes by the releases of before when nobody knows where one comes from', () => {
    expect(look(repaired(7), seenIn(['1.0.0', '2027-01-08T08:00:00.000Z'])).finding.state).toBe('repaired')
    expect(look(repaired(7), seenIn(['9.0.0', '2027-01-08T08:00:00.000Z'])).finding.state).toBe('back')
  })
  it('opens again after the moment at which somebody repaired it elsewhere', () => {
    expect(look(repaired(null), seenIn(['1.0.0', '2027-01-06T11:00:00.000Z'])).finding.state).toBe('repaired')
    expect(look(repaired(null), seenIn(['1.0.0', '2027-01-06T13:00:00.000Z'])).steps).toContainEqual({ what: 'back', because: 'time', version: '1.0.0', cases: 6 })
  })
  it('matters again when it did not matter and is much more, or worse', () => {
    const dismissed = (cases: number, severity: Finding['severity'] = 'high'): Finding => ({ ...first(), state: 'dismissed', dismissed: { cases, severity } })
    const grown = (cases: number) => ({ groups: [group(1, { days: [{ day: '2027-01-04', cases }] })] })
    expect(look(dismissed(6), grown(9)).finding.state).toBe('dismissed')
    expect(look(dismissed(6), grown(12)).steps).toContainEqual({ what: 'back', because: 'grew', version: null, cases: 14 })
    expect(look(dismissed(1), grown(4)).finding.state).toBe('back')
    expect(look(dismissed(2), grown(4)).finding.state).toBe('dismissed')
    expect(look(dismissed(6), { groups: [group(1, { worst: 'critical' })] }).finding).toMatchObject({ state: 'back', dismissed: null, severity: 'critical' })
  })
})

describe('a proposal by itself', () => {
  it('is made for what is bad enough and what nobody is at', () => {
    const one = first()
    expect(wantsProposal(one, 'high')).toBe(true)
    expect(wantsProposal(one, 'critical')).toBe(false)
    expect(wantsProposal({ ...one, severity: 'medium' }, 'high')).toBe(false)
    expect(wantsProposal({ ...one, severity: 'medium' }, 'low')).toBe(true)
    for (const state of ['working', 'repaired', 'dismissed'] as const) expect(wantsProposal({ ...one, state }, 'high')).toBe(false)
    for (const state of ['seen', 'back'] as const) expect(wantsProposal({ ...one, state }, 'high')).toBe(true)
    expect(wantsProposal({ ...one, severity: 'critical', days: [{ day: '2027-01-05', cases: 1 }] }, 'high')).toBe(false)
  })
})
