/** What the page Security says and asks (SCN-1): its address, a sentence for each thing that can happen, the keys of the list, and what a page read again changes. */
import { describe, expect, test } from 'bun:test'
import { CODE_AMOUNT_UNITS, CODE_FINDING_LIMITS, CODE_FINDING_SAID_STATES, CODE_FINDING_SEVERITIES, CODE_FINDING_SOURCE_KINDS, CODE_FINDING_STATES, CODE_QUALITY_AREAS, type CodeFindingEvent, type CodeFindingFoundBy, type CodeFindingRow } from '@nexgile/platform-client'
import { i18n, setupI18n } from '@nexgile/shared/i18n'
import { QUALITY_KINDS } from '@nexgile/shared/security-scan/quality-kinds'
import { WEAKNESS_KINDS } from '@nexgile/shared/security-scan/weakness-kinds'
import { askedOf, filterOf, isFiltered, isId, NOTHING_ASKED, otherView, securityPath, viewOf } from '../asked'
import { chosenAfter, nextRow } from '../FindingList'
import { securityProblem } from '../problems'
import { repairsOf } from '../RepairDialog'
import { dayOf } from '../SayDialogs'
import { freshened, type PagedList } from '../../use-pages'
import { amountWords, areaWord, countedWords, cweWords, eventWords, foundByWord, foundByWords, kindWord, placeWords, severityWord, stateWord, stateWords, untilRepairedWords, weekWords } from '../words'

const t = i18n.t.bind(i18n)
setupI18n()
const id = (n: number) => `01890000-0000-7000-8000-${String(n).padStart(12, '0')}`
const SONAR: CodeFindingFoundBy = { kind: 'scanner', name: 'SonarQube', ref: null }
const row = (n: number, over: Partial<CodeFindingRow> = {}): CodeFindingRow => ({
  id: id(n), repository: { id: id(900), fullName: 'shop/web' }, area: 'security', kind: 'sql_injection', cwe: [89], severity: 'high', confidence: 'sure', title: 'SQL', path: 'src/a.ts', startLine: 4, dependency: null, amount: null,
  state: 'new', acceptedUntil: null, pullRequest: null, assignee: null, foundBy: [SONAR], openedAt: '2026-12-01T10:00:00.000Z', lastSeenAt: '2026-12-02T10:00:00.000Z', version: 1, ...over,
})
/** No key and no empty place shows. */
const isSentence = (words: string) => words !== '' && !words.includes('web.security') && !words.includes('{{') && !/ {2}| \.$/.test(words)

describe('the address', () => {
  test('has all that is searched, and gives it back', () => {
    const asked = { query: 'a & b=ü', state: 'all', severity: 'high', area: 'speed', repository: id(1), group: 'package:npm:lodash', source: 'scanner', who: 'me', by: 'alike' } as const
    const path = securityPath('acme dev', asked, id(2))
    expect(path).toStartWith(`/o/acme%20dev/agents/security/${id(2)}?`)
    expect(askedOf(path.slice(path.indexOf('?')))).toEqual(asked)
    expect(securityPath('acme')).toBe('/o/acme/agents/security')
    expect(securityPath('acme', NOTHING_ASKED)).toBe('/o/acme/agents/security')
  })
  test('what nobody could have chosen is as if it did not stand there', () => {
    expect(askedOf('?state=open&severity=worst&area=Speed!&repository=1&group=%20&source=x&who=you&by=day')).toEqual(NOTHING_ASKED)
    expect(askedOf(`?query=${'x'.repeat(500)}`).query).toHaveLength(200)
    expect([isId(id(1)), isId(id(1).toUpperCase()), isId(''), isId(`${id(1)}/x`), isId(null), isId('../../settings')]).toEqual([true, true, false, false, false, false])
  })
  test('the platform is asked only for what was chosen', () => {
    expect(filterOf(NOTHING_ASKED)).toEqual({})
    expect(filterOf(askedOf('?query=%20x%20&who=nobody&by=alike&state=accepted'))).toEqual({ query: 'x', assignee: 'nobody', state: 'accepted' })
    expect([isFiltered(NOTHING_ASKED), isFiltered(askedOf('?by=alike')), isFiltered(askedOf('?state=all'))]).toEqual([false, false, true])
    // a view is no filter, an area of the security view is one
    expect([isFiltered(askedOf('?area=speed')), isFiltered(askedOf('?area=speed&severity=high')), isFiltered(askedOf('?area=licences'))]).toEqual([false, true, true])
  })
})

