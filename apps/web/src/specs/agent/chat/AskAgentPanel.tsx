/**
 * Ask the agent (SAG-09 step 8): the agent drawer beside every page of a project (AGT-1, `AgentDrawer.tsx`) and the
 * project's Agent page (`AskAgentPage.tsx`, the chat list beside the chat). Both draw `AskAgentView`:
 * the chats, the open chat's messages, the streaming answer with Cancel (reachable with Tab while it streams), the
 * answer's citation chips and its proposals with **Suggest this change** and **Create**, Delete chat, and the question
 * box. The streaming answer is announced in an `aria-live="polite"` region one whole sentence at a time.
 *
 * Chats are personal: the server answers only the person's own. Nothing here changes a document unless the person
 * presses a button, with their own permissions: a proposal becomes SPC-04 suggestions or SPC-10 work items, and the
 * Agent changes box decides suggestions after a confirmation.
 * AGT-2.2: a new document (**Create**, its proposed text shown first), a new title (**Rename**), a move or a deletion;
 * **Move…** and **Delete…** open a dialog naming the item, and only its button applies them.
 * EDT-1.2: above the question box, the chat's **Agent changes** box (`AgentChangesBox.tsx`): every document its agent
 * suggested or commented in, with **Accept all** and **Reject all** across them.
 * GRN-2: an answer that asked shows its Questions card (`QuestionsCard.tsx`), and a chat waiting for its answers has an
 * amber dot in the list ("Needs your input").
 * AGT-2.4: under an answer, what it changed, per document (its suggestions and comments), each linking to the document.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_CHAT_LIMITS, type AgentChat, type AgentChatCitation, type AgentChatMessage, type AgentChatProposal } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { announceThreadJump } from '../../search/jump'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import type { SpecDocumentContext } from '../../editor/registries'
import { AgentChangesBox } from './AgentChangesBox'
import { AnswerMarkdown } from './AnswerMarkdown'
import { sentencesOf, visibleAnswerText, type ChatPlace } from './answer'
import { moveToHeading } from './cited-heading'
import { AgentSetupCard } from '../AgentSetupCard'
import { NOT_READY_PROBLEMS } from '../model'
import { needsSetup, readinessStoreFor, useAgentReadiness, useBecameReady, type ReadinessClient } from '../readiness'
import { answerProblemKey, toolsNoteKey } from './model'
import type { ChangesClient } from './changes'
import { changeCounts, changeHref, changeLabel, changeThread, plainClick } from './answer-changes'
import { appliedLine, applyLabel, confirmCopy, createdHref, pressProposal, proposalLine, type ConfirmedProposal } from './proposals'
import { cardStanding, type CardAnswers } from './questions'
import { QuestionsCard } from './QuestionsCard'
import { streamingAnswer, type ChatState, type ChatStore, type SendOptions } from './store'

export const CHAT_PANEL_ID = 'agent-chat'

export interface AskAgentViewProps {
  state: ChatState
  place: ChatPlace | null
  locale: string
  /** The chat's id waiting for the person to confirm Delete chat. */
  confirmingDelete: string | null
  onOpen(chatId: string | null): void
  onDraft(text: string): void
  onSend(): void
  onCancel(): void
  onAskDelete(chatId: string | null): void
  onDelete(chatId: string): void
  onApply(messageId: string, proposalId: string): void
  /** GRN-2: the answers to the open Questions card, or its skip. */
  onAnswer?(answers: CardAnswers): void
  /** AGT-2.2: a move or a delete asks first (the dialog is `AskAgent`'s). */
  onAskConfirm?(messageId: string, proposal: ConfirmedProposal): void
  onCiteHere?(citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean
  /** ACC-2: the setup card, instead of the question box, while the agent has no AI connection it can use. */
  setup?: ReactNode
  /** ACC-2: the card went away on this page: "The agent is ready." */
  setupDone?: boolean
  /** AGT-1: the drawer's context chip, above the question box. */
  chip?: ReactNode
  /** EDT-1.2: the open chat's Agent changes box, above the chip and the question box. */
  changes?: ReactNode
  /**
   * AGT-2.4: a link of an answer to a document (what it changed, a document it created) was followed; they move within
   * the app, and the drawer closes where it lies over the page, as for the box's links.
   */
  onFollow?(): void
  /** AGT-1: the drawer puts the focus in the question box. */
  questionRef?: Ref<HTMLTextAreaElement>
  /** AGT-1: `split` (the project's Agent page) puts the chat list beside the chat from 768 px; `stack` (the drawer) above it. */
  layout?: 'stack' | 'split'
}

