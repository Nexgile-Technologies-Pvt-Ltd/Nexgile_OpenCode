/**
 * The views' controller (SPC-11 steps 2 to 8), shared by a project's Work items tab (table, board and roadmap, one
 * page each) and "My work" (the table):
 *
 * - the view in the address (`?view=…&status=…&group=…&sort=…`, written with `history.replaceState` on each change,
 *   so a copied link, a reload and the sign-in's `returnTo` all show the same rows);
 * - saved views: open, save as, save changes, delete, fix an outdated one;
 * - the rows (`TableStore`), selection and the bulk bar, inline edits with the Blocked reason dialog, and the message
 *   of a write that failed ("Your change was not saved" with **Try again**);
 * - live updates from the project's event stream, shared with the rest of the page (`onProjectEvent`): changed items
 *   are gathered for 500 ms and read again; while the stream is down the page says "Live updates paused" and reads
 *   the rows again when it is back. "My work" spans projects and has no stream: it reads again every minute and when
 *   the person comes back to the tab;
 * - the board's moves (drop or "Move to…") and the roadmap's dates (drag, keys or typed), with the same message when
 *   one fails; the views bar opens a view of another page on its own page (`/items`, `/items/board`, `/items/roadmap`);
 * - WRK-1, with the new screens: an item opens beside the table, the board, the roadmap or "My work" (`ItemSheet`). The next and the
 *   previous one are those of the list as it is shown; what is changed there shows in its row at once, and the row stays where it
 *   is until the person goes on (`TableStore.hold`);
 * - WRK-4, with the new screens: a project's items open **By phase**, as a list of quiet rows (`use-work-list.ts`, `ListView.tsx`), and
 *   the table is one press away. A phase that work goes on in says which item is next (CWK-8). The page has one line of tools, and its heading is the page's bar (`WorkBar.tsx`).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ListTodo, ScanLine, X } from 'lucide-react'
import { ViewLayout, type MoveWorkItemBody, type SavedView, type SpecProjectDetail, type WorkItemDetail, type WorkItemListItem, type WorkItemPhase } from '@nexgile/platform-client'
import { subscribeProjectEvents } from '@nexgile/spec-editor/collab/events'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useFlag } from '../../shell/flags'
import { currentPath, navigateShell, onEveryMove } from '../../shell/router'
import { FoundSaid } from '../components/FoundSaid'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { keepSheet, useSheet, withSheet } from '../components/sheet-address'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useNewScreens } from '../hooks/useNewScreens'
import { NothingFound } from '../help/NothingFound'
import { filterNames } from './filter-names'
import { workItemProblem } from '../items/errors'
import { ItemLink, itemSheet } from '../items/ItemLink'
import { ItemSheet } from '../items/ItemSheet'
import { useItemMemories } from '../items/item-memory'
import { NextItem, saysNext } from '../items/next/NextItem'
import { nextOfPhase } from '../items/next/next-words'
import { useNextAnswer, useNextRun } from '../items/next/use-next'
import type { ItemLookups } from '../items/use-item-lookups'
import { detailString } from '../../shell/errors'
import { useConfirmDone } from '../items/DoneWaitsDialog'
import { itemRights } from '../items/model'
import { useModelWords } from '../model-words/use-model-words'
import { seesLess } from '../permissions'
import { checkOf, cloudRunPath, epicsPath, workItemsPath, withCheck } from '../paths'
import type { ItemFeature } from '../items/NewWorkItem'
import type { ProjectPerson } from '../project-people'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { onProjectEvent } from '../versions/store'
import { CheckAgainstCode } from '../agent/CheckPanel'
import { ExportCsvButton, ExportCsvProblem, useCsvExport, type ExportClient } from './ExportCsv'
import { BoardView } from './BoardView'
import { BulkBar } from './BulkBar'
import { addToChat, addToChatShown } from '../agent/chat/add-to-chat'
import { refOfItem } from '../agent/chat/references'
import type { CellActions, ItemChange, TableLookups } from './cells'
import { FiltersBar, type ContextTargetsSource } from './FiltersBar'
import { BOARD_FOLDED, BOARD_PAGE, boardColumns, boardField, CARD_FIELDS, cardsInOrder, foldedColumns, lanesOf } from './model/board-model'
import { createLiveBatcher, eventKind } from './model/live'
import { COLUMNS, DEFAULT_COLUMNS, fieldsFor, LIST_COLUMNS, MY_WORK_CHOICES, MY_WORK_COLUMNS, nextSort, TABLE_COLUMNS, toggleColumn, type CellEdit, type ColumnChoice, type TableColumnId } from './model/columns'
import { BUILT_IN_KINDS, builtInState, DEFAULT_BUILT_IN, EMPTY_VIEW_STATE, isBuiltIn, MY_WORK_DEFAULT, readViewSearch, sameQuery, savedQueryOf, unscheduledFilters, viewSearch, type ViewKind, type ViewState } from './model/query-url'
import { layoutRoadmap, shiftAnchor, todayOf, windowFilter, windowOf } from './model/roadmap-layout'
import { hasOwnQuery, layoutOf, openSaved, otherLook, savedFoldsOf, viewChanged } from './model/saved-views'
import { keepFolds, readingOrder, type ListGroup } from './model/by-phase'
import { NONE, rowsOf, withProjectRows, type Section, type Stray } from './model/sections'
import { clickRow, headerState, NO_SELECTION, selectedInOrder, toggleAll, type Selection } from './model/selection'
import { TableStore, type MoveTarget, type TableClient, type TableSnapshot } from './model/table-store'
import { ListView } from './ListView'
import { MoveToPhaseDialog } from './MoveToPhaseDialog'
import { PhasesDialog } from './PhasesDialog'
import { RoadmapView, type ScheduleChange } from './RoadmapView'
import { groupName, TableView, type TableRow } from './TableView'
import { KindsNav } from './KindsNav'
import { ViewsBar } from './ViewsBar'
import { useNeighbours } from './use-neighbours'
import { useWorkList } from './use-work-list'
import { WorkBar } from './WorkBar'
import { pickerKinds } from '../items/context-model'
import { isStatusId, statusChange, statusChoices } from '../items/statuses'

/** How often "My work" reads its rows again (and on focus). */
export const MY_WORK_REFRESH_MS = 60_000
/** How long the stream is down before the page says so. */
export const PAUSED_AFTER_MS = 1_000

const ALL_EDITS: ReadonlySet<CellEdit> = new Set(['status', 'priority', 'type', 'assignee', 'phase', 'labels', 'startDate', 'dueDate'])
/** "My work" edits what belongs to the item itself (people and phases are each project's). */
const MY_WORK_EDITS: ReadonlySet<CellEdit> = new Set(['status', 'priority', 'type', 'labels', 'startDate', 'dueDate'])
const NOTHING_EDITED: ReadonlySet<CellEdit> = new Set()

/** WRK-4: what a row of the list says besides its columns. */
const LIST_FIELDS = ['title', 'status', 'blockedReason', 'dueDate', 'waitsFor', 'agentRun', 'phaseId'] as const
/** The counts of the phases are read again this long after the last change. */
const PHASES_AFTER_MS = 250
const NO_PHASES: readonly WorkItemPhase[] = []

/** What a roadmap bar needs. */
const ROADMAP_FIELDS = ['title', 'status', 'startDate', 'dueDate', 'phaseId', 'assigneeId', 'assigneeName', 'specId', 'waitsFor'] as const
const UNSCHEDULED_PAGE = 50
/** Columns a board reads at once (status has seven; people can be many more). */
const BOARD_FIRST_COLUMNS = 30

/** The stores of a page: the table's or board's rows; the roadmap's chart and its "Unscheduled" list. */
export interface ViewsStores {
  main: TableStore
  unscheduled: TableStore | null
}

