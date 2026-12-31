/** EAS-4: one decision about the personal data in many files, and what it is for each of them. The server checks every one again. */
import { PERSONAL_DATA_REASON_MIN_CHARS, type KnowledgePersonalData, type KnowledgePersonalDataDecision } from '@nexgile/platform-client'
import { askedKinds, decisionOf, firstChoices, onlyDelete } from '../../personal-data/model'

export type DecideHow = 'hide' | 'keep' | 'discard'

/** The decision for one file; null: this one cannot be decided that way, such as a PDF, in which nothing can be hidden. */
export function decisionFor(data: Pick<KnowledgePersonalData, 'version' | 'findings' | 'policy' | 'canHide'>, how: DecideHow, reason: string): KnowledgePersonalDataDecision | null {
  if (how === 'discard') return { decision: 'discard', version: data.version }
  if (onlyDelete(data) || (how === 'hide' && !data.canHide)) return null
  const choices = how === 'hide' ? firstChoices(data) : Object.fromEntries(askedKinds(data).map(({ kind }) => [kind, 'keep' as const]))
  const made = decisionOf(data, choices, reason)
  return 'body' in made ? made.body : null
}

export const isReason = (words: string): boolean => words.trim().length >= PERSONAL_DATA_REASON_MIN_CHARS
