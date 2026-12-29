/**
 * EDT-1.2: what the list of the changed documents in an Ask the agent chat shows and does (`AgentChangesCard.tsx`).
 *
 * - `createChangesStore` reads the chat's changes (EDT-1.1's `specs.agentChats.changes`): every document where the
 *   chat's agent suggested or commented, with the chat's suggestions by status and its comments, and whether the
 *   person's role may decide (`canDecide`). It reads them again on `reload()`, which the box calls when the project's
 *   event stream says that suggestions, comments, approvals or specs changed (someone decided in a document's own
 *   panel, the agent suggested more), when the window gets the focus back, and after a decision. An answer older than
 *   the one shown is dropped. A chat that answers 404 (deleted meanwhile) has nothing to show.
 * - `decide(decision, documentId)` runs `specs.agentChats.decideChanges` for every listed document (`null`) or for
 *   one, then reads the counts again. Its outcome names what was decided and, document by document, what was not:
 *   suggestions someone typed in after the agent proposed them (still pending), a role that may not decide there, an
 *   approved document, a document deleted meanwhile, or one whose change could not be stored (nothing changed there).
 *
 * Nothing here decides without the person: the box asks first (`ConfirmDialog`), naming the documents and suggestions.
 */
import type { AgentChatChangedDocument, AgentChatChanges, AgentChatDocumentDecision, DecideAgentChatChangesResult, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { serverNow } from '../../../server-clock'
import { codeOf, statusOf } from '../../../shell/errors'
import type { Translate } from '../../editor/nodes/SpecTaskItemView'
import { openCounts, type OpenReview } from '../../suggestions/open-review'
import type { DecidedPart } from '../../suggestions/undo-stack'
import type { ChatPlace } from './answer'
import { documentPath } from './answer-changes'

export type ChangesClient = Pick<PlatformClient, 'call'>
export type ChangesDecision = 'accept' | 'reject'

/** The project event types after which the box reads its counts again. */
export const CHANGES_EVENT_TYPES: ReadonlySet<string> = new Set(['suggestion.changed', 'comment.changed', 'approval.changed', 'spec.changed'])
/** How long the box waits after an event before it reads (a bulk decision sends one event per suggestion). */
export const CHANGES_SETTLE_MS = 250

/** One line of a decision's outcome: an i18n key and its values. */
export interface ChangesLine {
  key: string
  values: Record<string, unknown>
  documentId?: string
}

export interface ChangesOutcome {
  decision: ChangesDecision
  /** "Accepted 4 suggestions in 2 documents." (or that nothing was decided) */
  summary: ChangesLine
  /** What was left, document by document. */
  lines: ChangesLine[]
}

export interface ChangesState {
  /** The chat's changes as last read; null until the first answer (or when the chat is gone). */
  changes: AgentChatChanges | null
  /** The first read failed (an i18n key); the box offers Retry. Later failures keep what is shown. */
  problem: string | null
  /** A decision on its way: of every document (`documentId` null) or of one. */
  deciding: { decision: ChangesDecision; documentId: string | null } | null
  outcome: ChangesOutcome | null
}

export interface ChangesStore {
  snapshot(): ChangesState
  subscribe(listener: () => void): () => void
  reload(): Promise<void>
  /**
   * Decides the chat's pending suggestions in every listed document the person may decide in, or in one; never
   * throws. `until` (`askedUntil`) is when the person was asked: what the agent suggested while the question stood waits on. The answer is
   * what the server decided; null when it decided nothing.
   */
  decide(decision: ChangesDecision, documentId: string | null, until?: string): Promise<DecideAgentChatChangesResult | null>
  dismissOutcome(): void
}

export interface ChangesTarget {
  orgId: string
  chatId: string
}

/** A document's name in the box: "Sign-in › Requirements", or a project document's title. */
export function documentLabel(d: Pick<AgentChatChangedDocument, 'specName' | 'title'>): string {
  return d.specName ? `${d.specName} › ${d.title}` : d.title
}

/** Where a document's link leads: the document, its Suggestions panel showing only this chat's (`?chat=`). */
export function changedDocumentHref(d: Pick<AgentChatChangedDocument, 'documentId' | 'specSlug' | 'kind' | 'name'>, place: ChatPlace | null, chatId: string): string | null {
  if (!place) return null
  // AGT-2.4: a system design's page is under /design/ and a skill's under /skills/, not /product/ (which has no such page)
  const path = documentPath(d, place)
  return path === null ? null : `${path}?chat=${encodeURIComponent(chatId)}`
}

/** Whether the box offers Accept and Reject for a document: the role may decide, something is pending, not approved. */
export function decidable(changes: Pick<AgentChatChanges, 'canDecide'>, d: Pick<AgentChatChangedDocument, 'suggestions' | 'locked'>): boolean {
  return changes.canDecide && d.suggestions.pending > 0 && !d.locked
}

/** The documents and pending suggestions a decision of every document (or of one) would take: the dialog's numbers. */
export function decisionScope(changes: AgentChatChanges, documentId: string | null): { documents: number; suggestions: number } {
  const docs = changes.documents.filter((d) => (documentId === null || d.documentId === documentId) && decidable(changes, d))
  return { documents: docs.length, suggestions: docs.reduce((n, d) => n + d.suggestions.pending, 0) }
}

/** The outcome's sentences: what was decided, then what each document left and why. */
export function outcomeOf(result: DecideAgentChatChangesResult, documents: ReadonlyArray<Pick<AgentChatChangedDocument, 'documentId' | 'specName' | 'title'>>): ChangesOutcome {
  const titles = new Map(documents.map((d) => [d.documentId, documentLabel(d)]))
  const decided = result.documents.filter((d) => d.decided.length > 0)
  const count = decided.reduce((n, d) => n + d.decided.length, 0)
  const accept = result.decision === 'accept'
  const summary: ChangesLine =
    count === 0
      ? { key: accept ? 'specs.agent.chat.changes.outcome.noneAccepted' : 'specs.agent.chat.changes.outcome.noneRejected', values: {} }
      : { key: accept ? 'specs.agent.chat.changes.outcome.accepted' : 'specs.agent.chat.changes.outcome.rejected', values: { suggestions: count, documents: decided.length } }
  const lines: ChangesLine[] = []
  for (const d of result.documents) lines.push(...documentLines(d, titles.get(d.documentId) ?? '', result.decision))
  return { decision: result.decision, summary, lines }
}

function documentLines(d: AgentChatDocumentDecision, title: string, decision: ChangesDecision): ChangesLine[] {
  const at = { documentId: d.documentId }
  if (d.outcome === 'refused') {
    switch (d.code) {
      case 'forbidden':
        return [{ ...at, key: decision === 'accept' ? 'specs.agent.chat.changes.outcome.cannotAccept' : 'specs.agent.chat.changes.outcome.cannotReject', values: { title } }]
      case 'document_locked':
        return [{ ...at, key: 'specs.agent.chat.changes.outcome.locked', values: { title } }]
      default:
        return [{ ...at, key: 'specs.agent.chat.changes.outcome.gone', values: { title } }]
    }
  }
  if (d.outcome === 'failed') return [{ ...at, key: 'specs.agent.chat.changes.outcome.failed', values: { title } }]
  const out: ChangesLine[] = []
  const changed = d.skipped.filter((s) => s.reason === 'changed_after_proposal').length
  const rivals = d.skipped.filter((s) => s.reason === 'same_text').length
  const other = d.skipped.length - changed - rivals
  if (changed > 0) out.push({ ...at, key: 'specs.agent.chat.changes.outcome.changed', values: { title, count: changed } })
  if (rivals > 0) out.push({ ...at, key: 'specs.agent.chat.changes.outcome.sameText', values: { title, count: rivals } })
  if (other > 0) out.push({ ...at, key: 'specs.agent.chat.changes.outcome.skipped', values: { title, count: other } })
  return out
}

/** "3 suggestions", "1 document": the numbers a sentence names, in the page's language. */
export function counted(t: Translate, locale: string, values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...values }
  if (typeof values.suggestions === 'number') out.suggestions = t('specs.agent.chat.changes.suggestionCount', { count: values.suggestions, n: formatNumber(values.suggestions, { locale }) })
  if (typeof values.documents === 'number') out.documents = t('specs.agent.chat.changes.documentCount', { count: values.documents, n: formatNumber(values.documents, { locale }) })
  if (typeof values.count === 'number') out.n = formatNumber(values.count, { locale })
  return out
}

