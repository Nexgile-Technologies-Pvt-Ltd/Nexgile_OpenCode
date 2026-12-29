/**
 * A test run's page, `/o/:orgSlug/specs/:projectKey/tests/runs/:runId` (TST-3.3).
 *
 * - The header: the run's name, status, environment, owner, how far it is (tested of all and each result's count), and
 *   its actions: **Start run** (Draft), **End run** (In progress; the run's owner or a project admin, after a
 *   confirmation that shows the counts: the results are locked after), **Edit run** (name, environment, owner, more
 *   cases; not once Completed), **Export CSV** (every execution, whatever the table shows) and **Delete run** (project
 *   admins, after a confirmation). On a narrow screen they are in the "…" menu.
 * - The executions: search (title or `TC-12`), filters by result and tester (me, no one or a member), grouping by result
 *   or tester; they live in the address. The run's owner and project admins tick executions and give them to a tester
 *   (one request, all or nothing).
 * - The execution panel (`ExecutionPanel`) opens at `?execution=<id>` in place of the table (Back closes it), records a
 *   result and moves to the tester's next Untested execution.
 * - Bugs (TST-5.2): **+ Bug** in the header files a bug found in the run, and the **Bugs** view (`?view=bugs`, with its
 *   search and filters by status, assignee and reporter in the address) lists the run's bugs in place of the executions.
 * - Run with agent (TST-4.3, kill switch `specs.tests_agent`): **Run with agent** in the header for people who may write
 *   tests (turned off with its reason while the run is not In progress, has no name, or the agent runs cases of the
 *   project), its dialog (`RunWithAgent.tsx`), and the agent's progress in the header with **Stop**, read again every
 *   few seconds while it runs. Its results are marked **Agent** in the table and the execution panel.
 * - RUL-8 (kill switch `specs.rule_tests`): the system the run tests in the header, and **Run with a script** for people
 *   who may write tests while the run is not Completed (`ScriptRunDialog.tsx`).
 *
 * Names are plain text. The run and its table are read again after each change and when the project's event stream says
 * something changed.
 */
import { serverNow } from '../../server-clock'
import { AtFoot, ChosenBar, CLEAR_OF_FOOT, LetGoButton, RefusedAtFoot, SaidAtFoot } from '../components/AtFoot'
import { FilterFold } from '../components/FilterFold'
import type { OwnInBar } from '../components/FrameBar'
import { LineSearch, ListSearch } from '../components/ListSearch'
import { SPECS_FILTER_SELECT as SELECT } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, Bot, Bug, CircleCheck, CirclePlay, Download, Pencil, SquareTerminal, Trash2, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { TEST_EXECUTION_GROUPS, TEST_RESULTS, type PlatformClient, type SkippedTestCase, type SpecProjectDetail, type TestAgentRunAnswer, type TestExecutionGroupCount, type TestExecutionListQuery, type TestExecutionSummary, type TestResult, type TestRunAnswer } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, onEveryMove } from '../../shell/router'
import { FoundSaid } from '../components/FoundSaid'
import { ShellLink, SkeletonRows } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useFlag } from '../../shell/flags'
import { useNow } from '../../shell/use-now'
import { useNewScreens } from '../hooks/useNewScreens'
import { useHeldRights } from '../hooks/use-own-rights'
import { useProjectEvents } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { testBugPath, testRunPath, testRunsPath } from '../paths'
import { AGENT_RUN_POLL_MS, AGENT_RUN_SETTLE_MS, agentButtonState, agentRunLive, agentRunProblem, flashThatStands, type AgentButtonState, type AgentRead, type AgentRunProblem } from './agent-run'
import { BugsSection, NewBugDialog, useBugList } from './bug-parts'
import { bugFiltersOf, bugFiltersSearch, bugNumberOf, NO_BUG_FILTERS, type BugFilters } from './bugs-model'
import { testsProblem, type TestsProblem } from './errors'
import { EditTestRunDialog } from './EditTestRunDialog'
import { ExecutionPanel, type Recorded } from './ExecutionPanel'
import { roleThatCounts, seesLess } from '../permissions'
import { useProjectMembers } from '../project-people'
import { spreadsheetQuery } from '../spreadsheet'
import { oneName } from '../variants/model'
import { useProjectVariants } from '../variants/project-variants'
import { readAsLong, testsRights, type TestsRights } from './model'
import { useAgain } from './use-again'
import { AgentMark, ResultBadge, RunCounts, RunStatusBadge, TestsNav, TestsProblemNotice } from './parts'
import {
  completion,
  countedResults,
  executionFiltersOf,
  executionListQuery,
  EXECUTION_GROUP_KEYS,
  exportFileName,
  groupExecutions,
  hasExecutionFilters,
  NO_EXECUTION_FILTERS,
  openExecutionOf,
  RESULT_KEYS,
  RUN_STATUS_KEYS,
  runPageSearch,
  type ExecutionFilters,
} from './runs-model'
import { AgentRunPanel, RunWithAgentDialog } from './RunWithAgent'
import { SystemTag } from './run-system'
import { ScriptRunDialog } from './ScriptRunDialog'
import { WRITER_ROLES } from './TestCasesPage'
import { takeJustCreated } from './TestRunsPage'

/** What the run's page calls: reads and changes, and the CSV export (a file). */
export type RunsClient = Pick<PlatformClient, 'call' | 'download'>

const SEARCH_SETTLE_MS = 300

type People = readonly { userId: string; displayName: string | null }[]

export type RunAction = 'start' | 'end' | 'edit' | 'export' | 'delete'

/** The run's actions the person may take now. */
export function runActions(answer: Pick<TestRunAnswer, 'run' | 'mayManage'>, rights: TestsRights): RunAction[] {
  const { status } = answer.run
  return [
    ...(status === 'draft' && rights.write ? (['start'] as const) : []),
    ...(status === 'in_progress' && answer.mayManage && rights.write ? (['end'] as const) : []),
    ...(status !== 'completed' && rights.write ? (['edit'] as const) : []),
    'export' as const,
    ...(rights.manage ? (['delete'] as const) : []),
  ]
}

const ACTION_KEYS: Readonly<Record<RunAction, string>> = {
  start: 'specs.tests.run.start',
  end: 'specs.tests.run.end',
  edit: 'specs.tests.run.edit',
  export: 'specs.tests.run.export',
  delete: 'specs.tests.run.delete',
}

/** An action's words while it runs (Start and Export run here; the others open a dialog). */
const BUSY_KEYS: Readonly<Record<RunAction, string>> = {
  start: 'specs.tests.run.startBusy',
  end: 'specs.tests.run.endBusy',
  edit: 'specs.tests.run.edit',
  export: 'specs.tests.run.exportBusy',
  delete: 'specs.tests.run.deleteBusy',
}

const NO_AGENT_BUTTON: AgentButtonState = { show: false, disabledKey: null }

