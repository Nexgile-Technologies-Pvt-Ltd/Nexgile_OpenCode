/** How a check of a database, an index, a model or a service that looks at texts stands (RDY-4). It holds names of steps and types, codes, counts and times. */
import type { ProofReport, StepName } from '../proof/index.ts'

export interface ProofNow extends Omit<ProofReport, 'left'> {
  /** What it tries at the moment. */
  doing: { step: StepName; about: string | null } | null
  /** Why nothing happens at the moment. `busy`: the system takes no more calls. `away`: it does not answer. */
  waits: 'busy' | 'away' | null
}

/** Why a check has ended before its time, and how it stands then. */
export const PROOF_ENDS = {
  asked: 'stopped',
  stop: 'stopped',
  no_role: 'stopped',
  not_for_tests: 'stopped',
  changed: 'stopped',
  gone: 'failed',
  sign_in: 'failed',
  away: 'failed',
  tries: 'failed',
} as const
export type ProofEnded = keyof typeof PROOF_ENDS
export const endOfProof = (why: ProofEnded | null): 'done' | 'stopped' | 'failed' => (why === null ? 'done' : PROOF_ENDS[why])