export function storesFor(client: TableClient, scope: { orgId: string; projectId: string | null }, kind: ViewKind): ViewsStores {
  if (kind === 'board') return { main: new TableStore(client, scope, { pageSize: BOARD_PAGE, firstSections: BOARD_FIRST_COLUMNS, keepsPlace: false }), unscheduled: null }
  if (kind === 'roadmap') return { main: new TableStore(client, scope, { readAll: true, keepsPlace: false }), unscheduled: new TableStore(client, scope, { pageSize: UNSCHEDULED_PAGE, keepsPlace: false }) }
  return { main: new TableStore(client, scope), unscheduled: null }
}

/** The tab and the heading of each kind of view. */
const KIND_TITLES: Readonly<Record<ViewKind, string>> = { table: 'specs.workItems.list.title', board: 'specs.views.kinds.board', roadmap: 'specs.views.kinds.roadmap' }
const NO_SNAPSHOT: TableSnapshot = { status: 'ready', error: null, sections: [], total: null, truncated: false, cutOff: false, saving: new Set(), failure: null, bulkBusy: false, stray: null }
const noSubscribe = () => () => {}
const visitOf = (state: unknown): number => {
  const visit = (state as { listVisit?: unknown } | null)?.listVisit
  return typeof visit === 'number' ? visit : 0
}
const noSnapshot = () => NO_SNAPSHOT

export interface ViewsWorkspaceProps {
  org: CurrentOrg
  /** null: "My work". */
  project: SpecProjectDetail | null
  client: TableClient
  /** WI-6: the client that downloads the table's CSV (the page passes the tab's own); without one, no Export CSV. */
  exportClient?: ExportClient
  lookups: TableLookups
  /** Phases changed (an event): read them again. */
  onPhasesChanged?(): void | Promise<void>
  /** WI-4: the project's statuses changed (an event): read them again. */
  onStatusesChanged?(): void
  /** SPC-02's `subscribeProjectEvents` (tests pass a fake). */
  subscribe?: typeof subscribeProjectEvents
  /** The address's query when the page opened (tests; the browser's own otherwise). */
  search?: string
  /** Tests: the table's size before the browser measures it. */
  initialRect?: { width: number; height: number }
  /** Tests: the stores (with a fake client). */
  stores?: ViewsStores
  /** The page: the table (and "My work"), the board or the roadmap. */
  kind?: ViewKind
  /** The project's phases with their dates and order (the roadmap's lanes and bands, the phases dialog). */
  phases?: readonly WorkItemPhase[]
  /** WRK-4: whether they were read; the list waits for them, because they decide what is folded. */
  phasesRead?: boolean
  /** They could not be read: the page says so, instead of offering to make the first ones. */
  phasesFailed?: boolean
  /** WRK-4, on the new screens: where the bar of the page goes, and what a new item can be given. */
  bar?: { slot: HTMLElement | null; features: readonly ItemFeature[]; assignees: readonly ProjectPerson[] }
  /** More buttons beside the views, before Export CSV. */
  headerActions?: ReactNode
  /** HLP-3: what the project's views show while it has no item (new screens). */
  whenEmpty?: ReactNode
  /** Tests: today (the roadmap opens on it). */
  today?: string
}

function currentSearch(): string {
  return typeof window === 'undefined' ? '' : window.location.search
}

/**
 * The first state of the page: the link's own filters, else the view it names (resolved once views are read), else the
 * page's default. A built-in view of another page (`?view=board` on the table) opens this page's own.
 */
export function initialViewState(search: string, myWork: boolean, kind: ViewKind = 'table', newScreens = false): { state: ViewState; refused: string[]; pending: string | null } {
  const { state, refused } = readViewSearch(search)
  // WRK-4: By phase is what a project's items open with; a link that only filters shows them in the same way, one that asks for the table alone gets it
  const byPhase = newScreens && !myWork && kind === 'table'
  const opened = new URLSearchParams(search).get('look') === 'table' ? 'all' : 'phase'
  const isPlain = state.view === null && !state.group && !state.look && state.sort.length === 0
  if (hasOwnQuery(search)) return { state: byPhase && isPlain ? { ...builtInState(opened), filters: state.filters } : state, refused, pending: null }
  if (byPhase && state.view === null) return { state: builtInState(opened), refused, pending: null }
  if (myWork) {
    if (state.view === 'all') return { state: { ...EMPTY_VIEW_STATE, view: 'all' }, refused, pending: null }
    if (state.view) return { state: { ...MY_WORK_DEFAULT, view: state.view }, refused, pending: state.view }
    return { state: MY_WORK_DEFAULT, refused, pending: null }
  }
  if (isBuiltIn(state.view)) return { state: builtInState(BUILT_IN_KINDS[state.view] === kind ? state.view : byPhase ? 'phase' : DEFAULT_BUILT_IN[kind]), refused, pending: null }
  return { state: { ...EMPTY_VIEW_STATE, view: state.view }, refused, pending: state.view }
}

/** WRK-4: By phase is what `/items` opens with, so its address does not name it, unless it is grouped, sorted or drawn in another way. */
function withoutDefault(state: ViewState): ViewState {
  const isPlain = state.view === 'phase' && state.group === 'phase' && state.look === 'list' && state.sort.length === 0
  return isPlain ? { ...EMPTY_VIEW_STATE, filters: state.filters } : state
}

/** The view the bar shows as open when the page shows a built-in's own state without naming it. */
function implicitView(state: ViewState, kind: ViewKind, myWork: boolean): string {
  if (myWork) return sameQuery(state, MY_WORK_DEFAULT) ? 'open' : ''
  const bare = sameQuery(state, EMPTY_VIEW_STATE) && !state.group && !state.lanes && !state.zoom
  return bare ? DEFAULT_BUILT_IN[kind] : ''
}

/** Why a change was refused; one of many items at once also says which item it was, because none of them was changed. */
export function refusalWords(error: unknown, t: (key: string, values?: Record<string, unknown>) => string): string {
  const p = workItemProblem(error)
  const problem = t(p.key, p.values)
  const key = detailString(error, 'item')
  return key ? t('specs.views.errors.bulkItem', { key, problem }) : problem
}

