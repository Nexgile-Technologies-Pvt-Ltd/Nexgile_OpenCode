/**
 * SCP-6: who hears of questions, through PLT-12's notifier in the transaction of the change:
 *
 * - `specs.question_set.sent` and `.reminder`: questions wait for a member of the organisation. It opens their own page
 *   of the questions, so they need no role on the project;
 * - `specs.question_set.done`: everybody who can has answered a set, or it was closed with its last day, to who sent it;
 * - `guest.questions`: the same as the first two for somebody outside the organisation who is a guest already, by email.
 *   Who is none yet gets the link of an invitation (`guest.invitation_received`, with the number of questions).
 *
 * Payloads carry ids, a number, a day and who asks; never the words of a set, a question or an answer.
 */
import type { OrgTx } from '@nexgile/db'
import type { QuestionSetsEnv } from './env.ts'
import type { SetRow } from './store.ts'

type Env = Pick<QuestionSetsEnv, 'notifier' | 'guests'>
export type AskedSet = Pick<SetRow, 'id' | 'projectId' | 'dueOn'>
export interface Waiting {
  personId: string
  userId: string
  /** The address of somebody outside the organisation. */
  email: string | null
  /** How many questions wait for them. */
  count: number
}

async function aboutOf(tx: OrgTx, actorId: string | null): Promise<{ orgName: string; orgSlug: string; actorName: string | null }> {
  const [row] = await tx.named('specs.question_sets.notify')<{ orgName: string; orgSlug: string; actorName: string | null }>`
    select left(o.name, 200) as "orgName", o.slug::text as "orgSlug", (select left(nullif(btrim(u.display_name), ''), 200) from users u where u.id = ${actorId}::uuid) as "actorName" from organizations o where o.id = ${tx.orgId}`
  return row!
}

/** Tells everybody in `people` how many questions of a set wait for them. `at` tells one telling from the next. */
export async function tellAsked(tx: OrgTx, env: Env, set: AskedSet, people: readonly Waiting[], kind: 'sent' | 'reminder', actorId: string | null, at: Date): Promise<void> {
  const waiting = people.filter((p) => p.count > 0 && p.userId !== actorId)
  if (waiting.length === 0 || set.dueOn === null) return
  const about = await aboutOf(tx, actorId)
  const base = env.guests.notices.publicUrl.replace(/\/+$/, '')
  for (const p of waiting) {
    const dedupeKey = `question-set:${set.id}:${p.personId}:${kind}:${at.getTime()}`
    if (p.email !== null) {
      await env.guests.notices.notifier.notify(tx, {
        type: 'guest.questions',
        orgId: tx.orgId,
        recipients: { email: p.email },
        payload: { setId: set.id, kind, orgName: about.orgName, actorName: about.actorName, count: p.count, dueOn: set.dueOn, openUrl: `${base}/shared/${encodeURIComponent(about.orgSlug)}/questions/${set.id}` },
        ...(actorId ? { actorId } : {}),
        dedupeKey,
      })
    } else {
      await env.notifier.notify(tx, {
        type: `specs.question_set.${kind}`,
        orgId: tx.orgId,
        recipients: [p.userId],
        payload: { setId: set.id, count: p.count, dueOn: set.dueOn, actorName: about.actorName },
        ...(actorId ? { actorId } : {}),
        dedupeKey,
      })
    }
  }
}

/** Tells who sent a set that it is answered, or closed with `missing` answers. */
export async function tellDone(tx: OrgTx, env: Env, set: Pick<SetRow, 'id' | 'projectId' | 'sentBy'>, reason: 'answered' | 'closed', missing: number, actorId: string | null, at: Date): Promise<void> {
  if (set.sentBy === null || set.sentBy === actorId) return
  const [project] = await tx.named('specs.question_sets.notify_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${set.projectId}`
  if (!project) return
  await env.notifier.notify(tx, {
    type: 'specs.question_set.done',
    orgId: tx.orgId,
    recipients: [set.sentBy],
    payload: { projectId: set.projectId, projectKey: project.key, setId: set.id, reason, missing },
    dedupeKey: `question-set:${set.id}:done:${at.getTime()}`,
  })
}
