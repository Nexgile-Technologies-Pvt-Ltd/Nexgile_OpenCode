/**
 * The answers of experts and personal data (OPS-07, QAL-1). An answer (`rule_checks`) knows its expert by an id that goes with the account.
 * The open point that is made when two answers contradict each other has a note that says in words who said what ("Ben Beck: it is not right
 * …"): when an account is deleted, the step `rule_checks.person` writes "Someone who has left" there. What they said stays, for the team
 * decides by it. Where another member or guest is called the same, only the points of rules that the person answered change.
 *
 * The same with the reason of a suggestion that comes from what an expert said: "Said by Ben Beck on 2026-12-01: …" (../expert-interviews)
 * and "Confirmed by Ben Beck on 2026-12-01: …", when the code changed since (../feature-rechecks). Both begin the reason, and are written
 * with `saidBy` and `confirmedBy` (reasons.ts), so that the step finds them again.
 */
import type { Db } from '@nexgile/db'
import { registerDeletionStep } from '../../privacy/deletion-job.ts'
import { organisationsNaming } from '../../privacy/person-name.ts'
import { indexOpenPoint } from '../search/indexer.ts'
import { reasonWithoutName } from './reasons.ts'
import { noteWithoutName } from './settle.ts'

export const RULE_CHECKS_DELETION_STEP = 'rule_checks.person'
/** Points or suggestions of one round. */
const BATCH = 500

/** Takes the name of `userId` out of the notes that say who answered what. Idempotent. Returns how many it changed. */
export async function forgetNameInPoints(db: Db, userId: string): Promise<number> {
  let changed = 0
  for (const { orgId, name, shared } of await organisationsNaming(db, userId)) {
    for (let after = '00000000-0000-0000-0000-000000000000', full = true; full; ) {
      const touched: string[] = []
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
            touched.push(id)
          }
          return points
        },
        { name: 'specs.rule_checks.point_forget' },
      )
      // the search finds a point by its note
      for (const id of touched) await db.withOrg(orgId, (tx) => indexOpenPoint(tx, id), { name: 'specs.rule_checks.point_index' })
      changed += touched.length
      full = rows.length === BATCH
      after = rows.at(-1)?.id ?? after
    }
  }
  return changed
}

/** Takes the name of `userId` out of the reasons of suggestions that begin with who said or confirmed it. Idempotent. Returns how many it changed. */
export async function forgetNameInReasons(db: Db, userId: string): Promise<number> {
  let changed = 0
  for (const { orgId, name, shared } of await organisationsNaming(db, userId)) {
    for (let after = '00000000-0000-0000-0000-000000000000', full = true; full; ) {
      const rows = await db.withOrg(
        orgId,
        async (tx) => {
          const reasons = await tx.named('specs.rule_checks.reasons_naming')<{ id: string; note: string }>`
            select s.id, s.note from spec_suggestions s
            where s.org_id = ${orgId} and s.id > ${after} and s.note is not null and (s.note like 'Said by %' or s.note like 'Confirmed by %') and position(${name} in s.note) > 0
              and (${!shared}
                or exists (select 1 from expert_statements e join expert_interviews i on i.org_id = e.org_id and i.id = e.interview_id
                  where e.org_id = s.org_id and e.suggestion_id = s.id and i.expert_user_id = ${userId})
                or (s.note like 'Confirmed by %' and (
                  exists (select 1 from feature_rules r where r.org_id = s.org_id and r.document_id = s.document_id and r.confirmed_by = ${userId})
                  or exists (select 1 from rule_checks c join feature_rules r on r.org_id = c.org_id and r.id = c.rule_id
                    where c.org_id = s.org_id and r.document_id = s.document_id and c.expert_user_id = ${userId}))))
            order by s.id limit ${BATCH}
            for update of s`
          for (const { id, note } of reasons) {
            const without = reasonWithoutName(note, name)
            if (without === note) continue
            await tx.named('specs.rule_checks.reason_forget')`update spec_suggestions set note = ${without} where org_id = ${orgId} and id = ${id}`
            changed += 1
          }
          return reasons
        },
        { name: 'specs.rule_checks.reason_forget' },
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
      const [db, userId] = [ctx.deps.db, ctx.request.subjectId]
      return { points_changed: await forgetNameInPoints(db, userId), reasons_changed: await forgetNameInReasons(db, userId) }
    },
    { subjects: ['user'] },
  )
  deletionRegistered = true
}
