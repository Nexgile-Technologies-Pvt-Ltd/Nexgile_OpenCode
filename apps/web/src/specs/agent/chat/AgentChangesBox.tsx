/**
 * EDT-1.2: the **Agent changes** box of an Ask the agent chat, above its question box (the drawer and the project's
 * Agent page). It lists every document where the chat's agent suggested or commented (`changes.ts`), each with the
 * chat's suggestions by status and its comments, and a link that opens the document with its Suggestions panel showing
 * only this chat's (`?chat=`).
 *
 * - **Accept all** and **Reject all** decide the chat's pending suggestions in every listed document, and **Accept** and
 *   **Reject** on a document in that one, each after a confirmation naming the documents and the suggestions. Each
 *   document is decided on its own, all or nothing there (SPC-04's bulk decision); a suggestion someone typed in after
 *   the agent proposed it stays pending. The outcome below the list says what was decided and, per document, what was
 *   not and why; it is read out (`aria-live`), and the focus goes to it when the buttons it came from are gone.
 * - Only a role that may decide (`canDecide`, Editors and above) gets the buttons; an approved document has none.
 * - It follows the documents without a reload: a decision in a document's own panel, a new suggestion of the agent, an
 *   approval or a deleted spec (the project's event stream), and the window's focus coming back.
 * - Nothing shows until the chat has changed something; a chat deleted meanwhile shows nothing.
 */
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentChatChangedDocument, AgentChatChanges } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { DangerButton, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { ConfirmDialog } from '../../../settings/components/ConfirmDialog'
import { ShellLink } from '../../components/parts'
import { useProjectEventsOf } from '../../design-docs/links-store'
import type { ChatPlace } from './answer'
import { CHANGES_EVENT_TYPES, changedDocumentHref, createChangesStore, decidable, decisionScope, documentLabel, type ChangesClient, type ChangesDecision, type ChangesLine, type ChangesState } from './changes'

type Translate = (key: string, values?: Record<string, unknown>) => string

export interface AgentChangesBoxProps {
  client: ChangesClient
  orgId: string
  projectId: string
  chatId: string
  place: ChatPlace | null
  /** Changes when an answer of the chat ends (its id and status): the counts are read again. */
  answerKey?: string
  /** A document's link was followed (the drawer closes where it lies over the page). */
  onFollow?(): void
}

/** "3 suggestions", "1 document": the numbers a sentence names, in the page's language. */
function counted(t: Translate, locale: string, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values }
  if (typeof values.suggestions === 'number') out.suggestions = t('specs.agent.chat.changes.suggestionCount', { count: values.suggestions, n: formatNumber(values.suggestions, { locale }) })
  if (typeof values.documents === 'number') out.documents = t('specs.agent.chat.changes.documentCount', { count: values.documents, n: formatNumber(values.documents, { locale }) })
  if (typeof values.count === 'number') out.n = formatNumber(values.count, { locale })
  return out
}

function say(line: ChangesLine, t: Translate, locale: string): string {
  return t(line.key, counted(t, locale, line.values))
}

/** The document's counts: pending, accepted and rejected always; withdrawn, outdated and comments when there are some. */
function countsText(d: AgentChatChangedDocument, t: Translate, locale: string): string {
  const n = (count: number) => formatNumber(count, { locale })
  const parts = [
    t('specs.agent.chat.changes.pending', { n: n(d.suggestions.pending) }),
    t('specs.agent.chat.changes.accepted', { n: n(d.suggestions.accepted) }),
    t('specs.agent.chat.changes.rejected', { n: n(d.suggestions.rejected) }),
  ]
  if (d.suggestions.withdrawn > 0) parts.push(t('specs.agent.chat.changes.withdrawn', { n: n(d.suggestions.withdrawn) }))
  if (d.suggestions.outdated > 0) parts.push(t('specs.agent.chat.changes.outdated', { n: n(d.suggestions.outdated) }))
  if (d.comments > 0) parts.push(t('specs.agent.chat.changes.comments', { count: d.comments, n: n(d.comments) }))
  return parts.join(' · ')
}

export interface Confirming {
  decision: ChangesDecision
  documentId: string | null
  documents: number
  suggestions: number
  title: string | null
}

