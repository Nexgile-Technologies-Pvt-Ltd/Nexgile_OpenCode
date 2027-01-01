/**
 * TST-5.2: the bug pages rendered with `react-dom/server` and the real English strings: the bug list (rows that link to
 * each bug, names as text, where it was found, empty states by right), the bug page (controls by right, Declined with
 * its reason, origin links, evidence, work items with Promote by right, the automation's comment and history, Delete for
 * admins), **Report & file bug** in Add result (Fail, the menu for the others, never for Pass or a viewer), **Log bug**
 * and the execution's bugs, and the run page's **+ Bug** and **Bugs** view.
 */
import { describe, expect, test } from 'bun:test'
import type { TestBug, TestBugAnswer, TestBugEvent, TestBugSummary, TestComment, TestExecution, TestRun, TestsAction } from '@nexgile/platform-client'
import { en, i18n, namesInBar, render, textOf } from '../../__tests__/fixtures'
import { BugsSection, BugTable, EMPTY_BUGS, type BugsList } from '../bug-parts'
import { NO_BUG_FILTERS } from '../bugs-model'
import { AddResultForm, ExecutionBugs, ExecutionView, type AddResultFormProps } from '../ExecutionPanel'
import { NO_EXECUTION_FILTERS } from '../runs-model'
import { bugInBar, TestBugView, type TestBugViewProps } from '../TestBugPage'
import { runInBar, runViewOf, TestRunView, ViewSwitch, type TestRunViewProps } from '../TestRunPage'

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = Date.parse('2026-12-19T12:00:00.000Z')
const noop = () => {}
const asyncNoop = async () => true
const EDITOR: TestsAction[] = ['tests.read', 'tests.comment', 'tests.write']
const ADMIN: TestsAction[] = [...EDITOR, 'tests.manage']
const VIEWER: TestsAction[] = ['tests.read']
const EDDIE = { id: ID(7), name: 'Eddie Editor' }
const OLIVIA = { id: ID(8), name: 'Olivia Owner' }
const PEOPLE = [
  { userId: ID(7), displayName: 'Eddie Editor', role: 'editor' },
  { userId: ID(8), displayName: 'Olivia Owner', role: 'owner' },
  { userId: ID(9), displayName: 'Victor Viewer', role: 'viewer' },
]

function summary(n: number, extra: Partial<TestBugSummary> = {}): TestBugSummary {
  return {
    id: ID(500 + n),
    projectId: ID(900),
    number: n,
    key: `BUG-${n}`,
    title: '',
    displayTitle: `Bug ${n}`,
    status: 'unresolved',
    assignee: null,
    reporter: EDDIE,
    run: { id: ID(1), name: 'Release 2.4 smoke' },
    execution: { id: ID(101), result: 'fail' },
    case: { id: ID(201), key: 'TC-1', title: 'Dark mode' },
    workItemCount: 0,
    source: 'person',
    version: 1,
    createdAt: '2026-12-19T11:00:00.000Z',
    updatedAt: '2026-12-19T11:00:00.000Z',
    resolvedAt: null,
    ...extra,
  }
}

function bug(extra: Partial<TestBug> = {}): TestBug {
  return { ...summary(1), description: 'The page stays **light** after a reload', declinedReason: '', workItems: [], evidence: [], regressionCases: [], sourceRef: null, ...extra }
}

function bugPage(answer: Partial<TestBugAnswer> = {}, extra: Partial<TestBugViewProps> = {}): string {
  return render(
    <TestBugView
      orgSlug="acme-dev"
      projectKey="NEX"
      answer={{ bug: bug(), allowed: EDITOR, mayCreateWorkItem: true, ...answer }}
      events={[]}
      comments={[]}
      people={PEOPLE}
      now={now}
      onChange={asyncNoop}
      onRetry={noop}
      onReloadAndApply={noop}
      onLink={asyncNoop}
      onCreateWorkItem={noop}
      onUnlink={noop}
      onComment={asyncNoop}
      {...extra}
    />,
  )
}

