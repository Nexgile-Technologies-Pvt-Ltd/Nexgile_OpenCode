/**
 * LIV-5: brings a decision of this session back (`specs.suggestions.undo`), in each document that it was made in, and says document by
 * document what came back and, where nothing did, why. Used by the review bar and the agent's box.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import type { Translate } from '../editor/nodes/SpecTaskItemView'
import { UNDO_REFUSED_KEYS } from './dock-model'
import { decisionErrorKey, RETRYABLE_ERRORS, SUGGESTION_ERROR_KEYS } from './errors'
import type { DecidedEntry, UndoStack } from './undo-stack'

export interface UndoneDecision {
  /** One sentence for each document. */
  words: string[]
  /** The suggestions that wait again, by document. */
  back: ReadonlyMap<string, readonly string[]>
  /** The i18n key of what went wrong. */
  problem: string | null
  /** Nothing was brought back, and trying again can help. */
  canRetry: boolean
}

export async function undoDecision(client: Pick<PlatformClient, 'call'>, stack: UndoStack, entry: DecidedEntry, t: Translate): Promise<UndoneDecision> {
  const words: string[] = []
  const back = new Map<string, string[]>()
  let problem: string | null = null
  for (const part of entry.parts) {
    try {
      const { undone, refused } = await client.call('specs.suggestions.undo', { params: { orgId: entry.orgId, documentId: part.documentId }, body: { ids: [part.id] } })
      if (undone.length > 0) {
        words.push(t('specs.suggestions.dock.undone', { count: undone.length, name: part.name }))
        back.set(part.documentId, undone.map((r) => r.id))
      }
      if (refused[0]) words.push(t(UNDO_REFUSED_KEYS[refused[0].reason], { name: part.name }))
    } catch (error) {
      problem = decisionErrorKey(error)
    }
  }
  const isNothingBack = problem !== null && words.length === 0
  const canRetry = isNothingBack && RETRYABLE_ERRORS.has(problem!)
  // in an approved document it can be brought back once somebody opened that again
  if (!canRetry && !(isNothingBack && problem === SUGGESTION_ERROR_KEYS.document_locked)) stack.remove(entry.key)
  return { words, back, problem, canRetry }
}

/** "Undo: accept 4 changes in Basket merge". */
export function undoWords(entry: DecidedEntry, t: Translate): string {
  return t(entry.decision === 'accept' ? 'specs.suggestions.dock.undoAccepted' : 'specs.suggestions.dock.undoRejected', { count: entry.parts.reduce((n, p) => n + p.count, 0), name: entry.parts.map((p) => p.name).join(', ') })
}
