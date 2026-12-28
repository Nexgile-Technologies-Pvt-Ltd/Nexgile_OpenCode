/** What people may answer in a chat program, as an administrator has set it for each of them (CHN-5). */
import { calculate } from '@nexgile/agent-spec/values'
import type { ApprovalView } from '../approval-view.ts'

export interface AnswersThere {
  /** `none`: approvals stay in the Console. `upTo`: only those of an amount in this currency that is not larger. */
  approvals: 'none' | 'all' | { upTo: { value: string; currency: string } }
  /** Also what cannot be undone. */
  alsoForGood: boolean
  questions: boolean
  /** The bot says that something waits, and people answer it in the Console. For a chat program in which nobody answers anything (CHN-4). */
  tellsWhatWaits: boolean
}
export const NOTHING_THERE: AnswersThere = { approvals: 'none', alsoForGood: false, questions: false, tellsWhatWaits: false }

export const asksThere = ({ approvals, questions, tellsWhatWaits }: AnswersThere): boolean => approvals !== 'none' || questions || tellsWhatWaits

export function maySayYesThere({ approvals, alsoForGood }: AnswersThere, { effect, amount }: Pick<ApprovalView, 'effect' | 'amount'>): boolean {
  if (approvals === 'none' || (effect !== 'reversible' && !alsoForGood)) return false
  if (approvals === 'all') return true
  const { value, currency } = approvals.upTo
  const left = amount?.currency === currency ? calculate(value, '-', amount.value) : null
  return left !== null && !left.startsWith('-')
}
