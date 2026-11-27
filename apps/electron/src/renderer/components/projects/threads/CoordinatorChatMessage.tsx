/**
 * The coordinator's reply in the project chat: its words and the artifacts it made, its emoji
 * reactions under them, and on hover React and Copy (as a chat's replies have them).
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@nexgile/ui'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'
import { Markdown } from '@/components/markdown'
import { cn } from '@/lib/utils'
import { ReactButton, ReactionBar } from '@/components/reactions/Reactions'
import { personGave, useToggleChatReaction } from '@/components/reactions/use-session-reactions'
import { ReportArtifacts } from '@/components/projects/ProjectArtifacts'

type CoordinatorEntry = Extract<ProjectChatEntry, { kind: 'coordinator_message' }>

const ACTION_BUTTON = 'motion-press inline-grid size-control-sm flex-none place-items-center rounded-sm text-secondary hover:bg-fill-hover hover:text-foreground [&_svg]:size-3.5'

export function CoordinatorChatMessage({ entry, workspaceId, projectSlug }: {
  entry: CoordinatorEntry
  workspaceId: string
  projectSlug: string
}) {
  const { t } = useTranslation()
  const toggle = useToggleChatReaction(workspaceId, projectSlug)
  const [copied, setCopied] = React.useState(false)
  const add = (emoji: string) => (personGave(entry.reactions, emoji) ? undefined : toggle(entry.id, emoji))

  React.useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = () => {
    navigator.clipboard.writeText(entry.text).then(() => setCopied(true)).catch(() => {})
  }

  return (
    <li className="group/answer flex flex-col gap-1.5 px-1 py-1 text-label" data-chat-kind="coordinator" data-entry-id={entry.id} data-reply-to={entry.replyTo} aria-label={t('threads.chat.coordinator')}>
      <Markdown mode="minimal">{entry.text}</Markdown>
      {/* The artifacts it made or changed in that turn, as a chat shows them */}
      <ReportArtifacts report={entry} />
      <ReactionBar reactions={entry.reactions} onToggle={emoji => toggle(entry.id, emoji)} otherName={t('threads.chat.coordinator')} />
      <div
        data-touch-reveal="true"
        className={cn(
          '-ml-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-micro ease-out-subtle focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100',
          'group-hover/answer:opacity-100 group-hover/answer:duration-instant'
        )}
      >
        <ReactButton onPick={add} />
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" aria-label={copied ? t('common.copied') : t('common.copy')} onClick={copy} className={ACTION_BUTTON} data-testid="coordinator-copy">
              {copied ? <Check className="text-success" aria-hidden /> : <Copy aria-hidden />}
            </button>
          </TooltipTrigger>
          <TooltipContent>{copied ? t('common.copied') : t('common.copy')}</TooltipContent>
        </Tooltip>
      </div>
    </li>
  )
}
