/** The models of a role in the order in which they step in. The order changes with the pointer, with the arrow keys, and with a choice in the details. */
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as Pointer } from 'react'
import { useConsole, useNow, useTexts } from '../../state/console.tsx'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { Icon } from '../../ui/Icon.tsx'
import { visible } from '../../ui/outside.ts'
import { agoIn, clockIn, dayOf, momentIn } from '../../ui/time.ts'
import { type Connection, type Draft, keyOf, moved, underName, withModel } from '../draft.ts'
import { type Line, toneOf } from '../standing.ts'
import { notAllowedText } from '../not-allowed.ts'
import { whereOf } from '../where.ts'
import { namesIn, numberIn, priceText, problemText, secondsIn, whenText } from '../words.ts'
import { AnswersAs } from './AnswersAs.tsx'
import { EditModel } from './ModelDialog.tsx'
import { TestLines } from './TestLines.tsx'

const COLUMNS = 'sm:grid sm:grid-cols-[1rem_minmax(0,5fr)_minmax(0,4fr)_minmax(0,5fr)_2.25rem] sm:gap-x-3'
/** Closer than this it was a click with an unsteady hand. */
const DRAG_FROM_PX = 6

interface RowsProps {
  area: string
  /** The name of the role. */
  of: string
  lines: readonly Line[]
  draft: Draft
  connections: readonly Connection[]
  timeZone: string
  /** The day of the list of prices that comes with the Runtime. */
  listDay: string
  isOpen: boolean
  /** It writes texts, and does not make vectors or sort for a search. */
  writes: boolean
  /** Others can step in for the first one. */
  hasList: boolean
  change(draft: Draft): void
}

