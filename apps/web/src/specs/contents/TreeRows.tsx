/**
 * PGE-4: the rows of the tree beside a document: one Tab stop, the arrow keys inside, a menu for each row, and drag and drop. What a
 * key does comes from `spec-tree.ts`; what a row can do, and where it can go, from `DocumentTree.tsx`.
 *
 * A row shows its symbol, and in its place the arrow that opens and closes it while somebody is at the row; with a finger the arrow
 * always shows. Of many rows only those in view are drawn.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { BookOpen, ChevronRight, Compass, Ellipsis, FileText, Folder, FolderOpen, Layers3, Palette, type LucideIcon } from 'lucide-react'
import { nameProps } from '../../shell/display'
import { navigateShell } from '../../shell/router'
import { CountChip } from '../components/CountChip'
import { RowMenu, useRowMenu, type RowAction } from '../components/ListRow'
import { ShellLink } from '../components/parts'
import { withRow } from '../views/model/grid-nav'
import { treeKey, type TreeArrow, type TreeNode, type TreeRow } from './spec-tree'

/** A longer tree draws only the rows in view. */
export const TREE_ROWS_DRAWN_AT_ONCE = 200
const [ROW_HEIGHT, ROW_HEIGHT_TOUCH] = [28, 40]
const ROW_GAP = 1
/** Hovering a closed row this long while dragging opens it. */
const OPEN_ON_HOVER_MS = 700

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Where a row that is dragged over another one would go. */
export interface TreeDrop {
  zone: 'before' | 'inside' | 'after'
  /** Why it cannot go there. */
  refused: string | null
  run(): void
}

export interface TreeRowsProps {
  rows: readonly TreeRow[]
  label: string
  /** The row of the open document, and the one of the part that the address names. */
  currentKey: string | null
  placeKey: string | null
  /** False: what is open could not be counted. */
  isCounted: boolean
  isMovable(row: TreeRow): boolean
  actionsOf(row: TreeRow): readonly RowAction[]
  onToggle(row: TreeRow, isOpen: boolean): void
  onOpen(row: TreeRow): void
  /** Alt and an arrow. */
  onArrow(row: TreeRow, arrow: TreeArrow): void
  /** `share`: how far down on the row, from 0 to 1. */
  dropOf(dragged: TreeRow, over: TreeRow, share: number): TreeDrop | null
  onSay(text: string, isRefused: boolean): void
  /** What an action of a row's menu begins; the row keeps the focus afterwards. */
  onAction(action: RowAction): void
}

