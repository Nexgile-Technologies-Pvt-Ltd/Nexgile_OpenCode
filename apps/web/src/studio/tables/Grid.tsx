/**
 * A decision table as a grid that works like a spreadsheet (STU-9). `keys.ts` says what each key does.
 *
 * One cell is a text field, the one with the focus, so a letter, a paste or the input method of a language goes where it belongs. The others
 * are plain. Only the rows in sight are drawn, and a row is drawn again only when something in it is different, so that a table with
 * hundreds of rows scrolls and takes letters at once.
 *
 * Below the rows are an empty line, in which typing makes a new row, and the line for all other cases.
 */
import { forwardRef, memo, useCallback, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type FocusEvent, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, Split, TriangleAlert } from 'lucide-react'
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual'
import { isOfNumbers, writeSheet, writeSheetHtml, type BesideBasis, type DraftRow, type TableColumn, type TableDraft } from '@nexgile/agent-spec/tables'
import { useWhole } from '../../printing'
import { estimate, measurer, type Measure } from '../../specs/design-map/map-text'
import { eachRow, withRow } from '../../specs/views/model/grid-nav'
import { chosen, completed, isOpen, newRowOf, otherwiseRowOf, textAt } from './edits'
import { at, commandFor, edges, type Area, type Command, type Mode, type Place } from './keys'
import { columnWords } from './table-words'

export const ROW_HEIGHT = 36
const HEADER_HEIGHT = 72
/** So many rows stay in sight on a low screen. The page scrolls instead. */
const ROWS_IN_SIGHT = 5
const HEAD_WIDTH = 132
const PAPER_ROW = 'print:h-auto! print:grid-cols-(--paper-columns)!'
const [NARROWEST, NARROWEST_GROUP, WIDEST] = [186, 136, 320]
/** Rows that say how wide a column has to be. */
const LOOKED_AT = 100

/** What is wrong in a row: for each column, the note, and the name of the row. */
export type RowMarks = Partial<Record<number | 'id' | 'note', 'error' | 'warning'>>

export interface GridHandle {
  /** Hands over what is being typed. */
  flush(): void
  /** Gives the active cell the focus, as soon as it is drawn. */
  focus(): void
}

export interface GridProps {
  label: string
  /** The id of the text that says what the cell with the focus means. */
  describedBy: string
  columns: readonly TableColumn[]
  widths: readonly number[]
  draft: TableDraft
  /** By the id of the row, or "otherwise". */
  marks: ReadonlyMap<string, RowMarks>
  /** Rows that something is said about beside the table. */
  flagged: ReadonlySet<string>
  /** The row that decides what is tried. */
  decided: ReadonlySet<string>
  mayEdit: boolean
  /** Of a variant: what the basis says where this one says something else, by the id of the row, or "otherwise". */
  beside?: ReadonlyMap<string, BesideBasis>
  area: Area
  onArea(area: Area): void
  onWrite(place: Place, text: string): void
  /** Somebody began to write into the cell, or ended it. */
  onTyping(isTyping: boolean): void
  onPaste(text: string): void
  /** Somebody wants to change what a column is, or how a row is called. */
  onHead(head: { row: number } | { column: number }): void
  onCommand(command: Exclude<Command, { do: 'go' | 'break' | 'edit' | 'cancel' | 'leave' }>): void
  /** Tests: the size of the region before a browser measures it. */
  initialRect?: { width: number; height: number }
}

/** So wide that most of what stands in a column can be read. The last width is the one of the notes. */
export function widthsOf(columns: readonly TableColumn[], { rows }: TableDraft, beside?: ReadonlyMap<string, BesideBasis>): number[] {
  const wide = (texts: readonly string[], least = NARROWEST) => Math.round(Math.max(least, Math.min(WIDEST, 28 + 7.5 * Math.max(...texts.map((text) => text.length)))))
  const some = rows.slice(0, LOOKED_AT)
  // a cell of a variant says beside its own text what the basis has there
  const withBasis = (id: string, text: string, index: number) => { const basis = beside?.get(id)?.basis[index]; return basis == null ? text : `${text} basis: ${basis}` }
  return [
    // whether a group of fields is there at all is seldom asked, so its column takes no more room than its name needs
    ...columns.map(({ title, schema }, index) => wide([title, ...some.map(({ id, cells }) => withBasis(id, cells[index] ?? '', index))], schema.type === 'object' ? NARROWEST_GROUP : NARROWEST)),
    wide([' '.repeat(20), ...some.map(({ note }) => note)]),
  ]
}

