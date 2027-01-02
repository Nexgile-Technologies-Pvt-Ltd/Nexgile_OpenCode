/**
 * IMP-5 in the web app: the words and rules of the urgent fixes' pages (states, the filter in the address, quarters,
 * what stands in the place of the draft, why there is none, what the debt waits for, who may owe a spec, failed calls),
 * the bodies the forms send, and the screens rendered with `react-dom/server` and the real English strings.
 */
import { describe, expect, test } from 'bun:test'
import { PlatformApiError, UrgentFix, type UrgentFixDraftState } from '@nexgile/platform-client'
import { en, render, textOf } from '../../__tests__/fixtures'
import { minutesAgo, REFUSED_PROJECT, refusals, renderRefused } from '../../agent/__tests__/refused'
import { changesOf, valuesOf } from '../EditUrgentFix'
import { EMPTY_FINISH, FinishView, finishBody, type FinishValues } from '../FinishForm'
import { pullRequestFixed, dayWords, draftPartOf, draftSaid, filterOf, filterSearch, ownerChoices, pullRequestLabel, quarterWords, reasonWords, recentQuarters, stateOf, suggestedFeatures, urgentFixProblem, waitsFor } from '../model'
import { RecordForm, type RecordFormProps } from '../RecordUrgentFix'
import { ClosedSection, DraftSection, FactsPanel } from '../UrgentFixPage'
import { UrgentFixesView, type UrgentFixesViewProps } from '../UrgentFixesPage'
import { SettingsForm, settingsOf } from '../UrgentFixSettings'

