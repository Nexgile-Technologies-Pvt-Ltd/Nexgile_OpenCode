import type { CheckFinding } from './content.ts'
import type { JsonObject, Time } from './json.ts'
import type { ToolRef } from './scope.ts'

/** Whose right is asked for. For an agent that works for a person, both are asked, one after the other. */
export type Principal =
  | { kind: 'agent'; id: string }
  | { kind: 'workflow'; id: string }
  | { kind: 'person'; id: string; roles: string[] }

export interface PolicyQuestion {
  areaId: string
  /** The run that asks, for a class such as PROTECTED of its case. It decides whether a server of the company gets the question, and no rule sees it. */
  runId?: string
  releaseDigest: string
  principal: Principal
  tool: ToolRef
  /** The business object that it is about, by the id of its file; null when the package names none. */
  object: string | null
  input: JsonObject
  /** `for_person`: with the rights of the person behind it. `as_itself`: with the agent's own account. */
  mode: 'for_person' | 'as_itself'
  /** The person behind it, also when the agent is the principal. */
  person: { id: string; roles: string[] } | null
  time: Time
}

export interface PolicyAnswer {
  allowed: boolean
  /** The policies that decided, for the record. Empty when none fits, which is a no. */
  decidedBy: Array<{ id: string; /** Null: it is a policy of the company, on a server of its own. */ file: string | null }>
  /** What went wrong while it was decided. When there is one, `allowed` is false. */
  errors: string[]
  /** What a server of the company said that is more than yes, or that it did not answer. With `ask`, a person decides, although `allowed` is true. */
  checks?: CheckFinding[]
}

/** Decides whether a call is allowed, by the policies of the release (GTW-2), and by those of the company where an area asks its server (SAF-7). Without a policy that allows it, the answer is no. */
export interface PolicyDecider {
  /**
   * Decides one call. It knows nothing of the calls before: totals are the ledger's.
   *
   * - Repeat: the same question gives the same answer, as long as the release and the policies of the company are the same.
   * - Restart: nothing is kept that matters.
   * - Cancel: a server of the company is asked to stop, and the promise rejects with the reason of `signal`.
   *
   * Rejects when the policies cannot be read. The gateway takes that for a no.
   */
  decide(question: PolicyQuestion, signal?: AbortSignal): Promise<PolicyAnswer>
}
