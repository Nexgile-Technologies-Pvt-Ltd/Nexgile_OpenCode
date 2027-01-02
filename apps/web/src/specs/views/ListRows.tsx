/** The lines of the list of quiet rows (WRK-4): an item with its fields as text, a heading, and the place to write new items. */
import { memo, useCallback, useContext, useEffect, useRef, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDraggable, useDroppable } from '@dnd-kit/core'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { ChevronRight, LoaderCircle, Plus, RotateCw, X } from 'lucide-react'
import { WORK_ITEM_LIMITS, type WorkItemListItem } from '@nexgile/platform-client'
import { formatDay, formatLongDay } from '../../format'
import { nameProps, shortName } from '../../shell/display'
import { RowMenu, useRowMenu, type RowAction } from '../components/ListRow'
import { SheetLink } from '../components/SideSheet'
import { inLetters } from '../components/text-scale'
import { initialsOf, assigneeWords, setInJira } from '../items/model'
import { workItemPath } from '../paths'
import { Cell, CellActionsContext, projectKeyOf } from './cells'
import { FromPastMark } from './FromPastMark'
import { RewordedMark } from './RewordedMark'
import { attentionOf, type ListGroup, type ListLine } from './model/by-phase'
import { COLUMNS, type CellEdit, type ColumnChoice, type TableColumnId } from './model/columns'

const NOTHING_EDITED: ReadonlySet<CellEdit> = new Set()

/** Where the arrow keys go: `row:part`, and the part of the row that Tab reaches. */
export type StopOf = (col: number) => { tabIndex: number; 'data-list-stop': string }

/** The place of a line. A dragged item can be let go on every line of a group, also where a new one is written, and between them. */
export function LinePlace({ id, sectionId, canDrop, measure, className, style, index, children }: {
  id: string
  sectionId: string
  canDrop: boolean
  measure?: (element: HTMLDivElement | null) => void
  className?: string
  style?: CSSProperties
  index: number
  children: ReactNode
}) {
  const { setNodeRef } = useDroppable({ id: `to:${id}`, disabled: !canDrop, data: { sectionId } })
  const ref = useCallback((element: HTMLDivElement | null) => {
    setNodeRef(element)
    measure?.(element)
  }, [setNodeRef, measure])
  return <div role="none" ref={ref} data-index={index} className={className} style={style}>{children}</div>
}

// --- The words of a heading --------------------------------------------------------------------------------------------------------------

export function GroupAbout({ group, today }: { group: ListGroup; today: string }) {
  const { t, i18n } = useTranslation()
  const { phase, section, hidden, isFinished } = group
  const locale = i18n.language
  const parts: ReactNode[] = []
  if (!phase) parts.push(t('specs.views.groupCount', { count: section.count ?? section.items.length }))
  else if (isFinished) {
    if (phase.fromPast) parts.push(t('specs.views.past.phase'))
    parts.push(t('specs.views.list.finishedOn', { day: formatLongDay(phase.finishedAt!, today, { locale }) }), t('specs.views.groupCount', { count: phase.itemCount }))
  } else {
    if (phase.targetDate) {
      const day = formatLongDay(phase.targetDate, today, { locale })
      parts.push(phase.targetDate < today ? <span data-tone="wait" data-phase-late="">{t('specs.views.list.wasDue', { day })}</span> : t('specs.views.list.until', { day }))
    }
    const all = phase.doneCount + phase.openCount
    parts.push(all > 0 ? t('specs.views.phases.doneOf', { done: phase.doneCount, count: all }) : t('specs.views.list.noItems'))
  }
  // "not before February", as somebody said it: what is finished no longer waits for it
  if (phase?.note && !isFinished) parts.push(<span data-phase-said="">{phase.note.replaceAll('\n', '; ')}</span>)
  if (hidden > 0) parts.push(<span data-hidden-by-filter={hidden}>{t('specs.views.list.hidden', { count: hidden })}</span>)
  return <span className="work-about" data-group-about="">{parts.map((part, n) => <span key={n}>{n > 0 && ', '}{part}</span>)}</span>
}

