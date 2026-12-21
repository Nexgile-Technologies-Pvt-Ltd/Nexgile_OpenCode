/**
 * The views' filters (SPC-11 step 3): status, priority, type, assignee, phase (WI-5: also the current, previous and
 * next phase, and all past or upcoming ones, as the calendar moves) and labels as lists to tick, due date,
 * blocked, words of the title or a key, the group rows and the columns shown (the board: its columns' field and its
 * swimlanes). Each change writes the address
 * (`viewSearch`), so a copied link shows the same rows. The lists open in place (`<details>`): on a narrow screen they
 * open below the bar rather than over the page's edge.
 *
 * WI-3: **Linked** ticks kinds of an item's Context (documents, knowledge files, feedback, themes); **Linked to** (a
 * project's views) picks targets with the Context's picker, a spec standing for any of its documents, and names those of
 * the address by reading them (`context-targets?id=`).
 */
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Search, SlidersHorizontal } from 'lucide-react'
import {
  BOARD_SWIMLANES,
  WORK_ITEM_CONTEXT_KINDS,
  WORK_ITEM_GROUP_FIELDS,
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
import { withFilter, type Lanes, type ViewFilters, type ViewKind, type ViewState } from './model/query-url'
import { statusChoices } from '../items/statuses'

const GROUP_KEYS: Readonly<Record<WorkItemGroupField, string>> = {
  status: 'specs.workItems.field.status',
  priority: 'specs.workItems.field.priority',
  type: 'specs.workItems.field.type',
  assignee: 'specs.workItems.field.assignee',
  phase: 'specs.workItems.field.phase',
  label: 'specs.views.groups.label',
}

/** WI-5: the phase filters that follow the calendar, listed before the project's own phases. */
export const RELATIVE_PHASE_KEYS: Readonly<Record<WorkItemRelativePhase, string>> = {
  current: 'specs.views.filters.phaseCurrent',
  previous: 'specs.views.filters.phasePrevious',
  next: 'specs.views.filters.phaseNext',
  past: 'specs.views.filters.phasePast',
  upcoming: 'specs.views.filters.phaseUpcoming',
}

const SELECT = 'h-9 max-w-full rounded-md border border-border bg-background px-2.5 text-label-sm'

interface Choice {
  value: string
  label: string
}

/** A list of values to tick, opened from its button; it closes on a click outside or Escape. */
function ChoiceMenu({ name, label, choices, selected, onChange }: { name: string; label: string; choices: readonly Choice[]; selected: readonly string[]; onChange(next: string[]): void }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDetailsElement>(null)
  useClickOutside(ref)
  const shown = selected.length === 0 ? t('specs.views.filters.any') : selected.length === 1 ? choices.find((c) => c.value === selected[0])?.label ?? selected[0] : t('specs.views.filters.many', { count: selected.length })
  return (
    <details ref={ref} className="relative" data-filter={name}>
      <summary className={`${SELECT} flex cursor-pointer list-none items-center gap-1`}>
        <span className="font-medium">{label}:</span> <span className="max-w-40 truncate">{shown}</span> <span aria-hidden="true">▾</span>
      </summary>
      <fieldset className="z-20 mt-1 flex max-h-72 w-full flex-col gap-1 overflow-auto rounded-md border border-border bg-background p-2 shadow-modal-small sm:absolute sm:left-0 sm:top-full sm:w-56">
        <legend className="sr-only">{label}</legend>
        {choices.map((c) => (
          <label key={c.value} className="flex items-center gap-2 text-label-sm">
            <input
              type="checkbox"
              className="size-4"
              checked={selected.includes(c.value)}
              onChange={(event) => onChange(event.target.checked ? [...selected, c.value] : selected.filter((v) => v !== c.value))}
              data-filter-value={c.value}
            />
            <span className="truncate">{c.label}</span>
          </label>
        ))}
      </fieldset>
    </details>
  )
}

function useClickOutside(ref: RefObject<HTMLDetailsElement | null>) {
  useEffect(() => {
    const close = (event: Event) => {
      const el = ref.current
      if (!el?.open || el.closest('[hidden]')) return
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        el.open = false
        el.querySelector('summary')?.focus()
        return
      }
      if (!el.contains(event.target as Node)) el.open = false
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [ref])
}

/** A text filter sent with Enter or by leaving the field. */
function TextFilter({ name, label, value, onCommit, type = 'text' }: { name: string; label: string; value: string; onCommit(next: string): void; type?: 'text' | 'search' }) {
  const id = useId()
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (draft.trim() !== value) onCommit(draft.trim())
  }
  const search = type === 'search'
  return (
    <label htmlFor={id} className={search ? 'relative min-w-0 grow basis-36' : 'flex min-w-0 items-center gap-2 text-label-sm'}>
      <span className={search ? 'sr-only' : 'font-medium'}>{label}</span>
      {search && <Search aria-hidden="true" className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />}
      <input id={id} type={type} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && commit()} placeholder={search ? label : undefined} className={`${SELECT} min-w-0 ${search ? 'w-full !ps-9' : 'w-32'}`} data-filter={name} />
    </label>
  )
}

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-label-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  )
}

/** The "Linked to" filter's picker kinds: a spec first (items linked to any of its documents), then the Context's own. */
export const LINKED_TO_KINDS: readonly WorkItemContextTargetKind[] = ['spec', ...WORK_ITEM_CONTEXT_KINDS]

/** Reads the project's targets: the picker's search, and the names of the address's ids. */
export interface ContextTargetsSource {
  search: ContextTargetSearch
  resolve(ids: readonly string[]): Promise<readonly WorkItemContextTarget[]>
}