function ChatList({ chats, open, onOpen, tall = false }: { chats: AgentChat[] | undefined; open: string | null; onOpen(id: string | null): void; tall?: boolean }) {
  const { t } = useTranslation()
  return (
    <nav aria-label={t('specs.agent.chat.chats')} className="flex flex-col gap-1" data-chat-list="">
      <SecondaryButton className="h-7 self-start px-2 text-label-sm" onClick={() => onOpen(null)} aria-pressed={open === null} data-chat-new="">
        {t('specs.agent.chat.newChat')}
      </SecondaryButton>
      {chats === undefined ? (
        <p className="text-label-sm text-foreground/60">{t('specs.agent.chat.loading')}</p>
      ) : chats.length === 0 ? (
        <p className="text-label-sm text-foreground/60" data-chat-none="">
          {t('specs.agent.chat.noChats')}
        </p>
      ) : (
        <ul className={`flex flex-col overflow-y-auto ${tall ? 'max-h-40 md:max-h-[60vh]' : 'max-h-40'}`}>
          {chats.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onOpen(c.id)}
                aria-current={c.id === open ? 'true' : undefined}
                title={c.title || undefined}
                className={`flex w-full min-w-0 items-center gap-1.5 rounded px-1.5 py-1 text-left text-label-sm hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${c.id === open ? 'bg-foreground/[0.07] font-medium' : ''}`}
                data-chat-item={c.id}
              >
                {c.needsInput && (
                  <span className="flex shrink-0 items-center" data-chat-needs-input="">
                    <span aria-hidden="true" className="size-2 rounded-full bg-info" />
                    <span className="sr-only">{t('specs.agent.chat.needsInput')}</span>
                  </span>
                )}
                <span className="min-w-0 truncate">{c.title || t('specs.agent.chat.untitled')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  )
}

function ProposalCard({
  message,
  proposal,
  busy,
  place,
  onApply,
  onAskConfirm,
  onFollow,
}: {
  message: AgentChatMessage
  proposal: AgentChatProposal
  busy: boolean
  place: ChatPlace | null
  onApply(messageId: string, proposalId: string): void
  onAskConfirm?: AskAgentViewProps['onAskConfirm']
  onFollow?(): void
}) {
  const { t } = useTranslation()
  const applied = proposal.applied
  const line = proposalLine(proposal, t)
  const href = createdHref(proposal, place)
  const Button = proposal.kind === 'delete' ? DangerButton : PrimaryButton
  const press = () =>
    pressProposal(
      proposal,
      () => onApply(message.id, proposal.id),
      (p) => onAskConfirm?.(message.id, p),
    )
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2" data-chat-proposal={proposal.id} data-proposal-kind={proposal.kind}>
      <p className="break-words text-label-sm font-medium">{proposal.summary}</p>
      {line !== null && <p className="break-words text-label-sm text-foreground/70">{line}</p>}
      {proposal.kind === 'work_items' && (
        <ul className="list-disc pl-4 text-label-sm">
          {proposal.items.map((item, i) => (
            <li key={i}>{item.title}</li>
          ))}
        </ul>
      )}
      {proposal.kind === 'document' && proposal.markdown.trim() !== '' && !applied && (
        <details className="text-label-sm" data-proposal-text="">
          <summary className="cursor-pointer text-foreground/70">{t('specs.agent.chat.proposal.documentText')}</summary>
          <p className="mt-1 text-foreground/70">{t(proposal.documentType === 'note' ? 'specs.agent.chat.proposal.noteTextNote' : 'specs.agent.chat.proposal.documentTextNote')}</p>
          <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-foreground/[0.04] p-1.5 font-sans">{proposal.markdown}</pre>
        </details>
      )}
      {applied ? (
        <p className="text-label-sm text-foreground/70" data-proposal-applied="">
          {appliedLine(proposal, applied, t)}
          {href && (
            <>
              {' '}
              <ShellLink href={href} className="text-accent underline-offset-2 hover:underline" onClick={(event) => plainClick(event) && onFollow?.()} data-proposal-created="">
                {t('specs.agent.chat.proposal.open')}
              </ShellLink>
            </>
          )}
        </p>
      ) : (
        <Button className="h-7 self-start px-2 text-label-sm" disabled={busy || message.status !== 'done'} onClick={press} data-proposal-apply={proposal.id}>
          {applyLabel(proposal, t)}
        </Button>
      )}
    </div>
  )
}

/** AGT-2.4: the documents the answer suggested or commented in, with how much and a link to each. */
function AnswerChanges({ message, place, onFollow }: { message: AgentChatMessage; place: ChatPlace | null; onFollow?(): void }) {
  const { t } = useTranslation()
  const headingId = useId()
  const changes = message.changes ?? []
  if (changes.length === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-1 rounded-md border border-border p-2" aria-labelledby={headingId} data-answer-changes="">
      <h3 id={headingId} className="text-label-sm font-medium">
        {t('specs.agent.chat.answerChanges.title')}
      </h3>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {changes.map((c) => {
          const href = changeHref(c, message.chatId, place)
          const label = changeLabel(c)
          return (
            <li key={c.documentId} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-label-sm" data-answer-change={c.documentId}>
              {href ? (
                <ShellLink
                  href={href}
                  className="min-w-0 break-words text-accent underline-offset-2 hover:underline"
                  onClick={(event) => {
                    if (!plainClick(event)) return
                    onFollow?.()
                    const thread = changeThread(c)
                    if (thread) announceThreadJump(c.documentId, thread)
                  }}
                  data-answer-change-link=""
                >
                  {label}
                </ShellLink>
              ) : (
                <span className="min-w-0 break-words">{label}</span>
              )}
              <span className="text-foreground/70" data-answer-change-counts="">
                {changeCounts(c, t)}
              </span>
            </li>
          )
        })}
      </ul>
      {changes.some((c) => c.suggestions > 0) && <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.answerChanges.note')}</p>}
    </section>
  )
}

function Message({ message, props }: { message: AgentChatMessage; props: AskAgentViewProps }) {
  const { t } = useTranslation()
  if (message.role === 'person') {
    // GRN-2: answers to a card show above, in the card; here only what was sent
    const answers = message.answers
    return (
      <li className="flex flex-col gap-0.5 self-end rounded-md bg-accent/10 px-2 py-1.5" data-chat-message="person" {...(answers ? { 'data-chat-answers': answers.skipped ? 'skipped' : 'answered' } : {})}>
        <span className="sr-only">{t('specs.agent.chat.you')}</span>
        <p className="whitespace-pre-wrap break-words text-label-sm">
          {!answers
            ? message.text
            : answers.skipped
              ? t('specs.agent.chat.questions.sentSkip')
              : answers.answers.length > 0
                ? t('specs.agent.chat.questions.sentAnswers', { count: answers.answers.length })
                : t('specs.agent.chat.questions.sentNote')}
        </p>
      </li>
    )
  }
  const streaming = message.status === 'streaming'
  const problem = answerProblemKey(message)
  const note = toolsNoteKey(message)
  const text = visibleAnswerText(message.text, streaming)
  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-border px-2 py-1.5" data-chat-message="agent" data-answer-status={message.status} aria-busy={streaming || undefined}>
      <span className="sr-only">{t('specs.agent.chat.agent')}</span>
      {text.trim() ? (
        <AnswerMarkdown text={text} citations={streaming ? [] : message.citations} place={props.place} {...(props.onCiteHere ? { onCiteHere: props.onCiteHere } : {})} />
      ) : streaming ? (
        <p className="text-label-sm text-foreground/60">{t('specs.agent.chat.thinking')}</p>
      ) : null}
      {message.status === 'canceled' && !problem && <p className="text-label-sm text-foreground/60">{t('specs.agent.chat.canceled')}</p>}
      {problem && (
        <p className="text-label-sm text-destructive" data-answer-problem={message.errorCode ?? ''}>
          {t(problem)}
        </p>
      )}
      {note && (
        <p className="text-label-sm text-foreground/70" data-answer-tools-note="">
          {t(note)}
        </p>
      )}
      {!streaming && <AnswerChanges message={message} place={props.place} {...(props.onFollow ? { onFollow: props.onFollow } : {})} />}
      {message.proposals.map((p) => (
        <ProposalCard key={p.id} message={message} proposal={p} busy={props.state.busy} place={props.place} onApply={props.onApply} onAskConfirm={props.onAskConfirm} {...(props.onFollow ? { onFollow: props.onFollow } : {})} />
      ))}
      {message.questions && message.questions.length > 0 && !streaming && (
        <QuestionsCard
          message={message}
          questions={message.questions}
          standing={cardStanding(props.state.messages, message)}
          busy={props.state.busy}
          locale={props.locale}
          onAnswer={(answers) => props.onAnswer?.(answers)}
        />
      )}
    </li>
  )
}

/** The live region's words: the last whole sentence of the streaming answer, then that it ended. */
export function liveWords(messages: readonly AgentChatMessage[], t: (key: string, values?: Record<string, unknown>) => string): string {
  const last = [...messages].reverse().find((m) => m.role === 'agent')
  if (!last) return ''
  if (last.status === 'streaming') return sentencesOf(visibleAnswerText(last.text, true), false).at(-1) ?? ''
  const problem = answerProblemKey(last)
  if (problem) return t(problem)
  // GRN-2: an answer that asked says how many questions wait
  const asked = last.status === 'done' && messages.at(-1)?.id === last.id ? (last.questions?.length ?? 0) : 0
  if (asked > 0) return t('specs.agent.chat.questions.asked', { count: asked })
  return last.status === 'done' ? t('specs.agent.chat.answered') : t('specs.agent.chat.canceled')
}

export function AskAgentView(props: AskAgentViewProps) {
  const { t } = useTranslation()
  const { state } = props
  const streaming = streamingAnswer(state.messages)
  const chars = [...state.draft].length
  const tooLong = chars > AGENT_CHAT_LIMITS.messageChars
  const canSend = !state.busy && !streaming && state.draft.trim().length > 0 && !tooLong
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (canSend) props.onSend()
  }
  const open = state.chats?.find((c) => c.id === state.chatId) ?? null
  // the drawer and a page may both show the view: ids of their own
  const id = useId()
  const headingId = `${id}-heading`
  const questionId = `${id}-question`
  const hintId = `${id}-hint`
  const split = props.layout === 'split'
  const chat = <ChatBody props={props} streaming={streaming} open={open} canSend={canSend} chars={chars} tooLong={tooLong} submit={submit} ids={{ questionId, hintId }} />
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby={headingId} data-agent-chat="" data-agent-chat-layout={split ? 'split' : 'stack'}>
      <h2 id={headingId} className="text-label-lg font-semibold">
        {t('specs.agent.chat.title')}
      </h2>
      <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.intro')}</p>
      {split ? (
        <div className="flex min-w-0 flex-col gap-3 md:grid md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] md:items-start md:gap-6" data-chat-split="">
          <div className="min-w-0 md:sticky md:top-0">
            <ChatList chats={state.chats} open={state.chatId} onOpen={props.onOpen} tall />
          </div>
          <div className="flex min-w-0 flex-col gap-2" data-chat-column="">
            {chat}
          </div>
        </div>
      ) : (
        <>
          <ChatList chats={state.chats} open={state.chatId} onOpen={props.onOpen} />
          {chat}
        </>
      )}
    </section>
  )
}