function section(list: Partial<BugsList> = {}, filters = NO_BUG_FILTERS): string {
  return render(
    <BugsSection
      orgSlug="acme-dev"
      projectKey="NEX"
      filters={filters}
      list={{ ...EMPTY_BUGS, status: 'ready', ...list }}
      writers={[{ userId: ID(7), displayName: 'Eddie Editor' }]}
      members={[{ userId: ID(7), displayName: 'Eddie Editor' }, { userId: ID(9), displayName: 'Victor Viewer' }]}
      now={now}
      empty="EMPTY"
      onFilters={noop}
      onMore={noop}
      onRetry={noop}
    />,
  )
}

const evidence: AddResultFormProps['evidence'] = {
  uploading: 0,
  pick: noop,
  view: { items: [], loadFailed: false, uploads: [], busy: false, problem: null, onPick: noop, onRetryUpload: noop, onRemoveUpload: noop, onDelete: noop, onReload: noop },
}

function form(extra: Partial<AddResultFormProps> = {}): string {
  return render(<AddResultForm execution={{ caseKey: 'TC-1' }} result="fail" comment="Broke" busy={false} problem={null} evidence={evidence} canFileBug onBug={noop} people={[{ userId: ID(7), displayName: 'Eddie Editor' }]} onResult={noop} onComment={noop} onSubmit={noop} onCancel={noop} {...extra} />)
}

function execution(extra: Partial<TestExecution> = {}): TestExecution {
  return {
    id: ID(101),
    runId: ID(1),
    caseId: ID(201),
    caseKey: 'TC-1',
    caseTitle: 'Dark mode',
    caseChanged: false,
    caseDeleted: false,
    tester: EDDIE,
    result: 'fail',
    hasComment: true,
    startedAt: null,
    finishedAt: '2026-12-19T11:00:00.000Z',
    version: 2,
    runName: 'Release 2.4 smoke',
    runStatus: 'in_progress',
    runSystem: null,
    runSystemName: null,
    casePreconditions: '',
    caseSteps: [{ action: 'Press the toggle', expected: 'The page turns dark' }],
    comment: 'Broke',
    recordedBy: EDDIE,
    recordedSource: 'person',
    ...extra,
  }
}

function run(extra: Partial<TestRun> = {}): TestRun {
  return {
    id: ID(1),
    projectId: ID(900),
    name: 'Release 2.4 smoke',
    environment: '',
    system: null,
    systemName: null,
    variant: [],
    status: 'in_progress',
    owner: EDDIE,
    counts: { untested: 0, pass: 0, fail: 1, blocked: 0, skipped: 0, invalid: 0, total: 1 },
    version: 1,
    createdBy: EDDIE,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T10:00:00.000Z',
    startedAt: null,
    completedAt: null,
    completedBy: null,
    ...extra,
  }
}

function runPage(allowed: TestsAction[], extra: Partial<TestRunViewProps> = {}): string {
  return render(
    <TestRunView
      onAssignedRead={noop}
      answer={{ run: run(), allowed, mayManage: false }}
      people={[]}
      filters={NO_EXECUTION_FILTERS}
      list={{ status: 'ready', items: [], next: null, total: 0, groups: [], mayManage: false, problem: null, more: false }}
      selected={new Set()}
      collapsed={new Set()}
      now={now}
      view="executions"
      bugs={<p data-bugs-slot="">bugs</p>}
      onView={noop}
      onFilters={noop}
      onOpen={noop}
      onMore={noop}
      onRetry={noop}
      onToggle={noop}
      onToggleAll={noop}
      onFold={noop}
      onAssign={noop}
      {...extra}
    />,
  )
}