export function say(line: ChangesLine, t: Translate, locale: string): string {
  return t(line.key, counted(t, locale, line.values))
}

export const outcomeWords = (outcome: ChangesOutcome, t: Translate, locale: string): string[] => [outcome.summary, ...outcome.lines].map((line) => say(line, t, locale))

/** LIV-5: what a decision did in each document, for Undo. */
export function decidedParts(result: DecideAgentChatChangesResult, documents: readonly AgentChatChangedDocument[], of: { name(d: AgentChatChangedDocument): string; href(d: AgentChatChangedDocument): string | null }): DecidedPart[] {
  return result.documents.flatMap(({ documentId, decided }) => {
    const d = documents.find((x) => x.documentId === documentId)
    return d && decided.length > 0 ? [{ documentId, name: of.name(d), href: of.href(d), id: decided[0]!, count: decided.length }] : []
  })
}

/**
 * The time up to which a decision takes suggestions, for a person who is asked now: this moment by the server's clock, which this page knows to a
 * few seconds, and at least that of the newest change in the list. The agent goes on writing while the question stands, and nobody has read that.
 */
export function askedUntil(changes: AgentChatChanges, now: number = serverNow()): string {
  return new Date(Math.max(now, ...changes.documents.map((d) => Date.parse(d.lastChangeAt)))).toISOString()
}

