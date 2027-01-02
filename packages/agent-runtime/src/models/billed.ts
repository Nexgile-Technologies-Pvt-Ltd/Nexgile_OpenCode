/**
 * What a maker wants for a question that brought no whole answer: a filter stopped it, or nobody waited for it any more. Each of them says something else,
 * and the numbers that come with such an answer do not say whether they are on the bill. What nobody says counts as paid, so that no limit counts too little.
 *
 * Read on 2 January 2027:
 * - Claude: https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/pricing ("These rules apply on every platform")
 * - The Gemini API: https://ai.google.dev/gemini-api/docs/billing ("Am I charged for failed, blocked, or canceled requests?")
 * - Azure: https://learn.microsoft.com/en-us/azure/foundry-classic/openai/faq ("Why are failed API calls generating a charge?")
 * - OpenAI counts a broken-off answer and says nothing of it here: https://community.openai.com/t/cancelling-stream-does-not-show-usage/1377768
 */
import type { ModelFailure, ModelUsage } from '../contracts/index.ts'
import type { ConnectionKind } from './settings.ts'

/** Claude has said no before it wrote a word, and wants nothing for it. Of other subjects, and of one that is new, it wants what it has read. */
const CLAUDE_TAKES_NOTHING: ReadonlySet<string | null> = new Set([null, 'cyber', 'cryptanalysis', 'general_harms'])

export interface Ended {
  kind: ConnectionKind
  code: ModelFailure
  /** Null: no answer came. */
  status: number | null
  /** Pieces of an answer that came. */
  pieces: number
  /** There are words in it, or thoughts. */
  hasWords: boolean
  /** Why the maker stopped, in its own words. */
  stopReason: string | null
  /** Of Claude: the subject for which it said no, or null for none. Missing: it did not say no, or nobody says why. */
  refusedFor?: string | null | undefined
  /** Gemini did not even begin: it did not like the question. */
  isBlocked?: boolean | undefined
}

/** What of these numbers is on the bill. Null: nothing. */
export function billedOf(usage: ModelUsage, { kind, code, status, pieces, hasWords, stopReason, refusedFor, isBlocked }: Ended): ModelUsage | null {
  const onlyRead = { ...usage, output: 0 }
  // Azure lets its filter read the question, and wants money for that although it answers with an error
  if (kind === 'azure-openai' && code === 'filtered' && status === 400 && pieces === 0) return onlyRead
  if (code !== 'broken_answer' && !(code === 'filtered' && pieces > 0)) return null
  if (hasWords) return usage
  if (refusedFor !== undefined) return CLAUDE_TAKES_NOTHING.has(refusedFor) ? null : usage
  if (isBlocked) return kind === 'google-gemini' ? null : onlyRead
  if (kind !== 'google-gemini') return usage
  return stopReason === null ? usage : stopReason.toUpperCase() === 'SAFETY' ? onlyRead : null
}

/** Whether a question is on the bill that was broken off from here. `status`: of the answer, as far as one came. */
export const isCutPaid = (kind: ConnectionKind, { status, pieces }: Pick<Ended, 'status' | 'pieces'>): boolean =>
  pieces > 0 || (kind !== 'google-gemini' && (status === null || status < 400))

/** A question went out, and no number came back. Its maker may have read it, and then it is on the bill: nobody can say it here. */
export const mayBeBilled = (kind: ConnectionKind, { status, isSilent }: { status: number | null; isSilent: boolean }): boolean =>
  (isSilent && kind !== 'google-gemini') || (kind === 'azure-openai' && status === 408)