const noop = () => {}
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`
const NOW = Date.parse('2026-12-22T10:00:00.000Z')
const AT = { orgSlug: 'acme', projectKey: 'NEX' }

const draftState = (o: Partial<UrgentFixDraftState> = {}): UrgentFixDraftState => ({ state: 'ready', reason: null, at: '2026-12-22T09:00:00.000Z', pending: 0, accepted: 1, rejected: 0, ...o })
const REPORT: NonNullable<UrgentFix['report']> = {
  behaviour: ['Card payments up to 500 euros go through.'],
  changes: [
    { action: 'change', feature: { documentId: id(20), name: 'checkout', title: 'Checkout' }, section: 'requirements', ref: 'REQ-PAY-001', before: 'The system shall take cards up to 100 euros.', after: 'The system shall take cards up to 500 euros.', why: 'The limit in limits.ts is 500.', suggested: true },
    { action: 'remove', feature: { documentId: id(20), name: 'checkout', title: 'Checkout' }, section: 'requirements', ref: null, before: 'The system shall take cheques.', after: null, why: '', suggested: true },
    { action: 'add', feature: { documentId: id(21), name: 'receipts', title: 'Receipts <b>' }, section: 'behaviour', ref: null, before: null, after: 'A receipt names the limit.', why: '', suggested: false },
  ],
  tests: ['src/pay/limits.test.ts'],
}

/** An open fix, merged, with its draft; checked by the wire's own schema. */
function fix(o: Partial<UrgentFix> = {}): UrgentFix {
  return UrgentFix.parse({
    id: id(1),
    projectId: id(2),
    text: 'Card payments over 100 euros failed',
    origin: 'person',
    recordedBy: { userId: id(10), displayName: 'Olivia Owner' },
    recordedAt: '2026-12-22T08:00:00.000Z',
    workItem: { id: id(3), key: 'NEX-7', title: 'Card payments over 100 euros failed', status: 'todo' },
    pullRequest: { url: 'https://github.com/acme/shop/pull/12', repository: 'acme/shop', provider: 'github', number: 12, author: 'octo', state: 'merged', mergedAt: '2026-12-22T08:30:00.000Z' },
    owner: { userId: id(11), displayName: 'Eddie Editor' },
    dueOn: '2026-12-24',
    overdue: false,
    state: 'open',
    draft: draftState(),
    closedAt: null,
    version: 4,
    report: REPORT,
    closedBy: null,
    test: { case: null, path: null, noTestReason: null },
    note: null,
    allowed: ['edit', 'close', 'draft'],
    ...o,
  })
}
const problem = (code: string, details: Record<string, unknown> = {}, status = 409) => urgentFixProblem(new PlatformApiError({ status, code: code as never, message: 'no', details } as never))

describe('the words and rules', () => {
  test('an open fix past its date is overdue; a closed one never is', () => {
    expect([stateOf(fix()), stateOf(fix({ overdue: true })), stateOf(fix({ state: 'done' })), stateOf(fix({ state: 'withdrawn' }))]).toEqual(['open', 'overdue', 'done', 'withdrawn'])
  })

  test('the filter of the address: a state it knows, or all', () => {
    expect(['?show=overdue', '?show=done', '?show=nothing', '', '?show='].map(filterOf)).toEqual(['overdue', 'done', null, null, null])
    expect([filterSearch('open'), filterSearch(null)]).toEqual(['?show=open', ''])
  })

  test('the last eight quarters, newest first, over a year end and from the 31st', () => {
    expect(recentQuarters(NOW)).toEqual(['2026-Q4', '2026-Q3', '2026-Q2', '2026-Q1', '2025-Q4', '2025-Q3', '2025-Q2', '2025-Q1'])
    expect(recentQuarters(Date.parse('2027-05-31T23:59:59.000Z'), 3)).toEqual(['2027-Q2', '2027-Q1', '2026-Q4'])
    expect(recentQuarters(Date.parse('2027-01-01T00:00:00.000Z'), 2)).toEqual(['2027-Q1', '2026-Q4'])
    expect(quarterWords('2026-Q4')).toBe('Q4 2026')
  })

  test('a day is the same day in every time zone', () => {
    expect(dayWords('2026-12-24', 'en-GB')).toContain('24')
    expect(dayWords('2027-01-01', 'en-GB')).toContain('2027')
  })

  test('a pull request of GitHub, a merge request of GitLab in a subgroup, and one whose repository is gone', () => {
    const pr = fix().pullRequest!
    expect(pullRequestLabel(pr)).toBe('shop#12')
    expect(pullRequestLabel({ ...pr, provider: 'gitlab', repository: 'acme/web/shop' })).toBe('shop!12')
    expect(pullRequestLabel({ ...pr, provider: 'azure_devops', repository: 'contoso/Fabrikam Fiber/Web Shop' })).toBe('Web Shop!12')
    expect(pullRequestLabel({ ...pr, repository: null })).toBe('#12')
  })

  test('what stands in the place of the draft', () => {
    const pr = fix().pullRequest!
    const parts = [
      fix({ draft: null, pullRequest: null }),
      fix({ draft: null, pullRequest: { ...pr, state: null } }),
      fix({ draft: null, pullRequest: { ...pr, state: 'open' } }),
      fix({ draft: null, pullRequest: { ...pr, state: 'closed' } }),
      fix({ draft: null }),
      fix({ draft: draftState({ state: 'waiting' }) }),
      fix({ draft: draftState({ state: 'started' }) }),
      fix({ draft: draftState({ state: 'failed', reason: 'cost_limit' }) }),
      fix(),
    ].map(draftPartOf)
    expect(parts).toEqual(['no_pull_request', 'reading', 'not_merged', 'not_taken', 'merged', 'writing', 'writing', 'failed', 'ready'])
  })

  test('the pull request stays as it is once the agent read it; one that could not be read can be corrected', () => {
    expect(pullRequestFixed(fix())).toBe(true)
    expect(pullRequestFixed(fix({ draft: null }))).toBe(false)
    expect(pullRequestFixed(fix({ pullRequest: { ...fix().pullRequest!, state: null }, draft: draftState({ state: 'failed', reason: 'pull_request_gone' }) }))).toBe(false)
    expect(pullRequestFixed(fix({ draft: draftState({ state: 'failed', reason: 'cost_limit' }) }))).toBe(true)
  })

  test('Try again says what begins: the reading of a pull request that nobody could read, or the writing', () => {
    expect(en(draftSaid(fix({ pullRequest: { ...fix().pullRequest!, state: null }, draft: draftState({ state: 'failed', reason: 'pull_request_gone' }) })))).toBe('The pull request is read again.')
    expect(en(draftSaid(fix({ draft: draftState({ state: 'failed', reason: 'cost_limit' }) })))).toBe('The agent starts to write.')
  })

  test("why there is no draft: each of the server's codes has a sentence, an agent job's code its own, an unknown one shows itself", () => {
    for (const reason of ['turned_off', 'no_person', 'cost_limit', 'jobs_limit', 'job_cost_limit', 'forbidden', 'pull_request_gone', 'access_lost', 'repository_gone', 'timeout']) {
      const words = reasonWords({ reason })
      expect({ reason, words: en(words.key, words.values) === words.key || words.key === 'specs.urgentFixes.reason.other' }).toEqual({ reason, words: false })
    }
    // the day's limit starts again by itself, the job's own does not: two sentences
    expect(reasonWords({ reason: 'cost_limit' }).key).not.toBe(reasonWords({ reason: 'job_cost_limit' }).key)
    expect(reasonWords({ reason: 'toString' })).toEqual({ key: 'specs.urgentFixes.reason.other', values: { code: 'toString' } })
    expect(reasonWords({ reason: null }).values).toEqual({ code: '?' })
  })

  test('the debt waits for the draft that is written, then for its suggestions, then for nothing', () => {
    expect([waitsFor(fix({ draft: draftState({ state: 'waiting' }) })), waitsFor(fix({ draft: draftState({ state: 'started' }) })), waitsFor(fix({ draft: draftState({ pending: 2 }) })), waitsFor(fix()), waitsFor(fix({ draft: null }))]).toEqual(['draft', 'draft', 'suggestions', null, null])
    expect(suggestedFeatures(fix()).map((f) => f.name)).toEqual(['checkout'])
    expect(suggestedFeatures(fix({ report: null }))).toEqual([])
  })

  test('who may owe a spec: the person first, then who may change work items, by name', () => {
    const people = [{ userId: id(10), displayName: 'Olivia' }, { userId: id(13), displayName: 'Zoe' }, { userId: id(12), displayName: 'Adam' }, { userId: id(16), displayName: null }]
    expect(ownerChoices(people, id(10), { me: 'Me', unnamed: 'Someone' }).map((o) => o.name)).toEqual(['Me', 'Adam', 'Someone', 'Zoe'])
  })

  test('failed calls: each reason in words, whether to read again, and the fix that is recorded already', () => {
    expect(problem('version_conflict')).toEqual({ key: 'specs.urgentFixes.errors.changed', changed: true })
    expect(problem('conflict', { reason: 'already_recorded', fixId: id(9) })).toEqual({ key: 'specs.urgentFixes.errors.alreadyRecorded', fixId: id(9) })
    expect(problem('conflict', { reason: 'suggestions_open' })).toEqual({ key: 'specs.urgentFixes.errors.suggestionsOpen', changed: true })
    expect(problem('limit_reached', { limit: 'open_urgent_fixes', max: 5 }, 422)).toEqual({ key: 'specs.urgentFixes.blocked', values: { count: 5 } })
    expect(problem('limit_reached', { limit: 'rows_per_export', max: 5000 }, 422).key).toBe('specs.urgentFixes.errors.tooManyRows')
    expect(problem('repository_not_connected', {}, 422).key).toBe('specs.urgentFixes.errors.repositoryNotConnected')
    // a conflict of another kind keeps its general words
    expect(problem('conflict', { reason: 'toString' }).key).not.toContain('urgentFixes')
  })
})

describe('what the forms send', () => {
  const values = (o: Partial<FinishValues>): FinishValues => ({ ...EMPTY_FINISH, ...o })

  test('Mark as done needs a test, or why there is none; only the chosen one is sent', () => {
    expect(finishBody(fix(), values({}))).toBeNull()
    expect(finishBody(fix(), values({ test: 'file' }))).toBeNull()
    expect(finishBody(fix(), values({ test: 'none', noTestReason: '   ' }))).toBeNull()
    expect(finishBody(fix(), values({ test: 'file', testPath: 'a.test.ts', testCaseId: id(5), noTestReason: 'x' }))).toEqual({ as: 'done', version: 4, testPath: 'a.test.ts' })
    expect(finishBody(fix(), values({ test: 'case', testCaseId: id(5), note: ' also in the guide ' }))).toEqual({ as: 'done', version: 4, testCaseId: id(5), note: 'also in the guide' })
    expect(finishBody(fix(), values({ test: 'none', noTestReason: ' a config value ' }))).toEqual({ as: 'done', version: 4, noTestReason: 'a config value' })
  })

  test('without a draft it also needs where the spec was written; with one that waits, nothing is sent', () => {
    const bare = fix({ draft: null, report: null })
    expect(finishBody(bare, values({ test: 'none', noTestReason: 'x' }))).toBeNull()
    expect(finishBody(bare, values({ test: 'none', noTestReason: 'x', note: 'In Checkout' }))).toMatchObject({ note: 'In Checkout' })
    expect(finishBody(fix({ draft: draftState({ state: 'failed', reason: 'timeout' }) }), values({ test: 'none', noTestReason: 'x' }))).toBeNull()
    expect(finishBody(fix({ draft: draftState({ pending: 1 }) }), values({ test: 'none', noTestReason: 'x' }))).toBeNull()
  })

  test('Change sends only what changed, a cleared address as null', () => {
    const f = fix()
    expect(changesOf(f, valuesOf(f))).toBeNull()
    expect(changesOf(f, { ...valuesOf(f), text: ` ${f.text} ` })).toBeNull()
    expect(changesOf(f, { text: 'New words', pullRequestUrl: '', ownerId: id(12), dueOn: '2026-12-30' })).toEqual({ text: 'New words', pullRequestUrl: null, ownerId: id(12), dueOn: '2026-12-30' })
    // an emptied date field is no date
    expect(changesOf(f, { ...valuesOf(f), dueOn: '' })).toBeNull()
  })

  test('the settings: whole numbers in their range, a label, and no limit unless it is on', () => {
    const v = { label: ' hotfix ', workingDays: '3', blocks: false, blockAt: 'x' }
    expect(settingsOf(v)).toEqual({ settings: { label: 'hotfix', workingDays: 3, blockAt: null } })
    expect(settingsOf({ ...v, blocks: true })).toEqual({ fault: 'blockAt' })
    expect(settingsOf({ ...v, blocks: true, blockAt: '5' })).toEqual({ settings: { label: 'hotfix', workingDays: 3, blockAt: 5 } })
    for (const workingDays of ['', '0', '31', '2.5', '2,5', '-1', '1e', '5-', '1e1']) expect(settingsOf({ ...v, workingDays })).toEqual({ fault: 'workingDays' })
    expect(settingsOf({ ...v, label: '  ' })).toEqual({ fault: 'label' })
    expect(settingsOf({ ...v, label: 'x'.repeat(51) })).toEqual({ fault: 'label' })
  })
})

describe('the screens', () => {
  const form = (o: Partial<RecordFormProps> = {}) =>
    render(<RecordForm {...AT} values={{ text: '', pullRequestUrl: '', ownerId: id(10) }} owners={[{ userId: id(10), name: 'Me' }]} list={{ settings: { label: 'urgent-fix', workingDays: 2, blockAt: null }, counts: { open: 0, overdue: 0 }, blocked: false }} itemKey={null} now={NOW} problem={null} onChange={noop} {...o} />)

  test('the record dialog says until when the spec is owed, over a weekend too, and what it makes', () => {
    expect(textOf(form())).toContain(en('specs.urgentFixes.owedBy', { date: dayWords('2026-12-24', 'en') }))
    // Friday and two working days: Tuesday
    expect(textOf(form({ now: Date.parse('2026-12-18T10:00:00Z') }))).toContain(dayWords('2026-12-22', 'en'))
    expect(textOf(form())).toContain(en('specs.urgentFixes.record.makes'))
    expect(textOf(form({ itemKey: 'NEX-3' }))).toContain(en('specs.urgentFixes.record.marks', { key: 'NEX-3' }))
    // before the settings are read, the date is not guessed
    expect(textOf(form({ list: null }))).not.toContain('owed')
  })

  test('the record dialog: too many open debts, and the one that is recorded already', () => {
    const blocked = form({ list: { settings: { label: 'urgent-fix', workingDays: 2, blockAt: 2 }, counts: { open: 2, overdue: 1 }, blocked: true } })
    expect(textOf(blocked)).toContain(en('specs.urgentFixes.blocked', { count: 2 }))
    expect(form({ problem: { key: 'specs.urgentFixes.errors.alreadyRecorded', fixId: id(9) } })).toContain(`href="/o/acme/specs/NEX/urgent-fixes/${id(9)}"`)
  })

  const draft = (f: UrgentFix) => render(<DraftSection {...AT} projectId="p" fix={f} busy={false} onDraft={noop} />)

  test('what the agent wrote: the words before and after, the feature linked, what was not suggested, the tests; nothing of it as HTML', () => {
    const html = draft(fix({ draft: draftState({ pending: 1, accepted: 0, rejected: 1 }) }))
    expect([...html.matchAll(/data-urgent-change="(\w+)"/g)].map((m) => m[1])).toEqual(['change', 'remove', 'add'])
    const text = textOf(html)
    for (const words of ['Card payments up to 500 euros go through.', 'REQ-PAY-001', 'up to 100 euros', 'up to 500 euros', 'The limit in limits.ts is 500.', 'src/pay/limits.test.ts', en('specs.urgentFixes.report.notSuggested'), en('specs.urgentFixes.report.decided', { pending: 1, accepted: 0, rejected: 1 })]) expect(text).toContain(words)
    expect(html).toContain('href="/o/acme/specs/NEX/features/checkout"')
    expect(html).not.toContain('Receipts <b>')
  })

  test('a draft without rules says so; one that failed says why, with Try again only for people who may', () => {
    expect(textOf(draft(fix({ report: { behaviour: [], changes: [], tests: [] } })))).toContain(en('specs.urgentFixes.report.noRules'))
    const failed = fix({ report: null, draft: draftState({ state: 'failed', reason: 'cost_limit' }) })
    expect(textOf(draft(failed))).toContain(en('specs.urgentFixes.reason.costLimit'))
    expect(draft(failed)).toContain('data-urgent-draft=""')
    expect(draft({ ...failed, allowed: [] })).not.toContain('data-urgent-draft=""')
  })

  test('a second try that failed says why and leaves the rules the first one changed', () => {
    const html = draft(fix({ draft: draftState({ state: 'failed', reason: 'cost_limit' }) }))
    expect(textOf(html)).toContain(en('specs.urgentFixes.reason.costLimit'))
    expect([...html.matchAll(/data-urgent-change="(\w+)"/g)].map((m) => m[1])).toEqual(['change', 'remove', 'add'])
  })

  test('a closed fix waits for nothing: neither the reading of its pull request nor a draft is announced any more', () => {
    const waiting = fix({ report: null, draft: null, pullRequest: { ...fix({}).pullRequest!, state: null } })
    expect(textOf(draft(waiting))).toContain(en('specs.urgentFixes.draft.reading'))
    for (const state of ['withdrawn', 'done'] as const) {
      const text = textOf(draft({ ...waiting, state, allowed: [] }))
      expect(text).toContain(en('specs.urgentFixes.draft.none'))
      expect(text).not.toContain(en('specs.urgentFixes.draft.reading'))
    }
  })

  const finish = (f: UrgentFix, v: Partial<FinishValues> = {}, cases: Parameters<typeof FinishView>[0]['cases'] = { q: '', items: [], status: 'ready' }) =>
    render(<FinishView {...AT} fix={f} values={{ ...EMPTY_FINISH, ...v }} cases={cases} busy={false} onChange={noop} onSearch={noop} onFinish={noop} onWithdraw={noop} />)
  const done = (html: string) => /<button[^>]*data-urgent-done=""[^>]*>/.exec(html)![0]

  test('Finish: open suggestions keep it shut and link to their feature; withdrawing stays possible', () => {
    const html = finish(fix({ draft: draftState({ pending: 2 }) }), { test: 'none', noTestReason: 'x' })
    expect(textOf(html)).toContain(en('specs.urgentFixes.finish.waitsForSuggestions', { count: 2 }))
    expect(html).toContain('data-urgent-feature="checkout"')
    expect(done(html)).toContain('disabled=""')
    expect(html).not.toContain('data-urgent-test=')
    expect(html).toContain('data-urgent-withdraw-open=""')
  })

  test('Finish: a test file only when the pull request brought one, test cases only where Tests are on', () => {
    const choices = (html: string) => [...html.matchAll(/data-urgent-test="(\w+)"/g)].map((m) => m[1])
    expect(choices(finish(fix()))).toEqual(['file', 'case', 'none'])
    expect(choices(finish(fix({ report: null, draft: null })))).toEqual(['case', 'none'])
    expect(choices(finish(fix(), {}, null))).toEqual(['file', 'none'])
    expect(done(finish(fix(), { test: 'file', testPath: 'src/pay/limits.test.ts' }))).not.toContain('disabled=""')
    expect(textOf(finish(fix(), { test: 'case' }))).toContain(en('specs.urgentFixes.finish.casesNone'))
    expect(textOf(finish(fix({ draft: null, report: null })))).toContain(en('specs.urgentFixes.finish.noteNeeded'))
  })

  test('a closed fix says who closed it and how, and can be opened again by who may', () => {
    const closed = fix({ state: 'done', closedAt: '2026-12-22T09:55:00.000Z', closedBy: { userId: id(11), displayName: 'Eddie Editor' }, test: { case: { id: id(5), key: 'TC-12', title: 'Pay 500 euros' }, path: null, noTestReason: null }, note: 'Also in the guide', allowed: ['reopen'] })
    const html = render(<ClosedSection {...AT} fix={closed} now={NOW} busy={false} onReopen={noop} />)
    expect(textOf(html)).toContain(en('specs.urgentFixes.closed.by', { name: 'Eddie Editor', when: '5 minutes ago' }))
    expect(html).toContain('href="/o/acme/specs/NEX/tests/cases/12"')
    expect(textOf(html)).toContain('Also in the guide')
    expect(html).toContain('data-urgent-reopen')
    expect(render(<ClosedSection {...AT} fix={{ ...closed, allowed: [] }} now={NOW} busy={false} onReopen={noop} />)).not.toContain('data-urgent-reopen')
  })

  test("the details: a label's author, nobody owes it, no pull request, Change only for who may", () => {
    const facts = (f: UrgentFix) => render(<FactsPanel {...AT} fix={f} now={NOW} busy={false} onEdit={noop} />)
    const byLabel = facts(fix({ origin: 'label', recordedBy: null, owner: null, allowed: [] }))
    expect(textOf(byLabel)).toContain(en('specs.urgentFixes.byLabel', { author: 'octo' }))
    expect(textOf(byLabel)).toContain(en('specs.urgentFixes.nobody'))
    expect(byLabel).not.toContain('data-urgent-edit')
    const bare = facts(fix({ pullRequest: null, workItem: null, overdue: true }))
    expect(textOf(bare)).toContain(en('specs.urgentFixes.pullRequest.none'))
    expect(textOf(bare)).toContain(en('specs.urgentFixes.state.overdue'))
    expect(bare).toContain('data-urgent-edit')
  })

  const list = (o: Partial<UrgentFixesViewProps> = {}, items: UrgentFix[] = [fix()]) =>
    render(<UrgentFixesView {...AT} list={{ status: 'ready', items, hasMore: false, loadingMore: false, error: null } as never} head={{ counts: { open: 3, overdue: 1 }, settings: { label: 'urgent-fix', workingDays: 2, blockAt: null }, blocked: false }} filter={null} onFilter={noop} onMore={noop} onRetry={noop} {...o} />)

  test('the list: each fix with its bug, pull request, owner and date; how many are open and overdue', () => {
    const html = list({}, [fix({ draft: draftState({ pending: 2 }) }), fix({ id: id(4), text: '<i>x</i>', pullRequest: null, workItem: null, owner: null, overdue: true })])
    expect(html.match(/data-urgent-row=/g)).toHaveLength(2)
    expect(html).toContain('href="/o/acme/specs/NEX/items/NEX-7"')
    const text = textOf(html)
    for (const words of ['shop#12', 'Eddie Editor', en('specs.urgentFixes.pending', { count: 2 }), en('specs.urgentFixes.list.open', { count: 3 }), en('specs.urgentFixes.list.overdue', { count: 1 }), '<i>x</i>']) expect(text).toContain(words)
    expect(html).not.toContain('<i>x')
  })

  test('the empty list says how to record one, a filter that nothing is in state', () => {
    expect(textOf(list({}, []))).toContain(en('specs.urgentFixes.list.none', { label: 'urgent-fix' }))
    expect(textOf(list({ filter: 'done' }, []))).toContain(en('specs.urgentFixes.list.noneInFilter'))
  })

  test('the settings are read-only without project.manage', () => {
    const settings = { label: 'urgent-fix', workingDays: 2, blockAt: null }
    const read = render(<SettingsForm settings={settings} mayChange={false} onSave={async () => settings} />)
    expect(read).toContain('data-urgent-settings="read"')
    expect(read).not.toContain('data-urgent-settings-save')
    expect(textOf(read)).toContain(en('specs.urgentFixes.settings.readOnly'))
    expect(render(<SettingsForm settings={settings} mayChange onSave={async () => settings} />)).toContain('data-urgent-settings-save')
  })
})

describe('the AI provider refuses', () => {
  const shown = (o: Partial<UrgentFixDraftState>) => renderRefused(<DraftSection {...AT} projectId={REFUSED_PROJECT} fix={fix({ report: null, draft: draftState({ state: 'failed', at: minutesAgo(2), ...o }) })} busy={false} onDraft={noop} />)
  test('below a draft that failed for no reason of its own an owner reads why', async () => {
    expect(refusals(await shown({ reason: 'turn_failed' }))).toBe(1)
    expect(refusals(await shown({ reason: 'cost_limit' }))).toBe(0)
    expect(refusals(await shown({ state: 'ready', reason: null }))).toBe(0)
  })
})
