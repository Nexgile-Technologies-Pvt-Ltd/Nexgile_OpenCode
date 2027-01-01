/**
 * The runs that were found, as a table with the columns that somebody has chosen (SEE-2, #2195). A conversation or a case is one row with its sums, and opens in
 * its place. Where there is no room for columns, such as on a phone, the rows stand below each other. The roles say that it is a table all the same.
 */
import { type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode, useId, useLayoutEffect, useRef, useState } from 'react'
import type { CallInput } from '../../api/client.ts'
import { areaPath } from '../../state/address.ts'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { useOpened } from '../../state/use-opened.ts'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import { KnownPart } from '../../ui/Page.tsx'
import { type Arranged, type Column, type ColumnId, columnName, NARROWEST, nameOfColumn, type Row, type RowsBy, sortedBy, sortOf, WIDEST, widthsFor } from '../arranged.ts'
import { nameOfRun } from '../name.ts'
import type { Times } from '../times.ts'
import { nameOfRow, RunCell } from './RunCell.tsx'
import { Waits } from './Waits.tsx'

/** With less room than this, the rows stand below each other: in points of the screen. */
const COLUMNS_FROM = 640
/** So many runs of one row stand below it. The rest has a list of its own. */
const MOST_INNER = 100
/** What a press belongs to that is no press on the row. */
const OWN_PRESS = 'a, button, input, label, select, summary, [role="separator"]'

type RowsQuery = NonNullable<CallInput<'runs.rows'>['query']>

export interface RunTableProps {
  area: string
  arranged: Pick<Arranged, 'rows' | 'sort' | 'order'>
  columns: readonly Column[]
  rows: readonly Row[]
  times: Times
  /** The run that stands beside the list. */
  open: string | null
  compared: ReadonlySet<string>
  /** How often the runs of a row that is opened are asked for again. */
  every: number
  /** Asks for the runs of one row that the filter finds. */
  innerQuery(row: Row): RowsQuery
  /** The list of these runs alone. */
  innerPath(row: Row): string
  onCompared(run: string, isChosen: boolean): void
  onSort(next: Pick<Arranged, 'sort' | 'order'>): void
  onColumns(columns: readonly Column[]): void
  onOpen(run: string): void
  /** Above the names of the columns. */
  children?: ReactNode
}

/** How wide the box is now. */
function useRoom() {
  const box = useRef<HTMLDivElement>(null)
  const [room, setRoom] = useState(0)
  useLayoutEffect(() => {
    if (!box.current) return
    // without the lines around it
    const measure = (): void => setRoom(Math.floor(box.current?.clientWidth ?? 0))
    measure()
    const seen = new ResizeObserver(measure)
    seen.observe(box.current)
    return () => seen.disconnect()
  }, [])
  return { box, room }
}

