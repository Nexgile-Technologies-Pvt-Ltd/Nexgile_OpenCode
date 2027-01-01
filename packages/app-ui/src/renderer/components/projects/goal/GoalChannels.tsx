/** The channels of chat programs in which a workstream lives (AUT-8): a card for each beside its goal, and the line of a summary in its chat. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Hash } from 'lucide-react'
import { MarkdownLinkScope } from '@nexgile/ui'
import type { ProjectChatEntry } from '@nexgile/shared/threads/types'
import { Markdown } from '@/components/markdown'
import { cn } from '@/lib/utils'
import { goalChannels, type GoalChannel } from './goal-channels'
import { useReportTime } from './goal-words'

interface GoalChannelsProps {
  channels: ReadonlyArray<{ id: string; room: string }>
  chat: readonly ProjectChatEntry[]
  projectName: string
  /** To the chat, at this entry of it. */
  onOpenChat: (entryId?: string) => void
}

export function GoalChannels({ channels, chat, ...props }: GoalChannelsProps) {
  const rows = useMemo(() => goalChannels(channels, chat), [channels, chat])
  return rows.map(channel => <Channel key={channel.id} channel={channel} {...props} />)
}

const Initials = ({ name, isApp = false }: { name: string; isApp?: boolean }) => (
  <span aria-hidden="true" className={cn('grid size-6 shrink-0 place-items-center rounded-full text-label-sm leading-none font-semibold', isApp ? 'bg-accent-solid text-on-accent' : 'bg-fill-pressed text-secondary')}>
    {name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0] ?? '').join('').toUpperCase() || '?'}
  </span>
)

function Channel({ channel: { id, room, report, said }, projectName, onOpenChat }: { channel: GoalChannel } & Pick<GoalChannelsProps, 'projectName' | 'onOpenChat'>) {
  const { t } = useTranslation()
  const time = useReportTime()
  const words = 'block w-full rounded-xs text-left whitespace-pre-line text-foreground hover:underline'
  return (
    <section className="space-y-2.5 rounded-lg bg-raised p-4 text-label shadow-elev-1 wrap-anywhere" aria-labelledby={`goal-channel-${id}`} data-testid="goal-channel">
      <h3 id={`goal-channel-${id}`} className="text-label-sm font-medium text-secondary">{room}</h3>
      {report && (
        <div className="flex gap-2.5" data-testid="goal-channel-report">
          {/* the bot, as it stands in the chat program */}
          <Initials name="Nexgile" isApp />
          <div className="min-w-0 flex-1">
            <div><span className="font-semibold text-foreground">{projectName}</span> <time dateTime={report.at} className="text-label-sm text-tertiary">{time(report.at)}</time></div>
            <button type="button" className={words} onClick={() => onOpenChat(report.entryId)}>{report.text}</button>
          </div>
        </div>
      )}
      {said.map(({ entryId, name, text, isKept }) => (
        <div key={entryId} className="space-y-1.5" data-testid="goal-channel-said">
          <div className="flex gap-2.5">
            <Initials name={name} />
            <div className="min-w-0 flex-1">
              <div className="font-semibold text-foreground">{name || t('projectGoal.channel.somebody')}</div>
              <button type="button" className={cn(words, 'line-clamp-4')} onClick={() => onOpenChat(entryId)}>{text}</button>
            </div>
          </div>
          {isKept && <p className="text-label-sm text-tertiary" data-testid="goal-channel-kept">{t('projectGoal.channel.kept', { name: name || t('projectGoal.channel.somebody') })}</p>}
        </div>
      ))}
      {!report && said.length === 0 && <p className="text-secondary">{t('projectGoal.channel.none')}</p>}
    </section>
  )
}

/** In the chat of the workstream: what was reported in one of its channels, where people may answer it. */
export function ChannelReportLine({ entry }: { entry: Extract<ProjectChatEntry, { kind: 'event' }> }) {
  const { t } = useTranslation()
  return (
    <li className="space-y-1 rounded-md px-3 py-2 text-label inset-ring inset-ring-border" data-chat-kind="channel-report" data-entry-id={entry.id}>
      <div className="flex items-start gap-1.5 text-label-sm text-secondary">
        <Hash className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 wrap-anywhere">{t('projectGoal.channel.reported', { room: entry.channel?.room ?? '' })}</span>
      </div>
      <MarkdownLinkScope picturesAsLinks><Markdown mode="minimal" rawHtml={false} lineBreaks>{entry.detail ?? ''}</Markdown></MarkdownLinkScope>
    </li>
  )
}
