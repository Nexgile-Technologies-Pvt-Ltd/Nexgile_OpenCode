/**
 * OLD-1: one decision on everything that a run wrote from the code (`?recovery=<run>`): "Accept all: 196 suggestions in 28 documents". A run
 * writes tens to hundreds of documents, so it goes document by document (`specs.suggestions.decide`, each all or none), says how far it is and
 * can be stopped: what was decided until then stays, and the rest still waits.
 *
 * - `readRun` reads which documents wait before the person is asked. The decision takes those and no other: a document that somebody creates
 *   while it goes on was not in the numbers that the person said yes to.
 * - An approved document, a role that may not decide there and a document that is gone are said and passed over. No answer from the server ends it.
 * - The server lets a person send so many changes a minute: a decision over more documents than that waits for its turn.
 */
import type { AgentChatDecideCode, AgentChatDocumentDecision, DecideAgentChatChangesResult, PendingSuggestionsDocument, PlatformClient } from '@nexgile/platform-client'
import { codeOf, retryAfterOf, statusOf } from '../../shell/errors'
import type { ChatPlace } from '../agent/chat/answer'
import { outcomeOf, say, type ChangesDecision } from '../agent/chat/changes'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { changedDocumentName } from './dock-model'
import { nextDocumentHref, NO_REVIEW_FILTERS, type ReviewFilters } from './review-model'
import type { DecidedPart } from './undo-stack'

type Client = Pick<PlatformClient, 'call'>

export interface RunOfDocuments {
  orgId: string
  projectId: string
  runId: string
}

/** The filters under which the bar goes through what a run wrote. */
export const runFilters = (runId: string): ReviewFilters => ({ ...NO_REVIEW_FILTERS, source: 'agent', recovery: runId.toLowerCase() })

/** The documents in which something of the run waits, in the order in which the bar goes through them. */
export async function readRun(client: Client, { orgId, projectId, runId }: RunOfDocuments): Promise<PendingSuggestionsDocument[]> {
  const found = new Map<string, PendingSuggestionsDocument>()
  let all: number | null = null
  for (let after: string | undefined; ; ) {
    const { documents, total } = await client.call('specs.suggestions.pendingDocuments', { params: { orgId, projectId }, query: { source: 'agent', recovery: runId, ...(after ? { after } : {}) } })
    const before = found.size
    for (const d of documents) if (!found.has(d.documentId)) found.set(d.documentId, d)
    all ??= total
    // the list goes round: nothing new means that it is through, also where somebody decided on some meanwhile
    if (found.size >= all || found.size === before) return [...found.values()]
    after = documents.at(-1)!.documentId
  }
}

/** What a decision on these takes: an approved document is passed over. */
export function waitingIn(documents: readonly PendingSuggestionsDocument[]): { documents: number; suggestions: number } {
  const open = documents.filter((d) => !d.locked)
  return { documents: open.length, suggestions: open.reduce((n, d) => n + d.pending, 0) }
}

export interface DecidedRun {
  result: DecideAgentChatChangesResult
  /** How many of the documents were gone through. */
  done: number
  ended: 'through' | 'stopped' | 'no_answer'
}

/** What the server says of a document that is not the fault of the decision as a whole. */
const REFUSED: Readonly<Record<string, AgentChatDecideCode>> = { forbidden: 'forbidden', document_locked: 'document_locked', change_request_required: 'document_locked', not_found: 'not_found' }
/** So long is waited for the server's turn where it does not say how long. */
const TURN_SECONDS = 5

export interface DecideRunOptions {
  onStep?(done: number): void
  isStopped?(): boolean
  wait?(ms: number): Promise<void>
}

export async function decideRun(client: Client, { orgId, runId }: Pick<RunOfDocuments, 'orgId' | 'runId'>, documents: readonly PendingSuggestionsDocument[], decision: ChangesDecision, options: DecideRunOptions = {}): Promise<DecidedRun> {
  const { onStep, isStopped = () => false, wait = (ms) => new Promise((done) => setTimeout(done, ms)) } = options
  const answers: AgentChatDocumentDecision[] = []
  const end = (ended: DecidedRun['ended']): DecidedRun => ({ result: { decision, documents: answers }, done: answers.length, ended })
  for (const { documentId, locked } of documents) {
    const left = (code: AgentChatDecideCode, outcome: 'refused' | 'failed' = 'refused') => answers.push({ documentId, outcome, code, decided: [], skipped: [] })
    if (locked) left('document_locked')
    while (!locked) {
      if (isStopped()) return end('stopped')
      try {
        const { decided, skipped } = await client.call('specs.suggestions.decide', { params: { orgId, documentId }, body: { decision, source: 'agent', recovery: runId } })
        answers.push({ documentId, outcome: 'decided', code: null, decided: decided.map((r) => r.id), skipped })
      } catch (error) {
        const status = statusOf(error)
        if (status === 429) {
          await wait(retryAfterOf(error, TURN_SECONDS) * 1000)
          continue
        }
        // signed out, or nobody answers: the next document would fare no better
        if (!status || status === 401) return end('no_answer')
        const code = REFUSED[codeOf(error) ?? '']
        if (code) left(code)
        else left('unavailable', 'failed')
      }
      break
    }
    onStep?.(answers.length)
  }
  return end('through')
}

/** So many documents that something was left in are named; the others are counted. */
export const NAMED_LEFT = 5

/** "Accepted 195 suggestions in 28 documents. 1 suggestion in Reminders was changed …" */
export function decidedRunWords({ result, done, ended }: DecidedRun, documents: readonly PendingSuggestionsDocument[], t: Translate, locale: string): string[] {
  const { summary, lines } = outcomeOf(result, documents)
  const more = lines.length - NAMED_LEFT
  return [
    say(summary, t, locale),
    ...(ended === 'through' ? [] : [t(ended === 'stopped' ? 'specs.suggestions.run.stopped' : 'specs.suggestions.run.noAnswer', { done, all: documents.length })]),
    ...lines.slice(0, NAMED_LEFT).map((line) => say(line, t, locale)),
    ...(more > 0 ? [t('specs.suggestions.run.more', { count: more })] : []),
  ]
}

/** What Undo has to ask for, document by document. */
export function partsOfRun({ result }: DecidedRun, documents: readonly PendingSuggestionsDocument[], place: ChatPlace | null, runId: string, t: Translate): DecidedPart[] {
  const filters = runFilters(runId)
  return result.documents.flatMap(({ documentId, decided }) => {
    const d = documents.find((one) => one.documentId === documentId)
    return d && decided.length > 0 ? [{ documentId, name: changedDocumentName(d, t), href: nextDocumentHref(d, place, filters), id: decided[0]!, count: decided.length }] : []
  })
}