/** In pixels: what a sheet has for a table, the letters of a cell, and the room on both sides of a word. */
const [SHEET, LETTERS, AROUND] = [690, 13, 10]
const [PAPER_NARROWEST, PAPER_WIDEST] = [44, 100]
/** Nothing longer makes a column wider. */
const LONGEST_WORD = 60
/**
 * On paper the columns share the width of the sheet, and a row is as high as its longest cell. Each column has room for its longest word, so that none is cut in two.
 * Where that is more than a sheet has, the columns with the longest words give way first. `measure` knows the letters of this browser: without our typeface they are wider.
 */
export function paperColumnsOf(widths: readonly number[], texts: ReadonlyArray<readonly string[]>, measure: Measure = estimate): string {
  const wide = (word: string) => measure(word.slice(0, LONGEST_WORD), { size: LETTERS, weight: 500 })
  const longest = texts.map((column) => Math.ceil(AROUND + Math.max(0, ...column.flatMap((text) => text.split(/[\s-]+/)).map(wide))))
  let most = PAPER_WIDEST
  const least = (one: number) => Math.max(PAPER_NARROWEST, Math.min(most, one))
  while (most > PAPER_NARROWEST && longest.reduce((sum, one) => sum + least(one), 0) > SHEET) most -= 1
  return longest.map((one, index) => `minmax(${least(one)}px, ${widths[index]}fr)`).join(' ')
}

const CELL = 'relative flex min-w-0 items-center overflow-hidden border-b border-e border-border px-2 print:px-1'
/** A line has no room to grow, so the cell that is being written lies over its neighbours. */
const TEXT = 'absolute start-0 top-0 z-[1] block w-full resize-none bg-background px-2 text-label-sm leading-5 text-foreground outline-none ring-2 ring-inset ring-accent aria-[invalid]:ring-destructive print:static print:px-0 print:whitespace-pre-wrap'

