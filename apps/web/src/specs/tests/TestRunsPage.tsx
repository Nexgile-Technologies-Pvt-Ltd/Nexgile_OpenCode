/**
 * A project's test runs, `/o/:orgSlug/specs/:projectKey/tests/runs` (TST-3.3): the **Test runs** sub-tab of the Tests
 * tab.
 *
 * - Each run with its name, status, owner, how far it is (tested of all, with each result's count) and when it was made;
 *   newest first. Search (words of the name) and filters by status, owner (me or a member) and when it was made; they
 *   live in the address, so a copied link, a reload and Back show the same list.
 * - People who may write tests (`tests.write`) open **+ Test run** (`NewTestRunDialog`); the new run's page opens.
 *
 * Names are plain text. The list is read again when the project's event stream says something changed.
 */
import { serverNow } from '../../server-clock'
import { FilterFold } from '../components/FilterFold'
import { LineSearch, ListSearch } from '../components/ListSearch'
import { SPECS_FILTER_SELECT as SELECT } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { TEST_RUN_STATUSES, TEST_SYSTEMS, type SkippedTestCase, type SpecProjectDetail, type SpecProjectMember, type TestRun, type TestRunListQuery, type TestRunStatus, type TestsAction, type TestSystem } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { usePagedList } from '../../settings/components/use-paged-list'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows } from '../components/parts'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEventsOf } from '../design-docs/links-store'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { testRunPath } from '../paths'
import { testsProblem, type TestsProblem } from './errors'
import { roleThatCounts, seesLess } from '../permissions'
import { oneName } from '../variants/model'
import { useProjectVariants } from '../variants/project-variants'
import { isTestEvent, readAsLong, testsRights, type TestsRights } from './model'
import { NewTestRunDialog } from './NewTestRunDialog'
import { RunCounts, RunStatusBadge, TestsNav, TestsProblemNotice } from './parts'
import { SYSTEM_KEYS, SystemTag } from './run-system'
import { CREATED_PERIODS, hasRunFilters, NO_RUN_FILTERS, RUN_STATUS_KEYS, runFiltersOf, runFiltersSearch, runListQuery, type CreatedPeriod, type RunFilters } from './runs-model'
import { WRITER_ROLES } from './TestCasesPage'

const SEARCH_SETTLE_MS = 300

const CREATED_KEYS: Readonly<Record<CreatedPeriod, string>> = {
  any: 'specs.tests.filters.any',
  '7d': 'specs.tests.runs.created7d',
  '30d': 'specs.tests.runs.created30d',
  '90d': 'specs.tests.runs.created90d',
}

/** A run the person just made, for its page's notice (the cases the API left out). */
let justCreated: { runId: string; skipped: SkippedTestCase[] } | null = null

/** The cases left out of the run just made with `runId`, once (the run's page asks when it opens). */
export function takeJustCreated(runId: string): SkippedTestCase[] | null {
  if (justCreated?.runId !== runId) return null
  const skipped = justCreated.skipped
  justCreated = null
  return skipped
}

export interface RunsList {
  status: 'loading' | 'ready' | 'error'
  items: readonly TestRun[]
  next: string | null
  total: number
  allowed: readonly TestsAction[]
  problem: TestsProblem | null
  more: boolean
}

export interface Person {
  userId: string
  displayName: string | null
}

export interface TestRunsViewProps {
  orgSlug: string
  projectKey: string
  filters: RunFilters
  list: RunsList
  rights: TestsRights
  people: readonly Person[]
  /** RUL-8 is on: the filter by the system a run tests. */
  systems?: boolean
  /** SCP-10: the variants of the project, for the names of those that runs are for. */
  variants?: ProjectVariants
  now: number
  onFilters(next: RunFilters): void
  onMore(): void
  onRetry(): void
  onNewRun(): void
}

