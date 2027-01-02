/**
 * AUTO-1.3: what a run page shows of an `agent_prompt` run (story AUTO-1, step 4):
 *
 * - **Calls waiting for a person**: each call of a tool set to Confirm, with its status and, for those who may decide
 *   (the person it runs as, the project's Admins and Owners: `canDecide`), the agent's reason and the call's arguments
 *   as text. **Approve** makes the call as the person it runs as; **Reject** asks once more inline, with an optional
 *   note for the agent. Once decided, the call says by whom and what came of it. The button a person pressed is gone
 *   then, so the focus goes on: to the note, back to **Reject** on Cancel, and to the call once it is decided.
 * - **Conversation**: the run's chat, which belongs to the person it ran as (chats are personal: nobody else opens it,
 *   project admins included). They read it here and press **Continue**, which opens it on the project's Agent page with
 *   its question box; everyone else is told whose conversation it is.
 *
 * Arguments, reasons, notes and messages are customer content: they are shown as text (answers through the chat's own
 * Markdown, which makes no raw HTML), never as markup.
 */
import { LoadingStatus } from '../../shell/LoadingState'
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AUTOMATION_LIMITS, type AgentChatMessage, type AutomationPendingCall } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { AnswerMarkdown } from '../agent/chat/AnswerMarkdown'
import { AnswerWaiting } from '../agent/chat/AnswerWaiting'
import { visibleAnswerText } from '../agent/chat/answer'
import { answerProblemKey, isEmptyAnswer } from '../agent/chat/model'
import { ShellLink } from '../components/parts'
import { withNames } from '../restricted/model'
import { askPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { argumentWords, callArgumentLines, calledDocument, callIsOpen, callStatusTone, charCount, PENDING_CALL_STATUS_KEYS, runTime, toolWords, type StateTone } from './model'
import { LINK_BUTTON } from './parts'

const TONES: Record<StateTone, string> = {
  good: 'border-success/40 text-success',
  muted: 'border-border text-foreground/70',
  attention: 'border-accent/50 bg-accent/10 text-foreground',
}

// ── calls waiting for a person ──────────────────────────────────────────────

export interface PendingCallsProps {
  orgSlug: string
  projectKey: string
  calls: readonly AutomationPendingCall[]
  canDecide: boolean
  /** The call whose Approve or Reject is being sent. */
  deciding: string | null
  /** What went wrong with the last decision, under its call. */
  problem: { callId: string; problem: SpecsProblem } | null
  onApprove(callId: string): void
  onReject(callId: string, note: string): void
}

export function PendingCalls(p: PendingCallsProps) {
  const { t } = useTranslation()
  const id = useId()
  if (p.calls.length === 0) return null
  const open = p.calls.filter(callIsOpen).length
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2" data-run-calls="">
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">
        {t('specs.automations.call.title')}
      </h2>
      <p className="text-label-sm text-foreground/70">
        {open > 0 ? t(p.canDecide ? 'specs.automations.call.introDecide' : 'specs.automations.call.introRead', { count: open }) : t('specs.automations.call.introDone')}
      </p>
      <ul className="flex flex-col gap-2">
        {p.calls.map((call) => (
          <PendingCallItem key={call.id} orgSlug={p.orgSlug} projectKey={p.projectKey} call={call} canDecide={p.canDecide} busy={p.deciding !== null} deciding={p.deciding === call.id} problem={p.problem?.callId === call.id ? p.problem.problem : null} onApprove={p.onApprove} onReject={p.onReject} />
        ))}
      </ul>
    </section>
  )
}

