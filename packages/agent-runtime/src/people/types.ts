import type { Decimal, JsonObject, RunScope } from '../contracts/index.ts'

/**
 * Everything that an approval is bound to: with one other value it does not fit any more. `seen` holds the digests of the observations
 * that the decision rests on (KDL-4), in the order of the request.
 */
export interface ApprovalSubject {
  scope: RunScope
  actionId: string
  input: JsonObject
  amount: { value: Decimal; currency: string } | null
  seen: string[]
}

export type SubjectPart = 'action' | 'input' | 'release' | 'case' | 'amount' | 'seen'
