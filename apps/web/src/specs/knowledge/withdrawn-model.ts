/** TRC-3: the words for a knowledge file that was withdrawn, without React. */
import { KNOWLEDGE_REASONS_BY_HAND, withdrawalAsksFrom, type KnowledgeReasonByHand, type KnowledgeWithdrawalReason, type KnowledgeWithdrawnMark } from '@nexgile/platform-client/schemas/knowledge-withdrawals'
import { serverNow } from '../../server-clock'

/** The kill switch: while off, no file shows as withdrawn and nobody can mark one. */
export const KNOWLEDGE_WITHDRAWALS_FLAG = 'specs.knowledge_withdrawals'

const REASON_KEYS: Record<KnowledgeWithdrawalReason, string> = {
  archived: 'specs.knowledge.withdrawn.reason.archived',
  deleted: 'specs.knowledge.withdrawn.reason.deleted',
  out_of_scope: 'specs.knowledge.withdrawn.reason.outOfScope',
  no_access: 'specs.knowledge.withdrawn.reason.noAccess',
  no_longer_applies: 'specs.knowledge.withdrawn.reason.noLongerApplies',
}

/** Why the file is withdrawn, as a sentence. */
export const withdrawnReasonKey = (reason: KnowledgeWithdrawalReason | null): string => (reason === null ? 'specs.knowledge.withdrawn.reason.notListed' : REASON_KEYS[reason])

/** From when on people are asked about requirements that rest on it; null when that is already so. */
export function asksLater(mark: KnowledgeWithdrawnMark, now = serverNow()): string | null {
  const from = withdrawalAsksFrom({ at: mark.at, reason: mark.reason })
  return from.getTime() > now && mark.reason === 'no_access' ? from.toISOString() : null
}

const CHOICE_KEYS: Record<KnowledgeReasonByHand, string> = {
  no_longer_applies: 'specs.knowledge.withdrawn.choose.noLongerApplies',
  archived: 'specs.knowledge.withdrawn.choose.archived',
  deleted: 'specs.knowledge.withdrawn.choose.deleted',
}
export const WITHDRAWN_CHOICES: ReadonlyArray<{ reason: KnowledgeReasonByHand; key: string }> = KNOWLEDGE_REASONS_BY_HAND.map((reason) => ({ reason, key: CHOICE_KEYS[reason] }))
