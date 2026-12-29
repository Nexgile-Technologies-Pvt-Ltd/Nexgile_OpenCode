/**
 * Pieces the bug pages share (TST-5.2): a bug's status badge, the bug list with its filters (Tests → Bugs, a run's
 * **Bugs** view and an execution's bugs), and the **+ Bug** / **Log bug** dialog.
 *
 * - The list reads `specs.testBugs.list` with the filters (and a run or an execution), newest first, 100 a page, and
 *   again when a filter changes (a search after the typing settles).
 * - The dialog checks the fields as the API does (`bugFaults`) before sending, and sends one `Idempotency-Key` per
 *   submission (`Submitter`), so a double press files one bug.
 *
 * Titles, names and descriptions are plain text here; the bug page draws the description as Markdown.
 */
import { FilterFold } from '../components/FilterFold'
import { LineSearch, ListSearch } from '../components/ListSearch'
import { SPECS_FILTER_SELECT as SELECT } from '../components/specs-styles'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_BUG_LIMITS, TEST_BUG_STATUSES, type CreateTestBugBody, type TestBugAnswer, type TestBugStatus, type TestBugSummary, type TestsAction } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { nameProps } from '../../shell/display'
import { FoundSaid } from '../components/FoundSaid'
import { ShellLink, SkeletonRows } from '../components/parts'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { pasteMarkdown } from '../markdown-paste'
import { testBugPath, testCasePath, testRunPath } from '../paths'
import { PersonalDataHint } from '../personal-data/PersonalDataHint'
import { Submitter } from '../submission'
import { BUG_STATUS_KEYS, bugFaults, bugListQuery, fieldMax, hasBugFilters, NO_BUG_FILTERS, type BugFilters } from './bugs-model'
import { testsProblem, type TestsProblem } from './errors'
import { faultOf, readAsLong } from './model'
import { useAgain } from './use-again'
import { AREA, FIELD, FieldFault, LABEL, ResultBadge, TestsProblemNotice } from './parts'

const SEARCH_SETTLE_MS = 300

export type People = readonly { userId: string; displayName: string | null }[]

/** A bug's status in words, with a mark that does not rely on colour alone. */
const STATUS_MARKS: Readonly<Record<TestBugStatus, string>> = { unresolved: '●', planned: '◆', declined: '⊘', resolved: '✓' }
const STATUS_TONES: Readonly<Record<TestBugStatus, string>> = {
  unresolved: 'border-destructive/50 bg-destructive/10',
  planned: 'border-accent/50 bg-accent/10',
  declined: 'border-border bg-foreground/[0.04]',
  resolved: 'border-success/50 bg-success/10',
}

export function BugStatusBadge({ status }: { status: TestBugStatus }) {
  const { t } = useTranslation()
  return (
    <span className={`inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-label-sm ${STATUS_TONES[status]}`} data-bug-status={status}>
      <span aria-hidden="true">{STATUS_MARKS[status]}</span>
      {t(BUG_STATUS_KEYS[status])}
    </span>
  )
}

// ---- the list ----

export interface BugsList {
  status: 'loading' | 'ready' | 'error'
  items: readonly TestBugSummary[]
  next: string | null
  total: number
  allowed: readonly TestsAction[]
  problem: TestsProblem | null
  more: boolean
}

export const EMPTY_BUGS: BugsList = { status: 'loading', items: [], next: null, total: 0, allowed: [], problem: null, more: false }

/**
 * The bugs of a project (or of a run or an execution) with the filters: read again when the filters change (a search
 * after the typing settles) and on `reload` (as many as are shown, so that nobody is taken back to the first page). An answer that comes after a newer read is dropped.
 */
