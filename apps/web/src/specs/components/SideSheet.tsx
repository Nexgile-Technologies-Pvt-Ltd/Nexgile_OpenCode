/**
 * The side sheet (UIK-2): one thing of a list, or what belongs to a text, opened beside it. The list stays where it is,
 * with its scroll position, filters and selection, and another row can be pressed while the sheet is open.
 *
 *   const sheet = useSheet()
 *   <SheetLink sheet={{ kind: 'item', id: item.key }} href={itemPath}>{item.title}</SheetLink>
 *   {sheet?.kind === 'item' && <SideSheet sheet={sheet} title={…} before={…} after={…} openFull={…}>…</SideSheet>}
 *
 * - What is open is in the address (`sheet-address.ts`). `SheetLink` is a real link: Ctrl or Cmd opens its `href` in a new tab.
 * - It covers half, two thirds or all of the page (`sheet-width.ts`), changed at its edge. Under 900 px of page it covers
 *   the list; under 640 it is a page with an arrow back. While the list is covered it is `inert`, so the focus cannot go
 *   behind the sheet. The agent's drawer has no room beside it below a window of 1440 px and is folded meanwhile.
 * - The focus goes to its title, and when it closes to the row of what it showed. Escape closes it; J and K go to the
 *   next and the previous one, as long as nobody types. The keys belong to the page and the sheet: in the header, a dialog, a menu or
 *   the agent's drawer they do nothing here.
 * - `is` says what the sheet has: while it loads, when it could not be read (with **Try again**), and when it does not
 *   exist or may not be seen. That last one is one sentence for both, without a title.
 * - With `makesRoom` the page beside it gets narrower instead of being covered: a text can be read, scrolled and written there.
 *   Where the caret in it leads to what the sheet shows (`isFollowing`), the focus stays in the text.
 * - `isUnsaved`: closing, or going to another thing, asks once. With `keepsText` the content keeps the words of each thing by
 *   itself, and only closing asks.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type AnchorHTMLAttributes, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, ChevronDown, ChevronUp, Maximize2, X, type LucideIcon } from 'lucide-react'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import './side-sheet.css'
import { dialogAround, queryOf, typedNow } from '../../shell/kept-typing'
import { guardLeaving, useShellSearch } from '../../shell/router'
import { TypedOnIt } from '../../shell/WordsToCopy'
import { DRAWER_WITH_SHEET_MIN_PX, DRAWER_WITH_TEXT_MIN_PX, foldAgentDrawer, unfoldAgentDrawer } from '../agent/chat/drawer-state'
import type { SpecsProblem } from '../specs-errors'
import { LeaveDialog } from './LeaveDialog'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from './parts'
import { useScrollStop } from './scroll-stop'
import { closeSheet, isPassingOn, openSheet, passTo, SHEET_PARAM, sheetName, sheetOf, sheetOpener, withSheet, type SheetRef } from './sheet-address'
import { keepSheetWidth, keptSheetWidth, nearestWidth, SHEET_PERCENT, sheetPlace, sheetPx, widthAfter, widthBeside, type SheetPlace, type SheetWidth } from './sheet-width'
import { roomIn, windowFrom } from './text-scale'

// ── its place in the page ─────────────────────────────────────────────────────

let host: HTMLElement | null = null
const hostListeners = new Set<() => void>()
const setHost = (element: HTMLElement | null): void => {
  host = element
  hostListeners.forEach((listener) => listener())
}
const subscribeHost = (listener: () => void): (() => void) => {
  hostListeners.add(listener)
  return () => hostListeners.delete(listener)
}

/** Where a page's sheet is drawn: the first thing in the column of the page, beside the agent's drawer. */
export function SideSheetHost() {
  return <div ref={setHost} className="side-sheet-host" data-sheet-host="" />
}

interface Room {
  place: SheetPlace
  /** The page's width and the height that can be seen of it, in CSS pixels. */
  width: number
  height: number
}