/** The open chat: its setup card or problem, its title and Delete, its messages, Cancel, the chip and the question box. */
function ChatBody({ props, streaming, open, canSend, chars, tooLong, submit, ids }: {
  props: AskAgentViewProps
  streaming: AgentChatMessage | null
  open: AgentChat | null
  canSend: boolean
  chars: number
  tooLong: boolean
  submit(e: FormEvent): void
  ids: { questionId: string; hintId: string }
}) {
  const { t } = useTranslation()
  const { state } = props
  const { questionId, hintId } = ids
  return (
    <>
      {props.setup}
      {props.setupDone && !props.setup && (
        <div data-agent-setup-done="">
          <Notice tone="info">{t('specs.agent.setup.ready')}</Notice>
        </div>
      )}
      {state.problem !== null && !(props.setup && NOT_READY_PROBLEMS.has(state.problem.key)) && (
        <div data-chat-problem={state.problem.key}>
          <Notice>{t(state.problem.key, state.problem.values)}</Notice>
        </div>
      )}
      {state.chatId !== null && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="min-w-0 flex-1 truncate text-label-sm font-medium" data-chat-title="">
            {open?.title || t('specs.agent.chat.untitled')}
          </span>
          {props.confirmingDelete === state.chatId ? (
            <span className="flex items-center gap-1.5" data-chat-delete-confirm="">
              <span className="text-label-sm">{t('specs.agent.chat.deleteConfirm')}</span>
              <DangerButton className="h-7 px-2 text-label-sm" disabled={state.busy} onClick={() => props.onDelete(state.chatId!)} data-chat-delete-yes="">
                {t('specs.agent.chat.deleteYes')}
              </DangerButton>
              <SecondaryButton className="h-7 px-2 text-label-sm" onClick={() => props.onAskDelete(null)}>
                {t('specs.agent.chat.deleteNo')}
              </SecondaryButton>
            </span>
          ) : (
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={state.busy} onClick={() => props.onAskDelete(state.chatId)} data-chat-delete="">
              {t('specs.agent.chat.delete')}
            </SecondaryButton>
          )}
        </div>
      )}
      {state.opening ? (
        <p className="text-label-sm text-foreground/60">{t('specs.agent.chat.loading')}</p>
      ) : (
        <ol className="flex flex-col gap-2" aria-label={t('specs.agent.chat.messages')} data-chat-messages="">
          {state.messages.map((m) => (
            <Message key={m.id} message={m} props={props} />
          ))}
        </ol>
      )}
      <p className="sr-only" aria-live="polite" data-chat-live="">
        {liveWords(state.messages, t)}
      </p>
      {streaming && (
        <div className="flex items-center gap-2" data-chat-streaming="">
          <span className="text-label-sm text-foreground/70">{t('specs.agent.chat.answering')}</span>
          <SecondaryButton className="h-7 px-2 text-label-sm" disabled={state.busy} onClick={props.onCancel} data-chat-cancel="">
            {t('specs.agent.chat.cancel')}
          </SecondaryButton>
        </div>
      )}
      {props.changes}
      {!props.setup && props.chip}
      {!props.setup && (
        <form className="flex flex-col gap-1.5" onSubmit={submit} data-chat-form="">
          <label htmlFor={questionId} className="text-label-sm font-medium">
            {t('specs.agent.chat.questionLabel')}
          </label>
          <textarea
            ref={props.questionRef}
            id={questionId}
            rows={3}
            value={state.draft}
            onChange={(e) => props.onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e)
            }}
            placeholder={t('specs.agent.chat.questionPlaceholder')}
            aria-describedby={hintId}
            aria-invalid={tooLong ? true : undefined}
            className={`min-h-16 rounded-md border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${tooLong ? 'border-destructive' : 'border-border'}`}
            data-chat-question=""
          />
          <p id={hintId} className={`text-label-sm ${tooLong ? 'text-destructive' : 'text-foreground/60'}`}>
            {t(tooLong ? 'specs.agent.chat.tooLong' : 'specs.agent.chat.hint', { count: formatNumber(chars, { locale: props.locale }), max: formatNumber(AGENT_CHAT_LIMITS.messageChars, { locale: props.locale }) })}
          </p>
          <PrimaryButton type="submit" className="h-7 self-start px-2 text-label-sm" disabled={!canSend} data-chat-send="">
            {state.busy && !streaming ? t('specs.agent.chat.sending') : t('specs.agent.chat.send')}
          </PrimaryButton>
        </form>
      )}
    </>
  )
}

