/** Who builds, for any days (SEE-4): what stands in the address, the words of a cell, and the page for each kind of answer. In the browser: apps/web/e2e/studio/who-builds.e2e.ts. */
import { describe, expect, test } from 'bun:test'
import type { ComponentProps, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { STUDIO_BUILDERS_BY, STUDIO_BUILDERS_COLUMNS, STUDIO_USE_BESIDE, STUDIO_USE_TIMES, STUDIO_USUAL_BUILDERS_COLUMNS, StudioBuildersReport, type StudioBuildersKey, type StudioBuildersSums } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { errorAnswer, fakeFetch, IDS } from '../../../shell/__tests__/fake-fetch'
import { createWebPlatformClient } from '../../../shell/platform'
import { matchStudioRoute } from '../../paths'
import { askedOf, askedPath, questionOf, thenOf, USUAL } from '../asked'
import { BuildersView } from '../BuildersPage'
import { cellWords, changeWords, COLUMN_NAMES, nameOf } from '../words'

setupI18n()
const t = i18n.getFixedT('en')
const plain = (shown: string) => shown.replaceAll(/<[^>]+>/g, ' ').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#x27;', "'").replaceAll(/\s+/g, ' ')
/** Every text of the page is a text, and none is the name of one. */
const whole = (node: ReactNode): string => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
  expect(plain(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN|Infinity/)
  return shown
}
const client = createWebPlatformClient({ onUnauthorized: () => {}, fetch: fakeFetch(() => errorAnswer(500, 'internal')).fetch })

const none = { made: 0, changed: 0 }
const sums = (more: Partial<StudioBuildersSums> = {}): StudioBuildersSums => ({
  people: 3, projects: 2, changes: 1_240, agents: { made: 2, changed: 5 }, workflows: { made: 1, changed: 0 }, documents: { made: 0, changed: 7 }, map: none, releases: 4, checked: 1, tries: 60, tryCostUsd: '12.4', tests: 9, lastOn: '2026-12-30',
  before: null, ...more,
})
const person = (name: string | null, isYou = false): StudioBuildersKey => ({ by: 'person', person: { id: IDS.acme, name }, isYou })
const project = (title: string): StudioBuildersKey => ({ by: 'project', id: IDS.acme, title })
const report = (more: object = {}) => StudioBuildersReport.parse({
  days: { from: '2026-12-01', to: '2026-12-30' }, beside: null, by: 'person', then: null, total: sums(), lines: [{ key: person('Olivia', true), sums: sums(), lines: [], moreLines: 0 }], moreLines: 0, people: 'all', triesFrom: '2026-11-01', ...more,
})
const view = (more: Partial<ComponentProps<typeof BuildersView>> = {}): string => whole(
  <BuildersView client={client} orgId={IDS.acme} orgSlug="acme" seesAll mayTurn asked={USUAL} onAsked={() => {}} report={report()} isOther={false} error={null} reading={false} onRetry={() => {}} {...more} />,
)

describe('the address', () => {
  test('is read back as it was written, for every time and every two groupings', () => {
    let seen = 0
    for (const time of [...STUDIO_USE_TIMES.map((name) => ({ name })), { from: '2026-12-28', to: '2027-01-03' }]) for (const by of STUDIO_BUILDERS_BY) for (const then of [null, ...thenOf(by)]) {
      const asked = { time, beside: STUDIO_USE_BESIDE[seen % 3]!, by, then, columns: seen % 2 ? (['changes', 'try_cost'] as const) : null }
      const [path, query = ''] = askedPath('acme', asked).split('?') as [string, string?]
      expect(askedOf(query)).toEqual(asked)
      expect(matchStudioRoute(path.replace('/o/acme/studio/', ''))).toMatchObject({ page: 'builders' })
      seen += 1
    }
    expect(seen).toBe((STUDIO_USE_TIMES.length + 1) * 36)
    expect(askedPath('acme', USUAL)).toBe('/o/acme/studio/builders')
  })
  test('what cannot be read is as if it were not there', () => {
    for (const query of ['', 'time=never&by=agent&then=model&beside=me&columns=runs', 'then=person', 'by=person&then=person']) expect(askedOf(query)).toEqual(USUAL)
    expect(questionOf(askedOf('time=days&from=2026-02-30&to=2026-03-01'))).toBeNull()
    expect(askedOf('columns=last,changes,runs').columns).toEqual(['changes', 'last'])
  })
  test('every column can be chosen, in the order of the table', () => {
    expect(COLUMN_NAMES.groups.flatMap(({ columns }) => [...columns])).toEqual([...STUDIO_BUILDERS_COLUMNS])
  })
})

describe('the words', () => {
  test('of a cell: what is new and what was there, and nothing twice', () => {
    expect(STUDIO_BUILDERS_COLUMNS.map((column) => cellWords(t, column, sums()))).toEqual(['3', '2', '1,240', '2 new, 5 changed', '1 new', '7 changed', '0', '4', '1', '60', '$12.40', '9', 'Dec 30, 2026'])
    expect(cellWords(t, 'last', sums({ lastOn: null }))).toBeNull()
  })
  test('of what stands beside it', () => {
    const now = sums({ before: { changes: 1_000, releases: 0, tries: 60 } })
    expect([changeWords(t, 'changes', now), changeWords(t, 'releases', now), changeWords(t, 'tries', now), changeWords(t, 'agents', now)]).toEqual([{ said: '+24%', value: '1,000' }, { said: '(none before)', value: '0' }, { said: '0%', value: '60' }, null])
    expect([changeWords(t, 'changes', sums()), changeWords(t, 'changes', sums({ changes: 0, before: { changes: 0, releases: 0, tries: 0 } }))]).toEqual([null, null])
    expect(changeWords(t, 'tries', sums({ tries: 0, before: { changes: 0, releases: 0, tries: 60 } }))?.said).toBe('−100%')
  })
  test('of every kind of line, also where nobody is named', () => {
    const words = (key: StudioBuildersKey) => {
      const { name, of } = nameOf(t, key)
      return of === '' ? name : `${name} | ${of}`
    }
    expect([
      person('Olivia', true), person('Adam'), person(null), { by: 'person', person: null, isYou: false }, project('Invoices'), { by: 'unit', unit: { id: IDS.acme, name: 'North' } }, { by: 'unit', unit: null }, { by: 'day', at: '2026-12-31' },
      { by: 'week', at: '2026-12-28' }, { by: 'month', at: '2026-12' },
    ].map((key) => words(key as StudioBuildersKey))).toEqual([
      'Olivia | you', 'Adam', 'A person without a name', 'Without a person', 'Invoices', 'North', 'No unit', 'Thu, Dec 31, 2026', 'Week 53 | from Dec 28, 2026', 'December 2026',
    ])
  })
})

describe('the page', () => {
  test('has a name for each column and each choice, and the way to the other report', () => {
    const shown = view({ asked: { ...USUAL, columns: [...STUDIO_BUILDERS_COLUMNS] } })
    for (const [name] of Object.values(COLUMN_NAMES.words)) expect(plain(shown)).toContain(t(name))
    expect(shown.match(/data-use-choice="by"[^]*?<\/select>/)![0].match(/<option/g)).toHaveLength(STUDIO_BUILDERS_BY.length)
    expect(shown).toMatch(/aria-current="page" data-report-tab="builders"/)
    expect(shown).toContain('href="/o/acme/studio/all-runtimes/use"')
    expect(shown).toContain('href="/o/acme/studio"')
    expect(plain(shown)).toContain('Columns 13 of 13')
    expect(plain(view())).toContain(`Columns ${STUDIO_USUAL_BUILDERS_COLUMNS.length} of 13`)
  })
  test('a project is a way to it, and a person is none', () => {
    const lines = [{ key: person('Olivia', true), sums: sums(), lines: [{ key: project('Invoices <b>'), sums: sums() }], moreLines: 0 }]
    const shown = view({ asked: { ...USUAL, then: 'project' }, report: report({ then: 'project', lines }) })
    expect(shown).toMatch(new RegExp(`href="/o/acme/studio/projects/${IDS.acme}[^"]*"[^>]*>Invoices &lt;b&gt;</a>`))
    expect(shown).not.toMatch(/<a [^>]*>Olivia/)
  })
  test('whoever sees only themselves reads why, and only where persons are the lines', () => {
    const own = { people: 'role', lines: [{ key: person('Mia', true), sums: sums({ people: 1 }), lines: [], moreLines: 0 }] }
    expect(plain(view({ seesAll: false, report: report(own) }))).toContain('Of single people, you see yourself. Owners and Admins see everybody. The last line counts all of them.')
    expect(plain(view({ seesAll: false, report: report({ ...own, people: 'off' }) }))).toContain('This organisation shows nobody what single people do, so you see yourself alone.')
    const byProject = view({ seesAll: false, asked: { ...USUAL, by: 'project' }, report: report({ by: 'project', people: 'role', lines: [{ key: project('Invoices'), sums: sums(), lines: [], moreLines: 0 }] }) })
    expect(plain(byProject)).not.toContain('you see yourself')
    expect(plain(byProject)).toContain('Only what belongs to projects that you see counts here.')
    // who did nothing in these days has no line, and the sum is there all the same
    const nothing = view({ seesAll: false, report: report({ people: 'role', lines: [] }) })
    expect(nothing).toContain('data-use-level="total"')
    expect(plain(nothing)).not.toContain(t('studio.use.find.nothing'))
    expect(nothing).not.toContain('data-builders-none')
  })
  test('only an Owner or an Admin has the switch, and it stands as the organisation has it', () => {
    expect(view()).toMatch(/data-shows-people="on"[^]*aria-checked="true"/)
    expect(view({ report: report({ people: 'off' }) })).toMatch(/data-shows-people="off"[^]*aria-checked="false"/)
    expect(view({ seesAll: false, mayTurn: false, report: report({ people: 'role' }) })).not.toContain('data-shows-people')
    // alone in a personal space, nobody else is there to be shown
    expect(view({ mayTurn: false })).not.toContain('data-shows-people')
  })
  test('says from when tries are known, only where that matters', () => {
    const said = 'Tries and runs of tests are known since Dec 10, 2026.'
    expect(plain(view({ report: report({ triesFrom: '2026-12-10' }) }))).toContain(said)
    expect(plain(view({ asked: { ...USUAL, columns: ['changes'] }, report: report({ triesFrom: '2026-12-10' }) }))).not.toContain(said)
    for (const triesFrom of ['2026-12-01', null]) expect(plain(view({ report: report({ triesFrom }) }))).not.toContain('Tries and runs of tests are known')
    expect(plain(view({ report: report({ moreLines: 1, lines: [{ key: person('Olivia'), sums: sums(), lines: [], moreLines: 2 }] }) }))).toContain('3 more lines are only in the file.')
  })
  test('without anything it says so, has nothing to save, and the switch all the same', () => {
    const empty = view({ report: report({ total: sums({ people: 0, projects: 0, changes: 0, agents: none, workflows: none, documents: none, releases: 0, checked: 0, tries: 0, tryCostUsd: '0', tests: 0, lastOn: null }), lines: [], triesFrom: null }) })
    expect(plain(empty)).toContain('Nobody built anything in these days')
    expect(empty.match(/<button[^>]*disabled=""[^>]*data-use-file/g)).toHaveLength(2)
    expect(empty).toContain('data-shows-people="on"')
  })
  test('while it reads and when it cannot be read', () => {
    expect(plain(view({ report: null, reading: true }))).toContain('Loading the report…')
    const failed = view({ report: null, error: new Error('no') })
    expect(failed).toContain('role="alert"')
    expect(failed).not.toContain('data-use-lines')
    expect(view({ isOther: true, reading: true })).toContain('aria-busy="true"')
  })
})
