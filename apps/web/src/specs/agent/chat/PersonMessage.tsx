/**
 * A person's message in a chat with the agent: what they wrote, the items, files and skill that went with it, and for one that
 * waits for the answer being written, or could not start, **Remove** (AGT-4.3, AGT-9).
 */
import type { AgentChatAnswers, AgentChatMessage } from '@nexgile/platform-client'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatBytes } from '../../../format'
import { SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { ReadingNoteLine } from '../../knowledge/ReadingNotes'
import { plainClick } from './answer-changes'
import { SentAnswers } from './AnswerWords'
import type { AskAgentViewProps } from './AskAgentPanel'
import { waitingProblemKey } from './model'
import { attachmentFileHref, messageRefHref, messageRefKind, messageRefLabels, referenceKindKey } from './references'
import { skillTitles } from './skill-menu'
import { shortText } from '../../../short-text'

type PersonMessageProps = Pick<AskAgentViewProps, 'state' | 'place' | 'locale' | 'orgId' | 'onFollow' | 'onRemoveQueued' | 'withText' | 'pointHref'>

/** AGT-4.3: a sent question's chips: each item opens in the app, each file in a new tab. */
function SentChips({ message, props }: { message: AgentChatMessage; props: PersonMessageProps }) {
  const { t } = useTranslation()
  const refs = message.references ?? []
  const files = message.attachments ?? []
  if (refs.length === 0 && files.length === 0) return null
  const labels = messageRefLabels(refs)
  const chip = 'inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5 text-label-sm'
  return (
    <ul className="flex min-w-0 flex-wrap gap-x-1 gap-y-2" aria-label={t('specs.agent.chat.refs.sentList')} data-chat-sent-chips="">
      {refs.map((r, i) => {
        const href = messageRefHref(r, props.place)
        const label = labels[i]
        const kind = <span className="shrink-0 text-foreground/65">{t(referenceKindKey(messageRefKind(r)))}</span>
        return (
          <li key={`r${i}`} className={chip} data-chat-sent-ref={r.kind}>
            {kind}
            {href ? (
              <ShellLink href={href} className="min-w-0 truncate text-accent underline-offset-2 hover:underline" title={label} onClick={(event) => plainClick(event) && props.onFollow?.()} data-chat-sent-ref-link="">
                {label}
              </ShellLink>
            ) : (
              <span className="min-w-0 truncate" title={label}>
                {label}
              </span>
            )}
          </li>
        )
      })}
      {files.map((f) => (
        <li key={f.id} className={`${chip} flex-wrap`} data-chat-sent-file="">
          <span className="shrink-0 text-foreground/65">{t('specs.agent.chat.refs.kind.file')}</span>
          {props.orgId ? (
            <a href={attachmentFileHref(props.orgId, message.chatId, f)} target="_blank" rel="noopener noreferrer" className="min-w-0 truncate text-accent underline-offset-2 hover:underline" title={f.name} data-chat-sent-file-link="">
              {f.name}
            </a>
          ) : (
            <span className="min-w-0 truncate" title={f.name}>
              {f.name}
            </span>
          )}
          <span className="shrink-0 text-foreground/65">{formatBytes(f.sizeBytes, { locale: props.locale })}</span>
          <ReadingNoteLine name={f.name} report={f.readingReport} className="basis-full" />
        </li>
      ))}
    </ul>
  )
}

/** AGT-9: a message's text on one line, at most 60 characters (the Remove button's name). */
function oneLineOf(text: string): string {
  return shortText(text.replace(/\s+/g, ' ').trim(), 60)
}

/** From here on a message is folded: a button of the app writes a request that is longer than anybody reads before the answer. */
export const FOLDED_FROM = { chars: 500, lines: 8 }
export const isLongMessage = (text: string): boolean => text.length > FOLDED_FROM.chars || text.split('\n').length > FOLDED_FROM.lines

/** DPH-8: what the person said to the lists of what was taken: how many lines the criteria are for. */
function takenSent(messages: readonly AgentChatMessage[], { messageId, taken }: AgentChatAnswers, t: ReturnType<typeof useTranslation>['t']): string {
  const lines = (messages.find((m) => m.id === messageId)?.taken ?? []).reduce((n, list) => n + list.lines.length, 0)
  return t('specs.taken.sent.write', { count: Math.max(0, lines - taken!.struck.length) + taken!.added.length })
}

/** What was asked; of a long one the beginning, with the way to all of it. */
function SentText({ text }: { text: string }) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setOpen] = useState(false)
  const isLong = isLongMessage(text)
  return (
    <>
      <p id={id} className={`whitespace-pre-wrap break-words text-label-sm ${isLong && !isOpen ? 'line-clamp-4' : ''}`} data-chat-asked={isLong ? (isOpen ? 'all' : 'folded') : undefined}>
        {text}
      </p>
      {isLong && (
        <button type="button" className="w-fit self-start text-label-sm text-foreground/70 underline underline-offset-2 hover:text-foreground" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)} data-chat-asked-all="">
          {t(isOpen ? 'specs.agent.chat.asked.less' : 'specs.agent.chat.asked.all')}
        </button>
      )}
    </>
  )
}