/** The actions as buttons (wide screens) and in the "…" menu (narrow ones). */
function RunActionsBar({ actions, busy, onAction }: { actions: readonly RunAction[]; busy: RunAction | null; onAction(action: RunAction): void }) {
  const { t } = useTranslation()
  const menu = useRef<HTMLDetailsElement>(null)
  const button = (a: RunAction, where: 'bar' | 'menu') => {
    const Button = a === 'end' || a === 'start' ? PrimaryButton : a === 'delete' ? DangerButton : SecondaryButton
    const label = busy === a ? t(BUSY_KEYS[a]) : t(ACTION_KEYS[a])
    return (
      <Button
        key={a}
        className={where === 'menu' ? 'w-full justify-start' : ''}
        disabled={busy !== null}
        onClick={() => {
          if (menu.current) menu.current.open = false
          onAction(a)
        }}
        {...{ [where === 'bar' ? 'data-run-action' : 'data-run-menu-action']: a }}
      >
        {label}
      </Button>
    )
  }
  return (
    <>
      <div className="hidden flex-wrap gap-2 md:flex" role="group" aria-label={t('specs.tests.run.actions')} data-run-actions="">
        {actions.map((a) => button(a, 'bar'))}
      </div>
      <details ref={menu} className="relative md:hidden" data-run-menu="">
        <summary className="inline-flex h-8 cursor-pointer list-none items-center justify-center rounded-md pointer-coarse:min-w-11 border border-border px-3 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.tests.run.more')}>
          <span aria-hidden="true">…</span>
        </summary>
        <div className="absolute right-0 z-20 mt-1 flex min-w-44 flex-col gap-1 rounded-md border border-border bg-background p-1 shadow-modal-small">{actions.map((a) => button(a, 'menu'))}</div>
      </details>
    </>
  )
}

export type RunView = 'executions' | 'bugs'

/** The view of a run page's address (`?view=bugs`). */
export function runViewOf(search: string): RunView {
  return new URLSearchParams(search).get('view') === 'bugs' ? 'bugs' : 'executions'
}

/** **Executions** and **Bugs**, as two buttons of which one is pressed. */
function ViewSwitch({ view, onView }: { view: RunView; onView(view: RunView): void }) {
  const { t } = useTranslation()
  const views: Array<{ id: RunView; label: string }> = [
    { id: 'executions', label: t('specs.tests.run.viewExecutions') },
    { id: 'bugs', label: t('specs.tests.run.viewBugs') },
  ]
  return (
    <div role="group" aria-label={t('specs.tests.run.viewLabel')} className="flex gap-1" data-run-views="">
      {views.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={view === v.id}
          onClick={() => view !== v.id && onView(v.id)}
          className={`rounded-md px-3 py-1 text-label-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${view === v.id ? 'bg-foreground/[0.06] font-medium text-foreground' : 'text-foreground/70 hover:bg-foreground/[0.04] hover:text-foreground'}`}
          data-run-view={v.id}
        >
          {v.label}
        </button>
      ))}
    </div>
  )
}

export interface ExecutionsList {
  status: 'loading' | 'ready' | 'error'
  items: readonly TestExecutionSummary[]
  next: string | null
  total: number
  groups: readonly TestExecutionGroupCount[]
  mayManage: boolean
  problem: TestsProblem | null
  more: boolean
}

export interface TestRunViewProps {
  orgSlug: string
  projectKey: string
  answer: TestRunAnswer
  /** SCP-10: the variants of the project, for the name of the one the run is for. */
  variants?: ProjectVariants
  people: People
  filters: ExecutionFilters
  list: ExecutionsList
  selected: ReadonlySet<string>
  collapsed: ReadonlySet<string>
  now: number
  busy: RunAction | null
  /** Notices above the table (created, ended, assigned, a result saved). */
  notice?: ReactNode
  problem?: TestsProblem | null
  assignBusy?: boolean
  /** The execution panel, in place of the table. */
  panel?: ReactNode
  /** What the page shows below the header: the executions, or the run's bugs (TST-5.2). */
  view?: RunView
  /** The run's Bugs view. */
  bugs?: ReactNode
  onView?(view: RunView): void
  /** **+ Bug**, for people who may write tests. */
  onNewBug?(): void
  /** **Run with agent** (TST-4.3): whether it shows, and why it is turned off. */
  agentButton?: AgentButtonState
  onAgent?(): void
  /** **Run with a script** (RUL-8), for people who may write tests while the run is open. */
  onScript?(): void
  /** The agent's progress in the header, with **Stop** (TST-4.3). */
  agentPanel?: ReactNode
  onAction(action: RunAction): void
  onFilters(next: ExecutionFilters): void
  onOpen(executionId: string): void
  onMore(): void
  onRetry(): void
  onToggle(ids: readonly string[], on: boolean): void
  onToggleAll(on: boolean): void
  onFold(group: string, folded: boolean): void
  onAssign(testerId: string | null): void
  /** So many were given to somebody just now. */
  assigned?: number | null
  /** What that came to was read, or the next one begins. */
  onAssignedRead(): void
}

/**
 * **Run with agent**: turned off with its reason as the button's tooltip and description (it stays focusable, so the
 * reason is read out and shown on hover alike).
 */
function RunWithAgentButton({ state, onOpen }: { state: AgentButtonState; onOpen(): void }) {
  const { t } = useTranslation()
  const id = useId()
  if (!state.show) return null
  const why = state.disabledKey ? t(state.disabledKey) : null
  return (
    <>
      <SecondaryButton
        aria-disabled={why ? true : undefined}
        aria-describedby={why ? `${id}-why` : undefined}
        title={why ?? undefined}
        className={why ? 'cursor-not-allowed opacity-60 hover:bg-background' : ''}
        onClick={() => {
          if (!why) onOpen()
        }}
        data-run-agent={why ? 'off' : 'on'}
        data-run-agent-why={state.disabledKey ?? ''}
      >
        {t('specs.tests.agent.open')}
      </SecondaryButton>
      {why && <span id={`${id}-why`} className="sr-only">{why}</span>}
    </>
  )
}

