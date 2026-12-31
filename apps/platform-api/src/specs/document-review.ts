/**
 * RVW-2: when an agent last reviewed a document to the end (`spec_documents.reviewed_at`), so that a document without open
 * findings can say "Nothing that stands in the way of building" with the date, and one that nobody reviewed says nothing.
 *
 * A review is an answer of Ask the agent about a document that ran one of the project's review skills: the person chose it, or
 * the agent read it. An answer that failed, was stopped, or ended with questions to the person is none. The activity tells
 * it (`specs.document.reviewed`) with the number of findings that are open then, never whose chat it was in; the event stream
 * carries it as `comment.changed`, for the pages that show the findings.
 */
import type { OrgTx } from '@nexgile/db'
import { recordSpecsEvent, type SpecsEventContext } from './activity.ts'
import { allFindings, openFindingCounts } from './comment-kinds.ts'

/** The skills that read a document for what stands in the way of building it, by the source of a project's copy. */
export const REVIEW_SKILL_SOURCES: readonly string[] = ['builtin/review-requirements', 'builtin/review-design']

/** Notes the review that the finished answer `messageId` of a chat was, if it was one. Answers the document, or null. */
export async function noteReview(tx: OrgTx, events: SpecsEventContext, answer: { chatId: string; messageId: string; projectId: string; userId: string; byAutomation: boolean; at: Date }): Promise<string | null> {
  const [document] = await tx.named('specs.comments.note_review')<{ id: string; specId: string | null }>`
    update spec_documents d set reviewed_at = ${answer.at}
    from spec_agent_chat_messages a
    cross join lateral (
      select m.context, m.skill_ids from spec_agent_chat_messages m
      where m.org_id = a.org_id and m.chat_id = a.chat_id and m.role = 'person' and m.status = 'done' and (m.created_at, m.id) < (a.created_at, a.id)
      order by m.created_at desc, m.id desc limit 1
    ) q
    where a.org_id = ${tx.orgId} and a.id = ${answer.messageId} and a.chat_id = ${answer.chatId} and a.status = 'done' and a.questions is null and a.taken is null
      and d.org_id = a.org_id and d.project_id = ${answer.projectId} and d.deleted_at is null and d.id::text = q.context ->> 'documentId'
      and exists (
        select 1 from spec_documents s
        where s.org_id = a.org_id and s.kind = 'skill' and s.id = any(q.skill_ids || a.skill_ids)
          and s.skill_source in (select jsonb_array_elements_text(${JSON.stringify(REVIEW_SKILL_SOURCES)}::text::jsonb)))
    returning d.id, d.spec_id as "specId"`
  if (!document) return null
  const open = allFindings((await openFindingCounts(tx, answer.projectId, document.id)).total)
  await recordSpecsEvent(tx, events, {
    projectId: answer.projectId,
    verb: 'specs.document.reviewed',
    objectType: 'spec_document',
    objectId: document.id,
    ...(document.specId ? { specId: document.specId } : {}),
    eventType: 'comment.changed',
    source: answer.byAutomation ? 'automation' : 'agent',
    actorUserId: answer.userId,
    data: { project_id: answer.projectId, open_findings: open },
  })
  return document.id
}
