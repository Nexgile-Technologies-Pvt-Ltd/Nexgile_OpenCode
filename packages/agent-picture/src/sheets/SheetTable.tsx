/**
 * The numbers of a sheet as a table: sorted and filtered by whoever looks at it, and changed cell by cell. It is a grid, so the arrow keys go from cell to cell, a screen
 * reader says where one is, and of ten thousand lines only those in sight are in the page, until somebody prints it or searches it with the browser.
 */
import { type Cell, type ColumnSummary, isAmountColumn, isFiltered, isOfTime, linesOf, type SheetColumn, type SheetData, type SheetView, summaryOf, viewOf } from '@nexgile/agent-spec/sheets'
import { type KeyboardEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { cellText } from '@nexgile/ui/figures'
import { usePageSearch } from '@nexgile/ui/page-search'
import { BUTTON, FIELD, LINK, Sign, useBeforePaint } from './parts.tsx'
import { headed, nameOf, type SheetSentence, type SheetWords } from './words.ts'

/** Up to here all lines are in the page, and long words have several lines. */
const WHOLE = 100
/** As high as a line is when there are more. */
const LINE = 33
const AROUND = 12
/** The values of a column that somebody can choose from. */
const MOST_VALUES = 30

export interface SheetTableProps {
  title: string
  data: SheetData
  view: SheetView
  onView(view: SheetView): void
  words: SheetWords
  /** Null: nobody can change it here. */
  onCell: ((line: number, column: number, is: string) => SheetSentence | null) | null
  /** So much of the window it may take, as a class. */
  room: string
  /** Up to here the lines are seen at once, and nobody searches in them. */
  few: number
  say(sentence: string): void
}

export function SheetTable({ title, data, view, onView, words, onCell, room, few, say }: SheetTableProps) {
  const id = useId()
  const { rows, byHand } = useMemo(() => linesOf(data), [data])
  const lines = useMemo(() => viewOf(data, view), [data, view])
  const sums = useMemo(() => (isFiltered(view) ? summaryOf(data, lines) : []), [data, lines, view])
  const box = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<{ line: number; column: number }>({ line: 0, column: 0 })
  const [isNear, setNear] = useState(false)
  const [edited, setEdited] = useState<{ line: number; column: number; text: string; why: SheetSentence | null } | null>(null)
  const isPrinted = usePrinting()
  const isSearched = usePageSearch()
  const isWhole = lines.length <= WHOLE || isPrinted || isSearched
  const [from, to] = useSight(box, lines.length, isWhole)
  const at = { line: Math.min(active.line, Math.max(lines.length - 1, 0)), column: Math.min(active.column, data.columns.length - 1) }
  const cellAt = (line: number, column: number): Cell => rows[lines[line]!]?.[column] ?? null

  /** The cell that gets the focus as soon as its line is in the page. */
  const wanted = useRef<string | null>(null)
  const reach = useCallback((): void => {
    const cell = wanted.current === null ? null : box.current?.querySelector<HTMLElement>(`[data-cell="${wanted.current}"]`)
    if (!cell) return
    wanted.current = null
    cell.focus({ preventScroll: !isWhole })
  }, [isWhole])
  useBeforePaint(reach)
  const focus = useCallback((line: number, column: number): void => {
    wanted.current = `${line}:${column}`
    setActive({ line, column })
    const around = box.current
    if (around && !isWhole) {
      // the line may not be in the page yet
      const [top, head] = [line * LINE, LINE]
      if (top < around.scrollTop) around.scrollTop = top
      else if (top + LINE + head > around.scrollTop + around.clientHeight) around.scrollTop = top + LINE + head - around.clientHeight
    }
    // the same cell once more changes nothing that would be drawn
    requestAnimationFrame(reach)
  }, [isWhole])

  const begin = (line: number, column: number): void => { if (onCell) setEdited({ line, column, text: typedForm(cellAt(line, column), data.columns[column]!, words), why: null }) }
  /** False: it cannot stand there, and the field stays. */
  const end = (isTaken: boolean): boolean => {
    if (!edited) return true
    if (isTaken && onCell) {
      const why = onCell(lines[edited.line]!, edited.column, edited.text)
      if (why) { setEdited({ ...edited, why }); return false }
    }
    setEdited(null)
    focus(edited.line, edited.column)
    return true
  }
  const press = (event: KeyboardEvent<HTMLElement>): void => {
    if (edited || event.altKey || event.metaKey || !(event.target as HTMLElement).dataset.cell) return
    const last = { line: lines.length - 1, column: data.columns.length - 1 }
    const page = Math.max(1, Math.floor((box.current?.clientHeight ?? 400) / LINE) - 2)
    const to: [number, number] | undefined = event.ctrlKey
      ? ({ Home: [0, 0], End: [last.line, last.column] } as Record<string, [number, number]>)[event.key]
      : ({ ArrowDown: [at.line + 1, at.column], ArrowUp: [at.line - 1, at.column], ArrowRight: [at.line, at.column + 1], ArrowLeft: [at.line, at.column - 1], Home: [at.line, 0], End: [at.line, last.column], PageDown: [at.line + page, at.column], PageUp: [at.line - page, at.column] } as Record<string, [number, number]>)[event.key]
    if (to) { event.preventDefault(); return focus(Math.max(0, Math.min(last.line, to[0])), Math.max(0, Math.min(last.column, to[1]))) }
    if (onCell && !event.ctrlKey && (event.key === 'Enter' || event.key === 'F2')) { event.preventDefault(); begin(at.line, at.column) }
  }
  const sort = (title: string): void => {
    const now = view.sort?.column === title ? view.sort : null
    // up, down, and as it came
    onView({ ...view, sort: now === null ? { column: title } : now.down ? undefined : { column: title, down: true } })
  }
  const shown = isWhole ? lines : lines.slice(from, to)
  const start = isWhole ? 0 : from
  const isCut = (text: string): boolean => !isWhole && text.length > 40
  const now = lines.length > 0 ? cellAt(at.line, at.column) : null
  const text = lines.length > 0 ? cellText(now, data.columns[at.column]!, words) : ''
  const hand = lines.length > 0 ? byHand.get(`${lines[at.line]}:${at.column}`) : undefined
  return (
    <div className="flex min-w-0 flex-col gap-2" data-sheet-table={lines.length}>
      <Filters data={data} view={view} onView={onView} words={words} shown={lines.length} few={few} say={say} />
      {lines.length === 0 ? (
        <p className="rounded-md bg-sunken px-3 py-2 text-label text-secondary">{words.say('noLine')}</p>
      ) : (
        <div ref={box} className={`relative min-w-0 overflow-auto overscroll-contain rounded-md border border-border print:max-h-none print:overflow-visible ${room}`} onFocus={() => setNear(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setNear(false) }}>
          <table role="grid" aria-label={title} aria-rowcount={lines.length + 1} aria-colcount={data.columns.length} aria-readonly={onCell === null} onKeyDown={press} className="w-full border-separate border-spacing-0 text-label">
            <thead>
              <tr aria-rowindex={1}>
                {data.columns.map((column) => {
                  const way = view.sort?.column === column.title ? (view.sort.down ? 'down' : 'up') : null
                  return (
                    <th key={column.title} scope="col" aria-sort={way === null ? 'none' : way === 'up' ? 'ascending' : 'descending'} className="sticky top-0 z-[1] border-b border-border bg-sunken p-0 font-medium">
                      <button type="button" title={words.say('sort', { column: headed(column, words) })} data-more-inside="" onClick={() => sort(column.title)} className={`relative flex min-h-8 w-full cursor-pointer items-center px-3 py-1.5 whitespace-nowrap text-secondary hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] pointer-coarse:min-h-11 ${isAmountColumn(column) ? 'justify-end' : ''}`}>
                        <span dir="auto" className="max-w-60 truncate">{headed(column, words)}</span>
                        {/* in the space at the edge, so that the title of a column of numbers ends where its numbers end; a finger reads no `title`, so two small arrows say that the column can be sorted */}
                        {way === null ? (
                          <svg aria-hidden="true" viewBox="0 0 8 12" className={`absolute top-1/2 h-2.5 w-1.5 -translate-y-1/2 fill-current print:hidden ${isAmountColumn(column) ? 'start-1' : 'end-1'}`}><path d="M4 0 7.5 4.5h-7zM4 12 .5 7.5h7z" /></svg>
                        ) : (
                          <span aria-hidden="true" className={`absolute top-1/2 -translate-y-1/2 ${isAmountColumn(column) ? 'start-0.5' : 'end-0.5'}`}>{way === 'up' ? '↑' : '↓'}</span>
                        )}
                      </button>
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {start > 0 && <tr aria-hidden="true"><td colSpan={data.columns.length} className="p-0" style={{ height: start * LINE }} /></tr>}
              {shown.map((line, index) => {
                const place = start + index
                return (
                  <tr key={line} aria-rowindex={place + 2} className="hover:bg-fill-hover" style={isWhole ? undefined : { height: LINE }}>
                    {data.columns.map((column, one) => {
                      const cell = rows[line]![one]!
                      const written = cellText(cell, column, words)
                      const changed = byHand.get(`${line}:${one}`)
                      const isActive = place === at.line && one === at.column
                      if (edited && edited.line === place && edited.column === one) {
                        return (
                          <td key={column.title} role="gridcell" aria-colindex={one + 1} className="border-b border-border p-0.5">
                            <Editor column={column} edited={edited} onText={(text) => setEdited({ ...edited, text, why: null })} onEnd={end} words={words} id={`${id}-why`} />
                          </td>
                        )
                      }
                      return (
                        <td
                          key={column.title}
                          role="gridcell"
                          data-cell={`${place}:${one}`}
                          aria-colindex={one + 1}
                          tabIndex={isActive ? 0 : -1}
                          // a screen reader puts the focus there without a key or a pointer
                          onFocus={() => { if (!isActive) setActive({ line: place, column: one }) }}
                          onClick={() => setActive({ line: place, column: one })}
                          onDoubleClick={() => begin(place, one)}
                          className={`border-b border-border px-3 py-1.5 align-top focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${isAmountColumn(column) ? 'text-end whitespace-nowrap tabular-nums' : isOfTime(column) ? 'whitespace-nowrap' : 'text-start'} ${cell === null ? 'text-secondary' : ''} ${changed ? 'bg-accent-tint font-medium' : ''} ${isActive && isNear ? 'outline-1 -outline-offset-1 outline-[var(--border-control)]' : ''}`}
                        >
                          <div dir="auto" className={isWhole ? 'max-w-80 wrap-break-word' : 'max-w-80 truncate'}>{written}{changed && <span className="sr-only">, {words.say('byHand')}</span>}</div>
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
              {!isWhole && to < lines.length && <tr aria-hidden="true"><td colSpan={data.columns.length} className="p-0" style={{ height: (lines.length - to) * LINE }} /></tr>}
            </tbody>
          </table>
        </div>
      )}
      {sums.length > 0 && lines.length > 0 && <Sums sums={sums} words={words} data={data} />}
      {lines.length > 0 && (isNear || hand) && (onCell !== null || isCut(text) || hand) && !edited && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-md bg-sunken px-3 py-1.5 text-label-sm print:hidden" data-sheet-cell="">
          <p className="min-w-0 wrap-anywhere"><span className="text-secondary">{headed(data.columns[at.column]!, words)}:</span> <span dir="auto">{text}</span>{hand && <span className="text-secondary"> ({words.say('was', { was: cellText(hand.was, data.columns[at.column]!, words) })})</span>}</p>
          {onCell && (
            <span className="flex shrink-0 gap-3">
              {hand && <button type="button" onClick={() => onCell(lines[at.line]!, at.column, hand.was ?? '')} className={LINK}>{words.say('edit.back')}</button>}
              <button type="button" onClick={() => begin(at.line, at.column)} className={LINK} data-sheet-edit-cell="">{words.say('edit.cell')}</button>
            </span>
          )}
        </div>
      )}
    </div>
  )
}

/** A number as this person writes it, so that they change it and do not have to write it anew. */
function typedForm(cell: Cell, column: SheetColumn, words: SheetWords): string {
  return cell !== null && isAmountColumn(column) ? cell.replace('.', decimalOf(words.language)) : (cell ?? '')
}
const decimalOf = (language: string): string => new Intl.NumberFormat(language).formatToParts(1.5).find(({ type }) => type === 'decimal')!.value

function Editor({ column, edited, onText, onEnd, words, id }: { column: SheetColumn; edited: { text: string; why: SheetSentence | null }; onText(text: string): void; onEnd(isTaken: boolean): boolean; words: SheetWords; id: string }) {
  const field = useRef<HTMLInputElement>(null)
  const isOver = useRef(false)
  useEffect(() => { field.current?.focus(); field.current?.select() }, [])
  // the field also loses the focus when it goes away
  const end = (isTaken: boolean): void => { if (!isOver.current) isOver.current = onEnd(isTaken) }
  return (
    <div className="flex min-w-28 flex-col gap-1">
      <input
        ref={field}
        dir="auto"
        value={edited.text}
        aria-label={words.say('edit.changed', { column: headed(column, words) })}
        aria-invalid={edited.why !== null}
        aria-describedby={edited.why === null ? undefined : id}
        inputMode={isAmountColumn(column) ? 'decimal' : undefined}
        onChange={(event) => onText(event.target.value)}
        onBlur={() => end(true)}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') { event.preventDefault(); end(false) }
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); end(true) }
        }}
        className={`${FIELD} w-full ${isAmountColumn(column) ? 'text-end tabular-nums' : ''}`}
      />
      {edited.why !== null && <p id={id} role="alert" className="max-w-52 text-label-sm text-destructive">{words.say(edited.why)}</p>}
    </div>
  )
}

function Sums({ sums, words, data }: { sums: readonly ColumnSummary[]; words: SheetWords; data: SheetData }) {
  return (
    <dl className="flex min-w-0 flex-wrap gap-x-4 gap-y-1 text-label-sm" data-sheet-sums="">
      {sums.slice(0, 6).map((one) => {
        const column = data.columns.find(({ title }) => title === one.title)!
        return <div key={one.title} className="flex min-w-0 gap-1"><dt className="text-secondary">{'\u03a3'} {nameOf(one.title, words)}</dt><dd className="tabular-nums">{cellText(one.sum, column, words)}{column.unit === undefined ? '' : ` ${words.text(column.unit)}`}</dd></div>
      })}
    </dl>
  )
}

type ColumnFilterOf = { has?: string | undefined; from?: string | undefined; to?: string | undefined; is?: string[] | undefined }

/** Search in all columns, a filter for each, and how many lines are left. */
function Filters({ data, view, onView, words, shown, few, say }: Pick<SheetTableProps, 'data' | 'view' | 'onView' | 'words' | 'few' | 'say'> & { shown: number }) {
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const where = view.where ?? []
  const isOn = isFiltered(view)
  const count = isOn ? words.say('linesOf', { shown, all: data.rows.length }) : words.say('lines', { count: data.rows.length })
  const heard = useRef(count)
  useEffect(() => {
    if (heard.current === count) return
    // whoever types hears it once, and not after each letter
    const timer = setTimeout(() => { heard.current = count; say(count) }, 700)
    return () => clearTimeout(timer)
  }, [count])
  if (data.rows.length <= few && !isOn) return null
  const set = (column: string, change: ColumnFilterOf): void => {
    const { has, from, to, is }: ColumnFilterOf = { ...where.find((one) => one.column === column), ...change }
    const next = { ...(has && { has }), ...(from && { from }), ...(to && { to }), ...(is && is.length > 0 && { is }) }
    const rest = where.filter((one) => one.column !== column)
    const all = Object.keys(next).length === 0 ? rest : [...rest, { column, ...next }]
    const { where: _, ...others } = view
    onView({ ...others, ...(all.length > 0 && { where: all }) })
  }
  return (
    <div className="flex min-w-0 flex-col gap-2 print:hidden">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <input type="search" value={view.search ?? ''} maxLength={200} placeholder={words.say('search')} aria-label={words.say('search')} onChange={({ target }) => { const { search: _, ...others } = view; onView({ ...others, ...(target.value !== '' && { search: target.value }) }) }} className={`${FIELD} min-w-32 flex-1`} />
        <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)} className={BUTTON}><Sign name="filter" />{words.say('filter')}{where.length > 0 && <span className="tabular-nums">({where.length})</span>}</button>
        {isOn && <button type="button" onClick={() => { const { search: _, where: __, ...others } = view; onView(others) }} className={LINK}>{words.say('filter.clear')}</button>}
      </div>
      <div id={id} hidden={!isOpen} className="max-h-72 min-w-0 overflow-y-auto rounded-md border border-border p-3">
        {isOpen && data.columns.map((column) => <ColumnFilter key={column.title} data={data} column={column} now={where.find((one) => one.column === column.title)} onChange={(change) => set(column.title, change)} words={words} />)}
      </div>
      <p className="text-label-sm text-secondary" data-sheet-lines={shown}>{count}</p>
    </div>
  )
}

function ColumnFilter({ data, column, now, onChange, words }: { data: SheetData; column: SheetColumn; now: NonNullable<SheetView['where']>[number] | undefined; onChange(change: ColumnFilterOf): void; words: SheetWords }) {
  const id = useId()
  const at = data.columns.indexOf(column)
  const values = useMemo(() => {
    if (isAmountColumn(column)) return null
    const all = new Set<string>()
    for (const row of linesOf(data).rows) { all.add(row[at] ?? ''); if (all.size > MOST_VALUES) return null }
    return [...all].sort((a, b) => a.localeCompare(b, words.language))
  }, [data, at])
  const name = headed(column, words)
  const isRange = isAmountColumn(column) || isOfTime(column)
  return (
    <fieldset className="min-w-0 border-b border-border py-2 first:pt-0 last:border-b-0 last:pb-0">
      <legend className="float-start mb-1 w-full text-label-sm font-medium wrap-anywhere">{name}</legend>
      <div className="clear-both flex min-w-0 flex-wrap items-center gap-2 text-label-sm">
        {values && values.length > 1 && values.length <= MOST_VALUES && !isRange ? (
          values.map((value) => (
            <label key={value} className="flex min-h-6 min-w-0 items-center gap-1.5 pointer-coarse:min-h-11">
              <input type="checkbox" checked={now?.is?.includes(value) ?? false} onChange={({ target }) => onChange({ is: target.checked ? [...(now?.is ?? []), value] : (now?.is ?? []).filter((one) => one !== value) })} />
              <span dir="auto" className="min-w-0 wrap-anywhere">{cellText(value === '' ? null : value, column, words)}</span>
            </label>
          ))
        ) : isRange ? (
          <>
            {(['from', 'to'] as const).map((edge) => (
              <label key={edge} className="flex min-w-0 items-center gap-1.5" htmlFor={`${id}-${edge}`}>
                <span>{words.say(`filter.${edge}`)}</span>
                <input id={`${id}-${edge}`} aria-label={`${name}, ${words.say(`filter.${edge}`)}`} value={now?.[edge] ?? ''} maxLength={60} inputMode={isAmountColumn(column) ? 'decimal' : undefined} placeholder={isAmountColumn(column) ? undefined : data.rows[0]?.[at]?.slice(0, 10)} onChange={({ target }) => onChange({ [edge]: target.value })} className={`${FIELD} w-32`} />
              </label>
            ))}
          </>
        ) : (
          <label className="flex min-w-0 items-center gap-1.5" htmlFor={`${id}-has`}>
            <span>{words.say('filter.has')}</span>
            <input id={`${id}-has`} aria-label={`${name}, ${words.say('filter.has')}`} value={now?.has ?? ''} maxLength={200} onChange={({ target }) => onChange({ has: target.value })} className={`${FIELD} w-48`} />
          </label>
        )}
      </div>
    </fieldset>
  )
}

/** The lines that somebody sees, and a few around them. */
function useSight(box: React.RefObject<HTMLDivElement>, count: number, isWhole: boolean): [from: number, to: number] {
  const [sight, setSight] = useState<[number, number]>([0, 40])
  useBeforePaint(() => {
    const element = box.current
    if (!element || isWhole) return
    const look = (): void => {
      const from = Math.max(0, Math.floor(element.scrollTop / LINE) - AROUND)
      const to = Math.min(count, Math.ceil((element.scrollTop + element.clientHeight) / LINE) + AROUND)
      setSight(([a, b]) => (a === from && b === to ? [a, b] : [from, to]))
    }
    look()
    element.addEventListener('scroll', look, { passive: true })
    const seen = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(look)
    seen?.observe(element)
    return () => { element.removeEventListener('scroll', look); seen?.disconnect() }
  }, [count, isWhole])
  return [Math.min(sight[0], Math.max(0, count - 1)), Math.min(Math.max(sight[1], sight[0] + 1), count)]
}

/** On paper all lines stand. */
function usePrinting(): boolean {
  const [isPrinted, setPrinted] = useState(false)
  useEffect(() => {
    const [before, after] = [() => flushSync(() => setPrinted(true)), () => setPrinted(false)]
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => { window.removeEventListener('beforeprint', before); window.removeEventListener('afterprint', after) }
  }, [])
  return isPrinted
}
