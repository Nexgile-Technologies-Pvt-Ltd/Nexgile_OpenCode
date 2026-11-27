/**
 * Comments on artifacts (ART-40, #273), in the viewer and the side panel.
 *
 * **Comments** in the header turns comment mode on. Then the person points at what is wrong:
 * selects text in a doc or code; clicks a slide, a range of cells or a design frame; clicks an
 * element or drags a region of a page, a drawing, a board or a dashboard (over a layer that
 * catches the pointer, since a page is drawn in its own frame). A card asks for the comment, in
 * the Nexgile Coding Agent's look (the person's initial, the field, what it is on): the round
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
import { ArrowUp, Check, ChevronDown, Eye, EyeOff, List, ListFilter, MessageCircle, MessageSquarePlus, Send, Trash2, X } from 'lucide-react'
import type { ArtifactChangedEvent, ArtifactCommentRect, ArtifactCommentTarget, ArtifactConfig } from '@nexgile/core/types'
import { commentTargetLabel, type ArtifactCommentsSent } from '@nexgile/shared/artifacts/comments'
import { Button, IconButton } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuTrigger,
  StyledDropdownMenuContent,
  StyledDropdownMenuItem,
} from '@/components/ui/styled-dropdown'
import { cn } from '@/lib/utils'
import { useNavigation } from '@/contexts/NavigationContext'
import { routes } from '@/lib/navigate'
import { readPartSelection, readTextSelection, textRoot } from './artifact-selection-dom'
import {
  DRAG_THRESHOLD,
  boxFrom,
  commentNeedsLayer,
  commentRows,
  commentStatusLabel,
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
function Avatar({ className }: { className?: string }) {
  const { t } = useTranslation()
  const initial = (t('artifacts.comments.you').trim().charAt(0) || '?').toUpperCase()
  return (
    <span
      aria-hidden
      className={cn('grid size-6 shrink-0 place-items-center rounded-full bg-accent-solid text-[12px] font-semibold leading-none text-on-accent', className)}
    >
      {initial}
    </span>
  )
}

/** "now", "5 min", "3 h", "2 d": how long ago `iso` was */
function useAgo() {
  const { t } = useTranslation()
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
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
  return cn('bg-accent-solid text-on-accent', onPage ? 'border-background' : 'border-accent-solid')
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
  whole: string
}

export const APP_COMMENT_SPLIT_IDS: CommentSplitTestIds = {
  toggle: 'artifact-comments-toggle',
  count: 'artifact-comments-count',
  options: 'artifact-comments-options',
  showAll: 'artifact-comments-show-all',
  whole: 'artifact-comment-whole',
}

/**
 * **Comment** and its ⌄, as the Nexgile Coding Agent's (one control in the app and the browser
 * view): Comment turns comment mode on and off and carries the open comments' count; the ⌄ holds
 * **Show all comments** and **Comment on all of it**. `label` off (a narrow bar) keeps the icon
 * and the count. `crowded` does the same in a bar whose room changes (the app's title row): classes
 * that, by its container queries, give Comment the narrow padding and take its label out of sight,
 * the label still naming it.
 */
export function CommentSplit({ active, count, listOpen, disabled, label = true, crowded, onToggle, onToggleList, onWhole, ids }: {
  active: boolean
  count: number
  listOpen: boolean
  disabled?: boolean
  label?: boolean
  crowded?: { toggle: string; label: string }
  onToggle: () => void
  onToggleList: () => void
  onWhole: () => void
  ids: CommentSplitTestIds
}) {
  const { t } = useTranslation()
  const name = count > 0 ? t('artifacts.comments.toggleCount', { count }) : t('artifacts.browser.comment')
  const on = 'bg-accent-tint text-accent hover:bg-accent-tint'
  const off = 'text-foreground hover:bg-fill-hover active:bg-fill-pressed'
  const part = 'titlebar-no-drag inline-flex h-8 items-center gap-1.5 text-[13px] font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:shrink-0'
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
            className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-accent-solid px-[5px] text-[11px] font-semibold leading-none text-on-accent tabular-nums"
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
          <StyledDropdownMenuItem onSelect={onWhole} data-testid={ids.whole}>
            <MessageSquarePlus />
            {t('artifacts.comments.whole')}
          </StyledDropdownMenuItem>
        </StyledDropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}