export function useBugList({ client, orgId, projectId, filters, scope = {}, enabled = true }: { client: SpecsClient; orgId: string; projectId: string; filters: BugFilters; scope?: { run?: string; execution?: string }; enabled?: boolean }) {
  const [list, setList] = useState<BugsList>(EMPTY_BUGS)
  const read = useRef(0)
  const alive = useRef(true)
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const run = scope.run
  const execution = scope.execution

  const load = useCallback(
    async (f: BugFilters, shown: () => number = () => 0) => {
      const n = ++read.current
      setList((current) => ({ ...current, status: 'loading', problem: null }))
      try {
        const { first, items, next } = await readAsLong(shown, (cursor) => client.call('specs.testBugs.list', { params: { orgId, projectId }, query: bugListQuery(f, { run, execution }, cursor) }))
        if (!alive.current || n !== read.current) return
        setList({ status: 'ready', items, next, total: first.total, allowed: first.allowed, problem: null, more: false })
      } catch (error) {
        if (!alive.current || n !== read.current) return
        setList((current) => ({ ...current, status: 'error', problem: testsProblem(error), more: false }))
      }
    },
    [client, execution, orgId, projectId, run],
  )

  useEffect(() => {
    if (!enabled) return
    const timer = setTimeout(() => void load(filters), filters.q ? SEARCH_SETTLE_MS : 0)
    return () => clearTimeout(timer)
  }, [enabled, filters, load])

  const more = useCallback(async () => {
    const cursor = list.next
    if (!cursor || list.more) return
    const n = read.current
    setList((current) => ({ ...current, more: true }))
    // the list is read again right now: it reads this page too
    if (list.status === 'loading') return
    try {
      const page = await client.call('specs.testBugs.list', { params: { orgId, projectId }, query: bugListQuery(filtersRef.current, { run, execution }, cursor) })
      if (!alive.current || n !== read.current) return
      setList((current) => ({ ...current, status: 'ready', items: [...current.items, ...page.items.filter((b) => !current.items.some((x) => x.id === b.id))], next: page.nextCursor, total: page.total, problem: null, more: false }))
    } catch (error) {
      if (!alive.current || n !== read.current) return
      setList((current) => ({ ...current, status: 'error', problem: testsProblem(error), more: false }))
    }
  }, [client, execution, list.more, list.next, list.status, orgId, projectId, run])

  const reload = useAgain(list, (rows) => void load(filtersRef.current, rows))
  return { list, reload, more }
}