/** The store's state for React. */
function useChatState(store: ChatStore): ChatState {
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
}

export interface AskAgentProps {
  store: ChatStore
  place: ChatPlace | null
  onCiteHere?: AskAgentViewProps['onCiteHere']
  /** ACC-2: the project whose agent's readiness decides between the question box and the setup card. */
  readiness?: { client: ReadinessClient; orgId: string; orgSlug: string; projectId: string }
  /** AGT-1: what each question carries, read when it is sent (the drawer's chip). */
  sendOptions?: () => SendOptions
  chip?: ReactNode
  questionRef?: Ref<HTMLTextAreaElement>
  layout?: AskAgentViewProps['layout']
  /** EDT-1.2: where the open chat's Agent changes box reads and decides; without it, no box. */
  changes?: AgentChangesSource
}

export interface AgentChangesSource {
  client: ChangesClient
  orgId: string
  projectId: string
  /** A document's link in the box was followed. */
  onFollow?(): void
}

/** The id and status of the chat's last answer: the box reads its counts again when it changes. */
export function lastAnswerKey(messages: readonly AgentChatMessage[]): string {
  const last = [...messages].reverse().find((m) => m.role === 'agent')
  return last ? `${last.id}:${last.status}` : ''
}

/** ACC-2: the setup card while the project's agent has no AI connection it can use, and whether it just went away. */
function useSetupCard(r: AskAgentProps['readiness']): { setup: ReactNode; setupDone: boolean } {
  const state = useAgentReadiness(r?.client ?? null, r?.orgId ?? '', r?.projectId ?? '')
  const setupDone = useBecameReady(state, 'chat')
  const setup =
    r && needsSetup(state, 'chat') && state.readiness ? (
      <AgentSetupCard client={r.client} orgId={r.orgId} orgSlug={r.orgSlug} readiness={state.readiness} onChanged={() => readinessStoreFor(r.client, r.orgId, r.projectId).load()} />
    ) : null
  return { setup, setupDone }
}

