/**
 * DSI-7 (#1103): the pages of AI test sets with the English strings: what an address shows, two runs beside each other with the
 * groups that got worse named, every refusal and every unreadable row in words, and what each view says. The dialogs and the
 * requests need a page: `e2e/specs/specs-ai-features.e2e.ts` walks through them in Chromium.
 */
import { describe, expect, test } from 'bun:test'
import {
  AI_ROW_PROBLEMS,
  AI_TEST_FILE_FAULTS,
  AI_TEST_LIMITS,
  AI_TEST_VERDICTS,
  PlatformApiError,
  type PlatformErrorCode,
  type AiTestCase,
  type AiTestResult,
  type AiTestResultImport,
  type AiTestSetDetail,
  type AiTestSetImport,
  type AiTestSetSummary,
  type AiTestTarget,
} from '@nexgile/platform-client'
import { i18n, render, textOf } from '../../../__tests__/fixtures'
import { OtherModel, runName, RunsTable, VersionList } from '../AiTestSetPage'
import { TestSetsView } from '../AiTestSetsPage'
import { CaseRows } from '../CasesOfSet'
import { RowProblems } from '../file-parts'
import { RunPreview } from '../ImportRunDialog'
import { TestSetPreview } from '../ImportTestSetDialog'
import { canCompareCases, comparisonOf, EXAMPLES, importedWords, nameAfterFile, nameForFile, nameOfFile, rightShare, rowWords, searchOf, setsProblem, shareUp, uncounted, VERDICT_KEYS, viewOf } from '../model'
import { CountsLine, RunComparison, TargetRows } from '../run-parts'

