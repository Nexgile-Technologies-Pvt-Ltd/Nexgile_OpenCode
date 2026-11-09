import { useTranslation } from 'react-i18next'
import { Code2, X } from 'lucide-react'
import { removePendingContext, usePendingContexts } from '@/lib/chat-context'

/**
 * Context waiting to go out with the next message (e.g. an editor selection added with
 * Cmd/Ctrl+L), shown as removable chips above the composer.
 */
export function ChatContextChips({ sessionId }: { sessionId?: string }) {
  const { t } = useTranslation()
  const items = usePendingContexts(sessionId)
  if (!sessionId || items.length === 0) return null
  return (
    <div className="flex flex-wrap gap-1.5 px-2.5 pt-2.5" aria-label={t('workbench.attachedContext')}>
      {items.map(item => (
        <span
          key={item.id}
          data-testid="chat-context-chip"
          title={item.attrs?.file ?? item.label}
          className="inline-flex h-control max-w-full items-center gap-1.5 overflow-hidden rounded-md bg-fill-hover pl-1.5 pr-1 text-label text-secondary select-none"
        >
          <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">{item.label}</span>
          <button
            type="button"
            aria-label={t('workbench.removeContext', { label: item.label })}
            className="p-0.5 rounded hover:bg-fill-pressed"
            onClick={() => removePendingContext(sessionId, item.id)}
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      ))}
    </div>
  )
}