const DOCUMENT_ICONS: Record<'product' | 'steering' | 'system_design', LucideIcon> = { product: BookOpen, steering: Compass, system_design: Palette }
function iconOf(node: TreeNode, isExpanded: boolean): LucideIcon | null {
  if (node.kind === 'folder') return isExpanded ? FolderOpen : Folder
  if (node.kind === 'features') return Layers3
  if (node.kind === 'item') return node.item.document ? DOCUMENT_ICONS[node.item.document.kind] : FileText
  if (node.kind === 'feature') return FileText
  return node.kind === 'more' ? Ellipsis : null
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** What is open, in words: "3 open flags, 1 waits for you". */
export function flagWords(t: Translate, { open, mine }: { open: number; mine: number }): string {
  if (open === 0) return ''
  const all = t('specs.tree.flags', { count: open })
  return mine > 0 ? t('specs.tree.flagsMine', { flags: all, count: mine }) : all
}

export function TreeRows({ rows, label, currentKey, placeKey, isCounted, isMovable, actionsOf, onToggle, onOpen, onArrow, dropOf, onSay, onAction }: TreeRowsProps) {
  const list = useRef<HTMLUListElement>(null)

  // ── the Tab stop ────────────────────────────────────────────────────────────
  const [focus, setFocus] = useState<{ key: string | null; index: number }>({ key: null, index: 0 })
  const found = focus.key === null ? rows.findIndex((r) => r.key === currentKey) : rows.findIndex((r) => r.key === focus.key)
  // the row is gone: the one that took its place has the Tab stop
  const at = found >= 0 ? found : Math.max(0, Math.min(focus.index, rows.length - 1))
  const stop = rows[at]?.key ?? null
  const wantsFocus = useRef(false)
  const rowElement = (key: string) => list.current?.querySelector<HTMLElement>(`[data-tree-row="${CSS.escape(key)}"]`)
  const focusRow = useCallback((key: string, index: number) => {
    wantsFocus.current = true
    setFocus({ key, index })
  }, [])

  // ── the rows that are drawn ─────────────────────────────────────────────────
  const isLong = rows.length > TREE_ROWS_DRAWN_AT_ONCE
  const [margin, setMargin] = useState(0)
  const dragged = useRef<TreeRow | null>(null)
  const height = typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches ? ROW_HEIGHT_TOUCH : ROW_HEIGHT
  const inView = useVirtualizer<HTMLElement, HTMLLIElement>({
    count: rows.length,
    enabled: isLong,
    getScrollElement: () => scrollerOf(list.current),
    estimateSize: () => height + ROW_GAP,
    getItemKey: (index) => rows[index]!.key,
    overscan: 14,
    scrollMargin: margin,
    // the row with the Tab stop is drawn also when it is out of sight, so that Tab finds the tree; so is the one that is dragged
    rangeExtractor: (range: Range) => withRow(withRow(defaultRangeExtractor(range), at), dragged.current ? rows.findIndex((r) => r.key === dragged.current!.key) : null),
  })
  useBeforePaint(() => {
    const [box, scroller] = [list.current, isLong ? scrollerOf(list.current) : null]
    if (!box || !scroller) return
    const next = Math.round(box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop)
    if (Math.abs(next - margin) > 1) setMargin(next)
  })
  const show = useRef((_index: number) => {})
  show.current = (index) => {
    if (isLong) inView.scrollToIndex(index, { align: 'auto' })
    else rowElement(rows[index]!.key)?.scrollIntoView?.({ block: 'nearest' })
  }

  useEffect(() => {
    if (!wantsFocus.current || stop === null) return
    const element = rowElement(stop)
    if (!element) return show.current(at)
    wantsFocus.current = false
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
  const dropAt = (event: DragEvent<HTMLElement>, row: TreeRow): TreeDrop | null => {
    if (!dragged.current || dragged.current.key === row.key) return null
    const box = event.currentTarget.getBoundingClientRect()
    return dropOf(dragged.current, row, box.height > 0 ? (event.clientY - box.top) / box.height : 0.5)
  }
  const endDrag = () => {
    dragged.current = null
    refusedAt.current = ''
    clearHover()
    setDrop(null)
  }
  const drag = {
    start(event: DragEvent<HTMLElement>, row: TreeRow) {
      dragged.current = row
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('text/plain', row.node.title)
    },
    over(event: DragEvent<HTMLElement>, row: TreeRow) {
      if (!dragged.current) return
      if (hover.current?.key !== row.key) {
        clearHover()
        if (row.hasChildren && !row.expanded) hover.current = { key: row.key, timer: setTimeout(() => onToggle(row, true), OPEN_ON_HOVER_MS) }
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
    leave(event: DragEvent<HTMLElement>, row: TreeRow) {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
      if (drop?.key === row.key) setDrop(null)
      clearHover()
    },
    drop(event: DragEvent<HTMLElement>, row: TreeRow) {
      const to = dropAt(event, row)
      endDrag()
      if (!to || to.refused !== null) return
      event.preventDefault()
      to.run()
    },
    end: endDrag,
  }

  const draw = (row: TreeRow, index: number, place?: { ref(element: HTMLLIElement | null): void; start: number }) => (
    <Row
      key={row.key}
      row={row}
      index={index}
      place={place}
      isTabStop={index === at}
      isCurrent={row.key === currentKey}
      isPlace={row.key === placeKey}
      isCounted={isCounted}
      drop={drop?.key === row.key ? drop.zone : null}
      actions={actionsOf(row)}
      isMovable={isMovable(row)}
      onFocus={() => (stop !== row.key || focus.key === null) && setFocus({ key: row.key, index })}
      onToggle={() => {
        onToggle(row, !row.expanded)
        focusRow(row.key, index)
      }}
      onAgain={() => onOpen(row)}
      onAction={onAction}
      drag={drag}
    />
  )
  return (
    <ul ref={list} role="tree" aria-label={label} className="document-tree" style={isLong ? { position: 'relative', height: inView.getTotalSize() } : undefined} onKeyDown={onKeyDown} data-tree-rows={rows.length}>
      {isLong ? inView.getVirtualItems().map(({ index, start }) => draw(rows[index]!, index, { ref: inView.measureElement, start: start - margin })) : rows.map((row, index) => draw(row, index))}
    </ul>
  )
}

interface RowProps {
  row: TreeRow
  index: number
  /** Where it stands in a tree of which only the rows in view are drawn. */
  place: { ref(element: HTMLLIElement | null): void; start: number } | undefined
  isTabStop: boolean
  isCurrent: boolean
  isPlace: boolean
  isCounted: boolean
  drop: TreeDrop['zone'] | null
  actions: readonly RowAction[]
  isMovable: boolean
  onFocus(): void
  onToggle(): void
  onAgain(): void
  onAction(action: RowAction): void
  drag: Record<'start' | 'over' | 'leave' | 'drop', (event: DragEvent<HTMLElement>, row: TreeRow) => void> & { end(): void }
}

const isPlain = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey

function Row({ row, index, place, isTabStop, isCurrent, isPlace, isCounted, drop, actions, isMovable, onFocus, onToggle, onAgain, onAction, drag }: RowProps) {
  const { t } = useTranslation()
  const { node } = row
  const hasActions = actions.length > 0
  const { menu, beside, onContextMenu } = useRowMenu(!hasActions)
  const title = node.kind === 'more' ? t('specs.tree.more', { count: node.count }) : node.title
  const number = node.kind === 'part' ? node.part.number : null
  const Icon = iconOf(node, row.expanded)
  const words = isCounted ? flagWords(t, node.flags) : ''
  const name = (
    <>
      {number !== null && <><span className="tree-number">{number}</span>{' '}</>}
      <span {...nameProps(title, 120)} />
    </>
  )
  return (
    <li
      ref={place?.ref}
      role="treeitem"
      aria-label={[number === null ? title : `${number} ${title}`, words].filter(Boolean).join(', ')}
      aria-level={row.level}
      aria-posinset={row.posinset}
      aria-setsize={row.setsize}
      aria-expanded={row.hasChildren ? row.expanded : undefined}
      aria-current={isCurrent ? 'page' : isPlace ? 'location' : undefined}
      tabIndex={isTabStop ? 0 : -1}
      title={title}
      className="group/row"
      style={{ '--level': row.level - 1, ...(place ? { position: 'absolute', insetInline: 0, top: 0, transform: `translateY(${place.start}px)` } : {}) } as object}
      draggable={isMovable}
      onFocus={onFocus}
      onClick={(event) => row.hasChildren && node.href === null && !(event.target as HTMLElement).closest('button, [role="menu"]') && onToggle()}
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
            onAgain()
          }}
        >
          {name}
        </ShellLink>
      )}
      {' '}
      {words !== '' && (node.kind === 'part' ? <span aria-hidden="true" title={words} className="tree-dot" data-mine={node.flags.mine > 0 ? '' : undefined} /> : <CountChip count={node.flags.open} words={words} tone={node.flags.mine > 0 ? 'waiting' : 'quiet'} />)}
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

/** What scrolls the tree: the nearest element around it that does. */
function scrollerOf(element: HTMLElement | null): HTMLElement | null {
  for (let box = element?.parentElement; box; box = box.parentElement) if (/auto|scroll/.test(getComputedStyle(box).overflowY)) return box
  return document.scrollingElement as HTMLElement | null
}

/** Goes to the page of a row. */
export const openRow = ({ node }: TreeRow): void => {
  if (node.href !== null) navigateShell(node.href)
}
