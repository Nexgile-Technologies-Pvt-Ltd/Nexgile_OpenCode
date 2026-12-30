/**
 * What a person does who agrees with everything: presses **Create** on the agent's cards and accepts its suggestions
 * (MSR-2). It uses the requests of these buttons, so nothing is approved, deleted or given to somebody: only pages, their
 * places and their words are taken over.
 */
import type { AgentChatMessage, AgentChatProposal } from '@nexgile/platform-client'
import { refusalOf, type World } from './world.ts'

/** The cards that a person presses who wants the pages. Work items, test cases and feedback are no pages, and nothing is deleted. */
const TAKEN = ['document', 'structure', 'suggestion', 'rename', 'move', 'contract'] as const satisfies ReadonlyArray<AgentChatProposal['kind']>
const isTaken = (p: AgentChatProposal): boolean => p.applied === null && (TAKEN as readonly string[]).includes(p.kind)

const nameOf = (p: AgentChatProposal): string => ('title' in p ? p.title : p.summary)

/** Keeps what went wrong beside the requests, once. */
export function note(w: World, at: string, error: { code: string; what: string }): void {
  if (w.part.errors.some((e) => e.at === at && e.code === error.code)) return
  w.part.errors.push({ at, ...error })
  w.say(`! ${at}: ${error.what} (${error.code})`)
  w.save()
}

/** Presses the button of every card of an answer, in the order in which the agent made them. Answers how many it created or changed. */
export async function takeProposals(w: World, chatId: string, answer: Pick<AgentChatMessage, 'id' | 'proposals'>): Promise<number> {
  let taken = 0
  for (const p of answer.proposals.filter(isTaken)) {
    try {
      const { proposal } = await w.api.call('specs.agentChats.apply', { params: { orgId: w.orgId, chatId, messageId: answer.id }, body: { proposalId: p.id } })
      taken++
      if (proposal.applied?.skipped) note(w, nameOf(p), { code: 'text_missing', what: `${proposal.applied.skipped} of its sections did not arrive in the page` })
    } catch (error) {
      const refusal = refusalOf(error)
      // pressed already, by the run that was killed after it
      if (refusal.code !== 'proposal_applied') note(w, nameOf(p), refusal)
    }
  }
  return taken
}

/** Accepts every suggestion that waits in the project. Answers how many. */
export async function acceptAll(w: World, projectId: string): Promise<number> {
  let accepted = 0
  const left = new Set<string>()
  for (;;) {
    const { documents } = await w.api.call('specs.suggestions.pendingDocuments', { params: { orgId: w.orgId, projectId }, query: {} })
    const open = documents.filter((d) => !left.has(d.documentId))
    if (open.length === 0) return accepted
    for (const d of open) {
      const at = d.specName ?? d.title
      const params = { orgId: w.orgId, documentId: d.documentId }
      try {
        const { decided, skipped } = await w.api.call('specs.suggestions.decide', { params, body: { decision: 'accept' } })
        accepted += decided.length
        if (decided.length > 0) continue
        left.add(d.documentId)
        // of two for the same words a person takes one, and one that was typed in meanwhile is accepted by itself
        for (const { id, reason } of skipped) {
          if (reason === 'already_decided') continue
          try {
            await w.api.call('specs.suggestions.accept', { params: { orgId: w.orgId, suggestionId: id }, body: {} })
            accepted++
          } catch (error) {
            note(w, at, refusalOf(error))
          }
        }
      } catch (error) {
        left.add(d.documentId)
        note(w, at, refusalOf(error))
      }
    }
    w.save()
  }
}