/** `before` and `after`: what else stands in the line of the search on the new screens. */
function Filters({ filters, people, systems, onFilters, before, after }: Pick<TestRunsViewProps, 'filters' | 'people' | 'systems' | 'onFilters'> & { before?: ReactNode; after?: ReactNode }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const fields = (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-status`} className="text-label-sm font-medium">{t('specs.tests.field.status')}</label>
        <select id={`${id}-status`} className={SELECT} value={filters.status ?? ''} onChange={(event) => onFilters({ ...filters, status: (event.target.value || null) as TestRunStatus | null })} data-runs-filter="status">
          <option value="">{t('specs.tests.filters.any')}</option>
          {TEST_RUN_STATUSES.map((s) => <option key={s} value={s}>{t(RUN_STATUS_KEYS[s])}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-owner`} className="text-label-sm font-medium">{t('specs.tests.run.owner')}</label>
        <select id={`${id}-owner`} className={SELECT} value={filters.owner ?? ''} onChange={(event) => onFilters({ ...filters, owner: event.target.value || null })} data-runs-filter="owner">
          <option value="">{t('specs.tests.filters.any')}</option>
          <option value="me">{t('specs.tests.filters.me')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
          {filters.owner && filters.owner !== 'me' && !people.some((p) => p.userId === filters.owner) && <option value={filters.owner}>{t('specs.tests.assignee.former')}</option>}
        </select>
      </div>
      {/* a filter in the address shows while the switch is off, so it can be taken away */}
      {(systems || filters.system !== null) && (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-system`} className="text-label-sm font-medium">{t('specs.tests.system.label')}</label>
          <select id={`${id}-system`} className={SELECT} value={filters.system ?? ''} onChange={(event) => onFilters({ ...filters, system: (event.target.value || null) as TestSystem | null })} data-runs-filter="system">
            <option value="">{t('specs.tests.filters.any')}</option>
            {TEST_SYSTEMS.map((s) => <option key={s} value={s}>{t(SYSTEM_KEYS[s])}</option>)}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-created`} className="text-label-sm font-medium">{t('specs.tests.runs.created')}</label>
        <select id={`${id}-created`} className={SELECT} value={filters.created} onChange={(event) => onFilters({ ...filters, created: event.target.value as CreatedPeriod })} data-runs-filter="created">
          {CREATED_PERIODS.map((p) => <option key={p} value={p}>{t(CREATED_KEYS[p])}</option>)}
        </select>
      </div>
    </>
  )
  if (newScreens) return (
    <div className="min-w-0" role="search" aria-label={t('specs.tests.runs.filtersLabel')} data-runs-filters="">
      <FilterFold count={[filters.status, filters.owner, filters.system, filters.created !== 'any'].filter(Boolean).length} onClear={() => onFilters({ ...NO_RUN_FILTERS, q: filters.q })} fields={fields} after={after}>
        {before}
        <LineSearch label={t('specs.tests.filters.search')} id={`${id}-q`} value={filters.q} maxLength={200} placeholder={t('specs.tests.runs.searchHint')} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-runs-search="" />
      </FilterFold>
    </div>
  )
  return (
    <div className="spec-list-filters" role="search" aria-label={t('specs.tests.runs.filtersLabel')} data-runs-filters="">
      <div className="flex min-w-[min(12rem,100%)] flex-1 flex-col gap-1">
        <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{t('specs.tests.filters.search')}</label>
        <ListSearch id={`${id}-q`} value={filters.q} maxLength={200} placeholder={t('specs.tests.runs.searchHint')} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-runs-search="" />
      </div>
      {fields}
      {hasRunFilters(filters) && <SecondaryButton onClick={() => onFilters(NO_RUN_FILTERS)} data-runs-clear="">{t('specs.tests.filters.clear')}</SecondaryButton>}
    </div>
  )
}

export function TestRunsView(props: TestRunsViewProps) {
  const { t, i18n } = useTranslation()
  const { orgSlug, projectKey, filters, list, rights } = props
  const newScreens = useNewScreens()
  const nav = <TestsNav orgSlug={orgSlug} projectKey={projectKey} current="runs" />
  const total = <p className="text-label-sm text-foreground/70" data-runs-total={list.total}>{t('specs.tests.runs.total', { count: list.total })}</p>
  return (
    <div className={newScreens ? 'flex min-w-0 flex-col gap-3.5' : 'spec-list-panel'} data-runs-list="">
      {!newScreens && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {nav}
          {rights.write && <PrimaryButton onClick={props.onNewRun} data-new-run-open="">{t('specs.tests.runs.new.open')}</PrimaryButton>}
        </div>
      )}
      <Filters filters={filters} people={props.people} systems={props.systems} onFilters={props.onFilters} before={nav} after={list.items.length > 0 && <div className="ms-auto">{total}</div>} />
      {list.status === 'loading' && list.items.length === 0 ? (
        <SkeletonRows rows={3} label={t('specs.tests.runs.loading')} />
      ) : list.status === 'error' && list.items.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <TestsProblemNotice problem={list.problem} stays />
          {list.problem && !list.problem.silent && !list.problem.notAllowed && list.problem.key !== 'specs.tests.errors.disabled' && <SecondaryButton onClick={props.onRetry} data-runs-retry="">{t('specs.project.retry')}</SecondaryButton>}
        </div>
      ) : list.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-6 text-center text-label-sm text-foreground/70" data-runs-empty="">
          {hasRunFilters(filters) ? t('specs.tests.runs.noMatch') : rights.write ? t('specs.tests.runs.emptyWriter') : t('specs.tests.runs.empty')}
        </p>
      ) : (
        <>
          {!newScreens && total}
          <div className="overflow-x-auto">
            <table className="spec-list-table spec-records w-full md:min-w-[36rem] border-collapse text-left text-label-sm" data-runs-table="">
              <caption className="sr-only">{t('specs.tests.runs.caption')}</caption>
              <thead>
                <tr className="border-b border-border text-foreground/70">
                  <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.run.name')}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.status')}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.run.owner')}</th>
                  <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.run.progress')}</th>
                  <th scope="col" className="py-2 font-medium">{t('specs.tests.runs.created')}</th>
                </tr>
              </thead>
              <tbody>
                {list.items.map((run) => (
                  <tr key={run.id} className="border-b border-border align-top" data-run-row={run.id}>
                    <td className="spec-record-title max-w-xs py-2 pr-3">
                      <ShellLink href={testRunPath(orgSlug, projectKey, run.id)} className="break-words font-medium underline-offset-2 hover:underline" data-run-link="">
                        <span {...nameProps(run.name, 200)} />
                      </ShellLink>
                      {run.system && <p><SystemTag system={run.system} name={run.systemName} /></p>}
                      {run.environment && <p className="break-words text-foreground/70" data-run-row-environment=""><span {...nameProps(run.environment, 200)} /></p>}
                      {run.variant.length > 0 && <p className="break-words text-foreground/70" dir="auto" data-run-row-variant={run.variant.join(',')}>{oneName(run.variant, props.variants ?? [])}</p>}
                    </td>
                    <td data-field={t('specs.tests.field.status')} className="py-2 pr-3"><RunStatusBadge status={run.status} /></td>
                    <td data-field={t('specs.tests.run.owner')} className="py-2 pr-3">{run.owner ? <span className="break-words" {...nameProps(run.owner.name ?? t('specs.tests.assignee.former'), 120)} /> : <span className="text-foreground/65">{t('specs.tests.run.noOwner')}</span>}</td>
                    <td data-field={t('specs.tests.run.progress')} className="md:min-w-44 py-2 pr-3"><RunCounts counts={run.counts} compact /></td>
                    <td data-field={t('specs.tests.runs.created')} className="whitespace-nowrap py-2" title={run.createdAt}>{relativeTime(run.createdAt, props.now, i18n.language) ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {list.status === 'error' && list.items.length > 0 && <TestsProblemNotice problem={list.problem} />}
      {list.next && (
        <SecondaryButton onClick={props.onMore} disabled={list.more} className="self-start" data-runs-more="">
          {list.more ? t('specs.tests.list.loadingMore') : t('specs.tests.list.more')}
        </SecondaryButton>
      )}
    </div>
  )
}

const EMPTY_LIST: RunsList = { status: 'loading', items: [], next: null, total: 0, allowed: [], problem: null, more: false }

function readSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

function RunsController({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [filters, setFilters] = useState<RunFilters>(() => runFiltersOf(readSearch()))
  const [list, setList] = useState<RunsList>(EMPTY_LIST)
  const [creating, setCreating] = useState(false)
  const [now, setNow] = useState(serverNow)
  const read = useRef(0)
  const systemsOn = useFlag('specs.rule_tests', org.orgId)
  const [members] = usePagedList<SpecProjectMember>(`people:${org.orgId}:${project.id}`, (cursor) =>
    client.call('specs.members.list', { params: { orgId: org.orgId, projectId: project.id }, query: { limit: 100, ...(cursor ? { cursor } : {}) } }),
  )
  const variants = useProjectVariants(org.orgId, seesLess(project) ? null : project.id, client)
  const people = useMemo(() => members.items.filter((m) => WRITER_ROLES.includes(roleThatCounts(m))).map((m) => ({ userId: m.userId, displayName: m.displayName })), [members.items])
  const rights = testsRights(list.allowed)

  const load = useCallback(
    async (f: RunFilters, shown = 0) => {
      const n = ++read.current
      setList((current) => ({ ...current, status: 'loading', problem: null }))
      try {
        const at = serverNow()
        const { first, items, next } = await readAsLong(shown, (cursor) => client.call('specs.testRuns.list', { params: { orgId: org.orgId, projectId: project.id }, query: runListQuery(f, at, cursor) as unknown as TestRunListQuery }))
        if (n !== read.current) return
        setList({ status: 'ready', items, next, total: first.total, allowed: first.allowed, problem: null, more: false })
        setNow(at)
      } catch (error) {
        if (n !== read.current) return
        setList((current) => ({ ...current, status: 'error', problem: testsProblem(error), more: false }))
      }
    },
    [client, org.orgId, project.id],
  )

  useEffect(() => {
    const url = `${window.location.pathname}${runFiltersSearch(filters)}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
    const timer = setTimeout(() => void load(filters), filters.q ? SEARCH_SETTLE_MS : 0)
    return () => clearTimeout(timer)
  }, [filters, load])

  useEffect(() => {
    const onPop = () => setFilters(runFiltersOf(readSearch()))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useProjectEventsOf(org.orgId, project.id, isTestEvent, () => {
    if (!creating) void load(filters, list.items.length)
  })

  async function more() {
    if (!list.next || list.more) return
    const n = read.current
    setList((current) => ({ ...current, more: true }))
    try {
      const page = await client.call('specs.testRuns.list', { params: { orgId: org.orgId, projectId: project.id }, query: runListQuery(filters, now, list.next) as unknown as TestRunListQuery })
      if (n !== read.current) return
      setList((current) => ({ ...current, status: 'ready', items: [...current.items, ...page.items.filter((r) => !current.items.some((x) => x.id === r.id))], next: page.nextCursor, total: page.total, problem: null, more: false }))
    } catch (error) {
      if (n !== read.current) return
      setList((current) => ({ ...current, status: 'error', problem: testsProblem(error), more: false }))
    }
  }

  const own: OwnInBar = {
    fact: t('specs.tests.runs.fact'),
    action: rights.write && { id: 'new', label: t('specs.tests.runs.new.title'), icon: Plus, data: { 'data-new-run-open': '' }, onSelect: () => setCreating(true) },
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tests" own={own}>
      <TestRunsView
        orgSlug={org.slug}
        projectKey={project.key}
        filters={filters}
        list={list}
        rights={rights}
        people={people}
        systems={systemsOn}
        now={now}
        variants={variants}
        onFilters={setFilters}
        onMore={() => void more()}
        onRetry={() => void load(filters)}
        onNewRun={() => setCreating(true)}
      />
      {creating && (
        <NewTestRunDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          people={people}
          variants={variants}
          onClose={() => setCreating(false)}
          onCreated={(answer) => {
            justCreated = { runId: answer.run.id, skipped: answer.skipped }
            setCreating(false)
            navigateShell(testRunPath(org.slug, project.key, answer.run.id))
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function TestRunsPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <RunsController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
