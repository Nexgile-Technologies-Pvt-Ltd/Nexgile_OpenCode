/**
 * Reply to a message (shared `sessions/reply-to.ts` holds the rules):
 *
 * - `ChatReplyContext`: bound by a chat around its transcript. While bound, a settled answer's
 *   footer shows **Reply** (quotes the answer), the selection menu on an answer shows **Reply**
 *   (quotes the selection), and the person's own bubbles show **Reply** (quotes theirs).
 * - `ReplyComposerBar`: "Replying to …" above the message box, with the quote on one line and an X
 *   to cancel.
 * - `ReplyQuote`: the quote at the top of a sent message; a click brings the original into view.
 *
 * Every chat that replies (the chat, a thread's chat, the Workstream chat) uses these, so they all
 * read and act the same.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Reply, X } from 'lucide-react'
import { replyPreviewText, type MessageReplyRef } from '@nexgile/shared/sessions/reply-to'
import { cn } from '../../lib/utils'
import { TurnIconButton } from './turn/TurnIconButton'

export interface ChatReply {
  /** Start a reply to this message, or to the part of it the person selected */
  reply: (ref: MessageReplyRef) => void
  /** Bring a replied-to message into view (a click on a reply's quote) */
  openOriginal?: (messageId: string) => void
  /** What the chat calls the other side (the coordinator in a Workstream chat); "Assistant" when unset */
  assistantLabel?: string
}

/** Bound by a chat that can reply; no Reply anywhere without it. */
export const ChatReplyContext = React.createContext<ChatReply | null>(null)

/** Who wrote the message replied to, as the chat names them. */
export function useReplyAuthorLabel(role: MessageReplyRef['role'], assistantLabel?: string): string {
  const { t } = useTranslation()
  const context = React.useContext(ChatReplyContext)
  if (role === 'user') return t('chat.reply.you')
  return assistantLabel ?? context?.assistantLabel ?? t('chat.reply.assistant')
}

/** The Reply icon button (an answer's footer, under the person's bubble). */
export function ReplyButton({ onReply, className }: { onReply: () => void; className?: string }) {
  const { t } = useTranslation()
  return (
    <TurnIconButton
      aria-label={t('chat.reply.action')}
      tooltip
      icon={<Reply />}
      onClick={onReply}
      className={cn('turn-action-btn select-none', className)}
      data-testid="message-reply"
    />
  )
}

export interface ReplyComposerBarProps {
  replyTo: MessageReplyRef
  onCancel: () => void
  /** What the chat calls the other side; "Assistant" when unset */
  assistantLabel?: string
  className?: string
}

/** "Replying to …" above the message box: who wrote it, the quote on one line, and X to cancel. */
export function ReplyComposerBar({ replyTo, onCancel, assistantLabel, className }: ReplyComposerBarProps) {
  const { t } = useTranslation()
  const author = useReplyAuthorLabel(replyTo.role, assistantLabel)
  const preview = replyPreviewText(replyTo.text)
  return (
    <div
      className={cn('flex min-w-0 items-center gap-2 rounded-lg bg-fill-hover py-1 pr-1 pl-2.5 text-label', className)}
      data-testid="reply-composer-bar"
      data-reply-to={replyTo.messageId}
      role="group"
      aria-label={t('chat.reply.replyingTo', { name: author })}
    >
      <Reply className="size-3.5 shrink-0 text-secondary" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="text-label-sm font-medium text-secondary">
          {t(replyTo.partial ? 'chat.reply.replyingToPart' : 'chat.reply.replyingTo', { name: author })}
        </div>
        <div className="truncate text-label-sm text-tertiary" title={preview} data-testid="reply-composer-preview">{preview}</div>
      </div>
      <TurnIconButton
        aria-label={t('chat.reply.cancel')}
        tooltip
        icon={<X />}
        onClick={onCancel}
        data-testid="reply-composer-cancel"
      />
    </div>
  )
}

export interface ReplyQuoteProps {
  replyTo: MessageReplyRef
  /** Bring the original message into view (the chat's `openOriginal` when unset); no click without either */
  onOpen?: (messageId: string) => void
  /** What the chat calls the other side; "Assistant" when unset */
  assistantLabel?: string
  className?: string
}

