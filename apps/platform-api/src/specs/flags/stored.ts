/** SOU-2: a flag as it waits with its proposed page, checked: the words of its other place are on the server only (`specs.flags.proposed` shows them). */
import type { AgentChatProposal, FindingCounts, FindingKind, ReviewWalkAnswer } from '@nexgile/platform-client'
import { FINDING_KINDS } from '@nexgile/platform-client'
import type { StoredPlace } from '../comment-kinds.ts'
import { FULL_DEPTH_FLAG } from '../full-depth.ts'

export interface ProposalFlag {
  /** Its place in the proposed text, as a source has it, and the words there. */
  anchor: string
  anchorText: string
  /** The words of that line which it is about. */
  quote: string | null
  kind: FindingKind
  says: string
  wrote: string
  question: string
  answers: Array<Omit<ReviewWalkAnswer, 'settles'>>
  recommended: number | null
  other: StoredPlace | null
  /** TRC-9: restricted files that the answer had read which added it to the page of another answer: Create asks about them too. */
  rests?: string[]
}

/** The flags that a proposal has, on the server. */
export interface WithFlags {
  flags?: ProposalFlag[]
}

export const flagsOfProposal = (proposal: AgentChatProposal): ProposalFlag[] => (proposal as AgentChatProposal & WithFlags).flags ?? []

export const countFlags = (flags: ReadonlyArray<{ kind: FindingKind }>): FindingCounts =>
  Object.fromEntries(FINDING_KINDS.map((kind) => [kind, flags.filter((f) => f.kind === kind).length])) as FindingCounts

/** Whether flags go with a page: a part of Specs in full depth. */
export const flagsOn = (env: { flagEnabled: (key: typeof FULL_DEPTH_FLAG, ctx: { orgId: string; userId?: string }) => boolean }, who: { orgId: string; userId: string }): boolean => env.flagEnabled(FULL_DEPTH_FLAG, who)
