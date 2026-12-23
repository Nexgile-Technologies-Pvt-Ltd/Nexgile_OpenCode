/**
 * RUL-5: who hears of an interview, through PLT-12's notifier in the transaction of the change:
 *
 * - `specs.expert_interview.sent`: questions wait for the recipient, who did not send them to themselves;
 * - `specs.expert_interview.done`: the person answered everything; for who asked.
 *
 * Payloads carry the project's id and key, counts and names; never a question or an answer.
 */
import type { OrgTx } from '@nexgile/db'
import type { ExpertInterviewsEnv } from './env.ts'
import type { InterviewRow } from './store.ts'

async function about(tx: OrgTx, projectId: string, personId: string | null): Promise<{ projectKey: string; name: string | null } | null> {
  const [row] = await tx.named('specs.expert_interviews.notify')<{ key: string; name: string | null }>`
    select p.key, (select left(u.display_name, 200) from users u where u.id = ${personId}::uuid) as name from spec_projects p where p.org_id = ${tx.orgId} and p.id = ${projectId}`
  return row ? { projectKey: row.key, name: row.name } : null
}

/** `once`: a second message about the interview with the same one is not sent. */
export async function notifySent(tx: OrgTx, env: Pick<ExpertInterviewsEnv, 'notifier'>, interview: Pick<InterviewRow, 'id' | 'projectId' | 'expertId'>, actorId: string, { count, once }: { count: number; once: string }): Promise<void> {
  const { projectId, expertId } = interview
  if (expertId === null || expertId === actorId || count === 0) return
  const of = await about(tx, projectId, actorId)
  if (!of) return
  await env.notifier.notify(tx, {
    type: 'specs.expert_interview.sent',
    orgId: tx.orgId,
    recipients: [expertId],
    payload: { projectId, projectKey: of.projectKey, count, actorName: of.name },
    actorId,
    dedupeKey: `expert-interview:${interview.id}:${once}`,
  })
}

/** `rules`: how many sentences the person said are right. */
export async function notifyDone(tx: OrgTx, env: Pick<ExpertInterviewsEnv, 'notifier'>, interview: InterviewRow, rules: number, now: Date): Promise<void> {
  const { projectId, expertId, createdBy } = interview
  if (createdBy === null || createdBy === expertId) return
  const of = await about(tx, projectId, expertId)
  if (!of) return
  await env.notifier.notify(tx, {
    type: 'specs.expert_interview.done',
    orgId: tx.orgId,
    recipients: [createdBy],
    payload: { projectId, projectKey: of.projectKey, interviewId: interview.id, count: rules, actorName: of.name },
    actorId: expertId,
    dedupeKey: `expert-interview:${interview.id}:done:${now.getTime()}`,
  })
}
