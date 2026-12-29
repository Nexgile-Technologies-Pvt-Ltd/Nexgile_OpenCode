/**
 * The drawing itself (KNW-5): the page of a clickable design in the size of a phone, a tablet or a computer, or one slide at a time, in a
 * frame of the frames origin. The page is drawn as large as there is room, and never larger than it is; a phone is seen whole.
 *
 * What the page of the drawing does is its own: here is only what surrounds it, and that it still answers. One that goes round in a circle,
 * talks without end or left its place is taken away, and a sentence says so (`onTrouble`), so that ours goes on.
 */
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DrawingKind } from '@nexgile/platform-client'
import { IsolatedFrame } from '@nexgile/ui/frames'
import { ensureWebFrames } from '../../host/frames'
import { webCrashReporter } from '../../host/shell-host'
import { LoadingStatus } from '../../shell/LoadingState'
import { drawingPage, PING, readDrawingMessage, wishMessage, type DrawingMessage, type DrawingWish } from './bridge'
import { DRAWING_SIZES, SLIDE, type DrawingSize } from './sizes'

/** `stuck`: it does not answer. `left`: another page stands in the frame. */
export type DrawingTrouble = 'stuck' | 'left' | 'noFrame'

/** Never `allow-same-origin`, no pop-up, no way for the page to replace ours. */
export const DRAWING_SANDBOX = 'allow-scripts allow-forms'
const PRINT_SANDBOX = 'allow-scripts allow-modals'

const BEAT_MS = 2000
/** A page that said that it goes, and is not heard any more for so long, is gone. */
const GONE_AFTER_MS = 1000
/** So many questions in a row without an answer. */
const SILENT_BEATS = 4
/** From the first word of our script until the page is read. */
const READ_WITHIN_MS = 10_000
/** A page that says more than this in a second does so without end. */
const WORDS_PER_SECOND = 200

export interface DrawingStageHandle {
  /** Marks the parts of the criterion, or the number of a comment, and brings it into sight. */
  show(what: { criterion: string } | { pin: string }): void
  focus(): void
}

export interface DrawingStageProps {
  /** What the frame is called. */
  title: string
  kind: DrawingKind
  html: string
  size: DrawingSize
  wish: DrawingWish
  onSaid(message: Exclude<DrawingMessage, { op: 'begun' | 'alive' | 'printed' | 'endless' }>): void
  onTrouble(trouble: DrawingTrouble): void
  isFull: boolean
}

const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Messages of one frame: its window says whose they are. */
function useFrameMessages(onMessage: (message: DrawingMessage) => void) {
  const frame = useRef<HTMLIFrameElement>(null)
  const heard = useRef(onMessage)
  heard.current = onMessage
  useEffect(() => {
    const listen = (event: MessageEvent) => {
      if (frame.current === null) return
      const message = readDrawingMessage(event.data)
      // the word that it goes may come from a window that is gone; whoever said it, the drawing itself is asked then
      const isOurs = event.source === null ? message?.op === 'gone' : event.source === frame.current.contentWindow
      if (message && isOurs) heard.current(message)
    }
    window.addEventListener('message', listen)
    return () => window.removeEventListener('message', listen)
  }, [])
  // an origin of its own has no name, so the message goes to the window
  const tell = useCallback((message: object) => frame.current?.contentWindow?.postMessage(message, '*'), [])
  return { frame, tell }
}

type Stops = (html: string) => string
const AS_IT_IS: Stops = (html) => html

/** What ends the endless loops of a page: it reads scripts, so it comes only where a page's scripts run. */
function useLoopStops(isNeeded: boolean, onFailed: () => void): Stops | null {
  const [stops, setStops] = useState<Stops | null>(() => (isNeeded ? null : AS_IT_IS))
  const failed = useRef(onFailed)
  failed.current = onFailed
  useEffect(() => {
    if (!isNeeded) return
    let isOpen = true
    import('./loops').then(
      (read) => isOpen && setStops(() => read.pageWithLoopCalls),
      () => isOpen && failed.current(),
    )
    return () => {
      isOpen = false
    }
  }, [isNeeded])
  return stops
}