/** `before` and `after`: what else stands in the line of the search on the new screens. */
function ExecutionFiltersBar({ filters, people, onFilters, before, after }: Pick<TestRunViewProps, 'filters' | 'people' | 'onFilters'> & { before?: ReactNode; after?: ReactNode }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const fields = (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-result`} className="text-label-sm font-medium">{t('specs.tests.execution.result')}</label>
        <select id={`${id}-result`} className={SELECT} value={filters.result ?? ''} onChange={(event) => onFilters({ ...filters, result: (event.target.value || null) as TestResult | null })} data-run-filter="result">
          <option value="">{t('specs.tests.filters.any')}</option>
          {TEST_RESULTS.map((r) => <option key={r} value={r}>{t(RESULT_KEYS[r])}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-tester`} className="text-label-sm font-medium">{t('specs.tests.execution.tester')}</label>
        <select id={`${id}-tester`} className={SELECT} value={filters.tester ?? ''} onChange={(event) => onFilters({ ...filters, tester: event.target.value || null })} data-run-filter="tester">
          <option value="">{t('specs.tests.filters.any')}</option>
          <option value="me">{t('specs.tests.filters.me')}</option>
          <option value="none">{t('specs.tests.run.noTester')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
          {filters.tester && filters.tester !== 'me' && filters.tester !== 'none' && !people.some((p) => p.userId === filters.tester) && <option value={filters.tester}>{t('specs.tests.assignee.former')}</option>}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-group`} className="text-label-sm font-medium">{t('specs.tests.filters.groupBy')}</label>
        <select id={`${id}-group`} className={SELECT} value={filters.group} onChange={(event) => onFilters({ ...filters, group: event.target.value as ExecutionFilters['group'] })} data-run-filter="group">
          {TEST_EXECUTION_GROUPS.map((g) => <option key={g} value={g}>{t(EXECUTION_GROUP_KEYS[g])}</option>)}
        </select>
      </div>
    </>
  )
  if (newScreens) return (
    <div className="min-w-0" role="search" aria-label={t('specs.tests.run.filtersLabel')} data-run-filters="">
      <FilterFold
        count={[filters.result, filters.tester].filter(Boolean).length}
        onClear={() => onFilters({ ...filters, result: null, tester: null })}
        fields={fields}
        after={after}
      >
        {before}
        <LineSearch label={t('specs.tests.filters.search')} id={`${id}-q`} value={filters.q} maxLength={200} placeholder={t('specs.tests.filters.searchHint')} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-run-search="" />
      </FilterFold>
    </div>
  )
  return (
    <div className="spec-list-filters" role="search" aria-label={t('specs.tests.run.filtersLabel')} data-run-filters="">
      <div className="flex min-w-[min(12rem,100%)] flex-1 flex-col gap-1">
        <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{t('specs.tests.filters.search')}</label>
        <ListSearch id={`${id}-q`} value={filters.q} maxLength={200} placeholder={t('specs.tests.filters.searchHint')} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-run-search="" />
      </div>
      {fields}
      {hasExecutionFilters(filters) && <SecondaryButton onClick={() => onFilters({ ...NO_EXECUTION_FILTERS, group: filters.group })} data-run-clear="">{t('specs.tests.filters.clear')}</SecondaryButton>}
    </div>
  )
}

function AssignBar({ count, people, busy, onAssign, onClear }: { count: number; people: People; busy: boolean; onAssign(testerId: string | null): void; onClear(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [tester, setTester] = useState('')
  return (
    <ChosenBar
      label={t('specs.tests.run.assignLabel')}
      title={<p className="basis-full text-label-sm font-medium" aria-live="polite" data-run-selected={count}>{t('specs.tests.run.selected', { count })}</p>}
      className="flex flex-wrap items-end gap-3" data-run-assign=""
    >
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-tester`} className="text-label-sm font-medium">{t('specs.tests.run.giveTo')}</label>
        <select id={`${id}-tester`} className={SELECT} value={tester} disabled={busy} onChange={(event) => setTester(event.target.value)} data-run-assign-tester="">
          <option value="">{t('specs.tests.run.giveToChoose')}</option>
          <option value="none">{t('specs.tests.run.noTester')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
        </select>
      </div>
      <PrimaryButton
        disabled={busy || !tester}
        onClick={() => {
          onAssign(tester === 'none' ? null : tester)
          setTester('')
        }}
        data-run-assign-apply=""
      >
        {busy ? t('specs.tests.run.assigning') : t('specs.tests.run.assign')}
      </PrimaryButton>
      <LetGoButton onClear={onClear} disabled={busy} backTo="[data-run-tick-all]" />
    </ChosenBar>
  )
}

