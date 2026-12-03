/**
 * The table page's controller (SPC-11 steps 2, 3, 7 and 8), shared by a project's Work items tab and "My work":
 *
 * - the view in the address (`?view=…&status=…&group=…&sort=…`, written with `history.replaceState` on each change,
 *   so a copied link, a reload and the sign-in's `returnTo` all show the same rows);
 * - saved views: open, save as, save changes, delete, fix an outdated one;
 * - the rows (`TableStore`), selection and the bulk bar, inline edits with the Blocked reason dialog, and the message
 *   of a write that failed ("Your change was not saved" with **Try again**);
 * - live updates from the project's event stream, shared with the rest of the page (`onProjectEvent`): changed items
 *   are gathered for 500 ms and read again; while the stream is down the page says "Live updates paused" and reads
 *   the rows again when it is back. "My work" spans projects and has no stream: it reads again every minute and when
 *   the person comes back to the tab.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { SavedView, SpecProjectDetail, WorkItemListItem } from '@nexgile/platform-client'
import { subscribeProjectEvents } from '@nexgile/spec-editor/collab/events'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { workItemProblem } from '../items/errors'
import { itemRights } from '../items/model'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { onProjectEvent } from '../versions/store'
import { CheckAgainstCode } from '../agent/CheckPanel'
import { BulkBar } from './BulkBar'
import type { CellActions, ItemChange, TableLookups } from './cells'
import { FiltersBar } from './FiltersBar'
import { createLiveBatcher, eventKind } from './model/live'
import { COLUMNS, DEFAULT_COLUMNS, fieldsFor, MY_WORK_CHOICES, MY_WORK_COLUMNS, nextSort, TABLE_COLUMNS, toggleColumn, type CellEdit, type ColumnChoice } from './model/columns'
import { builtInState, EMPTY_VIEW_STATE, isTableBuiltIn, MY_WORK_DEFAULT, readViewSearch, sameQuery, savedQueryOf, viewSearch, type ViewState } from './model/query-url'
import { hasOwnQuery, layoutOf, openSaved, viewChanged } from './model/saved-views'
import { rowsOf, withProjectRows } from './model/sections'
import { clickRow, headerState, NO_SELECTION, selectedInOrder, toggleAll, type Selection } from './model/selection'
import { TableStore, type TableClient } from './model/table-store'
import { TableView, type TableRow } from './TableView'
import { ViewsBar } from './ViewsBar'

/** How often "My work" reads its rows again (and on focus). */
export const MY_WORK_REFRESH_MS = 60_000

const ALL_EDITS: ReadonlySet<CellEdit> = new Set(['status', 'priority', 'type', 'assignee', 'phase', 'labels', 'startDate', 'dueDate'])
/** "My work" edits what belongs to the item itself (people and phases are each project's). */
const MY_WORK_EDITS: ReadonlySet<CellEdit> = new Set(['status', 'priority', 'type', 'labels', 'startDate', 'dueDate'])

export interface ViewsWorkspaceProps {
  org: CurrentOrg
  /** null: "My work". */
  project: SpecProjectDetail | null
  client: TableClient
  lookups: TableLookups
  /** Phases changed (an event): read them again. */
  onPhasesChanged?(): void
  /** SPC-02's `subscribeProjectEvents` (tests pass a fake). */
  subscribe?: typeof subscribeProjectEvents
  /** The address's query when the page opened (tests; the browser's own otherwise). */
  search?: string
  /** Tests: the table's size before the browser measures it. */
  initialRect?: { width: number; height: number }
  /** Tests: the store (with a fake client). */
  store?: TableStore
}

function currentSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

/** The first state of the page: the link's own filters, else the view it names (resolved once views are read), else the default. */
export function initialViewState(search: string, myWork: boolean): { state: ViewState; refused: string[]; pending: string | null } {
  const { state, refused } = readViewSearch(search)
  if (hasOwnQuery(search)) return { state, refused, pending: null }
  if (myWork) {
    if (state.view === 'all') return { state: { ...EMPTY_VIEW_STATE, view: 'all' }, refused, pending: null }
    if (state.view) return { state: { ...MY_WORK_DEFAULT, view: state.view }, refused, pending: state.view }
    return { state: MY_WORK_DEFAULT, refused, pending: null }
  }
  if (isTableBuiltIn(state.view)) return { state: builtInState(state.view), refused, pending: null }
  return { state: { ...EMPTY_VIEW_STATE, view: state.view }, refused, pending: state.view }
}