export function GroupLine({ line, rowIndex, name, stop, today, level, isOver, isLast, next, menu, onFold }: {
  line: Extract<ListLine, { kind: 'group' }>
  rowIndex: number
  name: string
  stop: StopOf
  today: string
  level: 2 | 3
  isOver: boolean
  isLast: boolean
  /** What it says of its next item (CWK-8), with the Tab stop beside the heading. */
  next: ((stop: ReturnType<StopOf>) => ReactNode) | null
  menu: readonly RowAction[]
  onFold(): void
}) {
  const { group, isFolded } = line
  const { menu: opener, beside, onContextMenu } = useRowMenu(menu.length === 0)
  const Heading = level === 2 ? 'h2' : 'h3'
  const isQuiet = group.isFinished
  const menuStop = stop(next ? 2 : 1)
  return (
    <div
      role="row"
      aria-rowindex={rowIndex}
      aria-level={1}
      aria-expanded={!isFolded}
      className={`work-line work-heading group/row ${isQuiet ? 'work-finished' : ''}`}
      data-first=""
      data-last={isLast || undefined}
      data-over={isOver || undefined}
      data-list-group={group.section.id}
      onContextMenu={onContextMenu}
    >
      <div role="gridcell" className="work-main" {...stop(0)}>
        <Heading>
          <button type="button" tabIndex={-1} className="work-fold" aria-expanded={!isFolded} onClick={onFold} data-list-fold={group.section.id}>
            <ChevronRight aria-hidden="true" className="work-chevron" />
            <span><span className="work-name" {...nameProps(name, 200)} />{isQuiet ? ', ' : ' '}<GroupAbout group={group} today={today} /></span>
            {isQuiet && isFolded && <Show />}
          </button>
        </Heading>
      </div>
      {next && <div role="gridcell" className="work-next">{next(stop(1))}</div>}
      {menu.length > 0 && (
        <div role="gridcell" className="work-menu pe-1" data-list-part={menuStop['data-list-stop']}>
          <RowMenu row={{ id: line.id, name, actions: menu }} isBusy={false} tabIndex={menuStop.tabIndex} menu={opener} beside={beside} onRun={(action) => void action.run?.()} />
        </div>
      )}
    </div>
  )
}

function Show() {
  const { t } = useTranslation()
  return <span className="work-show">{t('specs.views.list.show')}</span>
}

export function FinishedLine({ line, rowIndex, stop, onFold }: { line: Extract<ListLine, { kind: 'finished' }>; rowIndex: number; stop: StopOf; onFold(): void }) {
  const { t } = useTranslation()
  const items = line.groups.reduce((sum, g) => sum + (g.phase?.itemCount ?? 0), 0)
  return (
    <div role="row" aria-rowindex={rowIndex} aria-level={1} aria-expanded={line.isOpen} className="work-line work-heading work-finished" data-first="" data-last="" data-list-finished={line.groups.length}>
      <div role="gridcell" className="work-main" {...stop(0)}>
        <h2>
          <button type="button" tabIndex={-1} className="work-fold" aria-expanded={line.isOpen} onClick={onFold} data-list-fold="finished">
            <ChevronRight aria-hidden="true" className="work-chevron" />
            <span>{t('specs.views.list.finishedPhases', { count: line.groups.length })}, {t('specs.views.groupCount', { count: items })}</span>
            {!line.isOpen && <Show />}
          </button>
        </h2>
      </div>
    </div>
  )
}

// --- An item -----------------------------------------------------------------------------------------------------------------------------

const isEmpty = (item: WorkItemListItem, column: TableColumnId): boolean => {
  switch (column) {
    case 'priority':
      return !item.priority || item.priority === 'none'
    case 'assignee':
      return !item.assigneeId
    case 'phase':
      return !item.phaseId
    case 'labels':
      return !item.labels?.length
    case 'start':
      return !item.startDate
    case 'due':
      return !item.dueDate
    default:
      return false
  }
}

/** A field as text. What is empty names the field, and only while somebody is at the row. */
function FieldText({ column, item }: { column: TableColumnId; item: WorkItemListItem }) {
  const { t, i18n } = useTranslation()
  const actions = useContext(CellActionsContext)
  if (isEmpty(item, column)) return <span className="work-empty truncate">{t(column === 'assignee' ? 'specs.workItems.unassigned' : COLUMNS[column].labelKey)}</span>
  if (column === 'assignee') {
    const name = assigneeWords(item, t) ?? ''
    return <span className="flex min-w-0 items-center gap-1.5" title={name}><span aria-hidden="true" className="work-face">{initialsOf(name)}</span><span className="truncate">{shortName(name, 60)}</span></span>
  }
  if (column === 'start' || column === 'due') {
    const day = column === 'start' ? item.startDate! : item.dueDate!
    return <time dateTime={day} className="truncate">{formatDay(day, { locale: i18n.language })}</time>
  }
  return <CellActionsContext.Provider value={{ ...actions, editable: NOTHING_EDITED }}><span className="min-w-0 truncate"><Cell column={column} item={item} /></span></CellActionsContext.Provider>
}

