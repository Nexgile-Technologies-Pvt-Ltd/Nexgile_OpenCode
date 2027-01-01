/** What "Are we affected?" says (SCN-4). What somebody presses there runs in the browser (`e2e/cowork-packages.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { PACKAGE_FILE_PROBLEMS, PACKAGE_PLACE_PROBLEMS, PACKAGE_PLACE_TYPES, PACKAGE_SYSTEMS, type PackageAnswer, type PackageHit, type PackageOverview, type PackagePlace } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { readPackageQuestion } from '@nexgile/shared/package-versions'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { PACKAGES, packagesPath, questionOf } from '../../asked'
import { securityProblem } from '../../problems'
import { Answer } from '../Answer'
import { Lists, News } from '../Cards'
import { Question } from '../Question'
import { Repositories } from '../Repositories'
import type { SecurityClient } from '../../use-findings'
import type { ReadAnswer } from '../use-packages'
import { ageWords, answerWords, besideWords, FILE_PROBLEMS, hitName, namesOf, ofSystem, ownersWords, placeWords, PLACE_PROBLEMS, problemWords, sinceWords, throughWords, typeWord, versionWords, whenWithin, whenWords } from '../words'

const t = i18n.t.bind(i18n)
setupI18n()
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const NOW = new Date(2027, 0, 7, 9, 30).getTime()
const at = (day: number, hour: number, minute = 0) => new Date(2027, 0, day, hour, minute).toISOString()
const hit = (over: Partial<PackageHit> = {}): PackageHit => ({
  repository: { id: id(1), fullName: 'acme/shop-demo' }, place: { id: id(11), kind: 'main', type: 'branch', name: 'main' }, system: 'npm', name: 'left-stream', isAffected: 'yes', versions: ['2.4.0'], asks: [], through: ['csv-tools 5.1.0'], isDirect: false, isDev: false,
  since: at(7, 2, 10), isSinceLeast: false, owners: ['@shop-team'], files: ['package-lock.json'], fixedIn: '2.4.1', finding: null, ...over,
})
const answer = (over: Partial<PackageAnswer> = {}): PackageAnswer => ({
  asked: { kind: 'package', system: null, name: 'left-stream', everyVersion: false }, weaknesses: [], affected: 3, maybe: 0, of: 312, using: 3, items: [hit()], nextCursor: null, systems: ['npm'], entries: 402_118, seconds: 0.2, others: null, mayRepair: true, repairable: 3, ...over,
})
const overview = (over: Partial<PackageOverview> = {}): PackageOverview => ({
  repositories: 312, read: 312, waiting: 0, entries: 402_118, unread: { files: 0, repositories: 0, named: [] }, weaknesses: { isOn: true, readAt: at(7, 6), problem: null }, news: [], problem: null, hasOthers: false, mayMark: true, mayRepair: true, ...over,
})
const isSentence = (words: string) => words !== '' && !words.includes('web.security') && !words.includes('{{') && !/ {2}| \.$/.test(words)
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
const shown = (what: React.ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{what}</I18nextProvider>)

describe('the question', () => {
  test('stands in the address, and comes back from it', () => {
    const question = 'log4j-core >=2.0 <2.17.1 except 2.12.4 & more'
    expect(questionOf(new URL(packagesPath('acme', question), 'https://x.test').search)).toBe(question)
    expect([packagesPath('a b'), PACKAGES, questionOf(''), questionOf(`?q=${'x'.repeat(900)}`).length]).toEqual(['/o/a%20b/agents/security/packages', 'packages', '', 500])
  })
  test('for one system alone is understood by the platform', () => {
    for (const system of PACKAGE_SYSTEMS) {
      const own = ofSystem('left-stream before 2', system)
      if (system !== 'Debian') expect(readPackageQuestion(own!)).toMatchObject({ kind: 'package', ecosystem: system })
      else expect(own).toBeNull()
    }
  })
  const form = (over: Partial<PackageAnswer> | null, question = 'left-stream before 2.4.1') => shown(<Question question={question} slug="acme" answer={over && answer(over)} isLooking={false} input={{ current: null }} onLook={() => {}} />)
  test('has examples until something is asked, and when it is not understood', () => {
    expect(form(null, '')).toContain('left-stream before 2.4.1</code>')
    expect(form({})).not.toContain('data-examples')
    for (const why of ['name', 'range'] as const) {
      const page = form({ asked: { kind: 'unclear', why } })
      expect(page).toContain(`data-unclear="${why}"`)
      expect(page).toContain('aria-invalid="true"')
      expect(page).toContain('data-examples')
    }
  })
  test('names the weakness with a link, and the systems when there are two', () => {
    const weakness = { id: 'GHSA-2222-3333-4444', ids: ['GHSA-2222-3333-4444', 'CVE-2027-1'], url: 'https://osv.dev/vulnerability/GHSA-2222-3333-4444', severity: 'critical' as const, isMalicious: true, summary: 'Sends files <to> a stranger', publishedAt: at(6, 21, 14), packages: [] }
    const page = form({ weaknesses: [weakness, ...[1, 2, 3, 4].map((n) => ({ ...weakness, id: `CVE-2027-${n}0` }))], systems: ['npm', 'PyPI'] })
    expect(page).toMatch(/<a href="https:\/\/osv\.dev\/vulnerability\/GHSA-2222-3333-4444" target="_blank" rel="noreferrer"/)
    expect(plain(page)).toContain('made to do harm Sends files &lt;to&gt; a stranger')
    expect(page).toContain('2 more weaknesses')
    expect(page).toContain('q=pypi%3Aleft-stream+before+2.4.1')
  })
})

describe('the words', () => {
  test('of the answer, as the drawing has it', () => {
    expect(answerWords(t, answer())).toBe('3 of 312 repositories')
    expect(answerWords(t, answer({ affected: 0, maybe: 2 }))).toBe('None of 312 repositories is surely affected')
    expect(answerWords(t, answer({ affected: 0 }))).toBe('None of 312 repositories is affected')
    expect(answerWords(t, answer({ asked: { kind: 'package', system: 'npm', name: 'x', everyVersion: true }, using: 8 }))).toBe('8 of 312 repositories have it')
    expect(answerWords(t, answer({ asked: { kind: 'package', system: 'npm', name: 'x', everyVersion: true }, using: 0 }))).toBe('None of 312 repositories has it')
    expect(answerWords(t, answer({ asked: { kind: 'weakness', id: 'CVE-2027-1', isKnown: false }, affected: 0 }))).toBe('The open database has no weakness with this number.')
    for (const of of [0, 1, 2]) for (const over of [{ affected: of }, { affected: 0 }, { affected: 0, maybe: of }]) expect(isSentence(answerWords(t, answer({ of, ...over })))).toBe(true)
  })
  test('of what stands beside it', () => {
    expect(besideWords(t, answer({ affected: 3, maybe: 1, using: 9 }))).toEqual(['It is not sure for 1 more.', '5 others have it in versions that are not affected.'])
    expect(besideWords(t, answer({ affected: 0, using: 4 }))).toEqual(['4 have it in versions that are not affected.'])
    expect(besideWords(t, answer({ affected: 0, using: 0 }))).toEqual(['Nobody uses it here.'])
    expect(besideWords(t, answer())).toEqual([])
    expect(besideWords(t, answer({ asked: { kind: 'weakness', id: 'CVE-2027-1', isKnown: false }, using: 0 }))).toEqual([])
  })
  test('of a row', () => {
    expect([whenWords(t, at(7, 2, 10), NOW), whenWords(t, at(6, 22, 3), NOW)].map((one) => one.replace(/\u202f/g, ' '))).toEqual([expect.stringMatching(/^Today, 0?2:10/), expect.stringMatching(/^Yesterday, (22|10):03/)])
    expect(whenWords(t, at(4, 9), NOW)).toContain('Jan')
    expect(whenWithin(t, at(7, 2, 10), NOW)).toMatch(/^today at /)
    expect(sinceWords(t, hit({ isSinceLeast: true, since: at(4, 9) }))).toMatch(/^4 .* or earlier$|^Jan 4.* or earlier$/)
    expect([throughWords(t, hit()), throughWords(t, hit({ through: [], isDirect: true })), throughWords(t, hit({ through: null, isDirect: null })), throughWords(t, hit({ through: ['a 1', 'b 2'] }))]).toEqual(['csv-tools 5.1.0', 'itself', 'the file does not say', 'a 1, b 2'])
    expect([ownersWords(t, hit()), ownersWords(t, hit({ owners: [] }))]).toEqual(['@shop-team', 'nobody named'])
    expect([versionWords(t, hit()), versionWords(t, hit({ versions: [], asks: ['^2.0'] })), versionWords(t, hit({ versions: [] }))]).toEqual(['2.4.0', 'asked for: ^2.0', 'no version is said'])
    expect(hitName(t, hit())).toBe('shop-demo')
    expect(hitName(t, hit({ place: { id: id(12), kind: 'marked', type: 'tag', name: 'v1.4' } }))).toBe('shop-demo, Tag v1.4')
    expect(placeWords(t, { type: 'commit', name: 'a'.repeat(40) })).toBe(`Commit ${'a'.repeat(12)}`)
  })
  test('of repositories: two that have the same short name are told apart', () => {
    const nameOf = namesOf([{ id: id(1), fullName: 'acme/web' }, { id: id(2), fullName: 'labs/web' }, { id: id(3), fullName: 'acme/shop-demo' }, { id: id(3), fullName: 'acme/shop-demo' }])
    expect(['acme/web', 'labs/web', 'acme/shop-demo', 'acme/other'].map(nameOf)).toEqual(['acme/web', 'labs/web', 'shop-demo', 'other'])
    const tag = { id: id(12), kind: 'marked', type: 'tag', name: 'v1.4' } as const
    expect([hitName(t, hit({ repository: { id: id(2), fullName: 'labs/web' } }), nameOf), hitName(t, hit({ repository: { id: id(2), fullName: 'labs/web' }, place: tag }), nameOf)]).toEqual(['labs/web', 'labs/web, Tag v1.4'])
  })
  test('of every problem, and of the age of the open database', () => {
    for (const problem of [...PACKAGE_PLACE_PROBLEMS, ...PACKAGE_FILE_PROBLEMS]) expect(isSentence(problemWords(t, problem))).toBe(true)
    expect(Object.keys(PLACE_PROBLEMS).sort()).toEqual([...PACKAGE_PLACE_PROBLEMS].sort())
    expect(Object.keys(FILE_PROBLEMS).sort()).toEqual([...PACKAGE_FILE_PROBLEMS].sort())
    for (const type of PACKAGE_PLACE_TYPES) expect(isSentence(typeWord(t, type))).toBe(true)
    for (const problem of [null, 'away', 'broken', 'smaller'] as const) for (const readAt of [null, at(6, 6)]) expect(isSentence(ageWords(t, { isOn: true, readAt, problem }))).toBe(true)
    expect(ageWords(t, { isOn: true, readAt: at(6, 6), problem: 'broken' })).toContain('Its newest file is broken')
    expect(ageWords(t, { isOn: false, readAt: null, problem: null })).toContain('are not read on this platform')
  })
  test('of what the platform refuses', () => {
    const refused = (code: string, status: number, details?: unknown) => Object.assign(new Error(code), { name: 'PlatformApiError', code, status, details })
    expect(securityProblem(refused('conflict', 409, { reason: 'not_read' })).key).toBe('web.security.problem.notRead')
    expect(securityProblem(refused('limit_reached', 422, { limit: 'marked_versions', max: 20 }))).toEqual({ key: 'web.security.problem.tooManyVersions', values: { max: 20 } })
  })
})

describe('the answer', () => {
  const read = (value: PackageAnswer | null, over: Partial<ReadAnswer> = {}): ReadAnswer => ({ value, isOther: value === null, error: null, reading: false, again() {}, put() {}, more() {}, isReadingMore: false, moreFailed: false, ...over })
  const page = (value: PackageAnswer | null, over: Partial<ReadAnswer> = {}, about: PackageOverview = overview()) => shown(<Answer read={read(value, over)} overview={about} slug="acme" onRepair={() => {}} onUnread={() => {}} />)
  const finding = (over: Partial<NonNullable<PackageHit['finding']>> = {}) => ({ id: id(30), state: 'new' as const, isGiven: false, ...over })

  test('has a way to repair each one and all of them, for whoever may', () => {
    const html = page(answer({ items: [hit(), hit({ place: { ...hit().place, id: id(12) }, repository: { id: id(2), fullName: 'acme/warehouse' } })] }))
    expect(html).toContain('Let agents repair all 3')
    expect(html.match(/data-repair-one/g)).toHaveLength(2)
    expect(html).toContain('aria-label="Repair: warehouse"')
    const viewer = page(answer({ mayRepair: false }))
    expect([viewer.includes('data-repair-all'), viewer.includes('data-repair-one')]).toEqual([false, false])
  })
  test('does not offer what is given, what may stay, what is not sure and what was not asked as a weakness', () => {
    const offers = (over: Partial<PackageHit>, of: Partial<PackageAnswer> = {}) => page(answer({ items: [hit(over)], ...of })).includes('data-repair-one')
    expect(offers({})).toBe(true)
    expect(offers({ finding: finding({ isGiven: true }) })).toBe(false)
    expect(offers({ finding: finding({ state: 'accepted' }) })).toBe(false)
    expect(offers({ finding: finding({ state: 'not_a_problem' }) })).toBe(false)
    expect(offers({ finding: finding({ state: 'repaired' }) })).toBe(true)
    expect(offers({ isAffected: 'maybe' })).toBe(false)
    expect(offers({ place: { id: id(12), kind: 'marked', type: 'tag', name: 'v1' } })).toBe(false)
    expect(offers({}, { asked: { kind: 'package', system: null, name: 'left-stream', everyVersion: true } })).toBe(false)
    expect(page(answer({ items: [hit({ finding: finding({ isGiven: true }) })] }))).toMatch(new RegExp(`href="/o/acme/agents/security/${id(30)}"[^>]*aria-label="In repair: shop-demo. Open the finding"`))
  })
  test('says how sure it is, and where the package stands', () => {
    expect(page(answer({ items: [hit({ isAffected: 'maybe' })] }))).toContain('It comes straight from a repository.')
    expect(page(answer({ items: [hit({ isAffected: 'maybe', versions: [], asks: ['^2'] })] }))).toContain('No file says which version is installed.')
    expect(plain(page(answer({ asked: { kind: 'weakness', id: 'CVE-2027-1', isKnown: true }, items: [hit({ isDev: true, files: ['a', 'b', 'c', 'd', 'e'] })] })))).toContain('left-stream · a, b, c and 2 more · only for development')
  })
  test('names what it does not know', () => {
    const html = page(answer({ others: 2 }), {}, overview({ waiting: 4, unread: { files: 2, repositories: 1, named: [{ repository: { id: id(5), fullName: 'acme/old-tool' }, path: 'yarn.lock', problem: 'not_readable' }, { repository: { id: id(6), fullName: 'acme/playground' }, path: null, problem: 'no_access' }] } }))
    expect(plain(html)).toContain('Answered in 0.2 seconds from 402,118 entries. 2 lock files could not be read: old-tool 1 repository could not be reached: playground 4 repositories are still to be read for the first time. And 2 others that you may not see.')
    expect(html).toContain('title="This file is broken, or has a form that is not known."')
    // more than can be named: the list below has all
    expect(page(answer(), {}, overview({ unread: { files: 2, repositories: 0, named: [] } }))).toContain('data-unread-all')
    expect(page(answer({ others: 0 }))).not.toContain('data-others')
    expect(page(answer())).not.toContain('data-others')
  })
  test('names two repositories with the same short name in full: in the rows, at the buttons, below the answer and at the lists', () => {
    const two = answer({ items: [hit({ repository: { id: id(1), fullName: 'acme/web' } }), hit({ place: { ...hit().place, id: id(12) }, repository: { id: id(2), fullName: 'acme/warehouse' } })] })
    const beside = overview({ unread: { files: 1, repositories: 0, named: [{ repository: { id: id(5), fullName: 'labs/web' }, path: 'yarn.lock', problem: 'not_readable' }] } })
    const html = page(two, {}, beside)
    for (const part of ['>acme/web<', '>labs/web<', 'aria-label="Repair: acme/web"', '>warehouse<', 'aria-label="Repair: warehouse"']) expect(html).toContain(part)
    const lists = shown(<Lists client={{} as SecurityClient} orgId={id(7)} answer={answer({ items: [hit({ repository: { id: id(1), fullName: 'acme/web' } }), hit({ place: { ...hit().place, id: id(12) }, repository: { id: id(2), fullName: 'labs/web' } })] })} overview={overview()} rows={[]} onSaid={() => {}} />)
    expect(plain(lists)).toContain('acme/web, main labs/web, main')
  })
  test('waits, fails and asks for more', () => {
    expect(page(null)).toContain('Looking')
    expect(page(null, { error: Object.assign(new Error('x'), { name: 'PlatformApiError', code: 'network', status: 0 }) })).toContain('data-try-again')
    expect(page(answer({ asked: { kind: 'unclear', why: 'name' } }))).toBe('')
    expect(page(answer({ nextCursor: 'x' }), { moreFailed: true })).toContain('The next ones did not come.')
  })
})

describe('beside it', () => {
  const news = (over: Partial<PackageOverview['news'][number]>) => ({ id: 'GHSA-2222-3333-4444', system: 'npm' as const, name: 'left-stream', severity: 'high' as const, isMalicious: false, summary: 'Sends files', knownSince: at(7, 1), repositories: 3, toldAt: null, ...over })
  test('stands what is new, whom it hits and who was told', () => {
    const html = shown(<News slug="acme" overview={overview({ news: [news({ toldAt: at(7, 6, 2) }), news({ id: 'CVE-2027-2', name: 'yaml-lite', repositories: 0, severity: null }), news({ id: 'CVE-2027-3' })] })} />)
    expect(html.match(/data-mark="[a-z-]+"/g)).toEqual(['data-mark="told"', 'data-mark="not-affected"', 'data-mark="affected"'])
    expect(html).toContain('High · hits 3 repositories')
    expect(html).toContain('/o/acme/agents/security/packages?q=GHSA-2222-3333-4444')
    expect(shown(<News slug="acme" overview={overview()} />)).toContain('data-no-news')
    expect(shown(<News slug="acme" overview={overview({ weaknesses: { isOn: false, readAt: null, problem: null } })} />)).not.toContain('data-no-news')
  })
  test('stand the lists of the answer, else of the first repositories', () => {
    const lists = (value: PackageAnswer | null, over: Partial<PackageOverview> = {}) => shown(<Lists client={{} as SecurityClient} orgId={id(7)} answer={value} overview={overview(over)} rows={[]} onSaid={() => {}} />)
    expect(plain(lists(answer()))).toContain('shop-demo, main All 312')
    expect(lists(null)).toContain('data-lists="0"')
    expect(lists(null, { read: 0 })).toContain('data-no-lists')
  })
  test('stands what was read of each repository, and what could not be', () => {
    const place = (over: Partial<PackagePlace> = {}): PackagePlace => ({ id: id(70), kind: 'main', type: 'branch', name: 'main', commit: 'a'.repeat(40), readAt: at(7, 6), isReading: false, problem: null, files: 2, packages: 1_204, isCut: false, unread: [], ...over })
    const list = (places: PackagePlace[], mayMark = true) => shown(
      <Repositories
        client={{} as SecurityClient} orgId={id(7)} mayMark={mayMark} onSaid={() => {}} overview={overview()} query="" isUnread={false} heading={{ current: null }} onQuery={() => {}} onUnread={() => {}}
        read={{ list: { key: '', items: [{ id: id(5), repository: { id: id(5), fullName: 'acme/shop-demo' }, places }], total: 1, next: null }, isOther: false, error: null, reading: false, moreFailed: false, hasNews: false, more() {}, again() {}, put() {} }}
      />,
    )
    const whole = list([place()])
    expect(plain(whole)).toContain('1,204 packages in 2 files')
    expect([whole.includes('data-file-of-place'), whole.includes('data-mark-version')]).toEqual([true, true])
    // a repository of pictures: there is no list to take
    const none = list([place({ files: 0, packages: 0 })])
    expect(plain(none)).toContain('No file here names a package.')
    expect([none.includes('0 packages'), none.includes('data-file-of-place')]).toEqual([false, false])
    const broken = list([place({ isCut: true, problem: 'host_away', unread: [{ path: 'web/yarn.lock', problem: 'conflict' }] })], false)
    expect(plain(broken)).toMatch(/What was read before stays\..*web\/yarn\.lock/)
    expect([broken.includes('data-is-cut'), broken.includes('data-mark-version'), broken.includes('data-read-place')]).toEqual([true, false, false])
    expect(list([])).toContain('data-place-waits')
  })
})
