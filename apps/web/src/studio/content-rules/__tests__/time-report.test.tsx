/** The report for a time (GRD-1): which days it is about, and what the page says of them. In the browser: apps/web/e2e/studio/laws.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { dayAfter, daysBetween, findLawSet, pointsOfSet } from '@nexgile/agent-spec/content-rules'
import { STUDIO_PERIOD_VERDICTS, StudioContentRulesPage, StudioRulesPeriod } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { type AskedReport, askedIn, DAYS_BACK, isDay, MOST_DAYS, problemsOf, QUICK_TIMES, timeOf } from '../time'
import { Shown, TimeReportPage } from '../TimeReportPage'

setupI18n()
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ').replaceAll(/ ([.,])/g, '$1').trim()
const whole = (node: ReactNode) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.[a-z]|undefined|\[object|NaN|Invalid/)
  expect(shown).not.toMatch(/<script|<b>/)
  return shown
}

describe('the time', () => {
  test('last month, this month and the last 90 days, at the edges of months and years', () => {
    expect(timeOf('lastMonth', '2027-01-01')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(timeOf('lastMonth', '2028-03-31')).toEqual({ from: '2028-02-01', to: '2028-02-29' })
    expect(timeOf('lastMonth', '2027-03-31')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(timeOf('thisMonth', '2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31' })
    expect(timeOf('thisMonth', '2027-02-01')).toEqual({ from: '2027-02-01', to: '2027-02-28' })
    expect(timeOf('thisMonth', '2027-01-31')).toEqual({ from: '2027-01-01', to: '2027-01-31' })
    expect(timeOf('last90', '2026-12-30')).toEqual({ from: '2026-10-01', to: '2026-12-29' })
    expect(daysBetween('2026-10-01', '2026-12-29')).toBe(90)
  })
  test('on each day of two years a choice is whole months, and one that a report takes', () => {
    for (let day = '2027-01-01'; day < '2029-01-02'; day = dayAfter(day, 1)) for (const quick of QUICK_TIMES) {
      const time = timeOf(quick, day)
      expect(problemsOf(time, day), `${quick} on ${day}`).toEqual({})
      if (quick !== 'last90') expect([time.from.endsWith('-01'), dayAfter(time.to, 1).endsWith('-01')], `${quick} on ${day}`).toEqual([true, true])
      if (quick === 'thisMonth') expect(time.from <= day && day <= time.to).toBe(true)
    }
  })
  test('what the server would refuse is said before', () => {
    const today = '2026-12-30'
    expect(problemsOf({ from: '', to: '2026-12-01' }, today)).toEqual({ from: 'missing' })
    expect(problemsOf({ from: '', to: '' }, today)).toEqual({ from: 'missing', to: 'missing' })
    expect(problemsOf({ from: '2026-12-01', to: '2026-13-01' }, today)).toEqual({ to: 'missing' })
    expect(problemsOf({ from: '2026-12-02', to: '2026-12-01' }, today)).toEqual({ to: 'before' })
    expect(problemsOf({ from: '2026-12-02', to: '2026-12-02' }, today)).toEqual({})
    // where the day has begun already
    expect(problemsOf({ from: '2026-12-31', to: '2026-12-31' }, today)).toEqual({})
    expect(problemsOf({ from: '2027-01-01', to: '2027-01-02' }, today)).toEqual({ from: 'toCome' })
    expect(problemsOf({ from: dayAfter(today, -DAYS_BACK), to: dayAfter(today, -DAYS_BACK + 3) }, today)).toEqual({})
    expect(problemsOf({ from: dayAfter(today, -DAYS_BACK - 1), to: today }, today)).toEqual({ from: 'old' })
    expect(problemsOf({ from: dayAfter(today, 1 - MOST_DAYS), to: today }, today)).toEqual({})
    expect(problemsOf({ from: dayAfter(today, -MOST_DAYS), to: today }, today)).toEqual({ to: 'long' })
  })
  test('a day that no calendar has is none', () => {
    expect(['2026-02-29', '2028-02-29', '2026-2-1', '0000-00-00', '2026-04-31', '20261201', '2026-12-01T00:00'].map(isDay)).toEqual([false, true, false, false, false, false, false])
  })
  test('the address says it, and what is no part of a report is left out', () => {
    const of = (query: string) => askedIn(new URLSearchParams(query))
    expect(of('from=2026-12-01&to=2026-12-31')).toEqual({ from: '2026-12-01', to: '2026-12-31', set: null, runtime: null })
    expect(of(`from=2026-12-01&to=2026-12-31&set=soc2&runtime=${IDS.user}`)).toEqual({ from: '2026-12-01', to: '2026-12-31', set: 'soc2', runtime: IDS.user })
    expect(of('from=2026-12-01&to=2026-12-31&set=constructor&runtime=../x')).toEqual({ from: '2026-12-01', to: '2026-12-31', set: null, runtime: null })
    for (const query of ['', 'from=2026-12-01', 'to=2026-12-01', 'from=2026-02-30&to=2026-03-01', 'from=<b>&to=2026-03-01']) expect(of(query), query).toBeNull()
  })
})

// ── the page ─────────────────────────────────────────────────────────────────

const none = Object.fromEntries(STUDIO_PERIOD_VERDICTS.map((verdict) => [verdict, 0]))
const rule = (id: string, more: object = {}) => ({
  id, place: 'CC6.1', points: ['CC6.1'], url: 'https://www.aicpa-cima.com/', title: `Rule ${id}`, asks: [], here: 'Here.', held_by: 'fact', verdict: 'held', why: null, wanted: null, is_own: false, question: null, answer: null, proof: [], areas: [], more_areas: 0,
  test: { file: 'a.test.ts', name: 'a' }, ...more,
})
const inArea = (area: string, more: object = {}) => ({ runtime: 'Kiel', area, right: 31, wrong: 0, missing: 0, wrong_days: [], value: null, words: null, changed: null, proof: [], evidence: null, ...more })
const set = (rules: object[], more: object = {}) => ({
  id: 'soc2', title: 'SOC 2', law: 'Trust Services Criteria', edition: 1, standard: '2017, with the points of focus of 2022', as_of: '2026-12-30', read_by: 'the team of Nexgile OpenCode', lawyer: null,
  in_use: { number: 8, at: '2026-11-03T08:00:00.000Z', by: 'Olivia Owner', or_earlier: false }, first_day: '2026-12-01', counts: { ...none, held: rules.length }, lists: null, rules, points: [], ...more,
})
const report = (sets: object[], more: object = {}) => StudioRulesPeriod.parse({
  format: 'nexgile.rules-period/v1', made_at: '2027-01-02T10:00:00.000Z', made_by: 'Olivia Owner', organization: { id: IDS.acme, name: 'Acme' }, runtime: null, from: '2026-12-01', to: '2026-12-31', last_whole_day: '2026-12-31', notes: ['It is no legal advice.'],
  version: { number: 8, digest: 'a'.repeat(64), key: 'Key of 2027', signed_at: '2026-11-03T08:00:00.000Z' },
  versions: [{ number: 8, signed_at: '2026-11-03T08:00:00.000Z', digest: 'a'.repeat(64), written_by: ['Adam Admin'], reason: 'The first standard.', approved_by: 'Olivia Owner', approved_at: '2026-11-03T08:00:00.000Z', approved_words: 'Read.', sets: ['soc2'] }],
  sets, areas: [], projects: [], requests: null, ...more,
})
const shown = (sets: object[], more: object = {}) => whole(<Shown report={report(sets, more)} />)
const row = (html: string, id: string) => html.split('<tr').find((part) => part.includes(`data-time-rule="${id}"`))!.split('</tr>')[0]!

describe('what the page says', () => {
  test('first what is open, the worst first, and what holds behind a button', () => {
    const rules = [rule('a'), rule('b', { verdict: 'exceptions' }), rule('c', { verdict: 'needs_answer' }), rule('d', { verdict: 'broken' }), rule('e', { verdict: 'not_proven' }), rule('f', { verdict: 'said' }), rule('g', { verdict: 'not_ours' })]
    const html = shown([set(rules)])
    expect([...html.matchAll(/data-time-rule="([a-z])"/g)].map(([, id]) => id)).toEqual(['d', 'e', 'c', 'b'])
    expect(plain(html)).toContain('To look at: 4')
    expect(plain(html)).toContain('All rules: 7')
    expect(shown([set([rule('a')])])).toContain('data-time-all-held')
  })
  test('of a rule: the days, how it was, who changed it, the days nobody told of, and the evidence', () => {
    const areas = [
      inArea('claims', { wrong: 7, missing: 1, right: 23, wrong_days: ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09'], value: { least: null, most: null }, words: 'never', changed: { at: '2026-12-03T10:00:00.000Z', how: 'file', by: 'Dana Osei' }, evidence: 'https://kiel.example.com/console/areas/claims/evidence?from=2026-12-01&to=2026-12-31' }),
      inArea('finance', { missing: 2, right: 29 }), inArea('people'),
    ]
    const html = shown([set([rule('idle', { verdict: 'broken', wanted: 'after 30 minutes at the latest', is_own: true, areas })])])
    const words = plain(`<${row(html, 'idle')}`)
    expect(words).toContain('Wanted: after 30 minutes at the latest')
    expect(words).toContain('Your own number.')
    expect(words).toContain('It was not so on Dec 3, 2026, Dec 4, 2026, Dec 5, 2026, Dec 6, 2026, Dec 7, 2026, and 2 more. It was: never.')
    expect(words).toContain('Dana Osei')
    expect(words).toContain('Nobody told of 1 day.')
    expect(words).toContain('Nobody told of 2 days.')
    expect(words).not.toContain('people')
    expect(row(html, 'idle')).toContain('href="https://kiel.example.com/console/areas/claims/evidence?from=2026-12-01&amp;to=2026-12-31" target="_blank" rel="noopener noreferrer"')
  })
  test('proofs with exceptions, and an area that only has some of these', () => {
    const areas = [inArea('claims', { proof: [{ kind: 'texts', title: 'Checks of texts', count: 1_204, exceptions: 3 }] }), inArea('finance', { proof: [{ kind: 'texts', title: 'Checks of texts', count: 9, exceptions: 0 }] })]
    const html = shown([set([rule('texts', { verdict: 'exceptions', proof: [{ kind: 'texts', title: 'Checks of texts', count: 1_213, exceptions: 3 }, { kind: 'lists', title: 'Signed lists', count: 40, exceptions: null }], areas })])])
    const words = plain(`<${row(html, 'texts')}`)
    expect(words).toContain('Checks of texts: 1,213. Exceptions (went on although a part could not be checked): 3')
    expect(words).toContain('Signed lists: 40')
    expect([row(html, 'texts').includes('data-time-area="claims"'), row(html, 'texts').includes('data-time-area="finance"')]).toEqual([true, false])
  })
  test('what never happened in this time says so, and "0 exceptions" never stands there without what one would be', () => {
    const proof = [{ kind: 'roles', title: 'Roles given and taken', count: 0, exceptions: null }, { kind: 'faults', title: 'Faults, and what followed', count: 0, exceptions: 0 }, { kind: 'settings', title: 'Settings that somebody changed', count: 133, exceptions: 0 }] as const
    const words = plain(`<${row(shown([set([rule('idle', { verdict: 'broken', proof: [...proof] })])]), 'idle')}`)
    for (const line of ['Roles given and taken: none in this time', 'Faults, and what followed: none in this time', 'Settings that somebody changed: 133. Exceptions (by another settings file, without the name of a person): 0']) expect(words).toContain(line)
  })
  test('sixty areas with something wrong: three, a button for the others, and those that only the files name', () => {
    const html = row(shown([set([rule('virus', { verdict: 'broken', areas: Array.from({ length: 50 }, (_, i) => inArea(`a${i}`, { wrong: 1, wrong_days: ['2026-12-03'] })), more_areas: 10 })])]), 'virus')
    expect(html.match(/data-time-area="/g)).toHaveLength(3)
    expect(plain(`<${html}`)).toContain('Show 47 more areas')
    expect(plain(`<${html}`)).toContain('And 10 more areas. The files name every one.')
    // the others are those with nothing wrong: nobody has to look for them
    expect(plain(`<${row(shown([set([rule('virus', { verdict: 'broken', areas: [inArea('a', { wrong: 1, wrong_days: ['2026-12-03'] }), ...Array.from({ length: 49 }, (_, i) => inArea(`b${i}`))], more_areas: 10 })])]), 'virus')}`)).not.toContain('more area')
  })
  test('an answer that is old: the question, and what was said', () => {
    const html = row(shown([set([rule('roles', { verdict: 'needs_answer', question: 'Does somebody look at all roles?', why: 'Not again since then.', answer: { says: 'yes', words: 'Folder 12.\nPage 3.', by: 'Olivia Owner', at: '2026-01-02T10:00:00.000Z', on: null, value: null } })])]), 'roles')
    expect(plain(`<${html}`)).toMatch(/Does somebody look at all roles\? Yes\. Folder 12\. Page 3\.$/)
  })
  test('a time that is not over, one of which no day is over, and a set that began within it', () => {
    expect(plain(shown([set([])], { last_whole_day: '2026-12-29' }))).toContain('Dec 29, 2026')
    expect(shown([set([])], { last_whole_day: null })).toContain('data-time-last=""')
    expect(shown([set([])])).not.toContain('data-time-last')
    expect(plain(shown([set([])]))).toContain('In use on every day of this time.')
    expect(plain(shown([set([], { first_day: '2026-12-10' })]))).toContain('In use since version 8. The first day that counts is Dec 10, 2026.')
  })
  test('each set has its column, and a verdict that nobody has gets no line', () => {
    const html = shown([set([rule('a')], { counts: { ...none, held: 1_042, broken: 2 } }), set([rule('a')], { id: 'pci-dss', title: 'PCI DSS', counts: { ...none, held: 38 } })])
    expect([...html.matchAll(/data-time-count="([a-z_]+)"/g)].map(([, verdict]) => verdict)).toEqual(['held', 'broken'])
    expect(plain(html)).toMatch(/Rules SOC 2 PCI DSS Held 1,042 38 Did not hold 2 0/)
  })
  test('the points of a standard, each with who holds it', () => {
    const points = pointsOfSet(findLawSet('soc2')).map(({ id, list, rules }) => ({ id, title: `Point ${id}`, list, verdict: list === 'not_touched' ? null : 'held', rules, answer: null }))
    expect(plain(shown([set([rule('a')], { points })]))).toContain(`Points of the standard: ${points.length}`)
    expect(plain(shown([set([rule('a')])]))).not.toContain('Points of the standard')
  })
  test('what people asked about their own data: the days, what is late, what has no answer, and nobody by name', () => {
    const one = (number: number, more: object = {}) => ({ runtime: 'Kiel', area: 'finance', number, what: 'delete', title: 'Delete', laws: ['ccpa'], came: '2026-12-01', due: '2027-01-15', answered: '2026-12-20', answer: 'partly', done: '2026-12-28', late: false, ...more })
    const card = (requests: object | null) => shown([set([])], { requests }).split('id="time-requests').at(-1) ?? ''
    const line = (html: string, number: number) => plain(`<${html.split('<tr').find((part) => part.includes(`data-time-request="${number}"`))!.split('</tr>')[0]!}`)
    expect(shown([set([])], { requests: null })).not.toContain('data-time-requests')
    expect(plain(card({ count: 0, late: 0, open: 0, list: [], more: 0, untold: 0 }))).toContain('Nobody noted such a request in this time.')

    const html = shown([set([])], { requests: { count: 60, late: 2, open: 1, more: 1_200, untold: 1, list: [
      one(3, { due: '2026-12-10', answered: null, answer: null, done: null, late: true }), one(4, { answered: null, answer: null, done: null }), one(5, { what: 'no_sale', answered: '2026-12-29', due: '2026-12-22', answer: 'refused', late: true }),
      ...Array.from({ length: 57 }, (_, i) => one(i + 10)),
    ] } })
    const words = plain(html)
    expect(words).toContain('60 requests were open at some moment of this time. 2 of them are late. 1 of them has no answer yet.')
    expect(line(html, 3)).toMatch(/request 3\).*Kiel.*finance.*Late/)
    expect(line(html, 3)).not.toContain('No answer yet')
    expect(line(html, 4)).toContain('No answer yet')
    expect(line(html, 4)).not.toContain('Late')
    expect(line(html, 5)).toMatch(/Late.*Refused/)
    expect(line(html, 10)).toMatch(/Done in part/)
    // fifty, and a button for the others
    expect(html.match(/data-time-request="/g)).toHaveLength(50)
    expect(words).toContain('Show all 60 requests')
    expect(words).toContain('And 1,200 more, in the evidence (ZIP).')
    expect(words).toContain('1 more was noted or answered')
    // whatever a Runtime and an area are called stands as text
    expect(plain(shown([set([])], { requests: { count: 1, late: 0, open: 0, more: 0, untold: 0, list: [one(1, { runtime: '<b>Kiel</b>', area: '<script>' })] } }))).toContain('<b>Kiel</b>')
  })
  test('the areas: holes first, and one that is gone, keeps it back, or has many holes', () => {
    const area = (name: string, more: object = {}) => ({ runtime: { id: IDS.user, name: 'Kiel' }, area: name, is_there: true, kept_back: false, first_day: '2026-12-01', days: 31, missing: [], evidence: null, check: 'nexgile-runtime record check', ...more })
    const holes = Array.from({ length: 9 }, (_, i) => ({ from: `2026-12-${String(2 * i + 1).padStart(2, '0')}`, to: `2026-12-${String(2 * i + 1).padStart(2, '0')}` }))
    const html = shown([set([])], { areas: [area('right'), area('back', { kept_back: true, days: 0 }), area('gone', { is_there: false, days: 20, missing: [{ from: '2026-12-21', to: '2026-12-31' }] }), area('many', { days: 22, missing: holes })] })
    expect([...html.matchAll(/data-time-days="([a-z]+)"/g)].map(([, name]) => name)).toEqual(['gone', 'many', 'right', 'back'])
    const words = plain(html)
    for (const part of ['Dec 21, 2026 to Dec 31, 2026', 'And 4 more times, in the files.', 'The Runtime keeps it back']) expect(words).toContain(part)
    expect(shown([set([])], { areas: Array.from({ length: 300 }, (_, i) => area(`a${i}`)) }).match(/data-time-days="/g)).toHaveLength(50)
  })
  test('names that nobody expects stand as text', () => {
    const odd = '<script>alert(1)</script>'
    const words = plain(shown([set([rule('a', { title: odd, verdict: 'broken', why: odd, areas: [inArea(odd, { runtime: odd, wrong: 1, wrong_days: ['2026-12-03'], words: odd, changed: { at: '2026-12-03T10:00:00.000Z', how: 'page', by: odd } })] })], { lawyer: { name: odd, on: '2026-12-01' } })], { versions: report([]).versions.map((one) => ({ ...one, approved_by: odd, reason: odd })) }))
    expect(words.split(odd).length - 1).toBeGreaterThan(7)
  })
})

describe('the form', () => {
  const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => errorAnswer(500, 'internal')).fetch })
  const page = StudioContentRulesPage.parse({ newest: null, runtimes: [{ id: IDS.user, name: 'Kiel', state: 'connected', reach: 'holds', number: 8, lastSeenAt: null, problem: null, areas: [], notHeld: [] }], key: null, approvers: 1, mayNotReview: null, isPersonal: false, mayWrite: true, draft: null })
  const form = (asked: AskedReport | null, mayReport = true) => whole(<TimeReportPage client={client} orgId={IDS.acme} slug="acme" page={page} asked={asked} mayReport={mayReport} />)
  test('begins with the last month, every set and all Runtimes', () => {
    const html = form(null)
    expect(html.match(/type="date"/g)).toHaveLength(2)
    expect(plain(html)).toContain('Every set that was in use')
    expect(plain(html)).toContain('All Runtimes')
    expect(html).not.toContain('data-time-ready')
  })
  test('shows what the address asks for', () => {
    const html = form({ from: '2026-11-01', to: '2026-11-30', set: 'pci-dss', runtime: IDS.user })
    for (const part of ['value="2026-11-01"', 'value="2026-11-30"', '<option value="pci-dss" selected=""', `<option value="${IDS.user}" selected=""`]) expect(html).toContain(part)
  })
  test('whoever may not open it is told who may, and nothing is asked of the server', () => {
    const html = form({ from: '2026-11-01', to: '2026-11-30', set: null, runtime: null }, false)
    expect(plain(html)).toBe('Only Owners, Admins and auditors can open this report.')
  })
})