export const DrawingStage = forwardRef<DrawingStageHandle, DrawingStageProps>(function DrawingStage({ title, kind, html, size, wish, onSaid, onTrouble, isFull }, ref) {
  const { t } = useTranslation()
  const [isReady, setReady] = useState(false)
  const [isGoing, setGoing] = useState(false)
  const hasFrames = useMemo(() => ensureWebFrames({ crash: webCrashReporter }), [])
  const life = useRef({ begunAt: null as number | null, isReady: false, silent: 0, said: 0, since: 0 })
  const said = useRef({ onSaid, onTrouble })
  said.current = { onSaid, onTrouble }
  const withStops = useLoopStops(kind === 'clickable', () => said.current.onTrouble('noFrame'))
  const page = useMemo(() => withStops && drawingPage(withStops(html), { kind, app: typeof window === 'undefined' ? '' : window.location.origin }), [withStops, html, kind])

  const { frame, tell } = useFrameMessages((message) => {
    const now = performance.now()
    const own = life.current
    if (now - own.since > 1000) Object.assign(own, { since: now, said: 0 })
    if (++own.said > WORDS_PER_SECOND) return said.current.onTrouble('stuck')
    own.silent = 0
    setGoing(message.op === 'gone')
    if (message.op === 'gone') return
    if (message.op === 'begun') {
      // our script begins once: a second time is another page that was put in its place
      if (own.begunAt !== null) return said.current.onTrouble('left')
      own.begunAt = now
      return
    }
    if (message.op === 'alive' || message.op === 'printed') return
    if (message.op === 'endless') return said.current.onTrouble('stuck')
    if (message.op === 'ready') {
      own.isReady = true
      setReady(true)
    }
    said.current.onSaid(message)
  })

  // it said that it goes: it is asked once more, because the whole window may have gone and come back with it
  useEffect(() => {
    if (!isGoing) return
    const asks = setTimeout(() => tell(PING), GONE_AFTER_MS / 4)
    const ends = setTimeout(() => said.current.onTrouble('left'), GONE_AFTER_MS)
    return () => {
      clearTimeout(asks)
      clearTimeout(ends)
    }
  }, [isGoing, tell])

  // what the drawing should show, whenever that changes
  const wanted = useRef(wish)
  wanted.current = wish
  useEffect(() => {
    if (isReady) tell(wishMessage(wish, false))
  }, [isReady, tell, wish])
  useImperativeHandle(ref, () => ({
    show: (what) => tell(wishMessage('pin' in what ? { ...wanted.current, pin: what.pin } : { ...wanted.current, marked: what.criterion, pin: null }, true)),
    focus: () => frame.current?.focus(),
  }), [frame, tell])

  useEffect(() => {
    if (!hasFrames) return said.current.onTrouble('noFrame')
    const own = life.current
    const timer = setInterval(() => {
      if (document.hidden) {
        own.silent = 0
        return
      }
      if (own.isReady) {
        if (own.silent >= SILENT_BEATS) said.current.onTrouble('stuck')
        own.silent++
        tell(PING)
      } else if (own.begunAt !== null && performance.now() - own.begunAt > READ_WITHIN_MS) said.current.onTrouble('stuck')
    }, BEAT_MS)
    return () => clearInterval(timer)
  }, [hasFrames, tell])

  // ── the room ────────────────────────────────────────────────────────────────
  const room = useRef<HTMLDivElement>(null)
  const [free, setFree] = useState<DrawingRoom | null>(null)
  useBeforePaint(() => {
    const element = room.current
    if (!element) return
    const measure = () => setFree({ width: element.clientWidth, height: element.clientHeight, window: window.innerHeight })
    measure()
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(element)
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [])
  const own = kind === 'slides' ? SLIDE : DRAWING_SIZES[size]
  const scale = scaleOf(own, free, isFull, kind)
  return (
    <div ref={room} className="drawing-room" data-drawing-room={kind === 'slides' ? 'slides' : size}>
      <div className="drawing-sheet" data-drawing-device={kind === 'slides' ? 'slide' : size} style={{ width: own.width * scale, height: own.height * scale }}>
        {hasFrames && page !== null && (
          <IsolatedFrame
            ref={frame}
            html={page}
            sandbox={DRAWING_SANDBOX}
            scripts
            title={title}
            component="Drawing"
            className="drawing-frame"
            style={{ width: own.width, height: own.height, transform: `scale(${scale})` }}
            data-drawing-frame={isReady ? 'ready' : 'loading'}
            stateTheme="light"
          />
        )}
        {!isReady && <LoadingStatus className="drawing-waiting">{t('specs.drawings.loading')}</LoadingStatus>}
      </div>
    </div>
  )
})

export interface DrawingRoom {
  width: number
  height: number
  /** How high the window is. */
  window: number
}

/** What stands over a drawing in the window: the two bars and the buttons. */
const ABOVE = 208
/** So much smaller than its width allows is a drawing made at most to be seen whole: a smaller one would leave the screen of a phone empty. */
const A_LITTLE = 0.95
/** A page of 16 pixels is then drawn with 12: smaller words are no longer read with ease, so the rest is scrolled to. */
const STILL_READABLE = 0.75

/** The edges that a phone and a tablet are drawn with (`drawings.css`). */
const EDGES = 16

/**
 * As large as there is room, and at most as large as it is; full screen, slides fill the screen.
 * On the page mostly the width counts where the drawing has to give way for it anyway: only when a little less shows it whole, it is that. One
 * that has its full width, such as a phone beside its criteria, is drawn smaller when it can be seen whole that way.
 */
export function scaleOf(own: { width: number; height: number }, free: DrawingRoom | null, isFull: boolean, kind: DrawingKind): number {
  if (!free || free.width <= 0) return 1
  const edges = kind === 'slides' ? 0 : EDGES
  const byWidth = (free.width - edges) / own.width
  if (isFull) return Math.max(Math.min(byWidth, free.height > 0 ? (free.height - edges) / own.height : byWidth, kind === 'slides' ? Number.POSITIVE_INFINITY : 1), 0.1)
  const byWindow = (free.window - ABOVE) / own.height
  if (byWidth < 1) return Math.max(byWindow < byWidth && byWindow >= byWidth * A_LITTLE ? byWindow : byWidth, 0.1)
  return Math.min(Math.max(byWindow, STILL_READABLE), 1)
}

/** Opens the browser's print dialog for the drawing alone, where a PDF is saved. No script of the page runs in it. */
export function PrintDrawing({ title, kind, html, onDone }: { title: string; kind: DrawingKind; html: string; onDone(): void }): ReactNode {
  const page = useMemo(() => drawingPage(html, { kind, app: window.location.origin, isPrint: true }), [html, kind])
  const { frame } = useFrameMessages((message) => {
    if (message.op === 'printed') onDone()
  })
  return <IsolatedFrame ref={frame} html={page} sandbox={PRINT_SANDBOX} scripts title={title} component="DrawingPrint" className="drawing-print" tabIndex={-1} aria-hidden="true" data-drawing-print="" />
}