/** `before` and `after`: what else stands in the line of the search on the new screens. */
export function BugFiltersBar({ filters, writers, members, onFilters, before, after }: { filters: BugFilters; writers: People; members: People; onFilters(next: BugFilters): void; before?: ReactNode; after?: ReactNode }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const known = (people: People, value: string | null) => !value || value === 'me' || value === 'none' || people.some((p) => p.userId === value)
  const fields = (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-status`} className="text-label-sm font-medium">{t('specs.tests.field.status')}</label>
        <select id={`${id}-status`} className={SELECT} value={filters.status ?? ''} onChange={(event) => onFilters({ ...filters, status: (event.target.value || null) as TestBugStatus | null })} data-bugs-filter="status">
          <option value="">{t('specs.tests.filters.any')}</option>
          {TEST_BUG_STATUSES.map((s) => <option key={s} value={s}>{t(BUG_STATUS_KEYS[s])}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-assignee`} className="text-label-sm font-medium">{t('specs.tests.bugs.assignee')}</label>
        <select id={`${id}-assignee`} className={SELECT} value={filters.assignee ?? ''} onChange={(event) => onFilters({ ...filters, assignee: event.target.value || null })} data-bugs-filter="assignee">
          <option value="">{t('specs.tests.filters.any')}</option>
          <option value="me">{t('specs.tests.filters.me')}</option>
          <option value="none">{t('specs.tests.bugs.nobody')}</option>
          {writers.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
          {!known(writers, filters.assignee) && <option value={filters.assignee!}>{t('specs.tests.assignee.former')}</option>}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-reporter`} className="text-label-sm font-medium">{t('specs.tests.bugs.reporter')}</label>
        <select id={`${id}-reporter`} className={SELECT} value={filters.reporter ?? ''} onChange={(event) => onFilters({ ...filters, reporter: event.target.value || null })} data-bugs-filter="reporter">
          <option value="">{t('specs.tests.filters.any')}</option>
          <option value="me">{t('specs.tests.filters.me')}</option>
          {members.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
          {!known(members, filters.reporter) && <option value={filters.reporter!}>{t('specs.tests.assignee.former')}</option>}
        </select>
      </div>
    </>
  )
  if (newScreens) return (
    <div className="min-w-0" role="search" aria-label={t('specs.tests.bugs.filtersLabel')} data-bugs-filters="">
      <FilterFold count={[filters.status, filters.assignee, filters.reporter].filter(Boolean).length} onClear={() => onFilters({ ...NO_BUG_FILTERS, q: filters.q })} fields={fields} after={after}>
        {before}
        <LineSearch label={t('specs.tests.filters.search')} id={`${id}-q`} value={filters.q} maxLength={TEST_BUG_LIMITS.queryChars} placeholder={t('specs.tests.bugs.searchHint')} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-bugs-search="" />
      </FilterFold>
    </div>
  )
  return (
    <div className="spec-list-filters" role="search" aria-label={t('specs.tests.bugs.filtersLabel')} data-bugs-filters="">
      <div className="flex min-w-[min(12rem,100%)] flex-1 flex-col gap-1">
        <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{t('specs.tests.filters.search')}</label>
        <ListSearch id={`${id}-q`} value={filters.q} maxLength={TEST_BUG_LIMITS.queryChars} placeholder={t('specs.tests.bugs.searchHint')} onChange={(event) => onFilters({ ...filters, q: event.target.value })} data-bugs-search="" />
      </div>
      {fields}
      {hasBugFilters(filters) && <SecondaryButton onClick={() => onFilters(NO_BUG_FILTERS)} data-bugs-clear="">{t('specs.tests.filters.clear')}</SecondaryButton>}
    </div>
  )
}

/** The bugs as a table: key and title, status, assignee, reporter, where it was found, work items, when. */
export function BugTable({ orgSlug, projectKey, items, now, showRun = true }: { orgSlug: string; projectKey: string; items: readonly TestBugSummary[]; now: number; showRun?: boolean }) {
  const { t, i18n } = useTranslation()
  const caseNumber = (key: string) => Number(/^TC-(\d+)$/.exec(key)?.[1] ?? 0)
  const person = (p: TestBugSummary['assignee']) => (p ? <span className="break-words" {...nameProps(p.name ?? t('specs.tests.assignee.former'), 120)} /> : <span className="text-foreground/65">{t('specs.tests.bugs.nobody')}</span>)
  return (
    <div className="overflow-x-auto">
      <table className="spec-list-table spec-records w-full md:min-w-[40rem] border-collapse text-left text-label-sm" data-bugs-table="">
        <caption className="sr-only">{t('specs.tests.bugs.caption')}</caption>
        <thead>
          <tr className="border-b border-border text-foreground/70">
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.bugs.bug')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.status')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.bugs.assignee')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.bugs.reporter')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.bugs.foundIn')}</th>
            <th scope="col" className="py-2 font-medium">{t('specs.tests.bugs.filed')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((bug) => (
            <tr key={bug.id} className="border-b border-border align-top" data-bug-row={bug.key}>
              <td className="spec-record-title max-w-sm py-2 pr-3">
                <ShellLink href={testBugPath(orgSlug, projectKey, bug.number)} className="inline-flex min-w-0 flex-wrap items-baseline gap-x-2 underline-offset-2 hover:underline" data-bug-link="">
                  <span className="font-mono">{bug.key}</span>
                  <span className="min-w-0 break-words font-medium" {...nameProps(bug.displayTitle || bug.key, 200)} />
                </ShellLink>
                {bug.workItemCount > 0 && <p className="text-foreground/70" data-bug-row-items={bug.workItemCount}>{t('specs.tests.bugs.workItemCount', { count: bug.workItemCount })}</p>}
              </td>
              <td data-field={t('specs.tests.field.status')} className="py-2 pr-3"><BugStatusBadge status={bug.status} /></td>
              <td data-field={t('specs.tests.bugs.assignee')} className="py-2 pr-3" data-bug-row-assignee="">{person(bug.assignee)}</td>
              <td data-field={t('specs.tests.bugs.reporter')} className="py-2 pr-3" data-bug-row-reporter="">{person(bug.reporter)}</td>
              <td data-field={t('specs.tests.bugs.foundIn')} className="max-w-xs py-2 pr-3" data-bug-row-found="">
                {!bug.run && !bug.case ? (
                  <span className="text-foreground/65">{t('specs.tests.bugs.foundNowhere')}</span>
                ) : (
                  <span className="flex flex-col gap-0.5">
                    {showRun && bug.run && (
                      <ShellLink href={testRunPath(orgSlug, projectKey, bug.run.id)} className="inline-flex min-h-6 max-w-full items-center break-words underline-offset-2 hover:underline"><span {...nameProps(bug.run.name, 120)} /></ShellLink>
                    )}
                    {bug.case && (
                      <span className="flex flex-wrap items-center gap-1">
                        {caseNumber(bug.case.key) > 0 ? <ShellLink href={testCasePath(orgSlug, projectKey, caseNumber(bug.case.key))} className="inline-flex min-h-6 items-center font-mono underline-offset-2 hover:underline">{bug.case.key}</ShellLink> : <span className="font-mono">{bug.case.key}</span>}
                        {bug.execution && <ResultBadge result={bug.execution.result} />}
                      </span>
                    )}
                  </span>
                )}
              </td>
              <td data-field={t('specs.tests.bugs.filed')} className="whitespace-nowrap py-2" title={bug.createdAt}>{relativeTime(bug.createdAt, now, i18n.language) ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** The filters, the table (or why it is empty), Load more, and a failed read with Retry. */
export function BugsSection({
  orgSlug,
  projectKey,
  filters,
  list,
  writers,
  members,
  now,
  showRun = true,
  before,
  empty,
  onFilters,
  onMore,
  onRetry,
}: {
  orgSlug: string
  projectKey: string
  filters: BugFilters
  list: BugsList
  writers: People
  members: People
  now: number
  showRun?: boolean
  /** What stands in the line of the search on the new screens, before it. */
  before?: ReactNode
  /** The sentence when there is no bug at all (not for filters that match none). */
  empty: string
  onFilters(next: BugFilters): void
  onMore(): void
  onRetry(): void
}) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const total = <p className="text-label-sm text-foreground/70" data-bugs-total={list.total}>{t('specs.tests.bugs.total', { count: list.total })}</p>
  return (
    <div className="flex flex-col gap-4" data-bugs-list="">
      <BugFiltersBar filters={filters} writers={writers} members={members} onFilters={onFilters} before={before} after={list.items.length > 0 && <div className="ms-auto">{total}</div>} />
      <FoundSaid isFiltered={hasBugFilters(filters)} words={list.status !== 'ready' ? null : list.items.length > 0 ? t('specs.tests.bugs.total', { count: list.total }) : t('specs.tests.bugs.noMatch')} />
      {list.status === 'loading' && list.items.length === 0 ? (
        <SkeletonRows rows={3} label={t('specs.tests.bugs.loading')} />
      ) : list.status === 'error' && list.items.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <TestsProblemNotice problem={list.problem} stays />
          {list.problem && !list.problem.silent && !list.problem.notAllowed && list.problem.key !== 'specs.tests.errors.disabled' && <SecondaryButton onClick={onRetry} data-bugs-retry="">{t('specs.project.retry')}</SecondaryButton>}
        </div>
      ) : list.items.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-6 text-center text-label-sm text-foreground/70" data-bugs-empty="">{hasBugFilters(filters) ? t('specs.tests.bugs.noMatch') : empty}</p>
      ) : (
        <>
          {!newScreens && total}
          <BugTable orgSlug={orgSlug} projectKey={projectKey} items={list.items} now={now} showRun={showRun} />
        </>
      )}
      {list.status === 'error' && list.items.length > 0 && <TestsProblemNotice problem={list.problem} />}
      {list.next && (
        <SecondaryButton onClick={onMore} disabled={list.more} className="self-start" data-bugs-more="">
          {list.more ? t('specs.tests.list.loadingMore') : t('specs.tests.list.more')}
        </SecondaryButton>
      )}
    </div>
  )
}

// ---- + Bug and Log bug ----

export interface BugValues {
  title: string
  description: string
  /** '' for nobody. */
  assignee: string
}

/** The create route's body of the dialog's values and where the bug was found. */
export function createBugBody(v: BugValues, where: { runId?: string; executionId?: string }): CreateTestBugBody {
  return {
    ...(v.title.trim() ? { title: v.title.trim() } : {}),
    description: v.description.trim(),
    ...(v.assignee ? { assigneeId: v.assignee } : {}),
    ...(where.executionId ? { executionId: where.executionId } : where.runId ? { runId: where.runId } : {}),
  }
}

/** The title, description and assignee fields (the dialog's, and Add result's when it files a bug). `shown`: a text beside them that has its own hint about personal data. */
export function BugFields({ values, faults, busy, people, shown, prefix = '', autoFocus = false, onChange }: { values: BugValues; faults: readonly { field: string; key: string; values?: Record<string, string | number> }[]; busy: boolean; people: People; shown?: string; prefix?: string; autoFocus?: boolean; onChange(next: BugValues): void }) {
  const { t } = useTranslation()
  const id = useId()
  const titleFault = faultOf(faults, `${prefix}title`)
  const descriptionFault = faultOf(faults, `${prefix}description`)
  const assigneeFault = faultOf(faults, `${prefix}assigneeId`)
  return (
    <div className="flex flex-col gap-3" data-bug-fields="">
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-title`} className={LABEL}>{t('specs.tests.bugs.titleOptional')}</label>
        <input
          id={`${id}-title`}
          autoFocus={autoFocus}
          autoComplete="off"
          className={`${FIELD} h-9 ${titleFault ? 'border-destructive' : ''}`}
          value={values.title}
          disabled={busy}
          maxLength={fieldMax(TEST_BUG_LIMITS.titleChars)}
          aria-invalid={titleFault ? true : undefined}
          aria-describedby={[`${id}-title-hint`, titleFault ? `${id}-title-fault` : null].filter(Boolean).join(' ')}
          onChange={(event) => onChange({ ...values, title: event.target.value })}
          data-bug-title-input=""
        />
        <p id={`${id}-title-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.bugs.titleHint')}</p>
        <FieldFault id={`${id}-title-fault`} fault={titleFault} />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-description`} className={LABEL}>{t('specs.tests.bugs.descriptionRequired')}</label>
        <textarea
          id={`${id}-description`}
          className={`${AREA} min-h-28 ${descriptionFault ? 'border-destructive' : ''}`}
          value={values.description}
          disabled={busy}
          required
          maxLength={fieldMax(TEST_BUG_LIMITS.descriptionChars)}
          aria-invalid={descriptionFault ? true : undefined}
          aria-describedby={[`${id}-description-hint`, descriptionFault ? `${id}-description-fault` : null].filter(Boolean).join(' ')}
          onChange={(event) => onChange({ ...values, description: event.target.value })}
          onPaste={pasteMarkdown}
          data-bug-description-input=""
        />
        <p id={`${id}-description-hint`} className="text-label-sm text-foreground/70">{t('specs.tests.bugs.descriptionHint', { max: TEST_BUG_LIMITS.descriptionChars })}</p>
        <FieldFault id={`${id}-description-fault`} fault={descriptionFault} />
        {values.description !== shown && <PersonalDataHint text={values.description} onHide={(description) => onChange({ ...values, description })} />}
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-assignee`} className={LABEL}>{t('specs.tests.bugs.assignee')}</label>
        <select
          id={`${id}-assignee`}
          className={`${FIELD} max-w-64 ${assigneeFault ? 'border-destructive' : ''}`}
          value={values.assignee}
          disabled={busy}
          aria-invalid={assigneeFault ? true : undefined}
          aria-describedby={assigneeFault ? `${id}-assignee-fault` : undefined}
          onChange={(event) => onChange({ ...values, assignee: event.target.value })}
          data-bug-assignee-input=""
        >
          <option value="">{t('specs.tests.bugs.nobody')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
        </select>
        <FieldFault id={`${id}-assignee-fault`} fault={assigneeFault} />
      </div>
    </div>
  )
}

export interface NewBugDialogProps {
  orgId: string
  projectId: string
  client: SpecsClient
  /** Members who may be assigned a bug (editors and up). */
  people: People
  /** Where it was found: an execution (its run and case come with it), a run, or neither. */
  where: { runId?: string; executionId?: string }
  /** What the dialog says about where it was found ("Run “Smoke”, TC-3"). */
  whereLabel?: ReactNode
  /** The description it starts with (an execution's comment). */
  description?: string
  onClose(): void
  onCreated(answer: TestBugAnswer): void
}

export function NewBugDialog({ orgId, projectId, client, people, where, whereLabel, description = '', onClose, onCreated }: NewBugDialogProps) {
  const { t } = useTranslation()
  const [values, setValues] = useState<BugValues>({ title: '', description, assignee: '' })
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<TestsProblem | null>(null)
  const open = useRef(true)
  useEffect(() => {
    open.current = true
    return () => {
      open.current = false
    }
  }, [])
  const submitter = useMemo(
    () => new Submitter<CreateTestBugBody, TestBugAnswer>((body, idempotencyKey) => client.call('specs.testBugs.create', { params: { orgId, projectId }, body }, { idempotencyKey })),
    [client, orgId, projectId],
  )
  const check = () => bugFaults({ title: values.title, description: values.description })
  const faults = [...(touched ? check() : []), ...(problem?.faults ?? [])]

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (submitter.busy) return
    setTouched(true)
    if (check().length > 0) {
      setProblem(null)
      return
    }
    setBusy(true)
    setProblem(null)
    const outcome = await submitter.submit(createBugBody(values, where))
    if (!open.current) return
    setBusy(false)
    if (outcome.kind === 'done') onCreated(outcome.value)
    else if (outcome.kind === 'failed') setProblem(testsProblem(outcome.error))
  }

  return (
    <SettingsDialog
      name="new-test-bug"
      title={t('specs.tests.bugs.new.title')}
      busy={busy}
      wide
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-disabled={busy} data-create-bug="">{busy ? t('specs.tests.bugs.new.filing') : t('specs.tests.bugs.new.file')}</PrimaryButton>
        </>
      }
    >
      {whereLabel && <p className="text-label-sm text-foreground/70" data-new-bug-where="">{whereLabel}</p>}
      <BugFields values={values} faults={faults} busy={busy} people={people} autoFocus onChange={setValues} />
      {(problem?.faults ?? []).filter((f) => !['title', 'description', 'assigneeId'].includes(f.field)).map((f) => (
        <p key={f.field} role="alert" className="text-label-sm text-destructive" data-bug-fault={f.field}>{t(f.key, f.values)}</p>
      ))}
      <TestsProblemNotice problem={problem && !problem.faults ? problem : null} onRetry={() => void submit()} retrying={busy} />
    </SettingsDialog>
  )
}
