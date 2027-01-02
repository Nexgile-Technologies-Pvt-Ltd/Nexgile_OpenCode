/**
 * SheetGrid: the editable grid of a sheet artifact (ART-43, #276).
 *
 * Column letters, row numbers, frozen header rows, selection (click, drag, Shift+arrows),
 * typing, a formula bar, copy and paste of ranges as TSV, fill down (Ctrl/⌘+D), undo and redo
 * (Ctrl/⌘+Z, Ctrl+Y or Ctrl/⌘+Shift+Z), sort by
 * column, number formats, sheet tabs, and rows rendered virtually so a 5,000-row sheet
 * scrolls without long tasks. Formulas compute with the shared engine
 * (`@nexgile/shared/artifact-types/sheet`).
 *
 * The grid owns no storage: `onChange` receives each new content, and `onCommit` fires
 * (debounced) when focus leaves the grid after a change, which the host saves as a version
 * authored by the person (ART-39 rules). Without `onChange` the grid is read-only.
 */

import * as React from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ArrowDownAZ, ArrowDownZA, ArrowDownToLine, FileSpreadsheet, FileText, Plus } from 'lucide-react'
import {
  addSheet,
  cellFromTyping,
  cellInputText,
  cellKey,
  clearRange,
  columnLetter,
  computeSheetContent,
  copyRange,
  fillDown,
  formatCellValue,
  isSheetError,
  nextTypingCell,
  normalizeRange,
  parseRangeKey,
  pasteRange,
  pasteTsv,
  rangeKey,
  rangeToTsv,
  SHEET_FORMATS,
  setCell,
  setRangeFormat,
  sheetExtent,
  sortByColumn,
  type CellAddress,
  type CellRange,
  type ComputedSheet,
  type CopiedRange,
  type SheetCell,
  type SheetContent,
  type SheetFormat,
} from '@nexgile/shared/artifact-types/sheet'
import { COMMON_CURRENCIES, currencyPrefix, DEFAULT_CURRENCY } from '@nexgile/shared/utils/currency'
import { latinOf } from '../../../lib/letter-key'
import { usePageSearch } from '../../../lib/page-search'
import { useShowPart } from '../../../lib/show-part'
import { cn } from '../../../lib/utils'
import { TurnIconButton } from '../../chat/turn/TurnIconButton'
import { useSaveOnLeave } from '../renderers/use-save-on-leave'

export const SHEET_ROW_HEIGHT = 26
const HEADER_HEIGHT = 26
const ROW_HEADER_WIDTH = 52
const DEFAULT_COL_WIDTH = 104
const OVERSCAN = 4
/** Empty rows and columns shown past the used area, so there is room to type. */
const EXTRA_ROWS = 20
const EXTRA_COLS = 4
const MIN_COLS = 8
const COMMIT_DEBOUNCE_MS = 400
/** Edits are saved after this pause too, while the grid still has the keyboard: a closed tab loses little. */
export const COMMIT_PAUSE_MS = 10_000
/** The grid's changes Undo can take back. */
const UNDO_LIMIT = 100

/** What was copied last in a grid of this window. Another program may have put something else on the clipboard since, so its text is compared. */
let lastCopied: { range: CopiedRange; grid: object } | null = null
/** The clipboard of Windows writes the ends of lines in its own way. */
const inLines = (text: string): string => text.replace(/\r\n?/g, '\n')

/** Every cell's classes; the rest are appended as plain strings (thousands of cells per frame). */
const CELL_CLASS = 'absolute top-0 h-full truncate border-b border-r border-subtle px-1.5 text-[0.8125rem] leading-[1.5625rem]'

interface SheetRowProps {
  row: number
  top: number
  cells: Record<string, SheetCell>
  values: ComputedSheet | undefined
  colCount: number
  colLefts: number[]
  width: number
  /** A frozen (header) row: drawn on the sunken fill */
  frozen: boolean
  /** The selected columns of this row (-1 when the row is outside the selection) */
  selStart: number
  selEnd: number
  /** The focused cell's column on this row, else -1 */
  focusCol: number
  /** The focused cell is being edited in place: its text is under the editor */
  hideFocusText: boolean
  gridId: string
  locale?: string
  /** Out of view, drawn only so the browser's own search finds its words: without its empty cells */
  isFar: boolean
}

