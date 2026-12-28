/** What people may answer in a chat program, as an administrator has set it for each of them (CHN-5). */
import { calculate } from '@nexgile/agent-spec/values'
import type { ApprovalView } from '../approval-view.ts'

export interface AnswersThere {
  /** `none`: approvals stay in the Console. `upTo`: only those of an amount in this currency that is not larger. */
  approvals: 'none' | 'all' | { upTo: { value: string; currency: string } }
  /** Also what cannot be undone. */
  alsoForGood: boolean
  questions: boolean
}
export const NOTHING_THERE: AnswersThere = { approvals: 'none', alsoForGood: false, questions: false }

export const asksThere = ({ approvals, questions }: AnswersThere): boolean => approvals !== 'none' || questions

export function maySayYesThere({ approvals, alsoForGood }: AnswersThere, { effect, amount }: Pick<ApprovalView, 'effect' | 'amount'>): boolean {
  if (approvals === 'none' || (effect !== 'reversible' && !alsoForGood)) return false
  if (approvals === 'all') return true
  const { value, currency } = approvals.upTo
  const left = amount?.currency === currency ? calculate(value, '-', amount.value) : null
  return left !== null && !left.startsWith('-')
}
