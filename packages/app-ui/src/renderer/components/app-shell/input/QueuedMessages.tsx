import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { CornerDownLeft, Pencil, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { QueuedMessage } from '@/atoms/queued-messages'

interface QueuedMessagesProps {
  items: QueuedMessage[]
  /** Send it into the running turn now (as Enter does) */
  onSendNow: (item: QueuedMessage) => void
  /** Take it back into the box */
  onEdit: (item: QueuedMessage) => void
  /** Take it out; `index` is its place, for Undo */
  onRemove: (item: QueuedMessage, index: number) => void
}

const ICON_BUTTON = 'flex size-6 shrink-0 items-center justify-center rounded-md text-tertiary transition-colors duration-micro hover:bg-fill-hover hover:text-foreground hover:duration-instant focus-visible:outline-offset-0'

/**
 * Messages queued with Ctrl+Enter, above the message box, as Claude Code shows them ("1 message
 * queued  Also tell me…  ↵ ✎ ×"): the next one is sent when the turn completes.
 */
export function QueuedMessages({ items, onSendNow, onEdit, onRemove }: QueuedMessagesProps) {
  const { t } = useTranslation()
  if (items.length === 0) return null
  return (
    <div className="flex flex-col gap-1 px-3 pt-2" role="list" aria-label={t('chatInput.queue.count', { count: items.length })} data-queued-messages="true">
      {items.map((item, index) => {
        const text = item.text || t('chatInput.queue.attachmentsOnly', { count: item.attachments?.length ?? 0 })
        return (
          <div
            key={item.id}
            role="listitem"
            className="flex min-w-0 items-center gap-2 rounded-lg bg-foreground/[0.04] py-0.5 pl-2.5 pr-1 text-label"
          >
            {index === 0 && (
              <span className="shrink-0 text-secondary">{t('chatInput.queue.count', { count: items.length })}</span>
            )}
            <span className={cn('min-w-0 flex-1 truncate', item.text ? 'text-foreground' : 'text-tertiary')} title={item.text}>{text}</span>
            <button type="button" className={ICON_BUTTON} onClick={() => onSendNow(item)} title={t('chatInput.queue.sendNow')} aria-label={t('chatInput.queue.sendNow')}>
              <CornerDownLeft aria-hidden className="size-3.5" />
            </button>
            <button type="button" className={ICON_BUTTON} onClick={() => onEdit(item)} title={t('chatInput.queue.edit')} aria-label={t('chatInput.queue.edit')}>
              <Pencil aria-hidden className="size-3.5" />
            </button>
            <button type="button" className={ICON_BUTTON} onClick={() => onRemove(item, index)} title={t('chatInput.queue.remove')} aria-label={t('chatInput.queue.remove')}>
              <X aria-hidden className="size-3.5" />
            </button>
          </div>
        )
      })}
    </div>
  )
}