/** The quote at the top of a sent reply: who wrote the original and its words, cut to two lines. */
export function ReplyQuote({ replyTo, onOpen: openProp, assistantLabel, className }: ReplyQuoteProps) {
  const { t } = useTranslation()
  const context = React.useContext(ChatReplyContext)
  const onOpen = openProp ?? context?.openOriginal
  const author = useReplyAuthorLabel(replyTo.role, assistantLabel)
  const preview = replyPreviewText(replyTo.text, 280)
  const body = (
    <>
      <span className="flex items-center gap-1 text-label-sm font-medium text-secondary">
        <Reply className="size-3 shrink-0" aria-hidden />
        {author}
      </span>
      <span className="line-clamp-2 text-label-sm text-tertiary">{preview}</span>
    </>
  )
  const classes = cn(
    'mb-1.5 flex w-full min-w-0 flex-col gap-0.5 rounded-md border-l-2 border-accent/60 bg-background/60 py-1 pr-2 pl-2 text-left',
    className,
  )
  if (!onOpen) {
    return <div className={classes} data-testid="reply-quote" data-reply-to={replyTo.messageId}>{body}</div>
  }
  return (
    <button
      type="button"
      className={cn(classes, 'motion-press cursor-pointer hover:bg-background focus-visible:ring-2 focus-visible:ring-accent')}
      onClick={() => onOpen(replyTo.messageId)}
      aria-label={t('chat.reply.openOriginal', { name: author })}
      title={t('chat.reply.openOriginal', { name: author })}
      data-testid="reply-quote"
      data-reply-to={replyTo.messageId}
    >
      {body}
    </button>
  )
}

export interface SelectionReplyProps {
  /** Reply to the words the person selected inside `children` */
  onReply: (selectedText: string) => void
  /** No button while set (a message still being written) */
  disabled?: boolean
  className?: string
  children: React.ReactNode
}

interface SelectionSpot {
  text: string
  top: number
  left: number
  below: boolean
}

/**
 * Reply on selected text for a message that has no selection menu of its own (the coordinator's
 * replies in a Workstream chat): selecting words inside it shows a small **Reply** button over the
 * selection, which quotes just those words. It goes once the selection is gone or leaves the message.
 */
export function SelectionReply({ onReply, disabled, className, children }: SelectionReplyProps) {
  const { t } = useTranslation()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [spot, setSpot] = React.useState<SelectionSpot | null>(null)

  const selectionInside = React.useCallback((): { text: string; range: Range } | null => {
    const root = rootRef.current
    const selection = typeof window !== 'undefined' ? window.getSelection() : null
    if (!root || !selection || selection.isCollapsed || selection.rangeCount === 0) return null
    const range = selection.getRangeAt(0)
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
    const text = selection.toString().trim()
    return text ? { text, range } : null
  }, [])

  // Measured once the person lets go (mouse or keyboard), so the button does not follow a drag
  const measure = React.useCallback(() => {
    if (disabled) return
    const found = selectionInside()
    const root = rootRef.current
    if (!found || !root) {
      setSpot(null)
      return
    }
    const rect = found.range.getBoundingClientRect()
    const box = root.getBoundingClientRect()
    const below = rect.top - box.top < 40 && rect.top < 80
    const left = Math.min(Math.max(rect.left - box.left + rect.width / 2, 40), Math.max(box.width - 40, 40))
    setSpot({ text: found.text, top: below ? rect.bottom - box.top : rect.top - box.top, left, below })
  }, [disabled, selectionInside])

  React.useEffect(() => {
    if (!spot) return
    const onChange = () => {
      if (!selectionInside()) setSpot(null)
    }
    document.addEventListener('selectionchange', onChange)
    return () => document.removeEventListener('selectionchange', onChange)
  }, [spot, selectionInside])

  React.useEffect(() => {
    if (disabled) setSpot(null)
  }, [disabled])

  const reply = () => {
    if (!spot) return
    const text = spot.text
    setSpot(null)
    window.getSelection()?.removeAllRanges()
    onReply(text)
  }

  return (
    <div
      ref={rootRef}
      className={cn('relative', className)}
      onMouseUp={() => requestAnimationFrame(measure)}
      onKeyUp={(event) => { if (event.shiftKey || event.key === 'Shift') measure() }}
    >
      {children}
      {spot && (
        <div
          className="popover-styled absolute z-dropdown p-1"
          style={{
            top: spot.top,
            left: spot.left,
            transform: spot.below ? 'translate(-50%, 6px)' : 'translate(-50%, calc(-100% - 6px))',
          }}
          role="toolbar"
          aria-label={t('chat.reply.action')}
          data-testid="selection-reply-toolbar"
        >
          <button
            type="button"
            // Keeps the selection while the button is pressed
            onMouseDown={(event) => event.preventDefault()}
            onClick={reply}
            data-testid="selection-reply"
            className={cn(
              'inline-flex h-[1.875rem] items-center gap-1.5 rounded-[8px] px-2.5 text-[0.8125rem] font-medium',
              'text-foreground/85 hover:bg-foreground/5 hover:text-foreground',
              'focus:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            )}
          >
            <Reply className="size-3.5" aria-hidden />
            <span>{t('chat.reply.action')}</span>
          </button>
        </div>
      )}
    </div>
  )
}