export function AgentChangesBox({ client, orgId, projectId, chatId, place, answerKey, onFollow }: AgentChangesBoxProps) {
  const store = useMemo(() => createChangesStore(client, { orgId, chatId }), [client, orgId, chatId])
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const [confirming, setConfirming] = useState<Confirming | null>(null)
  const outcomeRef = useRef<HTMLDivElement>(null)
  // after a decision the outcome takes the focus (the button pressed may be gone, nothing pending any more): in an
  // effect, which runs after the dialog's own cleanup gave the focus back to its opener
  const [decisions, setDecisions] = useState(0)
  useEffect(() => {
    if (decisions > 0 && !confirming) outcomeRef.current?.focus()
  }, [decisions, confirming])

  // read on opening, and again when an answer of the chat ends
  useEffect(() => {
    void store.reload()
  }, [store, answerKey])
  useProjectEventsOf(orgId, projectId, (event) => CHANGES_EVENT_TYPES.has(event.type), () => void store.reload())
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onFocus = () => void store.reload()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [store])

  return (
    <AgentChangesView
      state={state}
      chatId={chatId}
      place={place}
      confirming={confirming}
      outcomeRef={outcomeRef}
      onAsk={setConfirming}
      onRetry={() => void store.reload()}
      onFollow={onFollow}
      onCloseConfirm={() => setConfirming(null)}
      onConfirm={async (c) => {
        await store.decide(c.decision, c.documentId)
        setConfirming(null)
        setDecisions((n) => n + 1)
      }}
    />
  )
}

export interface AgentChangesViewProps {
  state: ChangesState
  chatId: string
  place: ChatPlace | null
  confirming: Confirming | null
  outcomeRef?: Ref<HTMLDivElement>
  onAsk(confirming: Confirming): void
  onRetry(): void
  onFollow?(): void
  onCloseConfirm(): void
  onConfirm(confirming: Confirming): Promise<void>
}