describe('the bug list', () => {
  test('each bug links to its page with its status, people and where it was found; names are text', () => {
    const html = render(<BugTable orgSlug="acme-dev" projectKey="NEX" now={now} items={[summary(1, { displayTitle: 'Toggle <b>broken</b>', assignee: OLIVIA, workItemCount: 2 }), summary(2, { run: null, execution: null, case: null, reporter: null, status: 'resolved' })]} />)
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/bugs/1"')
    expect(html).toContain('data-bug-row="BUG-2"')
    expect(html).toContain('Toggle &lt;b&gt;broken&lt;/b&gt;')
    expect(html).not.toContain('<b>broken')
    expect(html).toContain('data-bug-status="unresolved"')
    expect(html).toContain('data-bug-status="resolved"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/runs/00000000-0000-4000-8000-000000000001"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/cases/1"')
    expect(html).toContain('data-result="fail"')
    expect(textOf(html)).toContain(en('specs.tests.bugs.workItemCount', { count: 2 }))
    expect(textOf(html)).toContain(en('specs.tests.bugs.foundNowhere'))
    expect(textOf(html)).toContain('Olivia Owner')
  })

  test("a run's Bugs view leaves the run out of each row", () => {
    const html = render(<BugTable orgSlug="acme-dev" projectKey="NEX" now={now} showRun={false} items={[summary(1)]} />)
    expect(html).not.toContain('/tests/runs/')
    expect(html).toContain('/tests/cases/1')
  })

  test('empty: the page\'s sentence without filters, "no match" with them; a total; filters for status, assignee and reporter', () => {
    expect(textOf(section())).toContain('EMPTY')
    expect(textOf(section({}, { ...NO_BUG_FILTERS, status: 'declined' }))).toContain(en('specs.tests.bugs.noMatch'))
    const html = section({ items: [summary(1)], total: 1 })
    expect(textOf(html)).toContain(en('specs.tests.bugs.total', { count: 1 }))
    for (const f of ['status', 'assignee', 'reporter']) expect(html).toContain(`data-bugs-filter="${f}"`)
    expect(html).toContain('role="search"')
    // a person no longer in the project, named in the address, stays choosable
    expect(textOf(section({}, { ...NO_BUG_FILTERS, reporter: ID(44) }))).toContain(en('specs.tests.assignee.former'))
  })
})

