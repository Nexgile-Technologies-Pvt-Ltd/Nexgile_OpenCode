/** The messages of a chat with the assistant: what the person wrote, the answers with their questions, and what became of the drafts. */
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check, CircleCheck, Trash2, TriangleAlert, type LucideIcon } from 'lucide-react'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import type { StudioAssistantNote, StudioChatMessage } from '@nexgile/platform-client'
import { activeLanguage, formatList } from '../../format'
import { Notice, SecondaryButton } from '../../pages/page-parts'
import { WorkInLine } from '../../cloud/line/WorkInLine'
import { platform } from '../../shell/platform'
import { ShellLink } from '../../shell/ShellLink'
import { sentencesOf } from '../../specs/agent/chat/answer'
import { AnswerMarkdown } from '../../specs/agent/chat/AnswerMarkdown'
import { AnswerWaiting } from '../../specs/agent/chat/AnswerWaiting'
import { cardStanding, type CardAnswers } from '../../specs/agent/chat/questions'
import { QuestionsCard } from '../../specs/agent/chat/QuestionsCard'
import { LINK } from '../changes/parts'
import { Proposals, SMALL_BUTTON } from '../ready/Proposals'
import { GivenDocuments, ReadingLine } from './Documents'
import { FAILED } from './words'

export interface ConversationProps {
  messages: readonly StudioChatMessage[]
  /** A message is on its way. */
  isSending: boolean
  /** The address of what changed with a version. */
  versionPath(version: number): string
  /** TIM-4: whose answers they are, for the card of one that waits in line for a free workspace. Stop in the composer takes it out. */
  place?: { orgId: string; projectId: string; chatId: string }
  onAnswer(answers: CardAnswers): void
  onGoOn(): void
  /** What the project is now, for the systems that the assistant proposes. Null: this part of Studio is off. */
  proposals: { files: PackageFiles; ownHref: string; onUse(text: string): void } | null
}

const NOTES: Readonly<Record<StudioAssistantNote['kind'], { icon: LucideIcon; look: string }>> = {
  accepted: { icon: CircleCheck, look: 'text-[color:var(--success-text)]' },
  refused: { icon: Trash2, look: 'text-secondary' },
  outdated: { icon: TriangleAlert, look: 'text-destructive' },
}
/** Names that a line of the chat has room for. */
const NAMES = 5

function noteWords(t: TFunction, note: StudioAssistantNote): string {
  const files = formatList([...note.files.slice(0, NAMES), ...(note.files.length > NAMES ? [t('studio.assistant.note.more', { count: note.files.length - NAMES })] : [])])
  if (note.kind === 'accepted') return t('studio.assistant.note.accepted', { count: note.files.length, version: note.version })
  return note.kind === 'refused' ? t('studio.assistant.note.refused', { count: note.files.length, files }) : t('studio.assistant.note.outdated', { count: note.files.length, files })
}

