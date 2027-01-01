/** What "Repair in groups" and the scanners say (SCN-3). What somebody presses there runs in the browser (`e2e/cowork-scanners.e2e.ts`). */
import { describe, expect, test } from 'bun:test'
import {
  BATCH_PIECE_STATES, CODE_FINDING_SOURCE_KINDS, FINDING_SOURCE_KINDS, FINDING_SOURCE_PROBLEMS, VERSION_STEPS, type FindingSource, type RepairBatch, type RepairBatchPiece, type RepairGroup, type RepairGroupPackage,
} from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { SCANNERS, scannersPath } from '../asked'
import { batchWords, closesWords, groupWords, LEFT_OUT_KEYS, PIECE_KEYS, progressWords, raiseWords, STEP_KEYS } from '../group-words'
import { scannerProblem, securityProblem } from '../problems'
import { RepairInGroups } from '../RepairInGroups'
import { holdsWords, PROBLEM_KEYS, problemWord, readWords, SCANNER_KEYS, whereWords } from '../scanner-words'
import { severitiesOf } from '../StartGroup'
import type { SecurityClient } from '../use-findings'
import type { ReadGroups } from '../use-groups'

const t = i18n.t.bind(i18n)
setupI18n()
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const AT = '2026-12-31T09:20:00.000Z'
const SHOP = { id: id(1), fullName: 'acme/shop' }
const pack = (over: Partial<RepairGroupPackage> = {}): RepairGroupPackage => ({ ecosystem: 'npm', name: 'lodash', from: ['4.17.15'], to: '4.17.21', step: 'small', repository: SHOP, files: ['package-lock.json'], findings: 3, worst: 'high', ...over })
const group = (over: Partial<RepairGroup> = {}): RepairGroup => ({
  key: 'packages', what: 'packages', area: null, kind: null, rule: null, worst: 'high', findings: 36, closes: [{ kind: 'scanner', name: 'Snyk', entries: 27 }, { kind: 'scanner', name: 'GitHub', entries: 9 }], size: 4,
  repositories: [SHOP, { id: id(2), fullName: 'acme/billing' }, { id: id(3), fullName: 'acme/web' }], pullRequests: 3, packages: [pack()], severities: { critical: 0, high: 2, medium: 0, low: 1 }, ...over,
})
const piece = (over: Partial<RepairBatchPiece> = {}): RepairBatchPiece => ({ n: 1, repository: SHOP, state: 'waiting', packages: [], findings: 2, closes: [], pullRequest: null, link: null, why: null, said: null, ...over })
const batch = (over: Partial<RepairBatch> = {}): RepairBatch => ({ id: id(50), key: 'packages', what: 'packages', area: null, kind: null, rule: null, askedBy: { userId: id(9), displayName: 'Eddie' }, askedAt: AT, endedAt: null, isStopped: false, heldBy: null, pieces: [piece()], mayStop: true, ...over })
const refused = (code: string, status: number, details?: unknown) => Object.assign(new Error(code), { name: 'PlatformApiError', code, status, details })
const isSentence = (words: string) => words !== '' && !words.includes('web.security') && !words.includes('{{') && !/ {2}| \.$/.test(words)

describe('a group', () => {
  test('says what one start repairs, as the drawing has it', () => {
    expect(groupWords(t, group())).toBe('Raise 4 packages in 3 repositories')
    expect(closesWords(t, group().closes)).toBe('closes 27 entries of Snyk and 9 of GitHub')
    expect(groupWords(t, group({ size: 1, repositories: [SHOP] }))).toBe('Raise lodash in shop')
    expect(groupWords(t, group({ what: 'rule', kind: 'sql_injection', size: 31 }))).toBe('One rule in 31 files: A database query that a person can change')
    expect(groupWords(t, group({ what: 'rule', kind: 'other', rule: 'S1192\u202E', size: 1 }))).toBe('One rule in 1 file: S1192[U+202E]')
    expect(closesWords(t, [{ kind: 'own_scan', name: '', entries: 1 }])).toBe('closes 1 entry of our own scan')
    expect(closesWords(t, [])).toBe('')
    for (const kind of CODE_FINDING_SOURCE_KINDS) expect(isSentence(closesWords(t, [{ kind, name: kind, entries: 2 }]))).toBe(true)
  })
  test('the versions, with and without the one that is there', () => {
    expect([raiseWords(pack()), raiseWords(pack({ from: ['1.0.0', '1.2.0'] })), raiseWords(pack({ from: [] })), raiseWords(pack({ to: null }))]).toEqual(['4.17.15 → 4.17.21', '1.0.0, 1.2.0 → 4.17.21', '4.17.21', '4.17.15'])
    for (const step of VERSION_STEPS) expect(isSentence(t(STEP_KEYS[step]))).toBe(true)
  })
  test('offers a severity only where it changes something', () => {
    expect(severitiesOf(group())).toEqual([{ from: 'high', findings: 2 }, { from: 'low', findings: 3 }])
    expect(severitiesOf(group({ severities: { critical: 0, high: 0, medium: 0, low: 0 } }))).toEqual([])
  })
})