export function ViewsWorkspace(props: ViewsWorkspaceProps) {
  const { t } = useTranslation()
  const { org, project, client, lookups } = props
  const myWork = project === null
  const id = useId()
  const store = useMemo(() => props.store ?? new TableStore(client, { orgId: org.orgId, projectId: project?.id ?? null }), [props.store, client, org.orgId, project?.id])
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const canEdit = project ? itemRights(project.allowed).edit : true
  // SAG-08: Check against code, under the heading of a project's list
  const [checking, setChecking] = useState(false)
  const checkSpecs = useMemo(() => [...lookups.specs].map(([specId, s]) => ({ id: specId, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)), [lookups.specs])
  const onProposalDecided = useCallback(() => void store.refresh(), [store])
  const fallbackColumns = myWork ? MY_WORK_COLUMNS : DEFAULT_COLUMNS
  const base = useCallback((view: string | null): ViewState => {
    if (myWork) return view === 'all' ? { ...EMPTY_VIEW_STATE, view: 'all' } : MY_WORK_DEFAULT
    return builtInState(isTableBuiltIn(view) ? view : 'all')
  }, [myWork])

  // ── the view in the address ─────────────────────────────────────────────────
  const [first] = useState(() => initialViewState(props.search ?? currentSearch(), myWork))
  const [state, setStateRaw] = useState<ViewState>(first.state)
  const [pending, setPending] = useState<string | null>(first.pending)
  const [refused, setRefused] = useState<string[]>(first.refused)
  const [columns, setColumns] = useState<ColumnChoice[]>(() => fallbackColumns.map((c) => ({ id: c, width: COLUMNS[c].width })))
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  const [outdatedId, setOutdatedId] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection>(NO_SELECTION)
  const setState = useCallback((next: ViewState) => {
    setStateRaw(next)
    setRefused([])
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || pending) return
    // My work's default keeps the address bare (`/my-work`, as links to it read), so no filters at all there is `?view=all`
    const bare = myWork && !state.view && sameQuery(state, MY_WORK_DEFAULT) && state.group === MY_WORK_DEFAULT.group
    const search = bare ? '' : viewSearch(state) || (myWork ? '?view=all' : '')
    const url = `${window.location.pathname}${search}${window.location.hash}`
    if (url !== `${window.location.pathname}${window.location.search}${window.location.hash}`) window.history.replaceState(window.history.state, '', url)
  }, [state, pending, myWork])

  // ── saved views ─────────────────────────────────────────────────────────────
  const [views, setViews] = useState<SavedView[] | null>(null)
  const [viewBusy, setViewBusy] = useState(false)
  const [viewProblem, setViewProblem] = useState<SpecsProblem | null>(null)
  const loadViews = useCallback(async (): Promise<SavedView[] | null> => {
    try {
      const out = project
        ? await client.call('specs.views.list', { params: { orgId: org.orgId, projectId: project.id } })
        : await client.call('specs.views.myWorkList', { params: { orgId: org.orgId } })
      setViews(out.items)
      return out.items
    } catch {
      setViews((v) => v ?? [])
      return null
    }
  }, [client, org.orgId, project])
  useEffect(() => {
    void loadViews()
  }, [loadViews])

  const openView = useCallback((view: SavedView) => {
    const opened = openSaved(view, base(null), fallbackColumns)
    setState(opened.state)
    setColumns(opened.columns)
    setCollapsed(new Set(opened.collapsed))
    setOutdatedId(opened.outdated ? view.id : null)
    setSelection(NO_SELECTION)
  }, [base, fallbackColumns, setState])

  // a view named by the link: open it once the views are read; one the person cannot see opens the built-in view
  useEffect(() => {
    if (views === null) return
    if (pending) {
      const found = views.find((v) => v.id === pending)
      if (found) openView(found)
      else setStateRaw({ ...base(null), view: null })
      setPending(null)
      return
    }
    if (state.view && !isTableBuiltIn(state.view) && state.view !== 'all' && !views.some((v) => v.id === state.view)) setStateRaw((s) => ({ ...s, view: null }))
  }, [views, pending, base, openView, state.view])

  const open = views?.find((v) => v.id === state.view) ?? null
  const changed = open ? viewChanged(open, state, columns, fallbackColumns) : false

  const viewCall = async (run: () => Promise<unknown>): Promise<boolean> => {
    setViewBusy(true)
    setViewProblem(null)
    try {
      await run()
      return true
    } catch (error) {
      setViewProblem(specsProblem(error))
      return false
    } finally {
      setViewBusy(false)
    }
  }
  const layout = () => layoutOf(state, columns, collapsed)
  const onSaveAs = (name: string, shared: boolean) =>
    viewCall(async () => {
      const body = { name, kind: 'table' as const, query: savedQueryOf(state), layout: layout() }
      const made = project
        ? await client.call('specs.views.create', { params: { orgId: org.orgId, projectId: project.id }, body: { ...body, ...(shared ? { shared: true } : {}) } })
        : await client.call('specs.views.myWorkCreate', { params: { orgId: org.orgId }, body })
      await loadViews()
      setStateRaw((s) => ({ ...s, view: made.id }))
      setOutdatedId(null)
    })
  const onSaveChanges = () =>
    open &&
    void viewCall(async () => {
      await client.call('specs.views.update', { params: { orgId: org.orgId, viewId: open.id }, body: { query: savedQueryOf(state), layout: layout() } })
      setOutdatedId(null)
      await loadViews()
    })
  const onFix = () =>
    open &&
    void viewCall(async () => {
      await client.call('specs.views.update', { params: { orgId: org.orgId, viewId: open.id }, body: { query: savedQueryOf(state) } })
      setOutdatedId(null)
      await loadViews()
    })
  const onDelete = () =>
    open
      ? viewCall(async () => {
          await client.call('specs.views.delete', { params: { orgId: org.orgId, viewId: open.id } })
          setState(base(null))
          setOutdatedId(null)
          await loadViews()
        })
      : Promise.resolve(false)
  const onOpen = (viewId: string) => {
    setViewProblem(null)
    const saved = views?.find((v) => v.id === viewId)
    if (saved) return openView(saved)
    setState(base(viewId))
    setColumns(fallbackColumns.map((c) => ({ id: c, width: COLUMNS[c].width })))
    setCollapsed(new Set())
    setOutdatedId(null)
    setSelection(NO_SELECTION)
  }

  // ── the rows ────────────────────────────────────────────────────────────────
  const fields = useMemo(() => fieldsFor(columns.map((c) => c.id), state.sort), [columns, state.sort])
  const group = myWork ? null : state.group
  useEffect(() => {
    if (pending) return
    store.setQuery({ filters: state.filters, sort: state.sort, group, fields }, collapsed)
  }, [store, state.filters, state.sort, group, fields, collapsed, pending])
  const queryKey = `${viewSearch({ ...state, view: null })}`
  useEffect(() => setSelection(NO_SELECTION), [queryKey])

  const baseRows = useMemo(() => rowsOf(snap.sections, group !== null), [snap.sections, group])
  const rows: TableRow[] = myWork ? withProjectRows(baseRows, state.sort, lookups.projects) : baseRows
  const order = useMemo(() => [...new Set(baseRows.flatMap((r) => (r.kind === 'item' ? [r.item.id] : [])))], [baseRows])

  // ── live updates ────────────────────────────────────────────────────────────
  const [paused, setPaused] = useState(false)
  const latest = useRef({ store, onPhasesChanged: props.onPhasesChanged })
  latest.current = { store, onPhasesChanged: props.onPhasesChanged }
  const projectId = project?.id ?? null
  useEffect(() => {
    if (!projectId) return
    const batcher = createLiveBatcher((batch) => {
      const s = latest.current.store
      if (batch.reload) void s.refresh()
      else if (batch.items.size > 0 || batch.phases) void s.recheck(batch.items)
      if (batch.phases || batch.reload) latest.current.onPhasesChanged?.()
    })
    let dropped = false
    const stop = onProjectEvent(
      org.orgId,
      projectId,
      (event) => {
        const kind = eventKind(event)
        if (kind === 'item') batcher.item(event.objectId)
        else if (kind === 'phase') batcher.phase()
      },
      props.subscribe ?? subscribeProjectEvents,
      (status) => {
        if (status === 'open') {
          if (dropped) batcher.reload()
          dropped = false
          setPaused(false)
        } else if (status === 'reconnecting' || status === 'closed') {
          dropped = true
          setPaused(true)
        }
      },
    )
    return () => {
      batcher.stop()
      stop()
    }
  }, [org.orgId, projectId, props.subscribe])
  usePeriodicRefresh(() => {
    if (myWork) void store.refresh()
  }, MY_WORK_REFRESH_MS)

  // ── edits ───────────────────────────────────────────────────────────────────
  const [blocking, setBlocking] = useState<WorkItemListItem | null>(null)
  const [reason, setReason] = useState('')
  const actions: CellActions = {
    orgSlug: org.slug,
    lookups,
    editable: !canEdit ? new Set() : myWork ? MY_WORK_EDITS : ALL_EDITS,
    saving: snap.saving,
    onEdit: (item: WorkItemListItem, change: ItemChange, shown: Partial<WorkItemListItem>) => void store.edit(item.id, change, shown),
    onBlock: (item: WorkItemListItem) => {
      setReason('')
      setBlocking(item)
    },
  }
  const selectable = !myWork && canEdit
  const selectedIds = selectedInOrder(selection, order)

  const failure = snap.failure
  const failureWords = (): string => {
    if (!failure) return ''
    if (failure.kind === 'notSaved') return t('specs.views.errors.notSaved')
    if (failure.kind === 'conflict') return failure.keys.length > 1 || snap.bulkBusy ? t('specs.views.errors.bulkStale', { keys: failure.keys.join(', ') }) : t('specs.views.errors.conflict', { key: failure.keys[0] ?? '' })
    const p = workItemProblem(failure.error)
    return t(p.key, p.values)
  }
  const choices = myWork ? MY_WORK_CHOICES : TABLE_COLUMNS
  const itemCount = baseRows.filter((r) => r.kind === 'item').length
  const empty = snap.status === 'ready' && itemCount === 0 && (group !== null ? snap.total === 0 : snap.sections.every((s) => s.complete))
  // "My work"'s own default (not Done or Canceled) is not a filter the person chose
  const filtered = Object.keys(state.filters).length > 0 && !(myWork && sameQuery(state, MY_WORK_DEFAULT))

  return (
    <section aria-labelledby={`${id}-heading`} className="flex min-w-0 flex-col gap-3" data-work-item-views={myWork ? 'my-work' : 'project'}>
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 id={`${id}-heading`} className="text-label-lg font-semibold">{myWork ? t('specs.views.myWork.listTitle') : t('specs.workItems.list.title')}</h2>
        {snap.total !== null && <span className="text-label-sm text-foreground/70" data-views-total={snap.total}>{t('specs.views.total', { count: snap.total })}</span>}
        {project && (
          <SecondaryButton className="ml-auto" aria-expanded={checking} onClick={() => setChecking((v) => !v)} data-check-against-code="">
            {t('specs.agent.check.open')}
          </SecondaryButton>
        )}
      </div>
      {project && checking && (
        <CheckAgainstCode
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectId={project.id}
          projectKey={project.key}
          specs={checkSpecs}
          initialSpecId={state.filters.specId?.length === 1 ? (state.filters.specId[0] ?? null) : null}
          canDecide={canEdit}
          onDecided={onProposalDecided}
          onClose={() => setChecking(false)}
        />
      )}
      <ViewsBar
        builtIns={myWork ? [{ id: 'open', label: t('specs.views.builtIns.open') }, { id: 'all', label: t('specs.views.builtIns.allMine') }] : [{ id: 'all', label: t('specs.views.builtIns.all') }, { id: 'mine', label: t('specs.views.builtIns.mine') }, { id: 'blocked', label: t('specs.views.builtIns.blocked') }]}
        views={views}
        openId={state.view ?? (myWork ? (sameQuery(state, MY_WORK_DEFAULT) ? 'open' : '') : sameQuery(state, EMPTY_VIEW_STATE) && !state.group ? 'all' : '')}
        open={open}
        changed={changed}
        outdated={outdatedId !== null && outdatedId === state.view}
        shareable={!myWork}
        canShare={canEdit}
        busy={viewBusy}
        problem={viewProblem}
        onOpen={onOpen}
        onSaveAs={onSaveAs}
        onSaveChanges={onSaveChanges}
        onDelete={onDelete}
        onFix={onFix}
      />
      {refused.length > 0 && <Notice tone="info">{t('specs.views.errors.linkRefused', { names: refused.join(', ') })}</Notice>}
      <FiltersBar
        state={state}
        onChange={(next) => setState(next)}
        myWork={myWork}
        people={lookups.people}
        phases={lookups.phases}
        columns={columns}
        choices={choices}
        onToggleColumn={(c) => setColumns((cols) => toggleColumn(cols, c))}
      />
      {paused && <div data-live-paused=""><Notice tone="info">{t('specs.views.liveUpdatesPaused')}</Notice></div>}
      {failure && (
        <div className="flex flex-wrap items-center gap-2" data-views-failure={failure.kind}>
          <Notice>{failureWords()}</Notice>
          {failure.retry && <PrimaryButton onClick={failure.retry} data-views-retry="">{t('specs.views.tryAgain')}</PrimaryButton>}
          <SecondaryButton onClick={() => store.dismissFailure()} data-views-dismiss="">{t('specs.views.dismiss')}</SecondaryButton>
        </div>
      )}
      {selectable && selectedIds.length > 0 && (
        <BulkBar
          count={selectedIds.length}
          busy={snap.bulkBusy}
          people={lookups.people}
          phases={lookups.phases}
          onApply={async (set) => {
            const ok = await store.bulk(selectedIds, set)
            if (ok) setSelection(NO_SELECTION)
            return ok
          }}
          onClear={() => setSelection(NO_SELECTION)}
        />
      )}
      {(snap.status === 'loading' || pending) && <SkeletonRows rows={6} label={t('specs.workItems.list.loading')} />}
      {snap.status === 'error' && !pending && <SpecsProblemNotice problem={workItemProblem(snap.error)} onRetry={() => void store.refresh()} />}
      {snap.truncated && <Notice tone="info">{t('specs.views.groupsTruncated')}</Notice>}
      {empty && !pending && (
        <p className="rounded-lg border border-dashed border-border p-6 text-label-sm text-foreground/70" data-work-items-empty="">
          {filtered ? t('specs.workItems.list.noMatch') : myWork ? t('specs.views.myWork.empty') : t('specs.workItems.list.empty')}
        </p>
      )}
      {snap.status === 'ready' && !pending && !empty && (
        <TableView
          label={myWork ? t('specs.views.myWork.listTitle') : t('specs.workItems.list.title')}
          columns={columns}
          rows={rows}
          sort={state.sort}
          groupBy={group}
          selection={selectable ? selection : null}
          order={order}
          headerCheck={headerState(selection, order)}
          actions={actions}
          onSort={(c) => {
            const key = COLUMNS[c].sort
            if (key) setState({ ...state, sort: nextSort(state.sort, key) })
          }}
          onResize={(c, w) => setColumns((cols) => cols.map((x) => (x.id === c ? { ...x, width: w } : x)))}
          onToggleGroup={(sectionId) => setCollapsed((s) => {
            const next = new Set(s)
            if (next.has(sectionId)) next.delete(sectionId)
            else next.add(sectionId)
            return next
          })}
          onLoadMore={(sectionId) => void store.loadMore(sectionId)}
          onSelect={(itemId, shift) => setSelection((s) => clickRow(s, itemId, order, shift))}
          onSelectAll={() => setSelection((s) => toggleAll(s, order))}
          {...(props.initialRect ? { initialRect: props.initialRect } : {})}
        />
      )}
      {blocking && (
        <SettingsDialog
          title={t('specs.views.blockTitle', { key: blocking.key })}
          name="block-item"
          onClose={() => setBlocking(null)}
          onSubmit={() => {
            const why = reason.trim()
            if (!why) return
            void store.edit(blocking.id, { status: 'blocked', blockedReason: why }, { status: 'blocked', blockedReason: why })
            setBlocking(null)
          }}
          actions={
            <>
              <SecondaryButton onClick={() => setBlocking(null)}>{t('specs.views.cancel')}</SecondaryButton>
              <PrimaryButton type="submit" disabled={!reason.trim()} data-block-submit="">{t('specs.workItems.page.setBlocked')}</PrimaryButton>
            </>
          }
        >
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-reason`} className="text-label-sm font-medium">{t('specs.workItems.page.blockedReason')}</label>
            <textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} required rows={3} className="rounded-md border border-border bg-background px-3 py-2 text-label-sm" data-block-reason="" />
          </div>
        </SettingsDialog>
      )}
    </section>
  )
}
