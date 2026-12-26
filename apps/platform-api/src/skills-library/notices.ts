/**
 * Who hears of a version in the Skills Library (#1308, docs/specs/skills-library.md#who-is-told), in the app and by email:
 * the Owners and Admins when one waits for their review, and whoever published it when somebody else decided it. Each is
 * written in the transaction of its step and names the skill, the version and the person, nothing of what the skill says.
 */
import type { OrgTx } from '@nexgile/db'
import type { NotificationPayload } from '../notifications/catalogue.ts'
import type { Notifier } from '../notifications/notify.ts'

interface Env {
  notifier: Notifier
}

export interface VersionTold {
  skillId: string
  name: string
  version: number
}

async function about(tx: OrgTx, actorId: string, { skillId, name, version }: VersionTold): Promise<NotificationPayload<'skills.version.waits'>> {
  const [actor] = await tx.named('skills_library.actor_name')<{ name: string | null }>`select display_name as name from users where id = ${actorId}`
  return { skillId, name, version, actorName: actor?.name ?? null }
}

/**
 * A version waits. Told once a day for a skill while nobody decided: somebody who publishes five times in an hour does not
 * send five emails, and the first version after a decision is told at once.
 */
export async function tellReviewers(env: Env, tx: OrgTx, actorId: string, told: VersionTold): Promise<void> {
  const reviewers = await tx.named('skills_library.reviewer_ids')<{ id: string }>`select user_id as id from memberships where org_id = ${tx.orgId} and role in ('owner', 'admin')`
  const [decided] = await tx.named('skills_library.last_decided')<{ version: number; day: string }>`
    select coalesce(max(version), 0)::int as version, to_char(now() at time zone 'utc', 'YYYY-MM-DD') as day from library_skill_versions where org_id = ${tx.orgId} and skill_id = ${told.skillId} and review <> 'pending'`
  await env.notifier.notify(tx, {
    type: 'skills.version.waits',
    orgId: tx.orgId,
    recipients: reviewers.map((r) => r.id),
    actorId,
    dedupeKey: `skills:waits:${told.skillId}:${decided!.version}:${decided!.day}`,
    payload: await about(tx, actorId, told),
  })
}

/** Somebody else approved or rejected it; who reviews their own version knows. */
export async function tellPublisher(env: Env, tx: OrgTx, actorId: string, told: VersionTold, publishedBy: string | null, decision: 'approved' | 'rejected'): Promise<void> {
  if (!publishedBy) return
  await env.notifier.notify(tx, {
    type: 'skills.version.decided',
    orgId: tx.orgId,
    recipients: [publishedBy],
    actorId,
    dedupeKey: `skills:decided:${told.skillId}:${told.version}`,
    payload: { ...(await about(tx, actorId, told)), decision },
  })
}
