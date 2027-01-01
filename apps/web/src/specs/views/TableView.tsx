/**
 * The table of work items (SPC-11 step 3): TanStack Table in manual mode (the server filters, sorts and pages; the
 * table holds the columns, their order, widths and cells) with rows windowed by `@tanstack/react-virtual`, so 5,000
 * rows draw only the 30 or so in view. It scrolls inside its own region (never the page, so a 360 px screen has no
 * horizontal page scroll) and is a grid: a header row with sort buttons (`aria-sort`) and resize handles (also moved
 * with the arrow keys), group rows that fold and open with their counts, a checkbox per row (Shift+click for the rows
 * between) and a "more" row at the end of a section that reads its next 200 rows when it comes into view.
 *
 * With the keyboard (step 6): one cell of the rows is the grid's Tab stop; the arrow keys, Home, End (with Ctrl: the
 * first and last row), Page Up and Page Down move it; Enter (or F2) edits the cell's value, follows its link or opens
 * its group; Escape, or Enter after a pick, comes back to the cell; Space ticks the row's checkbox.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from '@tanstack/react-table'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import type { WorkItemGroupField, WorkItemListItem, WorkItemPriority, WorkItemStatus, WorkItemType } from '@nexgile/platform-client'
import { usePrinting } from '../../printing'
import { nameProps } from '../../shell/display'
import { SecondaryButton } from '../../pages/page-parts'
import { inLetters, textScale } from '../components/text-scale'
import { ITEM_TYPE_KEYS, PRIORITY_KEYS, STATUS_KEYS } from '../items/model'
import { Cell, CellActionsContext, type CellActions } from './cells'
import { ariaSort, clampWidth, COLUMNS, COLUMN_WIDTH, type ColumnChoice, type TableColumnId } from './model/columns'
import { cellId, clampPos, eachRow, moveCell, parseCellId, withRow, type GridPos, type GridRowKind } from './model/grid-nav'
import { NONE, type ProjectRow, type Row, type Section } from './model/sections'
import type { Selection } from './model/selection'
import { isStatusId } from '../items/statuses'
import type { ProjectPerson } from '../project-people'

/** Height of every row (items, groups, "more"), for a mouse and for a finger with the line below it: fixed, so the windowing knows where each row is. */
const [ROW_HEIGHT, ROW_HEIGHT_TOUCH] = [40, 45]
/** The rows' region shows at most this many pixels before it scrolls. */
const REGION_MAX = 640
const CHECK_WIDTH = 44

/** A row of the table: the sections' rows, and in "My work" a project's heading. */
export type TableRow = Row | ProjectRow

export interface TableViewProps {
  /** The grid's name ("Work items"). */
  label: string
  columns: readonly ColumnChoice[]
  rows: readonly TableRow[]
  sort: readonly string[]
  /** The field of the group rows (their names), or null. */
  groupBy: WorkItemGroupField | null
  /** null: no checkboxes (no right to edit, or "My work"). */
  selection: Selection | null
  /** The ids of the item rows, in order (the selection's order). */
  order: readonly string[]
  headerCheck: 'checked' | 'mixed' | 'unchecked'
  actions: CellActions
  onSort(column: TableColumnId): void
  onResize(column: TableColumnId, width: number): void
  onToggleGroup(sectionId: string): void
  onLoadMore(sectionId: string): void
  onSelect(id: string, shift: boolean): void
  onSelectAll(): void
  /** UIK-2: the key of the item that is open beside the table. Its row is kept in sight. */
  shown?: string | null
  /** Tests: the region's size before the browser measures it (server rendering). */
  initialRect?: { width: number; height: number }
}

