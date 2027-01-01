/** The lines of one file, what went beside what came or in one column, with what belongs to a line under it. */
import { Fragment, memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../format'
import { FOCUS } from '../looks'
import type { Spot } from './address'
import { changedPart, codeOf, inOneColumn, isIn, partnersOf, PIECE, sideBySide, type DiffLine, type Hunk, type Row, type Side } from './difference'
import { Near } from './Near'
import { nameOf } from './words'
import { extended, linesOf, markOne, moved, type Marked } from './writing/marking'

/** A line longer than this is no line that somebody reads: the rest of it comes with a press. */
const LONGEST = 4_000
const ROW_HEIGHT = 20

type Item = { hunk: Hunk } | { row: Row }
export type Lines = NonNullable<Spot['lines']>

/** What belongs to a line of one file, such as what the automatic review found. `at` null: nobody knows the line in this commit. */
export interface Beside {
  at: { side: Side; line: number } | null
  key: string
  /** An item of a list. */
  node: ReactNode
}

function Code({ text, other, side }: { text: string; other: string | null; side: Side }) {
  const { t } = useTranslation()
  const [isWhole, setWhole] = useState(false)
  const shown = isWhole || text.length <= LONGEST ? text : text.slice(0, LONGEST)
  const part = other === null || text.length > LONGEST ? null : changedPart(text, other)
  const say = (piece: string) => codeOf(piece).map((one, n) => (one.isSign ? <span key={n} className="rounded-sm bg-destructive-solid px-0.5 text-on-destructive" data-sign="">{one.text}</span> : <Fragment key={n}>{one.text}</Fragment>))
  return (
    <>
      {part && part.to > part.from
        ? <>{say(shown.slice(0, part.from))}<span className={`rounded-xs ${side === 'old' ? 'bg-[var(--diff-del-word)]' : 'bg-[var(--diff-add-word)]'}`} data-changed-part="">{say(shown.slice(part.from, part.to))}</span>{say(shown.slice(part.to))}</>
        : say(shown)}
      {shown.length < text.length && <> <button type="button" className={`rounded-sm font-sans text-label-sm font-medium text-accent select-none ${FOCUS}`} onClick={() => setWhole(true)} data-whole-line="">{t('web.pullRequests.difference.wholeLine', { count: text.length - shown.length, number: formatNumber(text.length - shown.length) })}</button></>}
    </>
  )
}

const NUMBER = 'group-data-[can-mark]/lines:cursor-pointer px-2 text-end align-top text-tertiary select-none tabular-nums before:content-[attr(data-n)]'
/** One column: both numbers in one cell, on a phone the newer one of them. */
const NUMBERS = 'group-data-[can-mark]/lines:cursor-pointer pe-2 align-top whitespace-nowrap text-tertiary select-none tabular-nums before:inline-block before:w-10 before:text-end before:content-[attr(data-o)] after:inline-block after:w-12 after:text-end after:content-[attr(data-n)] max-sm:before:hidden max-sm:after:w-10'
const CODE = 'relative ps-6 pe-3 align-top whitespace-pre-wrap wrap-anywhere [tab-size:4] before:absolute before:start-2 before:content-[attr(data-sign-of)] before:select-none'
const SIDES: Readonly<Record<DiffLine['kind'], { sign: string; look: string }>> = { both: { sign: '', look: '' }, old: { sign: '−', look: 'bg-[var(--diff-del)]' }, new: { sign: '+', look: 'bg-[var(--diff-add)]' } }

/** The number and the words of one side; `line` null: nothing stands there. */
function Half({ line, partner, side, isSpot, isFirst }: { line: DiffLine | null; partner: DiffLine | null; side: Side; isSpot: boolean; isFirst: boolean }) {
  const { t } = useTranslation()
  // letters are marked on one side alone, so that what somebody copies is one file
  const choose = side === 'old' ? 'group-data-[choose=new]/lines:select-none' : 'group-data-[choose=old]/lines:select-none'
  const edge = isFirst ? '' : 'border-s border-border'
  if (!line) return <><td aria-hidden="true" className={`${NUMBER} ${edge} bg-fill-hover`} /><td aria-hidden="true" className="bg-fill-hover" /></>
  const { sign, look } = SIDES[line.kind]
  return (
    <>
      <td className={`${NUMBER} ${edge} ${isSpot ? 'bg-accent-tint-strong text-foreground' : look}`} data-n={line[side]} />
      <td className={`${CODE} ${look} ${choose}`} data-side={side} data-sign-of={sign}>
        <Code text={line.text} other={partner?.text ?? null} side={side} />
        {line.isOpenEnd && line.kind !== 'both' && <span className="ms-2 font-sans text-label-sm text-tertiary select-none">{t('web.pullRequests.difference.openEnd')}</span>}
      </td>
    </>
  )
}

interface PieceProps {
  items: readonly Item[]
  isSideBySide: boolean
  /** The marked lines, where this piece has some of them. */
  spot: Lines | null
  partners: ReadonlyMap<DiffLine, DiffLine>
  /** What stands under a row, by its place in `items`. */
  below: ReadonlyMap<number, readonly Beside[]>
  /** What somebody may do with the marked lines: it stands under the last one of them. */
  tools: ReactNode
  label: string
}
const isSameBelow = (a: PieceProps['below'], b: PieceProps['below']): boolean =>
  a.size === b.size && [...a].every(([row, all]) => { const other = b.get(row); return other?.length === all.length && all.every((one, n) => one.key === other[n]!.key && one.node === other[n]!.node) })
/** A long file has many pieces, and somebody who goes through it with the arrows marks lines in one of them. */
const isSamePiece = (a: PieceProps, b: PieceProps): boolean =>
  a.items === b.items && a.isSideBySide === b.isSideBySide && a.partners === b.partners && a.label === b.label && a.tools === b.tools && a.spot?.side === b.spot?.side && a.spot?.from === b.spot?.from && a.spot?.to === b.spot?.to && isSameBelow(a.below, b.below)

const Piece = memo(function Piece({ items, isSideBySide, spot, partners, below, tools, label }: PieceProps) {
  const { t } = useTranslation()
  const partnerOf = (line: DiffLine | null) => (line && line.kind !== 'both' ? partners.get(line) ?? null : null)
  return (
    <table className="w-full table-fixed border-collapse font-mono text-mono-ui leading-5 text-diff [font-variant-ligatures:none]" dir="ltr" aria-label={label}>
      <colgroup>{isSideBySide ? <><col className="w-14" /><col /><col className="w-14" /><col /></> : <><col className="w-24 max-sm:w-12" /><col /></>}</colgroup>
      <tbody>
        {items.map((item, n) => {
          if ('hunk' in item) {
            const [first, last] = [item.hunk.lines[0]!, item.hunk.lines.at(-1)!]
            const [from, to] = [first.new ?? first.old!, last.new ?? last.old!]
            return <tr key={n}><td colSpan={isSideBySide ? 4 : 2} className="border-y border-border bg-sunken px-3 py-0.5 font-sans text-label-sm text-tertiary select-none wrap-anywhere first:border-t-0">{t('web.pullRequests.difference.lines', { from: formatNumber(from), to: formatNumber(to) })}{item.hunk.near && <> · <code className="font-mono">{nameOf(item.hunk.near)}</code></>}</td></tr>
          }
          const { row } = item
          const isSpot = spot !== null && isIn(row, spot)
          const under = below.get(n)
          const isLast = isSpot && row[spot.side]?.[spot.side] === spot.to
          const line = (row.new ?? row.old)!
          return (
            <Fragment key={n}>
              <tr data-old={row.old?.old ?? undefined} data-new={row.new?.new ?? undefined} data-kind={isSideBySide ? undefined : line.kind} data-spot={isSpot ? '' : undefined} className="outline-none">
                {isSideBySide
                  ? <><Half line={row.old} partner={partnerOf(row.old)} side="old" isSpot={isSpot && spot.side === 'old'} isFirst /><Half line={row.new} partner={partnerOf(row.new)} side="new" isSpot={isSpot && spot.side === 'new'} isFirst={false} /></>
                  : (
                    <>
                      <td className={`${NUMBERS} ${line.kind === 'old' ? 'sm:after:content-none' : ''} ${isSpot ? 'bg-accent-tint-strong text-foreground' : SIDES[line.kind].look}`} data-o={row.old?.old ?? ''} data-n={row.new?.new ?? row.old?.old ?? ''} />
                      <td className={`${CODE} ${SIDES[line.kind].look}`} data-side={line.kind === 'old' ? 'old' : 'new'} data-sign-of={SIDES[line.kind].sign}>
                        <Code text={line.text} other={partnerOf(line)?.text ?? null} side={line.kind === 'old' ? 'old' : 'new'} />
                        {line.isOpenEnd && line.kind !== 'both' && <span className="ms-2 font-sans text-label-sm text-tertiary select-none">{t('web.pullRequests.difference.openEnd')}</span>}
                      </td>
                    </>
                  )}
              </tr>
              {(under || (isLast && tools)) && (
                <tr>
                  <td colSpan={isSideBySide ? 4 : 2} className="border-y border-border bg-background p-2 font-sans text-label sm:px-3">
                    {under && <ul role="list" className="flex min-w-0 flex-col gap-2">{under.map((one) => <Fragment key={one.key}>{one.node}</Fragment>)}</ul>}
                    {isLast && tools}
                  </td>
                </tr>
              )}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )
}, isSamePiece)

const isPart = (item: number, n: number): boolean => item >= n * PIECE && item < (n + 1) * PIECE
/** So far out of sight, somebody wants to see what stands around it. */
const FAR = 200

const input = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const
/** Brings it into sight, and once more when what is drawn above it pushes it away, until somebody moves the page themselves. */
export function bringTo(element: HTMLElement, block: ScrollLogicalPosition = 'center'): () => void {
  const go = () => element.scrollIntoView({ block })
  const isAway = () => { const { top, bottom } = element.getBoundingClientRect(); return bottom < 48 || top > window.innerHeight - 24 }
  go()
  const timers = [80, 250, 600, 1_200].map((ms) => setTimeout(() => { if (element.isConnected && isAway()) go() }, ms))
  const stop = () => {
    for (const timer of timers) clearTimeout(timer)
    for (const kind of input) window.removeEventListener(kind, stop)
  }
  for (const kind of input) window.addEventListener(kind, stop, { passive: true })
  return stop
}

export interface DifferenceViewProps {
  path: string
  hunks: readonly Hunk[]
  isSideBySide: boolean
  /** The lines that somebody goes to. */
  spot: Lines | null
  /** Another number: they go there once more. */
  turn: number
  /** What stands under a line. */
  under(row: Row): readonly Beside[]
  /** The lines that somebody marked here; they take the place of `spot`. `by`: how they came there. */
  picked?: Picked | null
  tools?: ReactNode
  /** Left out where nobody can do anything with marked lines. */
  onPick?: ((picked: Picked) => void) | undefined
}
export interface Picked extends Marked {
  /** `quiet`: the focus stays where it is. */
  by: 'key' | 'pointer' | 'quiet'
}

/** A row that is marked can have the focus, so that the next key goes on from there, and it is read out with what stands in it. */
function rowAt(place: HTMLElement | null, { side, active }: Marked): HTMLElement | null {
  return place?.querySelector<HTMLElement>(`tr[data-${side}="${active}"]`) ?? null
}
/** The line whose numbers somebody pressed. A finger, which does not hit a number, presses anywhere on the line. */
function lineAt(target: EventTarget, isSideBySide: boolean, isTouch = false): { side: Side; line: number } | null {
  if (!(target instanceof Element) || (isTouch && target.closest('button, a'))) return null
  const cell = target.closest<HTMLTableCellElement>(isTouch ? 'tr[data-new] > td, tr[data-old] > td' : 'td[data-n]')
  const row = cell?.closest('tr')
  if (!cell || !row) return null
  const side: Side = isSideBySide ? (cell.cellIndex < 2 ? 'old' : 'new') : row.dataset.kind === 'old' ? 'old' : 'new'
  const line = Number(row.dataset[side])
  return line > 0 ? { side, line } : null
}
export const DifferenceView = memo(function DifferenceView({ path, hunks, isSideBySide, spot, turn, under, picked = null, tools = null, onPick }: DifferenceViewProps) {
  const { t } = useTranslation()
  const place = useRef<HTMLDivElement>(null)
  const [choose, setChoose] = useState<Side | null>(null)
  const { items, partners } = useMemo(() => {
    const items: Item[] = hunks.flatMap((hunk) => [{ hunk }, ...(isSideBySide ? sideBySide(hunk.lines) : inOneColumn(hunk.lines)).map((row) => ({ row }))])
    return { items, partners: new Map(hunks.flatMap(({ lines }) => [...partnersOf(lines)])) }
  }, [hunks, isSideBySide])
  const pieces = useMemo(() => Array.from({ length: Math.ceil(items.length / PIECE) }, (_, n) => items.slice(n * PIECE, (n + 1) * PIECE)), [items])
  const first = useMemo(() => (spot ? items.findIndex((item) => 'row' in item && isIn(item.row, spot)) : -1), [items, spot])
  useEffect(() => {
    if (first < 0) return
    const row = place.current?.querySelector<HTMLElement>('tr[data-spot]')
    if (!row) return
    row.tabIndex = -1
    row.focus({ preventScroll: true })
    return bringTo(row)
    // drawn in two columns or in one, the place stays the one that somebody went to
  }, [first, spot, turn])
  const marked = useMemo(() => (picked ? linesOf(picked) : spot), [picked, spot])
  const activeAt = useMemo(() => (picked ? items.findIndex((item) => 'row' in item && item.row[picked.side]?.[picked.side] === picked.active) : -1), [items, picked])
  useEffect(() => {
    if (!picked || picked.by === 'quiet') return
    const row = rowAt(place.current, picked)
    if (!row) return
    row.tabIndex = -1
    row.focus({ preventScroll: true })
    if (picked.by === 'pointer') return
    const { top, bottom } = row.getBoundingClientRect()
    const isFar = top < -FAR || bottom > window.innerHeight + FAR
    // the name of the file stands over the lines, and what one can do with them under the last one
    row.style.scrollMargin = '4rem'
    if (top < 64 || bottom > window.innerHeight - 64) return bringTo(row, isFar ? 'center' : 'nearest')
  }, [picked])
  const below = useMemo(() => pieces.map((part) => new Map(part.flatMap((item, n) => { const all = 'row' in item ? under(item.row) : []; return all.length > 0 ? [[n, all] as const] : [] }))), [pieces, under])
  const has = (part: readonly Item[]) => marked !== null && part.some((item) => 'row' in item && isIn(item.row, marked))

  // ── marking ──
  const drag = useRef<{ side: Side; line: number } | null>(null)
  const isTouch = useRef(false)
  const now = useRef(picked)
  now.current = picked
  const onNumber = (event: MouseEvent | PointerEvent) => {
    const at = lineAt(event.target, isSideBySide, isTouch.current)
    if (!at || !onPick || event.button !== 0) return
    const next = event.shiftKey ? extended(hunks, now.current ?? (spot ? { side: spot.side, anchor: spot.from, active: spot.to } : null), at.side, at.line) : markOne(at.side, at.line)
    onPick({ ...next, by: 'pointer' })
  }
  const onKeyDown = (event: KeyboardEvent) => {
    const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : null
    if (by === null || !onPick || event.ctrlKey || event.metaKey || event.altKey || !(event.target instanceof HTMLTableRowElement)) return
    const from = now.current ?? (spot ? { side: spot.side, anchor: spot.from, active: spot.to } : null)
    if (!from) return
    // also at the end: the page does not jump away under somebody who goes line by line
    event.preventDefault()
    const next = moved(hunks, isSideBySide, from, by, event.shiftKey)
    if (next) onPick({ ...next, by: 'key' })
  }
  const drawn = (part: readonly Item[], n: number) => (
    <Piece items={part} isSideBySide={isSideBySide} spot={has(part) ? marked : null} partners={partners} below={below[n]!} tools={has(part) ? tools : null} label={pieces.length > 1 ? t('web.pullRequests.difference.part', { path, number: formatNumber(n + 1), all: formatNumber(pieces.length) }) : path} />
  )
  return (
    <div
      ref={place} className="group/lines min-w-0 overflow-clip rounded-b-xl bg-sunken" data-choose={choose ?? undefined} data-lines={items.length}
      data-can-mark={onPick ? '' : undefined}
      onPointerDown={(event) => {
        const { target } = event
        setChoose(isSideBySide && target instanceof Element ? ((target.closest('[data-side]')?.getAttribute('data-side') as Side | null | undefined) ?? null) : null)
        isTouch.current = event.pointerType === 'touch'
        // a finger that moves here scrolls the page
        drag.current = event.pointerType === 'mouse' && event.button === 0 && !event.shiftKey && onPick ? lineAt(target, isSideBySide) : null
      }}
      onPointerOver={(event) => {
        if (!drag.current || !onPick) return
        if (event.buttons !== 1) return void (drag.current = null)
        const at = lineAt(event.target, isSideBySide)
        if (!at || (at.line === (now.current?.active ?? drag.current.line) && at.side === drag.current.side)) return
        const next = extended(hunks, markOne(drag.current.side, drag.current.line), at.side, at.line)
        // past the end of a piece, or on the other side, it stays as far as it is
        if (next.anchor === drag.current.line && next.side === drag.current.side) onPick({ ...next, by: 'pointer' })
      }}
      onClick={(event) => {
        const began = drag.current
        drag.current = null
        const at = lineAt(event.target, isSideBySide)
        // the end of a drag is no press of its own
        if (began && at && (began.line !== at.line || began.side !== at.side)) return
        onNumber(event)
      }}
      onKeyDown={onKeyDown}
    >
      {pieces.length === 1 ? drawn(pieces[0]!, 0) : pieces.map((part, n) => <Near key={n} height={part.length * ROW_HEIGHT} isNeeded={isPart(first, n) || isPart(activeAt, n)}>{drawn(part, n)}</Near>)}
    </div>
  )
})
