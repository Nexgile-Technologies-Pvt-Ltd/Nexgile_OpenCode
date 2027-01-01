/** Which columns the table of the runs has, and in which order. They are kept for the person, or stand in the address while a view with columns of its own is open. */
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { ErrorWords } from '../../ui/ErrorNotice.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Icon } from '../../ui/Icon.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { type Column, type ColumnId, columnsText, type Look, moved, nameOfColumn, type RowsBy } from '../arranged.ts'

/** So far a pointer has to go until something is moved, and not only pressed. */
const DRAG_FROM_PX = 4
/** For whoever cannot pull the edge of a column in the table. Null: as wide as it is by itself. */
const WIDTHS = { usual: null, narrow: 96, medium: 180, wide: 320, widest: 520 } as const

export interface RunColumnsProps {
  by: RowsBy
  columns: readonly Column[]
  look: Look | undefined
  /** When the page heard last what the person keeps. */
  at: number | null
  /** The columns stand in the address, because a view or a link brought them. */
  isOfAddress: boolean
  /** Rejects when it was not kept. Null: the usual ones. */
  onKeep(columns: readonly Column[] | null): Promise<void>
  refresh(): void
}

export function RunColumns({ by, columns, look, at, isOfAddress, onKeep, refresh }: RunColumnsProps) {
  const texts = useTexts()
  const { t } = texts
  const [chosen, setChosen] = useState<readonly Column[]>(columns)
  const [isUsual, setUsual] = useState(false)
  const wanted = useRef('')
  const offered: readonly ColumnId[] = look?.offered[by] ?? columns.map(({ id }) => id)
  const others = offered.filter((id) => !chosen.some((one) => one.id === id))
  const list = useRef<HTMLOListElement>(null)
  /** Whose handle gets the focus once it stands at its new place. */
  const focusOn = useRef<ColumnId | null>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  useEffect(() => {
    if (focusOn.current !== null) list.current?.querySelector<HTMLElement>(`[data-handle="${focusOn.current}"]`)?.focus()
    focusOn.current = null
  }, [chosen])
  const change = (next: readonly Column[]): void => {
    setUsual(false)
    setChosen(next)
  }
  const move = (from: number, to: number): void => {
    if (to < 0 || to >= chosen.length || from === to) return
    focusOn.current = chosen[from]!.id
    change(moved(chosen, from, to))
  }
  const onKeyDown = (event: KeyboardEvent, index: number): void => {
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : event.key === 'Home' ? 0 : event.key === 'End' ? chosen.length - 1 : null
    if (to === null) return
    event.preventDefault()
    move(index, to)
  }
  const onPointerDown = (event: PointerEvent, from: number): void => {
    if (event.button !== 0) return
    const { clientY: start, pointerId } = event
    let [to, isDragged] = [from, false]
    // on the window, because the pointer leaves the handle at once
    const ends = new AbortController()
    const { signal } = ends
    const stop = (isDone: boolean): void => {
      ends.abort()
      setDrag(null)
      if (isDone && isDragged) move(from, to)
    }
    window.addEventListener('pointermove', (pointer) => {
      if (pointer.pointerId !== pointerId || (!isDragged && Math.abs(pointer.clientY - start) < DRAG_FROM_PX)) return
      isDragged = true
      const middles = [...(list.current?.children ?? [])].map((row) => row.getBoundingClientRect()).map(({ top, height }) => top + height / 2)
      to = middles.filter((middle, index) => index !== from && middle < pointer.clientY).length
      setDrag({ from, to })
    }, { signal })
    window.addEventListener('pointerup', (pointer) => pointer.pointerId === pointerId && stop(true), { signal })
    window.addEventListener('pointercancel', () => stop(false), { signal })
  }
  const label = t('runs.rows.columns', { count: columns.length, of: offered.length })
  return (
    <ReasonDialog
      label={label} title={t('runs.rows.columns.title')} confirm={t('runs.rows.columns.keep')} confirmLook="main" reasonLabel={null} isForm
      onOpen={() => {
        setChosen(columns)
        setUsual(false)
      }}
      isReady={() => isUsual || chosen.length > 0}
      send={async () => {
        wanted.current = isUsual ? '' : columnsText(chosen)
        await onKeep(isUsual ? null : chosen)
      }}
      failed={({ error, isHeard }) => (error === null ? <Notice kind="bad">{t(isHeard ? 'shell.notDone' : 'runs.cards.choose.unsure')}</Notice> : <ErrorWords error={error} />)}
      refresh={refresh} at={at}
      hasArrived={() => look !== undefined && (wanted.current === '' ? !look.chosen.includes(by) : columnsText(look.columns[by]) === wanted.current)}
      said={() => t('runs.rows.columns.kept')} onDone={refresh}
    >
      <p className="text-label">{t(isOfAddress ? 'runs.rows.columns.ofView' : `runs.rows.columns.${by}`)}</p>
      {isUsual ? (
        <p className="text-label font-medium">{t(isOfAddress ? 'runs.rows.columns.mine.now' : 'runs.rows.columns.usual.now')}</p>
      ) : (
        <>
          <ol ref={list} aria-label={t('runs.rows.columns.shown')} className="rounded-lg border border-subtle">
            {chosen.map((column, index) => {
              const name = nameOfColumn(texts, column.id, by)
              const mark = drag === null || drag.to !== index || drag.to === drag.from ? '' : drag.to < drag.from ? 'shadow-[inset_0_2px_0_var(--color-accent)]' : 'shadow-[inset_0_-2px_0_var(--color-accent)]'
              return (
                <li key={column.id} className={`flex items-center gap-2 border-b border-subtle px-2 last:border-b-0 ${mark} ${drag?.from === index ? 'opacity-50' : ''}`}>
                  <button
                    type="button" data-handle={column.id} aria-label={t('runs.rows.columns.move', { name, place: index + 1, count: chosen.length })} title={t('runs.rows.columns.move.hint')}
                    onPointerDown={(event) => onPointerDown(event, index)} onKeyDown={(event) => onKeyDown(event, index)}
                    className="inline-flex size-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-secondary hover:bg-fill-hover active:cursor-grabbing pointer-coarse:size-11"
                  >
                    <Icon name="handle" className="stroke-[3]" />
                  </button>
                  <Choice name={name} isChosen onChoose={() => {
                    // its line goes away, so the keyboard goes on at the next one
                    focusOn.current = (chosen[index + 1] ?? chosen[index - 1])?.id ?? null
                    change(chosen.filter(({ id }) => id !== column.id))
                  }} />
                  {/* the same for whoever can press, and not pull: the width, and the place */}
                  <select
                    aria-label={t('runs.rows.width', { name })} value={column.width ?? ''} className={`${FIELD} w-24! shrink-0 px-1.5! sm:w-32!`}
                    onChange={({ target: { value } }) => change(chosen.map((one) => (one.id === column.id ? { ...one, width: value === '' ? null : Number(value) } : one)))}
                  >
                    {column.width !== null && !Object.values<number | null>(WIDTHS).includes(column.width) && <option value={column.width}>{t('runs.rows.columns.width.pulled')}</option>}
                    {(Object.keys(WIDTHS) as Array<keyof typeof WIDTHS>).map((width) => (
                      <option key={width} value={WIDTHS[width] ?? ''}>
                        {t(`runs.rows.columns.width.${width}`)}
                      </option>
                    ))}
                  </select>
                  {([['up', -1], ['down', 1]] as const).map(([way, by]) => (
                    <button
                      key={way} type="button" aria-label={t(`runs.rows.columns.${way}`, { name })} aria-disabled={chosen[index + by] === undefined || undefined}
                      onClick={() => chosen[index + by] !== undefined && change(moved(chosen, index, index + by))}
                      className="inline-flex size-8 shrink-0 items-center justify-center rounded-md hover:bg-fill-hover aria-disabled:cursor-default aria-disabled:opacity-30 pointer-coarse:size-11"
                    >
                      <Icon name="down" className={way === 'up' ? 'rotate-180' : ''} />
                    </button>
                  ))}
                </li>
              )
            })}
          </ol>
          {chosen.length === 0 && (
            <p role="alert" className="text-label font-medium text-destructive">
              {t('runs.rows.columns.none')}
            </p>
          )}
          {others.length > 0 && (
            <fieldset>
              <legend className="mb-1 text-label font-medium">{t('runs.rows.columns.others')}</legend>
              <ul className="grid gap-x-4 sm:grid-cols-2">
                {others.map((id) => (
                  <li key={id}>
                    <Choice name={nameOfColumn(texts, id, by)} isChosen={false} onChoose={() => {
                      focusOn.current = id
                      change([...chosen, { id, width: null }])
                    }} />
                  </li>
                ))}
              </ul>
            </fieldset>
          )}
        </>
      )}
      <div>
        <Button onClick={() => (isUsual ? change(columns) : setUsual(true))}>{t(isUsual ? 'runs.rows.columns.usual.not' : isOfAddress ? 'runs.rows.columns.mine' : 'runs.rows.columns.usual')}</Button>
      </div>
    </ReasonDialog>
  )
}

const Choice = ({ name, isChosen, onChoose }: { name: string; isChosen: boolean; onChoose(): void }) => (
  <label className="flex min-h-8 min-w-0 flex-1 items-center gap-2 text-label pointer-coarse:min-h-11">
    <input type="checkbox" className="size-4 shrink-0" checked={isChosen} onChange={onChoose} />
    <span className="min-w-0">{name}</span>
  </label>
)