/** A group row's words: the status, priority or type in words, a person's or phase's name, a label, or "No …". */
export function groupName(groupBy: WorkItemGroupField | null, section: Pick<Section, 'id' | 'value' | 'name'>, t: (key: string) => string, people: readonly Pick<ProjectPerson, 'userId'>[] = []): string {
  const v = section.value
  switch (groupBy) {
    case 'status':
      // WI-4: a status of the project's own is named by the group; a category by its words
      return !v ? '' : isStatusId(v) ? (section.name ?? '') : t(STATUS_KEYS[v as WorkItemStatus] ?? v)
    case 'priority':
      return v ? t(PRIORITY_KEYS[v as WorkItemPriority] ?? v) : ''
    case 'type':
      return v ? t(ITEM_TYPE_KEYS[v as WorkItemType] ?? v) : ''
    case 'assignee':
      return section.id === NONE ? t('specs.workItems.unassigned') : section.name ?? t(people.some((p) => p.userId === v) ? 'specs.members.unnamed' : 'specs.workItems.formerMember')
    case 'phase':
      return section.id === NONE ? t('specs.views.groups.noPhase') : section.name ?? t('specs.views.phaseUnknown')
    case 'label':
      return section.id === NONE ? t('specs.views.groups.noLabel') : v ?? ''
    case 'spec':
      return section.id === NONE ? t('specs.views.noSpec') : section.name ?? t('specs.views.specUnknown')
    case null:
      return ''
  }
}

function HeaderCheck({ state, onChange, label }: { state: 'checked' | 'mixed' | 'unchecked'; onChange(): void; label: string }) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'mixed'
  }, [state])
  return <input ref={ref} type="checkbox" checked={state === 'checked'} onChange={onChange} aria-label={label} className="size-4" data-select-all="" />
}

/** The end of a section with more rows: reading starts when it is drawn (it came into view); Retry after a failure. */
export function MoreRow({ section, onLoadMore }: { section: Section; onLoadMore(id: string): void }) {
  const { t } = useTranslation()
  useEffect(() => {
    // A group that opens by itself (its phase is not finished any more) reads as soon as it is open
    if (section.status === 'idle' && !section.complete && !section.collapsed) onLoadMore(section.id)
  }, [section.status, section.complete, section.collapsed, section.id, onLoadMore])
  if (section.status === 'error') {
    return (
      <span className="flex items-center gap-2">
        <span className="text-destructive">{t('specs.views.moreFailed')}</span>
        <SecondaryButton className="!py-0.5" tabIndex={-1} onClick={() => onLoadMore(section.id)} data-load-more-retry="">{t('specs.project.retry')}</SecondaryButton>
      </span>
    )
  }
  return <span className="text-foreground/70" data-loading-more="">{t('specs.views.loadingMore')}</span>
}