describe('the views', () => {
  test('each of the other searches has one, and everything else is about security', () => {
    expect(CODE_QUALITY_AREAS.map((area) => viewOf({ area }))).toEqual([...CODE_QUALITY_AREAS])
    expect([viewOf({ area: 'security' }), viewOf({ area: null }), viewOf({ area: 'brand_new' })]).toEqual([null, null, null])
  })
  test('another one begins with what is open there, in the same repository', () => {
    const asked = askedOf(`?query=x&severity=high&group=kind%3Ax&by=alike&state=all&repository=${id(1)}`)
    expect(otherView(asked, 'tests')).toEqual({ ...NOTHING_ASKED, repository: id(1), area: 'tests' })
    expect(securityPath('acme', otherView(askedOf('?area=tests'), null))).toBe('/o/acme/agents/security')
  })
})

describe('the words', () => {
  test('a number of each unit has its word', () => {
    for (const unit of CODE_AMOUNT_UNITS) for (const value of [0, 1, 2.5]) for (const of of [null, 'one page']) expect(isSentence(countedWords(t, { value, unit, of })), unit).toBe(true)
    expect([amountWords(t, { value: 1, unit: 'requests', of: 'per order' }), amountWords(t, { value: 1_200, unit: 'rows', of: null }), countedWords(t, { value: 12, unit: 'lines', of: null })]).toEqual(['1 request for order', '1,200 rows', '12 lines'])
  })
  test('each kind, state, severity, source and area has some, also one that a newer search brings', () => {
    for (const kind of [...Object.keys(WEAKNESS_KINDS), ...Object.values(QUALITY_KINDS).flat(), 'other']) expect(isSentence(kindWord(t, kind)) && kindWord(t, kind) !== kind, kind).toBe(true)
    for (const one of CODE_FINDING_STATES) expect(isSentence(stateWord(t, one)), one).toBe(true)
    for (const one of CODE_FINDING_SEVERITIES) expect(isSentence(severityWord(t, one)), one).toBe(true)
    for (const kind of CODE_FINDING_SOURCE_KINDS) expect(isSentence(foundByWord(t, { kind, name: '', ref: null })), kind).toBe(true)
    for (const area of ['security', ...CODE_QUALITY_AREAS]) expect(i18n.exists(`web.security.area.${area}`), area).toBe(true)
    expect([kindWord(t, 'brand_new_kind'), areaWord(t, 'brand_new')]).toEqual(['brand new kind', 'brand new'])
  })
  test('who found it', () => {
    expect(foundByWord(t, { kind: 'review', name: '', ref: '#207' })).toBe('Review of #207')
    expect(foundByWord(t, { kind: 'scanner', name: 'SonarQube', ref: '12' })).toBe('SonarQube 12')
    expect(foundByWord(t, { kind: 'scanner', name: 'Good\u202Etool', ref: null })).not.toContain('\u202E')
    expect(foundByWords(t, [SONAR, { kind: 'own_scan', name: '', ref: null }])).toBe('SonarQube, Our own scan')
  })
  test('where it is, and until when it is accepted', () => {
    expect([placeWords(row(1)), placeWords(row(1, { startLine: null })), placeWords(row(1, { path: null, startLine: null }))]).toEqual(['src/a.ts:4', 'src/a.ts', null])
    expect(placeWords(row(1, { dependency: { ecosystem: 'npm', name: 'lodash', version: '4.17.20', fixedIn: null } }))).toBe('lodash 4.17.20')
    expect(cweWords([89, 564])).toBe('CWE-89, CWE-564')
    expect(stateWords(t, row(1, { state: 'accepted', acceptedUntil: '2027-03-01' }))).toMatch(/^Accepted until .*2027/)
    expect(stateWords(t, row(1, { state: 'accepted' }))).toBe(stateWord(t, 'accepted'))
  })
  test('the numbers', () => {
    const open = { critical: 1, high: 2, medium: 9, low: 9 }
    const week = (critical: number, high: number) => weekWords(t, { open, weekAgo: { ...open, critical, high } })
    expect([week(2, 1), week(1, 1), week(4, 1), week(0, 0)]).toEqual(['as many as last week', '1 more than last week', '2 less than last week', '3 more than last week'])
    expect([null, 0.4, 1, 26.2, 47.9, 72].map((hours) => untilRepairedWords(t, hours))).toEqual([
      'none yet', 'half of them within an hour', 'half of them within 1 hour', 'half of them within 27 hours', 'half of them within 48 hours', 'half of them within 3 days',
    ])
  })
  test('each line of the history is a sentence', () => {
    const line: CodeFindingEvent = { id: id(1), at: '2026-12-01T10:00:00.000Z', what: 'opened', from: null, to: null, because: null, source: null, branch: null, commit: null, fromPath: null, toPath: null, line: null, until: null, assignee: null, reason: null, by: null }
    const [olivia, eddie] = [{ userId: id(5), displayName: 'Olivia Owner' }, { userId: id(6), displayName: 'Eddie Editor' }]
    const said = (over: Partial<CodeFindingEvent>) => eventWords(t, { ...line, ...over })
    expect(said({ source: SONAR, branch: 'main', commit: 'abcdef1234567890' })).toBe('SonarQube found it on main at abcdef12.')
    expect(said({ source: SONAR })).toBe('SonarQube found it.')
    expect(said({ what: 'seen_by', source: SONAR })).toBe('SonarQube found it too.')
    expect(said({ what: 'moved', line: 1234 })).toBe('It moved to line 1,234.')
    expect(said({ what: 'moved', fromPath: 'src/a.ts', toPath: 'src/b.ts', line: 4 })).toBe('It moved from src/a.ts to src/b.ts.')
    expect(said({ what: 'severity', to: 'low' })).toBe('How bad it is: Low.')
    expect(said({ what: 'severity', to: 'low', by: olivia })).toBe('Olivia Owner said how bad it is: Low.')
    expect(said({ what: 'assignee', by: olivia, assignee: olivia })).toBe('Olivia Owner looks after it.')
    expect(said({ what: 'assignee', by: olivia, assignee: eddie })).toBe('Olivia Owner gave it to Eddie Editor.')
    expect(said({ what: 'assignee', assignee: eddie })).toBe('Eddie Editor looks after it.')
    expect(said({ what: 'assignee', by: { ...olivia, displayName: null } })).toBe('Somebody said that nobody looks after it any more.')
    expect(said({ what: 'assignee' })).toBe('Nobody looks after it any more.')
    expect(said({ what: 'state', to: 'not_a_problem', by: olivia })).toBe('Olivia Owner said: Not a problem.')
    expect(said({ what: 'state', to: 'accepted', by: olivia, until: '2027-03-01' })).toMatch(/^Olivia Owner said: Accepted until .*2027\.$/)
    for (const because of ['seen', 'not_seen', 'merged', 'branch', 'accepted_over', 'repair_ended', 'repair_goes_on'] as const) {
      for (const to of CODE_FINDING_SAID_STATES) expect(isSentence(said({ what: 'state', to, because, branch: 'main' })), `${because} ${to}`).toBe(true)
    }
    expect(isSentence(said({ what: 'repair' })) && isSentence(said({ what: 'state', to: 'new' }))).toBe(true)
  })
})

