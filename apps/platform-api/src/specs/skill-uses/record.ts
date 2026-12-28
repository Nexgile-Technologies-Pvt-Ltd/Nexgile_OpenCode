/**
 * LRN-2: what is counted as a use of a project's skill (docs/specs/skills.md#how-often-a-skill-is-used). One piece of work counts once for
 * each skill whose text its agent had:
 *
 * - an answer in a chat, for the skill that the person chose, each one that the agent read, and the writing rules it wrote something by
 *   (`recordAnswerUses`). The first answer of an automation's run is a use by the automation;
 * - an agent job, for the writing rules of the document it drafts, or the skill by which it says what a theme of the feedback is
 *   (`recordJobUses`), and a run of test cases with an agent (`recordUses`).
 *
 * The same piece of work asked again, or tried again, is the same row.
 */
import type { OrgTx } from '@nexgile/db'
import type { AgentJobRow } from '../agent-jobs/store.ts'

export interface SkillUse {
  projectId: string
  way: 'automation' | 'job' | 'test'
  /** The answer, the job or the run. */
  useId: string
  automationId?: string | null
  /** Who asked for it; nobody for an automation. */
  userId?: string | null
  at: Date
}

const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

/** The answer that is being written used these skills of the chat's project. */
export async function recordAnswerUses(tx: OrgTx, answer: { chatId: string; messageId: string }, skillIds: readonly string[]): Promise<void> {
  if (skillIds.length === 0) return
  await tx.named('specs.skill_uses.answer')`
    insert into spec_skill_uses (org_id, project_id, skill_id, source, way, use_id, automation_id, user_id, used_at)
    select m.org_id, c.project_id, d.id, d.skill_source, case when u.is_run then 'automation' else 'chat' end, m.id,
      case when u.is_run then c.automation_id end, case when not u.is_run then c.user_id end, m.created_at
    from spec_agent_chat_messages m
    join spec_agent_chats c on c.org_id = m.org_id and c.id = m.chat_id
    cross join lateral (select coalesce(c.automation_message_id = m.id, false) as is_run) u
    join spec_documents d on d.org_id = m.org_id and d.project_id = c.project_id and d.kind = 'skill' and d.id = any(${uuids(skillIds)}::uuid[])
    where m.org_id = ${tx.orgId} and m.id = ${answer.messageId} and m.chat_id = ${answer.chatId} and m.role = 'agent' and m.status = 'streaming'
    on conflict do nothing`
}

/** Another piece of work used these skills of its project. */
export async function recordUses(tx: OrgTx, use: SkillUse, skillIds: readonly string[]): Promise<void> {
  if (skillIds.length === 0) return
  await tx.named('specs.skill_uses.work')`
    insert into spec_skill_uses (org_id, project_id, skill_id, source, way, use_id, automation_id, user_id, used_at)
    select d.org_id, d.project_id, d.id, d.skill_source, ${use.way}, ${use.useId}, ${use.automationId ?? null}, ${use.userId ?? null}, ${use.at}
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${use.projectId} and d.kind = 'skill' and d.id = any(${uuids(skillIds)}::uuid[])
    on conflict do nothing`
}

export type UsingJob = Pick<AgentJobRow, 'id' | 'projectId' | 'automationId' | 'source' | 'requestedBy' | 'createdAt'>

/** An agent job used these skills. */
export const recordJobUses = (tx: OrgTx, job: UsingJob, skillIds: readonly string[]): Promise<void> =>
  recordUses(tx, { projectId: job.projectId, useId: job.id, at: job.createdAt, ...(job.automationId ? { way: 'automation', automationId: job.automationId } : { way: 'job', userId: job.source === 'person' ? job.requestedBy : null }) }, skillIds)
