/**
 * The answers of experts and personal data (OPS-07, QAL-1). An answer (`rule_checks`) knows its expert by an id that goes with the account.
 * The open point that is made when two answers contradict each other has a note that says in words who said what ("Ben Beck: it is not right
 * …"): when an account is deleted, the step `rule_checks.person` writes "Someone who has left" there. What they said stays, for the team
 * decides by it. Where another member or guest is called the same, only the points of rules that the person answered change.
 */
import type { Db } from '@nexgile/db'
import { registerDeletionStep } from '../../privacy/deletion-job.ts'
import { organisationsNaming } from '../../privacy/person-name.ts'
import { noteWithoutName } from './settle.ts'

export const RULE_CHECKS_DELETION_STEP = 'rule_checks.person'
/** Points of one round. */
const BATCH = 500

/** Takes the name of `userId` out of the notes that say who answered what. Idempotent. Returns how many it changed. */
export async function forgetNameInPoints(db: Db, userId: string): Promise<number> {
  let changed = 0
  for (const { orgId, name, shared } of await organisationsNaming(db, userId)) {
    for (let after = '00000000-0000-0000-0000-000000000000', full = true; full; ) {
      const rows = await db.withOrg(
        orgId,
        async (tx) => {
          const points = await tx.named('specs.rule_checks.points_naming')<{ id: string; note: string }>`
            select p.id, p.note from open_points p
            where p.org_id = ${orgId} and p.id > ${after} and p.note is not null and position(${name} in p.note) > 0
              and exists (select 1 from rule_checks c where c.org_id = p.org_id and c.open_point_id = p.id and (${!shared} or c.expert_user_id = ${userId}))
            order by p.id limit ${BATCH}
            for update`
          for (const { id, note } of points) {
            const without = noteWithoutName(note, name)
            if (without === note) continue
            await tx.named('specs.rule_checks.point_forget')`update open_points set note = ${without} where org_id = ${orgId} and id = ${id}`
            changed += 1
          }
          return points
        },
        { name: 'specs.rule_checks.point_forget' },
      )
      full = rows.length === BATCH
      after = rows.at(-1)?.id ?? after
    }
  }
  return changed
}

let deletionRegistered = false

/** Adds `rule_checks.person` to the deletion job's steps for people; once per process (main.ts, the worker role). */
export function registerRuleChecksDeletionStep(): void {
  if (deletionRegistered) return
  registerDeletionStep(
    RULE_CHECKS_DELETION_STEP,
    async (ctx) => {
      if (ctx.request.subjectType !== 'user') return
      return { points_changed: await forgetNameInPoints(ctx.deps.db, ctx.request.subjectId) }
    },
    { subjects: ['user'] },
  )
  deletionRegistered = true
}