describe('what was refused', () => {
  const refused = (code: string, status: number, details?: object) => Object.assign(new Error(code), { name: 'PlatformApiError', code, status, details })
  test('is said in words, and what is old is read again', () => {
    for (const [reason, code, status] of [['changed', 'conflict', 409], ['in_repair', 'conflict', 409], ['not_open', 'conflict', 409], ['accept_needs_admin', 'forbidden', 403]] as const) {
      const { key, isOld } = securityProblem(refused(code, status, { reason }))
      expect([i18n.exists(key), isOld], reason).toEqual([true, true])
    }
    expect(securityProblem(refused('feature_disabled', 403)).isOff).toBe(true)
    expect(securityProblem(refused('feature_disabled', 403, { flag: 'cloud.findings' })).isOff).toBe(true)
    // the switch of the threads does not close the page
    expect(securityProblem(refused('feature_disabled', 403, { flag: 'cloud.start_outside' }))).toEqual({ key: 'web.security.problem.noThreads', isOld: true })
    expect(i18n.exists(securityProblem(refused('conflict', 409, { reason: 'different_branches' })).key)).toBe(true)
    // the limits of the threads and of the workspaces have their words already
    expect(securityProblem(refused('quota_exceeded', 402, { limitKey: 'workspaces.max', limit: 3, used: 3 }))).toEqual({ key: 'cloud.agents.quota.workspaces', values: { limit: 3, used: 3, limitKey: 'workspaces.max' } })
    expect(t(securityProblem(refused('limit_reached', 422, { max: 5000 })).key, { max: 5000 })).toContain('5,000')
    expect(securityProblem(refused('something_new', 500)).key).toStartWith('web.common.unexpected')
    expect(securityProblem(new Error('x')).silent).toBeUndefined()
  })
})

