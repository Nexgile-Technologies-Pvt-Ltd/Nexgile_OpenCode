/**
 * Comments on artifacts (ART-40, #273), in the viewer and the side panel.
 *
 * **Comment** in the header turns comment mode on, as the Nexgile Coding Agent's (AR-9): the part
 * under the pointer is boxed in teal, a click picks it and a drag picks an area, and the creation's
 * own clicks do nothing meanwhile (a page or an app through its frame's pick script, anything else
 * in the viewer). A card beside what was picked asks for the comment, in the Coding Agent's look
 * (the person's initial, the field, what it is on: `<p> “its words”`, "A region, 300 × 120"): the round
 * **Send now** sends it at once, **Add to the review** keeps it for **Send the review**, which sends
 * the held ones together as one message (`artifacts:addComment` / `artifacts:sendComments`), to
 * whoever may change the artifact.
 *
 * Comments show as numbered pins on the content (solid once sent, hollow while waiting for the
 * review, grey once resolved) and in **All comments**, each with its status as of the version
 * shown, filtered by All, Open or Resolved. The list's **Watch** has a version someone else writes
 * show a notification (`useArtifactWatchNotices`).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { ArrowUp, Check, ChevronDown, Eye, EyeOff, List, ListFilter, MessageCircle, Send, Trash2, X } from 'lucide-react'
import type { ArtifactChangedEvent, ArtifactComment, ArtifactCommentRect, ArtifactCommentTarget, ArtifactConfig } from '@nexgile/core/types'
import { commentTargetLabel, type ArtifactCommentsSent } from '@nexgile/shared/artifacts/comments'
import type { ArtifactSelection } from '@nexgile/shared/artifacts/selection'
import { hostNow } from '@nexgile/ui/host-clock'
import { Button, IconButton } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'
import { cn } from '@/lib/utils'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { ASK_FROM_CHARS } from '@/lib/typed-words'
import { toastWithUndo } from '@/lib/undo-toast'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { PAGE_PICK_MESSAGE, parsePagePick, parsePageRect, type PageRect } from '@nexgile/shared/artifacts/page-pick'
import { showPart } from '@nexgile/ui/show-part'
import { getDismissibleLayerBridge } from '@/lib/dismissible-layer-bridge'
import { useMemberId } from '@/host'
import { commentPartNow, sheetCellAt, sheetCellsBetween, shownPart, type ScreenBox } from './artifact-selection-dom'
import { otherAuthor } from '@/lib/message-author'
import {
  DRAG_THRESHOLD,
  boxFrom,
  commentInFrame,
  commentRows,
  commentStatusLabel,
  commentsHintKey,
  cssPath,
  heldCount,
  isWatchedNewVersion,
  pinPlace,
  type CommentRow,
} from './artifact-comments-model'

const errorText = (err: unknown) => (err instanceof Error ? err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(err))

/** The toast after comments went: where to, with Open for a chat or thread elsewhere. */
function useSentToast() {
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  return React.useCallback((sent: ArtifactCommentsSent | undefined, besideSessionId?: string) => {
    const to = sent?.sentTo
    if (!to) return
    const title = to.kind === 'thread'
      ? t('artifacts.comments.sentTo.thread')
      : to.kind === 'coordinator'
        ? t('artifacts.comments.sentTo.coordinator')
        : to.created
          ? t('artifacts.comments.sentTo.newChat')
          : to.sessionId === besideSessionId ? t('artifacts.comments.sentTo.here') : t('artifacts.comments.sentTo.chat')
    const open = to.kind !== 'coordinator' && to.sessionId !== besideSessionId
      ? { label: t('artifacts.comments.openChat'), onClick: () => navigate(routes.view.allSessions(to.sessionId)) }
      : undefined
    toast.success(title, { description: t('artifacts.comments.sentCount', { count: sent!.sent }), ...(open ? { action: open } : {}) })
  }, [t, navigate])
}

/** The person's initial in the comment teal, beside their words and in the comment card */
function Avatar({ name, className }: { name?: string; className?: string }) {
  const { t } = useTranslation()
  const initial = ([...(name ?? t('artifacts.comments.you')).trim()][0] ?? '?').toUpperCase()
  return (
    <span
      aria-hidden
      className={cn('grid size-6 shrink-0 place-items-center rounded-full bg-accent-solid text-[0.75rem] font-semibold leading-none text-on-accent', className)}
    >
      {initial}
    </span>
  )
}