export function ModelRows({ lines, draft, connections, timeZone, listDay, isOpen, writes, hasList, change, of }: RowsProps) {
  const texts = useTexts()
  const { t } = texts
  const { voice } = useConsole()
  const id = useId()
  const list = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null)
  const [details, setDetails] = useState<string | null>(null)
  /** Whose handle gets the focus back: the browser takes it from an element that moves. */
  const focusOn = useRef<number | null>(null)
  const wasDragged = useRef(false)
  const count = lines.length
  const canMove = isOpen && hasList && count > 1

  useLayoutEffect(() => {
    if (focusOn.current === null) return
    handleAt(focusOn.current)?.focus()
    focusOn.current = null
  })
  const handleAt = (index: number): HTMLButtonElement | null => list.current?.children[index]?.querySelector<HTMLButtonElement>('button[data-handle]') ?? null
  const move = (from: number, to: number): void => {
    if (to < 0 || to >= count || to === from) return
    focusOn.current = to
    change(moved(draft, from, to))
    voice.say(t('models.moved', { model: visible(draft.models[from]!.model), place: to + 1, count }), { from: list })
  }

  /** The button goes away with the name that was there, so the focus goes to the handle of the row. */
  const takeName = (index: number, name: string): void => {
    const one = draft.models[index]!
    focusOn.current = index
    change(withModel(draft, index, underName(one, name)))
    voice.say(t('models.moves.taken', { model: visible(one.model), stays: visible(name) }), { from: list })
  }
  const isFree = ({ one: { connection }, known }: Line): boolean => typeof known?.moves?.stays === 'string' && !draft.models.some((other) => keyOf(other) === keyOf({ connection, model: known.moves!.stays! }))

  const onKeyDown = (event: KeyboardEvent, index: number): void => {
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : null
    if (to === null || !canMove) return
    event.preventDefault()
    move(index, to)
  }
  const onPointerDown = (event: Pointer, from: number): void => {
    wasDragged.current = false
    if (!canMove || event.button !== 0) return
    const { clientY: start, pointerId } = event
    let to = from
    // on the window, because the pointer leaves the handle at once
    const ends = new AbortController()
    const { signal } = ends
    const stop = (isDone: boolean): void => {
      ends.abort()
      setDrag(null)
      if (isDone && wasDragged.current) move(from, to)
    }
    window.addEventListener('pointermove', (at) => {
      if (at.pointerId !== pointerId || (!wasDragged.current && Math.abs(at.clientY - start) < DRAG_FROM_PX)) return
      wasDragged.current = true
      const middles = [...(list.current?.children ?? [])].map((row) => row.getBoundingClientRect()).map(({ top, height }) => top + height / 2)
      const above = middles.filter((middle, index) => index !== from && middle < at.clientY).length
      to = above
      setDrag({ from, to })
    }, { signal })
    window.addEventListener('pointerup', (at) => at.pointerId === pointerId && stop(true), { signal })
    window.addEventListener('pointercancel', () => stop(false), { signal })
    window.addEventListener('keydown', (key) => key.key === 'Escape' && stop(false), { signal })
  }

  const names = [t('models.column.model'), t('models.column.when'), t('models.column.test')] as const
  return (
    <div className="px-4 pb-3">
      <div aria-hidden className={`hidden border-b border-subtle pb-1.5 text-label text-secondary ${COLUMNS}`}>
        <span />
        {names.map((name) => (
          <span key={name}>{name}</span>
        ))}
      </div>
      <ol ref={list} aria-label={t('models.order', { role: visible(of) })}>
        {lines.map((line, index) => {
          const { one } = line
          const key = keyOf(one)
          // where it would come to stand
          const mark = drag === null || drag.to !== index || drag.to === drag.from ? '' : drag.to < drag.from ? 'shadow-[inset_0_2px_0_var(--color-accent)]' : 'shadow-[inset_0_-2px_0_var(--color-accent)]'
          return (
            <li key={key} className={`relative border-b border-subtle py-2.5 last:border-b-0 ${COLUMNS} ${mark} ${drag?.from === index ? 'opacity-50' : ''}`}>
              <span aria-hidden className="absolute text-label text-secondary tabular-nums sm:static sm:pt-0.5">
                {index + 1}
              </span>
              <div className="min-w-0 ps-6 pe-12 sm:p-0">
                <Name id={`${id}-${index}`} line={line} connection={connections.find(({ name }) => name === one.connection)} timeZone={timeZone} listDay={listDay} />
              </div>
              <Cell name={names[1]}>{whenText(texts, index, one.when)}</Cell>
              <Cell name={names[2]}>
                <LastTest of={`${id}-${index}`} line={line} index={index} timeZone={timeZone} writes={writes} connection={connections.find(({ name }) => name === one.connection)} />
              </Cell>
              {isOpen && (
                <span className="absolute end-0 top-1 sm:static">
                  <button
                    type="button"
                    data-handle
                    aria-haspopup="dialog"
                    aria-label={t(canMove ? 'models.handle' : 'models.handle.one', { model: visible(one.model), place: index + 1, count })}
                    title={t(canMove ? 'models.handle.hint' : 'models.handle.hint.one')}
                    onPointerDown={(event) => onPointerDown(event, index)}
                    onKeyDown={(event) => onKeyDown(event, index)}
                    onClick={() => {
                      if (!wasDragged.current) setDetails(key)
                    }}
                    className={`inline-flex size-9 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground pointer-coarse:size-11 ${canMove ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}
                  >
                    <Icon name="handle" className="stroke-[3]" />
                  </button>
                  {details === key && (
                    <EditModel
                      timeZone={timeZone}
                      listDay={line.source?.day ?? listDay}
                      draft={draft}
                      at={index}
                      line={line}
                      connection={connections.find(({ name }) => name === one.connection)}
                      hasList={hasList}
                      change={change}
                      close={(to) => {
                        setDetails(null)
                        if (to !== null) focusOn.current = Math.min(to, count - 1)
                      }}
                    />
                  )}
                </span>
              )}
              {line.known && (line.known.version || line.known.moves) && (
                <div className="mt-1 min-w-0 ps-6 sm:col-span-3 sm:col-start-2 sm:p-0">
                  <AnswersAs known={line.known} timeZone={timeZone} take={isOpen && isFree(line) ? (name) => takeName(index, name) : undefined} />
                </div>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** Above the columns there are names; on a phone each value has its own. */
const Cell = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div className="mt-1 min-w-0 ps-6 wrap-anywhere sm:mt-0 sm:p-0">
    <span className="text-label text-secondary sm:sr-only">{name}: </span>
    {children}
  </div>
)

function Name({ id, line: { one, price, reads, source, onlyTries }, connection, timeZone, listDay }: { id: string; line: Line; connection: Connection | undefined } & Pick<RowsProps, 'timeZone' | 'listDay'>) {
  const texts = useTexts()
  const today = dayOf(useNow(), timeZone)
  const more = [whereOf(texts, connection), price && priceText(texts, price, source?.day ?? listDay, timeZone, today), reads !== null && texts.t('models.limits.reads', { count: reads, reads: numberIn(texts.language, reads) }), onlyTries && texts.t('models.onlyTries.of'), ...(connection?.labels ?? []).map(visible)].filter(Boolean)
  return (
    <>
      <p className="wrap-anywhere">
        <strong id={id} className="font-semibold">
          {visible(one.model)}
        </strong> <span aria-hidden>·</span> <span>{visible(one.connection)}</span>
      </p>
      <p className="text-label text-secondary wrap-anywhere">{more.join(' · ')}</p>
    </>
  )
}

function LastTest({ of, line, index, timeZone, writes, connection }: { of: string; line: Line; index: number; timeZone: string; writes: boolean; connection: Connection | undefined }) {
  const texts = useTexts()
  const { t, language } = texts
  const now = useNow()
  const { test, known, staysOut, isTesting, wasTested } = line
  const isNext = index > 0
  const said = isTesting
    ? t('models.test.isTesting')
    : test === null
      ? t(wasTested ? (isNext ? 'models.test.before.next' : 'models.test.before') : isNext ? 'models.test.never.next' : 'models.test.never')
      : test.problem
        ? `${problemText(texts, test.problem, connection)}${isNext ? ` ${t('models.staysOut')}` : ''}`
        : t(writes ? 'models.test.good' : 'models.test.good.search', { time: secondsIn(language, test.ms) })
  const at = test && Date.parse(test.at)
  const notFor = isNext ? (known?.notFor ?? []) : (known?.notFor ?? []).filter(({ why }) => why !== 'tests')
  const [byTests, byLabels] = [notFor.filter(({ why }) => why === 'tests'), notFor.filter(({ why }) => why === 'labels')]
  const byTools = notFor.filter(({ why }) => why === 'tools')
  return (
    <div className="space-y-1">
      <p className="flex items-baseline gap-2">
        <Dot tone={toneOf(line, index)} />
        <span className="min-w-0">
          <span data-press-result="">{said}</span>
          {at !== null && !isTesting && (
            <span className="text-label text-secondary">
              {' '}
              <time dateTime={test!.at} title={clockIn(language, at, timeZone)}>{agoIn(language, now - at)}</time>
              {test?.by && `, ${visible(test.by.name ?? test.by.id)}`}
            </span>
          )}
        </span>
      </p>
      {test !== null && !isTesting && test.lines.length > 0 && <TestLines test={test} timeZone={timeZone} of={of} />}
      {known?.notAllowed && <p className="text-label font-medium text-destructive wrap-anywhere">{notAllowedText(texts, known.notAllowed, 'role')}</p>}
      {staysOut === 'no_price' && <p className={`text-label font-medium${isNext ? '' : ' text-destructive'}`}>{t(isNext ? 'models.noPrice' : 'models.noPrice.first')}</p>}
      {known?.stopped && <p className="text-label font-medium text-destructive wrap-anywhere">{t('models.stopped', { who: visible(known.stopped.by ?? t('shell.somebody')), reason: visible(known.stopped.reason) })}</p>}
      {known?.away && (
        <p className="text-label font-medium">
          {t(`models.away.${known.away.reason}`, { since: (dayOf(Date.parse(known.away.since), timeZone) === dayOf(now, timeZone) ? clockIn : momentIn)(language, Date.parse(known.away.since), timeZone) })}
          {known.away.nextTryAt !== null && ` ${t('models.away.next', { next: clockIn(language, Date.parse(known.away.nextTryAt), timeZone) })}`}
        </p>
      )}
      {notFor.length > 0 && (
        <details className="text-label">
          <summary className="cursor-pointer font-medium pointer-coarse:py-2">{t(known?.moreNotFor ? 'models.notFor.more' : 'models.notFor', { count: notFor.length })}</summary>
          <ul className="mt-1 list-disc space-y-1 ps-5 text-secondary">
            {byLabels.map((one) => (
              <li key={`${one.package}/${one.agent}`} className="wrap-anywhere">
                {t('models.notFor.labels', { agent: visible(one.agent ?? ''), package: visible(one.package), labels: namesIn(texts, one.labels), count: one.labels.length })}
              </li>
            ))}
            {byTools.length > 0 && <li className="wrap-anywhere">{t(test === null ? 'models.notFor.tools.listed' : 'models.notFor.tools', { agents: namesIn(texts, byTools.map((one) => `${one.agent} (${one.package})`)), count: byTools.length })}</li>}
            {byTests.length > 0 && <li className="wrap-anywhere">{t('models.notFor.tests', { packages: namesIn(texts, byTests.map((one) => one.package)) })}</li>}
          </ul>
        </details>
      )}
    </div>
  )
}