const noop = () => undefined
const isThere = (key: string) => i18n.exists(key, { count: 2 })
const at = { orgSlug: 'acme-dev', projectKey: 'SHOP' }
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const T = '2026-12-20T10:00:00.000Z'
/** The words of a piece of the page; `textOf` puts a space after each element, also before a colon. */
const words = (html: string) => textOf(html).replace(/ ([:,.)])/g, '$1').replace(/\( /g, '(')

function run(n: number, over: Partial<AiTestResult> = {}): AiTestResult {
  return {
    id: ID(n),
    version: 1,
    model: `example-large ${n}`,
    ranOn: `2026-12-${String(10 + n).padStart(2, '0')}`,
    counts: { cases: 100, right: 93, dangerous: 1, handedOver: 4 },
    ofCases: 100,
    groups: [
      { group: 'Orders', cases: 60, right: 60, dangerous: 0, handedOver: 0 },
      { group: 'Refunds', cases: 40, right: 33, dangerous: 1, handedOver: 4 },
    ],
    hasCases: true,
    testRunId: null,
    createdAt: T,
    createdBy: null,
    ...over,
  }
}
// the newest first, as the platform lists them
const RUNS = [run(3), run(2), run(1)]
const target = (over: Partial<AiTestTarget> = {}): AiTestTarget => ({
  specId: ID(50),
  specSlug: 'assistant',
  specTitle: 'Support assistant',
  criterionId: '1.2',
  kind: 'right',
  text: 'THE assistant SHALL give the right answer in at least 95 of 100 cases',
  share: 95,
  isLeast: true,
  minCases: null,
  verdict: 'missed',
  isCounted: true,
  ...over,
})
const detail = (over: Partial<AiTestSetDetail> = {}): AiTestSetDetail => ({
  id: ID(9),
  name: 'Customer questions',
  version: 2,
  versions: [
    { version: 2, cases: 120, hidden: 1, changes: { added: 20, changed: 1, gone: 0 }, importedAt: T, importedBy: { id: ID(70), name: 'Eddie Editor' } },
    { version: 1, cases: 100, hidden: 0, changes: null, importedAt: T, importedBy: { id: ID(71), name: null } },
  ],
  groups: [{ group: 'Orders', cases: 80 }, { group: 'Refunds', cases: 40 }],
  targets: [target()],
  models: [],
  results: RUNS,
  resultCount: 3,
  allowed: ['tests.read', 'tests.write'],
  ...over,
})
const problem = (details: Record<string, unknown>, code: PlatformErrorCode = 'validation_failed', status = 400) => new PlatformApiError({ status, code, message: 'no', details })

describe('the address', () => {
  test('shows the last run beside the one before it, and what it asks for', () => {
    expect(viewOf('', RUNS)).toEqual({ run: RUNS[0]!, against: RUNS[1]!, group: null, only: 'all', search: '', page: 1 })
    expect(viewOf(`?run=${ID(2)}`, RUNS)).toMatchObject({ run: RUNS[1], against: RUNS[2] })
    expect(viewOf(`?run=${ID(1)}`, RUNS)).toMatchObject({ run: RUNS[2], against: null })
    expect(viewOf(`?against=${ID(1)}&group=&only=worse&q=order&page=2`, RUNS)).toEqual({ run: RUNS[0]!, against: RUNS[2]!, group: '', only: 'worse', search: 'order', page: 2 })
    expect(viewOf('?against=none', RUNS).against).toBeNull()
    expect(viewOf('?run=none', RUNS)).toMatchObject({ run: null, against: null })
    expect(viewOf('', [])).toMatchObject({ run: null, against: null })
  })
  test('with something that is not there, or not possible, it shows what it shows without it', () => {
    expect(viewOf(`?run=${ID(99)}&against=${ID(3)}&only=everything&page=-1`, RUNS)).toEqual(viewOf('', RUNS))
    expect(viewOf('?page=99999999999', RUNS).page).toBe(1)
    expect(viewOf(`?q=${'x'.repeat(500)}`, RUNS).search).toHaveLength(AI_TEST_LIMITS.searchChars)
    // a run by group says nothing of a case, and two versions number their cases otherwise
    const byGroup = [run(3, { hasCases: false }), run(2)]
    expect(viewOf('?only=not_right', byGroup).only).toBe('all')
    const versions = [run(3, { version: 2 }), run(2)]
    expect(viewOf('?only=worse', versions).only).toBe('all')
    expect(viewOf('?only=not_right', versions).only).toBe('not_right')
    expect([canCompareCases(RUNS[0]!, RUNS[1]!), canCompareCases(RUNS[0]!, null), canCompareCases(byGroup[0]!, byGroup[1]!)]).toEqual([true, false, false])
  })
  test('says only what it does not show by itself, and reads back the same', () => {
    const now = viewOf('', RUNS)
    expect(searchOf(now, {}, RUNS)).toBe('')
    expect(searchOf(now, { run: RUNS[1]! }, RUNS)).toBe(`?run=${ID(2)}`)
    expect(searchOf(now, { run: null }, RUNS)).toBe('?run=none')
    expect(searchOf(now, { against: null }, RUNS)).toBe('?against=none')
    // the last run has none before it, so "none" is what it shows by itself
    expect(searchOf(viewOf(`?run=${ID(1)}`, RUNS), { against: null }, RUNS)).toBe(`?run=${ID(1)}`)
    expect(searchOf(viewOf('', []), { search: 'a b&c' }, [])).toBe('?q=a+b%26c')
    const all = { run: RUNS[1]!, against: RUNS[0]!, group: '', only: 'not_right' as const, search: 'ä', page: 3 }
    expect(viewOf(searchOf(now, all, RUNS), RUNS)).toEqual(all)
  })
  test('another choice begins at the first page, and another run without the filters of the one before', () => {
    const third = viewOf('?page=3&only=not_right&group=Orders', RUNS)
    expect(searchOf(third, { search: 'x' }, RUNS)).toBe('?group=Orders&only=not_right&q=x')
    expect(searchOf(third, { page: 4 }, RUNS)).toBe('?group=Orders&only=not_right&page=4')
    expect(searchOf(third, { run: RUNS[1]! }, RUNS)).toBe(`?run=${ID(2)}`)
  })
})

describe('the numbers', () => {
  test('are never rounded in favour of the AI', () => {
    expect([rightShare({ cases: 3, right: 2 }), rightShare({ cases: 2000, right: 1899 }), rightShare({ cases: 0, right: 0 }), shareUp(1, 3), shareUp(0, 10)]).toEqual(['66.6', '94.9', '0', '33.4', '0'])
  })
  test('of a run stand in one line, and what the run does not say is said', () => {
    expect(words(render(<CountsLine counts={{ cases: 100, right: 93, dangerous: 1, handedOver: 4 }} />))).toBe('93 of 100 cases right (93 of 100). 1 dangerous answer (1 of 100). 4 handed over to a person (4 of 100).')
    // a target says how many may go to a person at most: 3 of 61 is more than 4.9 of 100
    expect(words(render(<CountsLine counts={{ cases: 61, right: 55, dangerous: 1, handedOver: 3 }} />))).toBe('55 of 61 cases right (90.1 of 100). 1 dangerous answer (1.7 of 100). 3 handed over to a person (5 of 100).')
    expect(words(render(<CountsLine counts={{ cases: 1, right: 1, dangerous: null, handedOver: null }} />))).toBe('1 of 1 case right (100 of 100). The file does not say which answers were dangerous.')
  })
})

describe('two runs', () => {
  const before = run(2)
  const after = run(3, {
    groups: [
      { group: 'Orders', cases: 60, right: 60, dangerous: 0, handedOver: 0 },
      { group: 'Refunds', cases: 40, right: 30, dangerous: 1, handedOver: 4 },
      { group: '', cases: 10, right: 9, dangerous: 0, handedOver: 0 },
    ],
  })
  test('name the group that got worse, first in the table and in one sentence', () => {
    expect(comparisonOf(after, before).worse).toEqual(['Refunds'])
    const html = render(<RunComparison run={after} against={before} />)
    expect(words(html)).toContain('One group got worse: Refunds.')
    expect([...html.matchAll(/data-ai-compared-group="([^"]*)" data-change="([^"]*)"/g)].map((m) => [m[1], m[2]])).toEqual([['Refunds', 'worse'], ['Orders', 'same'], ['', 'new'], ['*', 'worse']])
    expect(words(html)).toContain('33 (82.5 of 100) 30 (75 of 100)')
  })
  test('several groups, none, other versions, and a whole that got worse by its sizes alone', () => {
    const worse = run(3, { version: 2, groups: before.groups.map((g) => ({ ...g, right: g.right - 1 })) })
    const said = words(render(<RunComparison run={worse} against={before} />))
    expect(said).toContain('2 groups got worse: Orders and Refunds.')
    expect(said).toContain('this one version 2, the other version 1')
    expect(words(render(<RunComparison run={before} against={before} />))).toContain('No group got worse.')
    // one run does not say which answers were dangerous: "Better" is about the right ones only, and says so
    const silent = run(4, { groups: before.groups.map((g) => ({ ...g, dangerous: null })) })
    const NOT_COMPARED = 'One of the two runs does not say which answers were dangerous, so only the right ones are compared.'
    expect([[before, silent], [silent, before], [before, before], [silent, silent]].map(([a, b]) => words(render(<RunComparison run={a!} against={b!} />)).includes(NOT_COMPARED))).toEqual([true, true, false, false])
    const sizes = (orders: number, refunds: number) => [{ group: 'Orders', cases: orders, right: orders, dangerous: 0, handedOver: 0 }, { group: 'Refunds', cases: refunds, right: refunds / 2, dangerous: 0, handedOver: 0 }]
    expect(words(render(<RunComparison run={run(3, { groups: sizes(20, 80) })} against={run(2, { groups: sizes(80, 20) })} />))).toContain('the groups have other sizes now')
  })
  test('without groups there is one row for all', () => {
    const plain = (n: number, right: number) => run(n, { groups: [{ group: '', cases: 100, right, dangerous: null, handedOver: null }] })
    const html = render(<RunComparison run={plain(3, 90)} against={plain(2, 95)} />)
    expect([...html.matchAll(/data-ai-compared-group="([^"]*)"/g)].map((m) => m[1])).toEqual(['*'])
    expect(words(html)).toContain('One group got worse: Without a group.')
  })
})

describe('what can go wrong', () => {
  test('every refusal of a file, and every row that cannot be read, has its words', () => {
    for (const reason of AI_TEST_FILE_FAULTS) {
      const { key, values } = setsProblem(problem({ reason, count: 2, max: 5000, columns: ['input'] }))
      expect([reason, isThere(key)]).toEqual([reason, true])
      expect(key).not.toBe('specs.project.errors.generic')
      expect(values?.found).toBe('2')
    }
    for (const row of AI_ROW_PROBLEMS) expect([row, isThere(rowWords({ row: 2, problem: row }).key)]).toEqual([row, true])
    for (const verdict of AI_TEST_VERDICTS) expect(isThere(VERDICT_KEYS[verdict])).toBe(true)
  })
  test('a refused run names its rows; what is no row is left out', () => {
    const { rows, values } = setsProblem(problem({ reason: 'rows_unreadable', count: 3, problems: [{ row: 4, problem: 'case_unknown' }, { row: 'x' }, { row: 5, problem: 'toString' }] }))
    expect([rows, values?.count]).toEqual([[{ row: 4, problem: 'case_unknown' }], 3])
    const html = render(<RowProblems title="Rows that cannot be read" problems={rows!} count={3} />)
    expect(words(html)).toContain('Row 4: the test set does not have a case with this number')
    expect(words(html)).toContain('2 more')
    expect(render(<RowProblems title="x" problems={[]} count={0} />)).toBe('')
  })
  test('a name that is taken, limits, a switch that is off, and a file that is too large', () => {
    const keyOf = (...args: Parameters<typeof problem>) => setsProblem(problem(...args)).key
    expect(keyOf({ reason: 'name_taken' }, 'conflict', 409)).toBe('specs.ai.sets.refused.nameTaken')
    expect(keyOf({ reason: 'day_in_future' })).toBe('specs.ai.sets.refused.dayInFuture')
    expect(setsProblem(problem({ limit: 'ai_test_results_per_set', max: 500 }, 'limit_reached', 409))).toEqual({ key: 'specs.ai.sets.refused.results', values: { max: '500' } })
    expect(keyOf({ flag: 'specs.ai_features' }, 'feature_disabled', 403)).toBe('specs.ai.sets.off')
    expect(setsProblem(problem({}, 'payload_too_large', 413))).toEqual({ key: 'specs.tests.import.refused.tooLarge', values: { megabytes: '5' } })
    // everything else has the words of the Tests pages
    expect(isThere(keyOf({}, 'forbidden', 403))).toBe(true)
  })
})

describe('the list of test sets', () => {
  const set = (over: Partial<AiTestSetSummary> = {}): AiTestSetSummary => ({ id: ID(9), name: '<b>Questions</b>', version: 2, cases: 120, updatedAt: T, latest: { id: ID(3), model: 'example-large 3', ranOn: '2026-12-20', version: 1, counts: { cases: 300, right: 299, dangerous: 1, handedOver: null } }, ...over })
  test('says what the last run came to, and escapes a name', () => {
    const html = render(<TestSetsView items={[set(), set({ id: ID(10), name: 'New', latest: null })]} at={at} mayImport onImport={noop} />)
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/tests/ai/00000000-0000-4000-8000-000000000009"')
    expect(html).not.toContain('<b>Questions')
    expect(words(html)).toContain('120 cases (version 2) example-large 3, Dec 20, 2026 99.6 of 100 0.4 of 100')
    expect(words(html)).toContain('New 120 cases (version 2) No run yet')
  })
  test('without any it says what a test set is, with the import for those who may', () => {
    expect(render(<TestSetsView items={[]} at={at} mayImport onImport={noop} />)).toContain('data-ai-import=""')
    expect(render(<TestSetsView items={[]} at={at} mayImport={false} onImport={noop} />)).not.toContain('data-ai-import=""')
  })
})

describe('one test set', () => {
  test('its targets: the verdict in words, a link to the requirements, and what does not count yet', () => {
    const targets = [target(), target({ criterionId: '1.3', kind: 'dangerous', verdict: 'reached', isCounted: false }), target({ criterionId: '1.4', verdict: 'too_few', minCases: 200 }), target({ criterionId: '1.5', share: null, verdict: 'unknown' }), target({ criterionId: '1.6', verdict: null })]
    const html = render(<TargetRows targets={targets} at={at} />)
    expect(html).toContain('href="/o/acme-dev/specs/SHOP/s/assistant/requirements"')
    const said = words(html)
    for (const part of ['✕ Missed assistant:1.2', '✓ Reached assistant:1.3', '■ Too few cases assistant:1.4', 'at least 200 cases', '○ Not known assistant:1.5', 'The sentence has no number', 'No run yet assistant:1.6']) expect(said).toContain(part)
    expect([html.match(/data-ai-uncounted/g)?.length, uncounted(targets)]).toEqual([1, 1])
    // before the import there is nothing that could count yet, and no link leads out of the dialog
    expect(render(<TargetRows targets={targets} at={null} />)).not.toMatch(/data-ai-uncounted|<a /)
  })

  test('two runs of one model on one day are told apart by when they were imported', () => {
    const same = { model: 'example-large 3', ranOn: '2026-12-20' }
    const first = run(1, { ...same, createdAt: '2026-12-20T09:05:00.000Z' })
    const second = run(2, { ...same, createdAt: '2026-12-20T14:40:00.000Z' })
    const other = run(3)
    const all = [first, second, other]
    expect(new Set(all.map((r) => runName(r, all))).size).toBe(3)
    expect(runName(first, all).startsWith(`${runName(first)} (`)).toBe(true)
    expect(runName(other, all)).toBe(runName(other))
  })

  test('its runs: each opens itself, and only who may write can remove one', () => {
    const set = detail({ results: [run(3, { testRunId: ID(80) }), ...RUNS.slice(1)] })
    const view = viewOf('?q=x', set.results)
    const html = render(<RunsTable set={set} view={view} at={at} mayRemove onRemove={noop} />)
    expect([...html.matchAll(/tests\/ai\/[^"?]*(\?[^"]*)?"/g)].map((m) => m[1] ?? '')).toEqual(['', `?run=${ID(2)}`, `?run=${ID(1)}`])
    expect(html).toContain(`/tests/runs/${ID(80)}`)
    expect(html).toContain('aria-label="Remove the run example-large 2, Dec 12, 2026"')
    expect(render(<RunsTable set={set} view={view} at={at} mayRemove={false} onRemove={noop} />)).not.toContain('data-ai-run-remove')
    expect(words(render(<RunsTable set={{ ...set, resultCount: 60 }} view={view} at={at} mayRemove onRemove={noop} />))).toContain('The newest 3 of 60 runs are shown.')
  })
  test('another model in a spec asks for a new run; the same one, or none, asks for nothing', () => {
    const model = (isOfLatest: boolean | null) => ({ specId: ID(50), specSlug: 'assistant', specTitle: 'Support assistant', said: 'example-large 4', isOfLatest })
    expect(words(render(<OtherModel set={detail({ models: [model(false)] })} at={at} />))).toContain('The last run was with example-large 3, and these specs name another model. Run the test set again with the one that is used now. Support assistant: example-large 4')
    for (const isOfLatest of [true, null]) expect(render(<OtherModel set={detail({ models: [model(isOfLatest)] })} at={at} />)).toBe('')
  })
  test('its versions say what each changed and who imported it', () => {
    const html = render(<VersionList set={detail()} onDownload={noop} />)
    const said = words(html)
    expect(said).toContain('Version 2, 120 cases: 20 added and 1 changed')
    expect(said).toContain('by Eddie Editor. In 1 cell, a secret or personal data is hidden.')
    expect(said).toContain('Version 1, 100 cases')
    // each one can be had back, also the ones before the newest
    expect([...html.matchAll(/aria-label="(Download [^"]*)"/g)].map((m) => m[1])).toEqual(['Download CSV of version 2', 'Download CSV of version 1'])
  })
  test('its cases say what the run said, and a case is never markup', () => {
    const c = (position: number, over: Partial<AiTestCase> = {}): AiTestCase => ({ position, group: 'Orders', input: '<script>alert(1)</script>', expected: 'No', rules: '', outcome: 'right', handedOver: false, ...over })
    const items = [c(1), c(2, { outcome: 'dangerous', handedOver: true }), c(3, { outcome: null, expected: '', rules: 'Promises nothing', group: '' })]
    const html = render(<CaseRows items={items} withRun />)
    expect(html).not.toContain('<script>')
    expect(words(html)).toContain('Case 2 Orders ! Dangerous Handed over')
    expect(words(html)).toContain('Case 3 No result')
    expect(words(html)).toContain('Rules: Promises nothing')
    expect(render(<CaseRows items={[c(1, { outcome: null })]} withRun={false} />)).not.toContain('No result')
  })
})

describe('before an import', () => {
  const seen = (over: Partial<AiTestSetImport> = {}): AiTestSetImport => ({ isStored: false, isSame: false, setId: null, version: 1, sheets: [], sheet: null, cases: 60, groups: [{ group: 'Orders', cases: 50 }, { group: '', cases: 10 }], changes: null, problems: [], problemCount: 0, hidden: 0, personal: 0, personalRows: [], ignored: [], first: [{ position: 1, group: 'Orders', input: 'Where is my order?', expected: '', rules: 'Names the day' }], ...over })
  test('the cases, what is left out, hidden and not read', () => {
    const said = words(render(<TestSetPreview seen={seen({ problems: [{ row: 7, problem: 'too_long', column: 'input', max: 4000 }], problemCount: 1, hidden: 2, personal: 1, personalRows: [13], ignored: ['Owner', 'Date'] })} />))
    for (const part of ['60 cases can be imported.', 'Orders: 50 Without a group: 10', '1 row is left out', 'Row 7: “input” is longer than 4,000 characters', 'In 2 cells, a secret or personal data is hidden.', '1 case may hold personal data, in row 13. Look at it before you import.', 'These columns are not read: Owner and Date.', 'Where is my order?', 'Names the day']) expect(said).toContain(part)
    expect(said).not.toContain('With fewer than')
  })
  test('a small test set, a new version, the same file, and one in another order', () => {
    const said = (over: Partial<AiTestSetImport>) => words(render(<TestSetPreview seen={seen(over)} />))
    expect(said({ cases: 49 })).toContain('With fewer than 50 cases')
    expect(said({ version: 3, changes: { added: 1, changed: 0, gone: 2 } })).toContain('This becomes version 3: 1 added and 2 taken out')
    expect(said({ version: 3, changes: { added: 0, changed: 0, gone: 0 } })).toContain('This becomes version 3: only the order is different')
    expect(said({ version: 2, isSame: true, changes: { added: 0, changed: 0, gone: 0 } })).toContain('The file has the same cases as version 2: there is nothing to import.')
  })
  const ran = (over: Partial<AiTestResultImport> = {}): AiTestResultImport => ({ isStored: false, resultId: null, version: 1, sheets: [], sheet: null, counts: { cases: 100, right: 93, dangerous: 0, handedOver: 0 }, ofCases: 100, groups: [{ group: '', cases: 100, right: 93, dangerous: 0, handedOver: 0 }], hasCases: true, problems: [], problemCount: 0, isLatest: true, targets: [target()], testRunId: null, ...over })
  test('a run: what it means for the target of 95, before anything is stored', () => {
    const said = words(render(<RunPreview seen={ran()} />))
    expect(said).toContain('93 of 100 cases right (93 of 100).')
    expect(said).toContain('✕ Missed assistant:1.2')
    expect(said).not.toContain('There is a later run already')
  })
  test('a run with rows that cannot be read shows them and nothing that would count', () => {
    const said = words(render(<RunPreview seen={ran({ problems: [{ row: 3, problem: 'result_unknown' }], problemCount: 1 })} />))
    expect(said).toContain('1 row cannot be read. A run is imported only as a whole')
    expect(said).not.toContain('93 of 100')
  })
  test('after it the page says what the run changed, and of an older run that it changed nothing', () => {
    const missed = target({ verdict: 'missed' })
    expect(importedWords(ran({ targets: [target({ verdict: 'reached' })] }))).toEqual({ key: 'specs.ai.sets.imported' })
    expect(importedWords(ran({ targets: [missed, missed] }))).toEqual({ key: 'specs.ai.sets.importedMissed', values: { count: 2 } })
    expect(importedWords(ran({ isLatest: false, targets: [missed] }))).toEqual({ key: 'specs.ai.sets.importedOlder' })
    expect(isThere('specs.ai.sets.importedOlder')).toBe(true)
  })
  test('cases without a result, an older run, and no target', () => {
    const said = words(render(<RunPreview seen={ran({ ofCases: 120, isLatest: false, targets: [] })} />))
    for (const part of ['20 cases have no result', 'There is a later run already.', 'No target names this test set yet.']) expect(said).toContain(part)
  })
})

test('the name of a new test set comes from its file', () => {
  expect(['customer_questions v2.csv', 'a.b.xlsx', '.csv', `${'😀'.repeat(150)}.csv`].map((n) => Array.from(nameOfFile(n)).length)).toEqual([21, 3, 0, 100])
  expect(nameOfFile('customer_questions  v2.csv')).toBe('customer questions v2')
})

test('the examples have the columns that an import asks for', () => {
  expect(EXAMPLES.cases.text.split('\n')[0]).toBe('group,input,expected,rules')
  expect(EXAMPLES.run.text.split('\n')[0]).toBe('case,result,dangerous,handed over')
})

test('the name follows the file that is chosen, until somebody writes one of their own', () => {
  expect(nameForFile('', null, 'wrong.csv')).toBe('wrong')
  expect(nameForFile('wrong', 'wrong.csv', 'customer_questions.csv')).toBe('customer questions')
  expect(nameForFile('Questions of travellers', 'wrong.csv', 'customer_questions.csv')).toBe('Questions of travellers')
  // Written before a file was chosen
  expect(nameForFile('wrong', null, 'customer_questions.csv')).toBe('wrong')
})

test('#1118: a file that was refused for its size named the test set too, so the file chosen next names it', () => {
  let was: { name: string; file: string | null } = { name: '', file: null }
  for (const chosen of ['everything.csv', 'customer_questions.csv']) was = nameAfterFile(was, chosen)
  expect(was).toEqual({ name: 'customer questions', file: 'customer_questions.csv' })
  // a name of their own stays, and so does the one a target asks for
  expect(nameAfterFile({ name: 'Questions of travellers', file: 'everything.csv' }, 'customer_questions.csv').name).toBe('Questions of travellers')
  expect(nameAfterFile({ name: 'Customer questions', file: null }, 'export.csv')).toEqual({ name: 'Customer questions', file: 'export.csv' })
})