/** "now", "5 min", "3 h", "2 d": how long ago `iso` was */
function useAgo() {
  const { t } = useTranslation()
  const [now, setNow] = React.useState(hostNow)
  React.useEffect(() => {
    const timer = setInterval(() => setNow(hostNow()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return React.useCallback((iso: string) => {
    const minutes = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
    if (!Number.isFinite(minutes) || minutes < 1) return t('artifacts.comments.ago.now')
    if (minutes < 60) return t('artifacts.comments.ago.minutes', { n: minutes })
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return t('artifacts.comments.ago.hours', { n: hours })
    return t('artifacts.comments.ago.days', { n: Math.floor(hours / 24) })
  }, [now, t])
}

/**
 * A comment's number in its pin's colours: sent solid, waiting for the review hollow, resolved
 * grey (the Coding Agent's). `onPage`: the pin's own rim on the page, in the page's background colour.
 */
function pinColours(status: CommentRow['status'], onPage: boolean): string {
  if (status === 'held') return 'border-accent bg-background text-accent'
  if (status === 'resolved') return cn('bg-foreground/45 text-background', onPage ? 'border-background' : 'border-transparent')
  return cn('text-on-accent', onPage ? 'border-background bg-accent-solid' : 'border-accent-solid bg-accent-solid')
}

// ============================================================
// Header toggle
// ============================================================

/** The test ids of a CommentSplit's parts: the app's and the browser view's keep their own */
export interface CommentSplitTestIds {
  toggle: string
  count: string
  options: string
  showAll: string
}

export const APP_COMMENT_SPLIT_IDS: CommentSplitTestIds = {
  toggle: 'artifact-comments-toggle',
  count: 'artifact-comments-count',
  options: 'artifact-comments-options',
  showAll: 'artifact-comments-show-all',
}

/**
 * **Comment** and its ⌄, as the Nexgile Coding Agent's (one control in the app and the browser
 * view): Comment turns comment mode on and off and carries the open comments' count; the ⌄ holds
 * only **Show all comments**. `label` off (a narrow bar) keeps the icon
 * and the count. `crowded` does the same in a bar whose room changes (the app's title row): classes
 * that, by its container queries, give Comment the narrow padding and take its label out of sight,
 * the label still naming it.
 */
export function CommentSplit({ active, count, listOpen, disabled, label = true, crowded, onToggle, onToggleList, ids }: {
  active: boolean
  count: number
  listOpen: boolean
  disabled?: boolean
  label?: boolean
  crowded?: { toggle: string; label: string }
  onToggle: () => void
  onToggleList: () => void
  ids: CommentSplitTestIds
}) {
  const { t } = useTranslation()
  const name = count > 0 ? t('artifacts.comments.toggleCount', { count }) : t('artifacts.browser.comment')
  const on = 'bg-accent-tint text-accent hover:bg-accent-tint'
  const off = 'text-foreground hover:bg-fill-hover active:bg-fill-pressed'
  const part = 'titlebar-no-drag inline-flex h-8 items-center gap-1.5 text-[0.8125rem] font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0'
  return (
    <span className="titlebar-no-drag inline-flex shrink-0 items-stretch" data-testid={`${ids.toggle}-split`}>
      <button
        type="button"
        aria-pressed={active}
        aria-label={label ? undefined : name}
        disabled={disabled}
        onClick={onToggle}
        title={t('artifacts.browser.commentTitle')}
        className={cn(part, 'rounded-l-lg [&_svg]:size-4', label ? 'pl-3 pr-2.5' : 'pl-2 pr-1.5', active ? on : off, label && crowded?.toggle)}
        data-testid={ids.toggle}
      >
        <MessageCircle aria-hidden />
        {label && (crowded ? <span className={crowded.label}>{t('artifacts.browser.comment')}</span> : t('artifacts.browser.comment'))}
        {count > 0 && (
          <span
            className="grid h-[1.125rem] min-w-[18px] place-items-center rounded-full bg-accent-solid px-[5px] text-[0.6875rem] font-semibold leading-none text-on-accent tabular-nums"
            data-testid={ids.count}
          >
            {count}
          </span>
        )}
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={t('artifacts.browser.commentOptions')}
            title={t('artifacts.browser.commentOptions')}
            disabled={disabled}
            className={cn(part, 'w-[26px] justify-center rounded-r-lg px-0 data-[state=open]:bg-accent-tint data-[state=open]:text-accent [&_svg]:size-3.5', active ? on : off)}
            data-testid={ids.options}
          >
            <ChevronDown aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <StyledDropdownMenuContent align="end" className="min-w-[210px]">
          <StyledDropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={active && listOpen}
            onSelect={onToggleList}
            data-testid={ids.showAll}
          >
            <List />
            <span className="flex-1">{t('artifacts.browser.showAllComments')}</span>
            {active && listOpen && <Check className="size-4 text-accent" aria-hidden />}
          </StyledDropdownMenuItem>
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

// ============================================================
// Pins (inside the scrolling content, so they move with it)
// ============================================================

/** Runs `redraw` when a part may stand elsewhere: something in the content scrolled, another tab or slide is shown, new rows are drawn. */
function useContentMoves(contentRef: React.RefObject<HTMLElement | null>, redraw: () => void) {
  React.useEffect(() => {
    const root = contentRef.current
    if (!root) return
    // Captured: a sheet scrolls in a box of its own, and a scroll event does not bubble
    root.addEventListener('scroll', redraw, { passive: true, capture: true })
    const size = new ResizeObserver(redraw)
    size.observe(root)
    const drawn = new MutationObserver(redraw)
    drawn.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-current-slide-id', 'data-sheet-tab'] })
    return () => {
      root.removeEventListener('scroll', redraw, { capture: true })
      size.disconnect()
      drawn.disconnect()
    }
  }, [contentRef, redraw])
}

/** Brings a comment's part into view in a sheet or a deck: another tab or slide may be shown, its cell scrolled away. */
export function showCommentPart(root: HTMLElement | null, artifact: ArtifactConfig, commentId: string) {
  const target = commentRows(artifact, artifact.currentVersion).find(row => row.comment.id === commentId)?.comment.target
  if (!target) return
  if (target.kind === 'element' || target.kind === 'region') {
    if (target.shown) showPart(root, target.shown)
  } else if (target.kind === 'part' && target.selection.kind === 'cells') {
    const { range, sheet } = target.selection as Extract<ArtifactSelection, { kind: 'cells' }>
    showPart(root, { range, ...(sheet ? { sheet } : {}) })
  }
}

/** Where a comment's part stands now, in the content's own pixels: `null` while it is not in view, else at least the place kept with it. */
function commentPlace(root: HTMLElement | null, comment: ArtifactComment): ArtifactComment['at'] | null {
  const now = root ? commentPartNow(root, comment.target) : undefined
  if (now === null) return null
  return root && now ? { ...contentBox(root, now), viewWidth: root.clientWidth } : comment.at
}

export function ArtifactCommentPins({ artifact, shown, contentRef, focused, onFocus }: {
  artifact: ArtifactConfig
  shown: number
  contentRef: React.RefObject<HTMLElement | null>
  focused: string | null
  onFocus: (id: string) => void
}) {
  const { t } = useTranslation()
  const rows = commentRows(artifact, shown)
  const [, redraw] = React.useReducer((n: number) => n + 1, 0)
  React.useLayoutEffect(redraw, [redraw])
  useContentMoves(contentRef, redraw)
  const root = contentRef.current
  return (
    <div className="pointer-events-none absolute left-0 top-0 z-10 h-0 w-0" data-testid="artifact-comment-pins">
      {rows.map(row => {
        const place = pinPlace(commentPlace(root, row.comment) ?? undefined, root?.clientWidth ?? 0)
        if (!place) return null
        return (
          <button
            key={row.comment.id}
            type="button"
            className={cn(
              'pointer-events-auto absolute flex h-[1.375rem] min-w-[22px] -translate-y-full items-center justify-center rounded-[11px_11px_11px_3px] border-2 px-1 text-[0.6875rem] font-semibold leading-none tabular-nums shadow-elev-2 transition-transform hover:scale-[1.15] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              pinColours(row.status, true),
              focused === row.comment.id && 'scale-[1.15]',
            )}
            style={{ left: place.left, top: place.top }}
            aria-label={t('artifacts.comments.pin', { n: row.number, status: t(commentStatusLabel(row).key, commentStatusLabel(row).values) })}
            onClick={(e) => { e.stopPropagation(); onFocus(row.comment.id) }}
            data-testid="artifact-comment-pin"
            data-comment-id={row.comment.id}
            data-comment-number={row.number}
            data-status={row.status}
          >
            {row.number}
          </button>
        )
      })}
    </div>
  )
}

// ============================================================
// Picking a place, and the comment box
// ============================================================

interface Pick {
  target: ArtifactCommentTarget
  /** The element's tag, for the card's `<p> “…”` */
  tag?: string
  /** The part picked, in the content's own pixels (scrolled parts included): its box, the card's place, the pin */
  at: ArtifactCommentRect
}

const COMPOSER_WIDTH = 330
const COMPOSER_HEIGHT = 160
const PIN = '[data-testid="artifact-comment-pin"]'
/** The deck's rows of small slides and the sheet's tabs: they show another part, and are no part themselves. */
const PART_NAV = '[data-part-nav]'

/** A point in the content's own pixels (scrolled parts included). */
function contentPoint(root: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
  const rect = root.getBoundingClientRect()
  return { x: clientX - rect.left + root.scrollLeft, y: clientY - rect.top + root.scrollTop }
}

/** An element's box in the content's own pixels. */
function contentBox(root: HTMLElement, rect: ScreenBox): ArtifactCommentRect {
  const a = contentPoint(root, rect.left, rect.top)
  return { x: Math.round(a.x), y: Math.round(a.y), width: Math.round(rect.width), height: Math.round(rect.height) }
}

/**
 * Where the card stands beside a box (both in the bounds' pixels), as the Coding Agent's: right of
 * it, else left of it, else under or over it; always inside.
 */
export function placeBeside(
  box: { left: number; top: number; width: number; height: number },
  room: { width: number; height: number },
  card: { width: number; height: number } = { width: COMPOSER_WIDTH, height: COMPOSER_HEIGHT },
): { left: number; top: number } {
  const width = Math.min(card.width, room.width - 16)
  const right = box.left + box.width
  const bottom = box.top + box.height
  let x = right + 10
  let y = box.top
  if (x + width > room.width - 8) x = box.left - width - 10
  if (x < 8) {
    x = Math.min(Math.max(8, box.left), room.width - width - 8)
    y = bottom + 8 + card.height <= room.height - 8 ? bottom + 8 : box.top - card.height - 8
  }
  y = Math.max(8, Math.min(y, room.height - card.height - 8))
  return { left: Math.round(Math.max(8, x)), top: Math.round(y) }
}

/** The pick script's message to every page frame drawn in `root` (`page-pick.ts`). */
function tellFrames(root: HTMLElement | null, message: Record<string, unknown>): void {
  if (!root) return
  for (const frame of Array.from(root.querySelectorAll('iframe'))) {
    try { frame.contentWindow?.postMessage({ type: PAGE_PICK_MESSAGE, ...message }, '*') } catch { /* a frame going away */ }
  }
}

/** The element a pointer event is on, inside `root` (never `root` itself, a pin or the app's own parts). */
function pickableAt(root: HTMLElement, target: EventTarget | null): Element | null {
  const node = target as Node | null
  const element = node && node.nodeType === 1 ? (node as Element) : node?.parentElement ?? null
  if (!element || element === root || !root.contains(element) || element.closest(PIN) || element.closest(PART_NAV)) return null
  return element
}

/**
 * The picture under the pointer that is drawn in a frame of its own (an svg). Its frame runs no script that could point
 * in it, and it would keep the pointer: `data-commenting` on `root` takes that away, and the picture is picked whole.
 */
function pictureAt(root: HTMLElement, x: number, y: number): Element | null {
  return Array.from(root.querySelectorAll('iframe')).find(frame => {
    const box = frame.getBoundingClientRect()
    return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
  }) ?? null
}

/** What a comment on `element` says it is on: a picture's frame is the picture, by its name. */
function elementTarget(element: Element, root: HTMLElement): { selector: string; text: string; tag: string } {
  if (element instanceof HTMLIFrameElement) return { selector: 'svg', text: element.title, tag: 'svg' }
  const words = element instanceof HTMLImageElement ? element.alt : element.textContent ?? ''
  return { selector: cssPath(element, root), text: words.replace(/\s+/g, ' ').trim().slice(0, 300), tag: element.tagName.toLowerCase() }
}

/**
 * Comment mode, as the Nexgile Coding Agent's (AR-9): the part under the pointer is boxed in teal, a
 * click picks it (the card says `<p> “its words”`), a drag picks an area ("A region, 300 × 120"),
 * and the creation's own clicks do nothing meanwhile, except those that show another slide or another
 * tab of a sheet: a review goes through all of them. A page or an app is drawn in its own frame, so
 * there its pick script does the pointing (`{ mode: 'comment' }`); anything else is drawn here. The
 * card stands beside what was picked, which stays boxed until the card closes.
 */
export function ArtifactCommentCapture({ workspaceId, artifact, version, contentRef, boundsRef, besideSessionId, focused, onFocus, readOnly = false }: {
  workspaceId: string
  artifact: ArtifactConfig
  /** The version shown: comments are made on it. */
  version: number
  contentRef: React.RefObject<HTMLElement | null>
  boundsRef: React.RefObject<HTMLElement | null>
  besideSessionId?: string
  /** The comment whose pin (or row in All comments) was chosen: its card stands beside it */
  focused: string | null
  onFocus: (id: string | null) => void
  /** A viewer of a shared workspace: the pins and their cards only, nothing is picked */
  readOnly?: boolean
}) {
  const { t } = useTranslation()
  const sentToast = useSentToast()
  const [pick, setPick] = React.useState<Pick | null>(null)
  const [hover, setHover] = React.useState<ArtifactCommentRect | null>(null)
  const [text, setText] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  // Redraws the boxes and the card as the content scrolls or changes size
  const [, redraw] = React.useReducer((n: number) => n + 1, 0)
  const inFrame = commentInFrame(artifact.type)
  const pickRef = React.useRef(pick)
  pickRef.current = pick
  const actions = useCommentActions(workspaceId, artifact.id, besideSessionId)
  const focusedRow = focused ? commentRows(artifact, version).find(row => row.comment.id === focused) ?? null : null
  const onFocusRef = React.useRef(onFocus)
  onFocusRef.current = onFocus
  // Something picked on the creation: a pin's card gives way to the new comment's
  React.useEffect(() => {
    if (pick) onFocusRef.current(null)
  }, [pick])

  const viewWidth = () => contentRef.current?.clientWidth ?? 0

  const cancel = React.useCallback(() => {
    setPick(null)
    setHover(null)
    setText('')
    tellFrames(contentRef.current, { clear: true })
  }, [contentRef])

  // Cancel, Escape and a pin that was pressed: what was typed comes back with Undo, on the part it was about
  const textRef = React.useRef(text)
  textRef.current = text
  const drop = React.useCallback(() => {
    const was = { pick: pickRef.current, text: textRef.current }
    cancel()
    if (was.pick && was.text.trim().length >= ASK_FROM_CHARS) {
      toastWithUndo(t('artifacts.comments.dropped'), () => { setPick(was.pick); setText(was.text) }, { id: `artifact-comment:${artifact.id}` })
    }
  }, [cancel, artifact.id, t])
  const dropRef = React.useRef(drop)
  dropRef.current = drop

  // Another version or artifact: start over
  React.useEffect(() => {
    setPick(null)
    setHover(null)
    setText('')
  }, [artifact.id, version])

  // A pin (or a row of All comments) chosen: its card opens, and a comment being written gives way
  React.useEffect(() => {
    if (focused && pickRef.current) dropRef.current()
  }, [focused])

  // Escape closes a pin's card before anything else
  React.useEffect(() => {
    if (!focusedRow) return
    return getDismissibleLayerBridge()?.registerLayer({ id: 'artifact-comment-card', type: 'custom', priority: 200, close: () => onFocusRef.current(null) })
  }, [focusedRow])

  // The content scrolls or changes size: the boxes and the card move with it
  useContentMoves(contentRef, redraw)

  // ── A page or an app: its frame's pick script points ──
  React.useEffect(() => {
    if (!inFrame || readOnly) return
    const root = contentRef.current
    tellFrames(root, { mode: 'comment' })
    const frameOf = (source: MessageEventSource | null) =>
      Array.from(contentRef.current?.querySelectorAll('iframe') ?? []).find(frame => frame.contentWindow === source) ?? null
    // A box in a frame's view, in the content's own pixels (the frame may be drawn zoomed)
    const fromFrame = (frame: HTMLIFrameElement, rect: PageRect): ArtifactCommentRect | null => {
      const content = contentRef.current
      if (!content) return null
      const box = frame.getBoundingClientRect()
      const scale = frame.offsetWidth ? box.width / frame.offsetWidth : 1
      return contentBox(content, { left: box.left + rect.x * scale, top: box.top + rect.y * scale, width: rect.width * scale, height: rect.height * scale })
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | null
      if (!data || data.type !== PAGE_PICK_MESSAGE) return
      const frame = frameOf(event.source)
      if (!frame) return
      if (data.hello) {
        try { frame.contentWindow?.postMessage({ type: PAGE_PICK_MESSAGE, mode: 'comment' }, '*') } catch { /* a frame going away */ }
        return
      }
      if (data.cancel) {
        dropRef.current()
        return
      }
      const moved = parsePageRect(data.moved)
      if (moved) {
        const at = fromFrame(frame, moved)
        if (at) setPick(current => (current ? { ...current, at } : current))
        return
      }
      const region = parsePageRect(data.region)
      if (region) {
        const at = fromFrame(frame, region)
        if (at) setPick({ target: { kind: 'region' }, at })
        return
      }
      const picked = parsePagePick(data.picked)
      if (!picked) return
      const at = fromFrame(frame, picked.rect)
      if (!at) return
      setPick({
        target: { kind: 'element', selector: picked.selector ?? picked.tag, text: picked.text },
        tag: picked.tag,
        at,
      })
    }
    window.addEventListener('message', onMessage)
    return () => {
      window.removeEventListener('message', onMessage)
      tellFrames(root, { mode: 'off' })
    }
  }, [inFrame, readOnly, contentRef])

  // ── Anything else: drawn here, so the pointer is read here, before the creation gets it ──
  React.useEffect(() => {
    if (inFrame || readOnly) return
    const root = contentRef.current
    if (!root) return
    let drag: { start: { x: number; y: number }; element: Element | null; moved: boolean } | null = null
    root.setAttribute('data-commenting', '')
    const elementAt = (e: PointerEvent) => pictureAt(root, e.clientX, e.clientY) ?? pickableAt(root, e.target)

    const swallow = (e: Event) => {
      const target = e.target as Element | null
      if (target?.closest?.(PIN)) return
      if (target?.closest?.(PART_NAV)) {
        // The card goes with the part it stood beside; the words typed in it stay for the next pick
        if (e.type === 'click') setPick(null)
        return
      }
      e.preventDefault()
      e.stopPropagation()
    }
    const onMove = (e: PointerEvent) => {
      if (drag) {
        const now = contentPoint(root, e.clientX, e.clientY)
        const box = boxFrom(drag.start, now)
        if (box.width > DRAG_THRESHOLD || box.height > DRAG_THRESHOLD) drag.moved = true
        if (drag.moved) setHover(box)
        return
      }
      // While the card stands beside a part, that part stays boxed
      if (pickRef.current) return
      const element = elementAt(e)
      setHover(element ? contentBox(root, element.getBoundingClientRect()) : null)
    }
    const onUp = (e: PointerEvent) => {
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      const started = drag
      drag = null
      if (!started) return
      if (started.moved) {
        const box = boxFrom(started.start, contentPoint(root, e.clientX, e.clientY))
        setHover(null)
        const cells = sheetCellsBetween(started.element, pickableAt(root, e.target))
        setPick({ target: cells ? { kind: 'part', selection: cells } : { kind: 'region', shown: shownPart(root) }, at: box })
        return
      }
      const element = started.element
      if (!element) return
      setHover(null)
      const cell = sheetCellAt(element)
      if (cell) {
        setPick({ target: { kind: 'part', selection: cell }, at: contentBox(root, element.getBoundingClientRect()) })
        return
      }
      const { tag, ...target } = elementTarget(element, root)
      setPick({
        target: { kind: 'element', ...target, shown: shownPart(root) },
        tag,
        at: contentBox(root, element.getBoundingClientRect()),
      })
    }
    const onDown = (e: PointerEvent) => {
      const target = e.target as Element | null
      if (e.button !== 0 || target?.closest?.(PIN) || target?.closest?.(PART_NAV)) return
      e.preventDefault()
      e.stopPropagation()
      window.getSelection()?.removeAllRanges()
      drag = { start: contentPoint(root, e.clientX, e.clientY), element: elementAt(e), moved: false }
      window.addEventListener('pointermove', onMove, true)
      window.addEventListener('pointerup', onUp, true)
    }
    const onLeave = () => { if (!drag && !pickRef.current) setHover(null) }
    root.addEventListener('pointerdown', onDown, true)
    root.addEventListener('pointermove', onMove, true)
    root.addEventListener('pointerleave', onLeave)
    // The creation's own clicks, words selected and forms do nothing while commenting
    const swallowed = ['mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'selectstart', 'submit'] as const
    for (const name of swallowed) root.addEventListener(name, swallow, true)
    return () => {
      root.removeAttribute('data-commenting')
      root.removeEventListener('pointerdown', onDown, true)
      root.removeEventListener('pointermove', onMove, true)
      root.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('pointermove', onMove, true)
      window.removeEventListener('pointerup', onUp, true)
      for (const name of swallowed) root.removeEventListener(name, swallow, true)
    }
  }, [inFrame, readOnly, contentRef])

  const submit = React.useCallback(async (send: 'now' | 'hold') => {
    if (!pick || !text.trim() || busy) return
    setBusy(true)
    try {
      const added = await window.electronAPI.addArtifactComment(workspaceId, {
        id: artifact.id,
        version,
        text: text.trim(),
        target: pick.target,
        at: { ...pick.at, viewWidth: viewWidth() },
        send,
        ...(besideSessionId ? { fromSessionId: besideSessionId } : {}),
      })
      if (send === 'now') sentToast(added.sent, besideSessionId)
      cancel()
    } catch (err) {
      // Refused before it was kept (the secret check, its words): not saved; otherwise kept, held, but not sent
      const message = errorText(err)
      const kept = send === 'now' && !/Nothing was saved|Write the comment|holds at most|no such (artifact|creation)|has no version/i.test(message)
      toast.error(kept ? t('artifacts.comments.failed') : t('artifacts.comments.saveFailed'), { description: message })
    } finally {
      setBusy(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pick, text, busy, workspaceId, artifact.id, version, besideSessionId, sentToast, cancel, t])

  // A box in the content's pixels, in the bounds' (where the boxes and the card are drawn)
  const root = contentRef.current
  const bounds = boundsRef.current
  const inBounds = (at: ArtifactCommentRect) => {
    if (!root || !bounds) return null
    const r = root.getBoundingClientRect()
    const b = bounds.getBoundingClientRect()
    return { left: r.left - b.left + at.x - root.scrollLeft, top: r.top - b.top + at.y - root.scrollTop, width: at.width, height: at.height }
  }
  // A card never stands under All comments, as the Coding Agent's
  const list = bounds?.parentElement?.querySelector<HTMLElement>('[data-testid="artifact-comments-list"]')
  const room = bounds
    ? { width: list ? Math.min(bounds.clientWidth, list.getBoundingClientRect().left - bounds.getBoundingClientRect().left) : bounds.clientWidth, height: bounds.clientHeight }
    : null
  // A pin's card: beside the part its comment is on (made at another width, scaled as its pin is)
  const focusedAt = focusedRow && !pick ? commentPlace(root, focusedRow.comment) : undefined
  const focusedBox = focusedAt
    ? inBounds((() => {
        const scale = focusedAt.viewWidth > 0 && viewWidth() > 0 ? viewWidth() / focusedAt.viewWidth : 1
        return { x: focusedAt.x * scale, y: focusedAt.y, width: focusedAt.width * scale, height: focusedAt.height }
      })())
    : null
  // The part picked, or the pin's card's part, is boxed; the frame boxes what is picked in it itself
  const pickNow = pick && root ? commentPartNow(root, pick.target) : undefined
  const pickedBox = pick ? inBounds(root && pickNow ? contentBox(root, pickNow) : pick.at) : null
  const boxed = pick ? (inFrame || pickNow === null ? null : pickedBox) : focusedBox && (focusedBox.width > 0 || focusedBox.height > 0) ? focusedBox : hover && !inFrame ? inBounds(hover) : null
  const place = pickedBox && room ? placeBeside(pickedBox, room) : null
  const cardPlace = focusedRow && !pick && room
    ? focusedBox
      ? placeBeside(focusedBox, room)
      : { left: Math.max(8, room.width - COMPOSER_WIDTH - 12), top: 12 }
    : null

  return (
    <>
      {boxed && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-30 rounded border-2 border-accent bg-accent/10"
          style={{ left: boxed.left, top: boxed.top, width: Math.max(1, boxed.width), height: Math.max(1, boxed.height) }}
          data-testid="artifact-comment-box"
        />
      )}
      {focusedRow && cardPlace && (
        <div
          role="dialog"
          aria-label={t('artifacts.comments.pin', { n: focusedRow.number, status: t(commentStatusLabel(focusedRow).key, commentStatusLabel(focusedRow).values) })}
          className="absolute z-40 rounded-2xl border border-foreground/[0.13] bg-background p-1 text-[0.875rem] text-foreground shadow-modal-small"
          style={{ top: cardPlace.top, left: cardPlace.left, width: `min(${COMPOSER_WIDTH}px, calc(100% - 16px))` }}
          data-testid="artifact-comment-card"
          data-comment-id={focusedRow.comment.id}
        >
          <ul className="m-0 list-none p-0">
            <CommentListRow
              row={focusedRow}
              shown={version}
              focused
              onFocus={() => {}}
              onSend={() => void actions.send([focusedRow.comment.id])}
              onDelete={() => { void actions.remove(focusedRow).then(isGone => { if (isGone) onFocusRef.current(null) }) }}
              busy={actions.busy}
              readOnly={readOnly}
              onClose={() => onFocus(null)}
            />
          </ul>
        </div>
      )}
      {pick && place && (
        <CommentComposerCard
          top={place.top}
          left={place.left}
          text={text}
          onText={setText}
          busy={busy}
          on={pick.target.kind === 'region'
            ? t('artifacts.comments.regionSize', { size: `${Math.round(pick.at.width)} × ${Math.round(pick.at.height)}` })
            : pick.target.kind === 'element'
              ? elementLabel(pick.tag, pick.target)
              : t('artifacts.comments.on', { what: commentTargetLabel(pick.target) })}
          targetKind={pick.target.kind}
          onCancel={drop}
          onHold={() => void submit('hold')}
          onSend={() => void submit('now')}
        />
      )}
    </>
  )
}

/** An element's tag from the last step of its CSS path (`div > h2:nth-of-type(2)` → `h2`). */
function tagOfSelector(selector: string): string | undefined {
  return /^([a-z][a-z0-9-]{0,39})/i.exec(selector.split('>').pop()?.trim() ?? '')?.[1]?.toLowerCase()
}

/** What a kept comment is on, as the Coding Agent says it: `<h2> “Risks”`, "A region, 160 × 70", or the part. */
function commentOnLabel(comment: { target: ArtifactCommentTarget; at?: ArtifactCommentRect }, t: ReturnType<typeof useTranslation>['t']): string {
  const target = comment.target
  if (target.kind === 'element') return elementLabel(tagOfSelector(target.selector), target)
  if (target.kind === 'region' && comment.at && (comment.at.width > 0 || comment.at.height > 0)) {
    return t('artifacts.comments.regionSize', { size: `${Math.round(comment.at.width)} × ${Math.round(comment.at.height)}` })
  }
  return commentTargetLabel(target)
}

/** What the card says an element comment is on, as the Coding Agent's: `<p> “its words”` (its path when it has none). */
export function elementLabel(tag: string | undefined, target: { selector: string; text: string }): string {
  const name = tag ? `<${tag.slice(0, 20)}> ` : ''
  return name + (target.text ? `“${target.text.slice(0, 120)}”` : target.selector.slice(0, 120))
}

/**
 * The comment card, as the Nexgile Coding Agent's: the person's initial, the field, what the
 * comment is on, then **Cancel**, **Add to the review** and the round **Send now**. Placed at
 * `top`/`left` in the nearest positioned ancestor. Shared by Creations and a delivered page's preview.
 */
export function CommentComposerCard({ top, left, text, onText, busy, on, targetKind, onCancel, onHold, onSend }: {
  top: number
  left: number
  text: string
  onText: (text: string) => void
  busy: boolean
  /** What the comment is on, as the card names it under the field */
  on: string
  targetKind?: string
  onCancel: () => void
  onHold: () => void
  onSend: () => void
}) {
  const { t } = useTranslation()
  const ready = !!text.trim() && !busy
  return (
    <form
      role="dialog"
      aria-label={t('artifacts.comments.composerLabel')}
      className="absolute z-40 rounded-2xl border border-foreground/[0.13] bg-background p-3 text-[0.875rem] text-foreground shadow-modal-small"
      style={{ top, left, width: `min(${COMPOSER_WIDTH}px, calc(100% - 16px))` }}
      onSubmit={(e) => { e.preventDefault(); if (ready) onSend() }}
      onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'TEXTAREA') e.preventDefault() }}
      data-testid="artifact-comment-composer"
      data-target-kind={targetKind}
    >
      <div className="flex items-start gap-2">
        <Avatar className="mt-1.5" />
        <div className="min-w-0 flex-1">
          <textarea
            autoFocus
            rows={1}
            value={text}
            maxLength={4000}
            onChange={(e) => {
              onText(e.target.value)
              // The field grows with the words, to 160px
              e.target.style.height = 'auto'
              e.target.style.height = `${Math.min(160, e.target.scrollHeight + 2)}px`
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); if (ready) onSend() }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel() }
            }}
            placeholder={t('artifacts.comments.placeholder')}
            aria-label={t('artifacts.comments.input')}
            className="block max-h-40 min-h-9 w-full resize-none rounded-xl border border-[color:var(--border-control)] bg-foreground/[0.05] px-3 py-2 text-[0.875rem] leading-[1.4] text-foreground transition-[background-color] placeholder:text-tertiary focus:bg-background focus-visible:outline-2 focus-visible:-outline-offset-1 focus-visible:outline-focus"
            data-testid="artifact-comment-input"
          />
          <div className="mx-0.5 mt-1.5 truncate text-[0.75rem] text-tertiary" data-testid="artifact-comment-on">
            {on}
          </div>
        </div>
      </div>
      <div className="mt-2.5 flex items-center gap-1.5">
        <button type="button" className={GHOST} onClick={onCancel} data-testid="artifact-comment-cancel">{t('common.cancel')}</button>
        <span className="flex-1" />
        <button type="button" className={GHOST} disabled={!ready} onClick={onHold} data-testid="artifact-comment-hold">
          {t('artifacts.comments.hold')}
        </button>
        <button
          type="submit"
          className="grid size-[30px] shrink-0 place-items-center rounded-full bg-accent-solid text-on-accent transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:hover:brightness-100"
          disabled={!ready}
          aria-label={t('artifacts.comments.sendNow')}
          title={t('artifacts.comments.sendNow')}
          data-testid="artifact-comment-send"
        >
          <ArrowUp className="size-4" strokeWidth={2.25} aria-hidden />
        </button>
      </div>
    </form>
  )
}

// ============================================================
// The side list
// ============================================================

/** A quiet text button of the comment cards (Cancel, Add to the review) */
const GHOST =
  'inline-flex h-[1.875rem] shrink-0 items-center rounded-lg px-3 text-[0.8125rem] font-medium whitespace-nowrap text-secondary transition-colors hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45'

/** A 28px icon button of All comments (Watch, Filter, Close, and a comment's own tools) */
const ICON =
  'grid size-7 shrink-0 place-items-center rounded-lg text-tertiary transition-colors hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4'

type CommentFilter = 'all' | 'open' | 'resolved'

/** Send (the held ones, or those named) and Delete, as All comments and a pin's card do them. */
function useCommentActions(workspaceId: string, artifactId: string, besideSessionId?: string) {
  const { t } = useTranslation()
  const sentToast = useSentToast()
  const [busy, setBusy] = React.useState(false)
  const send = React.useCallback(async (ids?: string[]) => {
    if (busy) return
    setBusy(true)
    try {
      sentToast(await window.electronAPI.sendArtifactComments(workspaceId, artifactId, ids, besideSessionId), besideSessionId)
    } catch (err) {
      toast.error(t('artifacts.comments.failed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }, [busy, workspaceId, artifactId, besideSessionId, sentToast, t])
  const remove = React.useCallback(async ({ number, comment }: { number: number; comment: { id: string; text: string } }): Promise<boolean> => {
    const words = comment.text.replace(/\s+/g, ' ').trim()
    const mayGo = await confirmDialog({
      title: t('artifacts.comments.deleteTitle', { n: number }),
      description: t('artifacts.comments.deleteText', { words: words.length > 120 ? `${words.slice(0, 120).toWellFormed()}…` : words }),
      confirmLabel: t('common.delete'),
      destructive: true,
    })
    if (!mayGo) return false
    const { id } = comment
    try {
      await window.electronAPI.deleteArtifactComment(workspaceId, artifactId, id)
    } catch (err) {
      toast.error(t('artifacts.comments.deleteFailed'), { description: errorText(err) })
    }
    return true
  }, [workspaceId, artifactId, t])
  return { busy, send, remove }
}

/**
 * All comments: a card over the content's top right, on every surface (the side panel, the page,
 * the browser view), as the Coding Agent's, so the creation never moves or shrinks for it.
 */
export function ArtifactCommentsList({ workspaceId, artifact, shown, besideSessionId, focused, onFocus, onClose, readOnly = false }: {
  workspaceId: string
  artifact: ArtifactConfig
  shown: number
  besideSessionId?: string
  focused: string | null
  onFocus: (id: string) => void
  onClose: () => void
  /** A viewer of a shared workspace: nothing to send, delete or watch */
  readOnly?: boolean
}) {
  const { t } = useTranslation()
  const allRows = commentRows(artifact, shown)
  const held = heldCount(allRows)
  const { busy, send, remove } = useCommentActions(workspaceId, artifact.id, besideSessionId)
  const [filter, setFilter] = React.useState<CommentFilter>('all')
  const rows = filter === 'all' ? allRows : allRows.filter(row => (row.status === 'resolved') === (filter === 'resolved'))

  const watch = React.useCallback(async () => {
    try {
      await window.electronAPI.setArtifactWatched(workspaceId, artifact.id, !artifact.watched)
    } catch (err) {
      toast.error(t('artifacts.watch.failed'), { description: errorText(err) })
    }
  }, [workspaceId, artifact.id, artifact.watched, t])

  // A pin clicked: its row comes into view
  React.useEffect(() => {
    if (!focused) return
    document.querySelector(`[data-testid="artifact-comment-row"][data-comment-id="${CSS.escape(focused)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [focused])

  const empty = filter === 'open' ? t('artifacts.comments.noneOpen') : filter === 'resolved' ? t('artifacts.comments.noneResolved') : t('artifacts.comments.empty')

  return (
    <aside
      aria-label={t('artifacts.comments.title')}
      // The page area's full height, 12px in from its edges, as the Coding Agent's
      className="absolute bottom-3 right-3 top-3 z-30 flex min-h-0 w-[340px] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-2xl border border-foreground/[0.13] bg-background text-[0.875rem] text-foreground shadow-modal-small"
      data-testid="artifact-comments-list"
    >
      <div className="flex shrink-0 items-center gap-0.5 pb-1.5 pl-[18px] pr-2.5 pt-3">
        <h2 className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold leading-tight">{t('artifacts.comments.title')}</h2>
        {!readOnly && (
          <button
            type="button"
            className={cn(GHOST, 'h-7 gap-1 px-2 text-[0.75rem] [&_svg]:size-3.5', artifact.watched && 'text-accent hover:text-accent')}
            aria-pressed={Boolean(artifact.watched)}
            title={t('artifacts.watch.description')}
            onClick={() => void watch()}
            data-testid="artifact-watch"
          >
            {artifact.watched ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
            {artifact.watched ? t('artifacts.watch.watching') : t('artifacts.watch.watch')}
          </button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className={cn(ICON, filter !== 'all' && 'bg-accent-tint text-accent hover:bg-accent-tint hover:text-accent', 'data-[state=open]:bg-fill-hover')}
              aria-label={t('artifacts.comments.filter')}
              title={t('artifacts.comments.filter')}
              data-testid="artifact-comments-filter"
            >
              <ListFilter aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <StyledDropdownMenuContent align="end" className="min-w-[168px]">
            {(['all', 'open', 'resolved'] as const).map(id => (
              <StyledDropdownMenuItem key={id} role="menuitemradio" aria-checked={filter === id} onSelect={() => setFilter(id)}>
                <span className="flex-1">{t(id === 'all' ? 'artifacts.comments.filterAll' : id === 'open' ? 'artifacts.comments.filterOpen' : 'artifacts.comments.filterResolved')}</span>
                {filter === id && <Check className="size-4 text-accent" aria-hidden />}
              </StyledDropdownMenuItem>
            ))}
          </StyledDropdownMenuContent>
        </DropdownMenu>
        <button type="button" className={ICON} aria-label={t('artifacts.comments.close')} title={t('artifacts.comments.close')} onClick={onClose}>
          <X aria-hidden />
        </button>
      </div>
      {!readOnly && <p className="shrink-0 px-[18px] pb-2.5 text-[0.78125rem] leading-[1.45] text-tertiary">{t(commentsHintKey(artifact))}</p>}
      {held > 0 && !readOnly && (
        <div className="shrink-0 px-3.5 pb-1.5">
          <button
            type="button"
            className="inline-flex h-[1.875rem] w-full items-center justify-center gap-1.5 rounded-lg bg-accent-solid px-3 text-[0.8125rem] font-semibold text-on-accent transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
            disabled={busy}
            onClick={() => void send()}
            data-testid="artifact-comments-send-all"
          >
            {t('artifacts.comments.sendAll', { count: held })}
          </button>
        </div>
      )}
      <ol className="min-h-0 flex-1 overflow-auto px-2 py-1.5" data-tab-scope="local">
        {rows.length === 0 && (
          <li className="pane-empty px-3 py-6 text-center text-[0.8125rem] leading-normal text-tertiary">{empty}</li>
        )}
        {rows.map(row => (
          <CommentListRow
            key={row.comment.id}
            row={row}
            shown={shown}
            focused={focused === row.comment.id}
            onFocus={() => onFocus(row.comment.id)}
            onSend={() => void send([row.comment.id])}
            onDelete={() => void remove(row)}
            busy={busy}
            readOnly={readOnly}
          />
        ))}
      </ol>
    </aside>
  )
}

function CommentListRow({ row, shown, focused, onFocus, onSend, onDelete, busy, readOnly, onClose }: {
  row: CommentRow
  /** The version shown: a comment made on another one says which */
  shown: number
  focused: boolean
  onFocus: () => void
  onSend: () => void
  onDelete: () => void
  busy: boolean
  /** No Send and no Delete */
  readOnly: boolean
  /** In a pin's card: its ✕, and the words in full */
  onClose?: () => void
}) {
  const { t } = useTranslation()
  const ago = useAgo()
  const other = otherAuthor(row.comment.person, useMemberId())
  const status = commentStatusLabel(row)
  const dot = row.status === 'held' ? 'bg-foreground/45' : row.status === 'resolved' ? 'bg-success' : row.status === 'left-open' ? 'bg-info' : 'bg-accent-solid'
  return (
    <li
      className={cn(
        'group rounded-xl px-2.5 py-3 outline-none [&+&]:mt-0.5',
        // In All comments a row is chosen like a link; a pin's card is the comment itself
        !onClose && 'cursor-pointer transition-colors hover:bg-fill-hover focus-visible:bg-fill-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent',
        !onClose && focused && 'bg-fill-hover',
      )}
      tabIndex={onClose ? undefined : 0}
      onClick={onClose ? undefined : onFocus}
      onKeyDown={onClose ? undefined : (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onFocus() } }}
      data-testid="artifact-comment-row"
      data-comment-id={row.comment.id}
      data-status={row.status}
    >
      <div className="flex min-h-7 items-center gap-2">
        <Avatar name={other} />
        <span className="min-w-0 truncate text-[0.875rem] font-semibold" title={other} data-testid="artifact-comment-author">{other ?? t('artifacts.comments.you')}</span>
        <span className="whitespace-nowrap text-[0.8125rem] text-tertiary">{ago(row.comment.createdAt)}</span>
        <span className="flex-1" />
        <span className={cn('flex items-center gap-0.5 transition-opacity', focused ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100')}>
          {row.status === 'held' && !readOnly && (
            <button
              type="button"
              className={ICON}
              disabled={busy}
              aria-label={t('artifacts.comments.send')}
              title={t('artifacts.comments.send')}
              onClick={(e) => { e.stopPropagation(); onSend() }}
              data-testid="artifact-comment-row-send"
            >
              <Send aria-hidden />
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              className={cn(ICON, 'hover:text-destructive')}
              aria-label={t('artifacts.comments.delete', { n: row.number })}
              title={t('artifacts.comments.delete', { n: row.number })}
              onClick={(e) => { e.stopPropagation(); onDelete() }}
              data-testid="artifact-comment-delete"
            >
              <Trash2 aria-hidden />
            </button>
          )}
          {onClose && (
            <button
              type="button"
              className={ICON}
              aria-label={t('artifacts.comments.close')}
              title={t('artifacts.comments.close')}
              onClick={(e) => { e.stopPropagation(); onClose() }}
              data-testid="artifact-comment-card-close"
            >
              <X aria-hidden />
            </button>
          )}
        </span>
      </div>
      <p
        className={cn('ml-8 mt-1 whitespace-pre-wrap break-words text-[0.875rem] leading-normal', !onClose && 'line-clamp-4', row.status === 'resolved' ? 'text-tertiary' : 'text-foreground')}
        data-testid="artifact-comment-text"
      >
        {row.comment.text}
      </p>
      <div className="ml-8 mt-1 truncate text-[0.75rem] text-tertiary" data-testid="artifact-comment-row-on">{commentOnLabel(row.comment, t)}</div>
      <div className="ml-8 mt-2 flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onFocus() }}
          className={cn(
            'grid h-5 min-w-5 place-items-center rounded-[10px_10px_10px_3px] border-[1.5px] px-[5px] text-[0.6875rem] font-semibold leading-none tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pinColours(row.status, false),
          )}
          aria-label={t('artifacts.comments.showPin', { n: row.number })}
        >
          {row.number}
        </button>
        <span className="inline-flex items-center gap-[5px] whitespace-nowrap rounded-full bg-foreground/[0.06] px-2 text-[0.71875rem] leading-[1.125rem] text-secondary">
          <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', dot)} />
          <span data-testid="artifact-comment-status">{t(status.key, status.values)}</span>
        </span>
        {row.comment.version !== shown && (
          <span className="inline-flex items-center whitespace-nowrap rounded-full bg-foreground/[0.06] px-2 text-[0.71875rem] leading-[1.125rem] text-secondary">
            {t('artifacts.comments.onVersion', { n: row.comment.version })}
          </span>
        )}
      </div>
    </li>
  )
}

// ============================================================
// Watching (mounted once, in the app shell)
// ============================================================

/**
 * Watching (ART-40): a version someone else writes of a watched artifact (an agent in a chat, a
 * thread, a scheduled run) shows a notification with **Open**.
 */
export function useArtifactWatchNotices(workspaceId: string | null | undefined): void {
  const { t } = useTranslation()
  const { navigate } = useNavigation()
  React.useEffect(() => {
    if (!workspaceId) return
    const off = window.electronAPI.onArtifactsChanged((_ws, event: ArtifactChangedEvent) => {
      if (event.change !== 'updated' || !event.artifact?.watched || event.version < 2) return
      const artifact = event.artifact
      void window.electronAPI.getArtifactVersion(workspaceId, event.id, event.version).then((read) => {
        if ('error' in read || !isWatchedNewVersion(event, read.version.author)) return
        toast(t('artifacts.watch.newVersion', { name: artifact.name, n: event.version }), {
          id: `artifact-watch-${event.id}-${event.version}`,
          description: read.version.changeNote || undefined,
          action: { label: t('artifacts.watch.open'), onClick: () => navigate(routes.view.artifacts(event.id)) },
        })
      }).catch(() => {})
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [workspaceId, t, navigate])
}
