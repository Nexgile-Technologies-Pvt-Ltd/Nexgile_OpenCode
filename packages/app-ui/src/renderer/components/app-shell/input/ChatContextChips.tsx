import { useTranslation } from 'react-i18next'
import { useAtomValue, useSetAtom } from 'jotai'
import { Code2, Eye, X } from 'lucide-react'
import { removePendingContext, usePendingContexts } from '@/lib/chat-context'
import { artifactPanelBySessionAtom, lookingAtArtifact } from '@/atoms/artifact-panel'
import { ChatAgentChip, type ChatAgent } from './ChatAgentChip'

/**
 * Context waiting to go out with the next message (e.g. an editor selection added with
 * Cmd/Ctrl+L), shown as removable chips above the composer. The artifact open in the side panel
 * (ART-22) shows as "Looking at: Launch plan v3": it goes with each message while it is open,
 * until the person removes the chip. The chat's own agent stands first.
 */
export function ChatContextChips({ sessionId, agent, onRemoveAgent }: {
  sessionId?: string
  agent?: ChatAgent
  onRemoveAgent?: () => void
}) {
  const { t } = useTranslation()
  const items = usePendingContexts(sessionId)
  const panel = useAtomValue(artifactPanelBySessionAtom)[sessionId ?? '']
  const setPanels = useSetAtom(artifactPanelBySessionAtom)
  const lookingAt = lookingAtArtifact(panel)
  if (!sessionId || (items.length === 0 && !lookingAt && !agent)) return null
  return (
    <div role="group" className="flex flex-wrap gap-1.5 px-2.5 pt-2.5" aria-label={t('workbench.attachedContext')}>
      {agent && <ChatAgentChip agent={agent} onRemove={onRemoveAgent} />}
      {lookingAt && (
        <span
          data-testid="artifact-looking-at-chip"
          data-artifact-id={lookingAt.id}
          data-artifact-version={lookingAt.version}
          title={t('artifacts.panel.lookingAtHint', { name: lookingAt.name, version: lookingAt.version })}
          className="inline-flex h-control max-w-full items-center gap-1.5 overflow-hidden rounded-md bg-fill-hover pl-1.5 pr-1 text-label text-secondary select-none"
        >
          <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">{t('artifacts.panel.lookingAt', { name: lookingAt.name, version: lookingAt.version })}</span>
          <button
            type="button"
            aria-label={t('artifacts.panel.removeLookingAt', { name: lookingAt.name })}
            className="p-0.5 rounded hover:bg-fill-pressed"
            onClick={() => setPanels(prev => prev[sessionId] ? { ...prev, [sessionId]: { ...prev[sessionId]!, chipRemoved: true } } : prev)}
          >
            <X className="h-3 w-3" />
          </button>
        </span>
      )}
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
