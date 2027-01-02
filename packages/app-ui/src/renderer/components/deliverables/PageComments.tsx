/**
 * Comments on a delivered page (an .html file a turn wrote), as Creations' and the Nexgile Coding
 * Agent's (AR-9). **Comment** in the preview's bar turns comment mode on: the element under the
 * pointer gets the teal box, a click picks it and a drag picks an area, and the page's own clicks do
 * nothing meanwhile (the frame's own script, `page-pick.ts` in comment mode, as a creation's page).
 * The comment card opens beside what was picked, which stays boxed: **Send now** sends that comment
 * to the chat; **Add to the review** keeps it, per file, in the review store Markdown Review uses,
 * until **Send the review** sends the held ones as one message.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { MessageCircle, Send, Trash2 } from 'lucide-react'
import { PAGE_PICK_MESSAGE, PAGE_PICK_SCRIPT, parsePagePick, parsePageRect, type PagePick, type PageRect } from '@nexgile/shared/artifacts/page-pick'
import { hostNow } from '@nexgile/ui/host-clock'
import { Button } from '@/components/ui/button'
import { ASK_FROM_CHARS } from '@/lib/typed-words'
import { toastWithUndo } from '@/lib/undo-toast'
import { cn } from '@/lib/utils'
import { getDismissibleLayerBridge } from '@/lib/dismissible-layer-bridge'
import { formatReviewCommentsMessage, reviewCommentStore, type ReviewComment } from '@/lib/markdown-review'
import { CommentComposerCard, elementLabel, placeBeside } from '../artifacts/ArtifactComments'

export type SendToAgent = (message: string) => Promise<void> | void

/** The page with the picking script before its `</body>`; the script idles until comment mode starts it. */
export function withPagePick(html: string): string {
  const at = html.toLowerCase().lastIndexOf('</body>')
  return at >= 0 ? html.slice(0, at) + PAGE_PICK_SCRIPT + html.slice(at) : html + PAGE_PICK_SCRIPT
}