describe('the bug page', () => {
  test('while one field is saved the others stay usable', () => {
    const html = bugPage({}, { saving: true })
    for (const field of ['title', 'status', 'assignee']) expect(html.match(new RegExp(`<(?:input|select)[^>]*data-bug-field="${field}"[^>]*>`))?.[0]).not.toContain(' disabled=""')
  })

  test('a writer edits title, status and assignee; viewers (only editors and up are assignees) are not offered', () => {
    const html = bugPage()
    expect(html).toContain('data-bug-field="title"')
    expect(html).toContain('data-bug-field="status"')
    expect(html).toContain('data-bug-field="assignee"')
    expect(html).toContain('Eddie Editor')
    const assignees = /data-bug-field="assignee">(.*?)<\/select>/.exec(html)![1]!
    expect(assignees).toContain('Olivia Owner')
    expect(assignees).not.toContain('Victor Viewer')
    // anyone of the project may be mentioned
    expect(/data-bug-mention-pick="">(.*?)<\/select>/.exec(html)![1]).toContain('Victor Viewer')
    expect(html).toContain('<strong>light</strong>')
    expect(html).toContain('data-bug-promote=""')
    expect(html).toContain('data-bug-create-item=""')
    expect(html).not.toContain('data-bug-delete')
  })

  test('a viewer sees the same bug without a control', () => {
    const html = bugPage({ allowed: VIEWER, mayCreateWorkItem: false })
    expect(html).not.toContain('<select')
    expect(html).not.toContain('data-bug-promote')
    expect(html).not.toContain('data-bug-comment-input')
    expect(html).not.toContain('data-bug-edit=')
    expect(html).toContain('data-bug-status="unresolved"')
  })

  test('an admin may delete; a writer who may not write work items only links one', () => {
    const bar = (mayDelete: boolean, one: TestBug | null = bug()) => bugInBar(i18n.t, { bug: one, mayDelete, path: '/bugs/1', backPath: '/bugs', saving: false, onDelete: noop })
    expect(namesInBar(bar(true))).toEqual(['back', 'delete'])
    expect(bar(true).entries).toContainEqual(expect.objectContaining({ label: en('specs.tests.bugs.delete'), danger: true, data: { 'data-bug-delete': '' } }))
    expect(namesInBar(bar(false))).toEqual(['back'])
    // while the bug is read there is no status, and no address to copy
    expect([bar(false).link, bar(false, null).link]).toEqual(['/bugs/1', null])
    expect([bar(false).state, bar(false, null).state]).toEqual([expect.objectContaining({ label: en('specs.tests.bugs.status.unresolved') }), null])
    const html = bugPage({ mayCreateWorkItem: false })
    expect(html).not.toContain('data-bug-create-item=""')
    expect(html).toContain('data-bug-create-item-denied')
    expect(html).toContain('data-bug-link-input')
  })

  test('SHL-6: what went wrong comes first, and Delete is in the menu of the bar', () => {
    const evidence = [{ id: ID(70), name: 'shot.png', contentType: 'image/png', sizeBytes: 2048, url: '/files/shot.png', createdAt: '2026-12-19T11:00:00.000Z', createdByName: 'Eddie Editor' } as TestBug['evidence'][number]]
    const parts = ['data-bug-section="description"', 'data-bug-evidence="1"', 'data-bug-fields-section', 'data-bug-work-items', 'data-bug-regression=', 'data-files-here', 'data-bug-discussion', 'data-bug-history']
    const orderOf = (html: string) => [...parts].sort((a, b) => html.indexOf(a) - html.indexOf(b))
    const answer = { bug: bug({ evidence }), allowed: ADMIN }
    const extra = { attachments: <p data-files-here="">Files</p> }
    const html = bugPage(answer, extra)
    expect(orderOf(html)).toEqual(parts)
    expect(html).not.toContain('data-bug-danger')
    // nothing is there twice or missing
    for (const part of parts) expect(html.split(part)).toHaveLength(2)
  })

  test('where it was found: the run, the execution in the run (with its result) and the case; and its evidence', () => {
    const html = bugPage({ bug: bug({ evidence: [{ id: ID(70), name: 'shot.png', contentType: 'image/png', sizeBytes: 2048, url: '/files/shot.png', createdAt: '2026-12-19T11:00:00.000Z', createdByName: 'Eddie Editor' } as TestBug['evidence'][number]] }) })
    expect(html).toContain('data-bug-found-run=""')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/runs/00000000-0000-4000-8000-000000000001?execution=00000000-0000-4000-8000-000000000101"')
    expect(html).toContain('data-bug-found-case=""')
    expect(html).toContain('data-bug-evidence="1"')
    expect(html).toContain('shot.png')
    // the evidence is the execution's: it is not deleted from here
    expect(html).not.toContain('data-item-attachment-delete')
    const nowhere = bugPage({ bug: bug({ run: null, execution: null, case: null }) })
    expect(textOf(nowhere)).toContain(en('specs.tests.bugs.foundNowhere'))
    expect(nowhere).not.toContain('data-bug-evidence')
  })

  test('Declined shows its reason as text; Resolved says when', () => {
    const declined = bugPage({ bug: bug({ status: 'declined', declinedReason: 'Works as <i>designed</i>' }) })
    expect(declined).toContain('data-bug-declined-reason=""')
    expect(declined).toContain('Works as &lt;i&gt;designed&lt;/i&gt;')
    expect(declined).toContain('data-bug-decline-edit')
    const resolved = bugPage({ bug: bug({ status: 'resolved', resolvedAt: '2026-12-19T11:58:00.000Z' }) })
    expect(resolved).toContain('data-bug-resolved-at')
  })

  test('work items: a link, the status, made or linked, Unlink; a deleted one struck through; the limit turns Promote off', () => {
    const items = [
      { id: ID(80), key: 'NEX-12', title: 'BUG-1: Dark mode', status: 'done' as const, origin: 'created' as const, deleted: false, linkedAt: '2026-12-19T11:10:00.000Z' },
      { id: ID(81), key: 'NEX-13', title: null, status: null, origin: 'linked' as const, deleted: true, linkedAt: '2026-12-19T11:11:00.000Z' },
    ]
    const html = bugPage({ bug: bug({ workItems: items, status: 'planned' }) })
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-12"')
    expect(html).toContain('data-bug-work-item-status="done"')
    expect(html).toContain('data-bug-work-item-deleted')
    expect(html).toContain('data-bug-unlink="NEX-13"')
    expect(textOf(html)).toContain(en('specs.tests.bugs.itemMade'))
    const many = Array.from({ length: 20 }, (_, i) => ({ ...items[0]!, id: ID(600 + i), key: `NEX-${100 + i}` }))
    const full = bugPage({ bug: bug({ workItems: many }) })
    expect(full).toContain('data-bug-items-full')
    expect(full).toMatch(/disabled=""[^>]*data-bug-create-item=""/)
  })

  test("the automation's comment and history are its own, not a former member's", () => {
    const comment: TestComment = { id: ID(90), authorUserId: null, authorName: null, source: 'automation', sourceRef: null, body: 'Every linked work item is Done (NEX-12). Retest it.', mentions: [], createdAt: '2026-12-19T11:59:00.000Z' }
    const event: TestBugEvent = { id: ID(91), field: 'status', old: 'planned', new: 'resolved', source: 'automation', actorUserId: null, actorName: null, sourceRef: null, at: '2026-12-19T11:59:00.000Z' }
    const html = bugPage({}, { comments: [comment], events: [event] })
    const text = textOf(html)
    expect(html).toContain('data-bug-comment-source="automation"')
    expect(text).toContain(`${en('specs.tests.source.automation')} `)
    expect(text).toContain(en('specs.tests.bugs.history.status', { from: 'Planned', to: 'Resolved' }))
    expect(text).not.toContain(en('specs.tests.assignee.former'))
  })

  test('a change made meanwhile offers to reload and apply it again; another failure offers Retry', () => {
    expect(bugPage({}, { problem: { key: 'specs.tests.bugs.errors.versionConflict', conflict: true } })).toContain('data-bug-reload-apply')
    // what was not stored stands with the reason: the field may show the words of somebody else by then
    const refused = bugPage({}, { problem: { key: 'specs.tests.bugs.errors.versionConflict', conflict: true }, unstored: { title: 'The total is wrong', status: 'declined', declinedReason: 'Works as written' } })
    const mine = textOf(refused.slice(refused.indexOf('data-tests-unstored'), refused.indexOf('data-bug-reload-apply')))
    expect(mine).toContain('The total is wrong')
    expect(mine).toContain('Works as written')
    expect(bugPage({}, { problem: { key: 'specs.project.errors.network', retryable: true } })).toContain('data-bug-retry')
    // a refused field is fixed in the field, not retried
    expect(bugPage({}, { problem: { key: 'specs.tests.errors.singleLine', faults: [{ field: 'title', key: 'specs.tests.errors.singleLine' }] } })).not.toContain('data-bug-retry')
  })
})