export const Grid = forwardRef<GridHandle, GridProps>(function Grid(props, handle) {
  const { t } = useTranslation()
  const { columns, widths, draft, marks, flagged, decided, mayEdit, beside, area, initialRect } = props
  const region = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const latest = useRef(props)
  latest.current = props

  const table = useMemo(() => ({ columns, draft }), [columns, draft])
  const { active } = area
  const [newRow, otherwiseRow] = [newRowOf(draft), otherwiseRowOf(draft)]
  const text = textAt(table, active)
  const chosenArea = edges(area)
  const isActiveOpen = mayEdit && isOpen(table, active)
  const activeId = active.row === otherwiseRow ? 'otherwise' : (draft.rows[active.row]?.id ?? '')
  const isActiveOwn = (beside?.get(activeId)?.basis[active.column] ?? null) !== null

  // --- Writing into the cell ---------------------------------------------------------------------------------------------------------------

  const [mode, setMode] = useState<Mode>('ready')
  /** The same as `mode`, for what happens before the next drawing. */
  const now = useRef<Mode>('ready')
  const setNow = useCallback((next: Mode) => {
    if ((now.current === 'ready') !== (next === 'ready')) latest.current.onTyping(next !== 'ready')
    now.current = next
    setMode(next)
  }, [])
  /** Ends the writing and hands the text over. */
  const finish = useCallback(() => {
    if (now.current === 'ready' || !field.current) return
    setNow('ready')
    const { area: place, onWrite } = latest.current
    onWrite(place.active, field.current.value)
  }, [setNow])
  const wantsFocus = useRef(false)
  const [turn, setTurn] = useState(0)
  useImperativeHandle(handle, () => ({
    flush: finish,
    focus: () => {
      wantsFocus.current = true
      setTurn((last) => last + 1)
    },
  }), [finish])

  const fit = (element: HTMLTextAreaElement) => {
    element.style.height = 'auto'
    element.style.height = `${Math.max(ROW_HEIGHT, element.scrollHeight)}px`
  }
  // The field shows the text of the cell, also after an undo, and is ready to be written over
  useLayoutEffect(() => {
    const element = field.current
    if (!element || now.current !== 'ready') return
    if (element.value !== text) element.value = text
    element.style.height = ''
    element.scrollTop = 0
    if (document.activeElement === element) element.select()
  }, [text, mode, active.row, active.column])
  useLayoutEffect(() => {
    if (!wantsFocus.current || !field.current) return
    wantsFocus.current = false
    field.current.focus({ preventScroll: true })
    if (now.current === 'ready') field.current.select()
    // the padding of the region keeps the cell clear of the head and of the names of the rows
    field.current.parentElement!.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [active.row, active.column, turn])

  const onInput = (event: FormEvent<HTMLTextAreaElement>) => {
    const element = event.currentTarget
    if (now.current === 'ready') setNow('typing')
    const { inputType = '', isComposing = false } = event.nativeEvent as InputEvent
    const column = columns[active.column]
    if (column && inputType.startsWith('insert') && !isComposing && element.selectionEnd === element.value.length) {
      const begun = element.value
      const whole = completed(column, begun)
      if (whole) {
        element.value = whole
        element.setSelectionRange(begun.length, whole.length)
      }
    }
    fit(element)
  }

  // --- The keyboard ------------------------------------------------------------------------------------------------------------------------

  const isLeaving = useRef(false)
  const size = { rows: otherwiseRow + 1, columns: columns.length + 1, page: Math.max(2, Math.floor(((region.current?.clientHeight ?? 0) - HEADER_HEIGHT) / ROW_HEIGHT)) }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // the input method of a language is choosing a word
    if (event.nativeEvent.isComposing || event.keyCode === 229 || event.target !== field.current) return
    const isOut = isLeaving.current && event.key === 'Tab'
    if (event.key !== 'Shift') isLeaving.current = false
    if (isOut) return
    const command = commandFor(event, now.current, area, size, mayEdit)
    if (!command) return
    event.preventDefault()
    run(command)
  }
  const run = (command: Command) => {
    const element = field.current!
    switch (command.do) {
      case 'go':
        finish()
        wantsFocus.current = true
        setTurn((last) => last + 1)
        return props.onArea(command.area)
      case 'edit':
        if (isActiveOpen) setNow('editing')
        fit(element)
        return element.setSelectionRange(element.value.length, element.value.length)
      case 'break':
        element.setRangeText('\n', element.selectionStart, element.selectionEnd, 'end')
        return fit(element)
      case 'cancel':
        element.value = text
        return setNow('ready')
      case 'leave':
        isLeaving.current = true
        return
      default:
        return props.onCommand(command)
    }
  }
  const onBlur = ({ relatedTarget }: FocusEvent<HTMLDivElement>) => {
    if (!region.current?.contains(relatedTarget)) finish()
  }

  // --- The mouse, and a finger ---------------------------------------------------------------------------------------------------------------

  const isTouch = useRef(false)
  const isDragging = useRef(false)
  const go = (next: Area) => {
    finish()
    wantsFocus.current = true
    setTurn((last) => last + 1)
    props.onArea(next)
  }
  const placeAt = (target: EventTarget): Place | null => {
    const [row, column] = ((target as Element).closest<HTMLElement>('[data-cell]')?.dataset.cell ?? '').split(':')
    return column === undefined ? null : { row: Number(row), column: Number(column) }
  }
  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    if (event.target === field.current) {
      if (now.current !== 'ready') return
      // the text stays chosen, so that a letter takes its place; a second tap of a finger opens it
      event.preventDefault()
      if (isTouch.current && document.activeElement === field.current) return run({ do: 'edit' })
      return go(event.shiftKey ? area : at(active.row, active.column))
    }
    const head = (event.target as Element).closest<HTMLElement>('[data-row-head]')
    if (head) {
      event.preventDefault()
      const row = Number(head.dataset.rowHead)
      return go({ active: { row: event.shiftKey ? active.row : row, column: 0 }, anchor: { row, column: columns.length }, begun: null })
    }
    const place = placeAt(event.target)
    if (!place) return
    event.preventDefault()
    isDragging.current = true
    go(event.shiftKey ? { active, anchor: place, begun: null } : at(place.row, place.column))
  }
  const onMouseMove = (event: MouseEvent<HTMLDivElement>) => {
    if (event.buttons !== 1) isDragging.current = false
    if (!isDragging.current) return
    const place = placeAt(event.target)
    if (place && (place.row !== area.anchor.row || place.column !== area.anchor.column)) props.onArea({ active, anchor: place, begun: null })
  }

  const onDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === field.current) return now.current === 'ready' ? run({ do: 'edit' }) : undefined
    if (!mayEdit) return
    const { rowHead, columnHead } = (event.target as Element).closest<HTMLElement>('[data-row-head], [data-column-head]')?.dataset ?? {}
    if (columnHead !== undefined) props.onHead({ column: Number(columnHead) })
    else if (rowHead !== undefined && Number(rowHead) < newRow) props.onHead({ row: Number(rowHead) })
  }

  // --- The clipboard -----------------------------------------------------------------------------------------------------------------------

  const onCopy = (event: ClipboardEvent<HTMLDivElement>) => {
    if (now.current !== 'ready' || event.target !== field.current) return
    event.preventDefault()
    const [rows, { left }] = [chosen(table, area), edges(area)]
    event.clipboardData.setData('text/plain', writeSheet(rows))
    event.clipboardData.setData('text/html', writeSheetHtml(rows, (column) => left + column < columns.length && isOfNumbers(columns[left + column]!.schema)))
    if (event.type === 'cut' && mayEdit) props.onCommand({ do: 'clear' })
  }
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (now.current !== 'ready' || event.target !== field.current) return
    event.preventDefault()
    if (mayEdit) props.onPaste(event.clipboardData.getData('text/plain'))
  }

  // --- Drawing -----------------------------------------------------------------------------------------------------------------------------

  const isWhole = useWhole()
  const virtualizer = useVirtualizer({
    count: size.rows,
    getScrollElement: () => region.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    // the row with the focus is drawn also when it is scrolled away
    rangeExtractor: useCallback((range: Range) => (isWhole ? eachRow(size.rows) : withRow(defaultRangeExtractor(range), active.row < size.rows ? active.row : null)), [active.row, isWhole, size.rows]),
    ...(initialRect && { initialRect }),
  })
  const template = useMemo(() => [HEAD_WIDTH, ...widths].map((width) => `${width}px`).join(' '), [widths])
  const paperColumns = useMemo(() => {
    const some = draft.rows.slice(0, LOOKED_AT)
    return paperColumnsOf([HEAD_WIDTH, ...widths], [
      // the number of a row stands before its name
      [t('studio.tables.column.row'), t('studio.tables.row.otherwise'), ...some.map(({ id }) => `${id}123`)],
      ...columns.map(({ kind, title, schema }, index) => [t(kind === 'input' ? 'studio.tables.column.when' : 'studio.tables.column.then'), title, columnWords(t, schema), draft.otherwise?.[index] ?? '', ...some.map(({ cells }) => cells[index] ?? '')]),
      [t('studio.tables.column.note'), ...some.map(({ note }) => note)],
    ], typeof document === 'undefined' ? estimate : measurer(getComputedStyle(document.body).fontFamily))
  }, [widths, columns, draft, t])
  const width = HEAD_WIDTH + widths.reduce((sum, one) => sum + one, 0)
  const nameOf = (row: number): string => (row === newRow ? t('studio.tables.row.new') : row === otherwiseRow ? t('studio.tables.row.otherwise') : t('studio.tables.row.number', { number: row + 1 }))
  const columnName = columns[active.column]?.title ?? t('studio.tables.column.note')
  const marksOfActive = marks.get(activeId)
  const isWrong = marksOfActive?.[active.column === columns.length ? 'note' : active.column] === 'error'

  const cell = (
    <textarea
      ref={field} rows={1} defaultValue={text} readOnly={!isActiveOpen} dir="auto" spellCheck={false} autoComplete="off" autoCapitalize="off" autoCorrect="off" wrap={mode === 'ready' ? 'off' : 'soft'}
      aria-label={t('studio.tables.grid.cell', { column: columnName, row: nameOf(active.row) })} aria-describedby={props.describedBy} aria-invalid={isWrong || undefined}
      onInput={onInput}
      className={`${TEXT} ${isActiveOwn && mode === 'ready' ? 'font-semibold' : ''} ${mode === 'ready' ? 'h-full cursor-cell overflow-hidden py-2 caret-transparent selection:bg-transparent selection:text-inherit' : 'max-h-48 overflow-y-auto py-2 shadow-elev-2'}`}
      data-active-cell={`${active.row}:${active.column}`} data-mode={mode} data-is-stored={mode === 'ready' ? '' : undefined}
    />
  )
  return (
    <div
      ref={region} role="grid" aria-label={props.label} aria-rowcount={size.rows + 1} aria-colcount={size.columns + 1} aria-readonly={!mayEdit} aria-multiselectable="true"
      onKeyDown={onKeyDown} onBlur={onBlur} onPointerDown={(event) => { isTouch.current = event.pointerType === 'touch' }} onMouseDown={onMouseDown} onMouseMove={onMouseMove}
      onDoubleClick={onDoubleClick}
      onCopy={onCopy} onCut={onCopy} onPaste={onPaste}
      className="min-h-0 min-w-0 flex-1 basis-0 select-none overflow-auto border-y border-border text-label-sm print:flex-none min-[50rem]:min-h-[var(--table-min-height)]"
      style={{ scrollPaddingTop: HEADER_HEIGHT, scrollPaddingInlineStart: HEAD_WIDTH, '--paper-columns': paperColumns, '--table-min-height': `${HEADER_HEIGHT + ROW_HEIGHT * Math.min(ROWS_IN_SIGHT, otherwiseRow + 1)}px` } as CSSProperties} data-table-grid={draft.rows.length}
    >
      <div className="print:w-auto!" style={{ width }}>
        <div role="rowgroup" className="sticky top-0 z-[var(--z-sticky)]">
          <div role="row" aria-rowindex={1} className={`grid bg-navigator ${PAPER_ROW}`} style={{ gridTemplateColumns: template, height: HEADER_HEIGHT }}>
            <div role="columnheader" className={`${CELL} sticky start-0 z-[2] bg-navigator font-medium text-secondary`}>{t('studio.tables.column.row')}</div>
            {columns.map((column, index) => (
              <div key={`${column.kind} ${column.name}`} role="columnheader" className={`${CELL} flex-col !items-start justify-center ${isFirstResult(columns, index) ? 'border-s-2 border-s-[color:var(--border-control)]' : ''}`} data-column={column.name} data-column-head={index}>
                <span dir="auto" className="line-clamp-2 max-w-full font-medium leading-[18px] wrap-anywhere" title={column.schema.description ? `${column.title} - ${column.schema.description}` : column.title}><span className="font-normal text-secondary">{t(column.kind === 'input' ? 'studio.tables.column.when' : 'studio.tables.column.then')}</span> {column.title}</span>
                <span className="max-w-full truncate text-[0.75rem] leading-5 text-secondary" title={columnWords(t, column.schema)}>{columnWords(t, column.schema)}</span>
              </div>
            ))}
            <div role="columnheader" className={`${CELL} font-medium text-secondary`}>{t('studio.tables.column.note')}</div>
          </div>
        </div>
        <div role="rowgroup" className="relative print:h-auto!" style={{ height: virtualizer.getTotalSize() }}>
          {virtualizer.getVirtualItems().map(({ index, start }) => {
            const isInArea = index >= chosenArea.top && index <= chosenArea.bottom
            const row = draft.rows[index]
            const key = row?.id ?? (index === newRow ? '' : 'otherwise')
            return (
              <Line
                key={index} index={index} start={start} template={template} columns={columns} row={row ?? null} otherwise={index === otherwiseRow ? draft.otherwise : null} kind={row ? 'row' : index === newRow ? 'new' : 'otherwise'}
                marks={marks.get(key)} isFlagged={flagged.has(key)} isDecided={decided.has(key)} mayEdit={mayEdit} beside={beside?.get(key)}
                from={isInArea ? chosenArea.left : -1} to={isInArea ? chosenArea.right : -1} activeColumn={index === active.row ? active.column : -1} field={index === active.row ? cell : null}
              />
            )
          })}
        </div>
      </div>
    </div>
  )
})