/**
 * One row of cells. Memoised on primitive props, so scrolling mounts only the rows coming into
 * view and leaves the others alone (ART-43: 5,000 × 20 scrolls without long tasks). Mouse
 * handling is delegated to the grid (`data-row`/`data-col`).
 */
const SheetRow = React.memo(function SheetRow({
  row,
  top,
  cells,
  values,
  colCount,
  colLefts,
  width,
  frozen,
  selStart,
  selEnd,
  focusCol,
  hideFocusText,
  gridId,
  locale,
  isFar,
}: SheetRowProps) {
  const items: React.ReactNode[] = []
  for (let col = 0; col < colCount; col++) {
    const key = cellKey(row, col)
    const cell = cells[key]
    const value = values?.get(key)
    const selected = col >= selStart && col <= selEnd
    const isFocus = col === focusCol
    const text = formatCellValue(value, cell?.fmt, { locale, currency: cell?.cur })
    if (isFar && text === '') continue
    items.push(
      <div
        key={col}
        id={isFocus ? `${gridId}-${key}` : undefined}
        role="gridcell"
        aria-colindex={col + 2}
        aria-selected={selected}
        aria-label={isFocus ? `${key} ${text}` : undefined}
        data-cell={key}
        data-row={row}
        data-col={col}
        className={
          CELL_CLASS +
          (typeof value === 'number' ? ' text-right tabular-nums' : '') +
          (isSheetError(value) ? ' text-destructive' : '') +
          (frozen ? ' bg-sunken font-medium' : '') +
          (selected && !isFocus ? ' bg-accent/10' : '')
        }
        style={{ left: colLefts[col], width: colLefts[col + 1]! - colLefts[col]! }}
        title={cell?.f !== undefined ? `=${cell.f}` : undefined}
      >
        {isFocus && hideFocusText ? null : text}
      </div>,
    )
  }
  return (
    <div role="row" aria-rowindex={row + 2} className="absolute left-0" style={{ top, height: SHEET_ROW_HEIGHT, width }}>
      <div
        role="rowheader"
        className={cn(
          'sticky left-0 z-[1] h-full border-b border-r border-subtle bg-sunken text-center text-[0.6875rem] leading-[1.5625rem] text-tertiary',
          selStart >= 0 && 'text-foreground font-medium',
        )}
        style={{ width: ROW_HEADER_WIDTH }}
      >
        {row + 1}
      </div>
      {items}
    </div>
  )
})

export interface SheetGridProps {
  content: SheetContent
  /** New content after each edit. Omit for a read-only grid. */
  onChange?: (content: SheetContent) => void
  /** Focus left the grid after edits: save them as the person's version. */
  onCommit?: (content: SheetContent) => void
  onExportCsv?: (sheetIndex: number) => void
  onExportXlsx?: () => void
  /** Accessible name of the grid, usually the artifact's title */
  label: string
  className?: string
  /** Fixed height of the scroll area in px (default 420). Ignored with `fill`. */
  height?: number
  /** Fill the parent's height (the viewer): the grid measures its scroll area. */
  fill?: boolean
  /** Locale for number formats (default: the app's) */
  locale?: string
}

interface Editing {
  text: string
  /** Where the person types: in the cell, or in the formula bar */
  in: 'cell' | 'bar'
  /** Opened for an input method and nothing has arrived yet: leaving the cell keeps what is in it */
  untouched?: boolean
}

/** A key that types a character: also € and @ where they are typed with Option (Mac) or AltGr. */
function typesText(e: React.KeyboardEvent): boolean {
  if ([...e.key].length !== 1) return false
  if (e.getModifierState('AltGraph')) return true
  if (e.metaKey || e.ctrlKey) return false
  return !e.altKey || !/[a-z0-9 ]/i.test(e.key)
}

