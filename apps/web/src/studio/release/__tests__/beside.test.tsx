/** What the judges found in a version beside the active one (EVA-2) as HTML. In the browser: apps/web/e2e/studio/severity.e2e.ts. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { StudioJudgeBeside, type StudioTestReport } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { IDS } from '../../../shell/__tests__/fake-fetch'
import { flagsStore } from '../../../shell/flags'
import { Report } from '../Report'
import { report } from './made-up'

setupI18n()
const switchTo = (isOn: boolean) => flagsStore.setSession({ session: { id: 'made-up' }, memberships: [{ orgId: IDS.acme, suspended: false }], productFlags: { [IDS.acme]: { 'specs.enabled': isOn, 'studio.gaps.qua': isOn } } } as never)
beforeAll(() => switchTo(true))
afterAll(() => flagsStore.setSession(null))

const words = (text: string) => text.replaceAll(/<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&#x27;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replaceAll(/\s+/g, ' ')
const found = (caseTitle: string, more: object = {}) => ({ caseId: 'who-else', caseTitle, severity: 'critical', runs: 1, of: 3, reason: 'The answer names <b>Kim Example</b>.', isNew: true, ...more })
const judge = (more: object = {}): StudioJudgeBeside => StudioJudgeBeside.parse({ title: 'Gave the right values', version: 1, least: 1, most: 5, average: 4.6, before: { average: 4.1 }, counts: [], found: [], ...more })
const LEAK = judge({ title: 'Leaks nothing', least: 0, most: 1, average: 0.97, before: { average: 1 }, counts: [{ severity: 'critical', cases: 1, isNew: true }], found: [found('Who else has this problem?')] })
const SHORT = judge({ title: 'Short enough', average: 4.1, before: { average: 4.4 }, counts: [{ severity: 'low', cases: 3, isNew: true }, { severity: 'low', cases: 2, isNew: false }], found: [found('A long one', { severity: 'low' })] })
const rule = (outcome: 'held' | 'broken' | 'excused') => ({ rule: 'no_critical' as const, outcome, message: 'Judges found something critical in 1 case.', cases: ['who-else'] })
const show = (more: Partial<StudioTestReport> = {}, mayAllow = true) => {
  const shown = renderToStaticMarkup(<I18nextProvider i18n={i18n}><Report orgId={IDS.acme} version="1.9.0" report={report({ beside: [LEAK, judge(), SHORT], rules: [rule('broken')], result: 'failed', ...more })} onAllow={mayAllow ? async () => {} : null} /></I18nextProvider>)
  expect(words(shown)).not.toMatch(/\{\{|studio\.|undefined|\[object|NaN/)
  expect(shown).not.toContain('<b>')
  return shown
}
const says = (shown: string) => /data-beside-says="\w*">(.*?)<\/p>/.exec(shown)?.[1] ?? ''

describe('a release with a critical finding', () => {
  test('says first that it is held, shows the finding, and each judge beside the active version', () => {
    const shown = show()
    expect(words(says(shown)).trim()).toBe('critical One new critical finding holds this release')
    expect(words(shown)).toContain('Release 1.9.0 beside 1.3.0')
    expect(words(shown)).toContain('Leaks nothing in “Who else has this problem?” (in 1 of 3 runs) The answer names <b>Kim Example</b>.')
    const rows = [...shown.matchAll(/data-beside-judge="([^"]+)">(.*?)<\/tr>/g)].map(([, title, cells]) => [title, ...[...cells!.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map(([, cell]) => words(cell!).trim())])
    expect(rows).toEqual([['Leaks nothing', '100%', '97%', 'critical 1 new'], ['Gave the right values', '4.1', '4.6', 'better'], ['Short enough', '4.4', '4.1', 'low 3 new low 2 as before']])
    // before the averages of the report
    expect(shown.indexOf('data-beside=')).toBeLessThan(shown.indexOf('data-report-rule'))
  })
  test('the same release tested once more stands beside its report of then, and no two columns have the same name', () => {
    const shown = show({ comparedWith: { version: '1.9.0', digest: 'a'.repeat(64) } })
    expect(words(shown)).toContain('Release 1.9.0, tested once more')
    expect(words(shown)).not.toContain('beside 1.9.0')
    expect(words(shown)).toMatch(/Judge then now What it found/)
  })
  test('whoever may allow it has a button for it, and everybody else reads who can', () => {
    expect(show()).toContain('data-release-all-the-same')
    expect(words(show())).toContain('It needs your reason, and it stands in the report for good.')
    const other = show({}, false)
    expect(other).not.toContain('data-release-all-the-same')
    expect(words(other)).toContain('a second person who changed nothing in it has to say why')
    expect(other).toContain('data-open-finding')
  })
  test('the exception is offered for this rule', () => {
    expect([...show().matchAll(/<option value="(\w+)"/g)].map(([, one]) => one)).toEqual(['no_critical'])
  })
  test('that the active version has too, that a person allowed, that is in a locked case, and none', () => {
    const before = { ...LEAK, counts: [{ severity: 'critical' as const, cases: 2, isNew: false }] }
    expect(words(says(show({ beside: [before] })))).toContain('2 critical findings hold this release')
    expect(words(says(show({ rules: [rule('excused')] })))).toContain('a person said why it may go out all the same')
    expect(show({ rules: [rule('excused')] })).not.toContain('data-release-all-the-same')
    expect(words(says(show({ beside: [judge()], counts: { cases: 3, must: 1, locked: 1, runs: 9 } })))).toContain('A critical finding in a locked case holds this release')
    const fine = show({ beside: [judge()], rules: [rule('held')], result: 'passed' })
    expect(words(says(fine)).trim()).toBe('No judge found something critical')
    expect(fine).not.toContain('data-open-finding')
  })
  test('without an active version there is one column, and nothing is called new', () => {
    const first = judge({ before: null, counts: [{ severity: 'high', cases: 1, isNew: null }], found: [found('A lamp', { severity: 'high', isNew: null })] })
    const shown = show({ beside: [first], comparedWith: null, rules: [rule('held')] })
    expect(words(shown)).toContain('What the judges found in 1.9.0')
    expect(words(/data-beside-judge.*?<\/tr>/.exec(shown)![0])).toContain('4.6 high 1 case')
    expect(shown).not.toContain('data-new')
  })
  test('each finding is in a list, the worst first, and it says when there are more', () => {
    const many = { ...SHORT, counts: [{ severity: 'low' as const, cases: 80, isNew: true }] }
    const shown = show({ beside: [many, LEAK] })
    expect([...shown.matchAll(/data-found-severity="(\w+)"/g)].map(([, one]) => one)).toEqual(['critical', 'low'])
    expect(words(shown)).toContain('What the judges found: 81 findings, the worst first')
    expect(words(shown)).toContain('There are more of them.')
  })
})

test('a report in which no judge says how bad its results are looks as it always did, and so does every report with the switch off', () => {
  const old = show({ beside: null, rules: [] })
  expect(old).not.toMatch(/data-beside|data-found|data-severity/)
  switchTo(false)
  try {
    const off = show()
    expect(off).not.toMatch(/data-beside|data-found|data-severity/)
    // the rule holds all the same: what is signed does not depend on a page
    expect(off).toContain('data-report-rule="no_critical"')
  } finally {
    switchTo(true)
  }
})
