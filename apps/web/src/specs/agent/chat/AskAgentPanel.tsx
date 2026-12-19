/**
 * Ask the agent (SAG-09 step 8): the **Ask the agent** tab of the spec editor's side panel (the chats started on the
 * document) and the project's Ask the agent page (all of the person's chats in the project). Both draw `AskAgentView`:
 * the chats, the open chat's messages, the streaming answer with Cancel (reachable with Tab while it streams), the
 * answer's citation chips and its proposals with **Suggest this change** and **Create**, Delete chat, and the question
 * box. The streaming answer is announced in an `aria-live="polite"` region one whole sentence at a time.
 *
 * Chats are personal: the server answers only the person's own. Nothing here changes a document: a proposal becomes
 * SPC-04 suggestions or SPC-10 work items when the person presses its button, with the person's own permissions.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { AGENT_CHAT_LIMITS, type AgentChat, type AgentChatCitation, type AgentChatMessage, type AgentChatProposal } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { DangerButton, Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { useOptionalCurrentOrg } from '../../../shell/OrgRoute'
import { platform } from '../../../shell/platform'
import type { SpecDocumentContext } from '../../editor/registries'
import { projectOfPath } from '../../paths'
import { AnswerMarkdown } from './AnswerMarkdown'
import { sentencesOf, visibleAnswerText, type ChatPlace } from './answer'
import { moveToHeading } from './cited-heading'
import { AgentSetupCard } from '../AgentSetupCard'
import { NOT_READY_PROBLEMS } from '../model'
import { needsSetup, readinessStoreFor, useAgentReadiness, useBecameReady, type ReadinessClient } from '../readiness'
import { answerProblemKey, toolsNoteKey } from './model'
import { chatStoreFor, streamingAnswer, type ChatClient, type ChatState, type ChatStore } from './store'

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
  onCiteHere?(citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean
  /** ACC-2: the setup card, instead of the question box, while the agent has no AI connection it can use. */
  setup?: ReactNode
  /** ACC-2: the card went away on this page: "The agent is ready." */
  setupDone?: boolean
}

function ChatList({ chats, open, onOpen }: { chats: AgentChat[] | undefined; open: string | null; onOpen(id: string | null): void }) {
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
        <ul className="flex max-h-40 flex-col overflow-y-auto">
          {chats.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onOpen(c.id)}
                aria-current={c.id === open ? 'true' : undefined}
                className={`w-full truncate rounded px-1.5 py-1 text-left text-label-sm hover:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${c.id === open ? 'bg-foreground/[0.07] font-medium' : ''}`}
                data-chat-item={c.id}
              >
                {c.title || t('specs.agent.chat.untitled')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  )
}

function ProposalCard({ message, proposal, busy, onApply }: { message: AgentChatMessage; proposal: AgentChatProposal; busy: boolean; onApply(messageId: string, proposalId: string): void }) {
  const { t } = useTranslation()
  const applied = proposal.applied
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-2" data-chat-proposal={proposal.id} data-proposal-kind={proposal.kind}>
      <p className="text-label-sm font-medium">{proposal.summary}</p>
      {proposal.kind === 'suggestion' ? (
        <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.proposal.suggestion', { title: proposal.documentTitle ?? t('specs.agent.chat.proposal.unknownDocument'), count: proposal.changes.length })}</p>
      ) : (
        <ul className="list-disc pl-4 text-label-sm">
          {proposal.items.map((item, i) => (
            <li key={i}>{item.title}</li>
          ))}
        </ul>
      )}
      {applied ? (
        <p className="text-label-sm text-foreground/70" data-proposal-applied="">
          {proposal.kind === 'suggestion'
            ? [t('specs.agent.chat.proposal.suggested', { count: applied.suggestionIds?.length ?? 0 }), applied.skipped ? t('specs.agent.chat.proposal.skipped', { count: applied.skipped }) : ''].filter(Boolean).join(' ')
            : t('specs.agent.chat.proposal.created', { keys: (applied.workItems ?? []).map((w) => w.key).join(', ') })}
        </p>
      ) : (
        <PrimaryButton className="h-7 self-start px-2 text-label-sm" disabled={busy || message.status !== 'done'} onClick={() => onApply(message.id, proposal.id)} data-proposal-apply={proposal.id}>
          {proposal.kind === 'suggestion' ? t('specs.agent.chat.proposal.suggest') : t('specs.agent.chat.proposal.create')}
        </PrimaryButton>
      )}
    </div>
  )
}