export function ViewsWorkspace(props: ViewsWorkspaceProps) {
  const { t } = useTranslation()
  const { org, project, client, lookups } = props
  const myWork = project === null
  const kind: ViewKind = myWork ? 'table' : (props.kind ?? 'table')
  const id = useId()
  const stores = useMemo(() => props.stores ?? storesFor(client, { orgId: org.orgId, projectId: project?.id ?? null }, kind), [props.stores, client, org.orgId, project?.id, kind])
  // WI-3: the "Linked to" filter's picker and names, of the project (none on "My work")
  const contextTargets = useMemo<ContextTargetsSource | null>(() => {
    if (!project) return null
    const params = { orgId: org.orgId, projectId: project.id }
    return {
      kinds: ['spec', ...pickerKinds(true, !seesLess(project))],
      search: async (k, q) => (await client.call('specs.workItems.contextTargets', { params, query: { kind: k, ...(q ? { q } : {}) } })).items,
      resolve: async (ids) => (await client.call('specs.workItems.contextTargets', { params, query: { id: [...ids] } })).items,
    }
  }, [client, org.orgId, project])
  const opensSheet = useNewScreens()
  // My work and the old screens keep their heading and their tools
  const isQuiet = opensSheet && project !== null && props.bar !== undefined
  const isByPhase = isQuiet && kind === 'table'
  const store = stores.main
  const snap = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
  const side = stores.unscheduled
  const sideSnap = useSyncExternalStore(side?.subscribe ?? noSubscribe, side?.getSnapshot ?? noSnapshot, side?.getSnapshot ?? noSnapshot)
  const canEdit = project ? itemRights(project.allowed).edit : true
  // SAG-08: Check against code, under the heading of a project's list
  const [askedCheck, setAskedCheck] = useState(() => (myWork ? null : checkOf(props.search ?? currentSearch())))
  const [checking, setChecking] = useState(askedCheck !== null)
  const checkSpecs = useMemo(() => [...lookups.specs].map(([specId, s]) => ({ id: specId, name: s.name })).sort((a, b) => a.name.localeCompare(b.name)), [lookups.specs])
  const closeCheck = () => {
    setChecking(false)
    setAskedCheck(null)
  }
  const onProposalDecided = useCallback(() => void store.refresh(), [store])
  const columnsOf = useCallback((look: ViewState['look']) => (myWork ? MY_WORK_COLUMNS : isByPhase && look === 'list' ? LIST_COLUMNS : DEFAULT_COLUMNS), [myWork, isByPhase])
  const base = useCallback((view: string | null): ViewState => {
    if (myWork) return view === 'all' ? { ...EMPTY_VIEW_STATE, view: 'all' } : MY_WORK_DEFAULT
    return builtInState(isBuiltIn(view) && BUILT_IN_KINDS[view] === kind ? view : isByPhase ? 'phase' : DEFAULT_BUILT_IN[kind])
  }, [myWork, kind, isByPhase])

  // ── the view in the address ─────────────────────────────────────────────────
  const [first] = useState(() => initialViewState(props.search ?? currentSearch(), myWork, kind, isByPhase))
  const [state, setStateRaw] = useState<ViewState>(first.state)
  const [pending, setPending] = useState<string | null>(first.pending)
  // The address of a saved view with its filters or groups says nothing of its columns: those come from the view
  const [isLayoutMissing, setLayoutMissing] = useState(!first.pending && first.state.view !== null && !isBuiltIn(first.state.view))
  const [refused, setRefused] = useState<string[]>(first.refused)
  const [columns, setColumns] = useState<ColumnChoice[]>(() => plainColumns(columnsOf(first.state.look)))
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set(kind === 'board' ? BOARD_FOLDED[boardField(first.state.group)] : []))
  // WI-4: the project's statuses as choices (the built-in ones until read, and on "My work")
  const statusList = myWork ? null : (lookups.statuses ?? null)
  const { t: tr } = useTranslation()
  const statusChoiceList = useMemo(() => statusChoices(statusList, tr, { order: 'board' }), [statusList, tr])
  const bulkStatuses = useMemo(() => statusChoices(statusList, tr, { canceled: false }), [statusList, tr])
  const [outdatedId, setOutdatedId] = useState<string | null>(null)
  const [selection, setSelection] = useState<Selection>(NO_SELECTION)
  /**
   * How many items the last bulk edit changed: the bar goes with the selection, so this says that it worked. After Undo (#1865) `kept` has
   * the items that somebody changed meanwhile and that stay as they are.
   */
  const [bulkDone, setBulkDone] = useState<{ count: number; kept: string[] | null } | null>(null)
  const bulkSaid = useRef<HTMLSpanElement>(null)
  const fallbackColumns = columnsOf(state.look)
  const setState = useCallback((next: ViewState) => {
    setStateRaw(next)
    setRefused([])
  }, [])

  const sheet = useSheet()
  /** Which visit of this list an entry of the history belongs to. A sheet is a further entry of the same visit; the page's own entry in the menu begins a new one. */
  const visit = useRef<number>(0)
  const written = useRef<string | null>(null)
  useEffect(() => {
    if (typeof window === 'undefined' || pending) return
    // Back to an earlier visit: `follow` reads what it showed, so nothing is written over it before that
    const theirs = visitOf(window.history.state)
    if (visit.current !== 0 && theirs !== 0 && theirs !== visit.current) return
    // My work's default keeps the address bare (`/my-work`, as links to it read), so no filters at all there is `?view=all`
    const bare = myWork && !state.view && sameQuery(state, MY_WORK_DEFAULT) && state.group === MY_WORK_DEFAULT.group
    const search = keepSheet(withCheck(bare ? '' : viewSearch(isByPhase ? withoutDefault(state) : state) || (myWork ? '?view=all' : ''), askedCheck))
    written.current = withSheet(search, null)
    const url = `${window.location.pathname}${search}${window.location.hash}`
    if (visit.current === 0) visit.current = theirs || Date.now()
    const isSame = url === `${window.location.pathname}${window.location.search}${window.location.hash}` && theirs === visit.current
    if (!isSame) window.history.replaceState({ ...(window.history.state as object | null), listVisit: visit.current }, '', url)
    // Back and Forward, when they close or open a sheet, bring the filters of before into the address
  }, [state, pending, myWork, isByPhase, sheet, askedCheck])

  /** Another address of this page, by its entry in the menu, a link, Back or Forward: the list shows what that address says. */
  const follow = useRef<() => void>(() => {})
  useEffect(() => {
    follow.current = () => {
      const { search } = window.location
      const theirs = visitOf(window.history.state)
      // a sheet that opened or closed: the list under it keeps the filters that were chosen meanwhile
      if (written.current === null || theirs === visit.current) return
      const isSame = withSheet(search, null) === written.current
      if (theirs || !isSame) visit.current = theirs || Date.now()
      if (isSame) return
      const next = initialViewState(search, myWork, kind, isByPhase)
      setStateRaw(next.state)
      setPending(next.pending)
      setLayoutMissing(!next.pending && next.state.view !== null && !isBuiltIn(next.state.view))
      setRefused(next.refused)
      setColumns(plainColumns(columnsOf(next.state.look)))
      setCollapsed(new Set(kind === 'board' ? BOARD_FOLDED[boardField(next.state.group)] : []))
      setOutdatedId(null)
      setSelection(NO_SELECTION)
      const check = myWork ? null : checkOf(search)
      setAskedCheck(check)
      if (check) setChecking(true)
    }
  })
  useEffect(() => {
    const path = currentPath()
    return onEveryMove(() => {
      if (currentPath() === path) follow.current()
    })
  }, [])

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
    if (!myWork && project && view.kind !== kind) {
      navigateShell(`${workItemsPath(org.slug, project.key, view.kind)}?view=${encodeURIComponent(view.id)}`)
      return
    }
    const opened = openSaved(view, base(null), columnsOf(viewLook(view)))
    setState(opened.state)
    setColumns(opened.columns)
    setCollapsed(new Set(opened.collapsed))
    setOutdatedId(opened.outdated ? view.id : null)
    setSelection(NO_SELECTION)
  }, [base, columnsOf, setState, myWork, project, kind, org.slug])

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
    const found = isBuiltIn(state.view) ? undefined : views.find((v) => v.id === state.view)
    if (isLayoutMissing) {
      setLayoutMissing(false)
      if (found && found.kind === kind) {
        const opened = openSaved(found, base(null), columnsOf(state.look))
        setColumns(opened.columns)
        if (opened.state.group === state.group) setCollapsed(new Set(opened.collapsed))
      }
    }
    if (state.view && !isBuiltIn(state.view) && !found) setStateRaw((s) => ({ ...s, view: null }))
  }, [views, pending, isLayoutMissing, base, openView, columnsOf, kind, state.view, state.look, state.group])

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
  const layout = () => layoutOf(state, columns, asList ? workList.folds.closed : collapsed, kind)
  const onSaveAs = (name: string, shared: boolean) =>
    viewCall(async () => {
      const body = { name, kind, query: savedQueryOf(state), layout: layout() }
      const made = project
        ? await client.call('specs.views.create', { params: { orgId: org.orgId, projectId: project.id }, body: { ...body, ...(shared ? { shared: true } : {}) } })
        : await client.call('specs.views.myWorkCreate', { params: { orgId: org.orgId }, body })
      await loadViews()
      if (asList && state.group) keepFolds(made.id, state.group, workList.folds)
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
    if (viewId === 'epics' && project) return navigateShell(epicsPath(org.slug, project.key))
    if (!myWork && project && isBuiltIn(viewId) && BUILT_IN_KINDS[viewId] !== kind) {
      const isBare = viewId === (isQuiet && BUILT_IN_KINDS[viewId] === 'table' ? 'phase' : DEFAULT_BUILT_IN[BUILT_IN_KINDS[viewId]])
      navigateShell(`${workItemsPath(org.slug, project.key, BUILT_IN_KINDS[viewId])}${isBare ? '' : `?view=${viewId}`}`)
      return
    }
    const next = base(viewId)
    setState(next)
    setColumns(plainColumns(columnsOf(next.look)))
    setCollapsed(new Set(kind === 'board' ? BOARD_FOLDED[boardField(null)] : []))
    setOutdatedId(null)
    setSelection(NO_SELECTION)
  }

  // ── what is asked ───────────────────────────────────────────────────────────
  const [blocking, setBlocking] = useState<WorkItemListItem | null>(null)
  // WI-4: the Blocked status of the project's own that was picked (the category's first without one)
  const [blockingStatus, setBlockingStatus] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [managing, setManaging] = useState(false)
  const [movingItem, setMovingItem] = useState<WorkItemListItem | null>(null)
  const [askedView, setAskedView] = useState<'save' | 'delete' | null>(null)
  const canChangePhases = canEdit && project !== null && props.phases !== undefined && !seesLess(project)

  // ── the rows ────────────────────────────────────────────────────────────────
  const field = boardField(state.group)
  const lanes = state.lanes ?? null
  const roadLanes = state.lanes ?? 'phase'
  const zoom = state.zoom ?? 'month'
  const today = props.today ?? todayOf()
  const [anchor, setAnchor] = useState(today)
  const roadWindow = useMemo(() => windowOf(zoom, anchor), [zoom, anchor])
  const asList = isByPhase && state.look === 'list'
  const tableFields = useMemo(() => fieldsFor(columns.map((c) => c.id), state.sort, asList ? LIST_FIELDS : []), [columns, state.sort, asList])
  const boardFields = useMemo(() => [...new Set([...CARD_FIELDS, ...(lanes === 'spec' ? (['specId'] as const) : [])])], [lanes])
  const phases = props.phases ?? lookups.phases
  const listPhases = props.phases ?? NO_PHASES
  const phasesRead = props.phasesRead ?? true
  const phasesFailed = props.phasesFailed ?? false
  // A project without phases has nothing to put them under: the plain list
  const group = myWork ? null : kind === 'board' ? field : kind === 'roadmap' ? null : asList && state.group === 'phase' && phases.length === 0 ? null : state.group
  // a project's own statuses are the board's columns and the table's status groups: those wait until they are read
  const statusesUnread = !myWork && lookups.statuses === null && (kind === 'board' ? field === 'status' : kind === 'table' && group === 'status')
  const phasesUnread = asList && state.group === 'phase' && !phasesRead
  const waiting = !!pending || statusesUnread || phasesUnread
  const inTurnOf = useRef<(item: WorkItemListItem, seen: number | undefined, save: (seen: number | undefined) => Promise<boolean>) => Promise<boolean>>((_, seen, save) => save(seen))
  const phasesTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const { onPhasesChanged } = props
  /** The headings count what is done: after a change they are read again. */
  const phasesAgain = useCallback(() => {
    if (!isByPhase) return
    if (phasesTimer.current) clearTimeout(phasesTimer.current)
    phasesTimer.current = setTimeout(() => void onPhasesChanged?.(), PHASES_AFTER_MS)
  }, [isByPhase, onPhasesChanged])
  useEffect(() => () => {
    if (phasesTimer.current) clearTimeout(phasesTimer.current)
  }, [])
  const onBlock = useCallback((item: WorkItemListItem, statusId?: string) => {
    setReason('')
    setBlockingStatus(statusId ?? null)
    setBlocking(item)
  }, [])
  const savedFolds = useMemo(() => savedFoldsOf(open, state.group), [open, state.group])
  const workList = useWorkList({
    isOn: asList,
    orgId: org.orgId,
    project,
    client,
    store,
    sections: snap.sections,
    group,
    viewId: open?.id ?? null,
    savedFolds,
    isFiltered: Object.keys(state.filters).length > 0,
    phases: listPhases,
    lookups,
    statuses: statusChoiceList,
    today,
    onChanged: phasesAgain,
    onBlock,
    inTurn: (item, seen, save) => inTurnOf.current(item, seen, save),
    nameOf: (of) => groupName(group, of, t, lookups.people),
  })
  const folded = asList ? workList.folded : collapsed
  useEffect(() => {
    store.readingOrder = asList ? (sections) => readingOrder(sections, group, listPhases, today) : null
  }, [store, asList, group, listPhases, today])
  const dates = kind === 'roadmap' ? windowFilter(roadWindow, state.filters.dates) : null
  // a board's columns field changed: its own folded columns
  const lastField = useRef(field)
  useEffect(() => {
    if (kind !== 'board' || lastField.current === field) return
    lastField.current = field
    setCollapsed(new Set(foldedColumns(field, statusChoiceList)))
  }, [kind, field, statusChoiceList])
  // WI-4: the columns of a project's own Done and Canceled statuses start folded, once each (read after the page opened)
  const foldedOwn = useRef(new Set<string>())
  useEffect(() => {
    if (kind !== 'board' || field !== 'status') return
    const fresh = foldedColumns('status', statusChoiceList).filter((v) => !foldedOwn.current.has(v) && isStatusId(v))
    if (fresh.length === 0) return
    for (const v of fresh) foldedOwn.current.add(v)
    setCollapsed((was) => new Set([...was, ...fresh]))
  }, [kind, field, statusChoiceList])
  useEffect(() => {
    if (pending) return
    if (kind === 'board') store.setQuery({ filters: state.filters, sort: ['order'], group, fields: boardFields }, collapsed)
    else if (kind === 'roadmap') {
      // a window outside the view's own dates filter shows nothing: an impossible range reads nothing
      store.setQuery({ filters: state.filters, sort: ['start_date'], group: null, fields: ROADMAP_FIELDS, extra: { dates: dates ?? '1970-01-01..1970-01-01' } }, new Set())
      side?.setQuery({ filters: unscheduledFilters(state.filters), sort: [], group: null, fields: ['title', 'status', 'phaseId'], extra: { dated: false } }, new Set())
    } else if (!phasesUnread) store.setQuery({ filters: state.filters, sort: state.sort, group, fields: tableFields }, folded)
  }, [store, side, kind, state.filters, state.sort, group, tableFields, boardFields, dates, collapsed, folded, phasesUnread, pending])
  const queryKey = `${viewSearch({ ...state, view: null })}`
  useEffect(() => {
    setSelection(NO_SELECTION)
    setBulkDone(null)
  }, [queryKey])
  // The next selection starts another change
  useEffect(() => {
    if (selection !== NO_SELECTION) setBulkDone(null)
  }, [selection])

  const baseRows = useMemo(() => (kind === 'table' ? rowsOf(snap.sections, group !== null) : []), [snap.sections, group, kind])
  const rows: TableRow[] = myWork ? withProjectRows(baseRows, state.sort, lookups.projects) : baseRows
  const order = useMemo(() => [...new Set(asList ? workList.lines.flatMap((l) => (l.kind === 'item' ? [l.item.id] : [])) : baseRows.flatMap((r) => (r.kind === 'item' ? [r.item.id] : [])))], [asList, workList.lines, baseRows])

  // ── the item beside the list ────────────────────────────────────────────────
  const openKey = opensSheet && sheet?.kind === 'item' ? sheet.id : null
  const { chart, waiting: unscheduled, stray } = useMemo(() => chartAndRest(snap, sideSnap, openKey), [snap, sideSnap, openKey])
  const shownItems = useMemo((): readonly WorkItemListItem[] => {
    if (openKey === null) return []
    if (asList) return workList.lines.flatMap((l) => (l.kind === 'item' ? [l.item] : []))
    if (kind === 'table') return baseRows.flatMap((r) => (r.kind === 'item' ? [r.item] : []))
    if (kind === 'board') {
      const read = snap.sections.flatMap((s) => (s.collapsed ? [] : s.items))
      return cardsInOrder(boardColumns(field, snap.sections, lookups.phases, statusChoiceList), lanes, lanes ? lanesOf(read, lanes, lookups) : [], (c) => c.section?.collapsed ?? collapsed.has(c.id))
    }
    return [...layoutRoadmap(chart, { lanes: roadLanes, zoom, window: roadWindow, phases, specs: lookups.specs }).bars.map((b) => b.item), ...(unscheduled?.items ?? [])]
  }, [openKey, kind, baseRows, snap.sections, field, lookups, statusChoiceList, lanes, collapsed, chart, unscheduled, roadLanes, zoom, roadWindow, phases, asList, workList.lines])
  const keys = useMemo(() => [...new Set(shownItems.map((i) => i.key))], [shownItems])
  const openRow = shownItems.find((i) => i.key === openKey) ?? null
  const openId = openRow?.id ?? null
  useEffect(() => {
    store.hold(openId)
    side?.hold(openId)
  }, [store, side, openId])
  const neighbours = useNeighbours(keys, openKey)
  // The last one of those that were read: the next ones are read, as they are when it comes into view
  const isLast = openRow !== null && neighbours?.after === null
  const more = isLast ? [...snap.sections, ...(side ? sideSnap.sections : [])].find((s) => !s.collapsed && !s.complete && s.status === 'idle') : undefined
  useEffect(() => {
    if (more) void (side && sideSnap.sections.includes(more) ? side : store).loadMore(more.id)
    // `sideSnap` belongs to `more`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, side, more])
  // A change in the row and one beside the list are the same person's: they go one after the other, and neither is a conflict of the other
  const memories = useItemMemories()
  useEffect(() => {
    for (const s of [store, side]) if (s) s.onStored = (key, named, stored) => {
      memories.of(key).turns.stored(named, stored)
      phasesAgain()
    }
    return () => {
      for (const s of [store, side]) if (s) s.onStored = null
    }
  }, [store, side, memories, phasesAgain])
  const inTurn = async (item: WorkItemListItem, seen: number | undefined, save: (seen: number | undefined) => Promise<boolean>): Promise<boolean> => {
    if (item.key !== openKey) return save(seen)
    const { turns } = memories.of(item.key)
    let isSaved = false
    await turns.take(async () => {
      isSaved = await save(seen === undefined ? undefined : turns.version(seen))
      // The list says itself what it could not store
      return true
    })
    return isSaved
  }
  inTurnOf.current = inTurn
  const onReadBeside = (item: WorkItemDetail) => {
    const isNews = [store, side].map((s) => s?.show(item) ?? false)
    // It can have moved between the chart and "Unscheduled"
    if (side && isNews.includes(true)) for (const s of [store, side]) void s.recheck(new Set([item.id]))
  }
  const modelWords = useModelWords(client, org.orgId, opensSheet ? project?.id ?? null : null)
  const itemLookups = useMemo((): ItemLookups | null => project && { people: lookups.people, assignees: lookups.assignees ?? lookups.people, specs: lookups.specs, statuses: lookups.statuses ?? null, phases: lookups.phases, modelWords }, [project, lookups, modelWords])

  // ── live updates ────────────────────────────────────────────────────────────
  const [paused, setPaused] = useState(false)
  const latest = useRef({ stores, onPhasesChanged: props.onPhasesChanged, onStatusesChanged: props.onStatusesChanged, phasesAgain })
  latest.current = { stores, onPhasesChanged: props.onPhasesChanged, onStatusesChanged: props.onStatusesChanged, phasesAgain }
  const projectId = project?.id ?? null
  useEffect(() => {
    if (!projectId) return
    const batcher = createLiveBatcher((batch) => {
      const { main, unscheduled } = latest.current.stores
      for (const s of [main, unscheduled]) {
        if (!s) continue
        if (batch.reload) void s.refresh()
        else if (batch.items.size > 0 || batch.phases) void s.recheck(batch.items)
      }
      if (batch.phases || batch.reload) latest.current.onPhasesChanged?.()
      else if (batch.items.size > 0) latest.current.phasesAgain()
    })
    let dropped = false
    // The tab that was hidden has no stream and opens one when it is shown again: a moment later nothing is paused
    let telling: ReturnType<typeof setTimeout> | null = null
    const quiet = () => {
      if (telling) clearTimeout(telling)
      telling = null
    }
    const stop = onProjectEvent(
      org.orgId,
      projectId,
      (event) => {
        const what = eventKind(event)
        if (what === 'item') batcher.item(event.objectId)
        else if (what === 'phase') batcher.phase()
        else if (what === 'statuses') {
          // WI-4: names, columns and groups changed: the list and every row are read again
          latest.current.onStatusesChanged?.()
          batcher.reload()
        }
      },
      props.subscribe ?? subscribeProjectEvents,
      (status) => {
        if (status === 'open') {
          if (dropped) batcher.reload()
          dropped = false
          quiet()
          setPaused(false)
        } else if (status === 'reconnecting' || status === 'closed') {
          dropped = true
          telling ??= setTimeout(() => setPaused(true), PAUSED_AFTER_MS)
        }
      },
    )
    return () => {
      quiet()
      batcher.stop()
      stop()
    }
  }, [org.orgId, projectId, props.subscribe])
  usePeriodicRefresh(() => {
    if (myWork) void store.refresh()
  }, MY_WORK_REFRESH_MS)

  // ── edits ───────────────────────────────────────────────────────────────────
  // The same object until something of it changes: every row of the list and the table is drawn again with a new one
  const actions = useMemo((): CellActions => ({
    orgSlug: org.slug,
    lookups,
    editable: !canEdit ? NOTHING_EDITED : myWork ? MY_WORK_EDITS : ALL_EDITS,
    saving: snap.saving,
    onEdit: (item: WorkItemListItem, change: ItemChange, shown: Partial<WorkItemListItem>, seen?: number) => void inTurnOf.current(item, seen, (from) => store.edit(item.id, change, shown, shown.status === 'done', from)),
    onBlock,
    opensSheet,
  }), [org.slug, lookups, canEdit, myWork, snap.saving, store, onBlock, opensSheet])
  // Done while something it waits for is open: asked first, for one item, a card's drop and a bulk edit alike
  const { confirm: confirmDone, dialog: doneDialog } = useConfirmDone()
  const testsOn = useFlag('specs.tests', org.orgId)
  useEffect(() => {
    store.confirmDone = confirmDone
    store.asksForLines = opensSheet && testsOn
    return () => {
      store.confirmDone = null
    }
  }, [store, confirmDone, opensSheet, testsOn])
  // CWK-8: the next item of each phase that work goes on in. The phases are read again after each change of an item, and it with them
  const showsNext = isByPhase && asList && state.group === 'phase' && phasesRead
  const nextAnswer = useNextAnswer(client, org.orgId, showsNext ? projectId : null, props.phases)
  const [startedNext, setStartedNext] = useState<{ itemKey: string; runId: string } | null>(null)
  const nextRun = useNextRun({ client, org, project, onStarted: (itemKey, run) => {
    setStartedNext({ itemKey, runId: run.id })
    phasesAgain()
  } })
  const { isAsking: isAskingNext, start: startNext } = nextRun
  const projectKey = project?.key ?? ''
  const nextIn = useCallback((phaseId: string | null | undefined) => {
    const next = nextAnswer && nextOfPhase(nextAnswer, phaseId)
    if (!saysNext(next)) return null
    return (stop?: { tabIndex: number }) => <NextItem orgSlug={org.slug} projectKey={projectKey} next={next} canBuild={canEdit} isAsking={isAskingNext} onBuild={() => startNext(phaseId)} {...(stop ? { stop } : {})} />
  }, [nextAnswer, org.slug, projectKey, canEdit, isAskingNext, startNext])
  const nextOfGroup = useCallback((group: ListGroup) => (group.phase ? nextIn(group.phase.id) : group.section.id === NONE ? nextIn(null) : null), [nextIn])
  const selectable = kind === 'table' && !myWork && canEdit
  const selectedIds = selectedInOrder(selection, order)

  // the board's moves and the roadmap's dates
  const onMove = (item: WorkItemListItem, to: MoveTarget, change: Partial<MoveWorkItemBody>, shown: Partial<WorkItemListItem>) => void inTurn(item, item.version, (from) => store.move(item.id, to, change, shown, undefined, from))
  const onSchedule = (item: WorkItemListItem, change: ScheduleChange, from: 'chart' | 'unscheduled') => {
    const s = from === 'unscheduled' && side ? side : store
    const other = s === store ? side : store
    void inTurn(item, undefined, (from) => s.edit(item.id, change, change as Partial<WorkItemListItem>, undefined, from)).then((saved) => {
      // it moved between the chart and "Unscheduled"
      if (saved) void other?.recheck(new Set([item.id]))
    })
  }
  const changeLook = () => {
    const next = otherLook(state)
    setState(next)
    // The fields of the other look, unless the person chose their own
    if (JSON.stringify(columns) === JSON.stringify(plainColumns(fallbackColumns))) setColumns(plainColumns(columnsOf(next.look)))
    setCollapsed(new Set())
  }

  const failing = snap.failure ? store : sideSnap.failure ? side : null
  const failure = snap.failure ?? sideSnap.failure
  const failureWords = (): string => {
    if (!failure) return ''
    if (failure.kind === 'notSaved') return t('specs.views.errors.notSaved')
    if (failure.kind === 'conflict') return failure.keys.length > 1 || snap.bulkBusy ? t('specs.views.errors.bulkStale', { keys: failure.keys.join(', ') }) : t('specs.views.errors.conflict', { key: failure.keys[0] ?? '' })
    return refusalWords(failure.error, t)
  }
  const choices = myWork ? MY_WORK_CHOICES : TABLE_COLUMNS
  const itemCount = kind === 'table' ? baseRows.filter((r) => r.kind === 'item').length : snap.sections.reduce((n, s) => n + s.items.length, 0)
  const empty =
    kind === 'table'
      ? snap.status === 'ready' && itemCount === 0 && (group !== null ? snap.total === 0 : snap.sections.every((s) => s.complete))
      : kind === 'board'
        ? snap.status === 'ready' && snap.total === 0
        : false
  // "My work"'s own default (not Done or Canceled) is not a filter the person chose
  const filtered = Object.keys(state.filters).length > 0 && !(myWork && sameQuery(state, MY_WORK_DEFAULT))
  // WRK-4: phases without an item stand there all the same, each with its own New item
  const isNothing = empty && !waiting && !(asList && group !== null && workList.groups.length > 0)
  // HLP-3: on the new screens an empty project says what this place is for, and a filter that finds nothing what was looked for
  const isBare = isNothing && !filtered && props.whenEmpty !== undefined
  const findsNothing = isNothing && filtered && opensSheet
  // Without groups the server does not count: then it is known once the whole list was read
  const left = snap.total ?? (snap.sections.every((s) => s.complete) ? itemCount : null)
  const title = myWork ? t('specs.views.myWork.listTitle') : t(KIND_TITLES[kind])
  // WI-6: Export CSV on a project's table (the file is the view as it is when the button is pressed)
  const csv = kind === 'table' && project !== null && props.exportClient !== undefined
  const csvExport = useCsvExport(csv && project && props.exportClient ? { client: props.exportClient, orgId: org.orgId, project, state, columns: columns.map((c) => c.id) } : null)
  const kindSearch = viewSearch({ ...EMPTY_VIEW_STATE, filters: state.filters })
  const builtIns = myWork
    ? [{ id: 'open', label: t('specs.views.builtIns.open') }, { id: 'all', label: t('specs.views.builtIns.allMine') }]
    : [
        ...(isQuiet || state.view === 'phase' ? [{ id: 'phase', label: t('specs.views.builtIns.phase') }] : []),
        { id: 'all', label: t('specs.views.builtIns.all') },
        { id: 'board', label: t('specs.views.builtIns.board') },
        { id: 'roadmap', label: t('specs.views.builtIns.roadmap') },
        { id: 'mine', label: t('specs.views.builtIns.mine') },
        { id: 'blocked', label: t('specs.views.builtIns.blocked') },
        ...(isQuiet ? [{ id: 'epics', label: t('specs.views.kinds.epics') }] : []),
      ]

  return (
    <section {...(isQuiet ? { 'aria-label': title, className: 'flex min-w-0 flex-col gap-2' } : { 'aria-labelledby': `${id}-heading`, className: `${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4 sm:gap-4 sm:p-6` })} data-work-item-views={myWork ? 'my-work' : 'project'} data-views-kind={kind}>
      {isQuiet && props.bar?.slot && createPortal(
        <WorkBar
          org={org}
          project={project}
          client={client}
          features={props.bar.features}
          assignees={props.bar.assignees}
          total={snap.total}
          isBare={isBare}
          onSaveView={() => setAskedView('save')}
          onDeleteView={open?.canEdit ? () => setAskedView('delete') : null}
          exportCsv={csv ? { status: csvExport.status, run: csvExport.run } : null}
          check={seesLess(project) ? null : { isOpen: checking, toggle: () => (checking ? closeCheck() : setChecking(true)) }}
          onPhases={canChangePhases ? () => setManaging(true) : null}
        />,
        props.bar.slot,
      )}
      {!isQuiet && <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2">
          <h2 id={`${id}-heading`} className="text-lg font-semibold tracking-tight">{title}</h2>
          {snap.total !== null && <span className="text-label-sm text-foreground/70" data-views-total={snap.total}>{t('specs.views.total', { count: snap.total })}</span>}
        </div>
        {project && (
          <div className="flex flex-wrap items-center gap-2">
            {/* SGN-7: the code is not offered to somebody with a part of the project */}
            {!seesLess(project) && (
              <SecondaryButton className="h-9 gap-2 !px-3 text-label-sm" aria-expanded={checking} onClick={() => (checking ? closeCheck() : setChecking(true))} data-check-against-code="">
                <ScanLine aria-hidden="true" className="size-4 shrink-0" />
                {t('specs.agent.check.open')}
              </SecondaryButton>
            )}
            {props.headerActions}
            {csv && <ExportCsvButton status={csvExport.status} onRun={csvExport.run} />}
            <KindsNav orgSlug={org.slug} projectKey={project.key} current={kind} search={kindSearch} />
          </div>
        )}
      </div>}
      {csv && <ExportCsvProblem status={csvExport.status} onRetry={csvExport.run} />}
      {project && checking && (
        <CheckAgainstCode
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectId={project.id}
          projectKey={project.key}
          specs={checkSpecs}
          initialSpecId={state.filters.specId?.length === 1 && state.filters.specId[0] !== 'none' ? (state.filters.specId[0] ?? null) : null}
          asked={askedCheck}
          canDecide={canEdit}
          onDecided={onProposalDecided}
          onClose={closeCheck}
        />
      )}
      {refused.length > 0 && <Notice tone="info">{t('specs.views.errors.linkRefused', { names: refused.join(', ') })}</Notice>}
      {!isBare && <FiltersBar
        state={state}
        onChange={(next) => setState(next)}
        viewControls={(
          <ViewsBar
            builtIns={builtIns}
            views={views}
            openId={state.view ?? implicitView(state, kind, myWork)}
            open={open}
            changed={changed}
            outdated={outdatedId !== null && outdatedId === state.view}
            shareable={!myWork && !org.personal}
            canShare={canEdit}
            busy={viewBusy}
            problem={viewProblem}
            onOpen={onOpen}
            onSaveAs={onSaveAs}
            onSaveChanges={onSaveChanges}
            onDelete={onDelete}
            onFix={onFix}
            {...(isQuiet ? { quiet: { asked: askedView, onAsked: () => setAskedView(null) } } : {})}
          />
        )}
        myWork={myWork}
        people={lookups.people}
        phases={lookups.phases}
        columns={columns}
        choices={choices}
        onToggleColumn={(c) => setColumns((cols) => toggleColumn(cols, c))}
        kind={kind}
        {...(contextTargets ? { contextTargets } : {})}
        statuses={myWork ? null : (lookups.statuses ?? null)}
        {...(isQuiet ? { quiet: { look: kind === 'table' ? { isList: asList, onChange: changeLook } : null } } : {})}
      />}
      {paused && <div data-live-paused=""><Notice tone="info">{t('specs.views.liveUpdatesPaused')}</Notice></div>}
      {failure && (
        <div className="flex flex-wrap items-center gap-2" data-views-failure={failure.kind}>
          <Notice>{failureWords()}</Notice>
          {failure.retry && <PrimaryButton onClick={failure.retry} data-views-retry="">{t('specs.views.tryAgain')}</PrimaryButton>}
          {failure.withChildren && <PrimaryButton onClick={failure.withChildren} data-views-cancel-children="">{t('specs.workItems.page.cancelWithChildren')}</PrimaryButton>}
          <SecondaryButton onClick={() => failing?.dismissFailure()} data-views-dismiss="">{t('specs.views.dismiss')}</SecondaryButton>
        </div>
      )}
      {opensSheet && (
        <ItemSheet
          itemKey={openKey}
          memories={memories}
          org={org}
          project={project}
          client={client}
          lookups={itemLookups}
          row={openRow}
          before={neighbours?.before ? itemSheet(neighbours.before) : null}
          after={neighbours?.after ? itemSheet(neighbours.after) : null}
          stray={openRow ? stray : null}
          onRead={onReadBeside}
          onGone={() => {
            if (openId === null) return
            for (const s of [store, side]) {
              s?.hold(null)
              void s?.recheck(new Set([openId]))
            }
          }}
        />
      )}
      {bulkDone !== null && selectedIds.length === 0 && (
        <div data-bulk-done={bulkDone.kept ? 'back' : ''}>
          <Notice tone="info">
            <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span ref={bulkSaid} tabIndex={-1} className="min-w-0 outline-none wrap-anywhere">
                {bulkDone.kept === null
                  ? t('specs.views.bulk.done', { count: bulkDone.count })
                  : bulkDone.kept.length === 0
                    ? t('specs.views.bulk.back', { count: bulkDone.count })
                    : t('specs.views.bulk.backKept', { count: bulkDone.kept.length, keys: bulkDone.kept.length > 20 ? `${bulkDone.kept.slice(0, 20).join(', ')} …` : bulkDone.kept.join(', ') })}
              </span>
              {bulkDone.kept === null && store.canTakeBack && (
                <SecondaryButton
                  className="h-8 !px-2.5 text-label-sm pointer-coarse:h-11"
                  disabled={snap.bulkBusy}
                  onClick={async () => {
                    const back = await store.takeBack()
                    if (!back) return
                    phasesAgain()
                    setBulkDone({ count: bulkDone.count, kept: back.kept })
                    // the button goes with the press: the keyboard goes to what it did
                    bulkSaid.current?.focus()
                  }}
                  data-bulk-undo=""
                >
                  {t('specs.views.list.undo')}
                </SecondaryButton>
              )}
            </span>
          </Notice>
        </div>
      )}
      {selectable && selectedIds.length > 0 && (
        <BulkBar
          count={selectedIds.length}
          busy={snap.bulkBusy}
          people={lookups.assignees ?? lookups.people}
          phases={lookups.phases}
          statuses={bulkStatuses}
          onApply={async (set) => {
            const ok = await store.bulk(selectedIds, set, undefined, set.status === 'done' || bulkStatuses.some((s) => s.value === set.statusId && s.category === 'done'))
            if (ok) {
              phasesAgain()
              setBulkDone({ count: selectedIds.length, kept: null })
              setSelection(NO_SELECTION)
            }
            return ok
          }}
          onClear={() => setSelection(NO_SELECTION)}
          {...(project && addToChatShown(org.orgId)
            ? {
                // AGT-4.3: the selected items go into Ask the agent's question box, as the table orders them
                onAddToChat: () => {
                  const byId = new Map(baseRows.flatMap((r) => (r.kind === 'item' ? [[r.item.id, r.item] as const] : [])))
                  const refs = selectedIds.flatMap((id) => {
                    const item = byId.get(id)
                    return item ? [refOfItem('workItem', { id: item.id, key: item.key, title: item.title ?? '' })] : []
                  })
                  addToChat({ orgId: org.orgId, projectId: project.id }, refs)
                },
              }
            : {})}
        />
      )}
      {(snap.status === 'loading' || waiting) && kind !== 'roadmap' && <SkeletonRows rows={6} label={t('specs.workItems.list.loading')} />}
      {snap.status === 'error' && !waiting && <SpecsProblemNotice problem={workItemProblem(snap.error)} onRetry={() => void store.refresh()} />}
      {phasesFailed && (
        <div className="flex flex-wrap items-center gap-2" data-phases-failed="">
          <Notice>{t('specs.views.phases.failed')}</Notice>
          <SecondaryButton onClick={() => void onPhasesChanged?.()}>{t('specs.project.retry')}</SecondaryButton>
        </div>
      )}
      {snap.truncated && <Notice tone="info">{t('specs.views.groupsTruncated')}</Notice>}
      {isBare && props.whenEmpty}
      <FoundSaid isFiltered={filtered} words={snap.status !== 'ready' || waiting ? null : findsNothing || left === null ? '' : isNothing ? t('specs.workItems.list.noMatch') : t('specs.views.total', { count: left })} />
      {findsNothing && <NothingFound words={state.filters.q} filters={filterNames(state.filters, t)} onClear={() => setState({ ...state, filters: {} })} />}
      {isNothing && !isBare && !findsNothing && (
        <p className="flex flex-col items-center gap-3 rounded-lg border border-border bg-sunken px-4 py-7 text-center text-label text-muted-foreground" data-work-items-empty="">
          <ListTodo aria-hidden="true" className="size-10 rounded-xl bg-accent-tint p-2.5 text-accent" />
          {filtered ? t('specs.workItems.list.noMatch') : myWork ? t('specs.views.myWork.empty') : t('specs.workItems.list.empty')}
        </p>
      )}
      {asList && project && snap.status === 'ready' && !waiting && !isBare && !findsNothing && workList.lines.length > 0 && (
        <>
          {state.group === 'phase' && phases.length === 0 && !phasesFailed && canChangePhases && !(empty && filtered) && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-label-sm text-secondary" data-offer-phases="">
              {t('specs.views.list.offerPhases')}
              <SecondaryButton className="h-8 !px-2.5 text-label-sm pointer-coarse:h-11" onClick={() => setManaging(true)} data-make-phases="">{t('specs.views.list.makePhases')}</SecondaryButton>
            </p>
          )}
          {/* without phases there is no heading for it */}
          {group === null && nextIn(undefined) && <div className="flex min-w-0" data-next-of-list="">{nextIn(undefined)!()}</div>}
          <ListView
            label={title}
            groupBy={group}
            groups={workList.groups}
            lines={workList.lines}
            columns={columns}
            sort={state.sort}
            selection={selectable ? selection : null}
            actions={actions}
            today={today}
            shown={openKey}
            onSort={(c) => {
              const key = COLUMNS[c].sort
              if (key) setState({ ...state, sort: nextSort(state.sort, key) })
            }}
            onFold={workList.onFold}
            onLoadMore={(sectionId) => void store.loadMore(sectionId)}
            onChoose={(itemId, isRange) => setSelection((s) => clickRow(s, itemId, order, isRange))}
            onChooseAll={(ids) => setSelection((s) => ({ ids: new Set([...s.ids, ...ids]), anchor: ids[0] ?? null }))}
            onChooseNone={() => setSelection(NO_SELECTION)}
            mayMove={workList.mayMove}
            onMove={canEdit ? workList.onMove : undefined}
            onMoveToPhase={canEdit && phases.length > 0 ? setMovingItem : undefined}
            onPhases={canChangePhases ? () => setManaging(true) : undefined}
            nextOf={group === 'phase' ? nextOfGroup : undefined}
            written={workList.written}
            onNew={workList.onNew}
            onNewAgain={workList.onNewAgain}
            onNewDrop={workList.onNewDrop}
          />
          {startedNext && !workList.moved && !workList.madeOutOfSight && (
            <div role="status" className="sticky bottom-3 z-20 mx-auto flex w-fit max-w-full items-center gap-3 rounded-lg border border-border bg-raised py-1.5 ps-3.5 pe-1.5 text-label-sm shadow-elev-2" data-next-started={startedNext.itemKey}>
              <span className="min-w-0 wrap-anywhere">{t('specs.next.started', { key: startedNext.itemKey })}</span>
              <ShellLink href={cloudRunPath(org.slug, project.key, startedNext.itemKey, startedNext.runId)} className="text-accent underline-offset-2 hover:underline">{t('specs.next.see')}</ShellLink>
              <button type="button" className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover pointer-coarse:size-11" aria-label={t('specs.views.dismiss')} onClick={() => setStartedNext(null)}><X aria-hidden="true" className="size-4" /></button>
            </div>
          )}
          {(workList.moved || workList.madeOutOfSight) && (
            <div role="status" className="sticky bottom-3 z-20 mx-auto flex w-fit max-w-full items-center gap-3 rounded-lg border border-border bg-raised py-1.5 ps-3.5 pe-1.5 text-label-sm shadow-elev-2" data-list-said={workList.moved ? 'moved' : 'made'}>
              {workList.moved ? (
                <>
                  <span className="min-w-0 wrap-anywhere">{t('specs.views.list.moved', { key: workList.moved.key, name: workList.moved.to })}</span>
                  {workList.moved.back && <SecondaryButton className="h-8 !px-2.5 text-label-sm pointer-coarse:h-11" onClick={workList.moved.back} data-list-undo="">{t('specs.views.list.undo')}</SecondaryButton>}
                </>
              ) : (
                <>
                  <span className="min-w-0 wrap-anywhere">{t('specs.views.list.madeOutOfSight', { key: workList.madeOutOfSight })}</span>
                  <ItemLink orgSlug={org.slug} projectKey={project.key} itemKey={workList.madeOutOfSight!} className="text-accent underline-offset-2 hover:underline">{t('specs.views.list.openIt')}</ItemLink>
                </>
              )}
              <button type="button" className="flex size-8 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover pointer-coarse:size-11" aria-label={t('specs.views.dismiss')} onClick={() => { workList.forgetMoved(); workList.forgetMade() }}><X aria-hidden="true" className="size-4" /></button>
            </div>
          )}
        </>
      )}
      {kind === 'table' && !asList && snap.status === 'ready' && !waiting && !empty && (
        <TableView
          label={title}
          columns={columns}
          rows={rows}
          sort={state.sort}
          groupBy={group}
          selection={selectable ? selection : null}
          order={order}
          headerCheck={headerState(selection, order)}
          shown={openKey}
          actions={actions}
          onSort={(c) => {
            const key = COLUMNS[c].sort
            if (key) setState({ ...state, sort: nextSort(state.sort, key) })
          }}
          onResize={(c, w) => setColumns((cols) => cols.map((x) => (x.id === c ? { ...x, width: w } : x)))}
          onToggleGroup={(sectionId) => setCollapsed((s) => toggled(s, sectionId))}
          onLoadMore={(sectionId) => void store.loadMore(sectionId)}
          onSelect={(itemId, shift) => setSelection((s) => clickRow(s, itemId, order, shift))}
          onSelectAll={() => setSelection((s) => toggleAll(s, order))}
          {...(props.initialRect ? { initialRect: props.initialRect } : {})}
        />
      )}
      {kind === 'board' && snap.status === 'ready' && !waiting && !empty && (
        <BoardView
          label={title}
          orgSlug={org.slug}
          field={field}
          lanes={lanes}
          sections={snap.sections}
          lookups={lookups}
          movable={canEdit}
          saving={snap.saving}
          opensSheet={opensSheet}
          shown={openKey}
          folded={collapsed}
          onToggleColumn={(columnId) => setCollapsed((s) => toggled(s, columnId))}
          onLoadMore={(sectionId) => void store.loadMore(sectionId)}
          onMove={onMove}
        />
      )}
      {kind === 'roadmap' && !waiting && snap.status !== 'error' && (
        <div aria-busy={snap.status === 'loading' || undefined} data-roadmap-loading={snap.status === 'loading' ? '' : undefined}>
          <RoadmapView
            label={title}
            zoom={zoom}
            lanes={roadLanes}
            window={roadWindow}
            today={today}
            items={chart}
            loading={snap.status === 'loading'}
            cutOff={snap.cutOff}
            unscheduled={unscheduled}
            phases={phases}
            specs={lookups.specs}
            people={lookups.people}
            editable={canEdit}
            saving={new Set([...snap.saving, ...sideSnap.saving])}
            onZoom={(z) => setState({ ...state, zoom: z })}
            onLanes={(l) => setState({ ...state, lanes: l })}
            onShift={(dir) => setAnchor((a) => (dir === 0 ? today : shiftAnchor(zoom, a, dir)))}
            onSchedule={onSchedule}
            orgSlug={org.slug}
            opensSheet={opensSheet}
            shown={openKey}
            onLoadMoreUnscheduled={(sectionId) => void side?.loadMore(sectionId)}
            {...(canChangePhases ? { onManagePhases: () => setManaging(true) } : {})}
            {...(props.initialRect ? { initialRect: props.initialRect } : {})}
          />
        </div>
      )}
      {managing && project && props.phases && (
        <PhasesDialog client={client} orgId={org.orgId} projectId={project.id} phases={props.phases} onChanged={() => props.onPhasesChanged?.()} onClose={() => setManaging(false)} />
      )}
      {movingItem && <MoveToPhaseDialog item={movingItem} phases={phases} onMove={(phaseId) => void workList.onMoveToPhase(movingItem, phaseId)} onClose={() => setMovingItem(null)} />}
      {doneDialog}
      {nextRun.dialog}
      {blocking && (
        <SettingsDialog
          title={t('specs.views.blockTitle', { key: blocking.key })}
          name="block-item"
          onClose={() => setBlocking(null)}
          onSubmit={() => {
            const why = reason.trim()
            if (!why) return
            const own = blockingStatus ? statusChoiceList.find((s) => s.value === blockingStatus) : undefined
            const { change, shown } = own ? statusChange(own) : { change: { status: 'blocked' as const }, shown: { status: 'blocked' as const, statusId: null, statusName: null } }
            void inTurn(blocking, undefined, (from) => store.edit(blocking.id, { ...change, blockedReason: why }, { ...shown, blockedReason: why }, false, from))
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

/**
 * The roadmap's chart and its "Unscheduled" list. The item that is open beside it can be in both while it is held: it shows where it
 * belongs, and strays only when that is nowhere.
 */
function chartAndRest(main: TableSnapshot, side: TableSnapshot, open: string | null): { chart: readonly WorkItemListItem[]; waiting: Section | null; stray: Stray | null } {
  const [items, rest] = [main.sections.flatMap((s) => s.items), side.sections[0] ?? null]
  const [inChart, inRest] = [items, rest?.items ?? []].map((all) => all.some((i) => i.key === open)) as [boolean, boolean]
  if (!inRest) return { chart: items, waiting: rest, stray: main.stray }
  if (!inChart) return { chart: items, waiting: rest, stray: side.stray }
  return main.stray ? { chart: items.filter((i) => i.key !== open), waiting: rest, stray: side.stray } : { chart: items, waiting: rest && { ...rest, items: rest.items.filter((i) => i.key !== open) }, stray: null }
}

const plainColumns = (ids: readonly TableColumnId[]): ColumnChoice[] => ids.map((id) => ({ id, width: COLUMNS[id].width }))

/** How a saved view is drawn. */
function viewLook(view: SavedView): ViewState['look'] {
  const layout = ViewLayout.safeParse(view.layout ?? {})
  return layout.success ? layout.data.look : undefined
}

/** A set with one id added, or taken out when it was there (a folded group or column). */
function toggled(set: ReadonlySet<string>, id: string): ReadonlySet<string> {
  const next = new Set(set)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  return next
}
