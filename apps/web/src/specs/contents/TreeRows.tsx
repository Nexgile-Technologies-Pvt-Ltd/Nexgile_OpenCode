/**
 * PGE-4: the rows of a tree beside what is open: one Tab stop, the arrow keys inside, a menu for each row, and drag and drop. What a
 * key does comes from `spec-tree.ts`; how a row looks, what it can do and where it can go is the tree's own business:
 * `DocumentTree.tsx`, and `KnowledgeTree.tsx` (KNW-1).
 *
 * A row shows its symbol, and in its place the arrow that opens and closes it while somebody is at the row; with a finger the arrow
 * always shows. Of many rows only those in view are drawn.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { navigateShell } from '../../shell/router'
import { RowMenu, useRowMenu, type RowAction } from '../components/ListRow'
import { useListInPage } from '../components/long-list'
import { ShellLink } from '../components/parts'
import { useWhole } from '../../printing'
import { eachRow, withRow } from '../views/model/grid-nav'
import { endsApart } from './names-apart'
import { treeKey, type TreeArrow, type TreeLine } from './spec-tree'

/** A longer tree draws only the rows in view. */
export const TREE_ROWS_DRAWN_AT_ONCE = 200
const [ROW_HEIGHT, ROW_HEIGHT_TOUCH] = [32, 44]
const ROW_GAP = 4 // Matches .document-tree in document-frame.css.
/** Hovering a closed row this long while dragging opens it. */
const OPEN_ON_HOVER_MS = 700

/** Where a row that is dragged over another one would go. */
export interface TreeDrop {
  zone: 'before' | 'inside' | 'after'
  /** Why it cannot go there. */
  refused: string | null
  run(): void
}

/** How a row looks. */
export interface TreeLook {
  icon: LucideIcon | null
  /** What stands for the name of its node. */
  title?: string
  /** Before the name, in grey. */
  number?: string
  /** What else is said of it, read out after its name. */
  words?: string
  /** What a pointer that rests on the row is told, where that is not its name. */
  tip?: string
  /** Its page is not written yet (DGN-5): its name is quieter. */
  isEmpty?: boolean
  /** After the name; its words are in `words` too. */
  mark?: ReactNode
  /** It stands for the rows that are still being read. */
  isWaiting?: boolean
}

export interface TreeRowsProps<R extends TreeLine> {
  rows: readonly R[]
  label: string
  /** The row of the open document, and the one of the part that the address names. */
  currentKey: string | null
  placeKey: string | null
  lookOf(row: R): TreeLook
  isMovable(row: R): boolean
  actionsOf(row: R): readonly RowAction[]
  onToggle(row: R, isOpen: boolean): void
  onOpen(row: R): void
  /** Alt and an arrow. */
  onArrow(row: R, arrow: TreeArrow): void
  /** `share`: how far down on the row, from 0 to 1. */
  dropOf(dragged: R, over: R, share: number): TreeDrop | null
  onSay(text: string, isRefused: boolean): void
  /** What an action of a row's menu begins; the row keeps the focus afterwards. */
  onAction(action: RowAction): void
  /** Files from the computer, dropped on a row that takes them. */
  files?: { isTaker(row: R): boolean; onDrop(row: R, files: DataTransfer): void }
}

