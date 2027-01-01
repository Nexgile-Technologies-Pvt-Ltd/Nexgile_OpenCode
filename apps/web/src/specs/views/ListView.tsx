/**
 * The items as a list of quiet rows (WRK-4): a heading for each phase (or person, state, requirement) with what is done, and one line
 * for each item, whose fields are text until they are pressed. `model/by-phase.ts` says which lines there are, `ListRows.tsx` draws
 * them; the rows, the changes and the reading are the table's own (`TableStore`).
 *
 * It scrolls with the page, and draws only what is in view when it is long. One Tab stop, the arrow keys go from line to line and
 * between the parts of a line; on a heading left folds it and right opens it. Enter opens, or changes the field; Space chooses.
 * An item goes to another group by dragging it, with **Move to phase** in its menu, or with Alt and the arrow up or down.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { DndContext, DragOverlay, pointerWithin, useSensor, useSensors, type Announcements, type DragEndEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/core'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { CheckCheck, CalendarRange } from 'lucide-react'
import type { WorkItemGroupField, WorkItemListItem } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { usePrinting } from '../../printing'
import { BoardPointerSensor } from '../components/board-pointer'
import type { RowAction } from '../components/ListRow'
import { useListInPage } from '../components/long-list'
import { inLetters, roomIn, textScale } from '../components/text-scale'
import { CellActionsContext, type CellActions } from './cells'
import { FinishedLine, GroupLine, ItemRow, LinePlace, listWidth, NewLine, type StopOf, type Written } from './ListRows'
import { FINISHED, groupBeside, type ListGroup, type ListLine } from './model/by-phase'
import { ariaSort, COLUMNS, LIST_COLUMNS, type ColumnChoice, type TableColumnId } from './model/columns'
import { eachRow, withRow } from './model/grid-nav'
import { moveInList, type ListPos, type NavLine } from './model/list-nav'
import { NONE } from './model/sections'
import type { Selection } from './model/selection'
import { groupName, MoreRow } from './TableView'
import './list-view.css'

/** A longer list draws only the lines in view. */
const DRAWN_AT_ONCE = 150
/** Lines drawn above and below those in view. */
const BESIDE = 14
/**
 * Other lines than before, after a fold or when the list opens: those in view are drawn first with so many beside them, and the rest this
 * long after. Drawing all of them made a press on a heading nearly twice as slow.
 */
const BESIDE_FIRST = 3
const REST_AFTER_MS = 100
/** Room that the title keeps beside the fields. */
const TITLE_ROOM = 300
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

export interface ListViewProps {
  label: string
  groupBy: WorkItemGroupField | null
  groups: readonly ListGroup[]
  lines: readonly ListLine[]
  columns: readonly ColumnChoice[]
  sort: readonly string[]
  /** Null: nothing can be chosen (a Viewer). */
  selection: Selection | null
  actions: CellActions
  today: string
  /** The item that is open beside the list. */
  shown: string | null
  onSort(column: TableColumnId): void
  onFold(sectionId: string, isFolded: boolean): void
  onLoadMore(sectionId: string): void
  onChoose(id: string, isRange: boolean): void
  onChooseAll(ids: readonly string[]): void
  onChooseNone(): void
  /** Whether an item may go into a group; without `onMove` nothing can be moved. */
  mayMove(item: WorkItemListItem, group: ListGroup): boolean
  /** `seen`: the version that the person picked up. Answers whether it is there now. */
  onMove?: ((item: WorkItemListItem, group: ListGroup, seen: number) => Promise<boolean>) | undefined
  /** **Move to phase** of a row's menu. */
  onMoveToPhase?: ((item: WorkItemListItem) => void) | undefined
  /** What the heading of a group says of the item that is next in it (CWK-8); null: nothing. */
  nextOf?: ((group: ListGroup) => ((stop: ReturnType<StopOf>) => ReactNode) | null) | undefined
  /** The phases can be changed here. */
  onPhases?: (() => void) | undefined
  /** What was written for a section and is on its way, or was refused. */
  written: ReadonlyMap<string, readonly Written[]>
  onNew(sectionId: string, title: string): void
  onNewAgain(id: string): void
  onNewDrop(id: string): void
}

