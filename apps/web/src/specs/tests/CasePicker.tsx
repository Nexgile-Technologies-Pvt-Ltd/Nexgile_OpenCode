/**
 * The cases of a new run, or of **Edit run** (TST-3.3): the project's Active cases to tick, with search (title or
 * `TC-12`) and a label filter. Draft cases are listed but cannot be ticked (a run takes Active cases only); Deprecated
 * ones are never listed; a case the run has already is not offered again.
 *
 * **Select all** ticks every Active case the filters match, on every page (at most 500, a run's limit), and says how many
 * Draft cases it left out. The picker reads 100 cases a page; **Show more** reads the next.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { SPECS_FILTER_SELECT as SELECT } from '../components/specs-styles'
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { TEST_RUN_LIMITS, type TestCaseListFilters, type TestCasePage, type TestCaseSummary } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { testsProblem, type TestsProblem } from './errors'
import { labelsOfPage } from './model'
import { CaseStatusBadge, FIELD, LabelChips, TestsProblemNotice } from './parts'
import { selectAllOf } from './runs-model'
import { compareNames } from '../by-name'

const SEARCH_SETTLE_MS = 300

export interface PickerState {
  status: 'loading' | 'ready' | 'error'
  items: readonly TestCaseSummary[]
  next: string | null
  active: number
  draft: number
  problem: TestsProblem | null
}

/** What **Select all** did, for its note. */
export interface SelectAllNote {
  picked: number
  skippedDraft: number
  overLimit: number
}

export interface CasePickerViewProps {
  state: PickerState
  q: string
  label: string
  labels: ReadonlyMap<string, string>
  /** Ticked cases: id → key. */
  selected: ReadonlyMap<string, string>
  /** Cases the run has already (Edit run): listed as "In the run", never ticked. */
  inRun: ReadonlySet<string>
  busy: boolean
  selectingAll: boolean
  note: SelectAllNote | null
  /** More controls of a ticked row (the new run's tester of that case). */
  rowExtra?: (c: TestCaseSummary) => ReactNode
  onQuery(q: string): void
  onLabel(label: string): void
  onToggle(c: TestCaseSummary, on: boolean): void
  onSelectAll(): void
  onClear(): void
  onMore(): void
  onRetry(): void
}