describe('what was started', () => {
  test('says how far it is, and why it does not go on', () => {
    const pieces = [piece({ state: 'merged', packages: [{ name: 'lodash', from: ['1'], to: '2' }] }), piece({ n: 2, repository: { id: id(2), fullName: 'acme/billing' }, packages: [{ name: 'lodash', from: ['1'], to: '2' }] })]
    expect(batchWords(t, batch({ pieces }))).toBe('Raise lodash in 2 repositories')
    expect(batchWords(t, batch({ what: 'rule', kind: 'sql_injection', pieces }))).toBe('One rule in 4 places: A database query that a person can change')
    expect(progressWords(t, batch({ pieces }))).toBe('1 of 2 pull requests are merged.')
    for (const heldBy of ['open', 'limit', 'refused'] as const) {
      const says = progressWords(t, batch({ heldBy }))
      expect([says.startsWith('0 of 1 pull request is merged. '), isSentence(says)]).toEqual([true, true])
    }
    expect(progressWords(t, batch({ heldBy: 'open', endedAt: AT }))).toBe('0 of 1 pull request is merged.')
  })
  test('each state and each reason has its words', () => {
    for (const state of BATCH_PIECE_STATES) expect(isSentence(t(PIECE_KEYS[state]))).toBe(true)
    for (const key of Object.values(LEFT_OUT_KEYS)) expect(isSentence(t(key))).toBe(true)
  })
})

describe('the section', () => {
  const read = <T,>(value: T | null, error: unknown = null) => ({ value, isOther: value === null, error, reading: false, again() {}, put() {} })
  const html = (over: Partial<ReadGroups>) => {
    const groups: ReadGroups = { offer: read({ items: [group()], noFix: [], atOnce: 5, openNow: 0, mayStart: true }), batches: read({ items: [] as RepairBatch[] }), again() {}, ...over }
    return renderToStaticMarkup(<I18nextProvider i18n={i18n}><RepairInGroups client={{} as SecurityClient} orgId={id(7)} read={groups} onSaid={() => {}} onChanged={() => {}} /></I18nextProvider>)
  }
  test('has the groups with their button, for whoever may start one', () => {
    const page = html({})
    expect(page).toContain('at most 5 pull requests open at once')
    expect(page).toContain('aria-label="Start: Raise 4 packages in 3 repositories"')
    expect(html({ offer: read({ items: [group()], noFix: [], atOnce: 1, openNow: 1, mayStart: false }) })).not.toContain('data-group-start')
    expect(html({ offer: read({ items: [group()], noFix: [], atOnce: 1, openNow: 1, mayStart: false }) })).toContain('1 open, at most 1 pull request at once')
  })
  test('says why nobody can raise a package, and what to do when nothing goes together', () => {
    const page = html({ offer: read({ items: [], noFix: [pack({ name: '<left>', to: null })], atOnce: 5, openNow: 0, mayStart: true }) })
    expect(page).toContain('1 package cannot be raised')
    expect(page).toContain('&lt;left&gt;')
    expect(page).toContain('no version without the weakness is known')
    expect(page).toContain('Nothing goes together now.')
  })
  test('stops only what still waits, and keeps what is over apart', () => {
    const working = [piece({ state: 'working', link: 'https://nexgile.test/t/1' }), piece({ n: 2 })]
    const page = html({ batches: read({ items: [batch({ pieces: working }), batch({ id: id(51), endedAt: AT, pieces: [piece({ state: 'merged', pullRequest: { number: 12, url: 'https://git.test/12' } })] })] }) })
    expect(page.match(/data-batch-stop/g)).toHaveLength(1)
    expect(page).toContain('1 earlier repair')
    expect(page).toMatch(/<a href="https:\/\/git\.test\/12" target="_blank" rel="noreferrer"/)
    expect(html({ batches: read({ items: [batch({ pieces: [piece({ state: 'working' })] })] }) })).not.toContain('data-batch-stop')
    expect(html({ batches: read({ items: [batch({ isStopped: true })] }) })).not.toContain('data-batch-stop')
    expect(html({ batches: read({ items: [batch({ mayStop: false })] }) })).not.toContain('data-batch-stop')
  })
  test('what could not be read has a way to try again', () => {
    expect(html({ offer: read<never>(null, refused('network', 0)) })).toContain('data-try-again')
  })
})