export interface ItemRowProps {
  /** Not the line itself: the lines are made again for every page that is read, and a row that stays the same is not drawn again. */
  lineId: string
  item: WorkItemListItem
  /** Undefined: the list has no groups, and a grid has no levels. */
  level: 2 | undefined
  /** The fields after the title. */
  fields: readonly ColumnChoice[]
  today: string
  isFirst: boolean
  isLast: boolean
  isShown: boolean
  /** Undefined: nothing can be chosen here. */
  isChosen: boolean | undefined
  isSaving: boolean
  isDraggable: boolean
  isDragged: boolean
  isOver: boolean
  /** The column that is being changed in this row. */
  editing: TableColumnId | null
  /** The part of the row with the Tab stop. */
  stopAt: number | null
  row: number
  rowIndex: number
  onChoose(id: string, isRange: boolean): void
  onEdit(lineId: string, column: TableColumnId | null): void
  onMove(item: WorkItemListItem): void
  canMove: boolean
}

const nothing = () => {}

/**
 * The line of an item, which the mouse can drag. It alone listens to what dnd-kit tells every line whenever one line comes or goes: what
 * stands in the line is not drawn again for that, or folding a group would draw every row twice.
 */
function DraggedLine({ id, itemId, isDraggable, isEditing, children, ...rest }: HTMLAttributes<HTMLDivElement> & { id: string; itemId: string; isDraggable: boolean; isEditing: boolean; [data: `data-${string}`]: unknown }) {
  const { setNodeRef, listeners } = useDraggable({ id, disabled: !isDraggable, data: { itemId } })
  return (
    <div
      ref={setNodeRef}
      role="row"
      // A finger scrolls the page: it moves a row with the menu
      onPointerDown={(event) => event.pointerType !== 'touch' && !isEditing && listeners?.onPointerDown?.(event)}
      onDragStart={(event) => event.preventDefault()}
      {...rest}
    >
      {children}
    </div>
  )
}

export const ItemRow = memo(function ItemRow(props: ItemRowProps) {
  const { t } = useTranslation()
  const { lineId, item, fields, isChosen, isSaving, editing, stopAt, row } = props
  const { orgSlug, editable } = useContext(CellActionsContext)
  const { menu, beside, onContextMenu } = useRowMenu(isSaving)
  const href = workItemPath(orgSlug, projectKeyOf(item.key), item.key)
  const attention = attentionOf(item, props.today)
  const hasStatus = fields.some((c) => c.id === 'status')
  const box = isChosen === undefined ? 0 : 1
  const stop: StopOf = (col) => ({ tabIndex: stopAt === col ? 0 : -1, 'data-list-stop': `${row}:${col}` })
  const actions: RowAction[] = props.canMove ? [{ id: 'move-phase', label: t('specs.views.list.moveToPhase'), run: () => props.onMove(item) }] : []
  return (
    <DraggedLine
      id={lineId}
      itemId={item.id}
      isDraggable={props.isDraggable}
      isEditing={editing !== null}
      aria-rowindex={props.rowIndex}
      aria-level={props.level}
      aria-selected={isChosen}
      aria-busy={isSaving || undefined}
      className="work-line work-item group/row"
      data-first={props.isFirst || undefined}
      data-last={props.isLast || undefined}
      data-shown={props.isShown || undefined}
      data-chosen={isChosen || undefined}
      data-dragged={props.isDragged || undefined}
      data-over={props.isOver || undefined}
      data-work-item-row={item.key}
      data-status={item.status}
      data-version={item.version}
      onContextMenu={onContextMenu}
    >
      {isChosen !== undefined && (
        <div role="gridcell" className="work-choose" {...stop(0)}>
          <input
            type="checkbox"
            tabIndex={-1}
            checked={isChosen}
            onChange={nothing}
            onClick={(event) => props.onChoose(item.id, event.shiftKey)}
            aria-label={t('specs.views.selectRow', { key: item.key })}
            data-select-row={item.key}
          />
        </div>
      )}
      <div role="gridcell" className="work-main" {...stop(box)}>
        <SheetLink sheet={{ kind: 'item', id: item.key }} href={href} tabIndex={-1} className="work-link" title={item.title} draggable={false} data-work-item-title="">
          <span className="work-key" data-work-item-key="">{item.key}</span>
          <span className="work-title" dir="auto">{shortName(item.title ?? '', 300)}</span>
        </SheetLink>
        {item.agentRun && <span className="work-agent" title={t('specs.views.list.agentWorks')} data-agent-works={item.agentRun.status}><LoaderCircle aria-hidden="true" className="size-4 motion-safe:animate-spin" /><span className="sr-only">{t('specs.views.list.agentWorks')}</span></span>}
        {item.fromPast && <FromPastMark className="work-chip" />}
        {attention && !(attention.kind === 'blocked' && hasStatus) && <Attention attention={attention} />}
      </div>
      <div role="none" className="work-fields" data-choosable={isChosen === undefined ? undefined : ''}>
        {fields.map((column, n) => {
          const def = COLUMNS[column.id]
          const isEditable = def.edit !== undefined && editable.has(def.edit) && !setInJira(item, def.edit) && !(column.id === 'status' && item.status === 'canceled') && !isSaving
          const isEditing = editing === column.id && isEditable
          const inJira = def.edit !== undefined && setInJira(item, def.edit)
          return (
            <div
              key={column.id}
              role="gridcell"
              className="work-field"
              style={{ width: inLetters(listWidth(column)) }}
              data-cell={column.id}
              data-editable={isEditable || undefined}
              data-editing={isEditing || undefined}
              aria-readonly={isEditable ? undefined : true}
              title={isEditable && !isEditing ? t('specs.views.list.changeField', { field: t(def.labelKey) }) : undefined}
              onClick={(event: MouseEvent) => {
                if (isEditable && !isEditing && event.button === 0) props.onEdit(lineId, column.id)
              }}
              {...stop(box + 1 + n)}
            >
              {isEditing ? <EditedField column={column.id} item={item} onDone={() => props.onEdit(lineId, null)} />
                : inJira ? <Cell column={column.id} item={item} />
                : column.id === 'status' && attention?.kind === 'blocked' ? <Attention attention={attention} />
                : <FieldText column={column.id} item={item} />}
            </div>
          )
        })}
      </div>
      <div role="gridcell" className="work-menu" data-list-part={`${row}:${box + 1 + fields.length}`}>
        <RowMenu row={{ id: item.key, name: `${item.key} ${item.title ?? ''}`, href, actions }} isBusy={isSaving} tabIndex={stopAt === box + 1 + fields.length ? 0 : -1} menu={menu} beside={beside} onRun={(action) => void action.run?.()} />
      </div>
    </DraggedLine>
  )
})