export function CasePickerView(props: CasePickerViewProps) {
  const { t } = useTranslation()
  const id = useId()
  const { state, selected, inRun } = props
  // by number, whatever order the pages came in (they are read grouped by status, for the counts)
  const shown = state.items.filter((c) => c.status !== 'deprecated').sort((a, b) => a.number - b.number)
  const labels = [...props.labels].sort((a, b) => compareNames(a[1], b[1]))
  const full = selected.size >= TEST_RUN_LIMITS.executionsPerRun
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-case-picker="">
      <legend className="mb-1 text-label-sm font-medium">{t('specs.tests.picker.legend')}</legend>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-[min(10rem,100%)] flex-1 flex-col gap-1">
          <label htmlFor={`${id}-q`} className="text-label-sm text-foreground/70">{t('specs.tests.filters.search')}</label>
          <input id={`${id}-q`} type="search" className={FIELD} value={props.q} maxLength={TEST_RUN_LIMITS.queryChars} placeholder={t('specs.tests.filters.searchHint')} onChange={(event) => props.onQuery(event.target.value)} data-picker-search="" />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-label`} className="text-label-sm text-foreground/70">{t('specs.tests.field.label')}</label>
          <select id={`${id}-label`} className={`${SELECT} max-w-48`} value={props.label} onChange={(event) => props.onLabel(event.target.value)} data-picker-label="">
            <option value="">{t('specs.tests.filters.any')}</option>
            {labels.map(([labelId, name]) => <option key={labelId} value={labelId}>{name}</option>)}
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy || props.selectingAll || state.active === 0} onClick={props.onSelectAll} data-picker-select-all="">
          {props.selectingAll ? t('specs.tests.picker.selectingAll') : t('specs.tests.picker.selectAll')}
        </SecondaryButton>
        <SecondaryButton className="h-7 px-2 text-label-sm" disabled={props.busy || selected.size === 0} onClick={props.onClear} data-picker-clear="">{t('specs.tests.picker.clear')}</SecondaryButton>
        <p className="text-label-sm" aria-live="polite" data-picker-selected={selected.size}>{t('specs.tests.picker.selected', { count: selected.size })}</p>
      </div>
      {props.note && (
        <p className="text-label-sm text-foreground/80" role="status" data-picker-note={props.note.skippedDraft}>
          {t('specs.tests.picker.allNote', { count: props.note.picked })}
          {props.note.skippedDraft > 0 && <> {t('specs.tests.picker.skippedDraft', { count: props.note.skippedDraft })}</>}
          {props.note.overLimit > 0 && <> {t('specs.tests.picker.overLimit', { count: props.note.overLimit, max: TEST_RUN_LIMITS.executionsPerRun })}</>}
        </p>
      )}
      {state.status === 'loading' && state.items.length === 0 ? (
        <LoadingStatus>{t('specs.tests.picker.loading')}</LoadingStatus>
      ) : state.status === 'error' && state.items.length === 0 ? (
        <TestsProblemNotice problem={state.problem} onRetry={props.onRetry} />
      ) : shown.length === 0 ? (
        <p className="rounded-md border border-dashed border-border p-3 text-label-sm text-foreground/70" data-picker-empty="">
          {props.q.trim() || props.label ? t('specs.tests.picker.noMatch') : t('specs.tests.picker.none')}
        </p>
      ) : (
        <ul className="flex max-h-80 flex-col divide-y divide-border overflow-y-auto rounded-md border border-border" aria-label={t('specs.tests.picker.listLabel')} data-picker-list="">
          {shown.map((c) => {
            const already = inRun.has(c.id)
            const draft = c.status !== 'active'
            const ticked = selected.has(c.id)
            return (
              <li key={c.id} className="flex flex-col gap-1 px-2 py-1.5 text-label-sm" data-picker-case={c.key} data-picker-case-status={c.status}>
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <input
                    id={`${id}-${c.id}`}
                    type="checkbox"
                    className="size-4"
                    checked={ticked || already}
                    disabled={props.busy || draft || already || (!ticked && full)}
                    aria-describedby={draft ? `${id}-draft-hint` : undefined}
                    onChange={(event) => props.onToggle(c, event.target.checked)}
                    data-picker-tick={c.key}
                  />
                  <label htmlFor={`${id}-${c.id}`} className="flex min-w-0 flex-1 flex-wrap items-baseline gap-2">
                    <span className="font-mono">{c.key}</span>
                    <span className="min-w-0 break-words" {...nameProps(c.title, 300)} />
                  </label>
                  {draft && <CaseStatusBadge status={c.status} />}
                  {already && <span className="text-foreground/70" data-picker-in-run="">{t('specs.tests.picker.inRun')}</span>}
                  <LabelChips labels={c.labels} />
                </div>
                {ticked && props.rowExtra?.(c)}
              </li>
            )
          })}
        </ul>
      )}
      {state.draft > 0 && <p id={`${id}-draft-hint`} className="text-label-sm text-foreground/70" data-picker-draft-hint="">{t('specs.tests.picker.draftHint', { count: state.draft })}</p>}
      {state.status === 'error' && state.items.length > 0 && <TestsProblemNotice problem={state.problem} />}
      {state.next && (
        <SecondaryButton className="h-7 self-start px-2 text-label-sm" disabled={state.status === 'loading'} onClick={props.onMore} data-picker-more="">
          {state.status === 'loading' ? t('specs.tests.list.loadingMore') : t('specs.tests.list.more')}
        </SecondaryButton>
      )}
    </fieldset>
  )
}

const NO_VARIANT: readonly string[] = []
const EMPTY: PickerState = { status: 'loading', items: [], next: null, active: 0, draft: 0, problem: null }

/** The picker with its reads; `selected` and `onSelected` belong to the dialog. */
export function CasePicker({
  orgId,
  projectId,
  client,
  selected,
  inRun = new Set(),
  variant = NO_VARIANT,
  busy,
  rowExtra,
  onSelected,
  onSelecting,
}: {
  orgId: string
  projectId: string
  client: SpecsClient
  selected: ReadonlyMap<string, string>
  inRun?: ReadonlySet<string>
  /** SCP-10: the variant the run is for: only the cases for it are listed. */
  variant?: readonly string[]
  busy: boolean
  rowExtra?: (c: TestCaseSummary) => ReactNode
  onSelected(next: Map<string, string>): void
  /** **Select all** reads every page of cases first: until it says false, `selected` is not what the person asked for, and the dialog does not send it. */
  onSelecting(is: boolean): void
}) {
  const [q, setQ] = useState('')
  const [label, setLabel] = useState('')
  const [state, setState] = useState<PickerState>(EMPTY)
  const [selectingAll, setSelectingAll] = useState(false)
  const [note, setNote] = useState<SelectAllNote | null>(null)
  const forVariant = variant.join(',')
  const labels = useRef(new Map<string, string>())
  const read = useRef(0)
  const picking = useRef(0)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const query = useCallback((cursor?: string | null): TestCaseListFilters => ({ limit: 100, groupBy: 'status', ...(q.trim() ? { q: q.trim() } : {}), ...(label ? { label } : {}), ...(forVariant ? { variant: forVariant } : {}), ...(cursor ? { cursor } : {}) }) as TestCaseListFilters, [q, label, forVariant])

  const load = useCallback(
    async (cursor: string | null = null) => {
      const n = cursor ? read.current : ++read.current
      setState((s) => ({ ...s, status: 'loading', problem: null }))
      try {
        const page = await client.call('specs.testCases.list', { params: { orgId, projectId }, query: query(cursor) })
        if (!alive.current || n !== read.current) return
        for (const l of labelsOfPage(page)) labels.current.set(l.id, l.name)
        const count = (status: string) => page.groups.find((g) => g.value === status)?.count ?? 0
        setState((s) => ({
          status: 'ready',
          items: cursor ? [...s.items, ...page.items.filter((c) => !s.items.some((x) => x.id === c.id))] : page.items,
          next: page.nextCursor,
          active: count('active'),
          draft: count('draft'),
          problem: null,
        }))
      } catch (error) {
        if (!alive.current || n !== read.current) return
        setState((s) => ({ ...s, status: 'error', problem: testsProblem(error) }))
      }
    },
    [client, orgId, projectId, query],
  )

  useEffect(() => {
    const timer = setTimeout(() => void load(), q ? SEARCH_SETTLE_MS : 0)
    return () => clearTimeout(timer)
  }, [load, q])

  // for another variant other cases are ticked (the dialog takes the ones before back): a **Select all** that still reads
  // for the variant before does not tick them again, and its note no longer says how many are
  const selecting = useRef(onSelecting)
  selecting.current = onSelecting
  useEffect(() => {
    picking.current++
    setNote(null)
    setSelectingAll(false)
    selecting.current(false)
  }, [forVariant])

  async function selectAll() {
    if (selectingAll) return
    const mine = ++picking.current
    const stands = () => alive.current && mine === picking.current
    setSelectingAll(true)
    onSelecting(true)
    setNote(null)
    try {
      // every Active case the filters match, on every page, up to the run's limit and the ones the run has already
      const ids: string[] = []
      const keys = new Map<string, string>()
      let cursor: string | null = null
      const room = TEST_RUN_LIMITS.executionsPerRun + inRun.size
      do {
        const page: TestCasePage = await client.call('specs.testCases.list', {
          params: { orgId, projectId },
          query: { ...query(cursor), status: 'active', groupBy: 'none' } as TestCaseListFilters,
        })
        for (const c of page.items) {
          if (inRun.has(c.id)) continue
          ids.push(c.id)
          keys.set(c.id, c.key)
        }
        cursor = page.nextCursor
      } while (cursor && ids.length <= room)
      if (!stands()) return
      const all = selectAllOf(ids, state.draft)
      onSelected(new Map(all.ids.map((id) => [id, keys.get(id) ?? ''])))
      setNote({ picked: all.ids.length, skippedDraft: all.skippedDraft, overLimit: all.overLimit })
    } catch (error) {
      if (stands()) setState((s) => ({ ...s, problem: testsProblem(error), status: s.items.length > 0 ? 'error' : s.status }))
    } finally {
      if (stands()) {
        setSelectingAll(false)
        onSelecting(false)
      }
    }
  }

  return (
    <CasePickerView
      state={state}
      q={q}
      label={label}
      labels={labels.current}
      selected={selected}
      inRun={inRun}
      busy={busy}
      selectingAll={selectingAll}
      note={note}
      {...(rowExtra ? { rowExtra } : {})}
      onQuery={(next) => {
        setQ(next)
        setNote(null)
      }}
      onLabel={(next) => {
        setLabel(next)
        setNote(null)
      }}
      onToggle={(c, on) => {
        const next = new Map(selected)
        if (on) next.set(c.id, c.key)
        else next.delete(c.id)
        onSelected(next)
        setNote(null)
      }}
      onSelectAll={() => void selectAll()}
      onClear={() => {
        onSelected(new Map())
        setNote(null)
      }}
      onMore={() => state.next && void load(state.next)}
      onRetry={() => void load()}
    />
  )
}