describe('the repair of many', () => {
  test('is one thread for each repository, of at most twenty findings, without those that cannot be repaired', () => {
    const other = { id: id(901), fullName: 'shop/api' }
    const rows = [row(1), row(2, { state: 'confirmed', repository: other }), row(3, { state: 'in_repair' }), row(4, { state: 'accepted' }), row(5), row(6, { state: 'repaired' }), row(7, { state: 'not_a_problem' })]
    expect(repairsOf(rows).map((of) => of.map((one) => one.id))).toEqual([[id(1), id(5)], [id(2)]])
    expect(repairsOf(rows.slice(2, 4))).toEqual([])
    expect(repairsOf(Array.from({ length: 45 }, (_, n) => row(n))).map((of) => of.length)).toEqual([20, 20, 5])
  })
  test('is small where a number proves it, and never of two kinds of search', () => {
    const rows = [...Array.from({ length: 7 }, (_, n) => row(n, { area: 'speed', kind: 'query_in_loop' })), row(10, { area: 'tests', kind: 'untested_rule' }), row(11), row(12, { area: 'licences', kind: 'other' })]
    expect(repairsOf(rows).map((of) => of.map((one) => one.area))).toEqual([['speed', 'speed', 'speed', 'speed', 'speed'], ['speed', 'speed'], ['tests'], ['security', 'licences']])
  })
})

describe('the list', () => {
  test('a key takes the focus to a row, never out of the list', () => {
    expect([nextRow('ArrowDown', 0, 3), nextRow('ArrowDown', 2, 3), nextRow('ArrowUp', 0, 3), nextRow('End', 0, 3), nextRow('Home', 2, 3), nextRow('PageDown', 0, 3), nextRow('x', 0, 3)]).toEqual([1, 2, 0, 2, 0, 2, null])
  })
  test('one press chooses one or lets it go, Shift all between, and never more than can be changed at once', () => {
    const order = ['a', 'b', 'c', 'd']
    const chosen = (set: ReadonlySet<string>) => [...set].sort().join('')
    expect(chosen(chosenAfter(order, new Set(), 'b', null, 100))).toBe('b')
    expect(chosen(chosenAfter(order, new Set(['b']), 'b', null, 100))).toBe('')
    expect(chosen(chosenAfter(order, new Set(['b']), 'd', 'b', 100))).toBe('bcd')
    expect(chosen(chosenAfter(order, new Set(['d']), 'b', 'd', 100))).toBe('bcd')
    expect(chosen(chosenAfter(order, new Set(['b']), 'c', 'gone', 100))).toBe('bc')
    expect(chosenAfter(order, new Set(['a']), 'd', 'a', 2).size).toBe(2)
  })
  test('read again it changes by itself only where no row moves', () => {
    const items = Array.from({ length: 400 }, (_, n) => row(n))
    const [short, long]: PagedList<CodeFindingRow>[] = [{ key: 'x', items: items.slice(0, 3), total: 3, next: null }, { key: 'x', items, total: 900, next: 'c' }]
    expect(freshened(short!, { items: items.slice(1, 3), total: 2, nextCursor: null }, CODE_FINDING_LIMITS.perPage)).toEqual({ key: 'x', items: items.slice(1, 3), total: 2, next: null })
    const changed = row(5, { state: 'confirmed', version: 2 })
    const first = items.slice(0, 200).map((one, n) => (n === 5 ? changed : one))
    const next = freshened(long!, { items: first, total: 900, nextCursor: 'other' }, CODE_FINDING_LIMITS.perPage)!
    expect([next.items.length, next.items[5], next.next]).toEqual([400, changed, 'c'])
    expect(freshened(long!, { items: first, total: 901, nextCursor: 'c' }, CODE_FINDING_LIMITS.perPage)).toBeNull()
    expect(freshened(long!, { items: [row(999), ...items.slice(0, 199)], total: 900, nextCursor: 'c' }, CODE_FINDING_LIMITS.perPage)).toBeNull()
  })
})

test('a day is the one of this person', () => {
  expect(dayOf(new Date(2027, 0, 5, 0, 30).getTime())).toBe('2027-01-05')
  expect(dayOf(new Date(2027, 11, 31, 23, 59).getTime())).toBe('2027-12-31')
})
