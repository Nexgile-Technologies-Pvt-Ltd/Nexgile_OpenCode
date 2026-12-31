/**
 * TRC-9: Create on a card of Ask the agent asks first when the answer that made the card had words of a restricted file. Until then
 * only the person of the chat sees the card, so nothing is kept for them: 409 `confirmation_required` with what the text rests on, and
 * the same request with that `mark` (Send anyway), or with `leaveOutRestricted` (Leave out), is their answer.
 */
import type { OrgTx } from '@nexgile/db'
import { RESTRICTED_SOURCES_REASON, type AgentChatProposal, type RestrictedQuestion } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { SpecsRequestMeta } from '../activity.ts'
import { flagsOfProposal } from '../flags/stored.ts'
import { fileIdsIn, peopleOf, restrictedAmong, type RestrictedFile } from './files.ts'
import { leaveOut, leftOutOf, recordTextChoice } from './held.ts'
import { markOfFiles } from './marks.ts'

export interface Card {
  chatId: string
  projectId: string
  message: { id: string; createdAt: Date }
  proposal: AgentChatProposal
}

/** Says nothing that the agent wrote. */
const SILENT = new Set<AgentChatProposal['kind']>(['move', 'delete'])

/** What the person let through; `leftOut`: they chose Leave out, and the card is not carried out. */
export async function askAboutCard(tx: OrgTx, env: { audit: AuditSink; now(): number }, person: { userId: string; meta?: SpecsRequestMeta }, card: Card, answer: { accept?: string | undefined; leaveOut?: boolean | undefined }): Promise<{ files: RestrictedFile[]; leftOut: boolean }> {
  if (SILENT.has(card.proposal.kind)) return { files: [], leftOut: false }
  const given = await tx.named('specs.restricted.card_files')<{ id: string }>`
    select distinct g.id from spec_agent_chat_messages m cross join lateral unnest(m.given_files) g(id)
    where m.org_id = ${tx.orgId} and m.chat_id = ${card.chatId} and m.role = 'agent' and m.created_at <= ${card.message.createdAt}`
  // an answer from before the files were left out had them
  const out = await leftOutOf(tx, card.chatId)
  const leftOut = new Set(out.at !== null && out.at < card.message.createdAt ? out.files : [])
  const people = await peopleOf(tx, card.projectId)
  const files = await restrictedAmong(tx, card.projectId, people, [...given.map((g) => g.id), ...flagsOfProposal(card.proposal).flatMap((f) => f.rests ?? []), ...fileIdsIn(card.proposal)].filter((id) => !leftOut.has(id)))
  if (files.length === 0) return { files, leftOut: false }
  const mark = await markOfFiles(tx, people, files)
  if (!answer.leaveOut && answer.accept !== mark.mark) throw new ApiError('confirmation_required', 'This text rests on restricted sources: the person is asked first.', { details: { reason: RESTRICTED_SOURCES_REASON, way: 'text', sources: mark } satisfies RestrictedQuestion })
  const now = new Date(env.now())
  if (answer.leaveOut) await leaveOut(tx, card.chatId, files.map((f) => f.id), now)
  await recordTextChoice(tx, env.audit, person, { projectId: card.projectId, origin: 'chat', chatId: card.chatId, card: card.proposal.kind }, answer.leaveOut ? 'leave_out' : 'send', files, files.length)
  return { files, leftOut: Boolean(answer.leaveOut) }
}
