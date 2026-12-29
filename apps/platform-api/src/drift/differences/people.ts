/**
 * DFT-5: what becomes of the differences of somebody who may not answer any more: they left the project or the organisation, or lost the role
 * for it. The rule (who.ts) finds the next person, whose days begin then, and the project's Owners and Admins are told once
 * (`specs.drift.person_left`). It runs after somebody's role changed, before people are told, and with the reminders.
 */
import type { OrgTx } from '@nexgile/db'
import { dropEntries } from '../../handover/store.ts'
import { uuidArray } from '../../modules/storage/lifecycle.ts'
import type { SpecsEventContext } from '../../specs/activity.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import type { DifferencesEnv } from './env.ts'
import { decidersOf } from './rights.ts'
import { recordOf, SYSTEM, type Who } from './states.ts'
import { readRows, type DifferenceRow } from './store.ts'
import { adminsToAsk, askToo, beginDays, isChosen, setPerson, whoFits } from './who.ts'

/**
 * Asks the rule again who looks after these differences, but for those whose person somebody chose. One that has another person begins its days
 * again. The caller holds the rows. `knows`: whose doing it is.
 */
export async function lookAgain(tx: OrgTx, events: SpecsEventContext, who: Who, projectId: string, rows: readonly DifferenceRow[], at: Date, knows: string | null = null): Promise<DifferenceRow[]> {
  if (rows.length === 0) return []
  const fits = await whoFits(tx, projectId, rows.map((r) => r.id))
  const moved: DifferenceRow[] = []
  for (const row of rows) {
    if (isChosen(row, fits)) continue
    const fit = fits.of.get(row.id)![0] ?? null
    await setPerson(tx, row.id, fit)
    if (row.responsibleId === (fit?.userId ?? null)) continue
    moved.push(row)
    // while somebody else was asked it waits for them
    if (row.state !== 'asked') {
      await beginDays(tx, [row.id], at, knows)
      if (!fit && !row.beforeMerge) await askToo(tx, projectId, row.id, adminsToAsk(fits), at)
    }
    await recordOf(tx, events, who, row, 'specs.difference.handed_over', { from: row.responsibleId, to: fit?.userId ?? null })
  }
  return moved
}

/** The rows of the release before have a person by its rule and no days yet: the rule of now looks at each of them once, and its days begin. */
export async function takeUpOlder(tx: OrgTx, env: Pick<DifferencesEnv, 'events'>, projectId: string, at: Date): Promise<void> {
  const older = await tx.named('drift.differences.without_days')<{ id: string }>`
    select id from drift_differences where org_id = ${tx.orgId} and project_id = ${projectId} and state in ('open', 'asked') and not before_merge and waits_since is null order by id`
  // somebody may have answered while the rows were locked
  const rows = [...(await readRows(tx, older.map((r) => r.id), { lock: true })).values()].filter((r) => r.waitsSince === null && (r.state === 'open' || r.state === 'asked'))
  if (rows.length === 0) return
  await lookAgain(tx, env.events, SYSTEM, projectId, rows, at)
  await tx.named('drift.differences.days_begin')`update drift_differences set waits_since = ${at} where org_id = ${tx.orgId} and id = any(${uuidArray(rows.map((r) => r.id))}::uuid[]) and waits_since is null`
}

interface Left {
  differences: number
  pages: number
}

/**
 * Somebody was chosen for a page and may not change the pages of the project any more: nobody is chosen for it. Answers how many pages each of them
 * had. A page that the list of what somebody left took up (SGN-9, `recordDeparture`) is not among them: its own message counts it.
 */
