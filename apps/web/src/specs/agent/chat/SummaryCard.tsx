/**
 * LIV-6: the summary with which a chat begins that goes on from another one: what the agent knows of that chat. It is written
 * while the person waits, links back to the old chat, and can be corrected until the first question. When it could not be written,
 * or was stopped, the chat starts empty and says so.
 */
import { AGENT_CHAT_LIMITS, type AgentChatLink } from '@nexgile/platform-client'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { visibleAnswerText, type ChatPlace } from './answer'
import { AnswerMarkdown, type AnswerMarkdownProps } from './AnswerMarkdown'
import { AnswerCost } from './AnswerProgress'
import { AnswerWaiting } from './AnswerWaiting'
import { ChatLinkButton, type ChatMemoryPart } from './ChatMemory'
import { correctedSummary, summaryToCorrect, type ShownSummary, type SummaryText } from './chat-memory'
import { answerProblemKey } from './model'
import { PRESSED } from './TodoCard'

export interface SummaryCardProps {
  summary: ShownSummary
  part: ChatMemoryPart
  /** Another request of the chat is on its way. */
  busy: boolean
  place: ChatPlace | null
  locale: string
  /** It is being corrected: the question box waits for it. */
  isCorrecting: boolean
  onCorrecting(on: boolean): void
  onOpen(chatId: string): void
  onCiteHere?: AnswerMarkdownProps['onCiteHere'] | undefined
}

function Correct({ from, busy, locale, onSave, onClose }: { from: SummaryText; busy: boolean; locale: string; onSave(text: string): Promise<Awaited<ReturnType<ChatMemoryPart['onCorrect']>>>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [text, setText] = useState(from.text)
  const [problem, setProblem] = useState<{ key: string; values?: Record<string, string | number> } | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => box.current?.focus({ preventScroll: true }), [])
  const corrected = correctedSummary(text, from.links).trim()
  const isTooLong = corrected.length > AGENT_CHAT_LIMITS.summaryChars
  const values = { count: formatNumber(corrected.length, { locale }), max: formatNumber(AGENT_CHAT_LIMITS.summaryChars, { locale }) }
  const save = async () => {
    setProblem(null)
    const refused = await onSave(corrected)
    if (refused) setProblem(refused)
    else onClose()
  }
  const example = from.links[0]?.name
  return (
    <form
      className="flex min-w-0 flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        if (corrected !== '' && !isTooLong && !busy) void save()
      }}
      data-summary-form=""
    >
      <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t('specs.agent.chat.summary.editLabel')}</label>
      <textarea
        ref={box}
        id={`${id}-text`}
        dir="auto"
        value={text}
        readOnly={busy}
        onChange={(event) => setText(event.target.value)}
        rows={Math.min(18, Math.max(8, text.split('\n').length + 1))}
        aria-invalid={isTooLong || corrected === '' || undefined}
        aria-describedby={`${example ? `${id}-links ` : ''}${id}-count`}
        className={`w-full min-w-0 resize-y rounded-md border border-border bg-background px-2 py-1.5 text-body ${PRESSED}`}
        data-summary-text=""
      />
      {example && <p id={`${id}-links`} className="text-label-sm wrap-anywhere text-foreground/70">{t('specs.agent.chat.summary.links', { example })}</p>}
      <p id={`${id}-count`} className={`text-label-sm ${isTooLong || corrected === '' ? 'text-destructive' : 'text-foreground/65'}`} data-summary-count="">
        {corrected === '' ? t('specs.agent.chat.summary.empty') : t(isTooLong ? 'specs.agent.chat.summary.tooLong' : 'specs.agent.chat.summary.characters', values)}
      </p>
      {problem && <p role="alert" className="text-label-sm text-destructive" data-summary-problem={problem.key}>{t(problem.key, problem.values)}</p>}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" className="min-h-8 px-2.5 text-label-sm" disabled={busy || isTooLong || corrected === ''} data-summary-save="">
          {t(busy ? 'specs.agent.chat.summary.saving' : 'specs.agent.chat.summary.save')}
        </PrimaryButton>
        <SecondaryButton className="min-h-8 px-2.5 text-label-sm" disabled={busy} onClick={onClose} data-summary-cancel="">
          {t('specs.agent.chat.summary.cancel')}
        </SecondaryButton>
      </div>
    </form>
  )
}