/** The box as drawn from its state (the unit tests draw it). */
export function AgentChangesView({ state, chatId, place, confirming, outcomeRef, onAsk, onRetry, onFollow, onCloseConfirm, onConfirm }: AgentChangesViewProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const headingId = useId()
  const changes = state.changes
  if (state.problem && !changes) {
    return (
      <div className="flex flex-wrap items-center gap-2 rounded-md border border-border px-2 py-1.5 text-label-sm" data-agent-changes-problem="">
        <span className="text-destructive">{t(state.problem)}</span>
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onRetry} data-agent-changes-retry="">
          {t('specs.agent.chat.changes.retry')}
        </SecondaryButton>
      </div>
    )
  }
  const outcome = (
    <div ref={outcomeRef} tabIndex={-1} className="flex flex-col gap-0.5 rounded-sm text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-live="polite" data-agent-changes-outcome={state.outcome ? state.outcome.decision : ''}>
      {state.outcome && (
        <>
          <p className="font-medium" data-agent-changes-summary={state.outcome.summary.key}>
            {say(state.outcome.summary, t, locale)}
          </p>
          {state.outcome.lines.length > 0 && (
            <ul className="flex flex-col gap-0.5">
              {state.outcome.lines.map((line, i) => (
                <li key={i} className="text-foreground/80" data-agent-changes-line={line.key} data-agent-changes-line-document={line.documentId ?? ''}>
                  {say(line, t, locale)}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
  if (!changes || changes.documents.length === 0) {
    // the chat or its documents went while a decision ran: what it did (or why not) stays until the next one
    if (!state.outcome) return null
    return (
      <section className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2" aria-labelledby={headingId} data-agent-changes="" data-agent-changes-chat={chatId}>
        <h3 id={headingId} className="text-label-sm font-semibold">
          {t('specs.agent.chat.changes.title')}
        </h3>
        {outcome}
      </section>
    )
  }

  const all = decisionScope(changes, null)
  const ask = (decision: ChangesDecision, d: AgentChatChangedDocument | null) => {
    const scope = decisionScope(changes, d ? d.documentId : null)
    if (scope.suggestions === 0) return
    onAsk({ decision, documentId: d ? d.documentId : null, ...scope, title: d ? documentLabel(d) : null })
  }
  const busy = state.deciding !== null

  return (
    <section className="flex min-w-0 flex-col gap-1.5 rounded-md border border-border p-2" aria-labelledby={headingId} data-agent-changes="" data-agent-changes-chat={chatId}>
      {confirming && <DecideDialog confirming={confirming} locale={locale} onClose={onCloseConfirm} onConfirm={() => onConfirm(confirming)} />}
      <h3 id={headingId} className="text-label-sm font-semibold">
        {t('specs.agent.chat.changes.title')}
      </h3>
      <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.changes.intro', { count: changes.documents.length, n: formatNumber(changes.documents.length, { locale }) })}</p>
      {/* a list of its own that scrolls from 768 px; below, the drawer (a full-screen sheet) scrolls, never two lists in one */}
      <ul className="flex flex-col gap-1 md:max-h-56 md:overflow-y-auto" data-agent-changes-list="">
        {changes.documents.map((d) => (
          <DocumentRow key={d.documentId} d={d} changes={changes} chatId={chatId} place={place} busy={busy} locale={locale} onAsk={ask} onFollow={onFollow} />
        ))}
      </ul>
      {changes.truncated && <p className="text-label-sm text-foreground/70">{t('specs.agent.chat.changes.truncated', { n: formatNumber(changes.documents.length, { locale }) })}</p>}
      {changes.canDecide ? (
        all.suggestions > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <PrimaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={() => ask('accept', null)} data-agent-changes-accept-all="">
              {state.deciding?.documentId === null && state.deciding.decision === 'accept' ? t('specs.agent.chat.changes.accepting') : t('specs.agent.chat.changes.acceptAll')}
            </PrimaryButton>
            <SecondaryButton className="h-7 px-2 text-label-sm" disabled={busy} onClick={() => ask('reject', null)} data-agent-changes-reject-all="">
              {state.deciding?.documentId === null && state.deciding.decision === 'reject' ? t('specs.agent.chat.changes.rejecting') : t('specs.agent.chat.changes.rejectAll')}
            </SecondaryButton>
          </div>
        )
      ) : (
        <p className="text-label-sm text-foreground/70" data-agent-changes-cannot-decide="">
          {t('specs.agent.chat.changes.cannotDecide')}
        </p>
      )}
      {outcome}
    </section>
  )
}

function DocumentRow({ d, changes, chatId, place, busy, locale, onAsk, onFollow }: {
  d: AgentChatChangedDocument
  changes: AgentChatChanges
  chatId: string
  place: ChatPlace | null
  busy: boolean
  locale: string
  onAsk(decision: ChangesDecision, d: AgentChatChangedDocument): void
  onFollow?(): void
}) {
  const { t } = useTranslation()
  const label = documentLabel(d)
  const href = changedDocumentHref(d, place, chatId)
  const n = formatNumber(d.suggestions.pending, { locale })
  return (
    <li className="flex min-w-0 flex-col gap-0.5 rounded px-1 py-1 hover:bg-foreground/[0.03]" data-agent-changes-document={d.documentId} data-pending={d.suggestions.pending}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
        {/* the document first, its spec under it on one line: a long spec name never hides which document it is */}
        {href ? (
          <ShellLink href={href} className="flex min-w-0 max-w-full flex-col text-label-sm text-accent underline-offset-2 hover:underline" title={label} aria-label={label} onClick={() => onFollow?.()} data-agent-changes-link="">
            <DocumentName d={d} />
          </ShellLink>
        ) : (
          <span className="flex min-w-0 max-w-full flex-col text-label-sm" title={label}>
            <DocumentName d={d} />
          </span>
        )}
        {d.locked && (
          <span className="rounded-full border border-border px-1.5 text-label-sm text-foreground/70" data-agent-changes-locked="">
            {t('specs.agent.chat.changes.approved')}
          </span>
        )}
      </div>
      <p className="text-label-sm text-foreground/70" data-agent-changes-counts="">
        {countsText(d, t, locale)}
      </p>
      {decidable(changes, d) && (
        <div className="flex flex-wrap gap-1.5">
          <SecondaryButton className="h-6 px-1.5 text-label-sm" disabled={busy} aria-label={t('specs.agent.chat.changes.acceptDocument', { count: d.suggestions.pending, n, title: label })} onClick={() => onAsk('accept', d)} data-agent-changes-accept={d.documentId}>
            {t('specs.agent.chat.changes.accept')}
          </SecondaryButton>
          <SecondaryButton className="h-6 px-1.5 text-label-sm" disabled={busy} aria-label={t('specs.agent.chat.changes.rejectDocument', { count: d.suggestions.pending, n, title: label })} onClick={() => onAsk('reject', d)} data-agent-changes-reject={d.documentId}>
            {t('specs.agent.chat.changes.reject')}
          </SecondaryButton>
        </div>
      )}
    </li>
  )
}

function DocumentName({ d }: { d: AgentChatChangedDocument }) {
  return (
    <>
      <span className="break-words font-medium">{d.title}</span>
      {d.specName && <span className="truncate text-foreground/70">{d.specName}</span>}
    </>
  )
}

function DecideDialog({ confirming, locale, onClose, onConfirm }: { confirming: Confirming; locale: string; onClose(): void; onConfirm(): Promise<void> }) {
  const { t } = useTranslation()
  const accept = confirming.decision === 'accept'
  const values = counted(t, locale, { suggestions: confirming.suggestions, documents: confirming.documents })
  const title =
    confirming.title === null
      ? t(accept ? 'specs.agent.chat.changes.confirm.acceptAllTitle' : 'specs.agent.chat.changes.confirm.rejectAllTitle', values)
      : t(accept ? 'specs.agent.chat.changes.confirm.acceptOneTitle' : 'specs.agent.chat.changes.confirm.rejectOneTitle', { ...values, title: confirming.title })
  return (
    <ConfirmDialog
      name="agent-chat-changes"
      danger={!accept}
      title={title}
      description={<p>{t(accept ? 'specs.agent.chat.changes.confirm.acceptDescription' : 'specs.agent.chat.changes.confirm.rejectDescription', values)}</p>}
      confirmLabel={t(accept ? 'specs.agent.chat.changes.confirm.accept' : 'specs.agent.chat.changes.confirm.reject', values)}
      busyLabel={t(accept ? 'specs.agent.chat.changes.accepting' : 'specs.agent.chat.changes.rejecting')}
      onClose={onClose}
      onConfirm={onConfirm}
    />
  )
}