describe('a scanner', () => {
  const source = (over: Partial<FindingSource> = {}): FindingSource => ({
    id: id(20), kind: 'sonarqube', name: 'SonarQube', address: 'https://sonar.fabrikam.test/x', account: null, result: null, hasKey: true, takesNew: true, writesBack: false, mayWriteBack: true, isPaused: false, isReading: false, problem: null, problemAt: null,
    lastReadAt: AT, nextReadAt: AT, projects: { on: 3, all: 3, unplaced: 0, troubled: 0 }, open: 47, toWrite: 0, refused: 0, version: 1, ...over,
  })
  test('says when it was read, what it holds and where it is', () => {
    expect(readWords(t, source())).toStartWith('Read on ')
    expect(readWords(t, source({ lastReadAt: null }))).toBe('Not read yet.')
    expect(readWords(t, source({ lastReadAt: null, isReading: true }))).toBe('It is being read now.')
    expect(readWords(t, source({ isPaused: true, isReading: true }))).toMatch(/^Paused\. Read on /)
    expect(holdsWords(t, source())).toBe('3 projects · 47 open entries')
    expect(holdsWords(t, source({ open: 1, projects: { on: 1, all: 3, unplaced: 2, troubled: 0 } }))).toBe('1 of 3 projects are read · 1 open entry')
    expect(whereWords(source())).toBe('sonar.fabrikam.test')
    expect(whereWords(source({ kind: 'snyk', address: 'https://api.eu.snyk.io', account: 'x' }))).toBe('api.eu.snyk.io · x')
    expect(whereWords(source({ kind: 'pipeline', address: null, result: 'scan' }))).toBe('scan')
    expect(whereWords(source({ kind: 'github', address: null }))).toBe('')
  })
  test('every kind and every trouble has its words, also one that a newer platform names', () => {
    for (const kind of FINDING_SOURCE_KINDS) for (const key of Object.values(SCANNER_KEYS[kind])) expect(isSentence(t(key))).toBe(true)
    expect(new Set(FINDING_SOURCE_PROBLEMS.map((one) => PROBLEM_KEYS[one])).size).toBe(FINDING_SOURCE_PROBLEMS.length)
    for (const one of [...FINDING_SOURCE_PROBLEMS, 'something_new']) expect(isSentence(problemWord(t, one))).toBe(true)
  })
  test('its page stands behind the address of the findings', () => expect(scannersPath('acme dev')).toBe(`/o/acme%20dev/agents/security/${SCANNERS}`))
})

describe('what was refused', () => {
  const refusal = (path: string, reason?: string) => refused('validation_failed', 400, [{ path: `body.${path}`, message: 'x', ...(reason ? { reason } : {}) }])
  test('is said at the field that it is about', () => {
    const said = (path: string, reason?: string, kind: 'sonarqube' | 'snyk' | 'pipeline' = 'sonarqube') => { const { field, key } = scannerProblem(refusal(path, reason), kind); return [field, t(key)] }
    expect(said('key', 'key_refused')).toEqual(['key', 'The scanner refuses this key.'])
    expect(said('key', 'no_right')).toEqual(['key', 'With this key no project can be read there.'])
    expect(said('address', 'address_refused')[1]).toContain('cannot be called from here')
    expect(said('address', 'not_there')).toEqual(['address', 'No such scanner answers at this address.'])
    expect(said('address', 'odd_answer')).toEqual(['address', 'What answers there is not this scanner.'])
    expect(said('address')[1]).toContain('begins with https://')
    expect(said('account', 'not_there', 'snyk')).toEqual(['account', 'With this key no organisation with this ID can be read.'])
    expect(said('account', undefined, 'snyk')[1]).toContain('36 letters')
    expect(said('result', undefined, 'pipeline')).toEqual(['result', 'Enter the name of the result.'])
    expect(said('takesNew')[0]).toBeNull()
  })
  test('each other reason has a sentence, and what is old is read again', () => {
    const conflict = (reason: string) => securityProblem(refused('conflict', 409, { reason }))
    for (const reason of ['nothing_left', 'is_there', 'no_right', 'no_repository', 'paused', 'wait', 'away']) expect([reason, isSentence(t(conflict(reason).key))]).toEqual([reason, true])
    expect([conflict('nothing_left').isOld, conflict('away').isOld]).toEqual([true, undefined])
    const limit = (name: string) => { const { key, values } = securityProblem(refused('limit_reached', 422, { limit: name, max: 10 })); return t(key, values) }
    expect(limit('finding_sources')).toBe('At most 10 scanners can be read.')
    expect(limit('repair_batches')).toContain('At most 10 groups')
    expect(limit('findings')).toContain('At most 10 can come in with one file.')
  })
})