export function TableView(props: TableViewProps) {
  const { t } = useTranslation()
  const { columns, rows, selection } = props
  const regionRef = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props

  const columnDefs = useMemo<ColumnDef<WorkItemListItem>[]>(
    () => columns.map((c) => ({ id: c.id, size: c.width, minSize: 60, maxSize: 800, header: () => t(COLUMNS[c.id].labelKey), cell: (ctx) => <Cell column={c.id} item={ctx.row.original} /> })),
    [columns, t],
  )
  const itemRows = useMemo(() => rows.filter((r): r is Extract<Row, { kind: 'item' }> => r.kind === 'item'), [rows])
  const table = useReactTable({
    data: useMemo(() => itemRows.map((r) => r.item), [itemRows]),
    columns: columnDefs,
    getCoreRowModel: getCoreRowModel(),
    // the server filters, sorts and pages: the table never reorders or drops a row
    manualFiltering: true,
    manualSorting: true,
    manualPagination: true,
    getRowId: (item, index) => `${index}:${item.id}`,
  })
  const tableRows = table.getRowModel().rows
  const rowOf = new Map<number, (typeof tableRows)[number]>()
  {
    let i = 0
    rows.forEach((r, at) => {
      if (r.kind === 'item') rowOf.set(at, tableRows[i++]!)
    })
  }

  const headers = table.getHeaderGroups()[0]?.headers ?? []
  // the keyboard grid: the cell with the Tab stop, kept inside the rows there are now
  const kinds = useMemo<GridRowKind[]>(() => rows.map((r) => (r.kind === 'item' ? 'item' : 'span')), [rows])
  const cols = headers.length + (selection ? 1 : 0)
  const [active, setActive] = useState<GridPos>({ row: 0, col: 0 })
  const pos = clampPos(active, { rows: kinds, cols })
  const focusNext = useRef(false)
  const tabStop = rows.length > 0 ? cellId(pos, kinds) : null

  const rowHeight = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? ROW_HEIGHT_TOUCH : ROW_HEIGHT
  const isPrinting = usePrinting()
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => regionRef.current,
    estimateSize: () => rowHeight,
    overscan: 12,
    // the row with the Tab stop is drawn even when it is scrolled away, so Tab always finds the grid
    rangeExtractor: useCallback((range: Range) => (isPrinting ? eachRow(rows.length) : withRow(defaultRangeExtractor(range), rows.length > 0 ? pos.row : null)), [isPrinting, pos.row, rows.length]),
    ...(props.initialRect ? { initialRect: props.initialRect } : {}),
  })
  useEffect(() => {
    if (!focusNext.current || !tabStop) return
    focusNext.current = false
    // the region's scroll padding keeps the row clear of the sticky header
    regionRef.current?.querySelector<HTMLElement>(`[data-grid-cell="${tabStop}"]`)?.focus()
  }, [tabStop])

  // The item beside the table: a press on a row never moves the rows; J and K, and a link to an item, bring its row into sight
  const shown = props.shown ?? null
  const shownAt = useMemo(() => (shown === null ? -1 : rows.findIndex((r) => r.kind === 'item' && r.item.key === shown)), [rows, shown])
  const isListed = shownAt >= 0
  const at = useRef(shownAt)
  at.current = shownAt
  const pressed = useRef<string | null>(null)
  useEffect(() => {
    const region = regionRef.current
    if (!region || shown === null || !isListed) return
    const wasPressed = pressed.current === shown
    pressed.current = null
    if (wasPressed) return
    const row = region.querySelector(`[data-work-item-row="${CSS.escape(shown)}"]`)
    if (row) row.scrollIntoView({ block: 'nearest' })
    else region.scrollTop = Math.max(0, at.current * rowHeight - region.clientHeight / 2)
  }, [shown, isListed, rowHeight])

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const cell = target.closest<HTMLElement>('[data-grid-cell]')
    if (!cell) return
    if (target !== cell) {
      // The open picker owns Enter and Escape. Cancelling either here leaves it open.
      if (target.closest('select') && CSS.supports('selector(select:open)') && cell.querySelector('select:open')) return
      // in the cell's control: Escape, or Enter after a pick or a typed value, comes back to the cell
      const picked = target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.type !== 'checkbox')
      if (event.key === 'Escape' || (event.key === 'Enter' && picked)) {
        event.preventDefault()
        cell.focus()
      }
      return
    }
    if (event.key === 'Enter' || event.key === 'F2' || event.key === ' ') {
      const control = cell.querySelector<HTMLElement>('select, input, textarea, button, a[href]')
      event.preventDefault()
      if (!control) return
      const box = control instanceof HTMLInputElement && control.type === 'checkbox'
      if (event.key === ' ') {
        if (box) control.click()
      } else if (control instanceof HTMLAnchorElement || control instanceof HTMLButtonElement) control.click()
      else control.focus()
      return
    }
    const next = moveCell(pos, { key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey }, { rows: kinds, cols, page: Math.max(1, Math.floor(REGION_MAX / rowHeight) - 2) })
    if (!next) return
    event.preventDefault()
    focusNext.current = true
    setActive(next)
  }
  // a click (or a focus from elsewhere) in a cell moves the Tab stop there
  const onGridFocus = (event: FocusEvent<HTMLDivElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-grid-cell]')
    const at = parseCellId(cell?.dataset.gridCell, pos.col)
    if (at && (at.row !== pos.row || at.col !== pos.col)) setActive(at)
  }
  const onRowPress = (event: MouseEvent<HTMLDivElement>) => {
    pressed.current = (event.target as Element).closest<HTMLElement>('[data-work-item-row]')?.dataset.workItemRow ?? null
  }
  const cellProps = (row: number, col: number | '*') => {
    const id = `${row}:${col}`
    return { tabIndex: id === tabStop ? 0 : -1, 'data-grid-cell': id }
  }
  const check = selection ? CHECK_WIDTH : 0
  /** The widths are for letters of 16 pixels, and grow with them. */
  const width = check + headers.reduce((sum, h) => sum + h.getSize(), 0)
  // Fill the title first, then distribute any space beyond its resize limit among default columns.
  // The grid's minimum width keeps short screens scrollable. Explicit widths stay in the saved layout.
  const autoTitle = columns.some(c => c.id === 'title' && c.width === COLUMNS.title.width)
  const columnStyle = (id: TableColumnId, size: number) => {
    if (!autoTitle || id === 'key' || size !== COLUMNS[id].width) return { width: inLetters(size) }
    if (id === 'title') return { width: `min(${inLetters(COLUMN_WIDTH.max)}, 100% - ${inLetters(width - size)})` }
    return { width: inLetters(size), flexGrow: 1 }
  }
  const keyWidth = columns.find(c => c.id === 'key')?.width ?? COLUMNS.key.width
  const height = Math.min(REGION_MAX, (rows.length + 1) * rowHeight + 2)
  const loadMore = useMemo(() => (id: string) => latest.current.onLoadMore(id), [])

  const startResize = (event: ReactPointerEvent<HTMLDivElement>, id: TableColumnId) => {
    event.preventDefault()
    const x0 = event.clientX
    const target = event.currentTarget
    const letters = textScale()
    const from = target.parentElement!.offsetWidth
    target.setPointerCapture?.(event.pointerId)
    const move = (e: PointerEvent) => latest.current.onResize(id, clampWidth((from + e.clientX - x0) / letters))
    const up = () => {
      target.removeEventListener('pointermove', move)
      target.removeEventListener('pointerup', up)
      target.removeEventListener('pointercancel', up)
    }
    target.addEventListener('pointermove', move)
    target.addEventListener('pointerup', up)
    target.addEventListener('pointercancel', up)
  }

  const cellBox = 'flex shrink-0 items-center overflow-hidden px-2'
  const bodyCell = `${cellBox} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent`
  return (
    <CellActionsContext.Provider value={props.actions}>
      <div ref={regionRef} className="@container w-full overflow-auto rounded-md border border-border" style={{ height, maxHeight: '70vh', scrollPaddingTop: rowHeight }} data-table-region="" data-keeps-place="table">
        <div role="grid" aria-label={props.label} aria-rowcount={rows.length + 1} aria-colcount={headers.length + (selection ? 1 : 0)} aria-multiselectable={selection ? true : undefined} style={{ width: inLetters(width), minWidth: '100%' }} className="text-label-sm">
          <div role="rowgroup" className="sticky top-0 z-10 bg-sunken">
            <div role="row" aria-rowindex={1} className="flex border-b border-border" style={{ height: rowHeight }}>
              {selection && (
                <div role="columnheader" className={`${cellBox} justify-center`} style={{ width: inLetters(CHECK_WIDTH) }}>
                  <HeaderCheck state={props.headerCheck} onChange={props.onSelectAll} label={t('specs.views.selectAll')} />
                </div>
              )}
              {headers.map((h) => {
                const id = h.column.id as TableColumnId
                const def = COLUMNS[id]
                const size = h.getSize()
                const words = flexRender(h.column.columnDef.header, h.getContext())
                return (
                  <div key={h.id} role="columnheader" aria-label={t(def.labelKey)} aria-sort={def.sort ? ariaSort(props.sort, def.sort) : undefined} className={`${cellBox} relative font-medium text-foreground/80`} style={columnStyle(id, size)} data-column={id}>
                    {def.sort ? (
                      <button type="button" className="flex min-w-0 items-center gap-1 rounded-sm text-left hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" onClick={() => props.onSort(id)} data-sort-column={id}>
                        <span className="truncate">{words}</span>
                        <span aria-hidden="true">{ariaSort(props.sort, def.sort) === 'ascending' ? '↑' : ariaSort(props.sort, def.sort) === 'descending' ? '↓' : ''}</span>
                      </button>
                    ) : (
                      <span className="truncate">{words}</span>
                    )}
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={t('specs.views.resizeColumn', { column: t(def.labelKey) })}
                      aria-valuenow={size}
                      aria-valuemin={60}
                      aria-valuemax={800}
                      tabIndex={0}
                      className="absolute right-0 top-1 h-[calc(100%-0.5rem)] w-2 cursor-col-resize touch-none border-r border-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      onPointerDown={(event) => startResize(event, id)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                          event.preventDefault()
                          props.onResize(id, clampWidth(event.currentTarget.parentElement!.offsetWidth / textScale() + (event.key === 'ArrowLeft' ? -16 : 16)))
                        }
                      }}
                      data-resize-column={id}
                    />
                  </div>
                )
              })}
            </div>
          </div>
          <div role="rowgroup" className="relative" style={{ height: virtualizer.getTotalSize() }} onKeyDown={onGridKey} onFocus={onGridFocus} onClickCapture={onRowPress}>
            {virtualizer.getVirtualItems().map((v) => {
              const row = rows[v.index]!
              const style = { position: 'absolute' as const, top: 0, left: 0, width: '100%', height: rowHeight, transform: `translateY(${v.start}px)` }
              if (row.kind === 'group') {
                const s = row.section
                const name = groupName(props.groupBy, s, t, props.actions.lookups.people)
                return (
                  <div key={`g:${s.id}`} role="row" aria-rowindex={v.index + 2} className="flex border-b border-border bg-foreground/[0.03]" style={style} data-group-row={s.id}>
                    <div role="gridcell" aria-colspan={headers.length + (selection ? 1 : 0)} className={`${bodyCell} sticky left-0`} {...cellProps(v.index, '*')}>
                      <button type="button" tabIndex={-1} aria-expanded={!s.collapsed} onClick={() => props.onToggleGroup(s.id)} className="flex items-center gap-2 rounded-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" data-group-toggle={s.id}>
                        <span aria-hidden="true">{s.collapsed ? '▸' : '▾'}</span>
                        <span {...nameProps(name)} />
                        <span className="text-foreground/70" data-group-count={s.count ?? ''}>{t('specs.views.groupCount', { count: s.count ?? s.items.length })}</span>
                      </button>
                    </div>
                  </div>
                )
              }
              if (row.kind === 'project') {
                return (
                  <div key={`p:${row.projectId}`} role="row" aria-rowindex={v.index + 2} className="flex border-b border-border bg-accent-tint" style={style} data-project-row={row.key}>
                    <div role="gridcell" aria-colspan={headers.length} className={`${bodyCell} sticky left-0 max-w-[100cqi] font-medium`} {...cellProps(v.index, '*')}>
                      <span className="shrink-0 pe-2 @max-md:!w-auto" style={{ width: inLetters(keyWidth) }}>
                        <span className="block w-fit max-w-full truncate rounded-md border border-accent/20 bg-raised px-1.5 py-0.5 font-mono text-caption font-semibold text-accent" title={row.key}>{row.key}</span>
                      </span>
                      <span className="line-clamp-2 min-w-0 wrap-anywhere font-semibold leading-4 @md:truncate" {...nameProps(row.name)} />
                    </div>
                  </div>
                )
              }
              if (row.kind === 'more') {
                return (
                  <div key={`m:${row.section.id}`} role="row" aria-rowindex={v.index + 2} className="flex border-b border-border" style={style} data-more-row={row.section.id}>
                    <div role="gridcell" aria-colspan={headers.length + (selection ? 1 : 0)} className={`${bodyCell} sticky left-0`} {...cellProps(v.index, '*')}>
                      <MoreRow section={row.section} onLoadMore={loadMore} />
                    </div>
                  </div>
                )
              }
              const item = row.item
              const tr = rowOf.get(v.index)
              const selected = selection?.ids.has(item.id) ?? false
              return (
                <div
                  key={`i:${row.section.id}:${item.id}`}
                  role="row"
                  aria-rowindex={v.index + 2}
                  aria-selected={selection ? selected : undefined}
                  className={`flex border-b border-border ${item.key === shown ? 'chosen-row bg-accent-tint' : selected ? 'bg-accent/10' : 'hover:bg-foreground/[0.02]'}`}
                  style={style}
                  data-work-item-row={item.key}
                  data-status={item.status}
                  data-version={item.version}
                >
                  {selection && (
                    <div role="gridcell" className={`${bodyCell} justify-center`} style={{ width: inLetters(CHECK_WIDTH) }} {...cellProps(v.index, 0)}>
                      <input
                        type="checkbox"
                        tabIndex={-1}
                        className="size-4"
                        checked={selected}
                        onChange={() => {}}
                        onClick={(event) => props.onSelect(item.id, event.shiftKey)}
                        aria-label={t('specs.views.selectRow', { key: item.key })}
                        data-select-row={item.key}
                      />
                    </div>
                  )}
                  {tr?.getVisibleCells().map((cell, c) => (
                    <div key={cell.id} role={cell.column.id === 'title' ? 'rowheader' : 'gridcell'} className={bodyCell} style={columnStyle(cell.column.id as TableColumnId, cell.column.getSize())} data-cell={cell.column.id} {...cellProps(v.index, c + (selection ? 1 : 0))}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </CellActionsContext.Provider>
  )
}