export function PersonMessage({ message, props }: { message: AgentChatMessage; props: PersonMessageProps }) {
  const { t } = useTranslation()
  // GRN-2: answers to a card show above, in the card; here only what was sent
  const answers = message.answers
  // DPH-8: what was sent for the lists of a picture or of notes says how much of them is written
  const ofTaken = answers ? props.state.messages.some((m) => m.id === answers.messageId && m.taken) : false
  // AGT-9: a message that waits for the answer (greyed), one that could not start, and a steer the answer read
  const waiting = message.status === 'queued'
  const notAsked = waitingProblemKey(message)
  // the chat that an automation started begins with what the automation says, not with something that the person wrote
  const isOfAutomation = Boolean(props.state.current?.id === message.chatId && props.state.current.automation) && props.state.messages.find((m) => m.role === 'person')?.id === message.id
  return (
    <li
      className={`flex min-w-0 max-w-full flex-col gap-0.5 self-end rounded-md px-2 py-1.5 ${waiting ? 'border border-dashed border-border bg-muted/40 text-foreground/80' : 'bg-accent/10'}`}
      data-chat-message="person"
      {...(answers ? { 'data-chat-answers': answers.skipped ? 'skipped' : 'answered' } : {})}
      {...(message.delivery ? { 'data-chat-delivery': message.delivery } : {})}
      {...(waiting ? { 'data-chat-waiting': '' } : {})}
    >
      <span className="sr-only">{t(isOfAutomation ? 'specs.agent.chat.automationAsks' : 'specs.agent.chat.you')}</span>
      {message.steeredInto && (
        <span className="text-label-sm text-foreground/70" data-chat-steered="">
          {t('specs.agent.chat.queue.steered')}
        </span>
      )}
      {message.planOnly && (
        <span className="text-label-sm text-foreground/70" data-chat-plan-first="">
          {t('specs.agent.chat.planFirst.sent')}
        </span>
      )}
      {!answers ? (
        <SentText text={message.text} />
      ) : props.withText && (answers.changed || !ofTaken) ? (
        <SentAnswers message={message} messages={props.state.messages} pointHref={props.pointHref} />
      ) : (
        <p className="whitespace-pre-wrap break-words text-label-sm">
          {answers.skipped
            ? t(ofTaken ? 'specs.taken.sent.skip' : 'specs.agent.chat.questions.sentSkip')
            : answers.taken
              ? takenSent(props.state.messages, answers, t)
            : answers.answers.length > 0
              ? t('specs.agent.chat.questions.sentAnswers', { count: answers.answers.length })
              : t('specs.agent.chat.questions.sentNote')}
        </p>
      )}
      <SentChips message={message} props={props} />
      {message.skills && message.skills.length > 0 && (
        <p className="text-label-sm text-foreground/70" data-chat-message-skill="">
          {t('specs.agent.chat.skills.chosen')} {skillTitles(message.skills, (title) => t('specs.agent.chat.skills.deleted', { title })).join(', ')}
        </p>
      )}
      {(waiting || notAsked) && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {waiting ? (
            <span className="text-label-sm text-foreground/80" data-chat-waiting-label="">
              {t(message.delivery === 'steer' ? 'specs.agent.chat.queue.waitingSteer' : 'specs.agent.chat.queue.waiting')}
            </span>
          ) : (
            <span className="text-label-sm text-destructive" data-chat-not-asked={message.errorCode ?? ''}>
              {t(notAsked!)}
            </span>
          )}
          {props.onRemoveQueued && (
            <SecondaryButton
              className="h-7 px-2 text-label-sm"
              disabled={props.state.busy}
              aria-label={t('specs.agent.chat.queue.removeLabel', { text: oneLineOf(message.text) })}
              onClick={() => props.onRemoveQueued?.(message.id)}
              data-chat-remove-queued=""
            >
              {t('specs.agent.chat.queue.remove')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}
