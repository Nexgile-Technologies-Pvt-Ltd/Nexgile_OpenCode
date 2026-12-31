/**
 * SOU-2: the flags that wait with a proposed page (`specs.flags.proposed`), for whoever reads the answer: with the other place, what it
 * says and the answers only where the reader may open that place (`placesOf`).
 */
import type { OrgTx } from '@nexgile/db'
import { FLAG_LIMITS, type AgentChatProposal, type ProposedFlags } from '@nexgile/platform-client'
import { placesOf } from '../comment-kinds.ts'
import { flagsOfProposal } from './stored.ts'

export async function proposedFlags(tx: OrgTx, userId: string, projectId: string, proposal: AgentChatProposal): Promise<ProposedFlags> {
  const flags = flagsOfProposal(proposal)
  // the page is not there yet: no document has the flags, so none is open to the reader because of them
  const places = await placesOf(tx, userId, flags.map((f, n) => ({ id: String(n), projectId, documentId: '', other: f.other })))
  return {
    items: flags.map((f, n) => {
      const other = f.other ? (places.get(String(n)) ?? { readable: false as const, type: f.other.type }) : null
      const isOpen = other === null || other.readable
      return {
        anchor: f.anchor, line: Array.from(f.anchorText).slice(0, FLAG_LIMITS.lineChars).join(''), kind: f.kind, question: f.question, says: isOpen ? f.says : null, wrote: isOpen ? f.wrote : null,
        answers: isOpen ? f.answers.map(({ title, pro, con, side, change, text }) => ({ title, pro, con, side, change, text })) : [],
        recommended: isOpen ? f.recommended : null, other,
      }
    }),
  }
}