describe('TST-7: regression tests on the bug page', () => {
  const guard = (n: number, extra: Partial<TestBug['regressionCases'][number]> = {}): TestBug['regressionCases'][number] => ({
    id: ID(700 + n),
    key: `TC-${n}`,
    title: `Dark mode stays ${n}`,
    status: 'draft',
    origin: 'created',
    deleted: false,
    linkedAt: '2026-12-19T11:20:00.000Z',
    ...extra,
  })

  test("a writer gets Create regression test, with what it takes from the execution, and Find covering case when it shows; none guards it yet", () => {
    const html = bugPage({}, { findCoveringShown: true })
    expect(html).toContain('data-bug-regression="0"')
    expect(html).toContain('data-bug-regression-none=""')
    expect(html).toContain('data-bug-regression-create=""')
    expect(html).toContain('data-bug-regression-find=""')
    const text = textOf(html)
    expect(text).toContain(en('specs.tests.bugs.regression.create'))
    expect(text).toContain(en('specs.tests.bugs.regression.createHint', { key: 'TC-1' }))
    expect(text).toContain(en('specs.tests.bugs.regression.find'))
    // each button is described by its hint
    expect(html).toMatch(/aria-describedby="([^"]+)"[^>]*data-bug-regression-create=""/)
    const hint = /aria-describedby="([^"]+)"[^>]*data-bug-regression-create=""/.exec(html)![1]!
    expect(html).toContain(`id="${hint}"`)
    // Find covering case only while drafting with the agent is on
    expect(bugPage()).not.toContain('data-bug-regression-find')
  })

  test('a bug found in no run says the case starts with an empty step', () => {
    const text = textOf(bugPage({ bug: bug({ run: null, execution: null, case: null }) }))
    expect(text).toContain(en('specs.tests.bugs.regression.createHintBlank'))
  })

  test('the cases that guard it: each linked with its status and how it came; a deleted one struck through; names are text', () => {
    const html = bugPage({ bug: bug({ regressionCases: [guard(4), guard(5, { origin: 'agent', status: 'active', title: '<b>Bold</b>' }), guard(6, { deleted: true })] }) })
    expect(html).toContain('data-bug-regression="3"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/cases/4"')
    expect(html).toContain('data-bug-regression-case="TC-5"')
    expect(html).toContain('data-bug-regression-origin="agent"')
    expect(html).toContain('&lt;b&gt;Bold&lt;/b&gt;')
    expect(html).not.toContain('href="/o/acme-dev/specs/NEX/tests/cases/6"')
    expect(html).toContain('data-bug-regression-deleted=""')
    const text = textOf(html)
    expect(text).toContain(en('specs.tests.bugs.regression.made'))
    expect(text).toContain(en('specs.tests.bugs.regression.byAgent'))
  })

  test('a viewer sees the list without the buttons; at 50 cases the buttons are off; busy and a refusal', () => {
    const viewer = bugPage({ allowed: VIEWER, bug: bug({ regressionCases: [guard(4)] }) }, { findCoveringShown: true })
    expect(viewer).toContain('data-bug-regression-case="TC-4"')
    expect(viewer).not.toContain('data-bug-regression-actions')
    expect(viewer).not.toContain('data-bug-regression-create')
    expect(viewer).not.toContain('data-bug-regression-find')
    const full = bugPage({ bug: bug({ regressionCases: Array.from({ length: 50 }, (_, i) => guard(i + 1)) }) }, { findCoveringShown: true })
    expect(full).toContain('data-bug-regression-full=""')
    expect(full).toMatch(/disabled=""[^>]*data-bug-regression-create=""/)
    expect(full).toMatch(/disabled=""[^>]*data-bug-regression-find=""/)
    expect(textOf(full)).toContain(en('specs.tests.bugs.errors.casesPerBug', { max: 50 }))
    const busy = bugPage({}, { regressionBusy: true })
    expect(busy).toMatch(/disabled=""[^>]*data-bug-regression-create=""/)
    const refused = textOf(bugPage({}, { regressionProblem: { key: 'specs.tests.bugs.errors.casesPerBug', values: { max: 50 } } }))
    expect(refused).toContain(en('specs.tests.bugs.errors.casesPerBug', { max: 50 }))
  })
})

