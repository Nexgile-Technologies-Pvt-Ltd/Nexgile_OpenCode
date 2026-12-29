/**
 * A project's test cases, `/o/:orgSlug/specs/:projectKey/tests` (TST-1.2): the **Test cases** sub-tab of the Tests tab.
 *
 * - Search (words of the title, or a key such as `TC-12`), filters by status, default assignee (me, no one or a
 *   member), label, the variant a case is for (SCP-10) and the work item or criterion it checks, and grouping by status, assignee or label. They live in
 *   the address, so a copied link shows the same list and the requirements page links to one criterion's cases.
 * - Each group's heading folds it (a button with `aria-expanded`); **Expand all** and **Collapse all** fold them all.
 *   A group's count is the API's count over every page, so "Show more" never changes a heading.
 * - People who may write cases (`tests.write`) tick cases and set their status, default assignee or labels at once (one
 *   request, all or nothing: a case deleted meanwhile changes nothing and is named); admins and owners
 *   (`tests.manage`) delete them after a confirmation that names how many. **+ Test case** opens the create dialog.
 * - **Import** (DBR-7) takes test cases from a file of another tool. A case that came from one shows its key there and its folder
 *   below its title; the search finds both.
 *
 * Titles and label names are plain text. The list is read again after a change of its own.
 */