export function TreeRows<R extends TreeLine>({ rows, label, currentKey, placeKey, lookOf, isMovable, actionsOf, onToggle, onOpen, onArrow, dropOf, onSay, onAction, files }: TreeRowsProps<R>) {
  const list = useRef<HTMLUListElement>(null)

  // ── the Tab stop ────────────────────────────────────────────────────────────
  const [focus, setFocus] = useState<{ key: string | null; index: number }>({ key: null, index: 0 })
  const found = focus.key === null ? rows.findIndex((r) => r.key === currentKey) : rows.findIndex((r) => r.key === focus.key)
  // the row is gone: the one that took its place has the Tab stop
  const at = found >= 0 ? found : Math.max(0, Math.min(focus.index, rows.length - 1))
  const stop = rows[at]?.key ?? null
  /** The row that gets the focus once it is drawn. */
  const wanted = useRef<string | null>(null)
  const rowElement = (key: string) => list.current?.querySelector<HTMLElement>(`[data-tree-row="${CSS.escape(key)}"]`)
  const focusRow = useCallback((key: string, index: number) => {
    wanted.current = key
    setFocus({ key, index })
  }, [])

  // ── the rows that are drawn ─────────────────────────────────────────────────
  const isLong = rows.length > TREE_ROWS_DRAWN_AT_ONCE
  const isWhole = useWhole(isLong)
  const page = useListInPage(list, isLong)
  const dragged = useRef<R | null>(null)
  const height = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? ROW_HEIGHT_TOUCH : ROW_HEIGHT
  const inView = useVirtualizer<HTMLElement, HTMLLIElement>({
    count: rows.length,
    enabled: isLong,
    getScrollElement: page.scroller,
    estimateSize: () => height,
    gap: ROW_GAP,
    getItemKey: (index) => rows[index]!.key,
    overscan: 14,
    scrollMargin: page.margin,
    initialRect: page.atFirst,
    // the row with the Tab stop is drawn also when it is out of sight, so that Tab finds the tree; so is the one that is dragged
    rangeExtractor: (range: Range) => isWhole ? eachRow(rows.length) : withRow(withRow(defaultRangeExtractor(range), at), dragged.current ? rows.findIndex((r) => r.key === dragged.current!.key) : null),
  })
  page.window.current = inView
  const show = useRef((_index: number) => {})
  show.current = (index) => {
    if (isLong) inView.scrollToIndex(index, { align: 'auto' })
    else rowElement(rows[index]!.key)?.scrollIntoView?.({ block: 'nearest' })
  }

  useEffect(() => {
    // a key can come between a render and its effects: that render does not know yet which row is wanted, and must not use it up
    if (wanted.current === null || wanted.current !== focus.key || stop === null) return
    const element = rowElement(stop)
    if (!element) return show.current(at)
    wanted.current = null
    element.focus()
  })
  // the open document comes in sight, and the part that the address names
  const shownKey = placeKey ?? currentKey
  const shownAt = shownKey === null ? -1 : rows.findIndex((r) => r.key === shownKey)
  const isShown = shownAt >= 0
  // a folded tree has no size, and nothing in it scrolls
  const isUnfolded = useIsDrawn(list)
  useEffect(() => {
    if (isShown && isUnfolded) show.current(shownAt)
    // only when it is another row, or that row comes; not each time that something above it opens
  }, [shownKey, isShown, isUnfolded]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── the keyboard ────────────────────────────────────────────────────────────
  const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    const target = event.target as HTMLElement
    if (stop === null || !event.currentTarget.contains(target)) return
    const isOnRow = target.role === 'treeitem' || target.getAttribute('role') === 'treeitem'
    // on the button of the menu, Enter and the letters are the button's
    if (!isOnRow && !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
    if (!isOnRow && event.key === 'ArrowLeft') {
      event.preventDefault()
      return focusRow(stop, at)
    }
    const does = treeKey(rows, stop, event)
    if (!does) return
    event.preventDefault()
    if (does.type === 'focus') focusRow(does.key, rows.findIndex((r) => r.key === does.key))
    else if (does.type === 'toggle') onToggle(does.row, does.open)
    else if (does.type === 'open') onOpen(does.row)
    else {
      focusRow(does.row.key, at)
      onArrow(does.row, does.arrow)
    }
  }

  // ── drag and drop ───────────────────────────────────────────────────────────
  const [drop, setDrop] = useState<{ key: string; zone: TreeDrop['zone'] } | null>(null)
  const refusedAt = useRef('')
  const hover = useRef<{ key: string; timer: ReturnType<typeof setTimeout> } | null>(null)
  const clearHover = () => {
    if (hover.current) clearTimeout(hover.current.timer)
    hover.current = null
  }
  useEffect(() => clearHover, [])
  const dropAt = (event: DragEvent<HTMLElement>, row: R): TreeDrop | null => {
    if (!dragged.current || dragged.current.key === row.key) return null
    const box = event.currentTarget.getBoundingClientRect()
    return dropOf(dragged.current, row, box.height > 0 ? (event.clientY - box.top) / box.height : 0.5)
  }
  const takesFiles = (event: DragEvent<HTMLElement>, row: R) => files !== undefined && event.dataTransfer.types.includes('Files') && files.isTaker(row)
  const endDrag = () => {
    dragged.current = null
    refusedAt.current = ''
    clearHover()
    setDrop(null)
  }
  const drag = {
    start(event: DragEvent<HTMLElement>, row: R) {
      dragged.current = row
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', row.node.title)
    },
    over(event: DragEvent<HTMLElement>, row: R) {
      const isFiles = !dragged.current && takesFiles(event, row)
      if (!dragged.current && !isFiles) return
      if (hover.current?.key !== row.key) {
        clearHover()
        if (row.hasChildren && !row.expanded) hover.current = { key: row.key, timer: setTimeout(() => onToggle(row, true), OPEN_ON_HOVER_MS) }
      }
      if (isFiles) {
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        if (drop?.key !== row.key) setDrop({ key: row.key, zone: 'inside' })
        return
      }
      const to = dropAt(event, row)
      if (!to || to.refused !== null) {
        if (drop) setDrop(null)
        const place = `${row.key}:${to?.zone}`
        if (to?.refused && refusedAt.current !== place) onSay(to.refused, true)
        refusedAt.current = place
        return
      }
      refusedAt.current = ''
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      if (drop?.key !== row.key || drop.zone !== to.zone) setDrop({ key: row.key, zone: to.zone })
    },
    leave(event: DragEvent<HTMLElement>, row: R) {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
      if (drop?.key === row.key) setDrop(null)
      clearHover()
    },
    drop(event: DragEvent<HTMLElement>, row: R) {
      const to = dropAt(event, row)
      const isFiles = !dragged.current && takesFiles(event, row)
      endDrag()
      if (isFiles) {
        event.preventDefault()
        // the page around takes files too
        event.stopPropagation()
        files!.onDrop(row, event.dataTransfer)
        return
      }
      if (!to || to.refused !== null) return
      event.preventDefault()
      to.run()
    },
    end: endDrag,
  }

  const ends = useMemo(() => endsApart(rows.map(({ node }) => node.inShort?.title ?? node.title)), [rows])
  const draw = (row: R, index: number, place?: { ref(element: HTMLLIElement | null): void; start: number }) => (
    <Row
      key={row.key}
      row={row}
      index={index}
      place={place}
      isTabStop={index === at}
      isCurrent={row.key === currentKey}
      isPlace={row.key === placeKey}
      look={lookOf(row)}
      end={row.node.inShort?.end || ends.get(row.node.inShort?.title ?? row.node.title)}
      drop={drop?.key === row.key ? drop.zone : null}
      actions={actionsOf(row)}
      isMovable={isMovable(row)}
      onFocus={() => (stop !== row.key || focus.key === null) && setFocus({ key: row.key, index })}
      onToggle={() => {
        onToggle(row, !row.expanded)
        focusRow(row.key, index)
      }}
      onOpen={() => onOpen(row)}
      onAction={onAction}
      drag={drag}
    />
  )
  return (
    <ul ref={list} role="tree" aria-label={label} className="document-tree" style={isLong ? { position: 'relative', height: inView.getTotalSize() } : undefined} onKeyDown={onKeyDown} data-tree-rows={rows.length}>
      {isLong ? inView.getVirtualItems().map(({ index, start }) => draw(rows[index]!, index, { ref: inView.measureElement, start: start - page.margin })) : rows.map((row, index) => draw(row, index))}
    </ul>
  )
}

interface RowProps<R extends TreeLine> {
  row: R
  index: number
  /** Where it stands in a tree of which only the rows in view are drawn. */
  place: { ref(element: HTMLLIElement | null): void; start: number } | undefined
  isTabStop: boolean
  isCurrent: boolean
  isPlace: boolean
  look: TreeLook
  /** The end of its name that is never cut off. */
  end: string | undefined
  drop: TreeDrop['zone'] | null
  actions: readonly RowAction[]
  isMovable: boolean
  onFocus(): void
  onToggle(): void
  onOpen(): void
  onAction(action: RowAction): void
  drag: Record<'start' | 'over' | 'leave' | 'drop', (event: DragEvent<HTMLElement>, row: R) => void> & { end(): void }
}

const isPlain = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

function Row<R extends TreeLine>({ row, index, place, isTabStop, isCurrent, isPlace, look, end, drop, actions, isMovable, onFocus, onToggle, onOpen, onAction, drag }: RowProps<R>) {
  const { t } = useTranslation()
  const { node } = row
  const hasActions = actions.length > 0
  const { menu, beside, onContextMenu } = useRowMenu(!hasActions)
  const { icon: Icon, title = node.title, number, words, mark } = look
  const shown = node.inShort ? node.inShort.title + node.inShort.end : title
  const name = (
    <>
      {number !== undefined && <><span className="tree-number">{number}</span>{' '}</>}
      {end !== undefined && shown.endsWith(end) ? (
        <span dir="auto" className="tree-name-parts"><span>{shown.slice(0, -end.length)}</span><span>{end}</span></span>
      ) : (
        <span dir="auto">{shown}</span>
      )}
    </>
  )
  return (
    <li
      ref={place?.ref}
      role="treeitem"
      aria-label={[number === undefined ? title : `${number} ${title}`, words].filter(Boolean).join(', ')}
      aria-level={row.level}
      aria-posinset={row.posinset}
      aria-setsize={row.setsize}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-current={isCurrent ? 'page' : isPlace ? 'location' : undefined}
      tabIndex={isTabStop ? 0 : -1}
      title={look.tip ?? title}
      className="group/row"
      style={{ '--level': row.indent ?? row.level - 1, ...(place ? { position: 'absolute', insetInline: 0, top: 0, transform: `translateY(${place.start}px)` } : {}) } as object}
      draggable={isMovable}
      onFocus={onFocus}
      onClick={(event) => {
        if (node.href !== null || (event.target as HTMLElement).closest('button, [role="menu"]')) return
        if (node.isButton) onOpen()
        else if (row.hasChildren) onToggle()
      }}
      onContextMenu={onContextMenu}
      onDragStart={(event) => drag.start(event, row)}
      onDragOver={(event) => drag.over(event, row)}
      onDragLeave={(event) => drag.leave(event, row)}
      onDrop={(event) => drag.drop(event, row)}
      onDragEnd={drag.end}
      data-index={index}
      data-tree-row={row.key}
      data-kind={node.kind}
      data-on-the-way={node.onTheWay ? '' : undefined}
      data-empty={look.isEmpty ? '' : undefined}
      data-answer-waits={look.isWaiting ? '' : undefined}
      data-drop={drop ?? undefined}
    >
      {row.hasChildren && (
        <button type="button" tabIndex={-1} aria-label={t(row.expanded ? 'specs.contents.row.close' : 'specs.contents.row.open', { title })} className="tree-arrow" onClick={onToggle} data-tree-toggle="">
          <ChevronRight aria-hidden="true" />
        </button>
      )}
      {Icon && <Icon aria-hidden="true" className="tree-icon" />}
      {node.href === null ? (
        <span className="tree-name">{name}</span>
      ) : (
        <ShellLink
          href={node.href}
          tabIndex={-1}
          draggable={false}
          className="tree-name"
          onClick={(event) => {
            // the place that the address has already is gone to again
            if (!isPlace || !isPlain(event)) return
            event.preventDefault()
            onOpen()
          }}
        >
          {name}
        </ShellLink>
      )}
      {' '}
      {mark}
      {hasActions && (
        <span className="tree-menu">
          <RowMenu
            row={{ id: row.key, name: title, actions, ...(node.href === null ? {} : { href: node.href }) }}
            isBusy={false}
            tabIndex={isTabStop ? 0 : -1}
            menu={menu}
            beside={beside}
            onRun={onAction}
          />
        </span>
      )}
    </li>
  )
}

/** Whether the element has a size on the page: a tree that is folded has none. */
function useIsDrawn(ref: RefObject<HTMLElement | null>): boolean {
  const [isDrawn, setDrawn] = useState(true)
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setDrawn(entry!.contentRect.width > 0))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [ref])
  return isDrawn
}

/** Goes to the page of a row. */
export const openRow = ({ node }: TreeLine): void => {
  if (node.href !== null) navigateShell(node.href)
}
