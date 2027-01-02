/** The tab Versions without a browser (CMP-7): its address, its words, its list and who uses an entry. In the browser: apps/web/e2e/company-map-versions.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { COMPANY_MAP_NO_VALUE, COMPANY_MAP_USE_PARTS, COMPANY_MAP_VERSION_MADE, type CompanyMapEntry, type CompanyMapUse, type CompanyMapUses, type CompanyMapValue, type CompanyMapVersion, type CompanyMapVersions } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { Read } from '../../../cloud/use-answer'
import { platform } from '../../../shell/platform'
import { Decisions } from '../../../studio/ontology/Decisions'
import { MapWords } from '../../../studio/ontology/map-text'
import { madeUpMap, OLIVIA, ORG } from '../../__tests__/server'
import { companyMap } from '../../map'
import { COMPANY_WORDS } from '../../words'
import { BEFORE_ALL, dayOf, placeOfDay, versionsPlaceOf, versionsQuery, withFirstPage } from '../place'
import { inOrder, placesIn, Uses } from '../Uses'
import { isUnknown, Known, Period } from '../Values'
import { VersionList } from '../VersionList'
import { isChangeOfNumber } from '../WhatItChanges'
import WorkedOutWith from '../WorkedOutWith'
import { changeOfValues, pairName, periodName, versionName, versionSays } from '../words'

setupI18n()
const t = i18n.t
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}><MapWords.Provider value={COMPANY_WORDS}>{node}</MapWords.Provider></I18nextProvider>)
const textOf = (markup: string) => markup.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
/** A key instead of its words, or a value that is none. */
const RAW = /(?:companyMap|studio)\.[a-z]+\.?[a-zA-Z]*|\{\{|\}\}|undefined|\[object|NaN|Invalid/

const at = (minute: number) => new Date(Date.UTC(2026, 11, 20, 8, minute)).toISOString()
const TURNOVER = { kind: 'number' as const, id: 'turnover', title: 'Turnover', became: 'changed' as const }
const version = (number: number | null, minute: number, over: Partial<CompanyMapVersion> = {}): CompanyMapVersion =>
  ({ version: { at: at(minute), number }, isNow: false, counts: over.isNow ?? false, waits: false, made: 'approve', note: null, by: { id: OLIVIA.id, name: OLIVIA.name }, entries: [TURNOVER], total: 1, ...over })

describe('the address', () => {
  test('a version is named by its moment, and what somebody changed by hand is none', () => {
    const place = { from: at(1), to: at(2), entry: 'number/turnover' }
    expect(versionsPlaceOf(`?${versionsQuery(place)}`)).toEqual(place)
    expect(versionsPlaceOf('')).toEqual({ from: null, to: null, entry: null })
    expect(versionsQuery({ from: null, to: null, entry: null })).toBe('')
    for (const bad of ['now', '12', '2026-13-45T00:00:00Z', '2026-12-20', "'; drop table", '<b>', '9'.repeat(400)]) expect([bad, versionsPlaceOf(`?to=${encodeURIComponent(bad)}`).to]).toEqual([bad, null])
    for (const bad of ['turnover', 'number/', 'table/turnover', 'number/a,number/b', 'number/a b', `number/${'a'.repeat(65)}`]) expect([bad, versionsPlaceOf(`?entry=${encodeURIComponent(bad)}`).entry]).toEqual([bad, null])
    expect(versionsPlaceOf('?to=2026-12-20T09:02:00%2B01:00').to).toBe(at(2))
  })

  test('a day means what counted at its end, by the clock of the reader; today means now', () => {
    const now = new Date(2026, 11, 20, 9, 30)
    const june = placeOfDay('2026-06-30', now)!.to!
    expect([dayOf(new Date(june)), new Date(june).getHours(), dayOf(new Date(Date.parse(june) + 1))]).toEqual(['2026-06-30', 23, '2026-07-01'])
    expect(versionsPlaceOf(`?${versionsQuery({ to: june })}`).to).toBe(june)
    expect(placeOfDay('2026-12-20', now)).toEqual({ to: null })
    expect(placeOfDay('2024-02-29', now)).not.toBeNull()
    // somebody types the year, the field is empty, a day that is still to come or never was
    for (const none of ['0002-06-30', '0202-06-30', '', '2026-12-21', '2027-01-01', 'June']) expect([none, placeOfDay(none, now)]).toEqual([none, null])
  })

  test('a list that was read in pages keeps them when its first page is read again', () => {
    const list = (numbers: readonly number[], next: string | null): CompanyMapVersions => ({ versions: numbers.map((number, place) => version(number, number, { isNow: place === 0 })), next })
    const numbers = ({ versions }: CompanyMapVersions) => versions.map(({ version: { number } }) => number)
    const known = list([6, 5, 4, 3], 'older')
    expect(withFirstPage(null, list([6, 5], 'a'))).toEqual(list([6, 5], 'a'))
    // two more since then, and the one that counted is not the one that counts
    const joined = withFirstPage(known, list([8, 7, 6], 'b'))
    expect([numbers(joined), joined.next, joined.versions.filter(({ isNow }) => isNow).map((one) => one.version.number)]).toEqual([[8, 7, 6, 5, 4, 3], 'older', [8]])
    // the same page once more, and one that is shorter than what was known
    expect(numbers(withFirstPage(known, list([6, 5], 'b')))).toEqual([6, 5, 4, 3])
    // more happened than one page holds: what is between is not known, so it begins again
    expect(withFirstPage(known, list([20, 19], 'c'))).toEqual(list([20, 19], 'c'))
    // one page holds everything
    expect(withFirstPage(known, list([2, 1], null))).toEqual(list([2, 1], null))
    expect(numbers(withFirstPage(known, list([], null)))).toEqual([])
  })
})

describe('the words of a version', () => {
  test('what somebody wrote, or else what happened to which entries', () => {
    const says = (over: Partial<CompanyMapVersion>) => versionSays(t, version(3, 3, over))
    expect(says({ note: 'Turnover without cancelled orders' })).toBe('Turnover without cancelled orders')
    expect(says({})).toBe('Approved: “Turnover”')
    expect(says({ entries: [{ ...TURNOVER, became: 'new' }] })).toBe('“Turnover” is new')
    const two = [{ ...TURNOVER, became: 'new' as const }, { kind: 'word' as const, id: 'umsatz', title: 'Umsatz', became: 'new' as const }]
    expect(says({ entries: two, total: 2 })).toBe('New: “Turnover” and “Umsatz”')
    expect(says({ entries: two, total: 1_204 })).toContain('1,202 more')
    for (const made of COMPANY_MAP_VERSION_MADE) expect([made, RAW.exec(says({ made }))?.[0] ?? null]).toEqual([made, null])
  })

  test('the name of a pair, for who is told the numbers and for who is not', () => {
    const mark = (number: number | null, minute: number) => ({ at: at(minute), number })
    expect(pairName(t, mark(31, 1), mark(32, 2))).toBe('Version 31 to 32')
    expect(pairName(t, null, mark(1, 1))).toBe('Version 1, the first one')
    expect(pairName(t, null, mark(32, 2))).toContain('32')
    const unnamed = pairName(t, mark(null, 1), mark(null, 2))
    expect(unnamed).toMatch(/2026.* to .*2026/)
    expect(unnamed).not.toMatch(RAW)
    // one approval after the other, within a minute
    const names = ['05', '42'].map((seconds) => versionName(t, { at: `2026-12-20T10:15:${seconds}.000Z`, number: null }))
    expect(new Set(names).size).toBe(2)
    expect(names[0]).toMatch(/:15:05/)
  })

  test('the list says which one counts, which one is open, and nothing as markup', () => {
    const list = { versions: [version(32, 32, { isNow: true, note: '<b>x</b> [a](javascript:alert(1))' }), version(31, 31, { by: null, made: 'outdated' })], next: 'older' }
    const markup = html(<VersionList list={list} open={at(31)} hrefOf={(moment) => `/v?to=${moment}`} isMore={false} moreError={null} onMore={() => {}} />)
    expect(markup.match(/data-is-now/g)).toHaveLength(1)
    expect(/aria-current="true"[^>]*>.*?Version (\d+)/.exec(markup)?.[1]).toBe('31')
    expect(markup).not.toMatch(/<b>|href="javascript/)
    expect(textOf(markup)).toMatch(/Version 32 now &lt;b&gt;x/)
    expect(textOf(markup)).toMatch(/Olivia Owner, Dec 20, 2026/)
    expect(textOf(markup)).not.toMatch(RAW)
    // nobody did it, and a list that is whole has no button for more
    const whole = html(<VersionList list={{ versions: [version(null, 3, { by: null })], next: null }} open={null} hrefOf={() => '/v'} isMore={false} moreError={null} onMore={() => {}} />)
    expect(whole).not.toContain('data-versions-more')
    // few versions are all in sight, so nobody looks for a day
    expect([markup.includes('data-versions-day'), whole.includes('data-versions-day')]).toEqual([true, false])
    expect(textOf(whole)).not.toMatch(RAW)
  })
})

const of = (value: string | null, unit: string | null = 'EUR', why: CompanyMapValue['why'] = null, message: string | null = null): CompanyMapValue => ({ value, unit: value === null ? null : unit, why, message })

describe('both values of a number', () => {
  test('how much less or more it is', () => {
    const said = (before: CompanyMapValue, after: CompanyMapValue) => { const change = changeOfValues(t, before, after); return change && [change.kind, change.words] }
    expect(said(of('704112.40'), of('683736.19'))).toEqual(['less', '2.9% less'])
    expect(said(of('46251236.46'), of('39919640.04'))).toEqual(['less', '14% less'])
    expect(said(of('100'), of('250'))).toEqual(['more', '150% more'])
    expect(said(of('100'), of('100.00'))).toEqual(['same', 'the same'])
    // a little is not nothing
    expect(said(of('1000000'), of('1000001'))).toEqual(['more', '0.0001% more'])
    expect(said(of('0'), of('5'))?.[0]).toBe('more')
    expect(said(of('-100'), of('-50'))?.[0]).toBe('more')
    expect(said(of('12.5', '%'), of('10', '%'))?.[1]).toMatch(/2\.5.*points? less/)
    // euros and pieces are not compared, and nothing with something is not either
    expect(said(of('5'), of('5', 'pieces'))?.[0]).toBe('other')
    expect(said(of('5'), of(null, null, 'away'))).toBeNull()
    expect(said(of(null), of('5'))).toBeNull()
    // as large as a source can have it, and what is no number
    expect(said(of('9'.repeat(30)), of('1'))?.[0]).toBe('less')
    expect(said(of('x'), of('1'))).toBeNull()
  })

  test('the name of a period is the same in every time zone', () => {
    expect(periodName(t, { period: 'month', from: '2026-12-01' })).toBe('December 2026')
    expect(periodName(t, { period: 'year', from: '2026-01-01' })).toBe('2026')
    expect(periodName(t, { period: 'all', from: null })).toBe('Over everything')
  })

  test('each reason for no value is said in words, once where it is the same on both sides, and never as 0', () => {
    const shown = (before: CompanyMapValue, after: CompanyMapValue, second: 'now' | 'change' | 'after' = 'now') =>
      textOf(html(<Period period={{ period: 'month', from: '2026-12-01', until: '2026-12-31', before, after }} second={second} />))
    for (const why of COMPANY_MAP_NO_VALUE) {
      const text = shown(of(null, null, why, 'ERP says "no".'), of('5'))
      expect([why, RAW.exec(text)?.[0] ?? null, /[€]0|: 0/.test(text)]).toEqual([why, null, false])
      expect([why, text.includes('December 2026 before:'), text.includes('€5')]).toEqual([why, true, true])
      const both = shown(of(null, null, why, 'ERP says "no".'), of(null, null, why, 'ERP says "no".'))
      expect([why, both.split('December 2026').length - 1]).toEqual([why, 1])
    }
    // no row is no value, and no reason either
    expect(shown(of(null), of('0'))).toMatch(/before: no value.* now: €0/)
    // both cannot be asked, for two reasons: both are said
    expect(shown(of(null, null, 'not_complete', 'No column "a".'), of(null, null, 'not_complete', 'No column "b".'))).toMatch(/No column "a"\..*No column "b"\./)
    // what the source says is a text
    expect(html(<Period period={{ period: 'all', from: null, until: null, before: of(null, null, 'other', '<script>x</script>'), after: of('1', null) }} second="change" />)).not.toContain('<script>')
  })

  test('a known answer that does not come out any more stands out, with both values and what there is to decide', () => {
    const shown = (comesTo: CompanyMapValue, isRight: boolean | null, days = { from: '2026-11-01' as string | null, until: '2026-11-30' as string | null }) => html(<Known known={{ ...days, is: '42483535.19', comesTo, isRight }} />)
    const wrong = shown(of('43660000.50'), false)
    expect(wrong).toContain('data-known-answer="wrong"')
    expect(textOf(wrong)).toMatch(/Nov 1\s–\s30, 2026: the known answer is €42,483,535\.19, and this text comes to €43,660,000\.50 Either the change is not right/)
    expect(textOf(shown(of(null), false))).toContain('this text comes to no value, because no row counts')
    const right = shown(of('42483535.19'), true, { from: null, until: null })
    expect([right.includes('data-known-answer="right"'), textOf(right).includes('Over everything: it comes to €42,483,535.19, which is the known answer.')]).toEqual([true, true])
    for (const why of COMPANY_MAP_NO_VALUE) { const text = textOf(shown(of(null, null, why, 'ERP says "no".'), null)); expect([why, RAW.exec(text)?.[0] ?? null, text.includes('Nobody could hold it against this text: ')]).toEqual([why, null, true]) }
  })

  test('only a source that did not say it leaves the one who approves in the dark', () => {
    const unknown = (before: CompanyMapValue, after: CompanyMapValue) => isUnknown({ periods: [{ period: 'all', from: null, until: null, before, after }] })
    for (const why of ['away', 'too_long', 'other'] as const) expect([why, unknown(of('1'), of(null, null, why)), unknown(of(null, null, why), of('1'))]).toEqual([why, true, true])
    expect(unknown(of('1'), of(null, null, 'not_complete'))).toBe(false)
    expect([unknown(of('1'), of('2')), unknown(of(null), of('2')), isUnknown({ periods: [] })]).toEqual([false, false, false])
  })
})

const use = (part: CompanyMapUse['part'], title: string, over: Partial<CompanyMapUse> = {}): CompanyMapUse =>
  ({ part, id: `${part}-${title}`, title, about: null, path: '/somewhere', entries: [{ kind: 'number', id: 'turnover' }], version: null, isBehind: false, lastUsedAt: null, ...over })
const readOf = (value: CompanyMapUses | null, error: unknown = null): Read<CompanyMapUses> => ({ value, isOther: false, error, reading: false, again() {}, put() {} })
const usesOf = (uses: readonly CompanyMapUse[], over: Partial<CompanyMapUses> = {}): CompanyMapUses => ({ uses: [...uses], more: 0, hasOthers: false, others: 0, ...over })

describe('who uses an entry', () => {
  const show = (value: CompanyMapUses) => html(<Uses read={readOf(value)} hrefOf={(path) => `/o/acme${path}`} />)

  test('each place of the product has its words, its name and its way there', () => {
    for (const part of COMPANY_MAP_USE_PARTS) {
      const markup = show(usesOf([use(part, 'Month end')]))
      expect([part, RAW.exec(textOf(markup))?.[0] ?? null]).toEqual([part, null])
      expect([part, textOf(markup).includes('Month end'), markup.includes('href="/o/acme/somewhere"'), markup.includes('aria-label="Look at “Month end”"')]).toEqual([part, true, true, true])
    }
  })

  test('who is behind is named with the version, and comes first in its part', () => {
    const uses = [use('program', 'Agent'), use('schedule', 'B'), use('studio', 'Sales desk', { version: { at: at(1), number: 31 }, isBehind: true }), use('studio', 'A desk', { version: { at: at(2), number: 32 } }), use('answer', 'A')]
    expect(inOrder(uses).map(({ title }) => title)).toEqual(['Sales desk', 'A desk', 'A', 'B', 'Agent'])
    const text = textOf(show(usesOf(uses)))
    expect(text).toMatch(/Sales desk .*31 behind Look/)
    expect(text).toMatch(/A desk .*32 Look/)
    expect(text.match(/behind/g)).toHaveLength(1)
  })

  test('what somebody may not see is a number without a name, or not even that', () => {
    expect(textOf(show(usesOf([])))).toBe('Nobody uses it yet.')
    expect(textOf(show(usesOf([], { hasOthers: true, others: null })))).toBe('Nobody uses it in a place that you may see. It is used in other places too, which you may not see.')
    const counted = usesOf([use('answer', 'Mine')], { hasOthers: true, others: 3 })
    expect([placesIn(counted), placesIn(usesOf([use('answer', 'Mine')], { hasOthers: true, others: null })), placesIn(usesOf([use('answer', 'Mine')], { more: 40 }))]).toEqual([4, 1, 41])
    expect(textOf(show(counted))).toContain('And in 3 more places, which you may not see.')
    expect(textOf(show(usesOf([use('answer', 'Mine')], { hasOthers: true, others: null })))).not.toMatch(RAW)
  })

  test('more than ten are folded in, and a name is never markup', () => {
    const many = show(usesOf(Array.from({ length: 30 }, (_, number) => use('answer', `<img src=x> ${number}`))))
    expect([many.match(/data-use="/g)?.length, many.includes('data-uses-all'), /<img/.test(many)]).toEqual([10, true, false])
    expect(show(usesOf(Array.from({ length: 10 }, (_, number) => use('answer', `${number}`))))).not.toContain('data-uses-all')
  })
})

describe('approving a number', () => {
  test('a change of its words asks nobody, and one of what it counts does', () => {
    const entry = (path: string, over = {}) => ({ kind: 'number' as const, state: 'draft' as const, counts: true, approved: { changes: [{ path: [path], before: '1', after: '2' }] } as never, ...over })
    expect(isChangeOfNumber(entry('where'))).toBe(true)
    expect(isChangeOfNumber(entry('formula'))).toBe(true)
    expect(isChangeOfNumber(entry('description'))).toBe(false)
    expect(isChangeOfNumber(entry('where', { state: 'approved' }))).toBe(false)
    expect(isChangeOfNumber(entry('where', { counts: false }))).toBe(false)
    expect(isChangeOfNumber(entry('where', { kind: 'object' }))).toBe(false)
  })

  test('the button that approves stays one press where the values are known', async () => {
    const server = madeUpMap()
    const number = [...server.rows.values()].find(({ kind }) => kind === 'number')!
    Object.assign(number, { state: 'draft', approved: null })
    const entry = (await server.answer(OLIVIA, 'companyMap.get', { params: { orgId: ORG, kind: 'number', entryId: number.content.id } })) as CompanyMapEntry
    const bar = (sure: { says: string; yes: string; no: string } | null) => html(
      <Decisions formOf={null} entry={entry} sending={null} calls={companyMap(server.clientOf(OLIVIA), ORG)} client={platform} orgId={ORG} roles={[]} may={{ write: true, approve: true }} sure={sure} onDecide={() => {}} onChange={() => {}} onLater={() => {}} />,
    )
    expect(bar(null)).toBe(bar({ says: 'The source did not answer.', yes: 'Approve anyway', no: 'Not yet' }))
    expect(bar(null)).not.toContain('data-sure')
  })
})

test('before the first version is the same moment everywhere', () => expect(BEFORE_ALL).toBe('1970-01-01T00:00:00.000Z'))

describe('an answer that was worked out with the map', () => {
  const show = (version: Parameters<typeof WorkedOutWith>[0]['version'], isShort = false) => html(<WorkedOutWith slug="acme" version={version} isShort={isShort} />)
  test('says with which version, and leads to it; any other answer says nothing', () => {
    expect(show(undefined)).toBe('')
    const long = show({ at: at(31), number: 31 })
    expect(textOf(long)).toBe('Worked out with version 31 of the company map, also when it is asked again. See what counted then')
    expect(versionsPlaceOf(/href="[^"?]*\/map\/versions\?([^"]*)"/.exec(long)![1]!).to).toBe(at(31))
    expect(textOf(show({ at: at(31), number: 31 }, true))).toBe('with version 31')
    // a page over the company map asks it anew each time
    expect(textOf(html(<WorkedOutWith slug="acme" version={{ at: at(31), number: 31 }} asksTheMap />))).toBe('Kept with version 31 of the company map. Each time it is asked again, it counts as the map says it on that day. See what counted then')
    // who is not told the number reads the moment
    expect(textOf(show({ at: at(31), number: null }))).toMatch(/^Worked out with the version of Dec 20, 2026.* of the company map/)
  })
})
