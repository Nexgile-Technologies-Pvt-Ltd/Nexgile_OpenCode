/** What stands on one finding for whom (SCN-1): the buttons of each state, a person alone, and what a scanner wrote, which is never read as HTML. The rest runs in the browser (`e2e/cowork-security.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { CODE_FINDING_STATES, type CodeFinding } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { FindingDetail, type FindingDetailProps } from '../FindingDetail'

setupI18n()
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T10:00:00.000Z'
const SONAR = { kind: 'scanner', name: 'SonarQube', ref: null } as const
const finding = (over: Partial<CodeFinding> = {}): CodeFinding => ({
  id: id(1), repository: { id: id(900), fullName: 'shop/web' }, area: 'security', kind: 'sql_injection', cwe: [89], severity: 'high', confidence: 'sure', title: 'SQL', path: 'src/a.ts', startLine: 4, endLine: null, dependency: null,
  state: 'new', acceptedUntil: null, assignee: null, foundBy: [SONAR], openedAt: AT, lastSeenAt: AT, version: 1, fileUrl: null, description: null, steps: [], proposal: null, code: null, advisories: [],
  stateReason: null, stateBy: null, stateAt: AT, firstSeenAt: AT, places: [], events: [], similar: { total: 0, items: [] }, groupKey: 'security:sql_injection', mayAccept: true, ...over,
})
const html = (over: Partial<CodeFinding> = {}, props: Partial<FindingDetailProps> = {}) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><FindingDetail finding={finding(over)} isOther={false} mayWrite isPersonal={false} myId={id(5)} busy={false} hrefOf={(one) => `/x/${one}`} likeHref="/like" onStep={() => {}} onTake={() => {}} {...props} /></I18nextProvider>)
const steps = (page: string) => [...page.matchAll(/data-step="([a-z_]+)"/g)].map(([, name]) => name).join(' ')
const WHO = 'take assignee severity'

describe('the buttons', () => {
  test('each state has what can follow it', () => {
    expect(Object.fromEntries(CODE_FINDING_STATES.map((state) => [state, steps(html({ state }))]))).toEqual({
      new: `confirmed not_a_problem accepted repaired ${WHO}`, confirmed: `not_a_problem accepted repaired ${WHO}`, in_repair: WHO, repaired: `new ${WHO}`, not_a_problem: `new ${WHO}`, accepted: `new ${WHO}`,
    })
  })
  test('nobody presses what they may not', () => {
    expect(steps(html({ mayAccept: false }))).toBe(`confirmed not_a_problem repaired ${WHO}`)
    expect(steps(html({}, { mayWrite: false }))).toBe('')
    expect(steps(html({ assignee: { userId: id(5), displayName: 'Me' } }))).not.toContain('take')
  })
  test('a person alone gives it to nobody', () => {
    expect(steps(html({}, { isPersonal: true }))).toBe('confirmed not_a_problem accepted repaired severity')
    expect(html({}, { isPersonal: true })).not.toContain('data-assignee')
  })
})

describe('what a scanner wrote', () => {
  const page = html({
    title: '<img src=x onerror=alert(1)>', description: 'a\u202Eb', steps: ['One', 'Two'], advisories: ['CVE-2026-1', 'GHSA-x'], proposal: 'Bind it.', fileUrl: 'https://git.example.test/a#L4', startLine: 2, endLine: 3,
    code: { startLine: 1, lines: ['one', '<script>two</script>', 'three', 'four'] }, dependency: null,
    places: Array.from({ length: 6 }, (_, n) => ({ branch: `b${n}`, isDefaultBranch: n === 0, source: SONAR, rule: 'S1', url: n === 0 ? 'https://sonar.example.test/1' : null, path: 'src/a.ts', startLine: 2, endLine: null, commit: null, firstSeenAt: AT, lastSeenAt: AT, goneAt: n === 1 ? AT : null, goneWhy: n === 1 ? 'merged' as const : null })),
  })
  test('is text, without signs that turn it around', () => {
    expect(page).not.toMatch(/<img|<script|\u202E/)
    expect(page).toContain('&lt;script&gt;two')
    expect(page).toContain('CVE-2026-1, GHSA-x')
  })
  test('its lines are marked for eyes and ears, and links leave without a trace', () => {
    expect([...page.matchAll(/data-line="(\d)" data-is-meant/g)].map(([, line]) => line)).toEqual(['2', '3'])
    expect(page.match(/Found here:/g)).toHaveLength(2)
    for (const [link] of page.matchAll(/<a [^>]*target="_blank"[^>]*>/g)) expect(link).toContain('rel="noreferrer"')
    expect(page.match(/data-place=/g)).toHaveLength(4)
    expect(page).toContain('Show 2 more')
  })
  test('a package says which version is better, or that none is known', () => {
    const lodash = { ecosystem: 'npm', name: 'lodash', version: '4.17.20', fixedIn: '4.17.21' }
    expect(html({ dependency: lodash })).toContain('Version 4.17.21 of lodash does not have it any more.')
    expect(html({ dependency: { ...lodash, fixedIn: null } })).toContain('No version of lodash without it is known.')
  })
})
