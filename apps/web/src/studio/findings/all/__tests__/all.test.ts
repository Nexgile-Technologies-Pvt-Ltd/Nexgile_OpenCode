/** The words and the addresses of the page over the findings of all agents, the report, the list for auditors and who hears of findings (EVA-8). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { STUDIO_ALL_FINDINGS_LIMITS as L, STUDIO_CHAT_PROBLEMS, STUDIO_FINDING_CHATS, STUDIO_FINDINGS_ONLY, type StudioAgentOfFindings, type StudioFindingChat, type StudioFindingsPlace } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { matchStudioRoute, studioAllFindingsPath, studioFindingsPath } from '../../../paths'
import { askedOf as listOf } from '../../address'
import { agentFindingsPath, askedOf, askedPath, EVERYTHING, findingsAsked, isAsked, isOfList, queryOf } from '../address'
import { auditAskedOf } from '../AuditPage'
import { addressProblem } from '../ChatDialog'
import { choicesOf, firstChosen } from '../ManyDialog'
import { isBlank, reportAskedOf, reportPath } from '../ReportPage'
import { CHAT_KINDS, CHAT_PROBLEMS, chatName, daysWords, digestWhen, hourWords, LEFT_WORDS, nameOfAgent, NEWS_WORDS, nextOf, ONLY_WORDS, toldOf, trendOf, trendWords, waysWords, whenWords } from '../words'

const t = i18n.t.bind(i18n)
setupI18n()

// "today" and "tomorrow" are the reader's own
const zone = process.env.TZ
beforeAll(() => { process.env.TZ = 'UTC' })
afterAll(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone })

const id = (n: number) => `01934f5e-7a1b-4c3d-8e9f-${String(n).padStart(12, '0')}`
const NOW = Date.parse('2027-01-12T12:00:00.000Z')
const at = (hours: number) => new Date(NOW + hours * 3_600_000).toISOString()
type Look = NonNullable<StudioFindingsPlace['look']>
const look = (over: Partial<Look> = {}): Look => ({ isOn: true, every: 'day', afterLow: null, proposeFrom: 'high', nextAt: at(20), isLooking: false, limitId: null, ...over } as Look)
const place = (over: Partial<StudioFindingsPlace> = {}): StudioFindingsPlace => ({ runtime: { id: id(8), name: 'Head office' }, area: 'live', version: '1.2.0', silentSince: null, canLook: true, lookedAt: null, look: null, ...over })
const agent = (over: Partial<StudioAgentOfFindings> = {}): StudioAgentOfFindings => ({
  project: { id: id(4), title: 'Refunds' }, unit: null, agent: 'refunds', title: 'Refunds', owner: null, isThere: true, open: { critical: 0, high: 1, medium: 0, low: 0 }, back: 0, proposals: 0, needs: 0, late: 0, mine: 0, marks: null, runs: 12,
  places: [place()], morePlaces: 0, ...over,
})

describe('the address', () => {
  test('each page has one, and nothing else is one', () => {
    for (const [path, page] of [['findings', 'findings'], ['findings/all', 'findingsAll'], ['findings/messages', 'findingsMessages'], ['findings/report', 'findingsReport'], ['findings/audit', 'findingsAudit']] as const) {
      expect(matchStudioRoute(path), path).toEqual({ page })
      expect(matchStudioRoute(`${path}/`), path).toEqual({ page })
    }
    for (const wrong of ['findings/none', 'findings/all/more', 'findings/report/csv', 'findings/ALL']) expect(matchStudioRoute(wrong), wrong).toEqual({ page: 'notFound' })
  })
  test('what is asked for stands in it, comes back the same, and what nobody can choose is left out', () => {
    const all = { find: 'gift & <b>', unit: id(1), project: id(2), owner: 'nobody', severity: 'high', kind: 'tone', only: 'mine' } as const
    const path = askedPath('acme', all)
    expect(path).toStartWith(`${studioFindingsPath('acme')}?`)
    expect(askedOf(path.slice(path.indexOf('?')))).toEqual(all)
    expect(isAsked(all)).toBe(true)
    expect(askedOf('')).toEqual(EVERYTHING)
    expect(isAsked({ ...EVERYTHING, find: '  ' })).toBe(false)
    expect(askedPath('acme', { ...EVERYTHING, find: '  ' })).toBe(studioFindingsPath('acme'))
    expect(askedOf('?unit=../x&project=5&owner=<b>&severity=bad&kind=&only=none')).toEqual(EVERYTHING)
    expect(askedOf(`?project=${id(2).toUpperCase()}`).project).toBe(id(2))
    expect(askedOf(`?find=${'x'.repeat(500)}`).find).toHaveLength(200)
  })
  test('the service hears only what was chosen', () => {
    expect(queryOf(EVERYTHING)).toEqual({})
    expect(queryOf(askedOf(`?find=%20gift%20&unit=${id(1)}&only=back`))).toEqual({ q: 'gift', unitId: id(1), only: 'back' })
  })
  test('an address of the list as it was before still shows the list', () => {
    for (const old of ['?state=all', '?search=gift', '?state=']) expect(isOfList(old), old).toBe(true)
    for (const now of ['', '?find=state', `?project=${id(2)}`, '?only=mine']) expect(isOfList(now), now).toBe(false)
  })
  test('an agent leads to its own findings, with what was asked for on the page', () => {
    const path = agentFindingsPath('acme', { ...EVERYTHING, find: 'ref', unit: id(1), owner: 'nobody', severity: 'high', only: 'proposals' }, agent())
    expect(path).toStartWith(studioAllFindingsPath('acme'))
    expect(listOf(path.slice(path.indexOf('?')))).toEqual({ search: '', state: null, severity: 'high', kind: null, project: id(4), agent: 'refunds', unit: null, owner: null, only: 'proposals' })
    // a chip of the page is a filter of the list
    expect(findingsAsked({ ...EVERYTHING, only: 'critical' })).toMatchObject({ severity: 'critical', state: null, only: null })
    expect(findingsAsked({ ...EVERYTHING, only: 'back' })).toMatchObject({ severity: null, state: 'back', only: null })
    for (const only of ['mine', 'late'] as const) expect(findingsAsked({ ...EVERYTHING, only })).toMatchObject({ state: null, only })
    expect(findingsAsked({ ...EVERYTHING, only: 'open' })).toMatchObject({ state: null, only: null })
  })
  test('of the report and of the list for auditors', () => {
    expect(reportAskedOf('')).toEqual({ months: 6, unit: null, project: null })
    for (const wrong of ['?months=5', '?months=-3', '?months=x', '?months=1e9', '?unit=../x&project=<b>']) expect(reportAskedOf(wrong), wrong).toEqual({ months: 6, unit: null, project: null })
    const asked = { months: 24, unit: id(1), project: id(2) }
    const path = reportPath('acme', asked)
    expect(reportAskedOf(path.slice(path.indexOf('?')))).toEqual(asked)
    expect(reportPath('acme', { months: 6, unit: null, project: null })).toBe('/o/acme/studio/findings/report')
    // before the first look one sentence stands there, and no chart of zeros; a look that cost something and found nothing is a result
    const sums = { found: 0, critical: 0, repaired: 0, back: 0, days: null, lookUsd: '0', avoided: 0, avoidedUsd: null }
    const nothing = { sums, months: [], open: { critical: 0, high: 0, medium: 0, low: 0 }, late: 0 } as unknown as Parameters<typeof isBlank>[0]
    expect(isBlank(nothing)).toBe(true)
    for (const some of [{ found: 1 }, { repaired: 1 }, { lookUsd: '0.004' }]) expect(isBlank({ ...nothing, sums: { ...nothing.sums, ...some } }), JSON.stringify(some)).toBe(false)
    expect(isBlank({ ...nothing, open: { ...nothing.open, low: 1 } })).toBe(false)
    expect(auditAskedOf(`?project=${id(2)}&state=repaired&severity=critical`)).toEqual({ project: id(2), state: 'repaired', severity: 'critical' })
    expect(auditAskedOf('?project=x&state=gone&severity=bad')).toEqual({ project: null, state: null, severity: null })
  })
})

describe('the words', () => {
  test('every chip, message, chat, problem and reason has some', () => {
    const keys = [...Object.values(ONLY_WORDS), ...Object.values(NEWS_WORDS).flatMap(({ what, about }) => [what, about]), ...Object.values(CHAT_KINDS), ...Object.values(CHAT_PROBLEMS), ...Object.values(LEFT_WORDS)]
    for (const key of keys) expect(t(key), key).not.toBe(key)
    expect(Object.keys(ONLY_WORDS).toSorted()).toEqual([...STUDIO_FINDINGS_ONLY].toSorted())
    expect(Object.keys(CHAT_KINDS).toSorted()).toEqual([...STUDIO_FINDING_CHATS].toSorted())
    expect(Object.keys(CHAT_PROBLEMS).toSorted()).toEqual([...STUDIO_CHAT_PROBLEMS].toSorted())
  })
  test('when, as somebody would say it', () => {
    expect(whenWords(t, at(-1), NOW)).toBe('1 hour ago')
    expect(whenWords(t, at(-4), NOW)).toMatch(/^today \d+:\d\d\s[AP]M$/)
    expect(whenWords(t, at(2), NOW)).toMatch(/^\d+:\d\d\s[AP]M$/)
    expect(whenWords(t, at(20), NOW)).toMatch(/^tomorrow \d+:\d\d\s[AP]M$/)
    expect(whenWords(t, at(-28), NOW)).toMatch(/^yesterday \d+:\d\d\s[AP]M$/)
    expect(whenWords(t, at(-100), NOW)).toMatch(/^Jan 8, \d+:\d\d\s[AP]M$/)
    expect(whenWords(t, at(-600), NOW)).toMatch(/^Dec 18, 2026, \d+:\d\d\s[AP]M$/)
  })
  test('the name of an agent: its title, else its name in the package, and findings of no one agent say so', () => {
    expect(nameOfAgent(t, agent())).toBe('Refunds')
    expect(nameOfAgent(t, agent({ title: null }))).toBe('refunds')
    expect(nameOfAgent(t, agent({ title: null, agent: null }))).toBe(t('studio.findings.noAgent'))
  })
  test('how long a repair took', () => {
    expect([0, 0.02, 0.5, 1, 3.26, 12.7].map(daysWords)).toEqual(['1 hour', '1 hour', '12 hours', '1 day', '3.3 days', '13 days'])
  })
})

describe('the marks of judges', () => {
  const marks = (...means: Array<[number, number]>) => means.map(([mean, judged], n) => ({ day: `2027-01-${String(n + 1).padStart(2, '0')}`, mean, judged }))
  test('the trend compares the first and the last third, each run counted once', () => {
    expect(trendOf([])).toBeNull()
    expect(trendOf(marks([4, 1]))).toEqual({ from: 4, to: 4, trend: 'stays' })
    expect(trendOf(marks([4.5, 10], [4, 10], [3, 10]))).toEqual({ from: 4.5, to: 3, trend: 'falls' })
    expect(trendOf(marks([3, 10], [3, 10], [4, 10]))!.trend).toBe('rises')
    // one run of a bad day does not outweigh a hundred good ones
    expect(trendOf(marks([4.5, 50], [4.5, 50], [4.5, 9], [4.5, 9], [4.5, 100], [1, 1]))!.trend).toBe('stays')
    // a difference of 0.2 is one, a smaller one is chance
    expect(trendOf(marks([4.2, 5], [4, 5]))!.trend).toBe('falls')
    expect(trendOf(marks([4.19, 5], [4, 5]))!.trend).toBe('stays')
    expect(trendWords(t, trendOf(marks([4.5, 10], [3, 10]))!, 14)).toMatch(/4\.5.*3\.0/)
  })
})

describe('when its work is looked at next', () => {
  test('over all places: never, now, when a score falls, or the first of the times', () => {
    expect(nextOf([], NOW)).toBeNull()
    expect(nextOf([place(), place({ look: look({ isOn: false }) })], NOW)).toBeNull()
    expect(nextOf([place({ look: look({ nextAt: at(30) }) }), place({ look: look() })], NOW)).toEqual({ what: 'at', at: at(20) })
    expect(nextOf([place({ look: look({ nextAt: null, every: null }) })], NOW)).toEqual({ what: 'low' })
    for (const one of [look({ isLooking: true }), look({ nextAt: at(-1) })]) expect(nextOf([place({ look: look() }), place({ look: one })], NOW)).toEqual({ what: 'now' })
    // one that is off says nothing, also when its time is over
    expect(nextOf([place({ look: look({ isOn: false, nextAt: at(-1) }) }), place({ look: look() })], NOW)).toEqual({ what: 'at', at: at(20) })
  })
})

describe('the look for many agents', () => {
  test('an agent stands there once for each area; runs of no agent, and areas in which it neither is nor was looked at, do not', () => {
    const choices = choicesOf([agent({ places: [place(), place({ area: 'test' }), place({ area: 'old', version: null })] }), agent({ agent: null, title: null })])
    expect(choices.map(({ place: { area } }) => area)).toEqual(['live', 'test'])
    expect(new Set(choices.map(({ key }) => key)).size).toBe(2)
    expect(choicesOf([agent({ places: [place({ version: null, look: look() })] })])).toHaveLength(1)
  })
  test('those that nobody looks at yet are chosen first, and never more than go at once', () => {
    const choices = choicesOf([agent({ places: [place(), place({ area: 'shut', canLook: false }), place({ area: 'on', look: look() }), place({ area: 'off', look: look({ isOn: false }) })] })])
    const chosen = firstChosen(choices)
    expect(choices.filter(({ key }) => chosen.has(key)).map(({ place: { area } }) => area)).toEqual(['live', 'off'])
    const many = Array.from({ length: L.many + 5 }, (_, n) => agent({ agent: `agent-${n}` }))
    expect(firstChosen(choicesOf(many)).size).toBe(L.many)
  })
})

describe('who hears of findings', () => {
  const chat = (over: Partial<StudioFindingChat> = {}) => ({ id: id(5), kind: 'teams', name: 'Agents', isOn: true, tells: ['critical'], ...over }) as StudioFindingChat
  const [off, on] = [{ inApp: false, email: false }, { inApp: true, email: true }]
  const mine = { critical: off, back: off, given: { inApp: true, email: false }, digest: { inApp: false, email: true, every: 'week', atHour: 8 } } as never
  const fixed = { critical: on, back: off, given: off, digest: off } as never
  test('what is fixed for everybody arrives, whatever the person chose, and so does each chat that hears of it', () => {
    const chats = [chat(), chat({ id: id(6), kind: 'webhook', name: 'Ours', isOn: false }), chat({ id: id(7), kind: 'slack', name: 'Night', tells: ['digest'] })]
    const critical = toldOf({ mine, fixed, chats }, 'critical')
    expect(critical).toMatchObject({ inApp: true, email: true, isFixed: true })
    expect(waysWords(t, critical)).toBe(`${t('studio.findings.told.noticeAndEmail')}, ${chatName(t, chat())}`)
    expect(waysWords(t, toldOf({ mine, fixed, chats }, 'back'))).toBe(t('studio.findings.told.notAtAll'))
    expect(waysWords(t, toldOf({ mine, fixed, chats }, 'digest'))).toBe(`${t('studio.findings.told.email')}, ${chatName(t, { kind: 'slack', name: 'Night' })}`)
    // what is given to one person is told to no chat
    expect(toldOf({ mine, fixed, chats: [chat({ tells: ['critical', 'given' as never] })] }, 'given')).toMatchObject({ inApp: true, email: false, isFixed: false, chats: [] })
  })
  test('when the digest comes', () => {
    expect(hourWords(8)).toMatch(/^8:00\sAM$/)
    expect(hourWords(0)).toMatch(/^12:00\sAM$/)
    expect(digestWhen(t, { every: 'day', atHour: 8 })).toContain(hourWords(8))
    expect(digestWhen(t, { every: 'week', atHour: 8 })).not.toBe(digestWhen(t, { every: 'day', atHour: 8 }))
  })
  test('a message goes to an address with https and without a password in it', () => {
    for (const right of ['https://hooks.example.test/a', '  https://chat.example.test:8443/x?y=1 ']) expect(addressProblem(right), right).toBeNull()
    for (const wrong of ['', 'hooks.example.test', 'http://hooks.example.test/a', 'ftp://x.test', 'https://user:pass@x.test/a', 'https://user@x.test', 'javascript:alert(1)']) expect(t(addressProblem(wrong)!), wrong).not.toStartWith('studio.')
  })
})