function From({ chat, isRead, onOpen }: { chat: AgentChatLink | null; isRead: boolean; onOpen(chatId: string): void }) {
  const { t } = useTranslation()
  if (!isRead) return null
  if (!chat) return <p className="text-label-sm text-foreground/70" data-summary-from="">{t('specs.agent.chat.summary.fromGone')}</p>
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-label-sm text-foreground/75" data-summary-from={chat.id}>
      {t('specs.agent.chat.summary.from')} <ChatLinkButton chat={chat} untitled={t('specs.agent.chat.untitled')} onOpen={onOpen} />
    </p>
  )
}

export function SummaryCard({ summary, part, busy, place, locale, isCorrecting, onCorrecting, onOpen, onCiteHere }: SummaryCardProps) {
  const { t } = useTranslation()
  const id = useId()
  const edit = useRef<HTMLButtonElement>(null)
  const { answer, state, isOpen } = summary
  const before = part.memory?.continuedFrom ?? null
  const text = visibleAnswerText(answer.text, state === 'writing')
  const reason = state === 'failed' ? answerProblemKey(answer) : null
  const close = () => {
    onCorrecting(false)
    // Edit is there again once the form is gone
    requestAnimationFrame(() => edit.current?.focus({ preventScroll: true }))
  }
  return (
    <li className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border bg-foreground/[0.03] px-2.5 py-2" aria-labelledby={`${id}-title`} aria-busy={state === 'writing' || undefined} data-chat-message="summary" data-chat-summary={state}>
      <p id={`${id}-title`} className="text-label font-semibold">{t('specs.agent.chat.summary.title')}</p>
      <From chat={before} isRead={part.memory != null} onOpen={onOpen} />
      {isCorrecting ? (
        <Correct from={summaryToCorrect(answer.text, answer.citations)} busy={busy} locale={locale} onSave={part.onCorrect} onClose={close} />
      ) : text.trim() !== '' && (state === 'writing' || state === 'written') ? (
        <AnswerMarkdown text={text} citations={state === 'writing' ? [] : answer.citations} place={place} {...(onCiteHere ? { onCiteHere } : {})} />
      ) : state === 'writing' ? (
        <AnswerWaiting since={answer.createdAt} />
      ) : null}
      {(state === 'failed' || state === 'stopped') && (
        <>
          <p className="text-label-sm" data-summary-missing="">
            {t(state === 'failed' ? 'specs.agent.chat.summary.failed' : 'specs.agent.chat.summary.stopped')}
            {reason && <span className="text-destructive"> {t(reason)}</span>}
          </p>
          {isOpen && before && (
            <SecondaryButton className="min-h-8 self-start px-2.5 text-label-sm" disabled={busy} onClick={() => part.onGoOn(before.id)} data-summary-again="">
              {t('specs.agent.chat.summary.tryAgain')}
            </SecondaryButton>
          )}
        </>
      )}
      {state === 'written' && !isCorrecting && (
        <>
          {answer.editedAt && <p className="text-label-sm text-foreground/70" data-summary-corrected="">{t('specs.agent.chat.summary.corrected')}</p>}
          {isOpen && (
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
              <SecondaryButton ref={edit} className="min-h-8 px-2.5 text-label-sm" disabled={busy} onClick={() => onCorrecting(true)} data-summary-edit="">
                {t('specs.agent.chat.summary.edit')}
              </SecondaryButton>
              <p className="min-w-0 flex-1 basis-48 text-label-sm text-foreground/70">{t('specs.agent.chat.summary.correct')}</p>
            </div>
          )}
          <AnswerCost message={answer} locale={locale} />
        </>
      )}
    </li>
  )
}
