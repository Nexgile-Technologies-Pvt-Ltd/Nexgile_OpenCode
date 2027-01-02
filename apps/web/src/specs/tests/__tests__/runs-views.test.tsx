/**
 * TST-3.3: the runs' pages rendered with `react-dom/server` and the real English strings: the run list (rows, + Test run
 * by right, empty states), the run page (its actions by status and right, the "…" menu, tick boxes for its owner and
 * admins only, grouping), the execution panel (Pass and the four results for whoever may record, the result menu of a
 * recorded execution, nothing for a viewer or once the run ended, "The case changed since" with its link, Markdown as
 * text), Add result (the comment required, Save waiting for uploads), the case picker (Draft cases shown but never
 * ticked, the note of Select all) and a case's runs.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import type { TestCaseSummary, TestExecution, TestExecutionAnswer, TestExecutionSummary, TestRun, TestRunAnswer, TestsAction } from '@nexgile/platform-client'
import { en, i18n, namesInBar, render, textOf } from '../../__tests__/fixtures'
import { CasePickerView, type CasePickerViewProps } from '../CasePicker'
import { CaseRunsView } from '../CaseRuns'
import { AddResultForm, ExecutionView, type AddResultFormProps, type ExecutionViewProps } from '../ExecutionPanel'
import { checkRun, createRunBody, emptyRun } from '../NewTestRunDialog'
import { NotRecorded, wordsOf } from '../NotRecorded'
import { NO_EXECUTION_FILTERS, NO_RUN_FILTERS } from '../runs-model'
import { countsSentence, runActions, runInBar, TestRunView, type TestRunViewProps } from '../TestRunPage'
import { runsInBar, TestRunsView, type TestRunsViewProps } from '../TestRunsPage'
import { rebaseRunValues, runChanges } from '../EditTestRunDialog'
import { NO_SYSTEM } from '../run-system'

setupI18n()

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const now = Date.parse('2026-12-19T12:00:00.000Z')
const noop = () => {}
const EDITOR: TestsAction[] = ['tests.read', 'tests.comment', 'tests.write']
const ADMIN: TestsAction[] = [...EDITOR, 'tests.manage']
const VIEWER: TestsAction[] = ['tests.read']
const rightsOf = (allowed: TestsAction[]) => ({ read: allowed.includes('tests.read'), comment: allowed.includes('tests.comment'), write: allowed.includes('tests.write'), manage: allowed.includes('tests.manage') })
const counts = { untested: 1, pass: 3, fail: 1, blocked: 0, skipped: 0, invalid: 0, total: 5 }
const EDDIE = { id: ID(7), name: 'Eddie Editor' }

function run(extra: Partial<TestRun> = {}): TestRun {
  return {
    id: ID(1),
    projectId: ID(900),
    name: 'Release 2.4 smoke',
    environment: 'staging, build 2.4.1',
    system: null,
    systemName: null,
    variant: [],
    status: 'in_progress',
    owner: EDDIE,
    counts,
    version: 3,
    createdBy: EDDIE,
    createdAt: '2026-12-19T10:00:00.000Z',
    updatedAt: '2026-12-19T11:00:00.000Z',
    startedAt: '2026-12-19T10:05:00.000Z',
    completedAt: null,
    completedBy: null,
    ...extra,
  }
}

function summary(n: number, extra: Partial<TestExecutionSummary> = {}): TestExecutionSummary {
  return {
    id: ID(100 + n),
    runId: ID(1),
    caseId: ID(200 + n),
    caseKey: `TC-${n}`,
    caseTitle: `Case ${n}`,
    caseChanged: false,
    caseDeleted: false,
    tester: EDDIE,
    result: 'untested',
    hasComment: false,
    recordedSource: null,
    startedAt: null,
    finishedAt: null,
    version: 1,
    ...extra,
  }
}

function execution(extra: Partial<TestExecution> = {}): TestExecution {
  return {
    ...summary(1),
    runName: 'Release 2.4 smoke',
    runStatus: 'in_progress',
    runSystem: null,
    runSystemName: null,
    casePreconditions: 'Signed in as **Olivia**',
    caseSteps: [
      { action: 'Press the toggle', expected: 'The page turns dark' },
      { action: 'Reload', expected: 'Still dark' },
    ],
    comment: '',
    recordedBy: null,
    recordedSource: null,
    ...extra,
  }
}

function runsList(extra: Partial<TestRunsViewProps> = {}, allowed: TestsAction[] = EDITOR): string {
  return render(
    <TestRunsView
      orgSlug="acme-dev"
      projectKey="NEX"
      filters={NO_RUN_FILTERS}
      list={{ status: 'ready', items: [run(), run({ id: ID(2), name: 'Nightly <b>x</b>', status: 'draft', environment: '', counts: { ...counts, untested: 5, pass: 0, fail: 0 } })], next: null, total: 2, allowed, problem: null, more: false }}
      rights={rightsOf(allowed)}
      people={[{ userId: ID(7), displayName: 'Eddie Editor' }]}
      now={now}
      onFilters={noop}
      onMore={noop}
      onRetry={noop}
      {...extra}
    />,
  )
}

function runPage(answer: Partial<TestRunAnswer> = {}, extra: Partial<TestRunViewProps> = {}): string {
  const a: TestRunAnswer = { run: run(), allowed: EDITOR, mayManage: true, ...answer }
  return render(
    <TestRunView
      onAssignedRead={noop}
      answer={a}
      people={[{ userId: ID(7), displayName: 'Eddie Editor' }]}
      filters={NO_EXECUTION_FILTERS}
      list={{ status: 'ready', items: [summary(1, { result: 'pass' }), summary(2, { caseChanged: true }), summary(3, { tester: null, result: 'fail', finishedAt: '2026-12-19T11:30:00.000Z' })], next: null, total: 3, groups: [], mayManage: a.mayManage, problem: null, more: false }}
      selected={new Set()}
      collapsed={new Set()}
      now={now}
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

function panel(answer: Partial<TestExecutionAnswer> = {}, extra: Partial<ExecutionViewProps> = {}): string {
  return render(
    <ExecutionView
      orgSlug="acme-dev"
      projectKey="NEX"
      answer={{ execution: execution(), allowed: EDITOR, mayRecord: true, mayAssign: false, nextUntestedId: null, ...answer }}
      people={[{ userId: ID(7), displayName: 'Eddie Editor' }]}
      now={now}
      busy={false}
      problem={null}
      form={null}
      evidence={<p data-evidence-slot="">evidence</p>}
      onClose={noop}
      onPass={noop}
      onOpenForm={noop}
      onChangeResult={noop}
      onTester={noop}
      {...extra}
    />,
  )
}

const evidence = (extra: Partial<AddResultFormProps['evidence']['view']> = {}, uploading = 0): AddResultFormProps['evidence'] => ({
  uploading,
  pick: noop,
  view: { items: [], loadFailed: false, uploads: [], busy: false, problem: null, onPick: noop, onRetryUpload: noop, onRemoveUpload: noop, onDelete: noop, onReload: noop, ...extra },
})

function form(extra: Partial<AddResultFormProps> = {}): string {
  return render(<AddResultForm execution={{ caseKey: 'TC-1' }} result="fail" comment="" busy={false} problem={null} evidence={evidence()} onResult={noop} onComment={noop} onSubmit={noop} onCancel={noop} {...extra} />)
}

function caseSummary(n: number, status: TestCaseSummary['status']): TestCaseSummary {
  return { id: ID(300 + n), key: `TC-${n}`, number: n, projectId: ID(900), title: `Case ${n}`, status, defaultAssignee: null, labels: [], variants: null, stepCount: 1, origin: null, version: 1, createdAt: '2026-12-19T10:00:00.000Z', updatedAt: '2026-12-19T10:00:00.000Z' }
}

function picker(extra: Partial<CasePickerViewProps> = {}): string {
  return render(
    <CasePickerView
      state={{ status: 'ready', items: [caseSummary(1, 'active'), caseSummary(2, 'draft'), caseSummary(3, 'deprecated'), caseSummary(4, 'active')], next: null, active: 2, draft: 1, problem: null }}
      q=""
      label=""
      labels={new Map()}
      selected={new Map([[ID(301), 'TC-1']])}
      inRun={new Set()}
      busy={false}
      selectingAll={false}
      note={null}
      onQuery={noop}
      onLabel={noop}
      onToggle={noop}
      onSelectAll={noop}
      onClear={noop}
      onMore={noop}
      onRetry={noop}
      {...extra}
    />,
  )
}

describe('the run list', () => {
  test('each run links to its page with its status, owner and progress; a writer has + Test run; names are text', () => {
    const html = runsList()
    expect(html).toContain('href="/o/acme-dev/specs/NEX/tests/runs/00000000-0000-4000-8000-000000000001"')
    expect(runsInBar(i18n.t, { rights: rightsOf(EDITOR), onNew: noop }).action).toMatchObject({ label: en('specs.tests.runs.new.title'), data: { 'data-new-run-open': '' } })
    expect(html).toContain('data-tests-nav-link="runs"')
    expect(html).toContain('aria-current="page" data-tests-nav-link="runs"')
    expect(textOf(html)).toContain(en('specs.tests.run.completion', { tested: 4, total: 5, percent: 80 }))
    expect(textOf(html)).toContain('staging, build 2.4.1')
    expect(html).toContain('data-run-status="draft"')
    expect(html).not.toContain('<b>x</b>')
    expect(textOf(html)).toContain('Nightly <b>x</b>')
  })

  test('a viewer has no + Test run; the empty list says what a run is to a writer', () => {
    expect(namesInBar(runsInBar(i18n.t, { rights: rightsOf(VIEWER), onNew: noop }))).toEqual([])
    const empty = (allowed: TestsAction[]) => textOf(runsList({ list: { status: 'ready', items: [], next: null, total: 0, allowed, problem: null, more: false } }, allowed))
    expect(empty(EDITOR)).toContain(en('specs.tests.runs.emptyWriter'))
    expect(empty(VIEWER)).toContain(en('specs.tests.runs.empty'))
    expect(textOf(runsList({ filters: { ...NO_RUN_FILTERS, status: 'completed' }, list: { status: 'ready', items: [], next: null, total: 0, allowed: EDITOR, problem: null, more: false } }))).toContain(en('specs.tests.runs.noMatch'))
  })
})

describe("the run's page", () => {
  test('actions by status and right', () => {
    const answer = (status: TestRun['status'], mayManage: boolean) => ({ run: run({ status }), mayManage })
    expect(runActions(answer('draft', true), rightsOf(EDITOR))).toEqual(['start', 'edit', 'export'])
    expect(runActions(answer('in_progress', true), rightsOf(EDITOR))).toEqual(['end', 'edit', 'export'])
    // a tester who does not own the run: no End
    expect(runActions(answer('in_progress', false), rightsOf(EDITOR))).toEqual(['edit', 'export'])
    expect(runActions(answer('completed', true), rightsOf(ADMIN))).toEqual(['export', 'delete'])
    expect(runActions(answer('in_progress', false), rightsOf(VIEWER))).toEqual(['export'])
  })

  test('the bar has Start or End as its main button and the rest in its menu, Delete last', () => {
    const pressed: string[] = []
    const bar = (status: TestRun['status'], allowed: TestsAction[], mayManage: boolean, more: { busy?: 'end'; scriptOn?: boolean } = {}) =>
      runInBar(i18n.t, {
        run: run({ status }),
        actions: runActions({ run: run({ status }), mayManage }, rightsOf(allowed)),
        agentButton: { show: false, disabledKey: null },
        mayChange: rightsOf(allowed).write,
        scriptOn: false,
        busy: null,
        path: '/runs/1',
        backPath: '/runs',
        onAction: (action) => pressed.push(action),
        onAgent: noop,
        onScript: noop,
        onBug: noop,
        ...more,
      })
    expect(namesInBar(bar('draft', EDITOR, true))).toEqual(['start', 'back', 'bug', 'edit', 'export'])
    expect(namesInBar(bar('in_progress', EDITOR, true, { scriptOn: true }))).toEqual(['end', 'back', 'script', 'bug', 'edit', 'export'])
    // a tester who does not own the run: no main button
    expect(bar('in_progress', EDITOR, false).action).toBeFalsy()
    // nothing is recorded any more once the run ended, by hand or by a script
    expect(namesInBar(bar('completed', ADMIN, true, { scriptOn: true }))).toEqual(['back', 'bug', 'export', 'delete'])
    expect(bar('completed', ADMIN, true).entries!.at(-1)).toMatchObject({ danger: true, data: { 'data-run-action': 'delete' } })
    expect(namesInBar(bar('in_progress', VIEWER, false, { scriptOn: true }))).toEqual(['back', 'export'])
    // what runs is said, and nothing else can be pressed meanwhile
    const ending = bar('in_progress', EDITOR, true, { busy: 'end' })
    expect(ending.action).toMatchObject({ label: en('specs.tests.run.endBusy'), busy: true })
    expect(ending.entries).toContainEqual(expect.objectContaining({ id: 'edit', busy: true }))
    const end = bar('in_progress', EDITOR, true).action
    if (end) end.onSelect?.(null)
    expect(pressed).toEqual(['end'])
    expect(bar('in_progress', EDITOR, true)).toMatchObject({ state: { label: en('specs.tests.runStatus.inProgress') }, fact: en('specs.tests.run.completion', { tested: 4, total: 5, percent: 80 }) })
    expect([bar('completed', VIEWER, false).link, bar('draft', EDITOR, true).link]).toEqual(['/runs/1', '/runs/1'])
    expect(textOf(runPage())).toContain('staging, build 2.4.1')
  })

  test("the run's owner and admins tick executions; a tester, a viewer and a completed run do not", () => {
    expect(runPage()).toContain('data-execution-tick="TC-1"')
    expect(runPage({ mayManage: false })).not.toContain('data-execution-tick')
    expect(runPage({ allowed: VIEWER, mayManage: false })).not.toContain('data-execution-tick')
    expect(runPage({ run: run({ status: 'completed' }) })).not.toContain('data-execution-tick')
  })

  test('each execution opens the panel; results are words with a mark; a changed case is flagged', () => {
    const html = runPage()
    expect(html).toContain('data-execution-open="TC-2"')
    expect(html).toContain('data-result="pass"')
    expect(textOf(html)).toContain(en('specs.tests.result.fail'))
    expect(textOf(html)).toContain(en('specs.tests.run.caseChangedShort'))
    expect(textOf(html)).toContain(en('specs.tests.run.noTester'))
  })

  test('the assign bar for ticked executions; grouping by result folds', () => {
    expect(runPage({}, { selected: new Set([ID(101)]) })).toContain('data-run-assign=""')
    const grouped = runPage({}, { filters: { ...NO_EXECUTION_FILTERS, group: 'result' }, collapsed: new Set(['pass']) })
    expect(grouped).toContain('data-run-group-toggle="pass"')
    expect(grouped).toMatch(/aria-expanded="false" aria-controls="run-group-result-pass"/)
  })

  test('an empty run tells a writer that Edit run adds cases; the panel replaces the table', () => {
    const empty = runPage({ run: run({ counts: { ...counts, untested: 0, pass: 0, fail: 0, total: 0 } }) }, { list: { status: 'ready', items: [], next: null, total: 0, groups: [], mayManage: true, problem: null, more: false } })
    expect(textOf(empty)).toContain(en('specs.tests.run.emptyWriter'))
    const withPanel = runPage({}, { panel: <p data-panel-slot="">panel</p> })
    expect(withPanel).toContain('data-panel-slot')
    expect(withPanel).not.toContain('data-run-table')
  })

  test('the End run confirmation names the counts', () => {
    expect(countsSentence(counts, (r) => en(`specs.tests.result.${r}`))).toBe('3 Pass, 1 Fail, 1 Untested')
  })
})

describe('the execution panel', () => {
  test('an Untested execution: Pass and the four results that open Add result', () => {
    const html = panel()
    for (const r of ['pass', 'fail', 'blocked', 'skipped', 'invalid']) expect(html).toContain(`data-record="${r}"`)
    expect(html).not.toContain('data-execution-change')
    expect(textOf(html)).toContain('Press the toggle')
    expect(html).toContain('<strong>Olivia</strong>')
  })

  test('a recorded execution has the result menu with Untested; a viewer and an ended run have no control', () => {
    const recorded = panel({ execution: execution({ result: 'fail', comment: 'Broke on **reload**', recordedBy: EDDIE, finishedAt: '2026-12-19T11:00:00.000Z' }) })
    expect(recorded).toContain('data-execution-change=""')
    expect(recorded).toContain('value="untested"')
    expect(recorded).not.toContain('data-record=')
    expect(recorded).toContain('<strong>reload</strong>')
    const viewer = panel({ allowed: VIEWER, mayRecord: false, execution: execution({ result: 'fail', comment: 'x' }) })
    expect(viewer).not.toContain('data-execution-controls')
    expect(viewer).not.toContain('<select')
    const ended = panel({ mayRecord: false, execution: execution({ runStatus: 'completed', result: 'pass' }) })
    expect(ended).toContain('data-execution-locked')
    expect(ended).not.toContain('data-execution-controls')
  })

  test('the case changed since: a notice with a link to the case as it is now; a deleted case says so without a link', () => {
    const changed = panel({ execution: execution({ caseChanged: true, caseKey: 'TC-12' }) })
    expect(changed).toContain('data-execution-case-changed')
    expect(changed).toContain('href="/o/acme-dev/specs/NEX/tests/cases/12"')
    const deleted = panel({ execution: execution({ caseChanged: true, caseDeleted: true }) })
    expect(deleted).toContain('data-execution-case-deleted')
    expect(deleted).not.toContain('/tests/cases/')
  })

  test('the tester can be changed by the run owner while in progress only', () => {
    expect(panel({ mayAssign: true })).toContain('data-execution-tester=""')
    expect(panel({ mayAssign: true, execution: execution({ runStatus: 'completed' }) })).not.toContain('data-execution-tester=""')
    expect(panel()).toContain('data-execution-tester-name')
  })

  test('Markdown in a comment or step is text, never HTML', () => {
    const html = panel({ execution: execution({ comment: '<img src=x onerror=alert(1)> [x](javascript:alert(1))', result: 'fail', caseSteps: [{ action: '<script>alert(1)</script>', expected: 'ok' }] }) })
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('href="javascript:')
  })
})

describe('Add result', () => {
  test('the comment is required for all but Pass; every control is labelled; drop and paste are offered', () => {
    const html = form()
    expect(textOf(html)).toContain(en('specs.tests.execution.commentRequired'))
    expect(html).toContain('required=""')
    expect(html).toContain('data-add-result-pick="fail"')
    expect(html).toContain('data-add-result-pick="fail" checked=""')
    expect(textOf(form({ result: 'pass' }))).toContain(en('specs.tests.execution.commentOptional'))
    expect(html).toContain('data-add-result-drop')
    expect(html).toMatch(/accept="[^"]*video\/webm[^"]*"/)
  })

  test('Save waits until the uploads have finished', () => {
    const html = form({ evidence: evidence({ uploads: [{ id: 'u1', name: 'shot.png', state: { phase: 'uploading', percent: 40 } }] }, 1) })
    expect(html).toContain('data-add-result-waiting')
    expect(html).toMatch(/disabled="" aria-disabled="true" data-add-result-save/)
    expect(form()).not.toMatch(/disabled="" aria-disabled="true" data-add-result-save/)
  })

  test("a refusal of the comment is under the field; another field's refusal is said too", () => {
    const html = form({ problem: { key: 'specs.tests.runs.errors.commentRequired', faults: [{ field: 'comment', key: 'specs.tests.runs.errors.commentRequired' }, { field: 'startedAt', key: 'specs.tests.errors.invalid' }] } })
    expect(html).toContain('data-case-fault="comment"')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toContain('data-add-result-fault="startedAt"')
  })

  test('a file that could not be attached: recordings are named, and a recording says its own limit', () => {
    const failed = (name: string, reason: 'typeNotAllowed' | 'tooLarge') => textOf(form({ evidence: evidence({ uploads: [{ id: name, name, state: { phase: 'failed', reason, retryable: false } }] }) }))
    expect(failed('screen.mov', 'typeNotAllowed')).toContain('Use an image (PNG, JPEG, GIF or WebP), a recording (MP4 or WebM), a PDF or a text file')
    expect(failed('screen.mp4', 'tooLarge')).toContain('This video is larger than 100 MB.')
    expect(failed('server.log', 'tooLarge')).toContain('This file is larger than 10 MB.')
  })

  test('the evidence list says how many of 10 and stops at 10', () => {
    const items = Array.from({ length: 10 }, (_, i) => ({ id: ID(400 + i), name: `shot-${i}.png`, sizeBytes: 10, createdByName: 'Eddie', url: `/a/${i}` })) as never
    const html = form({ evidence: evidence({ items }) })
    expect(textOf(html)).toContain(en('specs.workItems.attachments.count', { count: 10, max: 10 }))
    expect(html).toContain('data-item-attach-full')
  })
})

describe('the new run and the case picker', () => {
  test('a name is required; the body skips cases that stopped being Active and names a tester per case', () => {
    const v = emptyRun()
    expect(checkRun(v).map((f) => f.field)).toEqual(['name'])
    v.name = '  Release 2.4  '
    v.cases = new Map([[ID(1), 'TC-1'], [ID(2), 'TC-2']])
    v.tester = ID(7)
    v.testers = new Map([[ID(2), '']])
    expect(createRunBody(v)).toEqual({ name: 'Release 2.4', caseIds: [ID(1), ID(2)], skipInactive: true, testerId: ID(7), testers: [{ caseId: ID(2), testerId: null }] })
  })

  test('Draft cases are listed but cannot be ticked; Deprecated ones are not listed', () => {
    const html = picker()
    expect(html).toContain('data-picker-case="TC-1"')
    expect(html).toContain('data-picker-case="TC-2"')
    expect(html).not.toContain('data-picker-case="TC-3"')
    expect(html).toMatch(/disabled=""[^>]*data-picker-tick="TC-2"/)
    expect(html).not.toMatch(/disabled=""[^>]*data-picker-tick="TC-4"/)
    expect(textOf(html)).toContain(en('specs.tests.picker.selected', { count: 1 }))
  })

  test('Select all says how many Draft cases it skipped; a case in the run is shown, not ticked again', () => {
    const html = picker({ note: { picked: 5, skippedDraft: 1, overLimit: 0 }, inRun: new Set([ID(304)]) })
    expect(textOf(html)).toContain(`${en('specs.tests.picker.allNote', { count: 5 })} ${en('specs.tests.picker.skippedDraft', { count: 1 })}`)
    expect(textOf(html)).toContain('5 Active cases selected. 1 Draft case was skipped.')
    expect(html).toMatch(/disabled=""[^>]*data-picker-tick="TC-4"/)
    expect(html).toContain('data-picker-in-run')
  })

  test('Edit run sends only what changed', () => {
    const r = run()
    expect(runChanges(r, { name: r.name, environment: r.environment, ownerId: EDDIE.id, cases: new Map(), tester: '', ...NO_SYSTEM })).toEqual({})
    expect(runChanges(r, { name: ' New name ', environment: '', ownerId: ID(8), cases: new Map(), tester: '', ...NO_SYSTEM })).toEqual({ name: 'New name', environment: '', ownerId: ID(8) })
  })

  test('after a 409 the fields the person did not edit follow the run, so saving again keeps the other change', () => {
    const before = run({ name: 'Smoke', environment: 'env A' })
    const fresh = run({ name: 'Smoke', environment: 'env B', owner: { id: ID(8), name: 'Olivia Owner' }, version: 3 })
    const edited = { name: 'Smoke (renamed)', environment: 'env A', ownerId: EDDIE.id, cases: new Map([[ID(50), '']]), tester: ID(8), ...NO_SYSTEM }
    const rebased = rebaseRunValues(before, fresh, edited)
    expect(rebased).toEqual({ ...edited, environment: 'env B', ownerId: ID(8) })
    expect(runChanges(fresh, rebased)).toEqual({ name: 'Smoke (renamed)' })
    // a field both people changed keeps the person's value (the notice told them to check it)
    expect(rebaseRunValues(before, fresh, { ...edited, environment: 'env C' }).environment).toBe('env C')
  })
})

describe("a case's runs", () => {
  test('each run with its result opens the run with the execution open', () => {
    const html = render(
      <CaseRunsView
        orgSlug="acme-dev"
        projectKey="NEX"
        items={[{ id: ID(101), runId: ID(1), runName: 'Release 2.4', runStatus: 'completed', runSystem: null, runSystemName: null, variant: ['DE'], result: 'fail', tester: EDDIE, finishedAt: '2026-12-19T11:00:00.000Z', createdAt: '2026-12-19T10:00:00.000Z' }]}
        status="ready"
        hasMore={false}
        loadingMore={false}
        now={now}
        onMore={noop}
        onRetry={noop}
      />,
    )
    expect(html).toContain(`href="/o/acme-dev/specs/NEX/tests/runs/${ID(1)}?execution=${ID(101)}"`)
    expect(html).toContain('data-result="fail"')
    expect(textOf(render(<CaseRunsView orgSlug="acme-dev" projectKey="NEX" items={[]} status="ready" hasMore={false} loadingMore={false} now={now} onMore={noop} onRetry={noop} />))).toContain(en('specs.tests.page.noRuns'))
  })

  test('two runs of one name are told apart; one run that stands there for two variants is one', () => {
    const run = (n: number, runId: number, createdAt: string, variant: string[] = []) => ({ id: ID(n), runId: ID(runId), runName: 'Before the release', runStatus: 'draft' as const, runSystem: null, runSystemName: null, variant, result: 'untested' as const, tester: null, finishedAt: null, createdAt })
    const names = (items: ReturnType<typeof run>[]) => [...render(<CaseRunsView orgSlug="acme-dev" projectKey="NEX" items={items} status="ready" hasMore={false} loadingMore={false} now={now} onMore={noop} onRetry={noop} />).matchAll(/data-case-run-link="">(.*?)<\/a>/g)].map((m) => textOf(m[1]!))
    expect(names([run(1, 1, '2026-12-10T10:00:00.000Z'), run(2, 2, '2026-12-12T10:00:00.000Z')])).toEqual(['Before the release (created Dec 10, 2026)', 'Before the release (created Dec 12, 2026)'])
    expect(names([run(1, 1, '2026-12-10T10:00:00.000Z', ['DE']), run(2, 1, '2026-12-10T10:00:00.000Z', ['FR'])])).toEqual(['Before the release', 'Before the release'])
  })
})

describe('what the run did not take any more', () => {
  const kept = (extra: Partial<Parameters<typeof NotRecorded>[0]> = {}) => render(<NotRecorded result="fail" comment={'Total is 46\n**not** 41'} bug={null} hasEnded onLogBug={noop} onPutAway={noop} {...extra} />)

  test('the words stay in sight as they were written, with the way to copy them and to log them as a bug', () => {
    const html = kept()
    const text = textOf(html)
    expect(text).toContain(en('specs.tests.execution.notRecorded.ended'))
    expect(text).toContain(en('specs.tests.execution.notRecorded.still'))
    expect(html).toContain('Total is 46\n**not** 41')
    for (const part of ['data-execution-kept-bug', 'data-execution-put-away', 'role="alert"']) expect(html).toContain(part)
    expect(text).toContain(en('common.copy'))
  })

  test('a Pass is no bug, nobody is offered what they may not do, and nothing is said of words that were not written', () => {
    expect(kept({ result: 'pass' })).not.toContain('data-execution-kept-bug')
    expect(kept({ onLogBug: undefined })).not.toContain('data-execution-kept-bug')
    const nothing = kept({ comment: ' ', hasEnded: false })
    expect(nothing).not.toContain('data-execution-kept-words')
    expect(textOf(nothing)).toContain(en('specs.tests.execution.notRecorded.notYours'))
    expect(textOf(nothing)).not.toContain(en('specs.tests.execution.notRecorded.still'))
  })

  test('the words of a bug that was to be filed are among them, the same words once', () => {
    expect(wordsOf({ comment: 'Broke', bug: { title: 'Total is wrong', description: 'Broke' } })).toBe('Broke\n\nTotal is wrong')
    expect(wordsOf({ comment: 'Broke', bug: { title: '', description: 'Broke at step 3' } })).toBe('Broke\n\nBroke at step 3')
  })
})
