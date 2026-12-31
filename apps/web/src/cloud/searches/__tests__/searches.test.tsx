/** What the page Searches shows of one search for whom (SCN-2, SCN-5): its steps, its money, what nobody read, and the words of each end. The rest runs in the browser (`e2e/cowork-searches.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { CODE_SEARCH_LEFT_OUT, CODE_SEARCH_NOT_READ, CODE_SEARCH_REASONS, CODE_SEARCH_STAGES, CODE_SEARCH_STATUSES, CODE_SEARCHES, PlatformApiError, type CodeSearch, type CodeSearchKind, type CodeSearchSettings, type RepositoryCodeSearches } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { placeOf, searchesPath } from '../address'
import { LookFor } from '../LookFor'
import { REASON_KEYS, searchRefusal } from '../problems'
import { NoSearchYet, SearchCard } from '../SearchCard'
import { bodyOf } from '../SearchSettings'
import { limitIn, nextLimit } from '../StartDialog'
import { firstOf, withSearch } from '../use-searches'
import { foundWords, KIND_KEYS, plannedWords, resultWords, stageNumbers, stageWords, statusWords, testsWords, unknownWords } from '../words'

setupI18n()
const t = i18n.t.bind(i18n)
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-01T10:00:00.000Z'
const html = (node: ReactNode) => renderToStaticMarkup(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>)
const wordsOf = (page: string) => page.replace(/<[^>]+>/g, ' ').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')

const search = (over: Partial<CodeSearch> = {}): CodeSearch => ({
  id: id(1), repository: { id: id(900), fullName: 'acme/shop-demo' }, search: 'weaknesses', scope: 'all', trigger: 'person', requestedBy: { userId: id(5), displayName: 'Olivia Owner' }, branch: 'main', commit: '3f2a1bc94d5e6f708192a3b4c5d6e7f809182736', since: null,
  status: 'running', reason: null, waitsUntil: null, costUsd: 6.1, expectedUsd: 14, limitUsd: 20, model: 'claude-opus', workedSeconds: 845, notRead: 0, createdAt: AT, startedAt: AT, finishedAt: null, mayStop: true, mayContinue: false,
  stages: [{ stage: 'understand', state: 'done', done: 32, total: null }, { stage: 'decide', state: 'done', done: 9, total: null }, { stage: 'follow', state: 'works', done: 61, total: 140 }, { stage: 'disprove', state: 'waits', done: 0, total: 18 }, { stage: 'write', state: 'waits', done: null, total: null }],
  counts: { files: 0, lines: 0, parts: 0, partsRead: 0, suspicions: 0, disproved: 0, unchecked: 0, holds: 0, added: 0, back: 0, gone: 0, quiet: 0 }, notReadParts: [], leftOut: [], picture: null, notes: { file: null, page: false }, unknownLanguages: [], tests: null, ...over,
})
const card = (over: Partial<CodeSearch> = {}, aiSettingsHref: string | null = '/ai') => html(<SearchCard search={search(over)} busy={false} isOther={false} findingsHref="/findings" aiSettingsHref={aiSettingsHref} onStop={() => {}} onContinue={() => {}} refused={null} />)

describe('one search', () => {
  test('says what the picture of the issue says', () => {
    const page = card({ notRead: 1, notReadParts: [{ title: 'legacy/', files: 12, why: 'limit' }] })
    const says = wordsOf(page)
    for (const one of ['Weaknesses in shop-demo', 'Works, 14 min', 'Stop', 'Understand the program and what comes in 32 ways in', 'Decide what is worth attacking 9 places', 'Follow each way to a dangerous place 61 of 140', 'Try to disprove each suspicion 18 wait', 'Write down what holds', '6.10 US dollars of about 14, limit 20', 'Part legacy/ was not read: the limit was not enough.']) expect(says).toContain(one)
    expect([...page.matchAll(/data-stage="[a-z]+" data-state="([a-z]+)"/g)].map(([, state]) => state)).toEqual(['done', 'done', 'works', 'waits', 'waits'])
    expect(page.match(/aria-current="step"/g)).toHaveLength(1)
  })
  test('nobody presses what they may not', () => {
    expect(card({ mayStop: false })).not.toMatch(/data-(?:stop|continue)-search/)
    expect(card({ status: 'stopped', reason: 'person_stopped', mayStop: false, mayContinue: true })).toMatch(/data-continue-search/)
  })
  test('every way to wait, to stand still and to end has its words, and only what helps leads to the settings', () => {
    for (const reason of CODE_SEARCH_REASONS) {
      expect(i18n.exists(REASON_KEYS[reason])).toBe(true)
      expect(card({ status: 'stopped', reason })).toContain(`data-reason="${reason}"`)
    }
    expect(card({ status: 'stopped', reason: 'no_ai_connection' })).toContain('href="/ai"')
    expect(card({ status: 'stopped', reason: 'no_ai_connection' }, null)).not.toContain('data-ai-settings')
    expect(wordsOf(card({ status: 'queued', reason: 'day_cost_limit', waitsUntil: AT }))).toMatch(/used up\. It goes on by itself on Dec/)
    expect(card({ status: 'running', reason: 'model_unavailable' })).not.toContain('data-reason')
    for (const status of CODE_SEARCH_STATUSES) expect(statusWords(t, { status, workedSeconds: 0 })).not.toContain('web.')
  })
  test('what came out: numbers that are nothing are not said', () => {
    const over = { status: 'completed', stages: search().stages.map((stage) => ({ ...stage, state: 'done' as const })), costUsd: 13.2, notRead: 0 } as const
    const counts = { ...search().counts, holds: 5, added: 3, gone: 1, disproved: 13 }
    const says = wordsOf(card({ ...over, counts }))
    for (const one of ['5 weaknesses hold.', '3 are new.', '1 from before is not in the code any more.', '13 suspicions were disproved.', 'Look at the findings', '13.20 US dollars, limit 20']) expect(says).toContain(one)
    expect(says).not.toMatch(/repaired once|accepted or marked|not checked/)
    expect(wordsOf(card(over))).toContain('Nothing that was suspected holds.')
  })
  test('each part that nobody read is named, and the many are folded', () => {
    const parts = CODE_SEARCH_NOT_READ.map((why, n) => ({ title: `src/<b>${n}`, files: 1, why }))
    const page = card({ notRead: 10, notReadParts: parts })
    expect([...page.matchAll(/data-part-not-read="([a-z_]+)"/g)].map(([, why]) => why)).toEqual([...CODE_SEARCH_NOT_READ])
    expect(page).not.toContain('<b>')
    expect(wordsOf(page)).toContain('7 more parts were not read')
    expect(wordsOf(page)).toContain('and 3 more')
    expect(wordsOf(card({ notRead: 1, notReadParts: [{ title: '', files: 49_000, why: 'too_many_files' }] }))).toContain('49,000 more files where something could be found were not read')
    expect(wordsOf(card({ search: 'unused_code', notRead: 1, notReadParts: [{ title: '', files: 12, why: 'too_much' }] }))).toContain('Pieces in 12 more files were not looked at')
  })
  test('what agents wrote and what the repository says is text only', () => {
    const evil = '<img src=x onerror=alert(1)>\u202Etxt'
    const page = card({
      picture: { program: evil, callers: evil }, model: evil, notes: { file: evil, page: true }, leftOut: CODE_SEARCH_LEFT_OUT.map((why) => ({ why, files: 2, examples: [evil, evil, evil] })), repository: { id: id(900), fullName: `acme/${evil}` }, branch: evil,
      requestedBy: { userId: id(5), displayName: evil }, counts: { ...search().counts, files: 3, lines: 1_200 }, since: 'a'.repeat(40),
    })
    expect(page).not.toMatch(/<img|\u202E/)
    expect(wordsOf(page)).toContain('3 files with 1,200 lines of code. Only what changed after aaaaaaaa.')
    expect(page.match(/data-left-out=/g)).toHaveLength(CODE_SEARCH_LEFT_OUT.length)
  })
  test('before the first one, only who may start one gets a button', () => {
    const none = (mayStart: boolean) => html(<NoSearchYet repository="acme/shop-demo" mayStart={mayStart} isOff={false} onStart={() => {}} />)
    expect(none(true)).toContain('data-start-first')
    expect(none(false)).not.toContain('<button')
  })
})

const settings = (over: Partial<CodeSearchSettings> = {}): CodeSearchSettings => ({ atNight: false, eachMonth: false, beforeVersion: false, versionBranches: 'release/*', timeZone: 'UTC', limitUsd: 20, nightLimitUsd: 5, notes: '', version: 0, changedAt: null, nextAt: null, ...over })
const of = (over: Partial<RepositoryCodeSearches> = {}, kind: Partial<RepositoryCodeSearches['searches'][number]> = {}): RepositoryCodeSearches => ({
  repository: { id: id(900), fullName: 'acme/shop-demo', defaultBranch: 'main' }, searches: [{ search: 'weaknesses', settings: settings(), latest: null, lastAt: null, open: null, notReady: null, ...kind }], notReady: null, mayStart: true, mayManage: true, ...over,
})

describe('what to look for', () => {
  const lookFor = (value: RepositoryCodeSearches) => html(<LookFor of={value} busy={false} isOther={false} shownId={id(77)} findingsHrefOf={(search) => `/found/${search}`} searchHrefOf={(one) => `/search/${one}`} onPlanned={() => {}} onSettings={() => {}} onStart={() => {}} />)
  test('says when it begins by itself', () => {
    expect(plannedWords(t, settings({ atNight: true, eachMonth: true }))).toBe('each night what changed, each month all')
    expect(plannedWords(t, settings({ beforeVersion: true }))).toBe('before a version what changed (release/*)')
    expect(plannedWords(t, settings())).toBe('only when somebody starts it')
  })
  test('a Viewer sees the switch and moves nothing; an Editor starts; an Owner does both', () => {
    const [viewer, editor, owner] = [of({ mayStart: false, mayManage: false }), of({ mayManage: false }), of()].map(lookFor)
    expect([viewer, editor, owner].map((page) => [/data-planned/.test(page!), /<input[^>]* disabled=""/.test(page!), /data-start=/.test(page!), /data-search-settings/.test(page!)])).toEqual([[true, true, false, false], [true, true, true, false], [true, false, true, true]])
  })
  test('nothing starts beside one that is at work, or when nothing could', () => {
    const isOff = (page: string) => /<button[^>]*disabled=""[^>]*data-start=/.test(page)
    expect([isOff(lookFor(of())), isOff(lookFor(of({}, { latest: search() }))), isOff(lookFor(of({ notReady: 'no_ai_connection' })))]).toEqual([false, true, true])
  })
  test('one search that cannot begin says why, and the others can', () => {
    const graph = { ...of().searches[0]!, search: 'unused_code' as const, notReady: 'no_code_graph' as const }
    const page = lookFor({ ...of(), searches: [...of().searches, graph] })
    const [first, second] = page.split('data-kind="unused_code"')
    expect([/disabled=""[^>]*data-start=/.test(first!), /disabled=""[^>]*data-start=/.test(second!), /<input[^>]* disabled=""/.test(second!)]).toEqual([false, true, true])
    expect(wordsOf(second!)).toContain('This search needs the code graph. It is switched off for this organisation.')
    // what was planned before the graph was switched off can still be taken back
    expect(/<input[^>]* disabled=""/.test(lookFor(of({}, { ...graph, settings: settings({ atNight: true }) })))).toBe(false)
  })
  test('what is open leads to the view of its kind, and one at work to its own page', () => {
    const open = { findings: 9, files: 4, worst: { value: 214, unit: 'questions' as const, of: 'one page of 50 orders' }, lines: null, coverage: null }
    const page = lookFor(of({}, { search: 'slow_places', open, latest: search({ search: 'slow_places' }) }))
    expect(page).toContain('href="/found/slow_places"')
    expect(wordsOf(page)).toContain('found 9, the worst: about 214 questions for one page of 50 orders')
    expect(page).toContain(`href="/search/${id(1)}"`)
    expect(lookFor(of({}, { latest: search({ id: id(77) }) }))).not.toContain('href="/search/')
    expect(lookFor(of({}, { open: { ...open, findings: 0 } }))).not.toContain('href="/found/')
  })
  test('the first settings are in the time zone of whoever writes them', () => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(bodyOf(settings({ timeZone: 'UTC' })).timeZone).toBe(here)
    expect(bodyOf(settings({ timeZone: 'Asia/Tokyo', version: 2 })).timeZone).toBe('Asia/Tokyo')
    expect(Object.keys(bodyOf(settings()))).not.toContain('nextAt')
  })
})

describe('each kind of search', () => {
  const says = (words: string) => { expect(words).not.toMatch(/web\.searches|\{\{|undefined/); return words }
  test('has a name, stages with numbers, and a sentence for what came out', () => {
    for (const kind of CODE_SEARCHES) {
      says(t(KIND_KEYS[kind].name) + t(KIND_KEYS[kind].inRepository, { repository: 'x' }))
      for (const stage of CODE_SEARCH_STAGES[kind]) says(stageWords(t, { stage }) + stageNumbers(t, { stage, state: 'done', done: 1, total: 2 }))
      const counts = { ...search().counts, suspicions: 9, holds: 2, disproved: 6, unchecked: 1, added: 1, back: 1, gone: 1, quiet: 1 }
      expect(says(resultWords(t, { search: kind, counts }).join(' ')).match(/\./g)!.length).toBeGreaterThanOrEqual(7)
      says(resultWords(t, { search: kind, counts: search().counts }).join(' '))
    }
    expect(new Set(CODE_SEARCHES.map((kind) => resultWords(t, { search: kind, counts: { ...search().counts, holds: 1 } })[0])).size).toBe(CODE_SEARCHES.length)
  })
  test('the first and the last numbers of the stages are what they count', () => {
    const at = (stage: CodeSearch['stages'][number]['stage'], state: 'waits' | 'works' | 'done', done: number | null, total: number | null = null) => stageNumbers(t, { stage, state, done, total })
    expect([at('list_pages', 'done', 12), at('ask_graph', 'done', 1), at('count_work', 'done', 1_240), at('match_tests', 'done', 3)]).toEqual(['12 pages', '1 piece', '1,240 places', '3 places'])
    expect([at('follow_work', 'works', 3, 20), at('seek_users', 'waits', 0, 18), at('walk_pages', 'waits', 0, 12), at('read_behaviour', 'works', null)]).toEqual(['3 of 20', '18 wait', null, null])
  })
  const open = { findings: 22, files: 4, worst: null, lines: null, coverage: null }
  const found = (kind: CodeSearchKind, over: object = {}, latest: CodeSearch | null = null) => foundWords(t, { search: kind, open: { ...open, ...over }, latest })
  test('what is open of it stands in one line', () => {
    expect(foundWords(t, { search: 'barriers', open: null, latest: null })).toBeNull()
    expect(found('weaknesses')).toBe('found 22')
    expect(found('slow_places', { worst: { value: 1.5, unit: 'milliseconds', of: null } })).toBe('found 22, the worst: about 1.5 ms')
    expect([found('slow_places'), found('unused_code', { lines: 3_100 }), found('unused_code', { findings: 1, lines: 1 })]).toEqual(['found 22', 'found 22, 3,100 lines', 'found 1, 1 line'])
    expect([found('barriers', { findings: 7 }), found('barriers', { findings: 1, files: 1 })]).toEqual(['found 7 in 4 files', 'found 1 in 1 file'])
    expect(found('missing_tests', { coverage: { percent: 61.4, file: 'coverage/lcov.info', at: null } })).toBe('found 22, coverage 61%')
    expect(found('missing_tests', {}, search({ tests: { files: 0, coverage: null } }))).toBe('found 22, there are no tests')
    expect([found('missing_tests'), found('barriers', { findings: 0 }), found('missing_tests', { findings: 0, coverage: { percent: 100, file: 'x', at: null } })]).toEqual(['found 22', 'nothing is open', 'nothing is open, coverage 100%'])
  })
  test('a language that it does not know is named, and never more than anybody reads', () => {
    expect(unknownWords(t, search())).toBeNull()
    expect(unknownWords(t, search({ search: 'unused_code', unknownLanguages: ['COBOL'] }))).toBe('The code graph does not know COBOL. Nothing is said about that code.')
    expect(unknownWords(t, search({ search: 'slow_places', unknownLanguages: Array.from({ length: 9 }, (_, n) => `L${n}`) }))).toContain('L5, and 3 more no program marks')
    expect(card({ search: 'unused_code', unknownLanguages: ['<b>\u202E'] })).not.toMatch(/<b>|\u202E/)
  })
  test('what tests there are is said, with the file that says how much they run through', () => {
    expect(testsWords(t, { files: 0, coverage: null })).toBe('There are no tests in this repository.')
    expect(testsWords(t, { files: 40, coverage: { percent: 61, file: 'coverage/lcov.info', at: null } })).toBe('40 files with tests. They run through 61% of the code, as coverage/lcov.info says.')
    expect(testsWords(t, { files: 1, coverage: null })).toStartWith('1 file with tests. No file says')
    expect(wordsOf(card({ search: 'missing_tests', tests: { files: 0, coverage: null } }))).toContain('There are no tests in this repository.')
  })
  test('one that looks at everything each time says no more than when it comes', () => {
    expect([settings({ atNight: true, eachMonth: true }), settings({ eachMonth: true }), settings()].map((one) => plannedWords(t, one, 'unused_code'))).toEqual(['each night when something changed', 'each month', 'only when somebody starts it'])
  })
})

describe('which search is shown', () => {
  const [old, late, open] = [search({ id: id(1), status: 'completed' }), search({ id: id(2), status: 'stopped', createdAt: '2026-12-03T10:00:00.000Z' }), search({ id: id(3), createdAt: '2026-12-02T10:00:00.000Z' })]
  const kinds = (...latest: Array<CodeSearch | null>) => latest.map((one) => ({ ...of().searches[0]!, latest: one }))
  test('the one at work, or else the newest', () => {
    expect([firstOf(kinds(old, late, open))?.id, firstOf(kinds(old, late))?.id, firstOf(kinds(null))]).toEqual([open.id, late.id, null])
  })
  test('the answer to a press takes the place of the last one, but an older search never that of a newer one', () => {
    expect(withSearch(of({}, { latest: old }), late).searches[0]!.latest?.id).toBe(late.id)
    expect(withSearch(of({}, { latest: late }), old).searches[0]!.latest?.id).toBe(late.id)
    expect(withSearch(of({}, { latest: late }), { ...late, status: 'queued' }).searches[0]!.latest?.status).toBe('queued')
  })
})

describe('the address', () => {
  test('leads to a repository, to a search, and to a new one', () => {
    expect(searchesPath('acme')).toBe('/o/acme/agents/searches')
    expect(searchesPath('acme', { repositoryId: id(900), starting: 'slow_places' })).toBe(`/o/acme/agents/searches?repository=${id(900)}&start=slow_places`)
    expect(placeOf('', `?repository=${id(900)}&start=weaknesses`)).toEqual({ searchId: null, repositoryId: id(900), starting: 'weaknesses', isWrong: false })
    for (const kind of CODE_SEARCHES) expect(placeOf('', `?start=${kind}`).starting).toBe(kind)
    expect([placeOf('', '?start=1').starting, placeOf('', '').starting, placeOf(id(1), '?start=barriers').starting]).toEqual(['weaknesses', null, null])
    expect(placeOf(`${id(1)}/`, '?repository=x')).toEqual({ searchId: id(1), repositoryId: null, starting: null, isWrong: false })
  })
  test('what can be no search is said to be none', () => {
    expect(placeOf('../x', '').isWrong).toBe(true)
    expect(placeOf('', '?repository=%3Cscript%3E')).toMatchObject({ repositoryId: null, isWrong: false })
  })
})

describe('money', () => {
  test('a limit is read as people write it', () => {
    expect(['20', '4,50', ' $ 7.5 ', '１２', '0.5', '1000'].map(limitIn)).toEqual([20, 4.5, 7.5, 12, 0.5, 1_000])
    for (const wrong of ['', '0.4', '1000.01', '-3', '1e3', 'NaN', '20 €']) expect(limitIn(wrong)).toBeNull()
  })
  test('the next limit has room for the rest', () => {
    const base = { costUsd: 6, limitUsd: 20, expectedUsd: 14, reason: 'person_stopped' as const }
    expect(nextLimit(base)).toBe(20)
    expect(nextLimit({ ...base, costUsd: 19.98, reason: 'limit_reached' })).toBe(40)
    expect(nextLimit({ ...base, costUsd: 19.98, expectedUsd: 90, reason: 'limit_reached' })).toBe(117)
    expect(nextLimit({ ...base, limitUsd: 800, reason: 'limit_reached' })).toBe(1_000)
  })
})

describe('what is refused', () => {
  const refusal = (code: string, status: number, details?: unknown) => searchRefusal(new PlatformApiError({ code, status, message: 'no', requestId: 'r1', ...(details !== undefined && { details }) } as never))
  test('each has its words', () => {
    const all = [
      refusal('conflict', 409, { reason: 'search_open', searchId: id(1) }), refusal('conflict', 409, { reason: 'search_over' }), refusal('conflict', 409, { reason: 'changed_meanwhile', version: 3 }), refusal('conflict', 409, { reason: 'no_ai_connection' }), refusal('conflict', 409, { reason: 'no_branch' }),
      refusal('unavailable', 503, { reason: 'runner_provider_not_configured' }), refusal('quota_exceeded', 402, { scope: 'organization' }), refusal('validation_failed', 400, [{ path: 'body.branch', message: 'x' }]), refusal('validation_failed', 400, [{ path: 'body.limitUsd', message: 'x' }]),
      refusal('validation_failed', 400, [{ path: 'body.versionBranches', message: 'x' }]), refusal('validation_failed', 400, [{ path: 'body.notes', message: 'x' }]), refusal('validation_failed', 400, [{ path: 'body.scope', message: 'x' }]), refusal('forbidden', 403), refusal('not_found', 404), refusal('unavailable', 503), refusal('internal', 500),
    ]
    for (const { key, values } of all) expect(t(key, values)).not.toContain('web.')
    expect(all.slice(0, 3).map(({ key }) => key)).toEqual(['web.searches.refused.searchOpen', 'web.searches.refused.searchOver', 'web.searches.refused.changed'])
    expect(all[6]!.key).toBe('web.searches.refused.budget')
    expect(all[7]).toMatchObject({ isBranch: true })
  })
  test('the page closes with the switch that was turned off', () => {
    expect([refusal('feature_disabled', 403, { flag: 'cloud.findings' }).off, refusal('feature_disabled', 403, { flag: 'cloud.weakness_search' }).off]).toEqual(['cloud.findings', 'cloud.weakness_search'])
  })
})
