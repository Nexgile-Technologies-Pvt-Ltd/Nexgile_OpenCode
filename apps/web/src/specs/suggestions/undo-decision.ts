/**
 * LIV-5: brings a decision of this session back (`specs.suggestions.undo`), in each document that it was made in, and says document by
 * document what came back and, where nothing did, why. Used by the review bar, the agent's box and the page of an old system.
 *
 * A decision on everything that a run wrote (OLD-1) stands in many documents: they are counted and not named, and what the server did not
 * answer for stays to be undone.
 */
import type { PlatformClient, UndoDecisionReason } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { retryAfterOf, statusOf } from '../../shell/errors'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { UNDO_REFUSED_KEYS } from './dock-model'
import { decisionErrorKey, RETRYABLE_ERRORS, SUGGESTION_ERROR_KEYS } from './errors'
import type { DecidedEntry, DecidedPart, UndoStack } from './undo-stack'

/** So many documents of one decision are named; more than these are counted. */
export const NAMED_PARTS = 5
/** So long is waited for the server's turn where it does not say how long. */
const TURN_SECONDS = 5

const documentsIn = (count: number, t: Translate): string => t('specs.agent.chat.changes.documentCount', { count, n: formatNumber(count) })

export interface UndoneDecision {
  /** One sentence for each document. */
  words: string[]
  /** The suggestions that wait again, by document. */
  back: ReadonlyMap<string, readonly string[]>
  /** The i18n key of what went wrong. */
  problem: string | null
  /** What trying again can still bring back: all of it, or the documents that nobody answered for. */
  left: DecidedEntry | null
}

export async function undoDecision(client: Pick<PlatformClient, 'call'>, stack: UndoStack, entry: DecidedEntry, t: Translate, wait: (ms: number) => Promise<void> = (ms) => new Promise((done) => setTimeout(done, ms))): Promise<UndoneDecision> {
  const isNamed = entry.parts.length <= NAMED_PARTS
  const words: string[] = []
  const refusals = new Map<UndoDecisionReason, DecidedPart[]>()
  const unanswered: DecidedPart[] = []
  const back = new Map<string, string[]>()
  let problem: string | null = null
  const parts = [...entry.parts]
  for (let part = parts.shift(); part; part = parts.shift()) {
    try {
      const { undone, refused } = await client.call('specs.suggestions.undo', { params: { orgId: entry.orgId, documentId: part.documentId }, body: { ids: [part.id] } })
      if (undone.length > 0) {
        if (isNamed) words.push(t('specs.suggestions.dock.undone', { count: undone.length, name: part.name }))
        back.set(part.documentId, undone.map((r) => r.id))
      }
      if (refused[0] && isNamed) words.push(t(UNDO_REFUSED_KEYS[refused[0].reason], { name: part.name }))
      else if (refused[0]) refusals.set(refused[0].reason, [...(refusals.get(refused[0].reason) ?? []), part])
    } catch (error) {
      if (!isNamed && statusOf(error) === 429) {
        await wait(retryAfterOf(error, TURN_SECONDS) * 1000)
        parts.unshift(part)
        continue
      }
      problem = decisionErrorKey(error)
      if (RETRYABLE_ERRORS.has(problem)) unanswered.push(part)
      // nobody answers: the next document would fare no better
      if (!isNamed && !statusOf(error)) unanswered.push(...parts.splice(0))
    }
  }
  if (!isNamed && back.size > 0) words.push(t('specs.suggestions.dock.undone', { count: [...back.values()].reduce((n, ids) => n + ids.length, 0), name: documentsIn(back.size, t) }))
  for (const [reason, those] of refusals) words.push(t(UNDO_REFUSED_KEYS[reason], { name: those.length > NAMED_PARTS ? documentsIn(those.length, t) : those.map((p) => p.name).join(', ') }))
  const isNothingBack = problem !== null && words.length === 0
  const canRetry = isNothingBack && RETRYABLE_ERRORS.has(problem!)
  // in an approved document it can be brought back once somebody opened that again
  let left = canRetry ? entry : null
  if (!canRetry && !(isNothingBack && problem === SUGGESTION_ERROR_KEYS.document_locked)) {
    stack.remove(entry.key)
    if (unanswered.length > 0) left = stack.add({ orgId: entry.orgId, projectId: entry.projectId, chatId: entry.chatId, decision: entry.decision, parts: unanswered }, entry.at)
  }
  return { words, back, problem, left }
}

/** "Undo: accept 4 changes in Basket merge". */
export function undoWords(entry: DecidedEntry, t: Translate): string {
  return t(entry.decision === 'accept' ? 'specs.suggestions.dock.undoAccepted' : 'specs.suggestions.dock.undoRejected', { count: entry.parts.reduce((n, p) => n + p.count, 0), name: entry.parts.length > NAMED_PARTS ? documentsIn(entry.parts.length, t) : entry.parts.map((p) => p.name).join(', ') })
}
