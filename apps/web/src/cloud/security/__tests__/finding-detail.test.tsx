/** What stands on one finding for whom (SCN-1): the buttons of each state, a person alone, and what a scanner wrote, which is never read as HTML. The rest runs in the browser (`e2e/cowork-security.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { CODE_FINDING_STATES, CODE_QUALITY_AREAS, type CodeFinding, type CodeMeasurement } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { FindingDetail, type FindingDetailProps } from '../FindingDetail'

setupI18n()
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T10:00:00.000Z'
const SONAR = { kind: 'scanner', name: 'SonarQube', ref: null } as const
const finding = (over: Partial<CodeFinding> = {}): CodeFinding => ({
  id: id(1), repository: { id: id(900), fullName: 'shop/web' }, area: 'security', kind: 'sql_injection', cwe: [89], severity: 'high', confidence: 'sure', title: 'SQL', path: 'src/a.ts', startLine: 4, endLine: null, dependency: null, amount: null,
  state: 'new', acceptedUntil: null, pullRequest: null, assignee: null, foundBy: [SONAR], openedAt: AT, lastSeenAt: AT, version: 1, fileUrl: null, description: null, steps: [], proposal: null, code: null, advisories: [],
  stateReason: null, stateBy: null, stateAt: AT, firstSeenAt: AT, places: [], events: [], similar: { total: 0, items: [] }, groupKey: 'security:sql_injection', repair: null, mayAccept: true, entries: [], reach: null, ...over,
})
const html = (over: Partial<CodeFinding> = {}, props: Partial<FindingDetailProps> = {}) =>
  renderToStaticMarkup(<I18nextProvider i18n={i18n}><FindingDetail finding={finding(over)} isOther={false} mayWrite mayRepair={false} isPersonal={false} myId={id(5)} busy={false} hrefOf={(one) => `/x/${one}`} likeHref="/like" onStep={() => {}} onTake={() => {}} {...props} /></I18nextProvider>)
const steps = (page: string) => [...page.matchAll(/data-step="([a-z_]+)"/g)].map(([, name]) => name).join(' ')
const WHO = 'take assignee severity'

describe('the buttons', () => {
  test('each state has what can follow it', () => {
    expect(Object.fromEntries(CODE_FINDING_STATES.map((state) => [state, steps(html({ state }))]))).toEqual({
      new: `confirmed not_a_problem accepted repaired ${WHO}`, confirmed: `not_a_problem accepted repaired ${WHO}`, in_repair: `new not_a_problem accepted repaired ${WHO}`, repaired: `new ${WHO}`, not_a_problem: `new ${WHO}`, accepted: `new ${WHO}`,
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

describe('the repair by an agent', () => {
  const repair = (over: Partial<NonNullable<CodeFinding['repair']>> = {}): CodeFinding['repair'] => ({
    id: id(70), thread: { id: id(71), state: 'working', link: 'https://app.example.test/o/acme/agents/w/1', error: null }, pullRequest: null, isUnfinished: false, branch: 'main', askedBy: { userId: id(5), displayName: 'Ann' }, askedAt: AT, ended: null, findings: 1, measured: [], ...over,
  })
  const thread = (state: NonNullable<NonNullable<CodeFinding['repair']>['thread']>['state'], error: string | null = null) => ({ id: id(71), state, link: null, error })
  const PR = { number: 218, url: 'https://git.example.test/shop/web/pull/218' }

  test('is the first button of an open finding, and is not there for who may not start one', () => {
    expect(steps(html({}, { mayRepair: true }))).toBe(`repair confirmed not_a_problem accepted repaired ${WHO}`)
    expect(steps(html({ state: 'confirmed' }, { mayRepair: true }))).toBe(`repair not_a_problem accepted repaired ${WHO}`)
    for (const state of ['in_repair', 'repaired', 'not_a_problem', 'accepted'] as const) expect(steps(html({ state }, { mayRepair: true }))).not.toContain('repair ')
    expect(steps(html({}, { mayRepair: true, mayWrite: false }))).toBe('')
  })

  test('while it works nobody says that the finding is open: the thread is stopped for that', () => {
    expect(steps(html({ state: 'in_repair', repair: repair() }))).toBe(`not_a_problem accepted repaired ${WHO}`)
    expect(steps(html({ state: 'in_repair', repair: repair({ thread: thread('finished'), pullRequest: PR }) }))).toBe(`new not_a_problem accepted repaired ${WHO}`)
  })

  test('says where it stands, with the thread, the pull request and who asked', () => {
    const words = (over: Parameters<typeof repair>[0], state: CodeFinding['state'] = 'in_repair') => {
      const page = html({ state, repair: repair(over) })
      const part = page.slice(page.indexOf('data-repair='))
      return part.slice(part.indexOf('>') + 1, part.indexOf('</p></div>')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    }
    expect(words({})).toStartWith('An agent repairs it. Open the thread Ann asked for it on')
    expect(words({ thread: thread('queued') })).toStartWith('An agent begins with the repair. Ann')
    expect(words({ thread: thread('needs_you') })).toStartWith('The agent that repairs it has a question.')
    expect(words({ thread: thread('finished'), pullRequest: PR, findings: 3 })).toMatch(/^The repair is ready\. A person looks at it and merges it\. Pull request #218 .* It is about 2 other findings too\.$/)
    expect(words({ thread: thread('finished'), pullRequest: PR, isUnfinished: true })).toStartWith('The repair is not finished: its pull request is a draft, or its checks fail. The thread says why. Pull request #218')
    expect(words({ thread: thread('finished') })).toStartWith('The agent is done. Its pull request comes in a moment, if it made one.')
    expect(words({ thread: null, pullRequest: null })).toStartWith('The thread that repaired it was deleted.')
    expect(words({ ended: 'merged', pullRequest: PR }, 'repaired')).toStartWith('An agent repaired it in main. Pull request #218')
    expect(words({ ended: 'closed', pullRequest: PR }, 'new')).toStartWith('The pull request of the last repair was closed without a merge.')
    expect(words({ ended: 'no_change', thread: thread('finished') }, 'new')).toStartWith('The last repair ended without a change.')
    expect(words({ ended: 'no_change', thread: thread('failed') }, 'new')).toStartWith('The agent could not repair it.')
    expect(words({ ended: 'no_change', thread: thread('failed', 'The workspace is gone.') }, 'new')).toStartWith('The agent could not repair it. The workspace is gone. Ann')
    expect(words({ ended: 'no_change', thread: thread('stopped') }, 'new')).toStartWith('The last repair was stopped.')
  })

  test('the mark of the state names its pull request', () => {
    expect(html({ state: 'in_repair', pullRequest: PR })).toContain('In repair #218')
    expect(html({ state: 'in_repair' })).toContain('In repair<')
  })
})

describe('other scanners', () => {
  const entry = (over: Partial<CodeFinding['entries'][number]>) => ({ source: 'Snyk', number: 'SNYK-JS-1', url: 'https://app.snyk.test/1', state: 'open', isWaiting: false, refused: null, lastSeenAt: AT, ...over }) as const
  test('each entry has its number, its link, how it stands there, and why it does not take what was said here', () => {
    const page = html({ entries: [entry({}), entry({ source: 'SonarQube', number: null, url: null, state: 'fixed' }), entry({ number: 'A-2', state: 'open', isWaiting: true }), entry({ number: 'A-3', refused: 'no_right' }), entry({ number: 'A-4', state: 'gone' })] })
    expect(page).toContain('At other scanners')
    expect(page).toMatch(/<a href="https:\/\/app\.snyk\.test\/1" target="_blank" rel="noreferrer"[^>]*>Snyk SNYK-JS-1/)
    expect(page).toContain('Closed there as repaired.')
    expect(page).toContain('Open there. What was said here is written there in a moment.')
    expect(page).toContain('What was said here was not taken there: The scanner does not let us read this.')
    expect(page.match(/data-entry=/g)).toHaveLength(4)
    expect(page).toContain('data-show-all="entries"')
    expect(html({})).not.toContain('At other scanners')
  })
  test('whether the program gets there is a hint that says who found it out', () => {
    const reached = html({ reach: { reach: 'reached', by: null, from: ['POST /search · src/server.ts:9', '<b>', 'c', 'd', 'e', 'f', 'g'], at: AT } })
    expect(reached).toContain('The program gets there')
    expect(reached).toContain('Looked up in the code graph')
    expect(reached).toContain('POST /search · src/server.ts:9')
    expect(reached).toContain('&lt;b&gt;')
    expect(reached).toContain('and 2 more ways')
    const not = html({ reach: { reach: 'not_seen', by: 'Snyk', from: [], at: AT } })
    expect(not).toContain('It can still be there: this is only a hint.')
    expect(not).toContain('Snyk said it')
    expect(html({})).not.toContain('data-reach')
  })
})

describe('how much it is, and what the repair proves', () => {
  const measured = (over: Partial<CodeMeasurement>): CodeMeasurement => ({ findingId: id(1), moment: 'before', way: 'command', value: 214, unit: 'questions', of: 'one page of 50 orders', by: 'bun test src/orders.count.test.ts', passed: false, missing: null, at: AT, ...over })
  const page = (all: CodeMeasurement[], over: Partial<CodeFinding> = {}) => html({
    area: 'speed', kind: 'query_in_loop', cwe: [], state: 'in_repair', ...over,
    repair: { id: id(70), thread: null, pullRequest: null, isUnfinished: false, branch: 'main', askedBy: null, askedAt: AT, ended: null, findings: 1, measured: all },
  })
  const wordsOf = (text: string) => text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  test('a number that was counted by reading says so, one of a program does not', () => {
    expect(wordsOf(html({ area: 'speed', amount: { value: 214, unit: 'questions', of: 'one page of 50 orders' } }))).toContain('Counted by reading the code: about 214 questions for one page of 50 orders.')
    expect(wordsOf(html({ area: 'unused', amount: { value: 1, unit: 'lines', of: null } }))).toContain('How much code it is: 1 line.')
    expect(wordsOf(html({ area: 'tests', amount: { value: 40, unit: 'percent', of: null } }))).toContain('What tests run through in this file: 40% covered.')
    expect(html({ amount: null })).not.toContain('data-amount')
  })
  test('the same number before and after, with what counted it', () => {
    const better = page([measured({}), measured({ moment: 'after', value: 2, passed: true })])
    expect(wordsOf(better)).toContain('What the repair proves 214 → 2 questions for one page of 50 orders Counted by bun test src/orders.count.test.ts')
    expect(better).toContain('data-proof="better"')
    const worse = page([measured({}), measured({ moment: 'after', value: 300, passed: true })])
    expect(worse).toContain('data-proof="not_better"')
    expect(wordsOf(worse)).toContain('That is no better than before.')
  })
  test('coverage, a page and the checks have words of their own', () => {
    expect(wordsOf(page([measured({ way: 'coverage', value: 61, unit: 'percent', of: 'src/a.ts', by: 'coverage/lcov.info', passed: null }), measured({ moment: 'after', way: 'coverage', value: 74, unit: 'percent', of: 'src/a.ts', by: 'coverage/lcov.info', passed: null })]))).toContain('61% → 74% of src/a.ts From the coverage file coverage/lcov.info')
    expect(wordsOf(page([measured({ way: 'page', value: 3, unit: 'barriers', of: null, by: '/cart', passed: null }), measured({ moment: 'after', way: 'page', value: 0, unit: 'barriers', of: null, by: '/cart', passed: null })]))).toContain('3 → 0 barriers Checked with axe on /cart')
    expect(wordsOf(page([measured({ way: 'checks', value: null, unit: null, of: null, by: 'bun test', passed: true }), measured({ moment: 'after', way: 'checks', value: null, unit: null, of: null, by: 'bun test', passed: true })]))).toContain('The build and the tests before: green. After: green. With bun test')
  })
  test('what is missing is said, and what belongs to another finding is not here', () => {
    const missing = page([measured({ way: 'page', value: null, unit: null, of: null, by: null, passed: null, missing: 'The page asks for a sign-in.' })])
    expect(wordsOf(missing)).toContain('Before: not measured. The page asks for a sign-in.')
    expect(missing).not.toContain('data-proof')
    expect(page([measured({ findingId: id(2) }), measured({ findingId: null })])).not.toContain('What the repair proves')
    expect(page([measured({ missing: '<img src=x>\u202E', value: null, unit: null })])).not.toMatch(/<img|\u202E/)
  })
  test('the way to it is called what it is', () => {
    const titles = [...CODE_QUALITY_AREAS, 'security'].map((area) => /data-finding-part="steps"><h3[^>]*>([^<]+)/.exec(html({ area, steps: ['One'] }))![1])
    expect(new Set(titles).size).toBe(5)
    for (const title of titles) expect(title).not.toContain('web.')
  })
})