function PendingCallItem({ orgSlug, projectKey, call, canDecide, busy, deciding, problem, onApprove, onReject }: { orgSlug: string; projectKey: string; call: AutomationPendingCall; canDecide: boolean; busy: boolean; deciding: boolean; problem: SpecsProblem | null; onApprove(id: string): void; onReject(id: string, note: string): void }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const deleted = t('specs.automations.person.deleted')
  const words = (name: string) => argumentWords(name, (k) => t(k), call.tool)
  const args = callArgumentLines(withNames(call.arguments, call.names ?? []) as AutomationPendingCall['arguments'], { words })
  const document = calledDocument(call.document, orgSlug, projectKey, (k) => t(k))
  const noteChars = charCount(note)
  const noteOver = noteChars > AUTOMATION_LIMITS.pendingCallNoteChars
  const decidable = canDecide && callIsOpen(call)
  const itemRef = useRef<HTMLLIElement>(null)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const rejectRef = useRef<HTMLButtonElement>(null)
  // what this person pressed here last: nothing moves the focus of somebody who only reads
  const pressed = useRef<'reject' | 'cancel' | 'decide' | null>(null)
  useEffect(() => {
    if (pressed.current === null || (pressed.current === 'decide' && decidable)) return
    const next = { reject: noteRef, cancel: rejectRef, decide: itemRef }[pressed.current]
    pressed.current = null
    next.current?.focus()
  }, [rejecting, decidable])
  return (
    <li ref={itemRef} tabIndex={-1} className="flex flex-col gap-2 rounded-md border border-border p-3 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-run-call={call.id} data-run-call-status={call.status}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-label-sm ${TONES[callStatusTone(call.status)]}`} data-run-call-badge="">
          {t(PENDING_CALL_STATUS_KEYS[call.status])}
        </span>
        <span id={`${id}-tool`} className="min-w-0 text-label-sm font-medium">{toolWords(call.tool, (k) => t(k))}</span>
        <code className="break-all text-label-sm text-foreground/65">{call.tool}</code>
      </div>
      <p className="text-label-sm text-foreground/70">
        {callIsOpen(call)
          ? t('specs.automations.call.waitingSince', { when: runTime(call.createdAt, locale), expires: runTime(call.expiresAt, locale) })
          : call.decidedAt
            ? t(call.decidedBy ? 'specs.automations.call.decidedBy' : 'specs.automations.call.decidedAt', { when: runTime(call.decidedAt, locale), person: call.decidedBy?.name ?? deleted })
            : t('specs.automations.call.askedAt', { when: runTime(call.createdAt, locale) })}
      </p>
      {call.reason && (
        <div className="flex flex-col gap-0.5" data-run-call-reason="">
          <span className="text-label-sm font-medium text-foreground/70">{t('specs.automations.call.reason')}</span>
          <p className="whitespace-pre-wrap break-words text-label-sm">{call.reason}</p>
        </div>
      )}
      {args.length > 0 && (
        <details className="text-label-sm" open={callIsOpen(call)} data-run-call-arguments="">
          <summary aria-describedby={`${id}-tool`} className="cursor-pointer text-label-sm font-medium text-foreground/70">{t('specs.automations.call.arguments')}</summary>
          <dl className="mt-1 flex flex-col gap-1">
            {args.map((a) => (
              <div key={a.name} className="grid grid-cols-1 gap-x-3 sm:grid-cols-[10rem_1fr]">
                <dt className="break-words text-label-sm text-foreground/70">{words(a.name)}</dt>
                <dd className="min-w-0 whitespace-pre-wrap break-words">
                  {a.name !== 'document' || !document ? (
                    a.value
                  ) : document.href ? (
                    <ShellLink href={document.href} className="underline underline-offset-2" data-run-call-document="">
                      {document.label}
                    </ShellLink>
                  ) : (
                    document.label
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      {call.result && (
        <div className="flex flex-col gap-0.5" data-run-call-result={call.result.code}>
          <span className="text-label-sm font-medium text-foreground/70">{t(call.status === 'failed' ? 'specs.automations.call.refusedResult' : 'specs.automations.call.result')}</span>
          <p className="whitespace-pre-wrap break-words text-label-sm">{call.result.text || call.result.code}</p>
        </div>
      )}
      {call.status === 'rejected' && call.note && (
        <div className="flex flex-col gap-0.5" data-run-call-note="">
          <span className="text-label-sm font-medium text-foreground/70">{t('specs.automations.call.noteSent')}</span>
          <p className="whitespace-pre-wrap break-words text-label-sm">{call.note}</p>
        </div>
      )}
      {problem && (
        <div data-run-call-problem={problem.key}>
          <Notice>{t(problem.key, problem.values)}</Notice>
        </div>
      )}
      {decidable && !rejecting && (
        <div role="group" aria-labelledby={`${id}-tool`} className="flex flex-wrap items-center gap-2">
          <PrimaryButton
            disabled={busy}
            onClick={() => {
              pressed.current = 'decide'
              onApprove(call.id)
            }}
            data-run-call-approve=""
          >
            {deciding ? t('specs.automations.call.approving') : t('specs.automations.call.approve')}
          </PrimaryButton>
          <SecondaryButton
            ref={rejectRef}
            disabled={busy}
            onClick={() => {
              pressed.current = 'reject'
              setRejecting(true)
            }}
            data-run-call-reject=""
          >
            {t('specs.automations.call.reject')}
          </SecondaryButton>
        </div>
      )}
      {decidable && rejecting && (
        <form
          aria-labelledby={`${id}-tool`}
          className="flex min-w-0 flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            if (busy || noteOver) return
            pressed.current = 'decide'
            onReject(call.id, note)
          }}
          data-run-call-reject-form=""
        >
          <label htmlFor={`${id}-note`} className="text-label-sm font-medium">
            {t('specs.automations.call.note')}
          </label>
          <textarea
            ref={noteRef}
            id={`${id}-note`}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            aria-describedby={`${id}-note-hint`}
            aria-invalid={noteOver ? true : undefined}
            className={`rounded-md border bg-background px-3 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${noteOver ? 'border-destructive' : 'border-border'}`}
            data-run-call-note-input=""
          />
          <p id={`${id}-note-hint`} className={`text-label-sm ${noteOver ? 'text-destructive' : 'text-foreground/65'}`}>
            {t(noteOver ? 'specs.automations.call.noteOver' : 'specs.automations.call.noteHint', { count: formatNumber(noteChars, { locale }), max: formatNumber(AUTOMATION_LIMITS.pendingCallNoteChars, { locale }) })}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <DangerButton type="submit" disabled={busy || noteOver} data-run-call-reject-confirm="">
              {deciding ? t('specs.automations.call.rejecting') : t('specs.automations.call.rejectYes')}
            </DangerButton>
            <SecondaryButton
              disabled={busy}
              onClick={() => {
                pressed.current = 'cancel'
                setRejecting(false)
              }}
              data-run-call-reject-cancel=""
            >
              {t('common.cancel')}
            </SecondaryButton>
          </div>
        </form>
      )}
    </li>
  )
}

// ── the conversation ────────────────────────────────────────────────────────

export type RunChat =
  | { status: 'loading' }
  | { status: 'ready'; messages: readonly AgentChatMessage[] }
  /** Deleted by its owner, or no longer theirs to read. */
  | { status: 'gone' }
  | { status: 'error'; problem: SpecsProblem }

export interface RunConversationProps {
  orgSlug: string
  projectKey: string
  chatId: string
  /** The signed-in person is the one the run ran as: the chat is theirs. */
  isOwner: boolean
  /** Their name, when the automation still runs as them (null: named as "the person it ran as"). */
  ownerName: string | null
  /** The chat as read (owners only). */
  chat: RunChat
  onRetry(): void
}

/** A message of the person's longer than this shows folded (the automation's first message holds its instructions). */
const FOLD_CHARS = 600

export function RunConversation(p: RunConversationProps) {
  const { t } = useTranslation()
  const id = useId()
  const place = { orgSlug: p.orgSlug, projectKey: p.projectKey }
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2" data-run-conversation={p.chatId}>
      <h2 id={`${id}-title`} className="text-label-lg font-semibold">
        {t('specs.automations.conversation.title')}
      </h2>
      {!p.isOwner ? (
        <p className="text-label-sm text-foreground/70" data-run-conversation-other="">
          {p.ownerName ? t('specs.automations.conversation.notYours', { person: p.ownerName }) : t('specs.automations.conversation.notYoursUnnamed')}
        </p>
      ) : (
        <>
          <p className="text-label-sm text-foreground/70">{t('specs.automations.conversation.intro')}</p>
          {p.chat.status === 'loading' && <LoadingStatus>{t('specs.automations.conversation.loading')}</LoadingStatus>}
          {p.chat.status === 'gone' && (
            <p className="text-label-sm text-foreground/70" data-run-conversation-gone="">
              {t('specs.automations.conversation.gone')}
            </p>
          )}
          {p.chat.status === 'error' && (
            <div className="flex flex-col items-start gap-2" data-run-conversation-problem={p.chat.problem.key}>
              <Notice>{t(p.chat.problem.key, p.chat.problem.values)}</Notice>
              <SecondaryButton onClick={p.onRetry}>{t('specs.automations.conversation.retry')}</SecondaryButton>
            </div>
          )}
          {p.chat.status === 'ready' && (
            <ol className="flex flex-col gap-2" aria-label={t('specs.automations.conversation.messages')} data-run-conversation-messages="">
              {p.chat.messages.map((m) => (
                <ConversationMessage key={m.id} message={m} place={place} />
              ))}
            </ol>
          )}
          {p.chat.status !== 'gone' && (
            <ShellLink href={askPath(p.orgSlug, p.projectKey, p.chatId)} className={`${LINK_BUTTON} self-start bg-accent-solid text-on-accent no-underline`} data-run-conversation-continue="">
              {t('specs.automations.conversation.continue')}
            </ShellLink>
          )}
        </>
      )}
    </section>
  )
}

function ConversationMessage({ message, place }: { message: AgentChatMessage; place: { orgSlug: string; projectKey: string } }) {
  const { t, i18n } = useTranslation()
  if (message.role === 'person') {
    const long = charCount(message.text) > FOLD_CHARS
    return (
      <li className="flex flex-col gap-0.5 rounded-md bg-accent/10 px-2 py-1.5" data-run-message="person">
        <span className="text-label-sm font-medium text-foreground/70">{t('specs.automations.conversation.person')}</span>
        {long ? (
          <details>
            <summary className="cursor-pointer text-label-sm">{t('specs.automations.conversation.long', { count: formatNumber(charCount(message.text), { locale: i18n.language || 'en' }) })}</summary>
            <p className="mt-1 whitespace-pre-wrap break-words text-label-sm">{message.text}</p>
          </details>
        ) : (
          <p className="whitespace-pre-wrap break-words text-label-sm">{message.text}</p>
        )}
      </li>
    )
  }
  const streaming = message.status === 'streaming'
  const problem = answerProblemKey(message)
  const text = visibleAnswerText(message.text, streaming)
  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-border px-2 py-1.5" data-run-message="agent" data-answer-status={message.status}>
      <span className="text-label-sm font-medium text-foreground/70">{t('specs.automations.conversation.agent')}</span>
      {text.trim() ? <AnswerMarkdown text={text} citations={streaming ? [] : message.citations} place={place} /> : streaming ? <AnswerWaiting since={message.createdAt} /> : null}
      {isEmptyAnswer(message) && <p className="text-label-sm">{t('specs.agent.chat.noAnswer')}</p>}
      {message.status === 'canceled' && !problem && <p className="text-label-sm text-foreground/65">{t('specs.agent.chat.canceled')}</p>}
      {problem && <p className="text-label-sm text-destructive">{t(problem)}</p>}
    </li>
  )
}
