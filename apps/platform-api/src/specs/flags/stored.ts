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
  /** #2420: the later run whose answer found it on a page of a run before (`recovery/earlier-pages.ts`): its report has it too. */
  run?: string
  /** WHL-4: a person decided it while the page waited (`recovery/report-waiting.ts`). It is no open flag any more, and keeps its place in the list. */
  settled?: SettledFlag
}

export interface SettledFlag {
  /** `keep`: the text stays. `written`: other words are in it. `words`: what holds, in a person's own words, which the text may not say yet. `nothing`: there was nothing to decide. */
  as: 'keep' | 'written' | 'words' | 'nothing'
  /** What holds; null: there was nothing to decide. */
  text: string | null
  why: string | null
  by: string
  at: string
  /** The words that it was about: its sentence can say something else now. */
  line: string
  /** What the text said and says instead. */
  wrote: { before: string; after: string } | null
  /** Its words and its answers as they were, for whoever takes the decision back. */
  was: Pick<ProposalFlag, 'quote' | 'answers' | 'recommended'>
}

/** The flags that a proposal has, on the server. */
export interface WithFlags {
  flags?: ProposalFlag[]
}

/** Every flag of a proposal, those that somebody decided as well. */
export const allFlagsOf = (proposal: AgentChatProposal): ProposalFlag[] => (proposal as AgentChatProposal & WithFlags).flags ?? []
/** Whether somebody still has to look at it: nobody decided it, or the page does not say yet what they decided in their own words. */
export const isOpenFlag = (f: Pick<ProposalFlag, 'settled'>): boolean => !f.settled || f.settled.as === 'words'
export const flagsOfProposal = (proposal: AgentChatProposal): ProposalFlag[] => allFlagsOf(proposal).filter(isOpenFlag)

/** The places of a page that waits at which a person decided what stands there: no agent writes over them. */
export const heldPlaces = (flags: readonly ProposalFlag[] | undefined): ReadonlySet<string> => new Set((flags ?? []).flatMap((f) => (f.settled && f.settled.as !== 'nothing' ? [f.anchor] : [])))

export const countFlags = (flags: ReadonlyArray<{ kind: FindingKind }>): FindingCounts =>
  Object.fromEntries(FINDING_KINDS.map((kind) => [kind, flags.filter((f) => f.kind === kind).length])) as FindingCounts

/** Whether flags go with a page: a part of Specs in full depth. */
export const flagsOn = (env: { flagEnabled: (key: typeof FULL_DEPTH_FLAG, ctx: { orgId: string; userId?: string }) => boolean }, who: { orgId: string; userId: string }): boolean => env.flagEnabled(FULL_DEPTH_FLAG, who)