const sectionOf = (line: ListLine): string => (line.kind === 'finished' ? FINISHED : line.kind === 'group' ? line.group.section.id : line.section.id)
const nowhere: readonly Written[] = []

export function ListView(props: ListViewProps) {
  const { t } = useTranslation()
  const { lines, groups, groupBy, selection, actions } = props
  const list = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props
  const isGrouped = groupBy !== null
  const fields = useMemo(() => props.columns.filter((c) => c.id !== 'key' && c.id !== 'title'), [props.columns])
  const box = selection ? 1 : 0

  // --- The Tab stop ----------------------------------------------------------------------------------------------------------------------

  const navLines = useMemo(() => {
    let heading: number | null = null
    return lines.map((line, at): NavLine => {
      if (line.kind === 'group') heading = at
      if (line.kind === 'finished') return { cols: 1, isOpen: line.isOpen, heading: null }
      if (line.kind === 'group') return { cols: 1 + (props.nextOf?.(line.group) ? 1 : 0) + (menuOf(line.group).length > 0 ? 1 : 0), isOpen: !line.isFolded, heading: null }
      return { cols: line.kind === 'item' ? box + 2 + fields.length : 1, heading }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the menu of a heading is there for a person, or it is not
  }, [lines, box, fields.length, selection === null, props.onPhases === undefined, props.nextOf])
  const [active, setActive] = useState<{ id: string | null } & ListPos>({ id: null, row: 0, col: 0 })
  const found = active.id === null ? -1 : lines.findIndex((l) => l.id === active.id)
  // The line is gone: the one that took its place has the Tab stop
  const at = found !== -1 ? found : Math.max(0, Math.min(active.row, lines.length - 1))
  const col = Math.min(active.col, (navLines[at]?.cols ?? 1) - 1)
  const now = useRef({ active: active.id })
  now.current = { active: active.id }
  const wantsFocus = useRef(false)
  const wasInside = useRef(false)
  const focusStop = useCallback(() => list.current?.querySelector<HTMLElement>('[data-list-stop][tabindex="0"], [data-row-menu][tabindex="0"]')?.focus(), [])
  useBeforePaint(() => {
    if (!wantsFocus.current) return
    wantsFocus.current = false
    focusStop()
  }, [active, focusStop])
  const go = useCallback((id: string | null, pos: ListPos) => {
    wantsFocus.current = true
    setActive({ id, ...pos })
  }, [])
  // An item that the person sends to another group with the keys: the focus goes along
  const following = useRef<{ itemId: string; to: string } | null>(null)
  // Somebody else took the line away, or it went to another group: the focus stays in the list
  useEffect(() => {
    if (active.id === null || found !== -1) return
    const way = following.current
    const isWay = way !== null && active.id.endsWith(`:${way.itemId}`)
    // Into a folded group: to its heading
    const lineOf = [(l: ListLine) => l.kind === 'item' && l.item.id === way?.itemId, (l: ListLine) => l.kind === 'group' && l.group.section.id === way?.to, (l: ListLine) => l.kind === 'finished']
    const goal = isWay ? lineOf.map((is) => lines.findIndex(is)).find((n) => n !== -1) ?? at : at
    setActive({ id: lines[goal]?.id ?? null, row: goal, col: goal === at || lines[goal]?.kind === 'item' ? col : 0 })
    if (wasInside.current && isFocusLost()) wantsFocus.current = true
  }, [active.id, found, at, col, lines])

  // --- Changing a field --------------------------------------------------------------------------------------------------------------------

  const [editing, setEditing] = useState<{ line: string; column: TableColumnId } | null>(null)
  const edit = useCallback((line: string, column: TableColumnId | null) => {
    if (column !== null) return setEditing({ line, column })
    // Chosen, or let go with a key: the field itself has the focus again. Somebody who pressed something else is there
    if (list.current?.querySelector('[data-editing]')?.contains(document.activeElement)) wantsFocus.current = true
    setEditing(null)
    setActive((was) => ({ ...was }))
  }, [])

  // --- A new item ------------------------------------------------------------------------------------------------------------------------

  const [begun, setWriting] = useState<{ sectionId: string; text: string; isElsewhere?: boolean } | null>(null)
  // Somebody deleted the phase meanwhile: what was written for it stays, and goes on where no phase stands, or below the last group that is there
  const isThere = useMemo(() => {
    const takes = new Set(lines.flatMap((l) => (l.kind === 'new' ? [l.section.id] : [])))
    // of a phase that is gone the heading can stand a moment longer than its line for a new item
    const isShut = new Set(lines.flatMap((l) => (l.kind === 'group' && !l.isFolded && !takes.has(l.group.section.id) ? [l.group.section.id] : [])))
    return new Set(groups.flatMap((g) => (isShut.has(g.section.id) ? [] : [g.section.id])))
  }, [groups, lines])
  const homeless = useMemo(() => {
    const open = lines.flatMap((l) => (l.kind === 'new' ? [l.section.id] : []))
    return open.includes(NONE) ? NONE : (open.at(-1) ?? null)
  }, [lines])
  const lost = useMemo(() => (groups.length === 0 ? nowhere : [...props.written].flatMap(([id, all]) => (isThere.has(id) ? [] : all))), [props.written, isThere, groups.length])
  const isLost = begun !== null && groups.length > 0 && !isThere.has(begun.sectionId)
  const writing = begun && isLost && homeless ? { ...begun, sectionId: homeless, isElsewhere: groupBy === 'phase' } : begun
  const write = (sectionId: string, text: string, isEnd: boolean) => {
    const title = text.trim()
    // a person whose last item went away still can have a new one
    const to = !isLost ? sectionId : groupBy === 'phase' ? NONE : begun.sectionId
    setWriting({ sectionId: to, text: isEnd && title ? '' : text, isElsewhere: writing?.isElsewhere === true && !(isEnd && title) })
    if (isEnd && title) props.onNew(to, title)
  }
  const closeNew = (how: 'key' | 'away') => {
    // What was begun waits there; only Escape lets go of it
    if (how === 'away' && writing?.text.trim()) return
    if (how === 'key' && writing) go(`n:${writing.sectionId}`, { row: at, col: 0 })
    setWriting(null)
  }

  // --- To another group ------------------------------------------------------------------------------------------------------------------

  const [dragged, setDragged] = useState<{ item: WorkItemListItem; from: string } | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const sensors = useSensors(useSensor(BoardPointerSensor, { activationConstraint: { distance: 6 } }))
  const mayGo = (sectionId: string | null): ListGroup | null => {
    if (!dragged || sectionId === null || sectionId === dragged.from) return null
    const group = groups.find((g) => g.section.id === sectionId)
    return group && props.mayMove(dragged.item, group) ? group : null
  }
  const sectionUnder = (event: DragOverEvent | DragEndEvent) => (event.over ? String(event.over.data.current?.sectionId ?? '') : null)
  const itemOf = (event: { active: { data: { current?: { itemId?: string } | undefined } } }) => lines.find((l) => l.kind === 'item' && l.item.id === event.active.data.current?.itemId) as Extract<ListLine, { kind: 'item' }> | undefined
  const onDragStart = (event: DragStartEvent) => {
    const line = itemOf(event as never)
    setDragged(line ? { item: line.item, from: line.section.id } : null)
  }
  const onDragEnd = (event: DragEndEvent) => {
    const group = mayGo(sectionUnder(event))
    const item = dragged?.item
    setDragged(null)
    setOver(null)
    if (item && group) void props.onMove?.(item, group, item.version)
  }
  const nameOf = (group: ListGroup) => groupName(groupBy, group.phase ? { ...group.section, name: group.phase.name } : group.section, t, actions.lookups.people)
  const groupNames = new Map(groups.map((group) => [group.section.id, nameOf(group)]))
  const keyOfDragged = () => dragged?.item.key ?? ''
  const announcements: Announcements = {
    onDragStart: (event) => t('specs.views.board.announce.picked', { key: itemOf(event as never)?.item.key ?? '' }),
    onDragOver: ({ over: to }) => {
      const group = groups.find((g) => g.section.id === to?.data.current?.sectionId)
      return group ? t('specs.views.list.overGroup', { key: keyOfDragged(), name: nameOf(group) }) : undefined
    },
    onDragEnd: ({ over: to }) => t(to ? 'specs.views.board.announce.dropped' : 'specs.views.board.announce.canceled', { key: keyOfDragged() }),
    onDragCancel: () => t('specs.views.board.announce.canceled', { key: keyOfDragged() }),
  }

  // --- The keys --------------------------------------------------------------------------------------------------------------------------

  const fold = (line: ListLine) => {
    if (line.kind === 'group') props.onFold(line.group.section.id, line.isFolded)
    else if (line.kind === 'finished') props.onFold(FINISHED, !line.isOpen)
  }
  const placeOf = (target: EventTarget): ListPos | null => {
    const part = (target as Element).closest<HTMLElement>('[data-list-stop], [data-list-part]')
    const match = /^(\d+):(\d+)$/.exec(part?.dataset.listStop ?? part?.dataset.listPart ?? '')
    return match ? { row: Number(match[1]), col: Number(match[2]) } : null
  }
  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.target)) return
    wasInside.current = true
    const pos = placeOf(event.target)
    if (pos && (pos.row !== at || pos.col !== col || active.id === null)) setActive({ id: lines[pos.row]?.id ?? null, ...pos })
  }
  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    // Without a new place the focus is lost, or in another window
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) wasInside.current = event.relatedTarget.closest('[data-row-actions]') !== null
  }
  const onKeyDownCapture = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    if (!event.currentTarget.contains(target)) return
    const take = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    const line = lines[at]
    if (!line) return
    if (target.closest('[data-editing]') && !target.matches('[data-list-stop]')) return onFieldKey(event, target)
    // In the field for a new item the keys are its own
    if (target instanceof HTMLInputElement && target.type !== 'checkbox') return
    if (event.key === 'Escape' && selection && selection.ids.size > 0) {
      take()
      return props.onChooseNone()
    }
    const isMenu = target.closest('[data-row-menu]') !== null
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && line.kind === 'item') {
      take()
      return void moveBeside(line, event.key === 'ArrowUp' ? -1 : 1)
    }
    const move = moveInList({ row: at, col }, event, navLines, { isBack: getComputedStyle(event.currentTarget).direction === 'rtl' })
    if (move && 'fold' in move) {
      take()
      return fold(line)
    }
    if (move) {
      take()
      if (move.to.row !== at || move.to.col !== col) go(lines[move.to.row]?.id ?? null, move.to)
      return
    }
    if (isMenu || event.ctrlKey || event.metaKey) return
    if (event.key === ' ' && line.kind === 'item' && selection) {
      take()
      return props.onChoose(line.item.id, event.shiftKey)
    }
    if (event.key !== 'Enter' && event.key !== 'F2' && event.key !== ' ') return
    const stop = target.closest<HTMLElement>('[data-list-stop]')
    // A press on the control itself is the browser's
    if (!stop || (target !== stop && event.key !== 'F2')) return
    if (stop.dataset.cell) {
      take()
      if (stop.dataset.editable !== undefined) setEditing({ line: line.id, column: stop.dataset.cell as TableColumnId })
      else stop.querySelector<HTMLElement>('a[href]')?.click()
      return
    }
    // From a heading the arrows lead to the box of an item. Space chooses it; Enter opens the item there too
    const box = event.key === 'Enter' && stop.querySelector('[data-select-row]') !== null
    const control = box ? stop.closest('[data-work-item-row]')?.querySelector<HTMLElement>('[data-work-item-title]') : stop.querySelector<HTMLElement>('a[href], button, input')
    if (!control) return
    take()
    control.click()
  }
  /**
   * In the control of a field: Escape lets go, Enter keeps what was typed. Enter in a list belongs to the list. Escape lets go of an open
   * list too: Firefox would only close it, and an arrow key after that changes the field instead of leading on.
   */
  const onFieldKey = (event: KeyboardEvent<HTMLDivElement>, control: HTMLElement) => {
    if (event.key !== 'Escape' && event.key !== 'Enter') return
    if (event.key === 'Enter' && control instanceof HTMLSelectElement) return
    // The control hears the key first: it stores, or forgets
    setTimeout(() => edit('', null), 0)
  }
  const moveBeside = async (line: Extract<ListLine, { kind: 'item' }>, step: -1 | 1) => {
    if (!props.onMove) return
    for (let next = groupBeside(groups, line.section.id, step); next; next = groupBeside(groups, next.section.id, step)) {
      if (!props.mayMove(line.item, next)) continue
      const way = { itemId: line.item.id, to: next.section.id }
      following.current = way
      const isThere = await props.onMove(line.item, next, line.item.version)
      // Refused, and it stands where it was: from the heading of the folded group the focus goes back to it
      if (!isThere && now.current.active === `g:${way.to}`) go(line.id, { row: at, col })
      setTimeout(() => {
        if (following.current === way) following.current = null
      }, 0)
      return
    }
  }

  function menuOf(group: ListGroup): RowAction[] {
    const ids = group.section.items.map((i) => i.id)
    return [
      ...(selection && ids.length > 0 ? [{ id: 'choose-all', label: t('specs.views.list.chooseAll'), icon: CheckCheck, run: () => props.onChooseAll(ids) }] : []),
      ...(groupBy === 'phase' && props.onPhases ? [{ id: 'phases', label: t('specs.views.list.changePhases'), icon: CalendarRange, run: props.onPhases }] : []),
    ]
  }

  // --- What is drawn ---------------------------------------------------------------------------------------------------------------------

  // Once long it stays so: folding a phase must not draw a hundred rows at once because the list is short enough again
  const wasLong = useRef(false)
  wasLong.current ||= lines.length > DRAWN_AT_ONCE
  const isLong = wasLong.current
  const isPrinting = usePrinting()
  const page = useListInPage(list, isLong)
  const [width, setWidth] = useState<number | null>(null)
  useBeforePaint(() => {
    const element = list.current
    if (!element) return
    const measure = () => setWidth(roomIn(element))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const fieldsWidth = fields.reduce((sum, c) => sum + listWidth(c), 0)
  const isNarrow = width !== null && width < TITLE_ROOM + fieldsWidth
  const newAt = writing ? lines.findIndex((l) => l.kind === 'new' && l.section.id === writing.sectionId) : -1
  const letters = textScale()
  const heightOf = (index: number) => {
    const line = lines[index]!
    const isApart = index > 0 && (line.kind === 'group' || line.kind === 'finished')
    // as `list-view.css` makes them: a line that turns out higher or lower moves all lines below it, and the browser lays the list out twice
    const height = line.kind === 'item' ? (isNarrow && fields.length > 0 ? 79 : 36) : line.kind === 'group' || line.kind === 'finished' ? 38 : 37
    return ((isApart ? 12 : 0) + height) * letters
  }
  // What stood there before stays: a colleague's change of one item must not take lines away and draw them again
  const [drawnFully, setDrawnFully] = useState<readonly ListLine[] | null>(null)
  const isFull = drawnFully === lines
  const drawnBefore = useRef<ReadonlySet<string>>(new Set())
  useEffect(() => {
    if (!isLong || isFull) return
    const timer = setTimeout(() => setDrawnFully(lines), REST_AFTER_MS)
    return () => clearTimeout(timer)
  }, [isLong, isFull, lines])
  const inReach = (range: Range): number[] => {
    const all = defaultRangeExtractor(range)
    if (isFull) return all
    return all.filter((n) => (n >= range.startIndex - BESIDE_FIRST && n <= range.endIndex + BESIDE_FIRST) || drawnBefore.current.has(lines[n]!.id))
  }
  const window_ = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: lines.length,
    enabled: isLong,
    getScrollElement: page.scroller,
    estimateSize: heightOf,
    getItemKey: (index) => lines[index]!.id,
    overscan: BESIDE,
    scrollMargin: page.margin,
    initialRect: page.atFirst,
    // The line with the Tab stop, and the one where somebody writes, are drawn also when they are out of sight
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `inReach` is made of `isFull` and `lines`
    rangeExtractor: useCallback((range: Range) => (isPrinting ? eachRow(lines.length) : withRow(withRow(inReach(range), at), newAt)), [isPrinting, isFull, lines, at, newAt]),
  })
  page.window.current = window_
  useEffect(() => {
    drawnBefore.current = new Set(window_.getVirtualItems().map(({ key }) => String(key)))
  })

  // The item beside the list: a press on a row never moves the rows; J and K, and a link to an item, bring its row into sight
  const { shown } = props
  const shownAt = useMemo(() => (shown === null ? -1 : lines.findIndex((l) => l.kind === 'item' && l.item.key === shown)), [lines, shown])
  const isListed = shownAt >= 0
  const pressed = useRef<string | null>(null)
  const scrollTo = useRef((_: number) => {})
  scrollTo.current = (index) => window_.scrollToIndex(index, { align: 'center' })
  useEffect(() => {
    if (shown === null || !isListed) return
    const wasPressed = pressed.current === shown
    pressed.current = null
    if (wasPressed) return
    const row = list.current?.querySelector(`[data-work-item-row="${CSS.escape(shown)}"]`)
    if (row) row.scrollIntoView({ block: 'nearest' })
    else scrollTo.current(latest.current.lines.findIndex((l) => l.kind === 'item' && l.item.key === shown))
  }, [shown, isListed])
  const onPress = (event: MouseEvent<HTMLDivElement>) => {
    pressed.current = (event.target as Element).closest<HTMLElement>('[data-work-item-row]')?.dataset.workItemRow ?? null
  }

  const chooseOne = useCallback((id: string, isRange: boolean) => latest.current.onChoose(id, isRange), [])
  const moveToPhase = useCallback((item: WorkItemListItem) => latest.current.onMoveToPhase?.(item), [])
  const loadMore = useCallback((id: string) => latest.current.onLoadMore(id), [])
  // The names of the fields stand above them only where somebody chose other fields: a day alone does not say which one it is
  const isOwnFields = fields.map((c) => c.id).join() !== LIST_COLUMNS.slice(2).join()
  const hasFinishedLine = lines[0]?.kind === 'finished'
  const drawn = (index: number): ReactNode => {
    const line = lines[index]!
    const rowIndex = index + 1 + (isOwnFields ? 1 : 0)
    const stop: StopOf = (part) => ({ tabIndex: index === at && part === col ? 0 : -1, 'data-list-stop': `${index}:${part}` })
    const next = lines[index + 1]
    const isLast = !next || sectionOf(next) !== sectionOf(line)
    const isFirst = index === 0 && line.kind !== 'group'
    const isOver = over !== null && sectionOf(line) === over && mayGo(over) !== null
    switch (line.kind) {
      case 'finished':
        return <FinishedLine line={line} rowIndex={rowIndex} stop={stop} onFold={() => fold(line)} />
      case 'group':
        return <GroupLine line={line} rowIndex={rowIndex} name={nameOf(line.group)} stop={stop} today={props.today} level={line.group.isFinished && hasFinishedLine ? 3 : 2} isOver={isOver} isLast={isLast} next={props.nextOf?.(line.group) ?? null} menu={menuOf(line.group)} onFold={() => fold(line)} />
      case 'item':
        return (
          <ItemRow
            lineId={line.id}
            item={line.item}
            level={isGrouped ? 2 : undefined}
            fields={fields}
            today={props.today}
            isFirst={isFirst}
            isLast={isLast}
            isShown={line.item.key === shown}
            isChosen={selection ? selection.ids.has(line.item.id) : undefined}
            isSaving={actions.saving.has(line.item.id)}
            isDraggable={props.onMove !== undefined && !actions.saving.has(line.item.id)}
            isDragged={dragged?.item.id === line.item.id}
            isOver={isOver}
            editing={editing?.line === line.id ? editing.column : null}
            stopAt={index === at ? col : null}
            row={index}
            rowIndex={rowIndex}
            onChoose={chooseOne}
            onEdit={edit}
            onMove={moveToPhase}
            canMove={props.onMoveToPhase !== undefined}
          />
        )
      case 'more':
        return <div role="row" aria-rowindex={rowIndex} className="work-line work-write" data-last={isLast || undefined} data-over={isOver || undefined} data-more-row={line.section.id}><div role="gridcell" className="work-main" {...stop(0)}><MoreRow section={line.section} onLoadMore={loadMore} /></div></div>
      case 'new':
        return (
          <NewLine
            line={line}
            group={(isGrouped && groupNames.get(line.section.id)) || null}
            rowIndex={rowIndex}
            stop={stop}
            isFirst={isFirst}
            isOver={isOver}
            writing={writing?.sectionId === line.section.id ? writing : null}
            waiting={line.section.id === homeless && lost.length > 0 ? [...(props.written.get(line.section.id) ?? nowhere), ...lost] : (props.written.get(line.section.id) ?? nowhere)}
            onWrite={(text, isEnd) => write(line.section.id, text, isEnd)}
            onAgain={props.onNewAgain}
            onDrop={props.onNewDrop}
            onClose={closeNew}
          />
        )
    }
  }
  const placeOfLine = (index: number) => ({ index, id: lines[index]!.id, sectionId: sectionOf(lines[index]!), canDrop: dragged !== null })
  const apart = (index: number) => (index > 0 && (lines[index]!.kind === 'group' || lines[index]!.kind === 'finished') ? 'work-apart' : undefined)
  return (
    <CellActionsContext.Provider value={actions}>
      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={onDragStart}
        onDragOver={(event) => setOver(sectionUnder(event))}
        onDragCancel={() => {
          setDragged(null)
          setOver(null)
        }}
        onDragEnd={onDragEnd}
        accessibility={{ announcements, screenReaderInstructions: { draggable: t('specs.views.list.dragHint') } }}
      >
        <div
          ref={list}
          role={isGrouped ? 'treegrid' : 'grid'}
          aria-label={props.label}
          aria-rowcount={lines.length + (isOwnFields ? 1 : 0)}
          aria-multiselectable={selection ? true : undefined}
          className="work-list"
          data-work-list={isGrouped ? groupBy : ''}
          data-narrow={isNarrow || undefined}
          data-choosing={(selection && selection.ids.size > 0) || undefined}
          onKeyDownCapture={onKeyDownCapture}
          onFocus={onFocus}
          onBlur={onBlur}
          onClickCapture={onPress}
        >
          {isOwnFields && (
            <div role="row" aria-rowindex={1} className="work-line work-columns">
              {selection && <span role="none" className="work-choose" />}
              <span role="columnheader" className="work-main">{t(COLUMNS.title.labelKey)}</span>
              <span role="none" className="work-fields">
                {fields.map((c) => {
                  const { sort, labelKey } = COLUMNS[c.id]
                  const how = sort ? ariaSort(props.sort, sort) : undefined
                  return (
                    <span key={c.id} role="columnheader" aria-sort={how} className="truncate px-2" style={{ width: inLetters(listWidth(c)) }} data-list-column={c.id}>
                      {sort ? <button type="button" className="max-w-full truncate rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent" onClick={() => props.onSort(c.id)} data-sort-column={c.id}>{t(labelKey)}<span aria-hidden="true">{how === 'ascending' ? ' ↑' : how === 'descending' ? ' ↓' : ''}</span></button> : t(labelKey)}
                    </span>
                  )
                })}
              </span>
              <span role="none" className="w-7" />
            </div>
          )}
          <div role="rowgroup" className={isLong ? 'relative' : undefined} style={isLong ? { height: window_.getTotalSize() } : undefined}>
            {isLong
              ? window_.getVirtualItems().map(({ index, key, start }) => (
                  <LinePlace key={key} {...placeOfLine(index)} measure={window_.measureElement} className={`absolute inset-x-0 top-0 ${apart(index) ?? ''}`} style={{ transform: `translateY(${start - page.margin}px)` }}>{drawn(index)}</LinePlace>
                ))
              : lines.map((line, index) => <LinePlace key={line.id} {...placeOfLine(index)} className={apart(index)}>{drawn(index)}</LinePlace>)}
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragged && (
            <div className="flex w-fit max-w-80 cursor-grabbing items-center gap-2.5 rounded-md border border-accent bg-background px-3 py-2 text-label-sm shadow-elev-2" data-drag-overlay="">
              <span className="text-secondary tabular-nums">{dragged.item.key}</span>
              <span className="truncate font-medium" dir="auto">{dragged.item.title}</span>
            </div>
          )}
        </DragOverlay>
      </DndContext>
    </CellActionsContext.Provider>
  )
}