describe('Report & file bug', () => {
  test('a button for Fail; in the menu next to Save for Blocked, Skipped and Invalid; never for Pass', () => {
    expect(form()).toContain('data-add-result-file-bug=""')
    expect(form()).not.toContain('data-add-result-menu')
    for (const result of ['blocked', 'skipped', 'invalid'] as const) {
      const html = form({ result })
      expect(html).toContain('data-add-result-menu=""')
      expect(html).toContain('data-add-result-file-bug=""')
    }
    expect(form({ result: 'pass' })).not.toContain('data-add-result-file-bug')
  })

  test('not for someone who may not file bugs', () => {
    expect(form({ canFileBug: false })).not.toContain('data-add-result-file-bug')
  })

  test('chosen: the bug fields, Save files the bug with the result, and "Don\'t file a bug" goes back', () => {
    const html = form({ bug: { title: '', description: 'Broke', assignee: '', edited: false } })
    expect(html).toContain('data-add-result-bug=""')
    expect(html).toContain('data-bug-description-input=""')
    expect(html).toContain('data-add-result-save="bug"')
    expect(textOf(html)).toContain(en('specs.tests.bugs.saveAndFile'))
    expect(html).toContain('data-add-result-bug-cancel')
    expect(html).not.toContain('data-add-result-file-bug')
    // a refusal of the bug's description is under its field
    const refused = form({ bug: { title: '', description: '', assignee: '', edited: true }, problem: { key: 'specs.tests.errors.required', faults: [{ field: 'fileBug.description', key: 'specs.tests.errors.required' }] } })
    expect(refused).toContain('data-case-fault="fileBug.description"')
    expect(refused).not.toContain('data-add-result-fault="fileBug.description"')
  })
})