function Attention({ attention }: { attention: NonNullable<ReturnType<typeof attentionOf>> }) {
  const { t, i18n } = useTranslation()
  if (attention.kind === 'blocked') return <span className="work-chip" data-tone="bad" title={attention.why ?? undefined} data-attention="blocked">{t('specs.workItems.status.blocked')}</span>
  if (attention.kind === 'reworded') return <RewordedMark criteria={attention.criteria} className="work-chip" />
  if (attention.kind === 'overdue') return <span className="work-chip" title={formatDay(attention.day, { locale: i18n.language })} data-attention="overdue">{t('specs.views.list.overdue')}</span>
  return <span className="work-chip" title={attention.keys.join(', ')} data-attention="waits">{attention.keys.length === 1 ? t('specs.views.list.waitsFor', { key: attention.keys[0] }) : t('specs.views.list.waitsForMany', { count: attention.keys.length })}</span>
}

/** The control of a field in the place of its words, open at once, until something is chosen or the person goes on. */
function EditedField({ column, item, onDone }: { column: TableColumnId; item: WorkItemListItem; onDone(): void }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const control = box.current?.querySelector<HTMLSelectElement | HTMLInputElement>('select, input')
    control?.focus({ preventScroll: true })
    if (control instanceof HTMLInputElement && control.type === 'text') control.select()
    try {
      control?.showPicker?.()
    } catch {
      // Without a press of the person's own the list stays closed: the keys open it
    }
  }, [])
  return (
    <div
      ref={box}
      className="w-full min-w-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onDone()
      }}
      onChange={(event) => (event.target as unknown) instanceof HTMLSelectElement && onDone()}
      // Only the field is let go; the sheet beside the list stays
      onKeyDown={(event) => event.key === 'Escape' && event.stopPropagation()}
    >
      <Cell column={column} item={item} />
    </div>
  )
}

/** The widths of the fields here: words, not controls. A width that somebody gave a column in the table counts here too. */
const WIDTHS: Partial<Record<TableColumnId, number>> = { status: 116, priority: 84, type: 92, assignee: 152, phase: 140, labels: 160, start: 108, due: 108, spec: 170, pullRequests: 130, updated: 150 }
export const listWidth = (column: ColumnChoice): number => (column.width === COLUMNS[column.id].width ? (WIDTHS[column.id] ?? column.width) : column.width)

