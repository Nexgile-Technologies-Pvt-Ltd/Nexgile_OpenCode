/**
 * SOU-2: more flags for a page that was proposed before, from a later answer of the same run (specs/recovery/compare.ts). They wait with the
 * page as its own do. When a person created the page meanwhile, they become comments of it (`specs.flags.raise`), as those before.
 */
import type { OrgTx } from '@nexgile/db'
import { FLAG_LIMITS, type AgentChatApplied, type AgentChatProposal } from '@nexgile/platform-client'
import { wordOverlap, wordsOf } from '@nexgile/spec-model'
import type { DocumentProposal } from '../agent-chat/proposals.ts'
import { readMessage } from '../agent-chat/store.ts'
import { lookAtFlagsLater } from './queue.ts'
import { allFlagsOf, type ProposalFlag, type WithFlags } from './stored.ts'
import { keyOf } from './threads.ts'

/** How alike two texts are that say the same. */
const SAME = 0.5
const alike = (a: string, b: string) => wordOverlap(wordsOf(a), wordsOf(b)) >= SAME

/** A heading, or nothing: the agent did not say at which line. */
const isLoose = (anchor: string) => anchor === '' || anchor.startsWith('#')

/**
 * Whether two flags are about the same difference: at one line, with the same words of the same place, or the same question. One that stands
 * at a heading with words that another one has at a criterion of the page is that one. Of two runs only the same words are: the same question about
 * a handbook that says 10 days today, and said 14 when somebody decided it, is another difference.
 */
export function sameFlag(a: ProposalFlag, b: ProposalFlag): boolean {
  const isOneOther = a.other !== null && b.other !== null && JSON.stringify(keyOf(a.other, true)) === JSON.stringify(keyOf(b.other, true))
  if (a.anchor !== b.anchor) return isOneOther && (isLoose(a.anchor) || isLoose(b.anchor))
  return isOneOther || (a.run === b.run && alike(a.question, b.question))
}

const moreWaiting = (applied: AgentChatApplied, n: number): AgentChatApplied => ({ ...applied, flags: { made: 0, known: 0, ...applied.flags, waiting: (applied.flags?.waiting ?? 0) + n } })

/** What became of the flags that the proposal had `before`: those that it got while they were made wait for the job. */
export function withLater(applied: AgentChatApplied, before: AgentChatProposal, now: AgentChatProposal): AgentChatApplied {
  const later = allFlagsOf(now).length - allFlagsOf(before).length
  return later > 0 ? moreWaiting(applied, later) : applied
}

/** Adds those that the page does not have yet. Null: the proposal is gone. */
export async function addFlags(tx: OrgTx, at: { messageId: string; proposalId: string }, flags: readonly ProposalFlag[], now: Date): Promise<{ added: number; known: number } | null> {
  const message = await readMessage(tx, at.messageId, { lock: true })
  const proposal = message?.proposals.find((p): p is DocumentProposal => p.id === at.proposalId && p.kind === 'document') as (DocumentProposal & WithFlags) | undefined
  if (!message || !proposal) return null
  const all = [...(proposal.flags ?? [])]
  for (const flag of flags) if (all.length < FLAG_LIMITS.perPage && !all.some((one) => sameFlag(one, flag))) all.push(flag)
  const added = all.length - (proposal.flags?.length ?? 0)
  if (added > 0) {
    const { applied } = proposal
    // those behind the others: each is made once by its place in the list (raise.ts)
    const next = { ...proposal, flags: all, ...(applied?.created ? { applied: moreWaiting(applied, added) } : {}) }
    await tx.named('specs.flags.add')`
      update spec_agent_chat_messages set proposals = ${JSON.stringify(message.proposals.map((p): AgentChatProposal => (p.id === proposal.id ? next : p)))}::text::jsonb where org_id = ${tx.orgId} and id = ${message.id}`
    if (applied?.created) await lookAtFlagsLater(tx, at, now, { again: all.length })
  }
  return { added, known: flags.length - added }
}