/** LIV-5: the same changes with what waits in the open document as its text says it, which is ahead of the server's answer. */
export function withOpenDocument(changes: AgentChatChanges, open: OpenReview | null): AgentChatChanges {
  if (!open) return changes
  return {
    ...changes,
    documents: changes.documents.map((d) => {
      const counts = openCounts(open, d.documentId, changes.chatId)
      return counts ? { ...d, ...counts, suggestions: { ...d.suggestions, pending: counts.adds + counts.takes } } : d
    }),
  }
}

/** The chat is gone (deleted meanwhile, in another tab), or was never this person's: 404. */
export function chatGone(error: unknown): boolean {
  return statusOf(error) === 404 || codeOf(error) === 'not_found'
}

/** A read the box shows nothing for: the chat is gone, or the person may no longer read the project (403). */
export function hidesBox(error: unknown): boolean {
  return chatGone(error) || statusOf(error) === 403
}

export function createChangesStore(client: ChangesClient, target: ChangesTarget): ChangesStore {
  let state: ChangesState = { changes: null, problem: null, deciding: null, outcome: null }
  const listeners = new Set<() => void>()
  let asked = 0
  let shown = 0
  let joined: Promise<void> | null = null
  const set = (next: Partial<ChangesState>) => {
    state = { ...state, ...next }
    for (const l of [...listeners]) l()
  }
  const params = { orgId: target.orgId, chatId: target.chatId }

  /** Asked for several times in the same moment (a box that opens asks, and so does whatever keeps it up to date), it is read once. */
  function reload(): Promise<void> {
    return (joined ??= Promise.resolve().then(() => {
      joined = null
      return read()
    }))
  }

  async function read(): Promise<void> {
    const mine = ++asked
    try {
      const changes = await client.call('specs.agentChats.changes', { params })
      if (mine < shown) return
      shown = mine
      set({ changes, problem: null })
    } catch (error) {
      if (mine < shown) return
      if (hidesBox(error)) {
        shown = mine
        set({ changes: null, problem: null })
        return
      }
      // a read that failed keeps what is shown; with nothing shown, the box says so with Retry
      if (state.changes === null) set({ problem: 'specs.agent.chat.changes.loadFailed' })
    }
  }

  async function decide(decision: ChangesDecision, documentId: string | null, until?: string): Promise<DecideAgentChatChangesResult | null> {
    if (state.deciding) return null
    const changes = state.changes
    const documents = changes?.documents ?? []
    // the documents the dialog counted: an approved one or one with nothing pending is not asked again
    const documentIds = documentId ? [documentId] : changes ? documents.filter((d) => decidable(changes, d)).map((d) => d.documentId) : []
    if (documentIds.length === 0) return null
    let result: DecideAgentChatChangesResult | null = null
    set({ deciding: { decision, documentId }, outcome: null })
    try {
      result = await client.call('specs.agentChats.decideChanges', { params, body: { decision, documentIds, ...(until && { until }) } })
      set({ deciding: null, outcome: outcomeOf(result, documents) })
    } catch (error) {
      const key = chatGone(error) ? 'specs.agent.chat.changes.outcome.chatGone' : 'specs.agent.chat.changes.outcome.requestFailed'
      set({ deciding: null, outcome: { decision, summary: { key, values: {} }, lines: [] } })
    }
    await reload()
    return result
  }

  return {
    snapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    reload,
    decide,
    dismissOutcome: () => set({ outcome: null }),
  }
}