import { serverNow } from '../../server-clock'
import { LineSearch, ListSearch } from '../components/ListSearch'
import { SPECS_FILTER_SELECT as SELECT } from '../components/specs-styles'
import { type ChangeEvent, type ReactNode, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { TEST_CASE_GROUPS, TEST_CASE_STATUSES, TEST_RESULTS, type SpecProjectDetail, type TestCaseGroupCount, type TestCaseListFilters, type TestCasePage as TestCasePageAnswer, type TestCaseStatus, type TestCaseSummary, type TestResult, type TestsAction } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import type { ProjectVariants } from '@nexgile/spec-model/variant-marks'
import { Notice, PrimaryButton, SecondaryButton, DangerButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { platform } from '../../shell/platform'
import { useNow } from '../../shell/use-now'
import { AtFoot, ChosenBar, CLEAR_OF_FOOT, LetGoButton, RefusedAtFoot, SaidAtFoot } from '../components/AtFoot'
import { FoundSaid } from '../components/FoundSaid'
import { ShellLink, SkeletonRows } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { FileUp, FlaskConical, Plus, Sparkles } from 'lucide-react'
import { FilterFold } from '../components/FilterFold'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { useProjectEventsOf } from '../design-docs/links-store'
import { NothingFound } from '../help/NothingFound'
import { PlaceAfterRequirement } from '../help/PlaceAfterRequirement'
import { PlaceEmpty, type PlaceEmptyProps } from '../help/PlaceEmpty'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useInAddress } from '../hooks/useInAddress'
import { WithProject } from '../pages/ProjectHomePage'
import { testCasePath } from '../paths'
import { onPartsOnly, roleThatCounts, seesLess } from '../permissions'
import { useProjectMembers } from '../project-people'
import { VariantSelects } from '../variants/fields'
import { markWords } from '../variants/model'
import { useProjectVariants } from '../variants/project-variants'
import { testsProblem, type TestsProblem } from './errors'
import { bulkInGroups, casesBackOf, filtersOf, filtersSearch, GROUP_KEYS, groupCases, hasFilters, isTestEvent, labelsOfPage, listQuery, NO_FILTERS, parseLabelLine, readAsLong, STATUS_KEYS, testsRights, type CaseFilters, type CasesBack, type CasesBulkChange, type TestsRights } from './model'
import { useAgain } from './use-again'
import { ImportCasesDialog } from './ImportCasesDialog'
import { NewTestCaseDialog } from './NewTestCaseDialog'
import { DraftFromRequirementsDialog, type DraftableSpec } from './DraftFromRequirementsDialog'
import { criteriaReference, draftTestCasesWithAgent, requestTitle } from './draft-with-agent'
import { RESULT_KEYS } from './runs-model'
import { CaseStatusBadge, FIELD, LabelChips, OriginKey, TestsNav, TestsProblemNotice } from './parts'

const SEARCH_SETTLE_MS = 300
/** Roles that may be a case's default assignee (`tests.write`). */
export const WRITER_ROLES: readonly string[] = ['owner', 'admin', 'editor']

export interface CasesList {
  status: 'loading' | 'ready' | 'error'
  items: readonly TestCaseSummary[]
  next: string | null
  total: number
  groups: readonly TestCaseGroupCount[]
  allowed: readonly TestsAction[]
  problem: TestsProblem | null
  /** A "Show more" read is on its way. */
  more: boolean
}

export interface Person {
  userId: string
  displayName: string | null
}

/** What a bulk change did; `kept`, after Undo (#1865): how many cases somebody changed meanwhile, which stay as they are. */
export interface BulkDone {
  changed: number
  deleted: number
  kept?: number
}

const bulkWords = (t: TFunction, done: BulkDone): string => {
  if (done.deleted > 0) return t('specs.tests.bulk.deleted', { count: done.deleted })
  if (done.kept === undefined) return t('specs.tests.bulk.done', { count: done.changed })
  return done.kept === 0 ? t('specs.tests.bulk.back', { count: done.changed }) : t('specs.tests.bulk.backKept', { count: done.kept })
}

export interface TestCasesViewProps {
  /** SGN-7: for somebody with a role on a part of the project there are the test cases only, no runs and no bugs. */
  part?: boolean
  orgSlug: string
  projectKey: string
  filters: CaseFilters
  list: CasesList
  rights: TestsRights
  people: readonly Person[]
  /** Label names by id (every label of a case read so far). */
  labelNames: ReadonlyMap<string, string>
  /** SCP-10: the variants of the project; none in a project without them. */
  variants?: ProjectVariants
  selected: ReadonlySet<string>
  /** Folded groups, by `groupKey`. */
  collapsed: ReadonlySet<string>
  now: number
  bulkBusy?: boolean
  bulkDone?: BulkDone | null
  bulkProblem?: TestsProblem | null
  /** The case just created here. */
  created?: { key: string; number: number } | null
  onFilters(next: CaseFilters): void
  onMore(): void
  onRetry(): void
  onToggle(ids: readonly string[], on: boolean): void
  onToggleAll(on: boolean): void
  onFold(group: string, folded: boolean): void
  onFoldAll(folded: boolean): void
  onBulk(change: CasesBulkChange): void
  /** Takes the last bulk change back; absent when there is nothing to take back. */
  onBulkUndo?: (() => void) | undefined
  /** What the last change of several came to was read, or why it was refused. */
  onDoneRead(): void
  onProblemRead(): void
  onDelete(): void
  onNewCase(): void
  /** TST-2.2: **Draft from requirements** shows (the person may write cases, and drafting with the agent is on). */
  draftShown?: boolean
  onDraft?(): void
  /** DBR-7: **Import** shows (the person may write the whole project's cases, and the import is on). */
  importShown?: boolean
  onImport?(): void
  /** HLP-3: what stands there while the project has no test case. */
  whenEmpty?(ways: PlaceEmptyProps['ways']): ReactNode
}

/** A group's key for folding (`none` for no value). */
export const groupKey = (value: string | null) => value ?? 'none'

/** `before` and `after`: what else stands in the line of the search on the new screens. */
function Filters({ filters, people, labelNames, variants = [], onFilters, before, after }: Pick<TestCasesViewProps, 'filters' | 'people' | 'labelNames' | 'variants' | 'onFilters'> & { before?: ReactNode; after?: ReactNode }) {
  const { t } = useTranslation()
  const newScreens = useNewScreens()
  const id = useId()
  const labels = [...labelNames].sort((a, b) => a[1].localeCompare(b[1]))
  const search = {
    id: `${id}-q`,
    value: filters.q,
    maxLength: 200,
    placeholder: t('specs.tests.filters.searchHint'),
    onChange: (event: ChangeEvent<HTMLInputElement>) => onFilters({ ...filters, q: event.target.value }),
    'data-tests-search': '',
  }
  const fields = (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-status`} className="text-label-sm font-medium">{t('specs.tests.field.status')}</label>
        <select id={`${id}-status`} className={SELECT} value={filters.status ?? ''} onChange={(event) => onFilters({ ...filters, status: (event.target.value || null) as TestCaseStatus | null })} data-filter="status">
          <option value="">{t('specs.tests.filters.any')}</option>
          {TEST_CASE_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-result`} className="text-label-sm font-medium">{t('specs.tests.filters.result')}</label>
        <select id={`${id}-result`} className={SELECT} value={filters.result ?? ''} onChange={(event) => onFilters({ ...filters, result: (event.target.value || null) as TestResult | null })} data-filter="result">
          <option value="">{t('specs.tests.filters.any')}</option>
          {TEST_RESULTS.map((r) => <option key={r} value={r}>{t(RESULT_KEYS[r])}</option>)}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-assignee`} className="text-label-sm font-medium">{t('specs.tests.field.assignee')}</label>
        <select id={`${id}-assignee`} className={SELECT} value={filters.assignee ?? ''} onChange={(event) => onFilters({ ...filters, assignee: event.target.value || null })} data-filter="assignee">
          <option value="">{t('specs.tests.filters.any')}</option>
          <option value="me">{t('specs.tests.filters.me')}</option>
          <option value="none">{t('specs.tests.assignee.none')}</option>
          {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
          {filters.assignee && filters.assignee !== 'me' && filters.assignee !== 'none' && !people.some((p) => p.userId === filters.assignee) && <option value={filters.assignee}>{t('specs.tests.assignee.former')}</option>}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-label`} className="text-label-sm font-medium">{t('specs.tests.field.label')}</label>
        <select id={`${id}-label`} className={`${SELECT} max-w-48`} value={filters.label ?? ''} onChange={(event) => onFilters({ ...filters, label: event.target.value || null })} data-filter="label">
          <option value="">{t('specs.tests.filters.any')}</option>
          {labels.map(([labelId, name]) => <option key={labelId} value={labelId}>{name}</option>)}
          {filters.label && !labelNames.has(filters.label) && <option value={filters.label}>{t('specs.tests.filters.oneLabel')}</option>}
        </select>
      </div>
      <VariantSelects
        variants={variants}
        codes={filters.variant?.split(',') ?? []}
        onChange={(codes) => onFilters({ ...filters, variant: codes.join(',') || null })}
        none={t('specs.tests.filters.any')}
        label={t('specs.variants.tests.filter')}
        isStacked
      />
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-group`} className="text-label-sm font-medium">{t('specs.tests.filters.groupBy')}</label>
        <select id={`${id}-group`} className={SELECT} value={filters.group} onChange={(event) => onFilters({ ...filters, group: event.target.value as CaseFilters['group'] })} data-filter="group">
          {TEST_CASE_GROUPS.map((g) => <option key={g} value={g}>{t(GROUP_KEYS[g])}</option>)}
        </select>
      </div>
    </>
  )
  const links = (filters.workItem || filters.criterion || filters.noRule || filters.rule) && (
    <ul className="flex basis-full flex-wrap gap-2" aria-label={t('specs.tests.filters.links')}>
      {filters.workItem && (
        <li className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-label-sm" data-filter-chip="workItem">
          {t('specs.tests.filters.workItem', { key: filters.workItem })}
          <button type="button" className="rounded px-1 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.tests.filters.removeWorkItem', { key: filters.workItem })} onClick={() => onFilters({ ...filters, workItem: null })}>×</button>
        </li>
      )}
      {filters.criterion && (
        <li className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-label-sm" data-filter-chip="criterion">
          {t('specs.tests.filters.criterion', { ref: filters.criterion })}
          <button type="button" className="rounded px-1 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.tests.filters.removeCriterion', { ref: filters.criterion })} onClick={() => onFilters({ ...filters, criterion: null })}>×</button>
        </li>
      )}
      {filters.noRule && (
        <li className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-label-sm" data-filter-chip="noRule">
          {t('specs.tests.filters.noRule')}
          <button type="button" className="rounded px-1 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.tests.filters.removeNoRule')} onClick={() => onFilters({ ...filters, noRule: false })}>×</button>
        </li>
      )}
      {filters.rule && (
        <li className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-label-sm" data-filter-chip="rule">
          {t('specs.tests.filters.rule')}
          <button type="button" className="rounded px-1 hover:bg-foreground/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={t('specs.tests.filters.removeRule')} onClick={() => onFilters({ ...filters, rule: null })}>×</button>
        </li>
      )}
    </ul>
  )
  if (newScreens) return (
    <div className="flex min-w-0 flex-col gap-2.5" role="search" aria-label={t('specs.tests.filters.label')} data-tests-filters="">
      <FilterFold
        count={[filters.status, filters.result, filters.assignee, filters.label, filters.variant].filter(Boolean).length}
        onClear={() => onFilters({ ...filters, status: null, result: null, assignee: null, label: null, variant: null })}
        fields={fields}
        after={after}
      >
        {before}
        <LineSearch label={t('specs.tests.filters.search')} {...search} />
      </FilterFold>
      {links}
    </div>
  )
  return (
    <div className="spec-list-filters" role="search" aria-label={t('specs.tests.filters.label')} data-tests-filters="">
      <div className="flex min-w-[min(12rem,100%)] flex-1 flex-col gap-1">
        <label htmlFor={`${id}-q`} className="text-label-sm font-medium">{t('specs.tests.filters.search')}</label>
        <ListSearch {...search} />
      </div>
      {fields}
      {links}
      {hasFilters(filters) && <SecondaryButton onClick={() => onFilters({ ...NO_FILTERS, group: filters.group })} data-tests-clear="">{t('specs.tests.filters.clear')}</SecondaryButton>}
    </div>
  )
}

function BulkBar({ count, people, labels, rights, busy, onBulk, onDelete, onClear }: { count: number; people: readonly Person[]; labels: readonly string[]; rights: TestsRights; busy: boolean; onBulk(change: CasesBulkChange): void; onDelete(): void; onClear(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [status, setStatus] = useState('')
  const [assignee, setAssignee] = useState('')
  const [add, setAdd] = useState('')
  const [remove, setRemove] = useState('')
  const labelsAdd = parseLabelLine(add)
  const change: CasesBulkChange = {
    ...(status ? { status: status as TestCaseStatus } : {}),
    ...(assignee ? { defaultAssigneeId: assignee === 'none' ? null : assignee } : {}),
    ...(labelsAdd.length > 0 ? { labelsAdd } : {}),
    ...(remove ? { labelsRemove: [remove] } : {}),
  }
  return (
    <ChosenBar
      label={t('specs.tests.bulk.label')}
      title={<p className="basis-full text-label-sm font-medium" aria-live="polite" data-tests-selected={count}>{t('specs.tests.bulk.selected', { count })}</p>}
      className="flex flex-wrap items-end gap-3" data-tests-bulk=""
    >
      {rights.write && (
        <>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-status`} className="text-label-sm font-medium">{t('specs.tests.bulk.setStatus')}</label>
            <select id={`${id}-status`} className={SELECT} value={status} disabled={busy} onChange={(event) => setStatus(event.target.value)} data-bulk-status="">
              <option value="">{t('specs.tests.bulk.keep')}</option>
              {TEST_CASE_STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_KEYS[s])}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-assignee`} className="text-label-sm font-medium">{t('specs.tests.bulk.setAssignee')}</label>
            <select id={`${id}-assignee`} className={SELECT} value={assignee} disabled={busy} onChange={(event) => setAssignee(event.target.value)} data-bulk-assignee="">
              <option value="">{t('specs.tests.bulk.keep')}</option>
              <option value="none">{t('specs.tests.assignee.none')}</option>
              {people.map((p) => <option key={p.userId} value={p.userId}>{p.displayName ?? t('specs.tests.assignee.unnamed')}</option>)}
            </select>
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-add`} className="text-label-sm font-medium">{t('specs.tests.bulk.addLabels')}</label>
            <input id={`${id}-add`} className={`${FIELD} w-48`} value={add} disabled={busy} autoComplete="off" placeholder={t('specs.tests.bulk.addLabelsHint')} onChange={(event) => setAdd(event.target.value)} data-bulk-labels-add="" />
          </div>
          {labels.length > 0 && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-remove`} className="text-label-sm font-medium">{t('specs.tests.bulk.removeLabel')}</label>
              <select id={`${id}-remove`} className={`${SELECT} max-w-48`} value={remove} disabled={busy} onChange={(event) => setRemove(event.target.value)} data-bulk-labels-remove="">
                <option value="">{t('specs.tests.bulk.keep')}</option>
                {labels.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
            </div>
          )}
          <PrimaryButton
            // what was chosen stays: the bar goes with the ticks when it worked, and a refusal is applied again as it is
            onClick={() => onBulk(change)}
            disabled={busy || Object.keys(change).length === 0}
            data-tests-bulk-apply=""
          >
            {busy ? t('specs.tests.bulk.applying') : t('specs.tests.bulk.apply')}
          </PrimaryButton>
        </>
      )}
      {rights.manage && (
        <DangerButton onClick={onDelete} disabled={busy} data-tests-bulk-delete="">{t('specs.tests.bulk.delete', { count })}</DangerButton>
      )}
      <LetGoButton onClear={onClear} disabled={busy} backTo="[data-tests-tick-all]" />
    </ChosenBar>
  )
}

function CaseRows({ selectAll, orgSlug, projectKey, items, rights, selected, now, onToggle, people, variants = [] }: Pick<TestCasesViewProps, 'orgSlug' | 'projectKey' | 'rights' | 'selected' | 'now' | 'onToggle' | 'people' | 'variants'> & { items: readonly TestCaseSummary[]; selectAll?: ReactNode }) {
  const { t, i18n } = useTranslation()
  const tick = rights.write || rights.manage
  const names = new Map(people.map((p) => [p.userId, p.displayName]))
  return (
    <div className={`overflow-x-auto ${selected.size > 0 ? CLEAR_OF_FOOT : ''}`}>
      <table className="spec-list-table spec-records w-full md:min-w-[36rem] border-collapse text-left text-label-sm" data-tests-table="">
        <caption className="sr-only">{t('specs.tests.list.caption')}</caption>
        <thead>
          <tr className="border-b border-border text-foreground/70">
            {tick && <th scope="col" className="w-8 py-2 pr-2">{selectAll ?? <span className="sr-only">{t('specs.tests.bulk.tickColumn')}</span>}</th>}
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.key')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.title')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.status')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.assignee')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.labels')}</th>
            <th scope="col" className="py-2 pr-3 font-medium">{t('specs.tests.field.steps')}</th>
            <th scope="col" className="py-2 font-medium">{t('specs.tests.field.updated')}</th>
          </tr>
        </thead>
        <tbody>
          {items.map((c) => {
            const href = testCasePath(orgSlug, projectKey, c.number)
            const assignee = c.defaultAssignee ? c.defaultAssignee.name ?? names.get(c.defaultAssignee.id) ?? t('specs.tests.assignee.former') : null
            return (
              <tr key={c.id} className="border-b border-border align-top" data-case-row={c.key}>
                {tick && (
                  <td className="py-2 pr-2 pointer-coarse:ps-3.5 pointer-coarse:pe-4">
                    <input type="checkbox" className="size-4" checked={selected.has(c.id)} aria-label={t('specs.tests.bulk.tick', { key: c.key })} onChange={(event) => onToggle([c.id], event.target.checked)} data-case-tick={c.key} />
                  </td>
                )}
                <td className="whitespace-nowrap py-2 pr-3 font-mono">
                  <ShellLink href={href} className="underline-offset-2 hover:underline">{c.key}</ShellLink>
                </td>
                <td className="spec-record-title max-w-md py-2 pr-3">
                  <ShellLink href={href} className="break-words underline-offset-2 hover:underline" data-case-title="">
                    <span {...nameProps(c.title, 300)} />
                  </ShellLink>
                  {c.origin && (
                    <p className="min-w-0 text-foreground/70 wrap-anywhere" data-case-origin={c.origin.key}>
                      <OriginKey origin={c.origin} />
                      {c.origin.folder && <> · <bdi>{c.origin.folder}</bdi></>}
                    </p>
                  )}
                  {c.variants && <p className="text-foreground/70 wrap-anywhere" dir="auto" data-case-row-variants="">{markWords(c.variants, variants, t)}</p>}
                </td>
                <td data-field={t('specs.tests.field.status')} className="py-2 pr-3"><CaseStatusBadge status={c.status} /></td>
                <td data-field={t('specs.tests.field.assignee')} className="py-2 pr-3">{assignee ? <span className="break-words" {...nameProps(assignee, 120)} /> : <span className="text-foreground/65">{t('specs.tests.assignee.none')}</span>}</td>
                <td data-field={t('specs.tests.field.labels')} className="max-w-56 py-2 pr-3"><LabelChips labels={c.labels} /></td>
                <td data-field={t('specs.tests.field.steps')} className="py-2 pr-3 tabular-nums">{c.stepCount}</td>
                <td data-field={t('specs.tests.field.updated')} className="whitespace-nowrap py-2" title={c.updatedAt}>{relativeTime(c.updatedAt, now, i18n.language) ?? ''}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** The filters that are on, by name; the words that were typed are said themselves. */
function namesOfFilters(filters: CaseFilters, t: TFunction): string[] {
  return [
    filters.status && t('specs.tests.field.status'),
    filters.result && t('specs.tests.filters.result'),
    filters.assignee && t('specs.tests.field.assignee'),
    filters.label && t('specs.tests.field.label'),
    filters.variant && t('specs.variants.tests.filter'),
    filters.workItem && t('specs.tests.filters.workItem', { key: filters.workItem }),
    filters.criterion && t('specs.tests.filters.criterion', { ref: filters.criterion }),
    filters.noRule && t('specs.tests.filters.noRule'),
    filters.rule && t('specs.tests.filters.rule'),
  ].filter((name): name is string => Boolean(name))
}

export function TestCasesView(props: TestCasesViewProps) {
  const { t } = useTranslation()
  const bulkSaid = useRef<HTMLDivElement>(null)
  const { orgSlug, projectKey, filters, list, rights, people, labelNames, selected, collapsed, whenEmpty = (ways) => <PlaceEmpty place="tests" ways={ways} /> } = props
  const groups = useMemo(() => groupCases(list.items, filters.group, list.groups), [list.items, filters.group, list.groups])
  const tick = rights.write || rights.manage
  const isChoosing = tick && selected.size > 0
  const allTicked = list.items.length > 0 && list.items.every((c) => selected.has(c.id))
  const names = new Map(people.map((p) => [p.userId, p.displayName]))
  const selectedLabels = [...new Set(list.items.filter((c) => selected.has(c.id)).flatMap((c) => c.labels.map((l) => l.name)))].sort((a, b) => a.localeCompare(b))
  const groupName = (value: string | null): string => {
    if (filters.group === 'status') return value ? t(STATUS_KEYS[value as TestCaseStatus]) : ''
    if (filters.group === 'assignee') return value ? names.get(value) ?? list.items.find((c) => c.defaultAssignee?.id === value)?.defaultAssignee?.name ?? t('specs.tests.assignee.former') : t('specs.tests.assignee.none')
    return value ? labelNames.get(value) ?? t('specs.tests.list.someLabel') : t('specs.tests.list.noLabel')
  }
  const grouped = filters.group !== 'none'
  const newScreens = useNewScreens()
  // HLP-3: a project without a test says what this place is for
  const isBare = newScreens && list.status === 'ready' && list.items.length === 0 && !hasFilters(filters)
  const nav = !props.part && <TestsNav orgSlug={orgSlug} projectKey={projectKey} current="cases" />
  const total = <p className="text-label-sm text-foreground/70" data-tests-total={list.total}>{t('specs.tests.list.total', { count: list.total })}</p>
  const selectAll = tick && (
    <label className="inline-flex cursor-pointer items-center gap-2 text-label-sm font-normal">
      <input type="checkbox" className="size-4" checked={allTicked} onChange={(event) => props.onToggleAll(event.target.checked)} data-tests-tick-all="" />
      <span className={grouped ? undefined : 'md:sr-only'}>{t('specs.tests.bulk.all')}</span>
    </label>
  )
  return (
    <div className={newScreens ? 'flex min-w-0 flex-col gap-3.5' : props.part ? 'flex min-w-0 flex-col gap-4' : 'spec-list-panel'} data-tests-list="">
      {newScreens && isBare && nav}
      {!newScreens && <div className="flex flex-wrap items-center justify-between gap-2">
        {nav}
        {rights.write && !isBare && (
          <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>button]:grow">
            {props.draftShown && <SecondaryButton className="max-sm:basis-full" onClick={() => props.onDraft?.()} data-draft-cases-open="">{t('specs.tests.draft.fromList')}</SecondaryButton>}
            {props.importShown && <SecondaryButton onClick={() => props.onImport?.()} data-import-cases-open="">{t('specs.tests.import.open')}</SecondaryButton>}
            <PrimaryButton onClick={props.onNewCase} data-new-case-open="">{t('specs.tests.new.open')}</PrimaryButton>
          </div>
        )}
      </div>}
      {props.created && (
        <Notice tone="info">
          <span data-case-created={props.created.key}>
            {t('specs.tests.new.created', { key: props.created.key })}{' '}
            <ShellLink href={testCasePath(orgSlug, projectKey, props.created.number)} className="underline underline-offset-2">{t('specs.tests.new.openCreated', { key: props.created.key })}</ShellLink>
          </span>
        </Notice>
      )}
      {!isBare && <Filters filters={filters} people={people} labelNames={labelNames} variants={props.variants} onFilters={props.onFilters} before={nav} after={list.items.length > 0 && <div className="ms-auto">{total}</div>} />}
      <AtFoot>
        <div className="flex max-w-full flex-col items-center gap-2" data-tests-bulk-result="">
          <SaidAtFoot
            takesFocus
            boxRef={bulkSaid}
            onDismiss={props.onDoneRead}
            actions={props.onBulkUndo && (
              <SecondaryButton
                className="h-8 shrink-0 !px-2.5 text-label-sm pointer-coarse:h-11"
                disabled={props.bulkBusy}
                onClick={() => {
                  // the button goes with the press: the keyboard goes to what it did
                  bulkSaid.current?.focus({ preventScroll: true })
                  props.onBulkUndo?.()
                }}
                data-tests-bulk-undo=""
              >
                {t('specs.views.list.undo')}
              </SecondaryButton>
            )}
          >
            {props.bulkDone && bulkWords(t, props.bulkDone)}
          </SaidAtFoot>
          {props.bulkProblem && <RefusedAtFoot onDismiss={props.onProblemRead}><TestsProblemNotice problem={props.bulkProblem} /></RefusedAtFoot>}
        </div>
        {isChoosing && <BulkBar count={selected.size} people={people} labels={selectedLabels} rights={rights} busy={Boolean(props.bulkBusy)} onBulk={props.onBulk} onDelete={props.onDelete} onClear={() => props.onToggleAll(false)} />}
      </AtFoot>
      <FoundSaid isFiltered={hasFilters(filters)} words={list.status !== 'ready' ? null : list.items.length > 0 ? t('specs.tests.list.total', { count: list.total }) : newScreens ? '' : t('specs.tests.list.noMatch')} />
      {list.status === 'loading' && list.items.length === 0 ? (
        <SkeletonRows rows={4} label={t('specs.tests.list.loading')} />
      ) : list.status === 'error' && list.items.length === 0 ? (
        <div className="flex flex-col items-start gap-2">
          <TestsProblemNotice problem={list.problem} stays />
          {list.problem && !list.problem.silent && !list.problem.notAllowed && list.problem.key !== 'specs.tests.errors.disabled' && <SecondaryButton onClick={props.onRetry} data-tests-retry="">{t('specs.project.retry')}</SecondaryButton>}
        </div>
      ) : isBare ? (
        whenEmpty(rights.write ? [
          props.draftShown && { label: t('specs.help.empty.tests.draft'), onPress: () => props.onDraft?.(), data: { 'data-draft-cases-open': '' } },
          { label: t('specs.help.empty.tests.write'), onPress: props.onNewCase, data: { 'data-new-case-open': '' } },
          props.importShown && { label: t('specs.help.empty.tests.import'), onPress: () => props.onImport?.(), data: { 'data-import-cases-open': '' } },
        ] : [])
      ) : list.items.length === 0 && newScreens ? (
        <NothingFound words={filters.q} filters={namesOfFilters(filters, t)} onClear={() => props.onFilters({ ...NO_FILTERS, group: filters.group })} />
      ) : list.items.length === 0 ? (
        <ProjectEmpty icon={FlaskConical} data-tests-empty="">
          <p className="text-label-sm text-muted-foreground">{hasFilters(filters) ? t('specs.tests.list.noMatch') : rights.write ? t('specs.tests.list.emptyWriter') : t('specs.tests.list.empty')}</p>
        </ProjectEmpty>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3 empty:hidden">
            {!newScreens && total}
            {grouped && selectAll}
            {grouped && (
              <span className="ml-auto flex gap-2">
                <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => props.onFoldAll(false)} data-tests-expand-all="">{t('specs.tests.list.expandAll')}</SecondaryButton>
                <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => props.onFoldAll(true)} data-tests-collapse-all="">{t('specs.tests.list.collapseAll')}</SecondaryButton>
              </span>
            )}
          </div>
          {grouped ? (
            groups.map((g) => {
              const key = groupKey(g.value)
              const folded = collapsed.has(key)
              const bodyId = `tests-group-${filters.group}-${key}`
              return (
                <section key={key} className="flex flex-col gap-2" data-tests-group={key} aria-labelledby={`${bodyId}-h`}>
                  <h2 id={`${bodyId}-h`} className="text-label font-semibold">
                    <button
                      type="button"
                      className="inline-flex max-w-full items-center gap-2 rounded px-1 text-left hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      aria-expanded={!folded}
                      aria-controls={bodyId}
                      onClick={() => props.onFold(key, !folded)}
                      data-tests-group-toggle={key}
                    >
                      <span aria-hidden="true">{folded ? '▸' : '▾'}</span>
                      <span className="min-w-0 break-words" {...nameProps(groupName(g.value), 120)} />
                      <span className="rounded-full bg-foreground/[0.06] px-2 text-label-sm font-normal tabular-nums" data-tests-group-count={g.count}>{g.count}</span>
                    </button>
                  </h2>
                  <div id={bodyId} hidden={folded}>
                    {g.items.length > 0 ? (
                      <CaseRows orgSlug={orgSlug} projectKey={projectKey} items={g.items} rights={rights} selected={selected} now={props.now} onToggle={props.onToggle} people={people} variants={props.variants} />
                    ) : (
                      <p className="text-label-sm text-foreground/70">{t('specs.tests.list.groupNotLoaded')}</p>
                    )}
                  </div>
                </section>
              )
            })
          ) : (
            <CaseRows selectAll={selectAll} orgSlug={orgSlug} projectKey={projectKey} items={list.items} rights={rights} selected={selected} now={props.now} onToggle={props.onToggle} people={people} variants={props.variants} />
          )}
        </>
      )}
      {list.status === 'error' && list.items.length > 0 && <TestsProblemNotice problem={list.problem} />}
      {list.next && (
        <SecondaryButton onClick={props.onMore} disabled={list.more} className="self-start" data-tests-more="">
          {list.more ? t('specs.tests.list.loadingMore') : t('specs.tests.list.more')}
        </SecondaryButton>
      )}
    </div>
  )
}

const EMPTY_LIST: CasesList = { status: 'loading', items: [], next: null, total: 0, groups: [], allowed: [], problem: null, more: false }

function CasesController({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [filters, setFilters] = useInAddress(filtersOf, filtersSearch)
  const [list, setList] = useState<CasesList>(EMPTY_LIST)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkDone, setBulkDone] = useState<BulkDone | null>(null)
  const [bulkBack, setBulkBack] = useState<CasesBack[]>([])
  const bulkKept = useRef(0)
  const [bulkProblem, setBulkProblem] = useState<TestsProblem | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [creating, setCreating] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [created, setCreated] = useState<{ key: string; number: number } | null>(null)
  const [now, setNow] = useNow()
  const labels = useRef(new Map<string, string>())
  const read = useRef(0)
  const newButton = useRef<HTMLElement | null>(null)
  const members = useProjectMembers(client, org.orgId, project.id)
  const variants = useProjectVariants(org.orgId, seesLess(project) ? null : project.id, client)
  const people = useMemo(() => members.filter((m) => WRITER_ROLES.includes(roleThatCounts(m))).map((m) => ({ userId: m.userId, displayName: m.displayName })), [members])
  // the list's answer says what the person may do (nothing to change before it, or when it failed)
  const rights = testsRights(list.allowed)
  // TST-2.2: Draft from requirements, while Ask the agent, its writes, the Tests tab and drafting test cases are on; not for a guest (SGN-10)
  const draftOn = [useFlag('specs.agent_chat', org.orgId), useFlag('specs.agent_writes', org.orgId), useFlag('specs.tests', org.orgId), useFlag('specs.agent_test_cases', org.orgId), !project.guest].every(Boolean)
  const draftButton = useRef<HTMLElement | null>(null)
  // DBR-7: a file's cases belong to the project, not to one of its parts
  const importOn = [useFlag('specs.tests', org.orgId), useFlag('specs.test_case_import', org.orgId)].every(Boolean) && !onPartsOnly(project)

  function draftFrom(spec: DraftableSpec) {
    // the dialog is gone, and has given the focus back to the button, before the drawer opens: so closing the drawer
    // returns it there, and the box can take it (a modal dialog makes the page inert, and a focus() into it does
    // nothing). A timer was not enough: WebKit can run it before React has removed the dialog (#818)
    flushSync(() => setDrafting(false))
    const request = t('specs.tests.draft.request', { spec: requestTitle(spec.title), slug: spec.slug })
    void draftTestCasesWithAgent({ orgId: org.orgId, projectId: project.id, request, reference: criteriaReference(spec, spec.document), from: draftButton.current })
  }

  const remember = (page: Pick<TestCasePageAnswer, 'items' | 'labels'>) => {
    for (const l of labelsOfPage(page)) labels.current.set(l.id, l.name)
  }

  const load = useCallback(
    async (f: CaseFilters, shown: () => number = () => 0) => {
      const n = ++read.current
      setList((current) => ({ ...current, status: 'loading', problem: null }))
      try {
        const { first, items, next } = await readAsLong(shown, async (cursor) => {
          const page = await client.call('specs.testCases.list', { params: { orgId: org.orgId, projectId: project.id }, query: listQuery(f, cursor) as unknown as TestCaseListFilters })
          remember(page)
          return page
        })
        if (n !== read.current) return
        setList({ status: 'ready', items, next, total: first.total, groups: first.groups, allowed: first.allowed, problem: null, more: false })
        setNow(serverNow())
        setSelected((current) => new Set([...current].filter((id) => items.some((c) => c.id === id))))
      } catch (error) {
        if (n !== read.current) return
        setList((current) => ({ ...current, status: 'error', problem: testsProblem(error), more: false }))
      }
    },
    [client, org.orgId, project.id, setNow],
  )
  const again = useAgain(list, (rows) => void load(filters, rows))

  // the address follows the filters (no history entry); the search waits until typing settles
  useEffect(() => {
    const timer = setTimeout(() => void load(filters), filters.q ? SEARCH_SETTLE_MS : 0)
    return () => clearTimeout(timer)
  }, [filters, load])

  // somebody changed a case, or the agent made some beside the list: the same list again, as long as it was. A change of
  // ticked cases reads it itself, and the question before a delete keeps its number
  useProjectEventsOf(org.orgId, project.id, isTestEvent, () => {
    if (!bulkBusy && !deleting) again()
  })

  async function more() {
    if (!list.next || list.more) return
    const n = read.current
    setList((current) => ({ ...current, more: true }))
    // the list is read again right now: it reads this page too
    if (list.status === 'loading') return
    try {
      const page = await client.call('specs.testCases.list', { params: { orgId: org.orgId, projectId: project.id }, query: listQuery(filters, list.next) as unknown as TestCaseListFilters })
      if (n !== read.current) return
      remember(page)
      setList((current) => ({ ...current, status: 'ready', items: [...current.items, ...page.items.filter((c) => !current.items.some((x) => x.id === c.id))], next: page.nextCursor, total: page.total, groups: page.groups, problem: null, more: false }))
    } catch (error) {
      if (n !== read.current) return
      setList((current) => ({ ...current, status: 'error', problem: testsProblem(error), more: false }))
    }
  }

  const keyOf = (id: string) => list.items.find((c) => c.id === id)?.key ?? null

  async function bulk(change: CasesBulkChange | { delete: true }) {
    if (bulkBusy || selected.size === 0) return
    setBulkBusy(true)
    setBulkDone(null)
    setBulkProblem(null)
    setBulkBack([])
    bulkKept.current = 0
    const { changed, deleted, before, left, error } = await bulkInGroups([...selected], (ids) => client.call('specs.testCases.bulk', { params: { orgId: org.orgId, projectId: project.id }, body: { ids, ...change } }))
    const isPartly = changed + deleted > 0
    const problem = left.length > 0 ? testsProblem(error, keyOf, isPartly) : null
    if (!problem || isPartly) setBulkDone({ changed, deleted })
    if (!('delete' in change)) setBulkBack(casesBackOf(before, change))
    setBulkProblem(problem)
    // a case deleted meanwhile is no longer ticked, so the same change can be applied to the others
    setSelected(new Set(left.filter((id) => !problem?.missing?.includes(id))))
    setBulkBusy(false)
    again()
    if (problem && 'delete' in change) throw error
  }

  /** #1865: each case gets back what it had; one that somebody changed or deleted since stays as it is. */
  async function takeBack() {
    if (bulkBusy || bulkDone === null) return
    setBulkBusy(true)
    setBulkProblem(null)
    let left = bulkBack
    try {
      while (left.length > 0) {
        const { kept = [] } = await client.call('specs.testCases.bulk', { params: { orgId: org.orgId, projectId: project.id }, body: left[0]! })
        bulkKept.current += kept.length
        left = left.slice(1)
      }
      setBulkDone({ ...bulkDone, kept: bulkKept.current })
    } catch (error) {
      setBulkProblem(testsProblem(error, keyOf))
    }
    // what is left goes on with the next press
    setBulkBack(left)
    setBulkBusy(false)
    again()
  }

  /** What the last change of several came to is read, or the next one begins. */
  const said = () => {
    setBulkDone(null)
    setBulkProblem(null)
  }

  // a project without a test has the ways on in its empty place
  const isBare = list.status === 'ready' && list.items.length === 0 && !hasFilters(filters)
  const mayWrite = rights.write && !isBare
  const newCase = () => {
    newButton.current = document.activeElement as HTMLElement | null
    setCreated(null)
    setCreating(true)
  }
  const draft = () => {
    draftButton.current = document.activeElement as HTMLElement | null
    setDrafting(true)
  }
  const importCases = () => {
    setCreated(null)
    setImporting(true)
  }
  const own: OwnInBar = {
    fact: t('specs.tests.list.fact'),
    action: mayWrite && { id: 'new', label: t('specs.tests.new.inBar'), icon: Plus, data: { 'data-new-case-open': '' }, onSelect: newCase },
    entries: [
      mayWrite && draftOn && { id: 'draft', label: t('specs.tests.draft.fromList'), icon: Sparkles, data: { 'data-draft-cases-open': '' }, onSelect: draft },
      mayWrite && importOn && { id: 'import', label: t('specs.tests.import.open'), icon: FileUp, data: { 'data-import-cases-open': '' }, onSelect: importCases },
    ],
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="tests" word="test" own={own}>
      <TestCasesView
        part={onPartsOnly(project)}
        orgSlug={org.slug}
        projectKey={project.key}
        filters={filters}
        list={list}
        rights={rights}
        people={people}
        labelNames={labels.current}
        variants={variants}
        selected={selected}
        collapsed={collapsed}
        now={now}
        bulkBusy={bulkBusy}
        bulkDone={bulkDone}
        onBulkUndo={bulkDone !== null && bulkBack.length > 0 ? () => void takeBack() : undefined}
        bulkProblem={bulkProblem}
        created={created}
        onFilters={(next) => {
          said()
          setFilters(next)
        }}
        onMore={() => void more()}
        onRetry={() => void load(filters)}
        onToggle={(ids, on) => {
          said()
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
          said()
          setSelected(on ? new Set(list.items.map((c) => c.id)) : new Set())
        }}
        onFold={(group, folded) =>
          setCollapsed((current) => {
            const next = new Set(current)
            if (folded) next.add(group)
            else next.delete(group)
            return next
          })
        }
        onFoldAll={(folded) => setCollapsed(folded ? new Set(groupCases(list.items, filters.group, list.groups).map((g) => groupKey(g.value))) : new Set())}
        onBulk={(change) => void bulk(change)}
        onDoneRead={said}
        onProblemRead={() => setBulkProblem(null)}
        onDelete={() => setDeleting(true)}
        onNewCase={newCase}
        whenEmpty={(ways) => <PlaceAfterRequirement place="tests" org={org} project={project} client={client} ways={ways} />}
        draftShown={rights.write && draftOn}
        onDraft={draft}
        importShown={rights.write && importOn}
        onImport={importCases}
      />
      {importing && <ImportCasesDialog orgId={org.orgId} projectId={project.id} client={client} onImported={() => void load(filters)} onClose={() => setImporting(false)} />}
      {drafting && <DraftFromRequirementsDialog orgId={org.orgId} projectId={project.id} client={client} onClose={() => setDrafting(false)} onPick={draftFrom} />}
      {creating && (
        <NewTestCaseDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          people={people}
          variants={variants}
          onClose={() => {
            setCreating(false)
            newButton.current?.focus()
          }}
          onCreated={(answer) => {
            setCreating(false)
            setCreated({ key: answer.testCase.key, number: answer.testCase.number })
            remember({ items: [answer.testCase] })
            again()
            newButton.current?.focus()
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          name="delete-test-cases"
          title={t('specs.tests.delete.title', { count: selected.size })}
          description={t('specs.tests.delete.description', { count: selected.size, keys: list.items.filter((c) => selected.has(c.id)).map((c) => c.key).join(', ') })}
          confirmLabel={t('specs.tests.delete.confirm', { count: selected.size })}
          busyLabel={t('specs.tests.delete.deleting')}
          danger
          describe={(error) => testsProblem(error, keyOf)}
          onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await bulk({ delete: true })
            setDeleting(false)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function TestCasesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <CasesController key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