// ============================================================
// Pins (inside the scrolling content, so they move with it)
// ============================================================

export function ArtifactCommentPins({ artifact, shown, contentRef, focused, onFocus }: {
  artifact: ArtifactConfig
  shown: number
  contentRef: React.RefObject<HTMLElement | null>
  focused: string | null
  onFocus: (id: string) => void
}) {
  const { t } = useTranslation()
  const rows = commentRows(artifact, shown)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => {
    const root = contentRef.current
    if (!root) return
    const update = () => setWidth(root.clientWidth)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(root)
    return () => observer.disconnect()
  }, [contentRef])
  return (
    <div className="pointer-events-none absolute left-0 top-0 z-10 h-0 w-0" data-testid="artifact-comment-pins">
      {rows.map(row => {
        const place = pinPlace(row.comment.at, width)
        if (!place) return null
        return (
          <button
            key={row.comment.id}
            type="button"
            className={cn(
              'pointer-events-auto absolute flex h-[22px] min-w-[22px] -translate-y-full items-center justify-center rounded-[11px_11px_11px_3px] border-2 px-1 text-[11px] font-semibold leading-none tabular-nums shadow-elev-2 transition-transform hover:scale-[1.15] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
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
  at?: ArtifactCommentRect & { viewWidth: number }
  /** Where the box opens, in the bounds' pixels. */
  box: { top: number; left: number }
}

const COMPOSER_WIDTH = 330
const INTERACTIVE = 'button, a, input, select, textarea, [role="button"], [role="tab"], [contenteditable="true"]'

/** A point in the content's own pixels (scrolled parts included). */
function contentPoint(root: HTMLElement, clientX: number, clientY: number): { x: number; y: number } {
  const rect = root.getBoundingClientRect()
  return { x: clientX - rect.left + root.scrollLeft, y: clientY - rect.top + root.scrollTop }
}

export function ArtifactCommentCapture({ workspaceId, artifact, version, contentRef, boundsRef, besideSessionId, wholeRequest }: {
  workspaceId: string
  artifact: ArtifactConfig
  /** The version shown: comments are made on it. */
  version: number
  contentRef: React.RefObject<HTMLElement | null>
  boundsRef: React.RefObject<HTMLElement | null>
  besideSessionId?: string
  /** Bumped by the list's "Comment on the whole artifact" */
  wholeRequest: number
}) {
  const { t } = useTranslation()
  const sentToast = useSentToast()
  const [pick, setPick] = React.useState<Pick | null>(null)
  const [text, setText] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const layer = commentNeedsLayer(artifact.type)
  const pickRef = React.useRef(pick)
  pickRef.current = pick

  const boxAt = React.useCallback((clientX: number, clientY: number) => {
    const bounds = boundsRef.current?.getBoundingClientRect()
    if (!bounds) return { top: 8, left: 8 }
    const left = Math.max(8, Math.min(clientX - bounds.left, bounds.width - COMPOSER_WIDTH - 8))
    const below = clientY - bounds.top + 14
    const top = below + 170 > bounds.height ? Math.max(8, clientY - bounds.top - 180) : below
    return { top, left }
  }, [boundsRef])

  const viewWidth = () => contentRef.current?.clientWidth ?? 0

  // A doc, code, deck, sheet or design: what the person selected or clicked, read after the
  // renderer answered the click. In text, a second click soon after (a double click selecting a
  // word) replaces the first, so a word selected that way is not first taken for a point.
  React.useEffect(() => {
    if (layer) return
    const root = contentRef.current
    if (!root) return
    const text = artifact.type === 'doc' || artifact.type === 'code'
    let timer: ReturnType<typeof setTimeout> | undefined
    const onDown = () => clearTimeout(timer)
    const onUp = (e: PointerEvent) => {
      if (pickRef.current || e.button !== 0) return
      const el = e.target as Element | null
      if (el?.closest(INTERACTIVE) && !el.closest('[data-sheet-range]')) return
      const { clientX, clientY } = e
      clearTimeout(timer)
      timer = setTimeout(() => {
        const content = contentRef.current
        if (!content || pickRef.current) return
        const selected = readTextSelection(textRoot(content))
        if (selected) {
          // The last line of the selection (a selection can start at the end of the block before it)
          const lines = Array.from(selected.range.getClientRects()).filter(r => r.width > 0 && r.height > 0)
          const rect = lines.at(-1) ?? selected.range.getBoundingClientRect()
          const a = contentPoint(content, rect.left, rect.top)
          setPick({
            target: { kind: 'part', selection: selected.selection },
            at: { x: a.x, y: a.y, width: rect.width, height: rect.height, viewWidth: viewWidth() },
            box: boxAt(rect.left, rect.bottom),
          })
          return
        }
        const point = contentPoint(content, clientX, clientY)
        const part = readPartSelection(artifact.type, content)
        setPick({
          target: part ? { kind: 'part', selection: part } : { kind: 'region' },
          at: { x: point.x, y: point.y, width: 0, height: 0, viewWidth: viewWidth() },
          box: boxAt(clientX, clientY),
        })
      }, text ? 280 : 60)
    }
    root.addEventListener('pointerdown', onDown)
    root.addEventListener('pointerup', onUp)
    return () => {
      clearTimeout(timer)
      root.removeEventListener('pointerdown', onDown)
      root.removeEventListener('pointerup', onUp)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layer, contentRef, artifact.type, boxAt])

  // A page, drawing, board or dashboard: a layer over the content catches a click or a drag
  const [layerBox, setLayerBox] = React.useState<{ top: number; left: number; width: number; height: number } | null>(null)
  React.useLayoutEffect(() => {
    if (!layer) return
    let observer: ResizeObserver | undefined
    let frame = 0
    const attach = () => {
      const root = contentRef.current
      const bounds = boundsRef.current
      // The bounds are an ancestor: when comment mode mounts them anew with this layer, React sets
      // their ref only after this effect ran, so look again on the next frame (the layer never
      // showed in the side panel, so a dashboard or page could not be commented on).
      if (!root || !bounds) {
        frame = requestAnimationFrame(attach)
        return
      }
      const update = () => {
        const r = root.getBoundingClientRect()
        const b = bounds.getBoundingClientRect()
        setLayerBox({ top: r.top - b.top, left: r.left - b.left, width: r.width, height: r.height })
      }
      update()
      observer = new ResizeObserver(update)
      observer.observe(root)
      observer.observe(bounds)
    }
    attach()
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [layer, contentRef, boundsRef])

  const drag = React.useRef<{ start: { x: number; y: number }; client: { x: number; y: number } } | null>(null)
  const [dragBox, setDragBox] = React.useState<ArtifactCommentRect | null>(null)
  const layerRef = React.useRef<HTMLDivElement>(null)

  const onLayerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const root = contentRef.current
    if (!root || e.button !== 0 || pick) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { start: contentPoint(root, e.clientX, e.clientY), client: { x: e.clientX, y: e.clientY } }
  }
  const onLayerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const root = contentRef.current
    if (!root || !drag.current) return
    const now = contentPoint(root, e.clientX, e.clientY)
    const box = boxFrom(drag.current.start, now)
    setDragBox(box.width > DRAG_THRESHOLD || box.height > DRAG_THRESHOLD ? box : null)
  }
  const onLayerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const root = contentRef.current
    const started = drag.current
    drag.current = null
    setDragBox(null)
    if (!root || !started) return
    const end = contentPoint(root, e.clientX, e.clientY)
    const box = boxFrom(started.start, end)
    if (box.width > DRAG_THRESHOLD || box.height > DRAG_THRESHOLD) {
      setPick({ target: { kind: 'region' }, at: { ...box, viewWidth: viewWidth() }, box: boxAt(Math.min(started.client.x, e.clientX), Math.max(started.client.y, e.clientY)) })
      return
    }
    // A click: the element under it, when the drawing is in this page (a page's frame is its own: a point there)
    const overlay = layerRef.current
    if (overlay) overlay.style.pointerEvents = 'none'
    const under = document.elementFromPoint(e.clientX, e.clientY)
    if (overlay) overlay.style.pointerEvents = ''
    const inside = under && under !== root && root.contains(under) && under.tagName !== 'IFRAME' ? under : null
    if (inside) {
      const rect = inside.getBoundingClientRect()
      const a = contentPoint(root, rect.left, rect.top)
      setPick({
        target: { kind: 'element', selector: cssPath(inside, root), text: (inside.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) },
        at: { x: a.x, y: a.y, width: Math.min(rect.width, root.clientWidth), height: rect.height, viewWidth: viewWidth() },
        box: boxAt(e.clientX, e.clientY),
      })
      return
    }
    setPick({ target: { kind: 'region' }, at: { x: end.x, y: end.y, width: 0, height: 0, viewWidth: viewWidth() }, box: boxAt(e.clientX, e.clientY) })
  }

  // Comment on the whole artifact (from the list)
  React.useEffect(() => {
    if (wholeRequest === 0) return
    const bounds = boundsRef.current?.getBoundingClientRect()
    setPick({ target: { kind: 'whole' }, box: { top: 12, left: bounds ? Math.max(8, bounds.width - COMPOSER_WIDTH - 12) : 8 } })
  }, [wholeRequest, boundsRef])

  // Another version or artifact: start over
  React.useEffect(() => {
    setPick(null)
    setText('')
  }, [artifact.id, version])

  const cancel = React.useCallback(() => {
    setPick(null)
    setText('')
    window.getSelection()?.removeAllRanges()
  }, [])

  const submit = React.useCallback(async (send: 'now' | 'hold') => {
    if (!pick || !text.trim() || busy) return
    setBusy(true)
    try {
      const added = await window.electronAPI.addArtifactComment(workspaceId, {
        id: artifact.id,
        version,
        text: text.trim(),
        target: pick.target,
        ...(pick.at ? { at: pick.at } : {}),
        send,
        ...(besideSessionId ? { fromSessionId: besideSessionId } : {}),
      })
      if (send === 'now') sentToast(added.sent, besideSessionId)
      cancel()
    } catch (err) {
      // Refused before it was kept (the secret check, its words): not saved; otherwise kept, held, but not sent
      const message = errorText(err)
      const kept = send === 'now' && !/Nothing was saved|Write the comment|holds at most|no such artifact|has no version/i.test(message)
      toast.error(kept ? t('artifacts.comments.failed') : t('artifacts.comments.saveFailed'), { description: message })
    } finally {
      setBusy(false)
    }
  }, [pick, text, busy, workspaceId, artifact.id, version, besideSessionId, sentToast, cancel, t])

  return (
    <>
      {layer && layerBox && (
        <div
          ref={layerRef}
          className="absolute z-10 cursor-crosshair"
          style={layerBox}
          onPointerDown={onLayerDown}
          onPointerMove={onLayerMove}
          onPointerUp={onLayerUp}
          onWheel={(e) => contentRef.current?.scrollBy({ left: e.deltaX, top: e.deltaY })}
          aria-hidden
          data-testid="artifact-comment-layer"
        >
          {dragBox && contentRef.current && (
            <div
              className="pointer-events-none absolute rounded-sm border-2 border-dashed border-accent bg-accent/10"
              style={{ left: dragBox.x - contentRef.current.scrollLeft, top: dragBox.y - contentRef.current.scrollTop, width: dragBox.width, height: dragBox.height }}
            />
          )}
        </div>
      )}
      {pick && (
        <form
          role="dialog"
          aria-label={t('artifacts.comments.composerLabel')}
          className="absolute z-40 rounded-2xl border border-foreground/[0.13] bg-background p-3 text-[14px] text-foreground shadow-modal-small"
          style={{ top: pick.box.top, left: pick.box.left, width: `min(${COMPOSER_WIDTH}px, calc(100% - 16px))` }}
          onSubmit={(e) => { e.preventDefault(); void submit('now') }}
          onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'TEXTAREA') e.preventDefault() }}
          data-testid="artifact-comment-composer"
          data-target-kind={pick.target.kind}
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
                  setText(e.target.value)
                  // The field grows with the words, to 160px
                  e.target.style.height = 'auto'
                  e.target.style.height = `${Math.min(160, e.target.scrollHeight + 2)}px`
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit('now') }
                  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
                }}
                placeholder={t('artifacts.comments.placeholder')}
                aria-label={t('artifacts.comments.input')}
                className="block max-h-40 min-h-9 w-full resize-none rounded-xl border border-transparent bg-foreground/[0.05] px-3 py-2 text-[14px] leading-[1.4] text-foreground outline-none transition-colors placeholder:text-tertiary focus:border-accent focus:bg-background"
                data-testid="artifact-comment-input"
              />
              <div className="mx-0.5 mt-1.5 truncate text-[12px] text-tertiary" data-testid="artifact-comment-on">
                {t('artifacts.comments.on', { what: commentTargetLabel(pick.target) })}
              </div>
            </div>
          </div>
          <div className="mt-2.5 flex items-center gap-1.5">
            <button type="button" className={GHOST} onClick={cancel} data-testid="artifact-comment-cancel">{t('common.cancel')}</button>
            <span className="flex-1" />
            <button type="button" className={GHOST} disabled={!text.trim() || busy} onClick={() => void submit('hold')} data-testid="artifact-comment-hold">
              {t('artifacts.comments.hold')}
            </button>
            <button
              type="submit"
              className="grid size-[30px] shrink-0 place-items-center rounded-full bg-accent-solid text-on-accent transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 disabled:hover:brightness-100"
              disabled={!text.trim() || busy}
              aria-label={t('artifacts.comments.sendNow')}
              title={t('artifacts.comments.sendNow')}
              data-testid="artifact-comment-send"
            >
              <ArrowUp className="size-4" strokeWidth={2.25} aria-hidden />
            </button>
          </div>
        </form>
      )}
    </>
  )
}

