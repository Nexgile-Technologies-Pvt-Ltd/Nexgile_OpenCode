/**
 * The coordinator's reply in the project chat: its words and the artifacts it made, its emoji
 * reactions under them, and on hover React, Reply and Copy (as a chat's replies have them). Reply
 * quotes the whole reply; selecting words in it offers Reply over them, quoting just those.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy } from 'lucide-react'
import { ChatReplyContext, MarkdownLinkScope, ReplyButton, SelectionReply, Tooltip, TooltipContent, TooltipTrigger, useMarkdownDirectory, usePlatform, type FileOpenHandler } from '@nexgile/ui'
import { personGave } from '@nexgile/shared/reactions'
import { copyAnswer } from '@nexgile/ui/copy-answer'
import { buildReplyRef } from '@nexgile/shared/sessions/reply-to'
import type { ProjectChatEntry, ThreadRecord } from '@nexgile/shared/threads/types'
import { Markdown } from '@/components/markdown'
import { cn } from '@/lib/utils'
import { ReactButton, ReactionBar } from '@/components/reactions/Reactions'
import { useMayReact, useToggleChatReaction } from '@/components/reactions/use-session-reactions'
import { useMemberId } from '@/host'
import { ReportArtifacts } from '@/components/projects/ProjectArtifacts'
import { GoalReportHead, GoalReportLeftOut } from '@/components/projects/goal/GoalLines'
import { openCoordinatorFile } from './coordinator-file-links'

type CoordinatorEntry = Extract<ProjectChatEntry, { kind: 'coordinator_message' }>

const ACTION_BUTTON = 'motion-press inline-grid size-control-sm flex-none place-items-center rounded-sm text-secondary hover:bg-fill-hover hover:text-foreground [&_svg]:size-3.5'

export function CoordinatorChatMessage({ entry, threads, workspaceId, projectSlug }: {
  entry: CoordinatorEntry
  threads: ReadonlyMap<string, ThreadRecord>
  workspaceId: string
  projectSlug: string
}) {
  const { t } = useTranslation()
  const mayReact = useMayReact()
  const toggle = useToggleChatReaction(workspaceId, projectSlug)
  const [copied, setCopied] = React.useState(false)
  const memberId = useMemberId()
  const add = (emoji: string) => (personGave(entry.reactions, emoji, memberId) ? undefined : toggle(entry.id, emoji))
  // Reply to it, or to the words selected in it (the chat binds the context)
  const replier = React.useContext(ChatReplyContext)
  const canReply = !!replier && !!entry.text.trim()
  const replyWith = (selection?: string) => {
    const ref = buildReplyRef({ messageId: entry.id, role: 'assistant', content: entry.text, ...(selection ? { selection } : {}) })
    if (ref) replier?.reply(ref)
  }
  // A file it names is often in the worktree of the thread it speaks of, not in the project's folder
  const folder = useMarkdownDirectory()
  const { onOpenFile } = usePlatform()
  const said = React.useRef<HTMLLIElement>(null)
  const latestThreads = React.useRef(threads)
  latestThreads.current = threads
  const openFile = React.useMemo<FileOpenHandler | undefined>(() => onOpenFile && ((path, click) => openCoordinatorFile({
    words: entry.text,
    folder,
    threads: latestThreads.current.values(),
    isThere: place => window.electronAPI.statFile(place).then(() => true),
    open: onOpenFile,
  })(path, click)), [entry.text, folder, onOpenFile])
  const words = <MarkdownLinkScope onFileClick={openFile}><Markdown mode="minimal" lineBreaks>{entry.text}</Markdown></MarkdownLinkScope>

  React.useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const copy = () => {
    copyAnswer(entry.text, said.current).then(() => setCopied(true)).catch(() => {})
  }

  return (
    <li ref={said} className="group/answer flex flex-col gap-1.5 px-1 py-1 text-label" data-chat-kind="coordinator" data-entry-id={entry.id} data-reply-to={entry.replyTo} aria-label={t('threads.chat.coordinator')}>
      {entry.aboutGoal && <GoalReportHead about={entry.aboutGoal} />}
      {canReply ? <SelectionReply onReply={replyWith}>{words}</SelectionReply> : words}
      {!!entry.aboutGoal?.leftOut?.length && <GoalReportLeftOut leftOut={entry.aboutGoal.leftOut} />}
      {/* The artifacts it made or changed in that turn, as a chat shows them */}
      <ReportArtifacts report={entry} />
      <ReactionBar reactions={entry.reactions} onToggle={mayReact ? emoji => toggle(entry.id, emoji) : undefined} otherName={t('threads.chat.coordinator')} />
      <div
        data-touch-reveal="true"
        className={cn(
          '-ml-1 flex items-center gap-0.5 opacity-0 transition-opacity duration-micro ease-out-subtle focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100',
          'group-hover/answer:opacity-100 group-hover/answer:duration-instant'
        )}
      >
        {mayReact && <ReactButton onPick={add} />}
        {canReply && <ReplyButton onReply={() => replyWith()} />}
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