/** The comments held for the review of `filePath`, kept current. */
export function useHeldPageComments(filePath: string): ReviewComment[] {
  return React.useSyncExternalStore(reviewCommentStore.subscribe, () => reviewCommentStore.get(filePath))
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** What was picked on the page: an element (a click), or an area (a drag); `rect` is in the frame's view. */
export type PagePicked = { kind: 'element'; pick: PagePick; rect: PageRect } | { kind: 'region'; rect: PageRect }

/** A picked element or area as a review comment. */
export function pageComment(picked: PagePicked, note: string, now = hostNow()): ReviewComment {
  const base = { id: `${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`, note: note.trim(), createdAt: now }
  if (picked.kind === 'region') {
    return { ...base, quote: '', occurrence: 0, area: { width: Math.round(picked.rect.width), height: Math.round(picked.rect.height) } }
  }
  return { ...base, quote: picked.pick.words ?? picked.pick.text, occurrence: picked.pick.occurrence, element: picked.pick.tag }
}

// ============================================================
// The bar: Comment, and the review
// ============================================================

/** **Comment** (with the held comments' count), and **Send the review** once one is held. */
export function PageCommentControls({ filePath, active, disabled, onToggle, onSendToAgent }: {
  filePath: string
  active: boolean
  disabled?: boolean
  onToggle: () => void
  onSendToAgent: SendToAgent
}) {
  const { t } = useTranslation()
  const held = useHeldPageComments(filePath)
  const [sending, setSending] = React.useState(false)

  const sendReview = async () => {
    if (held.length === 0 || sending) return
    setSending(true)
    try {
      await onSendToAgent(formatReviewCommentsMessage(filePath, held))
      reviewCommentStore.set(filePath, [])
      toast.success(t('deliverables.comments.sent'), { description: t('artifacts.comments.sentCount', { count: held.length }) })
    } catch (err) {
      toast.error(t('artifacts.comments.failed'), { description: errorText(err) })
    } finally {
      setSending(false)
    }
  }

  const discard = () => {
    reviewCommentStore.set(filePath, [])
    // Undo gives them back, before those that were written meanwhile
    toastWithUndo(t('deliverables.comments.discarded'), () => {
      const now = reviewCommentStore.get(filePath)
      reviewCommentStore.set(filePath, [...held.filter(one => !now.some(other => other.id === one.id)), ...now])
    }, { id: `page-comments:${filePath}` })
  }

  const on = 'bg-accent-tint text-accent hover:bg-accent-tint'
  const off = 'text-foreground hover:bg-fill-hover active:bg-fill-pressed'
  return (
    <>
      {held.length > 0 && (
        <span className="inline-flex items-center gap-1">
          <Button type="button" variant="secondary" size="md" disabled={sending} onClick={() => void sendReview()} data-testid="page-comments-send-review">
            <Send className="size-3.5" />
            {t('artifacts.comments.sendAll', { count: held.length })}
          </Button>
          <button
            type="button"
            onClick={discard}
            disabled={sending}
            aria-label={t('deliverables.comments.discard')}
            title={t('deliverables.comments.discard')}
            className="grid size-8 place-items-center rounded-lg text-tertiary transition-colors hover:bg-fill-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-45 [&_svg]:size-4"
            data-testid="page-comments-discard"
          >
            <Trash2 aria-hidden />
          </button>
        </span>
      )}
      <button
        type="button"
        aria-pressed={active}
        aria-label={held.length > 0 ? t('deliverables.comments.heldCount', { count: held.length }) : undefined}
        disabled={disabled}
        onClick={onToggle}
        title={t('deliverables.comments.toggleTitle')}
        className={cn(
          'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg pl-3 pr-2.5 text-[0.8125rem] font-medium whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0',
          active ? on : off,
        )}
        data-testid="page-comments-toggle"
      >
        <MessageCircle aria-hidden />
        {t('artifacts.browser.comment')}
        {held.length > 0 && (
          <span className="grid h-[1.125rem] min-w-[18px] place-items-center rounded-full bg-accent-solid px-[5px] text-[0.6875rem] font-semibold leading-none text-on-accent tabular-nums" data-testid="page-comments-count">
            {held.length}
          </span>
        )}
      </button>
    </>
  )
}

// ============================================================
// Picking in the page, and the card
// ============================================================


/**
 * Talks to the page's pick script (comment mode) and shows the card beside what was picked.
 * Rendered in the positioned box that holds the frame, whose top left is the frame's, so the
 * frame's boxes are this box's.
 */
export function PageCommentCapture({ frameRef, boundsRef, active, filePath, onSendToAgent }: {
  frameRef: React.RefObject<HTMLIFrameElement | null>
  boundsRef: React.RefObject<HTMLElement | null>
  active: boolean
  filePath: string
  onSendToAgent: SendToAgent
}) {
  const { t } = useTranslation()
  const [picked, setPicked] = React.useState<PagePicked | null>(null)
  const [text, setText] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const activeRef = React.useRef(active)
  activeRef.current = active

  const tell = React.useCallback((message: Record<string, unknown>) => {
    try { frameRef.current?.contentWindow?.postMessage({ type: PAGE_PICK_MESSAGE, ...message }, '*') } catch { /* a frame going away */ }
  }, [frameRef])

  const close = React.useCallback(() => {
    setPicked(null)
    setText('')
    tell({ clear: true })
  }, [tell])

  // Cancel and Escape: what was typed comes back with Undo, on the part it was about
  const writtenRef = React.useRef({ picked, text })
  writtenRef.current = { picked, text }
  const cancel = React.useCallback(() => {
    const was = writtenRef.current
    close()
    if (was.picked && was.text.trim().length >= ASK_FROM_CHARS) {
      toastWithUndo(t('artifacts.comments.dropped'), () => { setPicked(was.picked); setText(was.text) }, { id: `page-comment:${filePath}` })
    }
  }, [close, filePath, t])

  // While the card is open it is the top layer, so Escape closes the card and not the preview
  const cardOpen = picked !== null
  React.useEffect(() => {
    if (!cardOpen) return
    return getDismissibleLayerBridge()?.registerLayer({ id: 'page-comment-card', type: 'custom', priority: 200, close: cancel })
  }, [cardOpen, cancel])

  // Comment mode on and off: the script points only while it is on
  React.useEffect(() => {
    tell({ mode: active ? 'comment' : 'off' })
    if (!active) {
      setPicked(null)
      setText('')
    }
  }, [active, tell])

  // What the page says: it loaded (tell it the mode), an element or an area was picked, the picked part moved, Escape
  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const frame = frameRef.current
      if (!frame || event.source !== frame.contentWindow) return
      const data = event.data as Record<string, unknown> | null
      if (!data || data.type !== PAGE_PICK_MESSAGE) return
      if (data.hello) {
        tell({ mode: activeRef.current ? 'comment' : 'off' })
        return
      }
      if (!activeRef.current) return
      if (data.cancel) {
        cancel()
        return
      }
      const moved = parsePageRect(data.moved)
      if (moved) {
        setPicked(current => (current ? { ...current, rect: moved } : current))
        return
      }
      const region = parsePageRect(data.region)
      if (region) {
        setPicked({ kind: 'region', rect: region })
        return
      }
      const pick = parsePagePick(data.picked)
      if (pick) setPicked({ kind: 'element', pick, rect: pick.rect })
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [frameRef, tell, cancel])

  const submit = async (send: 'now' | 'hold') => {
    if (!picked || !text.trim() || busy) return
    const comment = pageComment(picked, text)
    if (send === 'hold') {
      reviewCommentStore.set(filePath, [...reviewCommentStore.get(filePath), comment])
      toast.success(t('deliverables.comments.held'))
      close()
      return
    }
    setBusy(true)
    try {
      await onSendToAgent(formatReviewCommentsMessage(filePath, [comment]))
      toast.success(t('deliverables.comments.sent'))
      close()
    } catch (err) {
      toast.error(t('artifacts.comments.failed'), { description: errorText(err) })
    } finally {
      setBusy(false)
    }
  }

  if (!active) return null
  const bounds = boundsRef.current
  const box = picked ? { left: picked.rect.x, top: picked.rect.y, width: picked.rect.width, height: picked.rect.height } : null
  const place = box && bounds ? placeBeside(box, { width: bounds.clientWidth, height: bounds.clientHeight }) : null
  const on = !picked
    ? ''
    : picked.kind === 'region'
      ? t('artifacts.comments.regionSize', { size: `${Math.round(picked.rect.width)} × ${Math.round(picked.rect.height)}` })
      : elementLabel(picked.pick.tag, { selector: picked.pick.selector ?? picked.pick.tag, text: picked.pick.words ?? picked.pick.text })
  return (
    <>
      {!picked && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-3 z-30 -translate-x-1/2 rounded-full bg-foreground px-3.5 py-1.5 text-[0.78125rem] font-medium text-background shadow-modal-small"
          data-testid="page-comments-tip"
        >
          {t('deliverables.comments.tip')}
        </div>
      )}
      {picked && place && (
        <CommentComposerCard
          top={place.top}
          left={place.left}
          text={text}
          onText={setText}
          busy={busy}
          on={on}
          targetKind={picked.kind}
          onCancel={cancel}
          onHold={() => void submit('hold')}
          onSend={() => void submit('now')}
        />
      )}
    </>
  )
}