function Message({ message, props }: { message: AgentChatMessage; props: AskAgentViewProps }) {
  const { t } = useTranslation()
  if (message.role === 'person') {
    return (
      <li className="flex flex-col gap-0.5 self-end rounded-md bg-accent/10 px-2 py-1.5" data-chat-message="person">
        <span className="sr-only">{t('specs.agent.chat.you')}</span>
        <p className="whitespace-pre-wrap break-words text-label-sm">{message.text}</p>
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
      {message.proposals.map((p) => (
        <ProposalCard key={p.id} message={message} proposal={p} busy={props.state.busy} onApply={props.onApply} />
      ))}
    </li>
  )
}

/** The live region's words: the last whole sentence of the streaming answer, then that it ended. */
export function liveWords(messages: readonly AgentChatMessage[], t: (key: string) => string): string {
  const last = [...messages].reverse().find((m) => m.role === 'agent')
  if (!last) return ''
  if (last.status === 'streaming') return sentencesOf(visibleAnswerText(last.text, true), false).at(-1) ?? ''
  const problem = answerProblemKey(last)
  return problem ? t(problem) : last.status === 'done' ? t('specs.agent.chat.answered') : t('specs.agent.chat.canceled')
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
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-labelledby="spec-agent-chat-heading" data-agent-chat="">
      <h2 id="spec-agent-chat-heading" className="text-label-lg font-semibold">
        {t('specs.agent.chat.title')}
      </h2>
      <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.intro')}</p>
      <ChatList chats={state.chats} open={state.chatId} onOpen={props.onOpen} />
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
      {!props.setup && (
        <form className="flex flex-col gap-1.5" onSubmit={submit} data-chat-form="">
          <label htmlFor="spec-agent-chat-question" className="text-label-sm font-medium">
            {t('specs.agent.chat.questionLabel')}
          </label>
          <textarea
            id="spec-agent-chat-question"
            rows={3}
            value={state.draft}
            onChange={(e) => props.onDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(e)
            }}
            placeholder={t('specs.agent.chat.questionPlaceholder')}
            aria-describedby="spec-agent-chat-hint"
            aria-invalid={tooLong ? true : undefined}
            className={`min-h-16 rounded-md border bg-background px-2 py-1.5 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${tooLong ? 'border-destructive' : 'border-border'}`}
            data-chat-question=""
          />
          <p id="spec-agent-chat-hint" className={`text-label-sm ${tooLong ? 'text-destructive' : 'text-foreground/60'}`}>
            {t(tooLong ? 'specs.agent.chat.tooLong' : 'specs.agent.chat.hint', { count: formatNumber(chars, { locale: props.locale }), max: formatNumber(AGENT_CHAT_LIMITS.messageChars, { locale: props.locale }) })}
          </p>
          <PrimaryButton type="submit" className="h-7 self-start px-2 text-label-sm" disabled={!canSend} data-chat-send="">
            {state.busy && !streaming ? t('specs.agent.chat.sending') : t('specs.agent.chat.send')}
          </PrimaryButton>
        </form>
      )}
    </section>
  )
}

/** The store's state for React. */
function useChatState(store: ChatStore): ChatState {
  return useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
}

function placeHere(): ChatPlace | null {
  if (typeof window === 'undefined') return null
  const p = projectOfPath(window.location.pathname)
  return p ? { orgSlug: p.orgSlug, projectKey: p.key } : null
}

export interface AskAgentProps {
  store: ChatStore
  place: ChatPlace | null
  onCiteHere?: AskAgentViewProps['onCiteHere']
  /** ACC-2: the project whose agent's readiness decides between the question box and the setup card. */
  readiness?: { client: ReadinessClient; orgId: string; orgSlug: string; projectId: string }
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
export function AskAgent({ store, place, onCiteHere, readiness }: AskAgentProps) {
  const { i18n } = useTranslation()
  const state = useChatState(store)
  const { setup, setupDone } = useSetupCard(readiness)
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null)
  const onDelete = useCallback(
    (chatId: string) => {
      void store.remove(chatId).then(() => setConfirmingDelete(null))
    },
    [store],
  )
  return (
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
      onSend={() => void store.send()}
      onCancel={() => void store.cancel()}
      onAskDelete={setConfirmingDelete}
      onDelete={onDelete}
      onApply={(messageId, proposalId) => void store.apply(messageId, proposalId)}
      {...(onCiteHere ? { onCiteHere } : {})}
      setup={setup}
      setupDone={setupDone}
    />
  )
}

/** Moves the editor to the heading a doc citation names, when it is the document open; false otherwise. */
export function scrollToCitedHeading(ctx: Pick<SpecDocumentContext, 'documentId' | 'editor'>, citation: Extract<AgentChatCitation, { kind: 'doc' }>): boolean {
  const editor = ctx.editor
  if (citation.documentId !== ctx.documentId || !editor || editor.isDestroyed || !citation.blockId) return false
  return moveToHeading(editor, citation.blockId, { focus: true })
}

/** The Ask the agent tab of the editor's side panel: the chats started on this document. */
export function AskAgentPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: ChatClient }) {
  const store = useMemo(() => chatStoreFor(client, { orgId: ctx.orgId, projectId: ctx.projectId, documentId: ctx.documentId }), [client, ctx.orgId, ctx.projectId, ctx.documentId])
  const place = useMemo(placeHere, [])
  const onCiteHere = useCallback((c: Extract<AgentChatCitation, { kind: 'doc' }>) => scrollToCitedHeading(ctx, c), [ctx])
  // the newest chat of the document opens with the tab, once, when the list first arrives
  const state = useChatState(store)
  const openedNewest = useRef(false)
  useEffect(() => {
    if (openedNewest.current || !state.chats) return
    openedNewest.current = true
    if (state.chatId === null && state.messages.length === 0 && state.chats.length > 0) void store.open(state.chats[0]!.id)
  }, [state.chats, state.chatId, state.messages.length, store])
  const org = useOptionalCurrentOrg()
  const readiness = useMemo(() => ({ client, orgId: ctx.orgId, orgSlug: org?.slug ?? '', projectId: ctx.projectId }), [client, ctx.orgId, ctx.projectId, org?.slug])
  return <AskAgent store={store} place={place} onCiteHere={onCiteHere} readiness={readiness} />
}
