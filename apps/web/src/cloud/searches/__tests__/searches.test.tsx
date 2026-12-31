/** What the page Searches shows of one search for whom (SCN-2): its steps, its money, what nobody read, and the words of each end. The rest runs in the browser (`e2e/cowork-searches.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import { CODE_SEARCH_LEFT_OUT, CODE_SEARCH_NOT_READ, CODE_SEARCH_REASONS, CODE_SEARCH_STATUSES, PlatformApiError, type CodeSearch, type CodeSearchSettings, type RepositoryCodeSearches } from '@nexgile/platform-client'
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
import { plannedWords, statusWords } from '../words'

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
  counts: { files: 0, lines: 0, parts: 0, partsRead: 0, suspicions: 0, disproved: 0, unchecked: 0, holds: 0, added: 0, back: 0, gone: 0, quiet: 0 }, notReadParts: [], leftOut: [], picture: null, notes: { file: null, page: false }, ...over,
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
    expect(wordsOf(card({ notRead: 1, notReadParts: [{ title: '', files: 49_000, why: 'too_many_files' }] }))).toContain('49,000 more files where something could be weak were not read')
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
  repository: { id: id(900), fullName: 'acme/shop-demo', defaultBranch: 'main' }, searches: [{ search: 'weaknesses', settings: settings(), latest: null, lastAt: null, ...kind }], notReady: null, mayStart: true, mayManage: true, ...over,
})

describe('what to look for', () => {
  const lookFor = (value: RepositoryCodeSearches) => html(<LookFor of={value} busy={false} isOther={false} onPlanned={() => {}} onSettings={() => {}} onStart={() => {}} />)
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
  test('the first settings are in the time zone of whoever writes them', () => {
    const here = Intl.DateTimeFormat().resolvedOptions().timeZone
    expect(bodyOf(settings({ timeZone: 'UTC' })).timeZone).toBe(here)
    expect(bodyOf(settings({ timeZone: 'Asia/Tokyo', version: 2 })).timeZone).toBe('Asia/Tokyo')
    expect(Object.keys(bodyOf(settings()))).not.toContain('nextAt')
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
    expect(searchesPath('acme', { repositoryId: id(900), isStarting: true })).toBe(`/o/acme/agents/searches?repository=${id(900)}&start=weaknesses`)
    expect(placeOf('', `?repository=${id(900)}&start=weaknesses`)).toEqual({ searchId: null, repositoryId: id(900), isStarting: true, isWrong: false })
    expect(placeOf(`${id(1)}/`, '?repository=x')).toEqual({ searchId: id(1), repositoryId: null, isStarting: false, isWrong: false })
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