/** The view with its store: the editor's tab and the project page. */
export function AskAgent({ store, place, onCiteHere, readiness, sendOptions, chip, questionRef, layout, changes }: AskAgentProps) {
  const { i18n, t } = useTranslation()
  const state = useChatState(store)
  const { setup, setupDone } = useSetupCard(readiness)
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<{ messageId: string; proposal: ConfirmedProposal } | null>(null)
  const onDelete = useCallback(
    (chatId: string) => {
      void store.remove(chatId).then(() => setConfirmingDelete(null))
    },
    [store],
  )
  const copy = confirming ? confirmCopy(confirming.proposal, t) : null
  const answerKey = lastAnswerKey(state.messages)
  const box =
    changes && state.chatId !== null ? (
      <AgentChangesBox key={state.chatId} client={changes.client} orgId={changes.orgId} projectId={changes.projectId} chatId={state.chatId} place={place} answerKey={answerKey} {...(changes.onFollow ? { onFollow: changes.onFollow } : {})} />
    ) : null
  return (
    <>
      {confirming && copy && (
        <ConfirmDialog
          name="agent-chat-proposal"
          danger={copy.danger}
          title={copy.title}
          description={<p>{copy.description}</p>}
          confirmLabel={copy.confirm}
          busyLabel={copy.busy}
          onClose={() => setConfirming(null)}
          onConfirm={async () => {
            // a refusal shows in the panel (the store's problem), as every button's does
            await store.apply(confirming.messageId, confirming.proposal.id, true)
            setConfirming(null)
          }}
        />
      )}
      <AskAgentView
        state={state}
        place={place}
        locale={i18n.language}
        confirmingDelete={confirmingDelete}
        onOpen={(id) => {
          setConfirmingDelete(null)
          void store.open(id)
        }}
        onDraft={store.setDraft}
        onSend={() => void store.send(sendOptions?.())}
        onCancel={() => void store.cancel()}
        onAskDelete={setConfirmingDelete}
        onDelete={onDelete}
        onApply={(messageId, proposalId) => void store.apply(messageId, proposalId)}
        onAnswer={(answers) => void store.answer(answers)}
        onAskConfirm={(messageId, proposal) => setConfirming({ messageId, proposal })}
        {...(onCiteHere ? { onCiteHere } : {})}
        setup={setup}
        setupDone={setupDone}
        chip={chip}
        changes={box}
        {...(changes?.onFollow ? { onFollow: changes.onFollow } : {})}
        {...(questionRef ? { questionRef } : {})}
        {...(layout ? { layout } : {})}
      />
    </>
  )
}

/** Moves the editor to the heading a doc citation names, when it is the document open; false otherwise. */
export function scrollToCitedHeading(ctx: Pick<SpecDocumentContext, 'documentId' | 'editor'>, citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean {
  const editor = ctx.editor
  if (citation.documentId !== ctx.documentId || !editor || editor.isDestroyed || !citation.blockId) return false
  return moveToHeading(editor, citation.blockId, { focus: true })
}