// ============================================================
// The side list
// ============================================================

/** A quiet text button of the comment cards (Cancel, Add to the review) */
const GHOST =
  'inline-flex h-[30px] shrink-0 items-center rounded-lg px-3 text-[13px] font-medium whitespace-nowrap text-secondary transition-colors hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45'

/** A 28px icon button of All comments (Watch, Filter, Close, and a comment's own tools) */
const ICON =
  'grid size-7 shrink-0 place-items-center rounded-lg text-tertiary transition-colors hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4'

type CommentFilter = 'all' | 'open' | 'resolved'

/**
 * All comments: a card over the content's top right, on every surface (the side panel, the page,
 * the browser view), as the Coding Agent's, so the creation never moves or shrinks for it.
 */
export function ArtifactCommentsList({ workspaceId, artifact, shown, besideSessionId, focused, onFocus, onClose }: {
  workspaceId: string
  artifact: ArtifactConfig
  shown: number
  besideSessionId?: string
  focused: string | null
  onFocus: (id: string) => void
  onClose: () => void
}) {
  const { t } = useTranslation()
  const sentToast = useSentToast()
  const allRows = commentRows(artifact, shown)
  const held = heldCount(allRows)
  const [busy, setBusy] = React.useState(false)
  const [filter, setFilter] = React.useState<CommentFilter>('all')
  const rows = filter === 'all' ? allRows : allRows.filter(row => (row.status === 'resolved') === (filter === 'resolved'))

  const send = React.useCallback(async (ids?: string[]) => {
    if (busy) return
    setBusy(true)
    try {
      sentToast(await window.electronAPI.sendArtifactComments(workspaceId, artifact.id, ids, besideSessionId), besideSessionId)
    } catch (err) {
      toast.error(t('artifacts.comments.failed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }, [busy, workspaceId, artifact.id, besideSessionId, sentToast, t])

  const remove = React.useCallback(async (id: string) => {
    try {
      await window.electronAPI.deleteArtifactComment(workspaceId, artifact.id, id)
    } catch (err) {
      toast.error(t('artifacts.comments.deleteFailed'), { description: errorText(err) })
    }
  }, [workspaceId, artifact.id, t])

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
      className="absolute right-3 top-3 z-30 flex max-h-[calc(100%-24px)] min-h-0 w-[340px] max-w-[calc(100%-24px)] flex-col overflow-hidden rounded-2xl border border-foreground/[0.13] bg-background text-[14px] text-foreground shadow-modal-small"
      data-testid="artifact-comments-list"
    >
      <div className="flex shrink-0 items-center gap-0.5 pb-1.5 pl-[18px] pr-2.5 pt-3">
        <h2 className="min-w-0 flex-1 truncate text-[15px] font-semibold leading-tight">{t('artifacts.comments.title')}</h2>
        <button
          type="button"
          className={cn(GHOST, 'h-7 gap-1 px-2 text-[12px] [&_svg]:size-3.5', artifact.watched && 'text-accent hover:text-accent')}
          aria-pressed={Boolean(artifact.watched)}
          title={t('artifacts.watch.description')}
          onClick={() => void watch()}
          data-testid="artifact-watch"
        >
          {artifact.watched ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
          {artifact.watched ? t('artifacts.watch.watching') : t('artifacts.watch.watch')}
        </button>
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
      <p className="shrink-0 px-[18px] pb-2.5 text-[12.5px] leading-[1.45] text-tertiary">{t('artifacts.comments.hint')}</p>
      {held > 0 && (
        <div className="shrink-0 px-3.5 pb-1.5">
          <button
            type="button"
            className="inline-flex h-[30px] w-full items-center justify-center gap-1.5 rounded-lg bg-accent-solid px-3 text-[13px] font-semibold text-on-accent transition-[filter] hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45"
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
          <li className="pane-empty px-3 py-6 text-center text-[13px] leading-normal text-tertiary">{empty}</li>
        )}
        {rows.map(row => (
          <CommentListRow
            key={row.comment.id}
            row={row}
            shown={shown}
            focused={focused === row.comment.id}
            onFocus={() => onFocus(row.comment.id)}
            onSend={() => void send([row.comment.id])}
            onDelete={() => void remove(row.comment.id)}
            busy={busy}
          />
        ))}
      </ol>
    </aside>
  )
}

function CommentListRow({ row, shown, focused, onFocus, onSend, onDelete, busy }: {
  row: CommentRow
  /** The version shown: a comment made on another one says which */
  shown: number
  focused: boolean
  onFocus: () => void
  onSend: () => void
  onDelete: () => void
  busy: boolean
}) {
  const { t } = useTranslation()
  const ago = useAgo()
  const status = commentStatusLabel(row)
  const dot = row.status === 'held' ? 'bg-foreground/45' : row.status === 'resolved' ? 'bg-success' : row.status === 'left-open' ? 'bg-info' : 'bg-accent-solid'
  return (
    <li
      className={cn(
        'group cursor-pointer rounded-xl px-2.5 py-3 outline-none transition-colors hover:bg-fill-hover focus-visible:bg-fill-hover [&+&]:mt-0.5',
        focused && 'bg-fill-hover',
      )}
      tabIndex={0}
      onClick={onFocus}
      onKeyDown={(e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onFocus() } }}
      data-testid="artifact-comment-row"
      data-comment-id={row.comment.id}
      data-status={row.status}
    >
      <div className="flex min-h-7 items-center gap-2">
        <Avatar />
        <span className="whitespace-nowrap text-[14px] font-semibold">{t('artifacts.comments.you')}</span>
        <span className="whitespace-nowrap text-[13px] text-tertiary">{ago(row.comment.createdAt)}</span>
        <span className="flex-1" />
        <span className={cn('flex items-center gap-0.5 transition-opacity', focused ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100')}>
          {row.status === 'held' && (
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
        </span>
      </div>
      <p
        className={cn('ml-8 mt-1 line-clamp-4 whitespace-pre-wrap break-words text-[14px] leading-normal', row.status === 'resolved' ? 'text-tertiary' : 'text-foreground')}
        data-testid="artifact-comment-text"
      >
        {row.comment.text}
      </p>
      <div className="ml-8 mt-1 truncate text-[12px] text-tertiary">{commentTargetLabel(row.comment.target)}</div>
      <div className="ml-8 mt-2 flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onFocus() }}
          className={cn(
            'grid h-5 min-w-5 place-items-center rounded-[10px_10px_10px_3px] border-[1.5px] px-[5px] text-[11px] font-semibold leading-none tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            pinColours(row.status, false),
          )}
          aria-label={t('artifacts.comments.showPin', { n: row.number })}
        >
          {row.number}
        </button>
        <span className="inline-flex items-center gap-[5px] whitespace-nowrap rounded-full bg-foreground/[0.06] px-2 text-[11.5px] leading-[18px] text-secondary">
          <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', dot)} />
          <span data-testid="artifact-comment-status">{t(status.key, status.values)}</span>
        </span>
        {row.comment.version !== shown && (
          <span className="inline-flex items-center whitespace-nowrap rounded-full bg-foreground/[0.06] px-2 text-[11.5px] leading-[18px] text-secondary">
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
          duration: 12_000,
        })
      }).catch(() => {})
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [workspaceId, t, navigate])
}