function ExecutionRows({ selectAll, items, tick, selected, now, onToggle, onOpen }: { /** The box for all of them, in the head of its column. */ selectAll?: ReactNode; items: readonly TestExecutionSummary[]; tick: boolean; selected: ReadonlySet<string>; now: number; onToggle(ids: readonly string[], on: boolean): void; onOpen(id: string): void }) {
  const { t, i18n } = useTranslation()
  // on a phone each execution is a card: a table that scrolls sideways hid the results
  const isCard = useNewScreens()
  return (
    <div className={`overflow-x-auto ${selected.size > 0 ? CLEAR_OF_FOOT : ''}`}>
      <table className={`spec-list-table w-full border-collapse text-left text-label-sm ${isCard ? 'spec-records md:min-w-[32rem]' : 'min-w-[32rem]'}`} data-run-table="">
        <caption className="sr-only">{t('specs.tests.run.caption')}</caption>
        <thead>
          <tr className="border-b border-border text-foreground/70">
            {tick && <th scope="col" className="w-8 py-2 pr-2">{selectAll || <span className="sr-only">{t('specs.tests.bulk.tickColumn')}</span>}</th>}
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.key')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.title')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.execution.tester')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.execution.result')}</th>
            <th scope="col" className="py-2 font-medium">{t('specs.tests.execution.finished')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((e) => (
            <tr key={e.id} className="border-b border-border align-top" data-execution-row={e.caseKey} data-execution-row-result={e.result}>
              {tick && (
                <td className="py-2 pr-2 pointer-coarse:ps-3.5 pointer-coarse:pe-4">
                  <input type="checkbox" className="size-4" checked={selected.has(e.id)} aria-label={t('specs.tests.bulk.tick', { key: e.caseKey })} onChange={(event) => onToggle([e.id], event.target.checked)} data-execution-tick={e.caseKey} />
                </td>
              )}
              <td className="whitespace-nowrap py-2 pr-3 font-mono">{e.caseKey}</td>
              <td className="spec-record-title max-w-md py-2 pr-3">
                <button type="button" className="wrap-anywhere text-left underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => onOpen(e.id)} data-execution-open={e.caseKey}>
                  <span {...nameProps(e.caseTitle, 300)} />
                </button>
                {(e.caseChanged || e.caseDeleted) && (
                  <span className="ml-2 rounded bg-foreground/[0.06] px-1 text-foreground/70" data-execution-row-changed="">{e.caseDeleted ? t('specs.tests.run.caseDeletedShort') : t('specs.tests.run.caseChangedShort')}</span>
                )}
              </td>
              <td data-field={t('specs.tests.execution.tester')} className="py-2 pr-3">{e.tester ? <span className="break-words" {...nameProps(e.tester.name ?? t('specs.tests.assignee.former'), 120)} /> : <span className="text-foreground/65">{t('specs.tests.run.noTester')}</span>}</td>
              <td data-field={t('specs.tests.execution.result')} className="py-2 pr-3">
                <span className="flex flex-wrap items-center gap-1.5">
                  <ResultBadge result={e.result} />
                  {e.result !== 'untested' && e.recordedSource === 'agent' && <AgentMark />}
                </span>
              </td>
              <td data-field={e.finishedAt ? t('specs.tests.execution.finished') : undefined} className="whitespace-nowrap py-2" title={e.finishedAt ?? undefined}>{e.finishedAt ? relativeTime(e.finishedAt, now, i18n.language) ?? '' : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function TestRunView(props: TestRunViewProps) {
  const { t, i18n } = useTranslation()
  const newScreens = useNewScreens()
  const { answer, list, filters, people, selected, collapsed } = props
  const run = answer.run
  const rights = testsRights(useHeldRights(answer.allowed))
  const locale = i18n.language || 'en'
  const tick = list.mayManage && run.status !== 'completed'
  const isChoosing = tick && selected.size > 0
  const assigned = props.assigned ?? null
  const groups = useMemo(() => groupExecutions(list.items, filters.group, list.groups), [list.items, filters.group, list.groups])
  const allTicked = list.items.length > 0 && list.items.every((e) => selected.has(e.id))
  const names = new Map(people.map((p) => [p.userId, p.displayName]))
  const groupName = (value: string | null): string => {
    if (filters.group === 'result') return value ? t(RESULT_KEYS[value as TestResult]) : ''
    return value ? names.get(value) ?? list.items.find((e) => e.tester?.id === value)?.tester?.name ?? t('specs.tests.assignee.former') : t('specs.tests.run.noTester')
  }
  const details = (
    <dl className="grid min-w-0 grid-cols-[7rem_1fr] gap-x-3 gap-y-1 text-label-sm max-sm:grid-cols-1">
      <dt className="font-medium text-foreground/70">{t('specs.tests.field.status')}</dt>
      <dd><RunStatusBadge status={run.status} /></dd>
      {run.system && (
        <>
          <dt className="font-medium text-foreground/70">{t('specs.tests.system.label')}</dt>
          <dd><SystemTag system={run.system} name={run.systemName} /></dd>
        </>
      )}
      {run.environment && (
        <>
          <dt className="font-medium text-foreground/70">{t('specs.tests.run.environment')}</dt>
          <dd className="break-words" data-run-environment=""><span {...nameProps(run.environment, 200)} /></dd>
        </>
      )}
      {run.variant.length > 0 && (
        <>
          <dt className="font-medium text-foreground/70">{t('specs.variants.tests.run')}</dt>
          <dd className="break-words" dir="auto" data-run-variant={run.variant.join(',')}>{oneName(run.variant, props.variants ?? [])}</dd>
        </>
      )}
      <dt className="font-medium text-foreground/70">{t('specs.tests.run.owner')}</dt>
      <dd data-run-owner="">{run.owner ? <span {...nameProps(run.owner.name ?? t('specs.tests.assignee.former'), 120)} /> : t('specs.tests.run.noOwner')}</dd>
      <dt className="font-medium text-foreground/70">{t('specs.tests.run.made')}</dt>
      <dd>{t('specs.tests.run.madeBy', { name: run.createdBy?.name ?? t('specs.tests.assignee.former'), when: relativeTime(run.createdAt, props.now, locale) ?? '' })}</dd>
      {run.completedAt && (
        <>
          <dt className="font-medium text-foreground/70">{t('specs.tests.run.ended')}</dt>
          <dd data-run-ended="">{t('specs.tests.run.madeBy', { name: run.completedBy?.name ?? t('specs.tests.assignee.former'), when: relativeTime(run.completedAt, props.now, locale) ?? '' })}</dd>
        </>
      )}
    </dl>
  )
  const views = !props.panel && props.onView && <ViewSwitch view={props.view ?? 'executions'} onView={props.onView} />
  const total = <p className="text-label-sm text-foreground/70" data-run-total={list.total}>{t('specs.tests.run.total', { count: list.total })}</p>
  const isInHead = newScreens && filters.group === 'none'
  const tickAll = tick && (
    <label className="inline-flex items-center gap-2 text-label-sm">
      <input type="checkbox" className="size-4" checked={allTicked} onChange={(event) => props.onToggleAll(event.target.checked)} data-run-tick-all="" />
      {/* on a phone the box stands alone above the cards */}
      <span className={isInHead ? 'md:sr-only' : undefined}>{t('specs.tests.bulk.all')}</span>
    </label>
  )
  const notices = (
    <div aria-live="polite" className={newScreens ? 'empty:hidden' : undefined} data-run-notice="">
      {props.notice}
      {props.problem && !isChoosing && <TestsProblemNotice problem={props.problem} />}
    </div>
  )
  const executions = (
    <>
      <ExecutionFiltersBar
        filters={filters}
        people={people}
        onFilters={props.onFilters}
        before={views}
        after={list.items.length > 0 && <div className="ms-auto flex flex-wrap items-center gap-3">{!isInHead && tickAll}{total}</div>}
      />
      <AtFoot>
        <SaidAtFoot takesFocus onDismiss={props.onAssignedRead} {...(assigned === null ? {} : { 'data-run-assigned': assigned })}>
          {assigned !== null && t('specs.tests.run.assigned', { count: assigned })}
        </SaidAtFoot>
        {isChoosing && props.problem && <RefusedAtFoot onDismiss={props.onAssignedRead}><TestsProblemNotice problem={props.problem} /></RefusedAtFoot>}
        {isChoosing && <AssignBar count={selected.size} people={people} busy={Boolean(props.assignBusy)} onAssign={props.onAssign} onClear={() => props.onToggleAll(false)} />}
      </AtFoot>
      <FoundSaid isFiltered={hasExecutionFilters(filters)} words={list.status !== 'ready' ? null : list.items.length > 0 ? t('specs.tests.run.total', { count: list.total }) : t('specs.tests.run.noMatch')} />
      {list.status === 'loading' && list.items.length === 0 ? (
        <SkeletonRows rows={4} label={t('specs.tests.run.loading')} />
      ) : list.status === 'error' && list.items.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <TestsProblemNotice problem={list.problem} stays />
          <SecondaryButton onClick={props.onRetry} data-run-retry="">{t('specs.project.retry')}</SecondaryButton>
        </div>
      ) : list.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-6 text-center text-label-sm text-foreground/70" data-run-empty="">
          {hasExecutionFilters(filters) ? t('specs.tests.run.noMatch') : run.counts.total === 0 && rights.write && run.status !== 'completed' ? t('specs.tests.run.emptyWriter') : t('specs.tests.run.empty')}
        </p>
      ) : (
        <>
          {!newScreens && (
            <div className="flex flex-wrap items-center gap-3">
              {total}
              {tickAll}
            </div>
          )}
          {filters.group !== 'none' ? (
            groups.map((g) => {
              const key = g.value ?? 'none'
              const folded = collapsed.has(key)
              const bodyId = `run-group-${filters.group}-${key}`
              return (
                <section key={key} className="flex flex-col gap-2" data-run-group={key} aria-labelledby={`${bodyId}-h`}>
                  <h2 id={`${bodyId}-h`} className="text-label font-semibold">
                    <button type="button" className="inline-flex max-w-full items-center gap-2 rounded px-1 text-left hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-expanded={!folded} aria-controls={bodyId} onClick={() => props.onFold(key, !folded)} data-run-group-toggle={key}>
                      <span aria-hidden="true">{folded ? '▸' : '▾'}</span>
                      <span className="min-w-0 break-words" {...nameProps(groupName(g.value), 120)} />
                      <span className="rounded-full bg-foreground/[0.06] px-2 text-label-sm font-normal tabular-nums" data-run-group-count={g.count}>{g.count}</span>
                    </button>
                  </h2>
                  <div id={bodyId} hidden={folded}>
                    {g.items.length > 0 ? (
                      <ExecutionRows items={g.items} tick={tick} selected={selected} now={props.now} onToggle={props.onToggle} onOpen={props.onOpen} />
                    ) : (
                      <p className="text-label-sm text-foreground/70">{t('specs.tests.list.groupNotLoaded')}</p>
                    )}
                  </div>
                </section>
              )
            })
          ) : (
            <ExecutionRows selectAll={isInHead && tickAll} items={list.items} tick={tick} selected={selected} now={props.now} onToggle={props.onToggle} onOpen={props.onOpen} />
          )}
        </>
      )}
      {list.status === 'error' && list.items.length > 0 && <TestsProblemNotice problem={list.problem} />}
      {list.next && (
        <SecondaryButton onClick={props.onMore} disabled={list.more} className="self-start" data-run-more="">
          {list.more ? t('specs.tests.list.loadingMore') : t('specs.tests.list.more')}
        </SecondaryButton>
      )}
    </>
  )
  if (newScreens) return (
    <div className="flex min-w-0 flex-col gap-3.5" data-test-run={run.id} data-run-version={run.version}>
      {notices}
      {/* the agent at work, with its Stop */}
      {props.agentPanel}
      {props.panel ?? (
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-5 xl:grid-cols-[minmax(0,1fr)_16rem]">
          <div className="flex min-w-0 flex-col gap-3.5">{props.view === 'bugs' ? props.bugs : executions}</div>
          <section aria-label={t('specs.tests.run.summary')} className="flex min-w-0 flex-col gap-3 border-border max-xl:border-t max-xl:pt-3.5 xl:border-s xl:ps-5" data-run-header="">
            <RunCounts counts={run.counts} />
            {details}
          </section>
        </div>
      )}
    </div>
  )
  return (
    <div className="flex flex-col gap-4" data-test-run={run.id} data-run-version={run.version}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <TestsNav orgSlug={props.orgSlug} projectKey={props.projectKey} current="runs" />
        <ShellLink href={testRunsPath(props.orgSlug, props.projectKey)} className="text-label-sm text-foreground/70 hover:text-accent" data-run-back="">{t('specs.tests.run.back')}</ShellLink>
      </div>
      <section aria-label={t('specs.tests.run.summary')} className="flex flex-col gap-3 rounded-md border border-border p-3" data-run-header="">
        <div className="flex flex-wrap items-start justify-between gap-2">
          {details}
          <div className="flex flex-wrap items-start gap-2">
            {props.agentButton && props.onAgent && <RunWithAgentButton state={props.agentButton} onOpen={props.onAgent} />}
            {props.onScript && rights.write && run.status !== 'completed' && <SecondaryButton onClick={props.onScript} data-run-script="">{t('specs.tests.script.open')}</SecondaryButton>}
            {props.onNewBug && rights.write && <SecondaryButton onClick={props.onNewBug} data-run-new-bug="">{t('specs.tests.bugs.new.open')}</SecondaryButton>}
            <RunActionsBar actions={runActions(answer, rights)} busy={props.busy} onAction={props.onAction} />
          </div>
        </div>
        <RunCounts counts={run.counts} />
        {props.agentPanel}
      </section>
      {notices}
      {views}
      {props.panel ?? (props.view === 'bugs' ? props.bugs : executions)}
    </div>
  )
}

/** The counts as a sentence for the End run confirmation ("3 Pass, 1 Fail and 1 Untested of 5"). */
export function countsSentence(counts: TestRunAnswer['run']['counts'], word: (result: TestResult) => string): string {
  return countedResults(counts).map(({ result, count }) => `${count} ${word(result)}`).join(', ')
}

const EMPTY_LIST: ExecutionsList = { status: 'loading', items: [], next: null, total: 0, groups: [], mayManage: false, problem: null, more: false }

function readSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

type Flash =
  | { kind: 'created'; skipped: SkippedTestCase[] }
  | { kind: 'recorded'; recorded: Recorded; nextKey: string | null }
  | { kind: 'ended' }
  | { kind: 'assigned'; count: number }
  | { kind: 'saved'; added: number; skipped: SkippedTestCase[] }
  | { kind: 'started' }
  | { kind: 'bugFiled'; key: string }
  | { kind: 'agentStarted'; count: number }

/** "Filed BUG-3." with a link to the bug's page. */
function FiledBug({ orgSlug, projectKey, bugKey }: { orgSlug: string; projectKey: string; bugKey: string }) {
  const { t } = useTranslation()
  const number = bugNumberOf(bugKey)
  return (
    <span data-run-bug-filed={bugKey}>
      {t('specs.tests.bugs.filedNotice', { key: bugKey })}{' '}
      {number && <ShellLink href={testBugPath(orgSlug, projectKey, number)} className="underline underline-offset-2">{t('specs.tests.bugs.openBug', { key: bugKey })}</ShellLink>}
    </span>
  )
}

/** The cases that a run left out: those that are not Active any more, and those that are not for its variant (SCP-10). */
function SkippedCases({ skipped }: { skipped: readonly SkippedTestCase[] }) {
  const { t } = useTranslation()
  const other = skipped.filter((s) => s.reason === 'other_variant')
  const inactive = skipped.filter((s) => s.reason !== 'other_variant')
  const said = (key: string, cases: readonly SkippedTestCase[]) => cases.length > 0 && <> {t(key, { count: cases.length, keys: cases.map((s) => s.key ?? '—').join(', ') })}</>
  return (
    <>
      {said('specs.tests.run.skipped', inactive)}
      {said('specs.variants.tests.skipped', other)}
    </>
  )
}

function FlashNotice({ flash, orgSlug, projectKey }: { flash: Flash | null; orgSlug: string; projectKey: string }) {
  const { t } = useTranslation()
  if (!flash) return null
  if (flash.kind === 'bugFiled') return <Notice tone="info"><FiledBug orgSlug={orgSlug} projectKey={projectKey} bugKey={flash.key} /></Notice>
  if (flash.kind === 'created') {
    return (
      <Notice tone="info">
        <span data-run-created={flash.skipped.length}>
          {t('specs.tests.run.created')}
          <SkippedCases skipped={flash.skipped} />
        </span>
      </Notice>
    )
  }
  if (flash.kind === 'recorded') {
    const r = flash.recorded
    return (
      <Notice tone="info">
        <span data-run-recorded={r.key}>
          {t('specs.tests.execution.saved', { key: r.key, result: t(RESULT_KEYS[r.result]) })}{' '}
          {flash.nextKey ? t('specs.tests.execution.next', { key: flash.nextKey }) : r.testerName ? t('specs.tests.execution.noneLeftFor', { name: r.testerName }) : t('specs.tests.execution.noneLeft')}
          {r.bug && <> <FiledBug orgSlug={orgSlug} projectKey={projectKey} bugKey={r.bug.key} /></>}
        </span>
      </Notice>
    )
  }
  if (flash.kind === 'ended') return <Notice tone="info"><span data-run-ended-notice="">{t('specs.tests.run.endedNotice')}</span></Notice>
  if (flash.kind === 'agentStarted') return <Notice tone="info"><span data-run-agent-started={flash.count}>{t('specs.tests.agent.startedNotice', { count: flash.count })}</span></Notice>
  if (flash.kind === 'started') return <Notice tone="info"><span data-run-started-notice="">{t('specs.tests.run.startedNotice')}</span></Notice>
  // said at the foot of the list, where it was pressed
  if (flash.kind === 'assigned') return null
  return (
    <Notice tone="info">
      <span data-run-saved={flash.added}>
        {flash.added > 0 ? t('specs.tests.run.added', { count: flash.added }) : t('specs.tests.run.savedDetails')}
        <SkippedCases skipped={flash.skipped} />
      </span>
    </Notice>
  )
}

function RunController({ org, project, runId, client }: { org: CurrentOrg; project: SpecProjectDetail; runId: string; client: RunsClient }) {
  const { t } = useTranslation()
  const [answer, setAnswer] = useState<TestRunAnswer | null>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'notFound' | 'error'>('loading')
  const [loadProblem, setLoadProblem] = useState<TestsProblem | null>(null)
  const [view, setView] = useState<RunView>(() => runViewOf(readSearch()))
  const [filters, setFilters] = useState<ExecutionFilters>(() => (runViewOf(readSearch()) === 'bugs' ? NO_EXECUTION_FILTERS : executionFiltersOf(readSearch())))
  const [bugFilters, setBugFilters] = useState<BugFilters>(() => (runViewOf(readSearch()) === 'bugs' ? bugFiltersOf(readSearch()) : NO_BUG_FILTERS))
  // how often the run was read: the open execution is read again with it
  const [readings, setReadings] = useState(0)
  const [open, setOpen] = useState<string | null>(() => (runViewOf(readSearch()) === 'bugs' ? null : openExecutionOf(readSearch())))
  const [filingBug, setFilingBug] = useState(false)
  const [list, setList] = useState<ExecutionsList>(EMPTY_LIST)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState<RunAction | null>(null)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const [flash, setFlash] = useState<Flash | null>(() => {
    const skipped = takeJustCreated(runId)
    return skipped ? { kind: 'created', skipped } : null
  })
  const [dialog, setDialog] = useState<'edit' | 'end' | 'delete' | null>(null)
  const [assignBusy, setAssignBusy] = useState(false)
  const [now, setNow] = useNow()
  const read = useRef(0)
  const alive = useRef(true)
  // Run with agent (TST-4.3): the run's latest agent run, read again every few seconds while it runs
  // (not for a guest: it works on a machine of the organisation)
  const agentOn = useFlag('specs.tests_agent', org.orgId) && !seesLess(project)
  const [agent, setAgent] = useState<AgentRead>('loading')
  const [agentDialog, setAgentDialog] = useState(false)
  // Run with a script (RUL-8)
  const scriptOn = useFlag('specs.rule_tests', org.orgId)
  const [scriptDialog, setScriptDialog] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [agentProblem, setAgentProblem] = useState<AgentRunProblem | null>(null)
  const agentReads = useRef(0)
  const members = useProjectMembers(client, org.orgId, project.id)
  const variants = useProjectVariants(org.orgId, seesLess(project) ? null : project.id, client)
  const people = useMemo(() => members.filter((m) => WRITER_ROLES.includes(roleThatCounts(m))).map((m) => ({ userId: m.userId, displayName: m.displayName })), [members])
  const everyone = useMemo(() => members.map((m) => ({ userId: m.userId, displayName: m.displayName })), [members])
  const bugs = useBugList({ client, orgId: org.orgId, projectId: project.id, filters: bugFilters, scope: { run: runId }, enabled: view === 'bugs' })
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const loadRun = useCallback(async () => {
    try {
      const next = await client.call('specs.testRuns.get', { params: { orgId: org.orgId, runId } })
      if (!alive.current) return null
      // a run of another project of the organisation is not this page's
      if (next.run.projectId !== project.id) {
        setStatus('notFound')
        return null
      }
      setAnswer(next)
      setStatus('ready')
      setNow(serverNow())
      return next
    } catch (error) {
      if (!alive.current) return null
      const p = testsProblem(error)
      if (p.gone) setStatus('notFound')
      else {
        setLoadProblem(p)
        setStatus((s) => (s === 'ready' ? s : 'error'))
      }
      return null
    }
  }, [client, org.orgId, project.id, runId, setNow])

  const loadList = useCallback(
    async (f: ExecutionFilters, shown: () => number = () => 0) => {
      const n = ++read.current
      setList((current) => ({ ...current, status: 'loading', problem: null }))
      try {
        const { first, items, next } = await readAsLong(shown, (cursor) => client.call('specs.testRuns.executions', { params: { orgId: org.orgId, runId }, query: executionListQuery(f, cursor) as unknown as TestExecutionListQuery }))
        if (!alive.current || n !== read.current) return
        setList({ status: 'ready', items, next, total: first.total, groups: first.groups, mayManage: first.mayManage, problem: null, more: false })
        setSelected((current) => new Set([...current].filter((id) => items.some((e) => e.id === id))))
      } catch (error) {
        if (!alive.current || n !== read.current) return
        const p = testsProblem(error)
        if (p.gone) setStatus('notFound')
        setList((current) => ({ ...current, status: 'error', problem: p, more: false }))
      }
    },
    [client, org.orgId, runId],
  )
  const again = useAgain(list, (rows) => void loadList(filters, rows))

  useEffect(() => {
    void loadRun()
  }, [loadRun])

  const loadAgent = useCallback(async () => {
    if (!agentOn) return
    const n = ++agentReads.current
    try {
      const next = await client.call('specs.testRuns.agentRunGet', { params: { orgId: org.orgId, runId } })
      if (alive.current && n === agentReads.current) setAgent(next)
    } catch {
      // a failed read keeps what the page shows; before the first answer the button says why it is off
      if (alive.current && n === agentReads.current) setAgent((current) => (typeof current === 'object' ? current : 'failed'))
    }
  }, [agentOn, client, org.orgId, runId])

  useEffect(() => {
    void loadAgent()
  }, [loadAgent])

  const agentLive = typeof agent === 'object' && agentRunLive(agent.agentRun)
  const agentWasLive = useRef(false)
  useEffect(() => {
    if (!agentLive && !agentWasLive.current) return
    agentWasLive.current = agentLive
    const timer = setInterval(() => void loadAgent(), AGENT_RUN_POLL_MS)
    // what a stopped case cost is known only when the runner has ended it, a while after the agent run
    const settled = agentLive ? undefined : setTimeout(() => clearInterval(timer), AGENT_RUN_SETTLE_MS)
    return () => {
      clearInterval(timer)
      clearTimeout(settled)
    }
  }, [agentLive, loadAgent])

  // the address follows the filters (no history entry) and the open execution (a history entry, so Back closes it)
  useEffect(() => {
    if (view !== 'executions') return
    const url = `${window.location.pathname}${runPageSearch(filters, open)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
    const timer = setTimeout(() => void loadList(filters), filters.q ? SEARCH_SETTLE_MS : 0)
    return () => clearTimeout(timer)
    // the open execution changes the address only (below)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, loadList, view])

  // the Bugs view: its filters in the address after `view=bugs` (the list reads them itself)
  useEffect(() => {
    if (view !== 'bugs') return
    const url = `${window.location.pathname}${bugFiltersSearch(bugFilters, { view: 'bugs' })}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [bugFilters, view])

  useEffect(() => {
    const path = window.location.pathname
    const onMove = () => {
      if (window.location.pathname !== path) return
      const bugsView = runViewOf(readSearch()) === 'bugs'
      setView(bugsView ? 'bugs' : 'executions')
      setBugFilters(bugsView ? bugFiltersOf(readSearch()) : NO_BUG_FILTERS)
      setFilters(bugsView ? NO_EXECUTION_FILTERS : executionFiltersOf(readSearch()))
      setOpen(bugsView ? null : openExecutionOf(readSearch()))
      // "Saved TC-2: Fail. Next untested: TC-3" is not true of the page Back leads to
      setFlash(null)
    }
    return onEveryMove(onMove)
  }, [])

  const openExecution = (id: string | null, opts: { replace?: boolean } = {}) => {
    const url = `${window.location.pathname}${runPageSearch(filters, id)}${window.location.hash}`
    if (opts.replace) window.history.replaceState(window.history.state, '', url)
    else window.history.pushState(null, '', url)
    setOpen(id)
  }

  const refreshResults = () => {
    setReadings((n) => n + 1)
    void loadRun()
    if (view === 'bugs') bugs.reload()
    else again()
  }
  const refresh = () => {
    refreshResults()
    void loadAgent()
  }

  // each result the agent records, and its end, show in the counts and the table without waiting for the event stream
  const agentMark = typeof agent === 'object' && agent.agentRun ? `${agent.agentRun.id}:${agent.agentRun.status}:${agent.agentRun.done}` : null
  const seenAgent = useRef<string | null>(null)
  useEffect(() => {
    const before = seenAgent.current
    seenAgent.current = agentMark
    if (before !== null && agentMark !== before && !busy && !dialog && !filingBug) refreshResults()
    // only a change of the agent run reads the results again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentMark])

  async function stopAgent() {
    if (stopping) return
    setStopping(true)
    setAgentProblem(null)
    try {
      const next = await client.call('specs.testRuns.agentRunStop', { params: { orgId: org.orgId, runId } })
      if (alive.current) setAgent(next)
    } catch (error) {
      if (!alive.current) return
      setAgentProblem(agentRunProblem(error))
      void loadAgent()
    } finally {
      if (alive.current) setStopping(false)
    }
  }

  /** Executions or Bugs: a history entry, so Back shows the other view again. */
  const switchView = (next: RunView) => {
    setFlash(null)
    setProblem(null)
    const search = next === 'bugs' ? bugFiltersSearch(bugFilters, { view: 'bugs' }) : runPageSearch(filters, null)
    window.history.pushState(null, '', `${window.location.pathname}${search}${window.location.hash}`)
    setOpen(null)
    setView(next)
  }

  useProjectEvents(org.orgId, project.id, () => {
    if (busy || dialog || filingBug) return
    refresh()
  })

  async function more() {
    if (!list.next || list.more) return
    const n = read.current
    setList((current) => ({ ...current, more: true }))
    // the list is read again right now: it reads this page too
    if (list.status === 'loading') return
    try {
      const page = await client.call('specs.testRuns.executions', { params: { orgId: org.orgId, runId }, query: executionListQuery(filters, list.next) as unknown as TestExecutionListQuery })
      if (n !== read.current) return
      setList((current) => ({ ...current, status: 'ready', items: [...current.items, ...page.items.filter((e) => !current.items.some((x) => x.id === e.id))], next: page.nextCursor, total: page.total, groups: page.groups, problem: null, more: false }))
    } catch (error) {
      if (n !== read.current) return
      setList((current) => ({ ...current, status: 'error', problem: testsProblem(error), more: false }))
    }
  }

  async function act(action: RunAction) {
    if (!answer || busy) return
    setProblem(null)
    if (action === 'edit' || action === 'end' || action === 'delete') {
      setDialog(action)
      return
    }
    setBusy(action)
    try {
      if (action === 'start') {
        await client.call('specs.testRuns.start', { params: { orgId: org.orgId, runId } })
        setFlash({ kind: 'started' })
        refresh()
      } else {
        const res = await client.download('specs.testRuns.export', { params: { orgId: org.orgId, runId }, query: spreadsheetQuery() })
        const blob = await res.blob()
        saveBlobAs(blob, exportFileName(res.headers.get('content-disposition')))
      }
    } catch (error) {
      if (!alive.current) return
      const p = testsProblem(error)
      if (p.gone) setStatus('notFound')
      else setProblem(p)
      if (p.runCompleted) refresh()
    } finally {
      if (alive.current) setBusy(null)
    }
  }

  async function assign(testerId: string | null) {
    if (assignBusy || selected.size === 0) return
    setAssignBusy(true)
    setProblem(null)
    setFlash(null)
    try {
      const done = await client.call('specs.testRuns.assign', { params: { orgId: org.orgId, runId }, body: { ids: [...selected], testerId } })
      if (!alive.current) return
      setFlash({ kind: 'assigned', count: done.changed })
      setSelected(new Set())
    } catch (error) {
      if (!alive.current) return
      const p = testsProblem(error, (id) => list.items.find((e) => e.id === id)?.caseKey ?? null)
      setProblem(p)
      if (p.missing) setSelected((current) => new Set([...current].filter((id) => !p.missing!.includes(id))))
    } finally {
      if (alive.current) setAssignBusy(false)
      refresh()
    }
  }

  useShownAs(answer?.run.name)
  if (status === 'notFound') return <NotFoundPage />
  const run = answer?.run ?? null
  const title = run ? (
    <span className="flex min-w-0 flex-wrap items-baseline gap-2">
      <span className="min-w-0 break-words" data-run-title="" {...nameProps(run.name, 200)} />
    </span>
  ) : (
    t('specs.tests.run.loadingTitle')
  )
  const word = (r: TestResult) => t(RESULT_KEYS[r])

  const rights = testsRights(answer?.allowed ?? [])
  const mayChange = run !== null && rights.write
  const quiet = () => {
    setFlash(null)
    setProblem(null)
  }
  /** What came of the last choice was read, or the next one begins. */
  const nextChoice = () => {
    setFlash((now) => (now?.kind === 'assigned' ? null : now))
    setProblem(null)
  }
  const openAgent = () => {
    quiet()
    setAgentProblem(null)
    setAgentDialog(true)
  }
  const openScript = () => {
    quiet()
    setScriptDialog(true)
  }
  const fileBug = () => {
    setFlash(null)
    setFilingBug(true)
  }
  const agentButton = answer ? agentButtonState(answer.run, agent, rights, agentOn) : NO_AGENT_BUTTON
  const actions = answer ? runActions(answer, rights) : []
  const press = (action: RunAction, icon: LucideIcon) =>
    actions.includes(action) && {
      id: action,
      label: t(busy === action ? BUSY_KEYS[action] : ACTION_KEYS[action]),
      icon,
      busy: busy !== null,
      data: { 'data-run-action': action },
      onSelect: () => void act(action),
    }
  const remove = press('delete', Trash2)
  const tested = run && completion(run.counts)
  const own: OwnInBar = {
    state: run && { label: t(RUN_STATUS_KEYS[run.status]), tone: run.status === 'in_progress' ? 'accent' : run.status === 'completed' ? 'good' : 'neutral' },
    fact: tested && t('specs.tests.run.completion', { tested: tested.tested, total: tested.total, percent: tested.percent }),
    action: press('start', CirclePlay) || press('end', CircleCheck),
    entries: [
      { id: 'back', label: t('specs.tests.run.back'), icon: ArrowLeft, href: testRunsPath(org.slug, project.key), data: { 'data-run-back': '' } },
      agentButton.show && {
        id: 'agent',
        label: t('specs.tests.agent.open'),
        icon: Bot,
        ...(agentButton.disabledKey ? { notNow: t(agentButton.disabledKey) } : {}),
        data: { 'data-run-agent': agentButton.disabledKey ? 'off' : 'on', 'data-run-agent-why': agentButton.disabledKey ?? '' },
        onSelect: openAgent,
      },
      scriptOn && mayChange && run.status !== 'completed' && { id: 'script', label: t('specs.tests.script.open'), icon: SquareTerminal, data: { 'data-run-script': '' }, onSelect: openScript },
      mayChange && { id: 'bug', label: t('specs.tests.bugs.new.inBar'), icon: Bug, data: { 'data-run-new-bug': '' }, onSelect: fileBug },
      press('edit', Pencil),
      press('export', Download),
      remove && { ...remove, danger: true },
    ],
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tests" title={title} own={own}>
      {status === 'loading' && <SkeletonRows rows={6} label={t('specs.tests.run.loading')} />}
      {status === 'error' && (
        <div className="flex flex-col items-start gap-2">
          <TestsProblemNotice problem={loadProblem} stays />
          <SecondaryButton onClick={() => void loadRun()} data-run-load-retry="">{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
      {answer && (
        <TestRunView
          orgSlug={org.slug}
          projectKey={project.key}
          answer={answer}
          variants={variants}
          people={people}
          filters={filters}
          list={list}
          selected={selected}
          collapsed={collapsed}
          now={now}
          busy={busy}
          notice={open ? null : <FlashNotice flash={flashThatStands(flash, agentLive)} orgSlug={org.slug} projectKey={project.key} />}
          problem={open ? null : problem}
          assignBusy={assignBusy}
          panel={
            open ? (
              <ExecutionPanel
                key={open}
                orgId={org.orgId}
                projectId={project.id}
                orgSlug={org.slug}
                projectKey={project.key}
                executionId={open}
                client={client}
                people={people}
                readings={readings}
                withTestData={!seesLess(project)}
                flash={flash?.kind === 'recorded' ? <FlashNotice flash={flash} orgSlug={org.slug} projectKey={project.key} /> : null}
                onClose={() => {
                  setFlash(null)
                  openExecution(null)
                }}
                onGone={() => {
                  setProblem({ key: 'specs.tests.errors.executionGone' })
                  openExecution(null, { replace: true })
                  refresh()
                }}
                onChanged={refresh}
                onRecorded={(recorded) => {
                  const nextKey = recorded.nextId ? (list.items.find((e) => e.id === recorded.nextId)?.caseKey ?? null) : null
                  setFlash({ kind: 'recorded', recorded, nextKey: recorded.nextId ? (nextKey ?? t('specs.tests.execution.nextUnnamed')) : null })
                  // the next Untested execution of the same tester, or back to the run
                  openExecution(recorded.nextId, { replace: true })
                  refresh()
                }}
              />
            ) : null
          }
          view={view}
          onView={switchView}
          agentButton={agentButton}
          onAgent={openAgent}
          {...(scriptOn ? { onScript: openScript } : {})}
          agentPanel={
            agentOn && typeof agent === 'object' && agent.agentRun ? (
              <AgentRunPanel
                answer={agent}
                projectId={project.id}
                orgSlug={org.slug}
                keyOf={(id) => list.items.find((e) => e.id === id)?.caseKey ?? null}
                stopping={stopping}
                problem={agentProblem}
                onStop={() => void stopAgent()}
              />
            ) : null
          }
          onNewBug={fileBug}
          bugs={
            <BugsSection
              orgSlug={org.slug}
              projectKey={project.key}
              filters={bugFilters}
              list={bugs.list}
              before={<ViewSwitch view={view} onView={switchView} />}
              writers={people}
              members={everyone}
              now={now}
              showRun={false}
              empty={t('specs.tests.bugs.emptyRun')}
              onFilters={(next) => {
                setFlash(null)
                setBugFilters(next)
              }}
              onMore={() => void bugs.more()}
              onRetry={bugs.reload}
            />
          }
          onAction={(action) => void act(action)}
          onFilters={(next) => {
            setFlash(null)
            setProblem(null)
            setFilters(next)
          }}
          onOpen={(id) => {
            setFlash(null)
            setProblem(null)
            openExecution(id)
          }}
          onMore={() => void more()}
          onRetry={() => void loadList(filters)}
          onToggle={(ids, on) => {
            nextChoice()
            setSelected((current) => {
              const next = new Set(current)
              for (const id of ids) {
                if (on) next.add(id)
                else next.delete(id)
              }
              return next
            })
          }}
          onToggleAll={(on) => {
            nextChoice()
            setSelected(on ? new Set(list.items.map((e) => e.id)) : new Set())
          }}
          onFold={(group, folded) =>
            setCollapsed((current) => {
              const next = new Set(current)
              if (folded) next.add(group)
              else next.delete(group)
              return next
            })
          }
          onAssign={(testerId) => void assign(testerId)}
          assigned={!open && flash?.kind === 'assigned' ? flash.count : null}
          onAssignedRead={nextChoice}
        />
      )}
      {answer && filingBug && (
        <NewBugDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          people={people}
          where={{ runId }}
          whereLabel={<>{t('specs.tests.bugs.new.fromRun')} <span {...nameProps(answer.run.name, 200)} /></>}
          onClose={() => setFilingBug(false)}
          onCreated={(created) => {
            setFilingBug(false)
            setFlash({ kind: 'bugFiled', key: created.bug.key })
            if (view === 'bugs') bugs.reload()
          }}
        />
      )}
      {answer && agentDialog && (
        <RunWithAgentDialog
          orgId={org.orgId}
          projectId={project.id}
          orgSlug={org.slug}
          runId={runId}
          client={client}
          mayManage={answer.mayManage}
          onClose={() => setAgentDialog(false)}
          onStarted={(started: TestAgentRunAnswer) => {
            setAgentDialog(false)
            setAgent(started)
            setFlash({ kind: 'agentStarted', count: started.agentRun?.executionIds.length ?? 0 })
            refreshResults()
          }}
        />
      )}
      {answer && scriptDialog && <ScriptRunDialog orgId={org.orgId} runId={runId} client={client} onClose={() => setScriptDialog(false)} onImported={refreshResults} />}
      {answer && dialog === 'edit' && (
        <EditTestRunDialog
          orgId={org.orgId}
          projectId={project.id}
          run={answer.run}
          mayManage={answer.mayManage}
          client={client}
          people={people}
          variants={variants}
          onClose={() => setDialog(null)}
          onReload={() => void loadRun()}
          onSaved={(result) => {
            setDialog(null)
            setFlash({ kind: 'saved', added: result?.added ?? 0, skipped: result?.skipped ?? [] })
            refresh()
          }}
        />
      )}
      {answer && dialog === 'end' && (
        <ConfirmDialog
          name="end-test-run"
          title={t('specs.tests.run.endTitle', { name: answer.run.name })}
          description={
            <>
              <p data-end-counts="">{answer.run.counts.total === 0 ? t('specs.tests.run.endEmpty') : t('specs.tests.run.endCounts', { counts: countsSentence(answer.run.counts, word), total: answer.run.counts.total })}</p>
              {answer.run.counts.untested > 0 && <p data-end-untested="">{t('specs.tests.run.endUntested', { count: answer.run.counts.untested })}</p>}
              <p>{t('specs.tests.run.endLocks')}</p>
            </>
          }
          confirmLabel={t('specs.tests.run.endConfirm')}
          busyLabel={t('specs.tests.run.endBusy')}
          describe={(error) => testsProblem(error)}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await client.call('specs.testRuns.end', { params: { orgId: org.orgId, runId } })
            } finally {
              // ended meanwhile, or by someone else: the page shows the run as it is
              refresh()
            }
            setDialog(null)
            setFlash({ kind: 'ended' })
          }}
        />
      )}
      {answer && dialog === 'delete' && (
        <ConfirmDialog
          name="delete-test-run"
          title={t('specs.tests.run.deleteTitle', { name: answer.run.name })}
          description={t('specs.tests.run.deleteDescription', { count: answer.run.counts.total })}
          confirmLabel={t('specs.tests.run.delete')}
          busyLabel={t('specs.tests.run.deleteBusy')}
          danger
          describe={(error) => testsProblem(error)}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await client.call('specs.testRuns.delete', { params: { orgId: org.orgId, runId } })
            navigateShell(testRunsPath(org.slug, project.key), { isGone: true })
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function TestRunPage({ projectKey, runId, client = platform }: { projectKey: string; runId: string; client?: RunsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <RunController key={`${org.orgId}:${project.id}:${runId}`} org={org} project={project} runId={runId} client={client} />} />
}

/** The run's page address with an execution open (the case page's execution history links here). */
export function executionPath(orgSlug: string, projectKey: string, runId: string, executionId: string): string {
  return testRunPath(orgSlug, projectKey, runId, `?execution=${encodeURIComponent(executionId)}`)
}