export function RunTable(props: RunTableProps) {
  const texts = useTexts()
  const { t } = texts
  const { arranged, rows, onSort, onColumns } = props
  const { rows: by, sort, order } = arranged
  const { box, room } = useRoom()
  /** While somebody moves the edge of a column. */
  const [wide, setWide] = useState<{ id: ColumnId; width: number } | null>(null)
  /** The same, also before it is drawn: somebody lets go in the moment after the last move. */
  const last = useRef(wide)
  const widen = (now: typeof wide): void => {
    last.current = now
    setWide(now)
  }
  const columns = props.columns.map((column) => (column.id === wide?.id ? { ...column, width: wide.width } : column))
  const hasColumns = room >= COLUMNS_FROM
  const widths = widthsFor(columns, room)
  const whole = widths.reduce((sum, width) => sum + width, 0)
  const isWider = hasColumns && whole > room
  const isDone = (): void => {
    const { current } = last
    if (current === null) return
    onColumns(props.columns.map((column) => (column.id === current.id ? { ...column, width: current.width } : column)))
    widen(null)
  }
  const shared = { ...props, columns, hasColumns, isWider, others: new Set(columns.map(({ id }) => id)) }
  return (
    <div ref={box} className="rounded-lg border bg-paper">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-subtle px-4 py-2.5">
        {props.children}
        {!hasColumns && <OrderBy arranged={arranged} columns={columns} onSort={onSort} />}
      </div>
      <div className="overflow-x-auto rounded-b-lg" {...(isWider && { tabIndex: 0, role: 'group', 'aria-label': t('runs.rows.sideways') })}>
        <table role="table" aria-label={t(`runs.rows.${by}`)} style={hasColumns ? { width: Math.max(whole, room) } : undefined} className={`border-collapse text-label ${hasColumns ? 'table-fixed print:w-full!' : 'block w-full'}`}>
          {hasColumns && (
            <colgroup>
              {columns.map(({ id }, index) => (
                <col key={id} style={{ width: `${(widths[index]! / whole) * 100}%` }} />
              ))}
            </colgroup>
          )}
          <thead role="rowgroup" className={hasColumns ? '' : 'sr-only'}>
            <tr role="row" className="text-secondary">
              {columns.map(({ id }, index) => {
                const by = sortOf(id, arranged.rows)
                const isBy = by === sort
                const name = nameOfColumn(texts, id, arranged.rows)
                return (
                  <th
                    key={id} role="columnheader" scope="col" aria-label={name} aria-sort={by === null ? undefined : isBy ? (order === 'asc' ? 'ascending' : 'descending') : 'none'}
                    className={`relative border-0 px-2 py-2 text-start align-bottom font-normal first:ps-4 last:pe-4 ${isWider && index === 0 ? 'sticky start-0 z-[2] bg-(--surface-sunken) print:static' : ''}`}
                  >
                    {by === null || !hasColumns ? (
                      <span className="inline-block min-h-6 pt-0.5">{name}</span>
                    ) : (
                      <button type="button" onClick={() => onSort(sortedBy(arranged, by))} className={`min-h-6 max-w-full text-start underline-offset-2 hover:underline pointer-coarse:min-h-11 ${isBy ? 'font-semibold text-foreground' : ''}`}>
                        {name}
                        {isBy && <span aria-hidden className="text-[0.65em]">{order === 'asc' ? ' ▲' : ' ▼'}</span>}
                      </button>
                    )}
                    {hasColumns && <Edge name={name} width={widths[index]!} onWidth={(width) => widen({ id, width })} onDone={isDone} onUsual={() => onColumns(props.columns.map((column) => (column.id === id ? { ...column, width: null } : column)))} />}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody role="rowgroup" className={hasColumns ? '' : 'block divide-y divide-subtle'}>
            {rows.map((row) => (by === 'run' ? <OneRow key={row.id} {...shared} row={row} by="run" /> : <Together key={row.id} {...shared} row={row} />))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Where the columns have no names to press on. */
function OrderBy({ arranged, columns, onSort }: Pick<RunTableProps, 'arranged' | 'columns' | 'onSort'>) {
  const texts = useTexts()
  const { t } = texts
  const { rows, sort, order } = arranged
  const all = columns.flatMap(({ id }) => sortOf(id, rows) ?? [])
  const nameOf = (by: typeof sort): string => (by === 'at' ? nameOfColumn(texts, rows === 'run' ? 'begun' : 'last', rows) : columnName(texts, by))
  return (
    <div className="flex min-w-0 flex-1 basis-56 items-center gap-2">
      <select aria-label={t('runs.rows.by')} value={sort} onChange={({ target: { value } }) => onSort({ sort: value as typeof sort, order })} className={FIELD}>
        {[...new Set([sort, 'at' as const, ...all])].map((by) => (
          <option key={by} value={by}>
            {t('runs.rows.by.one', { name: nameOf(by) })}
          </option>
        ))}
      </select>
      <Button className="shrink-0" onClick={() => onSort({ sort, order: order === 'asc' ? 'desc' : 'asc' })}>
        {t(sort === 'at' ? (order === 'asc' ? 'runs.rows.oldest' : 'runs.rows.newest') : order === 'asc' ? 'runs.rows.smallest' : 'runs.rows.largest')}
      </Button>
    </div>
  )
}

interface SharedProps extends RunTableProps {
  hasColumns: boolean
  isWider: boolean
  others: ReadonlySet<ColumnId>
}

/** A conversation or a case, and below it its runs when somebody opens it. */
function Together(props: SharedProps & { row: Row }) {
  const { row } = props
  const [isOpen, setOpen] = useOpened(`in ${row.id}`, false)
  return (
    <>
      <OneRow {...props} by={props.arranged.rows} inner={{ isOpen, onOpen: setOpen }} />
      {isOpen && <Inner {...props} row={row} />}
    </>
  )
}

function Inner(props: SharedProps & { row: Row }) {
  const { t } = useTexts()
  const { area, columns, hasColumns, row, every, innerQuery, innerPath } = props
  const known = useAnswer('runs.rows', { params: { area }, query: { ...innerQuery(row), rows: 'run', sort: 'at', order: 'desc', limit: MOST_INNER } }, { every })
  const whole = (children: ReactNode) => (
    <tr role="row" className={hasColumns ? 'border-t border-subtle' : 'block'}>
      <td role="cell" colSpan={columns.length} className={`border-0 px-4 py-2 ${hasColumns ? '' : 'block'}`}>{children}</td>
    </tr>
  )
  if (!known.data) return whole(<KnownPart known={known} isSecond />)
  return (
    <>
      {known.data.rows.map((one) => (
        <OneRow key={one.id} {...props} row={one} by="run" isInner />
      ))}
      {known.data.next !== null && whole(
        <Link to={innerPath(row)} className="underline underline-offset-2">
          {t('runs.rows.all', { count: row.runs })}
        </Link>,
      )}
    </>
  )
}

interface OneRowProps extends SharedProps {
  row: Row
  by: RowsBy
  /** It stands below the row that it belongs to. */
  isInner?: boolean
  /** Its runs can stand below it. */
  inner?: { isOpen: boolean; onOpen(isOpen: boolean): void }
}

function OneRow({ row, by, isInner = false, inner, columns, hasColumns, isWider, others, times, open, onOpen, ...rest }: OneRowProps) {
  const texts = useTexts()
  const head = useId()
  const isBeside = open === row.run.id && !inner?.isOpen
  const press = ({ target }: MouseEvent): void => {
    // whoever marks a text to copy it does not want to see the run
    if ((target as Element).closest(OWN_PRESS) || getSelection()?.isCollapsed === false) return
    onOpen(row.run.id)
  }
  const isOpen = isBeside ? 'bg-paper bg-[image:linear-gradient(var(--accent-tint),var(--accent-tint))]' : ''
  return (
    <tr
      role="row" data-row={row.id} {...(!inner?.isOpen && { 'data-run': row.run.id })} onClick={press}
      className={`group/row cursor-pointer align-top ${isOpen || 'hover:bg-fill-hover'} ${hasColumns ? 'border-t border-subtle' : `relative block py-3 pe-4 ${isInner ? 'ps-10' : 'ps-4'}`}`}
    >
      {columns.map(({ id }, index) => {
        // what stands in the row above it already, where each column has a line of its own
        if (isInner && !hasColumns && (id === 'runs' || id === 'errors' || id === 'last')) return null
        const cell = <RunCell column={id} row={row} by={by} times={times} others={others} />
        if (index > 0) {
          return (
            <td key={id} role="cell" className={hasColumns ? 'border-0 px-2 py-2.5 break-words tabular-nums last:pe-4 [&_.whitespace-nowrap]:whitespace-normal' : 'flex flex-wrap gap-x-2 border-0 p-0 break-words tabular-nums'}>
              {!hasColumns && (
                <span aria-hidden className="text-secondary">
                  {nameOfColumn(texts, id, by)}:
                </span>
              )}
              <div className="min-w-0">{isInner && (id === 'runs' || id === 'errors') ? null : cell}</div>
            </td>
          )
        }
        const lead = <Lead {...rest} head={head} row={row} by={by} isInner={isInner} inner={inner} times={times} others={others} isBeside={isBeside} onOpen={onOpen} isName={id === 'name'}>{cell}</Lead>
        return (
          <th key={id} role="rowheader" scope="row" aria-labelledby={head} className={`border-0 text-start font-normal ${hasColumns ? `py-2.5 pe-2 break-words ${isInner ? 'ps-9' : 'ps-4'} ${isWider ? `sticky start-0 z-[1] print:static ${isOpen || 'bg-paper group-hover/row:bg-[image:linear-gradient(var(--fill-hover),var(--fill-hover))]'}` : ''}` : 'block p-0'}`}>
            {lead}
          </th>
        )
      })}
    </tr>
  )
}

interface LeadProps extends Pick<OneRowProps, 'area' | 'row' | 'by' | 'isInner' | 'inner' | 'times' | 'others' | 'compared' | 'onCompared' | 'onOpen'> {
  /** What a screen reader says as the head of the row: its words, without the names of its buttons. */
  head: string
  isBeside: boolean
  /** The first column is the one with the name. Somebody can put another one there. */
  isName: boolean
  children: ReactNode
}

/** The first cell of a row: what one can do with it, and its first column. */
function Lead({ head, area, row, by, isInner, inner, times, others, compared, onCompared, isBeside, onOpen, isName, children }: LeadProps) {
  const { t } = useTexts()
  const { run } = row
  // the answers of one conversation all have the name of its case, so each goes by its time
  const name = isInner && run.subject === null ? times.moment(run.createdAt) : visible(by === 'run' ? nameOfRun(run) : nameOfRow(row, by))
  const about = [!isInner && run.subject !== null && t('runs.partOf', { case: visible(run.caseKey) }), run.isTest && t('runs.test'), run.door && t(run.door.namedCase ? 'runs.door' : 'runs.door.noCase')].filter(Boolean).join(' · ')
  const more = !isName ? null : by === 'run' ? (
    <>
      {about && (
        <p className="text-secondary wrap-anywhere">
          <bdi>{about}</bdi>
        </p>
      )}
      {!others.has('tags') && row.tags.length > 0 && (
        <ul aria-label={t('runs.tags')} className="mt-1 flex flex-wrap gap-1">
          {row.tags.map((tag) => (
            <li key={tag} className="max-w-full rounded-xl bg-fill-selected px-2 wrap-anywhere">
              {visible(tag)}
            </li>
          ))}
        </ul>
      )}
      <Waits waitsFor={run.waitsFor} moment={times.moment} />
    </>
  ) : row.conversation && !row.conversation.isMine ? (
    <p className="text-secondary">{row.conversation.person === null ? t('runs.find.who.gone') : visible(row.conversation.person)}</p>
  ) : null
  return (
    <div className="flex min-w-0 items-start gap-x-2.5">
      {inner ? (
        <button
          type="button" aria-expanded={inner.isOpen} aria-label={t(inner.isOpen ? 'runs.rows.close' : 'runs.rows.open', { count: row.runs, name })} onClick={() => inner.onOpen(!inner.isOpen)}
          className="-m-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-fill-selected pointer-coarse:-m-3 pointer-coarse:size-11"
        >
          <span aria-hidden className={`text-[0.65em] text-secondary ${inner.isOpen ? 'rotate-90' : ''}`}>
            ▶
          </span>
        </button>
      ) : (
        <label className="-m-2 flex p-2 pt-2.5 pointer-coarse:-m-3 pointer-coarse:p-3">
          <input type="checkbox" className="size-4 shrink-0" checked={compared.has(run.id)} aria-label={t('runs.find.choose', { run: name })} onChange={(event) => onCompared(run.id, event.target.checked)} />
        </label>
      )}
      <div id={head} className="min-w-0 flex-1">
        {isName ? (
          by === 'run' ? (
            <Link to={areaPath(area, 'runs', run.id)} className="font-medium wrap-anywhere underline-offset-2 hover:underline">
              <bdi>{name}</bdi>
            </Link>
          ) : (
            <span className="font-semibold wrap-anywhere">
              <bdi>{name}</bdi>
            </span>
          )
        ) : (
          children
        )}
        {more}
      </div>
      <button
        type="button" data-look={run.id} aria-expanded={isBeside} aria-label={t('runs.rows.look', { name })} title={t('runs.rows.look.short')} onClick={() => onOpen(run.id)}
        className={`-my-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-fill-selected pointer-coarse:-my-3 pointer-coarse:size-11 ${isBeside ? 'text-accent' : 'text-secondary'}`}
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-4 fill-none stroke-current stroke-2">
          <path d="M4 5h16v14H4zM14 5v14" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  )
}

/** So far one press of a key moves the edge of a column. */
const STEP = 16

/** The edge between two columns: it is pulled, or moved with the arrow keys. Two presses make the column as wide as it was. */
function Edge({ name, width, onWidth, onDone, onUsual }: { name: string; width: number; onWidth(width: number): void; onDone(): void; onUsual(): void }) {
  const { t } = useTexts()
  const from = useRef<{ x: number; width: number } | null>(null)
  const within = (wanted: number): number => Math.round(Math.min(Math.max(wanted, NARROWEST), WIDEST))
  const pull = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    from.current = { x: event.clientX, width }
  }
  const letGo = (): void => {
    if (!from.current) return
    from.current = null
    onDone()
  }
  const press = (event: KeyboardEvent): void => {
    const by = event.key === 'ArrowRight' ? STEP : event.key === 'ArrowLeft' ? -STEP : null
    if (event.key === 'Home') onUsual()
    if (by !== null) onWidth(within(width + by))
    if (by !== null || event.key === 'Home') event.preventDefault()
  }
  return (
    <div
      role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t('runs.rows.width', { name })} aria-valuenow={width} aria-valuemin={NARROWEST} aria-valuemax={WIDEST} title={t('runs.rows.width.hint')}
      onPointerDown={pull} onPointerMove={(event) => from.current && onWidth(within(from.current.width + event.clientX - from.current.x))} onPointerUp={letGo} onPointerCancel={letGo} onDoubleClick={onUsual} onKeyDown={press} onKeyUp={onDone} onBlur={onDone}
      className="group absolute end-0 top-0 flex h-full w-2.5 cursor-col-resize touch-none justify-end pointer-coarse:w-5"
    >
      <span className="h-full w-px bg-(--border-subtle) group-hover:w-0.5 group-hover:bg-accent-solid group-focus-visible:w-0.5 group-focus-visible:bg-accent-solid" />
    </div>
  )
}