/** "Linked to": the targets picked (each removable) and the picker that adds one; it closes on a click outside or Escape. */
function LinkedToFilter({ value, source, onChange }: { value: readonly string[]; source: ContextTargetsSource; onChange(next: string[]): void }) {
  const { t } = useTranslation()
  const ref = useRef<HTMLDetailsElement>(null)
  useClickOutside(ref)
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
      <div className="z-20 mt-1 flex w-full flex-col gap-2 rounded-md border border-border bg-background p-2 shadow-modal-small sm:absolute sm:left-0 sm:top-full sm:w-[28rem]">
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
            kinds={LINKED_TO_KINDS}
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
}

export function FiltersBar({ state, onChange, viewControls, myWork, people, phases, columns, choices, onToggleColumn, kind = 'table', contextTargets, statuses }: FiltersBarProps) {
  const { t } = useTranslation()
  const panelId = useId()
  const [filtersOpen, setFiltersOpen] = useState(false)
  const f = state.filters
  const set = <K extends keyof ViewFilters>(key: K, value: ViewFilters[K] | undefined) => onChange({ ...withFilter(state, key, value), view: state.view })
  const columnsRef = useRef<HTMLDetailsElement>(null)
  useClickOutside(columnsRef)
  const filterCount = Object.keys(f).filter((key) => key !== 'q').length
  const any = filterCount > 0 || Boolean(f.q)
  return (
    <div className="min-w-0 rounded-lg border border-border bg-sunken" data-views-filters="">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-3">
        {viewControls}
        <div className="flex min-w-0 grow basis-72 flex-wrap items-center gap-2 lg:max-w-lg">
          <TextFilter name="q" type="search" label={t('specs.views.filters.search')} value={f.q ?? ''} onCommit={(v) => set('q', v || undefined)} />
          <SecondaryButton
            className="h-9 gap-2 !px-2.5 text-label-sm aria-expanded:border-accent/40 aria-expanded:bg-accent-tint"
            aria-controls={panelId}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((open) => !open)}
            data-filters-toggle=""
          >
            <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0" />
            {t('specs.workItems.list.filters')}
            {filterCount > 0 && <span className="rounded-full bg-accent-tint px-1.5 text-label-xs font-semibold text-accent">{filterCount}</span>}
            <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 ${filtersOpen ? 'rotate-180' : ''}`} />
          </SecondaryButton>
          {any && <SecondaryButton className="h-9 !px-2.5 text-label-sm" onClick={() => onChange({ ...state, filters: {} })} data-clear-filters="">{t('specs.views.filters.clear')}</SecondaryButton>}
        </div>
        {kind !== 'roadmap' && <div className="flex min-w-0 flex-wrap items-center gap-2 sm:ms-auto">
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
                <fieldset className="z-20 mt-1 flex w-full flex-col gap-1 rounded-md border border-border bg-background p-2 shadow-modal-small sm:absolute sm:end-0 sm:top-full sm:w-56">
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
      <div id={panelId} hidden={!filtersOpen} className="flex flex-wrap items-center gap-2 border-t border-border p-3" role="group" aria-label={t('specs.workItems.list.filters')}>
        {statuses?.custom && !myWork ? (
          // WI-4: the project's own statuses (a saved view's categories stay in `status`, shown as its own filter)
          <ChoiceMenu name="statusId" label={t('specs.workItems.field.status')} choices={statusChoices(statuses, t, { order: 'board' }).map((s) => ({ value: s.value, label: s.label }))} selected={f.statusId ?? []} onChange={(v) => set('statusId', v as ViewFilters['statusId'])} />
        ) : null}
        {!(statuses?.custom && !myWork) || (f.status?.length ?? 0) > 0 ? (
          <ChoiceMenu name="status" label={statuses?.custom && !myWork ? t('specs.views.filters.statusCategory') : t('specs.workItems.field.status')} choices={WORK_ITEM_STATUSES.map((s) => ({ value: s, label: t(STATUS_KEYS[s]) }))} selected={f.status ?? []} onChange={(v) => set('status', v as ViewFilters['status'])} />
        ) : null}
        <ChoiceMenu name="priority" label={t('specs.workItems.field.priority')} choices={WORK_ITEM_PRIORITIES.map((p) => ({ value: p, label: t(PRIORITY_KEYS[p]) }))} selected={f.priority ?? []} onChange={(v) => set('priority', v as ViewFilters['priority'])} />
        <ChoiceMenu name="type" label={t('specs.workItems.field.type')} choices={WORK_ITEM_TYPES.map((x) => ({ value: x, label: t(ITEM_TYPE_KEYS[x]) }))} selected={f.type ?? []} onChange={(v) => set('type', v as ViewFilters['type'])} />
        {!myWork && (
          <ChoiceMenu
            name="assignee"
            label={t('specs.workItems.field.assignee')}
            choices={[{ value: 'me', label: t('specs.views.filters.me') }, { value: 'none', label: t('specs.workItems.unassigned') }, ...people.map((p) => ({ value: p.userId, label: p.displayName ?? t('specs.workItems.formerMember') }))]}
            selected={f.assignee ?? []}
            onChange={(v) => set('assignee', v as ViewFilters['assignee'])}
          />
        )}
        {!myWork && (
          <ChoiceMenu
            name="phase"
            label={t('specs.workItems.field.phase')}
            choices={[...WORK_ITEM_RELATIVE_PHASES.map((r) => ({ value: r, label: t(RELATIVE_PHASE_KEYS[r]) })), { value: 'none', label: t('specs.views.groups.noPhase') }, ...phases.map((p) => ({ value: p.id, label: p.name }))]}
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
      </div>
    </div>
  )
}
