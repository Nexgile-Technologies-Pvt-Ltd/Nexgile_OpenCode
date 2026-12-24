import { useTranslation } from 'react-i18next'
import { Bot, X } from 'lucide-react'

export interface ChatAgent {
  id: string
  name: string
  icon?: string
}

/**
 * The own agent a chat was given (`/agent-id`, or the default for new chats). It answers every message with its own
 * instructions and tools, until its chip is removed. Without `onRemove` the chip only says which agent it is.
 */
export function ChatAgentChip({ agent, onRemove }: { agent: ChatAgent; onRemove?: () => void }) {
  const { t } = useTranslation()
  return (
    <span
      data-testid="chat-agent-chip"
      data-agent-id={agent.id}
      title={t('agents.chip.hint', { name: agent.name })}
      className="inline-flex h-control max-w-full items-center gap-1.5 overflow-hidden rounded-md bg-fill-hover pl-1.5 pr-1 text-label text-secondary select-none"
    >
      {agent.icon
        ? <span className="shrink-0 leading-none" aria-hidden>{agent.icon}</span>
        : <Bot className="h-3.5 w-3.5 shrink-0" aria-hidden />}
      <span className="truncate">{t('agents.chip.label', { name: agent.name })}</span>
      {onRemove && (
        <button
          type="button"
          aria-label={t('agents.chip.remove', { name: agent.name })}
          className="p-0.5 rounded hover:bg-fill-pressed"
          onClick={onRemove}
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  )
}