function useRoom(column: HTMLElement | null): Room | null {
  const [room, setRoom] = useState<Room | null>(null)
  useLayoutEffect(() => {
    const main = column?.closest('main')
    if (!column || !main) return
    const measure = () => {
      const [width, height] = [column.clientWidth, main.clientHeight]
      setRoom((was) => (was?.width === width && was.height === height ? was : { place: sheetPlace(roomIn(column)), width, height }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(column)
    observer.observe(main)
    return () => observer.disconnect()
  }, [column])
  return room
}

// ── the link that opens it ────────────────────────────────────────────────────

/** `href` is where a new tab goes; without one it is this page with the sheet. `isInside`: it stands in a sheet, and Back leads to what that one shows now. */
export function SheetLink({ sheet, href, isInside = false, onClick, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { sheet: SheetRef; href?: string; isInside?: boolean; children: ReactNode }) {
  const search = useShellSearch()
  const name = sheetName(sheet)
  const open = sheetOf(search)
  return (
    <ShellLink
      {...rest}
      href={href ?? (withSheet(search, sheet) || '?')}
      onClick={(event) => {
        onClick?.(event)
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
        event.preventDefault()
        openSheet(sheet, { isInside })
      }}
      aria-current={open && sheetName(open) === name ? 'true' : undefined}
      {...(isInside ? { 'data-sheet-inside': name } : { 'data-sheet-link': name })}
    />
  )
}

/** The link of a sheet: around or in `at`, or anywhere in the page. */
function linkOf(name: string, at?: Element | null): HTMLElement | null {
  const link = `[data-sheet-link="${CSS.escape(name)}"]`
  return at === undefined ? document.querySelector<HTMLElement>(link) : (at?.closest<HTMLElement>(link) ?? at?.querySelector<HTMLElement>(link) ?? null)
}

/** After it closed: the row of what it showed, else where the person came from, else the page's heading. */
function giveFocusBack(name: string): void {
  const from = sheetOpener()
  const opener = (from instanceof HTMLElement || from instanceof SVGElement) && from.isConnected ? from : null
  // An item can stand in a list more than once: the row that was pressed comes first
  const own = linkOf(name, opener)
  const link = own ?? linkOf(name)
  // In a grid the cell has the focus and the arrow keys, not what is in it
  const row = link?.closest<HTMLElement>('[role="gridcell"], [role="rowheader"]') ?? link
  const back = row ?? opener ?? document.querySelector<HTMLElement>('main h1')
  back?.focus({ preventScroll: true })
  // A bar that got its width back has not drawn its buttons again yet: one that had no room beside the sheet cannot take it before
  if (back && document.activeElement !== back) focusSoon(() => back, { preventScroll: true })
  // The list stands where it stood, unless the person went on to a row that is not in sight
  if (row && !own) row.scrollIntoView({ block: 'nearest' })
}

/** To the row of another thing, or to the page's heading. */
function giveFocusTo(sheet: SheetRef | null): void {
  const link = sheet && linkOf(sheetName(sheet))
  const row = link?.closest<HTMLElement>('[role="gridcell"], [role="rowheader"]') ?? link
  ;(row ?? document.querySelector<HTMLElement>('main h1'))?.focus({ preventScroll: true })
  row?.scrollIntoView({ block: 'nearest' })
}

// ── the sheet ─────────────────────────────────────────────────────────────────

export type SheetContent = 'ready' | 'loading' | 'missing' | { problem: SpecsProblem; onRetry(): void; isRetrying?: boolean }

export interface SideSheetProps {
  /** What it shows, as `useSheet` read it. */
  sheet: SheetRef
  /** One line. Not shown while `is` says that there is nothing. */
  title: ReactNode
  /** What stands right after the title, such as the state of what it shows. */
  beside?: ReactNode
  /** Buttons and a menu, before the close button. */
  actions?: ReactNode
  /** The neighbours in the list, in the order in which it is shown. Null: there is none. Absent: no list. */
  before?: SheetRef | null
  after?: SheetRef | null
  /** The address of the same thing as a page. */
  openFull?: string
  /** What the entry of that page keeps in the history: the list to go on through there (`walk/sources.ts`). */
  openFullState?: Record<string, unknown>
  is?: SheetContent
  isUnsaved?: boolean
  keepsText?: boolean
  /** The person deleted what it shows, whose row is about to go: the focus goes to this one when it closes. Null: to the page's heading. */
  focusNext?: SheetRef | null
  /** Until the person chooses a width. */
  startWidth?: SheetWidth
  /** The page gets as much narrower as the sheet is wide, for a text that is read and written beside it. Without it the sheet lies over the page. */
  makesRoom?: boolean
  /** The text beside it led to what it shows now: who writes there goes on writing. */
  isFollowing?: boolean
  /** After the person closed it. */
  onClose?(): void
  children?: ReactNode
}

/** A button in the line of the sheet. */
export const SHEET_BUTTON = 'inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-disabled:opacity-40 aria-disabled:hover:bg-transparent pointer-coarse:size-11'

/** The list of a `select` is open. A browser without `:open` has lists of its own, whose keys never come here. */
const isSelectOpen = (): boolean => CSS.supports('selector(select:open)') && document.querySelector('select:open') !== null

const isTypedIn = (at: Element): boolean => at instanceof HTMLElement && (at.isContentEditable || at.matches('input, textarea, select'))

export function SideSheet(props: SideSheetProps) {
  const column = useSyncExternalStore(subscribeHost, () => host, () => null)
  // On the server (and in the unit tests) there is no page to lie over
  if (typeof document === 'undefined') return <Sheet {...props} column={null} />
  return column && createPortal(<Sheet {...props} column={column.parentElement} />, column)
}

function Sheet({ sheet, title, beside, actions, before, after, openFull, openFullState, is = 'ready', isUnsaved = false, keepsText = false, focusNext, startWidth = 'half', makesRoom = false, isFollowing = false, onClose, children, column }: SideSheetProps & { column: HTMLElement | null }) {
  const { t } = useTranslation()
  const id = useId()
  const name = sheetName(sheet)
  const panel = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const body = useScrollStop<HTMLDivElement>()
  const room = useRoom(column)
  const place = room?.place ?? 'beside'
  const [width, setWidth] = useState<SheetWidth>(() => keptSheetWidth() ?? startWidth)
  const choose = (next: SheetWidth) => {
    setWidth(next)
    keepSheetWidth(next)
  }
  const latest = useRef({ name, before, after, keepsText, focusNext, onClose })
  latest.current = { name, before, after, keepsText, focusNext, onClose }

  // ── the list behind ─────────────────────────────────────────────────────────
  const isCovered = room !== null && (place !== 'beside' || width === 'full')
  useLayoutEffect(() => {
    if (!column || !isCovered) return
    const behind = [...column.children].filter((one) => !one.matches('[data-sheet-host]') && !one.hasAttribute('inert'))
    for (const one of behind) one.setAttribute('inert', '')
    return () => {
      for (const one of behind) one.removeAttribute('inert')
    }
  }, [column, isCovered])
  const takes = makesRoom && room !== null && !isCovered ? sheetPx(room.width, width) : null
  useLayoutEffect(() => {
    if (!column || takes === null) return
    column.style.setProperty('--sheet-room', `${takes}px`)
    column.setAttribute('data-sheet-room', '')
    return () => {
      column.style.removeProperty('--sheet-room')
      column.removeAttribute('data-sheet-room')
    }
  }, [column, takes])
  useEffect(() => {
    const both = window.matchMedia(windowFrom(makesRoom ? DRAWER_WITH_TEXT_MIN_PX : DRAWER_WITH_SHEET_MIN_PX))
    const share = () => (both.matches ? unfoldAgentDrawer() : foldAgentDrawer())
    share()
    both.addEventListener('change', share)
    return () => {
      both.removeEventListener('change', share)
      unfoldAgentDrawer()
    }
  }, [makesRoom])

  // ── the focus ───────────────────────────────────────────────────────────────
  const state = typeof is === 'string' ? is : 'failed'
  /** The person goes on with the buttons for the neighbours: the focus stays there and the new title is said. */
  const goesOn = useRef(false)
  const [said, setSaid] = useState('')
  const nameBefore = useRef<string | null>(null)
  useLayoutEffect(() => {
    const isOther = nameBefore.current !== name
    nameBefore.current = name
    if (goesOn.current) {
      if (state !== 'loading') setSaid(heading.current?.textContent ?? '')
      return
    }
    // The title is drawn anew with each answer, so a screen reader says it again. Somebody who is elsewhere by now stays there.
    if ((isOther && !isFollowing) || isFocusLost()) heading.current?.focus({ preventScroll: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what led to this one is asked once, when it is shown
  }, [name, state])
  // The window became too narrow for both, or the sheet was made as wide as the page: what had the focus is behind it now
  useLayoutEffect(() => {
    if (isCovered && (isFocusLost() || document.activeElement?.closest('[inert]'))) heading.current?.focus({ preventScroll: true })
  }, [isCovered])
  // Runs while the sheet is still in the page, and after the list can take the focus again (above)
  useLayoutEffect(() => {
    const [page, element] = [window.location.pathname, panel.current]
    return () => {
      // Another page came, or another sheet takes its place
      if (window.location.pathname !== page || sheetOf(window.location.search) !== null) return
      // Who is in the list by now stays there. The page's heading has the focus of a page that just opened: nobody is there
      const { name: shown, focusNext: next } = latest.current
      // Who deletes it is in the question that asked, which goes with the sheet
      const isGivenBack = next !== undefined || isFocusLost() || element?.contains(document.activeElement) || document.activeElement?.matches('h1')
      // After React is done: it gives the focus back to what had it before the change
      if (isGivenBack) queueMicrotask(() => (next === undefined ? giveFocusBack(shown) : giveFocusTo(next)))
      latest.current.onClose?.()
    }
  }, [])

  // ── the keys ────────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!column) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
      const at = event.target
      if (!(at instanceof Element) || !(isFocusLost() || at.matches('main') || column.contains(at))) return
      // An open list takes its keys itself: Escape closes it, and a letter goes to a choice
      if (document.querySelector(':modal') || at.closest('[role="menu"], [role="listbox"]') || isSelectOpen()) return
      if (event.key === 'Escape') {
        // In a field of the list it belongs to the field
        if (isTypedIn(at) && !panel.current?.contains(at)) return
        event.preventDefault()
        closeSheet()
        return
      }
      const to = { j: latest.current.after, k: latest.current.before }[event.key.toLowerCase()]
      if (!to || isTypedIn(at)) return
      event.preventDefault()
      goesOn.current = false
      passTo(to)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [column])

  // ── words that are not stored yet ───────────────────────────────────────────
  const [leave, setLeave] = useState<{ go(): void } | null>(null)
  useEffect(() => {
    if (!isUnsaved) return
    return guardLeaving((go, _signsOut, to) => (latest.current.keepsText && isPassingOn(to) ? go() : setLeave({ go })), [SHEET_PARAM])
  }, [isUnsaved, name])

  const Close = place === 'page' ? ArrowLeft : X
  const close = (
    <button type="button" onClick={closeSheet} aria-label={t(place === 'page' ? 'specs.sheet.back' : 'specs.sheet.close')} title={t(place === 'page' ? 'specs.sheet.back' : 'specs.sheet.close')} className={SHEET_BUTTON} data-sheet-close="" data-print-hide="">
      <Close aria-hidden="true" className="size-4 rtl:rotate-180" />
    </button>
  )
  const neighbour = (to: SheetRef | null | undefined, Icon: LucideIcon, words: string, key: string, which: string) =>
    to === undefined ? null : (
      <button
        type="button"
        // Not `disabled`: at the end of the list the focus stays on it
        aria-disabled={to === null}
        onClick={() => {
          if (to === null) return
          goesOn.current = true
          passTo(to)
        }}
        aria-label={words}
        aria-keyshortcuts={key}
        title={`${words} (${key})`}
        className={SHEET_BUTTON}
        data-sheet-neighbour={which}
      >
        <Icon aria-hidden="true" className="size-4" />
      </button>
    )
  const isThere = is !== 'missing'
  return (
    <section
      ref={panel}
      id={id}
      aria-labelledby={`${id}-title`}
      style={{ '--sheet-width': `${SHEET_PERCENT[width]}%`, ...(room ? { '--sheet-height': `${room.height}px` } : {}) } as CSSProperties}
      className={`side-sheet flex min-w-0 flex-col bg-background text-foreground ${isCovered ? '' : 'border-s border-border shadow-elev-2'}`}
      data-side-sheet={name}
      data-sheet-place={place}
      data-sheet-width={width}
      data-sheet-is={state}
      onFocus={(event) => {
        if (!(event.target instanceof Element && event.target.closest('[data-sheet-neighbour]'))) goesOn.current = false
      }}
    >
      {place === 'beside' && <WidthEdge width={width} controls={id} page={column} onChoose={choose} />}
      <header className="flex min-h-12 shrink-0 items-center gap-1 border-b border-border ps-4 pe-2 max-sm:ps-2">
        {place === 'page' && close}
        <h2 key={`${name} ${state}`} ref={heading} id={`${id}-title`} tabIndex={-1} className="min-w-0 truncate text-label font-semibold outline-none" data-sheet-title="">
          {is === 'missing' ? t('specs.sheet.missingTitle') : title}
        </h2>
        {isThere && beside}
        <div className="ms-auto flex shrink-0 items-center" data-print-hide="">
          {neighbour(before, ChevronUp, t('specs.sheet.before'), 'K', 'before')}
          {neighbour(after, ChevronDown, t('specs.sheet.after'), 'J', 'after')}
          {/* On the smallest phones there is no room for it beside a state, and there the sheet is a page already */}
          {openFull !== undefined && isThere && (
            <ShellLink href={openFull} {...(openFullState ? { state: openFullState } : {})} aria-label={t('specs.sheet.openFull')} title={t('specs.sheet.openFull')} className={`${SHEET_BUTTON} ${place === 'page' && beside !== undefined ? 'max-[22.5rem]:hidden' : ''}`} data-sheet-open-full="">
              <Maximize2 aria-hidden="true" className="size-4" />
            </ShellLink>
          )}
          {isThere && actions}
          {place !== 'page' && close}
        </div>
      </header>
      <p role="status" className="sr-only" data-sheet-said="">{said}</p>
      <div ref={body} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" data-sheet-body="">
        {is === 'ready' ? (
          children
        ) : (
          <div className="p-4">
            {is === 'loading' && <SkeletonRows rows={5} />}
            {is === 'missing' && <Missing key={name} panelId={id} sheet={name} />}
            {typeof is === 'object' && <SpecsProblemNotice problem={is.problem} onRetry={is.onRetry} retrying={is.isRetrying ?? false} />}
          </div>
        )}
      </div>
      {leave && (
        <LeaveDialog
          name="leave-sheet"
          onStay={() => setLeave(null)}
          onGo={() => {
            setLeave(null)
            leave.go()
          }}
        />
      )}
    </section>
  )
}

/** What it showed is gone, perhaps while this person wrote in it: their words are there to copy. */
function Missing({ panelId, sheet }: { panelId: string; sheet: string }) {
  const { t } = useTranslation()
  // What was there is still drawn while this renders for the first time. A dialog that was opened in it stands at the end of the page
  const [typed] = useState(() =>
    typedNow(true, (field) => (document.getElementById(panelId)?.contains(field) || dialogAround(field) !== null) && new URLSearchParams(queryOf(field)).get(SHEET_PARAM) === sheet),
  )
  return (
    <div className="flex flex-col gap-4">
      <p className="text-label text-muted-foreground" data-sheet-missing="">{t('specs.sheet.missing')}</p>
      <TypedOnIt typed={typed} why={t('specs.sheet.missingTyped')} />
    </div>
  )
}

const WIDTH_WORDS: Record<SheetWidth, string> = { half: 'specs.sheet.width.half', wide: 'specs.sheet.width.wide', full: 'specs.sheet.width.full' }
/** So far the pointer may move in a press that is no dragging. */
const PRESS_PX = 4

/** The edge between the page and the sheet: drag it, press it, or use the arrow keys on it. It stops at the three widths. */
function WidthEdge({ width, controls, page, onChoose }: { width: SheetWidth; controls: string; page: HTMLElement | null; onChoose(width: SheetWidth): void }) {
  const { t } = useTranslation()
  const drag = useRef<{ x: number; isMoved: boolean } | null>(null)
  const isRtl = useCallback(() => page !== null && getComputedStyle(page).direction === 'rtl', [page])
  const end = (event: ReactPointerEvent<HTMLDivElement>) => {
    const was = drag.current
    drag.current = null
    if (was && !was.isMoved && event.type === 'pointerup') onChoose(widthAfter(width))
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!drag.current || !page) return
    if (!drag.current.isMoved && Math.abs(event.clientX - drag.current.x) < PRESS_PX) return
    drag.current.isMoved = true
    const { left, right } = page.getBoundingClientRect()
    const next = nearestWidth(((isRtl() ? event.clientX - left : right - event.clientX) / (right - left)) * 100)
    if (next !== width) onChoose(next)
  }
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const wider = isRtl() ? 'ArrowRight' : 'ArrowLeft'
    const next = {
      [wider]: widthBeside(width, 1),
      [wider === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft']: widthBeside(width, -1),
      Home: 'full' as const,
      End: 'half' as const,
      Enter: widthAfter(width),
    }[event.key]
    if (!next) return
    event.preventDefault()
    if (next !== width) onChoose(next)
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t('specs.sheet.width.label')}
      aria-controls={controls}
      aria-valuemin={SHEET_PERCENT.half}
      aria-valuemax={SHEET_PERCENT.full}
      aria-valuenow={SHEET_PERCENT[width]}
      aria-valuetext={t(WIDTH_WORDS[width])}
      title={t('specs.sheet.width.hint')}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return
        // Safari would mark the text beside the edge, and carry that text at the next press
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        drag.current = { x: event.clientX, isMoved: false }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={onKeyDown}
      className="group absolute inset-y-0 start-0 z-10 flex w-3 cursor-col-resize touch-none items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent pointer-coarse:w-6"
      data-sheet-edge=""
      data-print-hide=""
    >
      <span aria-hidden="true" className="h-10 w-1 rounded-full bg-[color:var(--border-control)] group-hover:bg-accent" />
    </div>
  )
}