// --- A new item --------------------------------------------------------------------------------------------------------------------------

/** What was written and is on its way, or was refused. */
export interface Written {
  id: string
  title: string
  problem: string | null
}

export function NewLine({ line, group, rowIndex, stop, isFirst, isOver, writing, waiting, onWrite, onAgain, onDrop, onClose }: {
  line: Extract<ListLine, { kind: 'new' }>
  /** The name of the group that it begins in: every group has such a line, and all of them read alike. Null in a list without groups. */
  group: string | null
  rowIndex: number
  stop: StopOf
  isFirst: boolean
  isOver: boolean
  /** Null: the field is closed. `isElsewhere`: it was begun in a group that is gone. */
  writing: { text: string; isElsewhere?: boolean } | null
  waiting: readonly Written[]
  onWrite(text: string, isEnd: boolean): void
  onAgain(id: string): void
  onDrop(id: string): void
  onClose(how: 'key' | 'away'): void
}) {
  const { t } = useTranslation()
  const field = useRef<HTMLInputElement>(null)
  const isOpen = writing !== null
  const isElsewhere = writing?.isElsewhere === true
  useEffect(() => {
    // the group that it was written in is gone: whoever is somewhere else by now stays there
    if (isOpen && (!isElsewhere || isFocusLost())) field.current?.focus({ preventScroll: false })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when it opens, not when the group has a name again
  }, [isOpen])
  return (
    <>
      {waiting.map((one, n) => (
        <div key={one.id} role="row" className="work-line work-write" data-first={(isFirst && n === 0) || undefined} data-list-written={one.problem ? 'refused' : 'waits'}>
          <div role="gridcell" className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1 py-1">
            {!one.problem && <LoaderCircle aria-hidden="true" className="size-4 shrink-0 text-accent motion-safe:animate-spin" />}
            <span className="min-w-0 text-secondary wrap-anywhere">{one.title}</span>
            {one.problem ? (
              <span role="group" aria-label={one.title} className="flex min-w-0 flex-wrap items-center gap-2">
                <span role="alert" className="text-destructive wrap-anywhere">{one.problem}</span>
                <button type="button" className="item-link inline-flex items-center gap-1" onClick={() => onAgain(one.id)} data-list-written-again=""><RotateCw aria-hidden="true" className="size-3.5" />{t('specs.views.tryAgain')}</button>
                <button type="button" className="item-link inline-flex items-center gap-1" onClick={() => onDrop(one.id)} data-list-written-drop=""><X aria-hidden="true" className="size-3.5" />{t('specs.views.list.dropNew')}</button>
              </span>
            ) : <span className="sr-only">{t('specs.views.list.saving')}</span>}
          </div>
        </div>
      ))}
      <div role="row" aria-rowindex={rowIndex} className="work-line work-write" data-first={(isFirst && waiting.length === 0) || undefined} data-last="" data-over={isOver || undefined} data-list-new-row={line.section.id}>
        <div role="gridcell" className="flex min-w-0 flex-1 items-center gap-2" {...(isOpen ? {} : stop(0))}>
          {writing ? (
            <>
              <Plus aria-hidden="true" className="size-4 shrink-0 text-secondary" />
              <input
                ref={field}
                value={writing.text}
                maxLength={WORK_ITEM_LIMITS.titleChars}
                aria-label={group ? t('specs.views.list.newTitleIn', { group }) : t('specs.views.list.newTitle')}
                placeholder={t('specs.views.list.newHint')}
                onChange={(event) => onWrite(event.target.value, false)}
                onBlur={() => onClose('away')}
                enterKeyHint="done"
                onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    onWrite(event.currentTarget.value, true)
                  } else if (event.key === 'Escape') {
                    event.preventDefault()
                    // The sheet beside the list stays
                    event.stopPropagation()
                    onClose('key')
                  }
                }}
                data-list-new-title=""
              />
              {isElsewhere && <span role="status" className="shrink-0 text-label-sm text-secondary max-md:shrink wrap-anywhere" data-list-new-elsewhere="">{t('specs.views.list.newElsewhere')}</span>}
            </>
          ) : (
            <button type="button" tabIndex={-1} className="work-new" onClick={() => onWrite('', false)} aria-label={group ? t('specs.views.list.newIn', { group }) : undefined} data-list-new={line.section.id}><Plus aria-hidden="true" className="size-4 shrink-0" />{t('specs.workItems.new.title')}</button>
          )}
        </div>
      </div>
    </>
  )
}
