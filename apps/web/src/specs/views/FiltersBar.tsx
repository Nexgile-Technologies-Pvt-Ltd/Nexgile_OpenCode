/**
 * The views' filters (SPC-11 step 3): status, priority, type, assignee, phase (WI-5: also the current, previous and
 * next phase, and all past or upcoming ones, as the calendar moves) and labels as lists to tick, due date,
 * blocked, words of the title or a key, the group rows and the columns shown (the board: its columns' field and its
 * swimlanes). Each change writes the address
 * (`viewSearch`), so a copied link shows the same rows. The lists open from their disclosure and fit the filter bar.
 *
 * WI-3: **Linked** ticks kinds of an item's Context (documents, knowledge files, feedback, themes); **Linked to** (a
 * project's views) picks targets with the Context's picker, a spec standing for any of its documents, and names those of
 * the address by reading them (`context-targets?id=`).
 */
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, List as ListIcon, Search, SlidersHorizontal, Table2 } from 'lucide-react'
import {
  BOARD_SWIMLANES,
  WORK_ITEM_CONTEXT_KINDS,
  WORK_ITEM_GROUP_FIELDS,
  WORK_ITEM_LIMITS,
  WORK_ITEM_PRIORITIES,
  WORK_ITEM_QUERY_LIMITS,
  WORK_ITEM_RELATIVE_PHASES,
  WORK_ITEM_STATUSES,
  WORK_ITEM_TYPES,
  type WorkItemContextTarget,
  type WorkItemContextTargetKind,
  type WorkItemGroupField,
  type WorkItemRelativePhase,
  type WorkItemStatusList,
} from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ContextPicker, type ContextTargetSearch } from '../items/ContextPicker'
import { CONTEXT_KIND_KEYS, targetWords } from '../items/context-model'
import { ITEM_TYPE_KEYS, parseLabels, PRIORITY_KEYS, STATUS_KEYS } from '../items/model'
import { BOARD_FIELDS, boardField, LANE_KEYS, type BoardField } from './model/board-model'
import { COLUMNS, type ColumnChoice, type TableColumnId } from './model/columns'
import { withoutFilters } from './model/from-past'
import { withFilter, type Lanes, type ViewFilters, type ViewKind, type ViewState } from './model/query-url'
import { statusChoices } from '../items/statuses'

const GROUP_KEYS: Readonly<Record<WorkItemGroupField, string>> = {
  status: 'specs.workItems.field.status',
  priority: 'specs.workItems.field.priority',
  type: 'specs.workItems.field.type',
  assignee: 'specs.workItems.field.assignee',
  phase: 'specs.workItems.field.phase',
  label: 'specs.views.groups.label',
  spec: 'specs.views.columns.spec',
}

/** WI-5: the phase filters that follow the calendar, listed before the project's own phases. */
export const RELATIVE_PHASE_KEYS: Readonly<Record<WorkItemRelativePhase, string>> = {
  current: 'specs.views.filters.phaseCurrent',
  previous: 'specs.views.filters.phasePrevious',
  next: 'specs.views.filters.phaseNext',
  past: 'specs.views.filters.phasePast',
  upcoming: 'specs.views.filters.phaseUpcoming',
}

const SELECT = 'h-9 max-w-full min-w-0 rounded-md border border-border bg-background px-2.5 text-label-sm'
const FILTER_MENU = 'absolute top-full z-30 mt-1 flex min-w-0 max-h-[min(18rem,var(--filter-menu-height,18rem))] flex-col gap-1 overflow-auto rounded-md border border-border bg-background p-2 shadow-modal-small data-[filter-menu-above]:top-auto data-[filter-menu-above]:bottom-full data-[filter-menu-above]:mt-0 data-[filter-menu-above]:mb-1'

interface Choice {
  value: string
  label: string
}