describe('Log bug and the execution\'s bugs', () => {
  const panel = (extra: Partial<Parameters<typeof ExecutionView>[0]> = {}, e: Partial<TestExecution> = {}) =>
    render(
      <ExecutionView
        orgSlug="acme-dev"
        projectKey="NEX"
        answer={{ execution: execution(e), allowed: EDITOR, mayRecord: true, mayAssign: false, nextUntestedId: null }}
        people={[]}
        now={now}
        busy={false}
        problem={null}
        form={null}
        evidence={null}
        onLogBug={noop}
        onClose={noop}
        onPass={noop}
        onOpenForm={noop}
        onChangeResult={noop}
        onTester={noop}
        {...extra}
      />,
    )

  test('on a recorded execution other than Pass, also once the run ended; not on Pass, Untested or without the right', () => {
    expect(panel()).toContain('data-log-bug=""')
    expect(panel({}, { runStatus: 'completed' })).toContain('data-log-bug=""')
    expect(panel({}, { result: 'pass' })).not.toContain('data-log-bug')
    expect(panel({}, { result: 'untested' })).not.toContain('data-log-bug')
    expect(panel({ onLogBug: undefined })).not.toContain('data-log-bug')
  })

  test("the execution's bugs, each linked with its status", () => {
    const html = render(<ExecutionBugs orgSlug="acme-dev" projectKey="NEX" bugs={[summary(3, { status: 'planned' })]} />)
    expect(html).toContain('data-execution-bug="BUG-3"')
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/bugs/3"')
    expect(html).toContain('data-bug-status="planned"')
    expect(render(<ExecutionBugs orgSlug="acme-dev" projectKey="NEX" bugs={[]} />)).toBe('')
  })
})

describe("the run page's bugs", () => {
  test('+ Bug for a writer only; Executions and Bugs; the Bugs view in place of the executions', () => {
    const writer = runPage(EDITOR)
    const bar = (mayChange: boolean) => runInBar(i18n.t, { run: run(), actions: [], agentButton: { show: false, disabledKey: null }, mayChange, scriptOn: false, busy: null, path: '/runs/1', backPath: '/runs', onAction: noop, onAgent: noop, onScript: noop, onBug: noop })
    expect(namesInBar(bar(true))).toEqual(['back', 'bug'])
    expect(bar(true).entries).toContainEqual(expect.objectContaining({ label: en('specs.tests.bugs.new.inBar'), data: { 'data-run-new-bug': '' } }))
    expect(namesInBar(bar(false))).toEqual(['back'])
    expect(writer).toContain('data-run-view="executions"')
    expect(writer).toMatch(/aria-pressed="true"[^>]*data-run-view="executions"/)
    expect(writer).not.toContain('data-bugs-slot')
    const bugs = runPage(EDITOR, { view: 'bugs' })
    expect(bugs).toContain('data-bugs-slot=""')
    expect(bugs).not.toContain('data-runs-filters')
    // the bugs have a line of their own, and the page gives them the switch for it: there is one, not two
    expect(bugs).not.toContain('data-run-views')
    const switched = render(<ViewSwitch view="bugs" onView={noop} />)
    expect(switched).toMatch(/aria-pressed="true"[^>]*data-run-view="bugs"/)
    expect(switched).toMatch(/aria-pressed="false"[^>]*data-run-view="executions"/)
    // with an execution open, the panel takes the place of both
    expect(runPage(EDITOR, { panel: <p data-panel-slot="">panel</p> })).not.toContain('data-run-views')
  })

  test('the view of the address', () => {
    expect(runViewOf('?view=bugs&status=planned')).toBe('bugs')
    expect(runViewOf('?view=other')).toBe('executions')
    expect(runViewOf('')).toBe('executions')
  })
})