function Note({ note, versionPath }: { note: StudioAssistantNote } & Pick<ConversationProps, 'versionPath'>) {
  const { t } = useTranslation()
  const { icon: Icon, look } = NOTES[note.kind]
  return (
    <p className="flex min-w-0 items-start gap-2 text-label-sm" data-assistant-note={note.kind}>
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${look}`} />
      <span className="min-w-0 wrap-anywhere">{noteWords(t, note)} {note.kind === 'accepted' && <ShellLink href={versionPath(note.version)} className={LINK}>{t('studio.assistant.note.look')}</ShellLink>}</span>
    </p>
  )
}

function Answer({ message, isLast, messages, isSending, onAnswer, onGoOn, proposals, place }: { message: StudioChatMessage; isLast: boolean } & Omit<ConversationProps, 'versionPath'>) {
  const { t } = useTranslation()
  const { id, status, text, error, questions, reading, createdAt } = message
  const failed = status === 'failed' ? FAILED[error ?? 'turn_failed'] : null
  return (
    <>
      {reading && <ReadingLine reading={reading} isWriting={status === 'streaming'} />}
      {text !== '' && <AnswerMarkdown text={text} citations={[]} place={null} />}
      {status === 'streaming' && (place && text === '' && !reading ? (
        <WorkInLine place={{ client: platform, orgId: place.orgId, projectId: null }} of="request" work={{ type: 'studio', studioProjectId: place.projectId, chatId: place.chatId, messageId: id }} canStop={false}><AnswerWaiting since={createdAt} /></WorkInLine>
      ) : <AnswerWaiting since={createdAt} />)}
      {status === 'canceled' && <p className="text-label-sm text-secondary" data-assistant-stopped="">{t('studio.assistant.stopped')}</p>}
      {failed && (
        <div className="flex min-w-0 flex-col items-start gap-2" data-assistant-failed={error ?? ''}>
          <Notice>{t(failed.key)}</Notice>
          {failed.goOn && isLast && <SecondaryButton onClick={onGoOn} disabled={isSending} data-assistant-go-on="">{t('studio.assistant.goOn')}</SecondaryButton>}
        </div>
      )}
      {proposals && message.proposals && status === 'done' && (
        <Proposals
          needs={message.proposals} files={proposals.files} className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-raised px-3 py-2"
          own={<ShellLink href={proposals.ownHref} className={SMALL_BUTTON} data-proposal-own="">{t('studio.proposals.own.go')}</ShellLink>}
          use={({ need, title, look }) => {
            const words = t('studio.proposals.message', { title, sentence: need.sentence })
            if (messages.some((one) => one.role === 'person' && one.text === words)) return <span className="inline-flex shrink-0 items-center gap-1.5 text-secondary" data-proposal-chosen=""><Check aria-hidden="true" className="size-4" />{t('studio.proposals.chosen')}</span>
            return <button type="button" onClick={() => proposals.onUse(words)} disabled={isSending || messages.at(-1)?.status === 'streaming'} aria-label={t('studio.proposals.useNamed', { title })} className={look} data-proposal-use="">{t('studio.proposals.use')}</button>
          }}
        />
      )}
      {questions && questions.length > 0 && status !== 'streaming' && (
        // A line about a draft that stands between the card and the answer to it closes nothing
        <QuestionsCard message={{ id }} questions={questions} standing={cardStanding(messages.filter(({ role }) => role !== 'note'), message)} busy={isSending} locale={activeLanguage()} onAnswer={onAnswer} />
      )}
    </>
  )
}

export function Conversation({ versionPath, ...props }: ConversationProps) {
  const { t } = useTranslation()
  const { messages } = props
  const last = messages.findLast(({ role }) => role !== 'note')
  return (
    <ol role="list" className="flex min-w-0 flex-col gap-4" data-assistant-messages={messages.length}>
      {messages.map((message) => {
        const { id, role, status, text, note, answers, documents } = message
        // The card above shows them already
        if (answers) return <li key={id} className="sr-only" data-assistant-message="answers">{t('studio.assistant.answered')}</li>
        if (role === 'note') return note && <li key={id} className="min-w-0"><Note note={note} versionPath={versionPath} /></li>
        const isPerson = role === 'person'
        return (
          <li key={id} className={`flex min-w-0 flex-col gap-2 ${isPerson ? 'ms-6 rounded-xl border border-border bg-raised px-3 py-2' : ''}`} data-assistant-message={role} data-status={status}>
            <span className="sr-only">{isPerson ? t('studio.assistant.you') : t('studio.assistant.assistant')}</span>
            {isPerson ? <><p dir="auto" className="text-label-sm whitespace-pre-wrap wrap-anywhere">{text}</p><GivenDocuments documents={documents} /></> : <div dir="auto" className="flex min-w-0 flex-col gap-2"><Answer message={message} isLast={message === last} {...props} /></div>}
          </li>
        )
      })}
    </ol>
  )
}

/** What a screen reader says while an answer is written: its last whole sentence, and then how it ended. */
export function liveWords(t: TFunction, messages: readonly StudioChatMessage[], hasDraft: boolean): string {
  const last = messages.at(-1)
  if (last?.note) return noteWords(t, last.note)
  if (last?.role !== 'assistant') return ''
  if (last.status === 'streaming') return sentencesOf(last.text, false).at(-1) ?? (last.reading?.rules === null ? t('studio.assistant.documents.live') : '')
  if (last.status === 'failed') return t(FAILED[last.error ?? 'turn_failed'].key)
  if (last.status === 'canceled') return t('studio.assistant.stopped')
  if (last.questions?.length) return t('studio.assistant.live.asks', { count: last.questions.length })
  if (last.proposals?.length) return t('studio.proposals.live')
  return hasDraft ? t('studio.assistant.live.draft') : t('studio.assistant.live.answered')
}
