import { Briefcase, CalendarDays, CircleDot, FileText, GitPullRequest, HeartPulse, Lightbulb, ListTodo, Mail, MessageSquare, TrendingUp, Zap, type LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { newChatSuggestionLabel, type NewChatSuggestion, type NewChatSuggestionKind } from './new-chat-suggestions'

const KIND_ICONS: Record<NewChatSuggestionKind, LucideIcon> = {
  email: Mail,
  calendar: CalendarDays,
  chat: MessageSquare,
  tasks: ListTodo,
  issues: CircleDot,
  code: GitPullRequest,
  docs: FileText,
  source: Lightbulb,
  projectOverview: Briefcase,
  codebaseHealth: HeartPulse,
  weeklyProgress: TrendingUp,
  custom: Zap,
}

/** Starter prompt chips under the new-chat question; a click sends the prompt. */
export function NewChatSuggestions({ suggestions, onSelect }: {
  suggestions: NewChatSuggestion[]
  onSelect: (suggestion: NewChatSuggestion) => void
}) {
  const { t } = useTranslation()
  if (suggestions.length === 0) return null
  return (
    // 672px: two of the starter questions side by side and the third under them
    <div role="group" aria-label={t('chat.suggestions.label')} className="flex min-w-0 max-w-2xl flex-wrap justify-center gap-2">
      {suggestions.map((suggestion, index) => {
        const Icon = KIND_ICONS[suggestion.kind]
        const label = newChatSuggestionLabel(suggestion, (key, options) => t(key, options))
        return (
          <button
            // Custom starters share a kind and have no source, so the position keeps their keys unique
            key={`${suggestion.kind}:${suggestion.sourceSlug ?? ''}:${index}`}
            type="button"
            onClick={() => onSelect(suggestion)}
            title={label}
            className="motion-press inline-flex h-control-lg max-w-full items-center gap-2 rounded-full border border-default bg-paper px-3.5 text-label text-secondary hover:bg-fill-hover hover:text-foreground active:bg-fill-pressed in-data-compact:h-auto in-data-compact:min-h-control-lg in-data-compact:py-1.5 in-data-compact:text-left"
          >
            <Icon aria-hidden className="size-4 shrink-0 text-tertiary" />
            {/* A phone has no pointer to show the rest of a shortened question */}
            <span className="truncate in-data-compact:whitespace-normal">{label}</span>
          </button>
        )
      })}
    </div>
  )
}