/** A list of values to tick, opened from its button; it closes on a click outside or Escape. */
function ChoiceMenu({ name, label, choices, isUnread = false, selected, onChange }: { name: string; label: string; choices: readonly Choice[]; /** The choices are not there yet, or could not be read: nobody knows who of the chosen is gone. */ isUnread?: boolean; selected: readonly string[]; onChange(next: string[]): void }) {
  const { t } = useTranslation()
  const ref = useFilterMenu()
  // a saved view or a link may name a phase, a person or a status that is gone since: it still filters, so it can be unticked
  const all = [...choices, ...selected.filter((v) => !choices.some((c) => c.value === v)).map((value) => ({ value, label: t(isUnread ? 'specs.views.filters.unread' : 'specs.views.filters.gone') }))]
  const shown = selected.length === 0 ? t('specs.views.filters.any') : selected.length === 1 ? all.find((c) => c.value === selected[0])!.label : t('specs.views.filters.many', { count: selected.length })
  return (
    <details ref={ref} className="relative" data-filter={name}>
      <summary className={`${SELECT} flex cursor-pointer list-none items-center gap-1`}>
        <span className="font-medium">{label}:</span> <span className="max-w-40 truncate">{shown}</span> <span aria-hidden="true">▾</span>
      </summary>
      <fieldset className={`${FILTER_MENU} w-56`} data-filter-menu="">
        <legend className="sr-only">{label}</legend>
        {all.map((c) => (
          <label key={c.value} className="flex items-center gap-2 text-label-sm">
            <input
              type="checkbox"
              className="size-4 shrink-0"
              checked={selected.includes(c.value)}
              onChange={(event) => onChange(event.target.checked ? [...selected, c.value] : selected.filter((v) => v !== c.value))}
              data-filter-value={c.value}
            />
            <span className="min-w-0 wrap-anywhere">{c.label}</span>
          </label>
        ))}
      </fieldset>
    </details>
  )
}

/** From where to where a menu in `element` is seen: every box around it that scrolls or cuts off takes its part, as the page below the title of a phone does. */
function roomAround(element: Element): { top: number; bottom: number } {
  let [top, bottom] = [0, document.documentElement.clientHeight]
  for (let box = element.parentElement; box && !box.matches('body'); box = box.parentElement) {
    if (getComputedStyle(box).overflowY === 'visible') continue
    const edges = box.getBoundingClientRect()
    top = Math.max(top, edges.top)
    bottom = Math.min(bottom, edges.bottom)
  }
  return { top, bottom }
}

/** Keep the menu inside the work area when the toolbar wraps, scrolls, or narrows beside the Agent drawer. */
function useFilterMenu(align: 'start' | 'end' = 'start') {
  const [el, setDetails] = useState<HTMLDetailsElement | null>(null)
  useEffect(() => {
    const menu = el?.querySelector<HTMLElement>('[data-filter-menu]')
    const bar = el?.closest('[data-views-filters]')
    if (!el || !menu || !bar) return
    const main = bar.closest('main')
    const specs = bar.closest('[data-specs-area]')
    const place = () => {
      if (!el.open || el.closest('[hidden]')) return
      const anchor = el.getBoundingClientRect()
      if (!el.offsetWidth) return
      const scale = anchor.width / el.offsetWidth || 1
      const edges = bar.getBoundingClientRect()
      const drawer = specs?.querySelector('[data-agent-drawer]')?.getBoundingClientRect()
      const gutter = 8 * scale
      const left = Math.max(edges.left, 0) + gutter
      const right = Math.min(edges.right, document.documentElement.clientWidth, drawer && drawer.left > left ? drawer.left : Infinity) - gutter
      menu.style.maxWidth = `${Math.max(0, (right - left) / scale)}px`
      const width = menu.getBoundingClientRect().width
      const rtl = getComputedStyle(el).direction === 'rtl'
      const aligned = (align === 'end') !== rtl ? anchor.right - width : anchor.left
      menu.style.left = `${(Math.max(left, Math.min(aligned, right - width)) - anchor.left) / scale}px`

      const room = roomAround(el)
      const roomAbove = (anchor.top - room.top - gutter) / scale
      const roomBelow = (room.bottom - anchor.bottom - gutter) / scale
      const moveAbove = roomBelow < menu.scrollHeight && roomAbove > roomBelow
      menu.style.setProperty('--filter-menu-height', `${Math.max(0, moveAbove ? roomAbove : roomBelow)}px`)
      menu.toggleAttribute('data-filter-menu-above', moveAbove)
    }
    const close = (event: Event) => {
      if (!el.open || el.closest('[hidden]')) return
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        el.open = false
        el.querySelector('summary')?.focus()
        return
      }
      if (!el.contains(event.target as Node)) el.open = false
    }
    const observer = new ResizeObserver(place)
    observer.observe(bar)
    observer.observe(menu)
    if (main) observer.observe(main)
    el.addEventListener('toggle', place)
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      observer.disconnect()
      el.removeEventListener('toggle', place)
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [align, el])
  return setDetails
}

