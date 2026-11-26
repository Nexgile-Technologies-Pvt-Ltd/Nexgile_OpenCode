/**
 * Comments on artifacts (ART-40, #273), in the viewer and the side panel.
 *
 * **Comments** in the header turns comment mode on. Then the person points at what is wrong:
 * selects text in a doc or code; clicks a slide, a range of cells or a design frame; clicks an
 * element or drags a region of a page, a drawing, a board or a dashboard (over a layer that
 * catches the pointer, since a page is drawn in its own frame). A small box asks for the comment:
 * **Send now** sends it at once, **Hold** keeps it for **Send all**, which sends the held ones
 * together as one message (`artifacts:addComment` / `artifacts:sendComments`), to whoever may
 * change the artifact.
 *
 * Comments show as numbered pins on the content and in a side list, each with its status as of the
 * version shown: held, sent, resolved in the version that answered it, or left open. The list's
 * **Watch** has a version someone else writes show a notification (`useArtifactWatchNotices`).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { Check, Eye, EyeOff, MessageSquarePlus, Send, Trash2, X } from 'lucide-react'
import type { ArtifactChangedEvent, ArtifactCommentRect, ArtifactCommentTarget, ArtifactConfig } from '@nexgile/core/types'
import { commentTargetLabel, type ArtifactCommentsSent } from '@nexgile/shared/artifacts/comments'
import { Button, IconButton } from '@/components/ui/button'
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

// ============================================================
// Header toggle
// ============================================================

export function ArtifactCommentsToggle({ artifact, shown, active, onToggle, disabled }: {
  artifact: ArtifactConfig
  shown: number
  active: boolean
  onToggle: () => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const open = commentRows(artifact, shown).filter(row => row.status === 'held' || row.status === 'sent' || row.status === 'left-open').length
  const label = open > 0 ? t('artifacts.comments.toggleCount', { count: open }) : t('artifacts.comments.toggle')
  return (
    <span className="relative inline-flex">
      <IconButton
        icon={<MessageSquarePlus />}
        aria-label={label}
        aria-pressed={active}
        tooltip
        disabled={disabled}
        onClick={onToggle}
        data-testid="artifact-comments-toggle"
      />
      {open > 0 && (
        <span
          aria-hidden
          className="pointer-events-none absolute -right-0.5 -top-0.5 min-w-3.5 rounded-full bg-accent px-1 text-center text-[10px] font-semibold leading-3.5 text-background tabular-nums"
          data-testid="artifact-comments-count"
        >
          {open}
        </span>
      )}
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
        const resolved = row.status === 'resolved'
        return (
          <button
            key={row.comment.id}
            type="button"
            className={cn(
              'pointer-events-auto absolute flex size-6 -translate-y-full translate-x-0.5 items-center justify-center rounded-full rounded-bl-none border-2 text-[11px] font-semibold tabular-nums shadow-elev-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              resolved ? 'border-success bg-background text-success' : row.status === 'held' ? 'border-accent bg-background text-accent' : 'border-accent bg-accent text-background',
              focused === row.comment.id && 'ring-2 ring-ring',
            )}
            style={{ left: place.left, top: place.top }}
            aria-label={t('artifacts.comments.pin', { n: row.number, status: t(commentStatusLabel(row).key, commentStatusLabel(row).values) })}
            onClick={(e) => { e.stopPropagation(); onFocus(row.comment.id) }}
            data-testid="artifact-comment-pin"
            data-comment-id={row.comment.id}
            data-comment-number={row.number}
            data-status={row.status}
          >
            {resolved ? <Check className="size-3.5" aria-hidden /> : row.number}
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

const COMPOSER_WIDTH = 320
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
          className="absolute z-30 flex flex-col gap-1.5 rounded-lg border border-subtle bg-background p-2 text-label-sm shadow-modal-small"
          style={{ top: pick.box.top, left: pick.box.left, width: `min(${COMPOSER_WIDTH}px, calc(100% - 16px))` }}
          onSubmit={(e) => { e.preventDefault(); void submit('now') }}
          onMouseDown={(e) => { if ((e.target as HTMLElement).tagName !== 'TEXTAREA') e.preventDefault() }}
          data-testid="artifact-comment-composer"
          data-target-kind={pick.target.kind}
        >
          <span className="truncate px-0.5 text-tertiary" data-testid="artifact-comment-on">
            {t('artifacts.comments.on', { what: commentTargetLabel(pick.target) })}
          </span>
          <textarea
            autoFocus
            rows={3}
            value={text}
            maxLength={4000}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void submit('now') }
              else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel() }
            }}
            placeholder={t('artifacts.comments.placeholder')}
            aria-label={t('artifacts.comments.input')}
            className="min-h-16 resize-none rounded-md border border-subtle bg-transparent px-2 py-1.5 text-label outline-none focus:border-accent"
            data-testid="artifact-comment-input"
          />
          <div className="flex justify-end gap-1">
            <Button type="button" variant="ghost" className="h-7 px-2" onClick={cancel} data-testid="artifact-comment-cancel">{t('common.cancel')}</Button>
            <Button type="button" variant="secondary" className="h-7 px-2" disabled={!text.trim() || busy} onClick={() => void submit('hold')} data-testid="artifact-comment-hold">
              {t('artifacts.comments.hold')}
            </Button>
            <Button type="submit" variant="primary" className="h-7 px-3" disabled={!text.trim() || busy} data-testid="artifact-comment-send">
              {t('artifacts.comments.sendNow')}
            </Button>
          </div>
        </form>
      )}
    </>
  )
}

// ============================================================
// The side list
// ============================================================

export function ArtifactCommentsList({ workspaceId, artifact, shown, besideSessionId, focused, onFocus, onCommentWhole, onClose, surface }: {
  workspaceId: string
  artifact: ArtifactConfig
  shown: number
  besideSessionId?: string
  focused: string | null
  onFocus: (id: string) => void
  onCommentWhole: () => void
  onClose: () => void
  surface: 'viewer' | 'panel'
}) {
  const { t } = useTranslation()
  const sentToast = useSentToast()
  const rows = commentRows(artifact, shown)
  const held = heldCount(rows)
  const [busy, setBusy] = React.useState(false)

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

  return (
    <aside
      aria-label={t('artifacts.comments.title')}
      className={cn('flex min-h-0 shrink-0 flex-col bg-background', surface === 'viewer' ? 'w-72 border-l border-subtle' : 'max-h-[45%] border-t border-subtle')}
      data-testid="artifact-comments-list"
    >
      <div className="flex h-10 shrink-0 items-center gap-1 px-3">
        <h2 className="min-w-0 flex-1 truncate text-label font-semibold">{t('artifacts.comments.title')}</h2>
        <Button
          type="button"
          variant="ghost"
          className={cn('h-7 gap-1 px-2 text-label-sm', artifact.watched ? 'text-foreground' : 'text-secondary')}
          aria-pressed={Boolean(artifact.watched)}
          title={t('artifacts.watch.description')}
          onClick={() => void watch()}
          data-testid="artifact-watch"
        >
          {artifact.watched ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />}
          {artifact.watched ? t('artifacts.watch.watching') : t('artifacts.watch.watch')}
        </Button>
        <IconButton icon={<X />} aria-label={t('artifacts.comments.close')} tooltip onClick={onClose} />
      </div>
      <p className="px-3 pb-2 text-label-sm text-tertiary">{t('artifacts.comments.hint')}</p>
      <ol className="min-h-0 flex-1 overflow-auto px-2" data-tab-scope="local">
        {rows.length === 0 && (
          <li className="pane-empty px-1 py-3 text-label-sm text-tertiary">{t('artifacts.comments.empty')}</li>
        )}
        {rows.map(row => (
          <CommentListRow
            key={row.comment.id}
            row={row}
            focused={focused === row.comment.id}
            onFocus={() => onFocus(row.comment.id)}
            onSend={() => void send([row.comment.id])}
            onDelete={() => void remove(row.comment.id)}
            busy={busy}
          />
        ))}
      </ol>
      <div className="flex shrink-0 items-center gap-1 border-t border-subtle px-2 py-2">
        <Button type="button" variant="ghost" className="h-7 gap-1 px-2 text-label-sm" onClick={onCommentWhole} data-testid="artifact-comment-whole">
          <MessageSquarePlus className="size-3.5" aria-hidden />
          {t('artifacts.comments.whole')}
        </Button>
        <Button
          type="button"
          variant="primary"
          className="ml-auto h-7 gap-1 px-2.5 text-label-sm"
          disabled={held === 0 || busy}
          onClick={() => void send()}
          data-testid="artifact-comments-send-all"
        >
          <Send className="size-3.5" aria-hidden />
          {t('artifacts.comments.sendAll', { count: held })}
        </Button>
      </div>
    </aside>
  )
}

function CommentListRow({ row, focused, onFocus, onSend, onDelete, busy }: {
  row: CommentRow
  focused: boolean
  onFocus: () => void
  onSend: () => void
  onDelete: () => void
  busy: boolean
}) {
  const { t } = useTranslation()
  const status = commentStatusLabel(row)
  return (
    <li
      className={cn('group flex gap-2 rounded-md px-1.5 py-2', focused && 'bg-foreground/5')}
      data-testid="artifact-comment-row"
      data-comment-id={row.comment.id}
      data-status={row.status}
    >
      <button
        type="button"
        onClick={onFocus}
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          row.status === 'resolved' ? 'bg-success/15 text-success' : 'bg-accent/15 text-accent',
        )}
        aria-label={t('artifacts.comments.showPin', { n: row.number })}
      >
        {row.number}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-label-sm text-tertiary">
          <span className="min-w-0 truncate">{commentTargetLabel(row.comment.target)}</span>
          <span aria-hidden>·</span>
          <span className="shrink-0">{t('artifacts.comments.onVersion', { n: row.comment.version })}</span>
        </div>
        <p className={cn('whitespace-pre-wrap break-words text-label', row.status === 'resolved' ? 'text-secondary' : 'text-foreground')} data-testid="artifact-comment-text">
          {row.comment.text}
        </p>
        <div className="mt-1 flex items-center gap-1">
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-[11px] leading-4 font-medium',
              row.status === 'resolved' ? 'bg-success/15 text-success' : row.status === 'held' ? 'bg-foreground/8 text-secondary' : row.status === 'left-open' ? 'bg-info/15 text-info' : 'bg-accent/15 text-accent',
            )}
            data-testid="artifact-comment-status"
          >
            {t(status.key, status.values)}
          </span>
          <span className="ml-auto flex items-center gap-0.5">
            {row.status === 'held' && (
              <Button type="button" variant="ghost" className="h-6 px-1.5 text-label-sm" disabled={busy} onClick={onSend} data-testid="artifact-comment-row-send">
                {t('artifacts.comments.send')}
              </Button>
            )}
            <IconButton icon={<Trash2 />} size="sm" aria-label={t('artifacts.comments.delete', { n: row.number })} onClick={onDelete} data-testid="artifact-comment-delete" />
          </span>
        </div>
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