const isFirstResult = (columns: readonly TableColumn[], index: number): boolean => columns[index]?.kind === 'output' && columns[index - 1]?.kind !== 'output'

interface LineProps {
  index: number
  start: number
  template: string
  columns: readonly TableColumn[]
  row: DraftRow | null
  otherwise: readonly string[] | null
  kind: 'row' | 'new' | 'otherwise'
  marks: RowMarks | undefined
  isFlagged: boolean
  isDecided: boolean
  mayEdit: boolean
  beside: BesideBasis | undefined
  /** The chosen columns, or −1. */
  from: number
  to: number
  activeColumn: number
  field: ReactNode
}

const Line = memo(function Line({ index, start, template, columns, row, otherwise, kind, marks, isFlagged, isDecided, mayEdit, beside, from, to, activeColumn, field }: LineProps) {
  const { t } = useTranslation()
  const texts = row ? [...row.cells, row.note] : kind === 'otherwise' ? [...(otherwise ?? columns.map(() => '')), ''] : [...columns.map(() => ''), '']
  const hasMark = marks !== undefined || isFlagged
  const ground = isDecided ? 'bg-accent/15' : kind === 'otherwise' ? 'bg-navigator' : 'bg-background'
  return (
    <div role="row" aria-rowindex={index + 2} className={`absolute start-0 top-0 grid w-full ${ground} ${PAPER_ROW} ${kind === 'new' ? 'print:hidden' : ''}`} style={{ gridTemplateColumns: template, height: ROW_HEIGHT, transform: `translateY(${start}px)`, zIndex: field ? 1 : undefined }} data-table-row={row?.id ?? kind} data-decides={isDecided ? '' : undefined}>
      <div role="rowheader" className={`${CELL} sticky start-0 z-[2] gap-1.5 ${isDecided ? 'bg-accent-solid text-on-accent' : 'bg-navigator'}`} data-row-head={index}>
        {row ? (
          <>
            <span className="shrink-0 tabular-nums font-medium">{index + 1}</span>
            <span className={`min-w-0 flex-1 truncate ${isDecided ? '' : 'text-secondary'}`} title={row.id}>{row.id}</span>
          </>
        ) : <span className={`min-w-0 flex-1 truncate ${kind === 'new' ? 'text-secondary' : 'font-medium'}`}>{kind === 'otherwise' ? t('studio.tables.row.otherwise') : mayEdit ? t('studio.tables.row.new') : ''}</span>}
        {beside?.isOwn && <Split role="img" aria-label={t('studio.tables.variants.onlyHere')} className={`size-3.5 shrink-0 ${isDecided ? '' : 'text-info'}`} data-row-own="" />}
        {hasMark && <TriangleAlert role="img" aria-label={t('studio.tables.row.hasFinding')} className={`size-3.5 shrink-0 ${isDecided ? '' : marks && Object.values(marks).includes('error') ? 'text-destructive' : 'text-info'}`} data-row-mark="" />}
      </div>
      {texts.map((text, column) => {
        const input = columns[column]?.kind === 'input'
        const mark = marks?.[column === columns.length ? 'note' : column]
        const isClosed = kind === 'otherwise' && columns[column]?.kind !== 'output'
        const [basis, was] = [beside?.basis[column] ?? null, beside?.was[column] ?? null]
        const isOwn = basis !== null || (beside?.isOwn === true && column < columns.length)
        return (
          <div
            key={column} role="gridcell" aria-colindex={column + 2} aria-selected={column >= from && column <= to} aria-readonly={!mayEdit || isClosed || undefined}
            className={`${CELL} ${isFirstResult(columns, column) ? 'border-s-2 border-s-[color:var(--border-control)]' : ''} ${column === activeColumn ? '!overflow-visible' : ''} ${column >= from && column <= to ? 'bg-accent-tint' : mark === 'error' ? 'bg-destructive/10 forced-colors:outline-2 forced-colors:-outline-offset-4 forced-colors:outline-dashed' : mark === 'warning' ? 'bg-info/10 forced-colors:outline-2 forced-colors:-outline-offset-4 forced-colors:outline-dotted' : ''}`}
            data-cell={`${index}:${column}`} data-cell-mark={mark}
          >
            <span dir="auto" aria-hidden={column === activeColumn && field !== null ? true : undefined} className={`min-w-0 truncate ${isOwn ? `rounded font-semibold ${column === activeColumn && field !== null ? '' : 'bg-info-tint px-1'} ${basis === null ? '' : 'max-w-[65%] shrink-0'}` : 'flex-1'} ${input && text === 'any' ? 'text-secondary' : ''} ${column === activeColumn && field !== null ? 'print:hidden' : ''}`}>
              {text === '' && input && kind === 'row' ? <span className="italic text-destructive">{t('studio.tables.grid.empty')}</span> : text}
            </span>
            {basis !== null && <span className="ms-1.5 min-w-0 flex-1 truncate text-secondary print:whitespace-normal" data-basis-cell="">{t('studio.tables.variants.basisCell', { value: basis.trim() === '' ? t('studio.tables.variants.nothing') : basis })}</span>}
            {was !== null && <Eye role="img" aria-label={t('studio.tables.variants.basisChanged')} className="ms-1 size-3.5 shrink-0 text-info" data-basis-changed="" />}
            {column === activeColumn && field}
          </div>
        )
      })}
    </div>
  )
})