/** The list follows the search this long after the last key. */
const SEARCH_PAUSE_MS = 350

/** A text filter sent with Enter or by leaving the field; a search also while it is typed. */
function TextFilter({ name, label, value, onCommit, type = 'text', quiet = false }: { name: string; label: string; value: string; onCommit(next: string): void; type?: 'text' | 'search'; quiet?: boolean }) {
  const id = useId()
  const search = type === 'search'
  const [draft, setDraft] = useState(value)
  // what this field wrote last: its own words coming back in the address must not undo the letters typed since
  const written = useRef(value)
  // only what a person typed is written. Words that the address brought (Back, a link) wait below for their pause as well, and when the next
  // address comes before it is over, they would be written over that one
  const isTyped = useRef(false)
  const latest = useRef(onCommit)
  useEffect(() => {
    latest.current = onCommit
  })
  useEffect(() => {
    if (value === written.current) return
    written.current = value
    isTyped.current = false
    setDraft(value)
  }, [value])
  const commit = useCallback((text: string) => {
    const next = text.trim()
    if (!isTyped.current || next === written.current) return
    written.current = next
    latest.current(next)
  }, [])
  // a search answers while it is typed; its clear button is such a change, too
  useEffect(() => {
    if (!search) return
    const timer = setTimeout(() => commit(draft), SEARCH_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [search, draft, commit])
  return (
    <label htmlFor={id} className={search ? `relative min-w-0 grow ${quiet ? 'basis-16 sm:max-w-72 sm:basis-36' : 'basis-36'}` : 'flex min-w-0 items-center gap-2 text-label-sm'}>
      <span className={search ? 'sr-only' : 'font-medium'}>{label}</span>
      {search && <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />}
      <input id={id} type={type} value={draft} onChange={(e) => { isTyped.current = true; setDraft(e.target.value) }} onBlur={() => commit(draft)} enterKeyHint="done" onKeyDown={(e) => e.key === 'Enter' && commit(draft)} placeholder={search ? label : undefined} maxLength={search ? WORK_ITEM_LIMITS.queryChars : undefined} className={`${SELECT} min-w-0 ${search ? 'w-full !ps-9' : 'w-32'} ${quiet ? '!h-8 pointer-coarse:!h-10' : ''}`} data-filter={name} />
    </label>
  )
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex max-w-full min-w-0 items-center gap-2 text-label-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  )
}

/** WRK-4: what the items are grouped by, the ones that people ask for first. */
const QUIET_GROUPS = ['phase', 'assignee', 'status', 'spec', 'priority', 'type', 'label'] as const satisfies readonly WorkItemGroupField[]

/** The orders to choose from; one that a link or the table's header brought is there too. */
function sortChoices(now: string | undefined, t: (key: string) => string): Choice[] {
  const choices = [
    { value: 'key', label: t(COLUMNS.key.labelKey) },
    { value: 'priority', label: t(COLUMNS.priority.labelKey) },
    { value: 'due_date', label: t(COLUMNS.due.labelKey) },
    { value: 'status', label: t(COLUMNS.status.labelKey) },
    { value: 'assignee', label: t(COLUMNS.assignee.labelKey) },
    { value: 'title', label: t(COLUMNS.title.labelKey) },
    { value: '-updated_at', label: t('specs.views.list.lastChanged') },
  ]
  return !now || choices.some((c) => c.value === now) ? choices : [...choices, { value: now, label: t('specs.views.list.ownOrder') }]
}

/** A choice of **Options**. */
function Option({ label, value, choices, onChange, ...data }: { label: string; value: string; choices: readonly Choice[]; onChange(value: string): void } & Record<`data-${string}`, string>) {
  return (
    <label className="flex flex-col gap-1 text-label-sm">
      <span className="font-medium">{label}</span>
      <select className={`${SELECT} w-full pointer-coarse:h-11`} value={value} onChange={(event) => onChange(event.target.value)} {...data}>
        {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
    </label>
  )
}

/** The "Linked to" filter's picker kinds: a spec first (items linked to any of its documents), then the Context's own. */
export const LINKED_TO_KINDS: readonly WorkItemContextTargetKind[] = ['spec', ...WORK_ITEM_CONTEXT_KINDS]

/** Reads the project's targets: the picker's search, and the names of the address's ids. */
export interface ContextTargetsSource {
  /** What the person may look for (every kind without it). */
  kinds?: readonly WorkItemContextTargetKind[]
  search: ContextTargetSearch
  resolve(ids: readonly string[]): Promise<readonly WorkItemContextTarget[]>
}

/** "Linked to": the targets picked (each removable) and the picker that adds one; it closes on a click outside or Escape. */
function LinkedToFilter({ value, source, onChange }: { value: readonly string[]; source: ContextTargetsSource; onChange(next: string[]): void }) {
  const { t } = useTranslation()
  const ref = useFilterMenu()
  // the picker reads targets only while the list is open
  const [open, setOpen] = useState(false)
  const [named, setNamed] = useState<ReadonlyMap<string, WorkItemContextTarget>>(new Map())
  const missing = value.filter((id) => !named.has(id))
  const missingKey = missing.join(',')
  useEffect(() => {
    if (!missingKey) return
    let live = true
    source.resolve(missingKey.split(',')).then(
      (found) => live && setNamed((before) => new Map([...before, ...found.map((f) => [f.id, f] as const)])),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [missingKey, source])
  const words = (id: string) => {
    const target = named.get(id)
    return target ? `${t(CONTEXT_KIND_KEYS[target.kind])}: ${targetWords(target, t)}` : t('specs.views.filters.linkedToUnknown')
  }
  const shown = value.length === 0 ? t('specs.views.filters.any') : value.length === 1 ? words(value[0]!) : t('specs.views.filters.many', { count: value.length })
  const full = value.length >= WORK_ITEM_QUERY_LIMITS.valuesPerFilter
  return (
    <details ref={ref} className="relative" data-filter="linkedTo" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className={`${SELECT} flex cursor-pointer list-none items-center gap-1`}>
        <span className="font-medium">{t('specs.views.filters.linkedTo')}:</span> <span className="max-w-48 truncate">{shown}</span> <span aria-hidden="true">▾</span>
      </summary>
      <div className={`${FILTER_MENU} w-[28rem] !gap-2`} data-filter-menu="">
        {value.length > 0 && (
          <ul className="flex flex-col gap-1" aria-label={t('specs.views.filters.linkedToChosen')}>
            {value.map((id) => (
              <li key={id} className="flex items-center gap-2 text-label-sm" data-linked-to={id}>
                <span className="min-w-0 flex-1 truncate">{words(id)}</span>
                <SecondaryButton className="h-6 px-1.5 text-label-sm" onClick={() => onChange(value.filter((v) => v !== id))} aria-label={t('specs.views.filters.linkedToRemove', { name: words(id) })} data-linked-to-remove="">
                  {t('specs.views.filters.remove')}
                </SecondaryButton>
              </li>
            ))}
          </ul>
        )}
        {open && !full && (
          <ContextPicker
            kinds={source.kinds ?? LINKED_TO_KINDS}
            search={source.search}
            label={t('specs.views.filters.linkedTo')}
            taken={new Set(value)}
            onPick={(target) => {
              setNamed((before) => new Map([...before, [target.id, target]]))
              onChange([...value, target.id])
            }}
          />
        )}
      </div>
    </details>
  )
}

export interface FiltersBarProps {
  state: ViewState
  onChange(next: ViewState): void
  viewControls?: ReactNode
  /** "My work": every item is the person's, and phases are each project's. */
  myWork: boolean
  people: ReadonlyArray<{ userId: string; displayName: string | null }>
  phases: ReadonlyArray<{ id: string; name: string }>
  /** They are not there yet, or could not be read. */
  phasesUnread?: boolean
  columns: readonly ColumnChoice[]
  /** The columns the person may show. */
  choices: readonly TableColumnId[]
  onToggleColumn(id: TableColumnId): void
  /** The page: the table groups rows and chooses columns; the board chooses its columns' field and swimlanes. */
  kind?: ViewKind
  /** WI-3: the project's Context targets ("Linked to"); absent on "My work". */
  contextTargets?: ContextTargetsSource
  /** WI-4: the project's statuses; with its own, the status filter lists them (by id). */
  statuses?: WorkItemStatusList | null
  /** WRK-4: one line without a box: how the view is made stands behind **Options**, and `look` changes how it is drawn. */
  quiet?: { look: { isList: boolean; onChange(): void } | null }
}

export function FiltersBar({ state, onChange, viewControls, myWork, people, phases, phasesUnread = false, columns, choices, onToggleColumn, kind = 'table', contextTargets, statuses, quiet }: FiltersBarProps) {
  const { t } = useTranslation()
  const panelId = useId()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const f = state.filters
  const set = <K extends keyof ViewFilters>(key: K, value: ViewFilters[K] | undefined) => onChange({ ...withFilter(state, key, value), view: state.view })
  const columnsRef = useFilterMenu('end')
  const optionsRef = useFilterMenu('end')
  const filterCount = Object.entries(f).filter(([key, value]) => key !== 'q' && value !== 'with').length
  const any = filterCount > 0 || Boolean(f.q)
  return (
    <div className={quiet ? 'views-filters-quiet min-w-0' : 'min-w-0 rounded-lg border border-border bg-sunken'} data-views-filters={quiet ? 'quiet' : ''}>
      <div className={quiet ? 'flex flex-wrap items-center gap-2' : 'flex flex-wrap items-center gap-x-4 gap-y-3 p-3'}>
        {viewControls}
        <div className={`flex min-w-0 flex-wrap items-center gap-2 ${quiet ? 'grow basis-40 sm:basis-64' : 'grow basis-72'}`}>
          <TextFilter name="q" type="search" quiet={quiet !== undefined} label={t('specs.views.filters.search')} value={f.q ?? ''} onCommit={(v) => set('q', v || undefined)} />
          <SecondaryButton
            className={`${quiet ? 'h-8 pointer-coarse:h-11' : 'h-9'} gap-2 !px-2.5 text-label-sm aria-expanded:border-accent/40 aria-expanded:bg-accent-tint`}
            aria-controls={panelId}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            data-filters-toggle=""
          >
            <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0" />
            <span className={quiet ? 'max-sm:sr-only' : undefined}>{t('specs.workItems.list.filters')}</span>
            {filterCount > 0 && <span className="rounded-full bg-accent-tint px-1.5 text-label-sm font-semibold text-accent">{filterCount}</span>}
            <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 ${filtersOpen ? 'rotate-180' : ''}`} />
          </SecondaryButton>
          {any && <SecondaryButton className={`${quiet ? 'h-8 pointer-coarse:h-11' : 'h-9'} !px-2.5 text-label-sm`} onClick={() => onChange({ ...state, filters: withoutFilters(f) })} data-clear-filters="">{t('specs.views.filters.clear')}</SecondaryButton>}
        </div>
        {quiet && (
          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ms-auto">
            {kind !== 'roadmap' && (
              <details ref={optionsRef} className="relative" data-view-options="">
                <summary className="flex h-8 cursor-pointer list-none items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-label-sm font-medium hover:bg-fill-hover pointer-coarse:h-11">
                  {t('specs.views.list.options')} <ChevronDown aria-hidden="true" className="size-3.5" />
                </summary>
                <div className={`${FILTER_MENU} w-64 !gap-3 !p-3`} data-filter-menu="">
                  {kind === 'board' ? (
                    <>
                      <Option label={t('specs.views.board.columnsBy')} value={boardField(state.group)} onChange={(v) => onChange({ ...state, group: v as BoardField })} choices={BOARD_FIELDS.map((g) => ({ value: g, label: t(GROUP_KEYS[g]) }))} data-board-field="" />
                      <Option label={t('specs.views.board.swimlanes')} value={state.lanes ?? ''} onChange={(v) => onChange({ ...state, lanes: (v || null) as Lanes | null })} choices={[{ value: '', label: t('specs.views.board.noSwimlanes') }, ...BOARD_SWIMLANES.map((l) => ({ value: l, label: t(LANE_KEYS[l]) }))]} data-board-lanes="" />
                    </>
                  ) : (
                    <>
                      <Option label={t('specs.views.groupBy')} value={state.group ?? ''} onChange={(v) => onChange({ ...state, group: (v || null) as WorkItemGroupField | null })} choices={[{ value: '', label: t('specs.views.noGrouping') }, ...QUIET_GROUPS.map((g) => ({ value: g, label: t(g === 'spec' ? 'specs.views.list.requirement' : GROUP_KEYS[g]) }))]} data-group-by="" />
                      <Option label={t('specs.views.list.sortBy')} value={state.sort[0] ?? 'key'} onChange={(v) => onChange({ ...state, sort: v === 'key' ? [] : [v] })} choices={sortChoices(state.sort[0], t)} data-sort-by="" />
                      <fieldset className="flex flex-col gap-1">
                        <legend className="pb-1 text-label-sm font-medium">{t('specs.views.list.shownFields')}</legend>
                        {choices.filter((id) => !COLUMNS[id].fixed).map((id) => (
                          <label key={id} className="flex items-center gap-2 text-label-sm pointer-coarse:min-h-11">
                            <input type="checkbox" className="size-4" checked={columns.some((c) => c.id === id)} onChange={() => onToggleColumn(id)} data-column-toggle={id} />
                            {t(COLUMNS[id].labelKey)}
                          </label>
                        ))}
                      </fieldset>
                    </>
                  )}
                </div>
              </details>
            )}
            {quiet.look && (
              <SecondaryButton className="h-8 gap-1.5 !px-2.5 text-label-sm pointer-coarse:h-11" onClick={quiet.look.onChange} data-view-look={quiet.look.isList ? 'table' : 'list'}>
                {quiet.look.isList ? <Table2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : <ListIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
                {t(quiet.look.isList ? 'specs.views.kinds.table' : 'specs.views.list.list')}
              </SecondaryButton>
            )}
          </div>
        )}
        {!quiet && kind !== 'roadmap' && <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ms-auto">
          {kind === 'board' && (
            <>
              <Labelled label={t('specs.views.board.columnsBy')}>
                <select className={SELECT} value={boardField(state.group)} onChange={(e) => onChange({ ...state, group: e.target.value as BoardField })} data-board-field="">
                  {BOARD_FIELDS.map((g) => <option key={g} value={g}>{t(GROUP_KEYS[g])}</option>)}
                </select>
              </Labelled>
              <Labelled label={t('specs.views.board.swimlanes')}>
                <select className={SELECT} value={state.lanes ?? ''} onChange={(e) => onChange({ ...state, lanes: (e.target.value || null) as Lanes | null })} data-board-lanes="">
                  <option value="">{t('specs.views.board.noSwimlanes')}</option>
                  {BOARD_SWIMLANES.map((l) => <option key={l} value={l}>{t(LANE_KEYS[l])}</option>)}
                </select>
              </Labelled>
            </>
          )}
          {kind === 'table' && (
            <>
              {!myWork && (
                <Labelled label={t('specs.views.groupBy')}>
                  <select className={SELECT} value={state.group ?? ''} onChange={(e) => onChange({ ...state, group: (e.target.value || null) as WorkItemGroupField | null })} data-group-by="">
                    <option value="">{t('specs.views.noGrouping')}</option>
                    {WORK_ITEM_GROUP_FIELDS.map((g) => <option key={g} value={g}>{t(GROUP_KEYS[g])}</option>)}
                  </select>
                </Labelled>
              )}
              <details ref={columnsRef} className="relative" data-columns-menu="">
                <summary className={`${SELECT} flex cursor-pointer list-none items-center gap-1.5`}>
                  {t('specs.views.columnsMenu')} <ChevronDown aria-hidden="true" className="size-3.5" />
                </summary>
                <fieldset className={`${FILTER_MENU} w-56`} data-filter-menu="">
                  <legend className="sr-only">{t('specs.views.columnsMenu')}</legend>
                  {choices.map((id) => (
                    <label key={id} className="flex items-center gap-2 text-label-sm">
                      <input type="checkbox" className="size-4" checked={columns.some((c) => c.id === id)} disabled={COLUMNS[id].fixed} onChange={() => onToggleColumn(id)} data-column-toggle={id} />
                      {t(COLUMNS[id].labelKey)}
                    </label>
                  ))}
                </fieldset>
              </details>
            </>
          )}
        </div>}
      </div>
      <div id={panelId} hidden={!filtersOpen} className={quiet ? 'mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-sunken p-3' : 'flex flex-wrap items-center gap-2 border-t border-border p-3'} role="group" aria-label={t('specs.workItems.list.filters')}>
        {!myWork && (statuses?.custom || (f.statusId?.length ?? 0) > 0) ? (
          // WI-4: the project's own statuses (a saved view's categories stay in `status`, shown as its own filter)
          <ChoiceMenu name="statusId" label={t('specs.workItems.field.status')} choices={statuses?.custom ? statusChoices(statuses, t, { order: 'board' }).map((s) => ({ value: s.value, label: s.label })) : []} selected={f.statusId ?? []} onChange={(v) => set('statusId', v as ViewFilters['statusId'])} />
        ) : null}
        {!(statuses?.custom && !myWork) || (f.status?.length ?? 0) > 0 ? (
          <ChoiceMenu name="status" label={!myWork && (statuses?.custom || (f.statusId?.length ?? 0) > 0) ? t('specs.views.filters.statusCategory') : t('specs.workItems.field.status')} choices={WORK_ITEM_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]) }))} selected={f.status ?? []} onChange={(v) => set('status', v as ViewFilters['status'])} />
        ) : null}
        <ChoiceMenu name="priority" label={t('specs.workItems.field.priority')} choices={WORK_ITEM_PRIORITIES.map((p) => ({ value: p, label: t(PRIORITY_KEYS[p]) }))} selected={f.priority ?? []} onChange={(v) => set('priority', v as ViewFilters['priority'])} />
        <ChoiceMenu name="type" label={t('specs.workItems.field.type')} choices={WORK_ITEM_TYPES.map((x) => ({ value: x, label: t(ITEM_TYPE_KEYS[x]) }))} selected={f.type ?? []} onChange={(v) => set('type', v as ViewFilters['type'])} />
        {!myWork && (
          <ChoiceMenu
            name="assignee"
            label={t('specs.workItems.field.assignee')}
            choices={[{ value: 'me', label: t('specs.views.filters.me') }, { value: 'none', label: t('specs.workItems.unassigned') }, ...people.map((p) => ({ value: p.userId, label: p.displayName ?? t('specs.members.unnamed') }))]}
            // somebody is always there: the person who looks
            isUnread={people.length === 0}
            selected={f.assignee ?? []}
            onChange={(v) => set('assignee', v as ViewFilters['assignee'])}
          />
        )}
        {!myWork && (
          <ChoiceMenu
            name="phase"
            label={t('specs.workItems.field.phase')}
            choices={[...WORK_ITEM_RELATIVE_PHASES.map((r) => ({ value: r, label: t(RELATIVE_PHASE_KEYS[r]) })), { value: 'none', label: t('specs.views.groups.noPhase') }, ...phases.map((p) => ({ value: p.id, label: p.name }))]}
            isUnread={phasesUnread}
            selected={f.phase ?? []}
            onChange={(v) => set('phase', v as ViewFilters['phase'])}
          />
        )}
        <ChoiceMenu name="linked" label={t('specs.views.filters.linked')} choices={WORK_ITEM_CONTEXT_KINDS.map((k) => ({ value: k, label: t(CONTEXT_KIND_KEYS[k]) }))} selected={f.linked ?? []} onChange={(v) => set('linked', v as ViewFilters['linked'])} />
        {contextTargets && <LinkedToFilter value={f.linkedTo ?? []} source={contextTargets} onChange={(v) => set('linkedTo', v)} />}
        <TextFilter name="label" label={t('specs.workItems.field.labels')} value={(f.label ?? []).join(', ')} onCommit={(v) => set('label', parseLabels(v))} />
        <Labelled label={t('specs.views.filters.due')}>
          <select className={SELECT} value={f.due === 'overdue' || f.due === 'this_week' ? f.due : f.due ? 'other' : ''} onChange={(e) => set('due', (e.target.value || undefined) as ViewFilters['due'])} data-filter="due">
            <option value="">{t('specs.views.filters.any')}</option>
            <option value="overdue">{t('specs.views.filters.overdue')}</option>
            <option value="this_week">{t('specs.views.filters.thisWeek')}</option>
            {f.due && f.due !== 'overdue' && f.due !== 'this_week' && <option value="other">{f.due}</option>}
          </select>
        </Labelled>
        <Labelled label={t('specs.views.filters.blocked')}>
          <select className={SELECT} value={f.blocked === undefined ? '' : String(f.blocked)} onChange={(e) => set('blocked', e.target.value === '' ? undefined : e.target.value === 'true')} data-filter="blocked">
            <option value="">{t('specs.views.filters.any')}</option>
            <option value="true">{t('specs.views.filters.blockedOnly')}</option>
            <option value="false">{t('specs.views.filters.notBlocked')}</option>
          </select>
        </Labelled>
        <Labelled label={t('specs.views.filters.reworded')}>
          <select className={SELECT} value={f.reworded === undefined ? '' : String(f.reworded)} onChange={(e) => set('reworded', e.target.value === '' ? undefined : e.target.value === 'true')} data-filter="reworded">
            <option value="">{t('specs.views.filters.any')}</option>
            <option value="true">{t('specs.views.filters.rewordedOnly')}</option>
            <option value="false">{t('specs.views.filters.notReworded')}</option>
          </select>
        </Labelled>
      </div>
    </div>
  )
}