async function forgetKeepers(tx: OrgTx, projectId: string, deciders: ReadonlyMap<string, unknown>): Promise<Map<string, number>> {
  const project = await findLiveProject(tx, projectId)
  const rows = await tx.named('drift.differences.kept_pages')<{ kind: 'spec' | 'feature' | 'design'; objectId: string; userId: string }>`
    select h.kind, h.object_id as "objectId", h.owner_user_id::text as "userId" from handover_things h
    where h.org_id = ${tx.orgId} and h.project_id = ${projectId} and h.state = 'kept' and h.kind in ('spec', 'feature', 'design')
      and h.owner_user_id <> all(${uuidArray([...deciders.keys()])}::uuid[]) order by h.kind, h.object_id`
  const out = new Map<string, number>()
  for (const [userId, own] of Map.groupBy(rows, (r) => r.userId)) {
    // with a role on a part of the project they may still look after a page of it
    if (project && (await allowedSpecsActions(tx, { userId }, project)).allowed.includes('document.edit')) continue
    for (const [kind, pages] of Map.groupBy(own, (r) => r.kind)) await dropEntries(tx, kind, pages.map((p) => p.objectId))
    out.set(userId, own.length)
  }
  return out
}

/** Gives the differences and the pages of those who may not answer any more to whoever fits next; answers how many had another person. */
export async function replaceWhoLeft(tx: OrgTx, env: Pick<DifferencesEnv, 'events' | 'notifier'>, project: { id: string; key: string }, at: Date): Promise<number> {
  const deciders = await decidersOf(tx, project.id)
  const may = tx.fragment`${uuidArray([...deciders.keys()])}::uuid[]`
  const left = new Map<string, Left>()
  const count = (userId: string | null, add: Partial<Left>) => {
    if (userId === null || deciders.has(userId)) return
    const was = left.get(userId) ?? { differences: 0, pages: 0 }
    left.set(userId, { differences: was.differences + (add.differences ?? 0), pages: was.pages + (add.pages ?? 0) })
  }

  for (const [userId, pages] of await forgetKeepers(tx, project.id, deciders)) count(userId, { pages })
  const ids = await tx.named('drift.differences.of_who_left')<{ id: string }>`
    select d.id from drift_differences d where d.org_id = ${tx.orgId} and d.project_id = ${project.id} and d.state in ('open', 'asked', 'code_wrong', 'text_wrong')
      and (d.responsible_user_id is null or d.responsible_user_id <> all(${may}) or (d.state = 'asked' and (d.asked_user_id is null or d.asked_user_id <> all(${may}))))
    order by d.id`
  const rows = [...(await readRows(tx, ids.map((r) => r.id), { lock: true })).values()]
  for (const row of rows) {
    if (row.state !== 'asked' || (row.askedId !== null && deciders.has(row.askedId))) continue
    // whom somebody asked cannot say it any more: the question is with who looks after it again
    await tx.named('drift.differences.asked_left')`
      update drift_differences set state = 'open', asked_user_id = null, asked_by = null, asked_at = null, asked_words = null, version = version + 1, updated_at = greatest(${at}::timestamptz, updated_at)
      where org_id = ${tx.orgId} and id = ${row.id} and state = 'asked'`
    await beginDays(tx, [row.id], at)
    count(row.askedId, { differences: 1 })
    if (row.responsibleId !== null && deciders.has(row.responsibleId)) await recordOf(tx, env.events, SYSTEM, row, 'specs.difference.handed_over', { from: row.askedId, to: row.responsibleId })
    row.state = 'open'
  }
  const moved = await lookAgain(tx, env.events, SYSTEM, project.id, rows.filter((r) => r.responsibleId === null || !deciders.has(r.responsibleId)), at)
  for (const row of moved) count(row.responsibleId, { differences: 1 })
  await tx.named('drift.differences.asks_of_who_left')`delete from drift_difference_asks where org_id = ${tx.orgId} and project_id = ${project.id} and user_id <> all(${may})`

  const names = await tx.named('drift.differences.who_left')<{ id: string; name: string | null }>`select id::text as id, left(display_name, 200) as name from users where id = any(${uuidArray([...left.keys()])}::uuid[])`
  const admins = left.size > 0 ? (await whoFits(tx, project.id, [])).admins : []
  for (const [userId, had] of left) {
    await env.notifier.notify(tx, {
      type: 'specs.drift.person_left',
      orgId: tx.orgId,
      recipients: admins,
      payload: { projectId: project.id, projectKey: project.key, personName: names.find((n) => n.id === userId)?.name ?? null, ...had },
      dedupeKey: `drift-person-left:${project.id}:${userId}:${at.getTime()}`,
    })
  }
  return moved.length
}