export function SheetGrid({
  content,
  onChange,
  onCommit,
  onExportCsv,
  onExportXlsx,
  label,
  className,
  height: fixedHeight = 420,
  fill = false,
  locale,
}: SheetGridProps) {
  const { t } = useTranslation()
  const readOnly = !onChange
  const [sheetIndex, setSheetIndex] = React.useState(0)
  const sheet = content.sheets[Math.min(sheetIndex, content.sheets.length - 1)]!
  const activeIndex = content.sheets.indexOf(sheet)
  const [anchor, setAnchor] = React.useState<CellAddress>({ row: 0, col: 0 })
  const [focus, setFocus] = React.useState<CellAddress>({ row: 0, col: 0 })
  const [editing, setEditing] = React.useState<Editing | null>(null)
  const [scrollTop, setScrollTop] = React.useState(0)
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const gridRef = React.useRef<HTMLDivElement>(null)
  const rootRef = React.useRef<HTMLDivElement>(null)
  const dirty = React.useRef(false)
  const latest = React.useRef(content)
  latest.current = content
  const dragging = React.useRef(false)
  const gridId = React.useId()
  /** For `lastCopied`, which outlives this grid. */
  const self = React.useRef({})
  // The scroll area's height: fixed, or measured when the grid fills its parent
  const [measured, setMeasured] = React.useState<number | null>(null)
  React.useLayoutEffect(() => {
    const el = scrollRef.current
    if (!fill || !el) return
    const read = () => setMeasured(el.clientHeight || null)
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    return () => observer.disconnect()
  }, [fill])
  const height = fill ? (measured ?? fixedHeight) : fixedHeight

  const computed = React.useMemo(() => computeSheetContent(content), [content])
  const values = computed.get(sheet.name)
  const extent = React.useMemo(() => sheetExtent(sheet), [sheet])
  const rowCount = Math.max(extent.rows + EXTRA_ROWS, focus.row + 1 + EXTRA_ROWS)
  const colCount = Math.max(extent.cols + EXTRA_COLS, MIN_COLS, focus.col + 2)
  const frozenRows = Math.min(sheet.frozen?.rows ?? 0, 20)
  const selection: CellRange = normalizeRange(anchor, focus)

  const colWidth = React.useCallback((col: number) => sheet.colWidths?.[columnLetter(col)] ?? DEFAULT_COL_WIDTH, [sheet.colWidths])
  const colLefts = React.useMemo(() => {
    const lefts: number[] = []
    let x = ROW_HEADER_WIDTH
    for (let c = 0; c < colCount; c++) {
      lefts.push(x)
      x += colWidth(c)
    }
    lefts.push(x)
    return lefts
  }, [colCount, colWidth])
  const totalWidth = colLefts[colCount]!

  // ── Editing ────────────────────────────────────────────────────────────────

  // Undo and redo (Ctrl/⌘+Z, Ctrl+Y or Ctrl/⌘+Shift+Z): the grid's own changes, at most UNDO_LIMIT,
  // kept while the content is what the grid last gave (its saved version reads back the same) and
  // dropped when other content arrives (the agent's version, another window's).
  const undoStack = React.useRef<SheetContent[]>([])
  const redoStack = React.useRef<SheetContent[]>([])
  const emitted = React.useRef<SheetContent | null>(null)
  if (emitted.current !== null && content !== emitted.current) {
    if (JSON.stringify(content) === JSON.stringify(emitted.current)) {
      emitted.current = content
    } else {
      undoStack.current = []
      redoStack.current = []
      emitted.current = null
    }
  }
  // Saving: soon after the grid loses the keyboard, after a pause in the edits, and at once when the
  // page is hidden or closed, or the grid goes away
  const commitTo = React.useRef(onCommit)
  commitTo.current = onCommit
  const commitTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null)
  const commitNow = React.useCallback(() => {
    if (commitTimer.current) clearTimeout(commitTimer.current)
    commitTimer.current = null
    if (!commitTo.current || !dirty.current) return
    dirty.current = false
    commitTo.current(latest.current)
  }, [])
  const scheduleCommit = React.useCallback((wait: number) => {
    if (!commitTo.current || !dirty.current) return
    if (commitTimer.current) clearTimeout(commitTimer.current)
    commitTimer.current = setTimeout(commitNow, wait)
  }, [commitNow])
  useSaveOnLeave(commitNow)

  const emit = React.useCallback(
    (next: SheetContent) => {
      if (!onChange) return
      dirty.current = true
      emitted.current = next
      onChange(next)
      scheduleCommit(COMMIT_PAUSE_MS)
    },
    [onChange, scheduleCommit],
  )
  const change = React.useCallback(
    (next: SheetContent) => {
      if (!onChange || next === latest.current) return
      undoStack.current = [...undoStack.current.slice(-(UNDO_LIMIT - 1)), latest.current]
      redoStack.current = []
      emit(next)
    },
    [onChange, emit],
  )
  const undo = React.useCallback(() => {
    const previous = undoStack.current.pop()
    if (!previous) return
    redoStack.current.push(latest.current)
    emit(previous)
  }, [emit])
  const redo = React.useCallback(() => {
    const next = redoStack.current.pop()
    if (!next) return
    undoStack.current.push(latest.current)
    emit(next)
  }, [emit])


  // The column a row of typing began in (Tab), for Enter to come back to
  const rowStart = React.useRef<number | null>(null)
  const select = React.useCallback((at: CellAddress, extend = false) => {
    rowStart.current = null
    const clamped = { row: Math.max(0, at.row), col: Math.max(0, at.col) }
    setFocus(clamped)
    if (!extend) setAnchor(clamped)
  }, [])
  const selectNext = (key: 'Tab' | 'Enter', back: boolean) => {
    const next = nextTypingCell(focus, key, back, rowStart.current)
    select(next.cell)
    rowStart.current = next.rowStart
  }

  // Somebody points at cells from outside (a comment on them): their tab, and they are selected, which scrolls to them
  useShowPart(rootRef, ({ range, sheet: tab }) => {
    const index = tab ? content.sheets.findIndex((s) => s.name === tab) : activeIndex
    const cells = range ? parseRangeKey(range) : undefined
    if (index < 0 || (index === activeIndex && !cells)) return
    if (editing) commitEdit()
    setSheetIndex(index)
    setAnchor(cells?.end ?? { row: 0, col: 0 })
    setFocus(cells?.start ?? { row: 0, col: 0 })
  })

  const startEdit = (text: string | undefined, where: Editing['in'] = 'cell') => {
    if (readOnly) return
    setEditing({ text: text ?? cellInputText(sheet.cells[cellKey(focus.row, focus.col)]), in: where })
  }

  const commitEdit = (move?: { key: 'Tab' | 'Enter'; back: boolean }) => {
    if (!editing) return
    const key = cellKey(focus.row, focus.col)
    const previous = sheet.cells[key]
    if (!editing.untouched && editing.text !== cellInputText(previous)) change(setCell(content, activeIndex, key, cellFromTyping(editing.text, previous)))
    setEditing(null)
    if (move) selectNext(move.key, move.back)
    gridRef.current?.focus({ preventScroll: true })
  }

  const cancelEdit = () => {
    setEditing(null)
    gridRef.current?.focus({ preventScroll: true })
  }

  // Keep the focused cell in view (below the header and frozen rows).
  React.useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (focus.row >= frozenRows) {
      const y = HEADER_HEIGHT + focus.row * SHEET_ROW_HEIGHT
      const visibleTop = el.scrollTop + HEADER_HEIGHT + frozenRows * SHEET_ROW_HEIGHT
      if (y < visibleTop) el.scrollTop = y - HEADER_HEIGHT - frozenRows * SHEET_ROW_HEIGHT
      else if (y + SHEET_ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = y + SHEET_ROW_HEIGHT - el.clientHeight
    }
    const left = colLefts[focus.col]!
    const right = colLefts[focus.col + 1]!
    if (left - ROW_HEADER_WIDTH < el.scrollLeft) el.scrollLeft = left - ROW_HEADER_WIDTH
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth
  }, [focus, frozenRows, colLefts])

  // ── Keyboard and clipboard ────────────────────────────────────────────────

  const onGridKeyDown = (e: React.KeyboardEvent) => {
    if (editing) return
    const mod = e.metaKey || e.ctrlKey
    const move = (dRow: number, dCol: number) => {
      e.preventDefault()
      select({ row: focus.row + dRow, col: focus.col + dCol }, e.shiftKey)
    }
    switch (e.key) {
      case 'ArrowUp':
        return move(mod ? -focus.row : -1, 0)
      case 'ArrowDown':
        return move(mod ? Math.max(extent.rows - 1 - focus.row, 1) : 1, 0)
      case 'ArrowLeft':
        return move(0, mod ? -focus.col : -1)
      case 'ArrowRight':
        return move(0, 1)
      case 'PageDown':
        return move(Math.floor(height / SHEET_ROW_HEIGHT) - 2, 0)
      case 'PageUp':
        return move(-(Math.floor(height / SHEET_ROW_HEIGHT) - 2), 0)
      case 'Home':
        e.preventDefault()
        return select({ row: mod ? 0 : focus.row, col: 0 })
      case 'Tab':
        e.preventDefault()
        return selectNext('Tab', e.shiftKey)
      case 'Enter':
        e.preventDefault()
        if (readOnly) return selectNext('Enter', e.shiftKey)
        return startEdit(undefined)
      case 'F2':
        e.preventDefault()
        return startEdit(undefined)
      case 'Delete':
      case 'Backspace':
        if (readOnly) return
        e.preventDefault()
        return change(clearRange(content, activeIndex, selection))
    }
    if (mod && !readOnly && ((latinOf(e) === 'z' && e.shiftKey) || (latinOf(e) === 'y' && !e.shiftKey))) {
      e.preventDefault()
      return redo()
    }
    if (mod && !readOnly && latinOf(e) === 'z') {
      e.preventDefault()
      return undo()
    }
    if (mod && latinOf(e) === 'd' && !readOnly) {
      e.preventDefault()
      return change(fillDown(content, activeIndex, selection))
    }
    if (mod && latinOf(e) === 'a') {
      e.preventDefault()
      setAnchor({ row: 0, col: 0 })
      setFocus({ row: extent.rows - 1, col: extent.cols - 1 })
      return
    }
    if (readOnly) return
    // An input method (Chinese, Japanese …) begins here: the cell is open before its first letters arrive in it
    if (e.nativeEvent.isComposing || e.keyCode === 229) return flushSync(() => setEditing({ text: '', in: 'cell', untouched: true }))
    if (typesText(e)) {
      e.preventDefault()
      startEdit(e.key)
    }
  }

  const copy = (e: React.ClipboardEvent, isCut: boolean) => {
    e.preventDefault()
    const text = rangeToTsv(content, activeIndex, selection, computed)
    lastCopied = { range: copyRange(content, activeIndex, selection, text, isCut), grid: self.current }
    e.clipboardData.setData('text/plain', text)
  }

  const onCopy = (e: React.ClipboardEvent) => {
    if (!editing) copy(e, false)
  }

  const onCut = (e: React.ClipboardEvent) => {
    if (editing || readOnly) return
    copy(e, true)
    change(clearRange(content, activeIndex, selection))
  }

  const onPaste = (e: React.ClipboardEvent) => {
    if (editing || readOnly) return
    const text = e.clipboardData.getData('text/plain')
    if (!text) return
    e.preventDefault()
    // the text alone would make a number of `007`, and a plain number of a formula and of an amount
    const own = lastCopied && inLines(lastCopied.range.text) === inLines(text) ? lastCopied : null
    // in another sheet the cells did not move: they are new there
    const range = own && { ...own.range, cutFrom: own.grid === self.current ? own.range.cutFrom : null }
    const result = range ? pasteRange(content, activeIndex, selection.start, range) : pasteTsv(content, activeIndex, selection.start, text)
    // what was cut has moved with this, and the next time it is a copy of the cells in their new place
    if (range?.cutFrom != null) lastCopied = { range: copyRange(result.content, activeIndex, result.range, range.text), grid: self.current }
    change(result.content)
    setAnchor(result.range.start)
    setFocus(result.range.end)
  }

  const onBlurWithin = (e: React.FocusEvent) => {
    if (rootRef.current && e.relatedTarget instanceof Node && rootRef.current.contains(e.relatedTarget)) return
    scheduleCommit(COMMIT_DEBOUNCE_MS)
  }

  // ── Mouse ─────────────────────────────────────────────────────────────────

  React.useEffect(() => {
    const up = () => {
      dragging.current = false
    }
    window.addEventListener('mouseup', up)
    return () => window.removeEventListener('mouseup', up)
  }, [])

  /** The cell under a mouse event on the grid (rows draw cells with data-row/data-col). */
  const cellAt = (e: React.MouseEvent): CellAddress | null => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-col]')
    if (!el?.dataset.col || !el.dataset.row) return null
    return { row: Number(el.dataset.row), col: Number(el.dataset.col) }
  }

  const onGridMouseDown = (e: React.MouseEvent) => {
    const at = cellAt(e)
    if (!at || e.button !== 0) return
    if (editing) commitEdit()
    e.preventDefault()
    gridRef.current?.focus({ preventScroll: true })
    select(at, e.shiftKey)
    dragging.current = true
  }

  const onGridMouseOver = (e: React.MouseEvent) => {
    if (!dragging.current) return
    const at = cellAt(e)
    if (at && (at.row !== focus.row || at.col !== focus.col)) setFocus(at)
  }

  const onGridDoubleClick = (e: React.MouseEvent) => {
    if (cellAt(e)) startEdit(undefined)
  }

  const selectColumn = (col: number) => {
    if (editing) commitEdit()
    setAnchor({ row: frozenRows, col })
    setFocus({ row: Math.max(extent.rows - 1, frozenRows), col })
    gridRef.current?.focus({ preventScroll: true })
  }

  // ── Toolbar actions ───────────────────────────────────────────────────────

  const activeCell = sheet.cells[cellKey(focus.row, focus.col)]
  const activeFormat: SheetFormat = activeCell?.fmt ?? 'general'
  const activeCurrency = activeCell?.cur ?? DEFAULT_CURRENCY
  // The ones to pick from, and the cell's own when it is another
  const currencies = [...new Set<string>([...COMMON_CURRENCIES, activeCurrency])]
  const sort = (direction: 'asc' | 'desc') => change(sortByColumn(content, activeIndex, focus.col, direction, computed))
  const onAddSheet = () => {
    const next = addSheet(content)
    change(next.content)
    setSheetIndex(next.index)
    select({ row: 0, col: 0 })
  }

  // ── Rows in view ──────────────────────────────────────────────────────────

  const bodyHeight = height - HEADER_HEIGHT - frozenRows * SHEET_ROW_HEIGHT
  const first = Math.max(frozenRows, Math.floor(scrollTop / SHEET_ROW_HEIGHT) + frozenRows - OVERSCAN)
  const last = Math.min(rowCount - 1, Math.ceil((scrollTop + bodyHeight) / SHEET_ROW_HEIGHT) + frozenRows + OVERSCAN)

  /** A row, absolutely placed: body rows in the grid, frozen rows inside the sticky frozen block. */
  const renderRow = (row: number, frozen: boolean) => {
    const inSelection = row >= selection.start.row && row <= selection.end.row
    return (
      <SheetRow
        key={row}
        row={row}
        top={frozen ? row * SHEET_ROW_HEIGHT : HEADER_HEIGHT + row * SHEET_ROW_HEIGHT}
        cells={sheet.cells}
        values={values}
        colCount={colCount}
        colLefts={colLefts}
        width={totalWidth}
        frozen={row < frozenRows}
        selStart={inSelection ? selection.start.col : -1}
        selEnd={inSelection ? selection.end.col : -1}
        focusCol={focus.row === row ? focus.col : -1}
        hideFocusText={focus.row === row && editing?.in === 'cell'}
        gridId={gridId}
        locale={locale}
        isFar={!frozen && (row < first || row > last)}
      />
    )
  }

  const isSearched = usePageSearch()
  const bodyRows: React.ReactNode[] = []
  for (let row = isSearched ? frozenRows : first; row <= (isSearched ? rowCount - 1 : last); row++) bodyRows.push(renderRow(row, false))

  const focusKey = cellKey(focus.row, focus.col)
  const editorStyle: React.CSSProperties | undefined =
    editing?.in === 'cell'
      ? {
          left: colLefts[focus.col],
          top: HEADER_HEIGHT + focus.row * SHEET_ROW_HEIGHT,
          width: Math.max(colWidth(focus.col), 160),
          height: SHEET_ROW_HEIGHT,
        }
      : undefined

  const onEditorKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      commitEdit({ key: 'Enter', back: e.shiftKey })
    } else if (e.key === 'Tab') {
      e.preventDefault()
      commitEdit({ key: 'Tab', back: e.shiftKey })
    } else if (e.key === 'Escape') {
      e.preventDefault()
      cancelEdit()
    }
  }

  return (
    <div
      ref={rootRef}
      className={cn('flex flex-col overflow-hidden rounded-md border border-subtle bg-background', fill && 'h-full', className)}
      onBlur={onBlurWithin}
      data-sheet-grid=""
      data-sheet-tab={sheet.name}
      data-sheet-range={rangeKey(selection)}
    >
      {/* In a narrow panel the tools take a line of their own: the formula bar keeps room to type in */}
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-1 border-b border-subtle px-2 py-1">
        <div className="flex min-w-52 flex-1 items-center gap-1">
          <span className="w-14 shrink-0 font-mono text-[0.75rem] text-secondary" aria-label={t('sheet.activeCell')} data-sheet-active-cell="">
            {rangeKey(selection)}
          </span>
          <span aria-hidden className="text-tertiary italic">
            fx
          </span>
          <input
            aria-label={t('sheet.formulaBar')}
            data-sheet-formula-bar=""
            className="h-7 min-w-0 flex-1 rounded-sm border border-[color:var(--border-control)] bg-transparent px-2 font-mono text-[0.75rem] focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus"
            value={editing ? editing.text : cellInputText(activeCell)}
            readOnly={readOnly}
            onFocus={() => {
              if (!editing && !readOnly) setEditing({ text: cellInputText(activeCell), in: 'bar' })
            }}
            onChange={(e) => setEditing({ text: e.target.value, in: 'bar' })}
            enterKeyHint="done"
            onKeyDown={onEditorKeyDown}
          />
        </div>
        <div className="flex min-w-0 items-center gap-1">
          {!readOnly && (
            <>
              <select
                aria-label={t('sheet.numberFormat')}
                className="h-7 rounded-sm border border-[color:var(--border-control)] bg-transparent px-1 text-[0.75rem]"
                value={activeFormat === 'currency' ? activeCurrency : activeFormat}
                onChange={(e) => {
                  const isCurrency = currencies.includes(e.target.value)
                  change(isCurrency ? setRangeFormat(content, activeIndex, selection, 'currency', e.target.value) : setRangeFormat(content, activeIndex, selection, e.target.value as SheetFormat))
                }}
              >
                {SHEET_FORMATS.map((fmt) => fmt === 'currency'
                  ? currencies.map((code) => (
                      <option key={code} value={code}>
                        {t('sheet.format.currency', { currency: currencyPrefix(code).trim() })}
                      </option>
                    ))
                  : (
                      <option key={fmt} value={fmt}>
                        {t(`sheet.format.${fmt}`)}
                      </option>
                    ))}
              </select>
              <TurnIconButton aria-label={t('sheet.sortAscending')} tooltip icon={<ArrowDownAZ />} onClick={() => sort('asc')} />
              <TurnIconButton aria-label={t('sheet.sortDescending')} tooltip icon={<ArrowDownZA />} onClick={() => sort('desc')} />
              <TurnIconButton aria-label={t('sheet.fillDown')} tooltip icon={<ArrowDownToLine />} onClick={() => change(fillDown(content, activeIndex, selection))} />
            </>
          )}
          {onExportCsv && <TurnIconButton aria-label={t('sheet.exportCsv')} tooltip icon={<FileText />} onClick={() => onExportCsv(activeIndex)} />}
          {onExportXlsx && <TurnIconButton aria-label={t('sheet.exportXlsx')} tooltip icon={<FileSpreadsheet />} onClick={onExportXlsx} />}
        </div>
      </div>

      <div
        ref={scrollRef}
        className={cn('relative overflow-auto', fill && 'min-h-0 flex-1')}
        style={fill ? undefined : { height }}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        <div
          ref={gridRef}
          role="grid"
          aria-label={label}
          aria-readonly={readOnly}
          aria-rowcount={rowCount + 1}
          aria-colcount={colCount + 1}
          aria-multiselectable
          aria-activedescendant={`${gridId}-${focusKey}`}
          tabIndex={0}
          className="relative outline-none"
          style={{ width: totalWidth, height: HEADER_HEIGHT + rowCount * SHEET_ROW_HEIGHT }}
          onKeyDown={onGridKeyDown}
          onMouseDown={onGridMouseDown}
          onMouseOver={onGridMouseOver}
          onDoubleClick={onGridDoubleClick}
          onCopy={onCopy}
          onCut={onCut}
          onPaste={onPaste}
        >
          <div role="row" aria-rowindex={1} className="sticky top-0 z-[3] flex" style={{ height: HEADER_HEIGHT, width: totalWidth }}>
            <div className="sticky left-0 z-[1] border-b border-r border-subtle bg-sunken" style={{ width: ROW_HEADER_WIDTH }} />
            {Array.from({ length: colCount }, (_, col) => (
              <div
                key={col}
                role="columnheader"
                aria-colindex={col + 2}
                className={cn(
                  'flex-none cursor-pointer select-none border-b border-r border-subtle bg-sunken text-center text-[0.6875rem] leading-[1.5625rem] text-tertiary hover:text-foreground',
                  col >= selection.start.col && col <= selection.end.col && 'text-foreground font-medium',
                )}
                style={{ width: colWidth(col) }}
                onMouseDown={(e) => {
                  e.preventDefault()
                  selectColumn(col)
                }}
              >
                {columnLetter(col)}
              </div>
            ))}
          </div>
          {frozenRows > 0 && (
            <div data-sheet-frozen="" className="sticky z-[2] bg-background" style={{ top: HEADER_HEIGHT, height: frozenRows * SHEET_ROW_HEIGHT, width: totalWidth }}>
              {Array.from({ length: frozenRows }, (_, row) => renderRow(row, true))}
            </div>
          )}
          {bodyRows}
          {editing?.in === 'cell' && (
            <input
              spellCheck={false}
              autoFocus
              aria-label={t('sheet.editCell', { cell: focusKey })}
              data-sheet-cell-editor=""
              className="absolute z-[4] rounded-none border-2 border-focus bg-background px-1 font-mono text-[0.8125rem] outline-none"
              style={editorStyle}
              value={editing.text}
              onChange={(e) => setEditing({ text: e.target.value, in: 'cell' })}
              enterKeyHint="done"
              onKeyDown={onEditorKeyDown}
              onBlur={() => commitEdit()}
            />
          )}
          {!editing && (
            <div
              aria-hidden
              className="pointer-events-none absolute z-[1] inset-ring-2 inset-ring-focus"
              style={{ left: colLefts[focus.col], top: HEADER_HEIGHT + focus.row * SHEET_ROW_HEIGHT, width: colWidth(focus.col) + 1, height: SHEET_ROW_HEIGHT + 1 }}
            />
          )}
        </div>
      </div>

      <div role="tablist" aria-label={t('sheet.sheets')} data-part-nav className="flex h-8 shrink-0 items-center gap-0.5 border-t border-subtle bg-sunken px-1">
        {content.sheets.map((s, i) => (
          <button
            key={s.name}
            type="button"
            role="tab"
            aria-selected={i === activeIndex}
            className={cn(
              'h-6 rounded-sm px-2.5 text-[0.75rem] text-secondary hover:bg-fill-hover',
              i === activeIndex && 'bg-background text-foreground shadow-minimal',
            )}
            onClick={() => {
              if (editing) commitEdit()
              setSheetIndex(i)
              select({ row: 0, col: 0 })
            }}
          >
            {s.name}
          </button>
        ))}
        {!readOnly && <TurnIconButton aria-label={t('sheet.addSheet')} tooltip icon={<Plus />} onClick={onAddSheet} />}
      </div>
    </div>
  )
}
