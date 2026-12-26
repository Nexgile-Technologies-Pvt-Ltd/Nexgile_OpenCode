/**
 * The worker's `specs.controls.follow` job (SCP-7), every 15 minutes: the controls of a regulation are worked out for each
 * project that has or uses it, and who owns one that went back is told. A control goes back when a test of it fails, a
 * proof ends, a requirement goes, or its words change; nobody has to open the page for that.
 *
 * A list is looked at for a project when something happened in the project, or in the organisation's list, since the last
 * look, and on each new day (UTC), when proofs end. What was seen is kept in `control_states`, also as the "since" of the
 * page; the state that a page shows is always worked out anew.
 *
 * One notification for a person, a list and a look, with the number of controls; to the owner of the control in the
 * project, else its owner in the organisation, else the project's Owners and Admins. Only who may open the list is told: of
 * a list for named people (SCP-2) that no Owner or Admin is on, its people. The lists are found across organisations with
 * the system role (`specs.controls`, ids only) and looked at inside their own organisation, where the kill switches are asked.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { ControlState } from '@nexgile/platform-client'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { createSpecsNotifier, type SpecsNotifier } from '../../notifications/producers.ts'
import type { Logger } from '../../observability/logger.ts'
import { findLiveProject, projectPeople, readOnlyRow } from '../authz.ts'
import { managersOf } from '../project-requests/people.ts'
import { dayOf, loadControls } from './chain.ts'
import { wentBack } from './state.ts'
import { controlsOn } from './switch.ts'

export const CONTROLS_JOB = 'specs.controls.follow'
export const CONTROLS_EVERY_SECONDS = 900
const BATCH = 200
/** What a transaction that began before the last look wrote after it is seen by the next one. */
const OVERLAP_MS = 120_000

export interface FollowControlsEnv {
  db: Db
  now: () => number
  notifier: SpecsNotifier
  logger: Pick<Logger, 'warn'>
  flagEnabled: (orgId: string) => boolean
}

interface Due {
  orgId: string
  listId: string
  projectId: string
}

/** Looks at every list that is due. A list that fails is tried again at the next run and keeps no other from its turn. */
export async function followControls(env: FollowControlsEnv, opts: { batch?: number } = {}): Promise<{ looked: number; back: number; failed: number }> {
  const out = { looked: 0, back: 0, failed: 0 }
  const batch = opts.batch ?? BATCH
  const now = new Date(env.now())
  const midnight = new Date(`${dayOf(now)}T00:00:00Z`)
  let after: Due | null = null
  for (;;) {
    const from: Due | null = after
    const rows: Due[] = await env.db.system(
      'specs.controls',
      (tx) => tx.named('specs.controls.follow_due')<Due>`
        with used as (
          select l.org_id, l.id as list_id, l.project_id, l.project_id as owner_id from demand_lists l join spec_projects p on p.org_id = l.org_id and p.id = l.project_id and p.kind <> 'org_knowledge' where l.kind = 'regulation'
          union all
          select u.org_id, u.list_id, u.project_id, l.project_id from demand_list_projects u join demand_lists l on l.org_id = u.org_id and l.id = u.list_id where l.kind = 'regulation'
        )
        select u.org_id::text as "orgId", u.list_id::text as "listId", u.project_id::text as "projectId"
        from used u
        join spec_projects p on p.org_id = u.org_id and p.id = u.project_id and p.archived_at is null and not ${readOnlyRow(tx)}
        left join control_follows f on f.org_id = u.org_id and f.list_id = u.list_id and f.project_id = u.project_id
        where (f.checked_at is null or f.checked_at < ${midnight}
          or (select a.at from spec_activity a where a.org_id = u.org_id and a.project_id = u.project_id order by a.id desc limit 1) > f.checked_at - ${OVERLAP_MS}::int * interval '1 millisecond'
          or (u.owner_id <> u.project_id and (select a.at from spec_activity a where a.org_id = u.org_id and a.project_id = u.owner_id order by a.id desc limit 1) > f.checked_at - ${OVERLAP_MS}::int * interval '1 millisecond'))
          and (${from?.orgId ?? null}::uuid is null or (u.org_id, u.list_id, u.project_id) > (${from?.orgId ?? null}::uuid, ${from?.listId ?? null}::uuid, ${from?.projectId ?? null}::uuid))
        order by u.org_id, u.list_id, u.project_id limit ${batch}`,
      { name: 'specs.controls.follow_due' },
    )
    for (const due of rows) {
      if (!env.flagEnabled(due.orgId)) continue
      try {
        out.back += await env.db.withOrg(due.orgId, (tx) => followList(tx, env, due, now), { name: 'specs.controls.follow' })
        out.looked++
      } catch (err) {
        out.failed++
        env.logger.warn('Controls could not be looked at', { event: 'specs.controls.follow_failed', org_id: due.orgId, project_id: due.projectId, list_id: due.listId, err })
      }
    }
    if (rows.length < batch) return out
    after = rows[rows.length - 1]!
  }
}

/** Looks at the controls of a list for a project; answers how many went back. */
async function followList(tx: OrgTx, env: FollowControlsEnv, { listId, projectId }: Due, now: Date): Promise<number> {
  // one look at a time, and none that is older than what was seen
  const [follow] = await tx.named('specs.controls.follow_lock')<{ checkedAt: Date }>`
    insert into control_follows as f (org_id, list_id, project_id, checked_at) values (${tx.orgId}, ${listId}, ${projectId}, ${now})
    on conflict (org_id, list_id, project_id) do update set checked_at = greatest(f.checked_at, excluded.checked_at) returning checked_at as "checkedAt"`
  if (follow!.checkedAt > now) return 0
  const controls = [...(await loadControls(tx, { listId, projectIds: [projectId] }, dayOf(now))).get(projectId)!.values()]
  const seen = new Map(
    (
      await tx.named('specs.controls.seen')<{ id: string; state: ControlState; isChanged: boolean }>`
        select s.demand_id as id, s.state, s.is_changed as "isChanged" from control_states s join demands d on d.org_id = s.org_id and d.id = s.demand_id
        where s.org_id = ${tx.orgId} and s.project_id = ${projectId} and d.list_id = ${listId}`
    ).map((s) => [s.id, s]),
  )
  const back: string[] = []
  const changed: Array<{ id: string; state: ControlState; is_changed: boolean }> = []
  for (const c of controls) {
    const before = seen.get(c.demandId)
    seen.delete(c.demandId)
    const { isChanged } = c.facts
    if (before?.state === c.state && before.isChanged === isChanged) continue
    changed.push({ id: c.demandId, state: c.state, is_changed: isChanged })
    if (before && wentBack(before, { state: c.state, isChanged })) back.push(c.demandId)
  }
  if (changed.length > 0) {
    await tx.named('specs.controls.see')`
      insert into control_states as s (org_id, project_id, demand_id, state, is_changed, since)
      select ${tx.orgId}, ${projectId}, r.id, r.state, r.is_changed, ${now} from jsonb_to_recordset((${{ v: changed }}::jsonb) -> 'v') as r(id uuid, state text, is_changed boolean)
      on conflict (org_id, project_id, demand_id) do update set state = excluded.state, is_changed = excluded.is_changed, since = case when s.state = excluded.state then s.since else excluded.since end`
  }
  // a demand that is no control any more (declined, dropped, or an explanation) has no state
  if (seen.size > 0) await tx.named('specs.controls.unsee')`delete from control_states where org_id = ${tx.orgId} and project_id = ${projectId} and demand_id = any(${`{${[...seen.keys()].join(',')}}`}::uuid[])`
  if (back.length > 0) await tellOwners(tx, env, { listId, projectId }, back, now)
  return back.length
}

/** Who may open a list for named people; null when it is for everybody. The job itself reads every list, as nobody's person. */
async function readersOfLimited(tx: OrgTx, listId: string): Promise<Set<string> | null> {
  const rows = await tx.named('specs.controls.readers')<{ id: string | null }>`
    select m.user_id as id from demand_lists l
    left join demand_list_members m on m.org_id = l.org_id and m.list_id = l.id and l.id <> all ((select hidden_demand_lists_of(m.user_id))::uuid[])
    where l.org_id = ${tx.orgId} and l.id = ${listId} and l.is_limited`
  return rows.length === 0 ? null : new Set(rows.flatMap((r) => r.id ?? []))
}

/** Tells who answers for the controls how many of theirs went back. */
async function tellOwners(tx: OrgTx, env: FollowControlsEnv, { listId, projectId }: Omit<Due, 'orgId'>, back: readonly string[], now: Date): Promise<void> {
  const project = await findLiveProject(tx, projectId)
  if (!project) return
  const owners = await tx.named('specs.controls.owners')<{ own: string | null; organisations: string | null }>`
    select a.owner_user_id as own, o.owner_user_id as organisations
    from demands d join demand_lists l on l.org_id = d.org_id and l.id = d.list_id
    left join demand_answers a on a.org_id = d.org_id and a.demand_id = d.id and a.project_id = ${projectId}
    left join demand_answers o on o.org_id = d.org_id and o.demand_id = d.id and o.project_id = l.project_id
    where d.org_id = ${tx.orgId} and d.id = any(${`{${back.join(',')}}`}::uuid[])`
  const people = await projectPeople(tx, project)
  const readers = await readersOfLimited(tx, listId)
  const mayOpen = (id: string) => people.has(id) && (readers === null || readers.has(id))
  const managers = (await managersOf(tx, projectId)).filter(mayOpen)
  const others = managers.length > 0 ? managers : [...(readers ?? [])].filter(mayOpen)
  const counts = new Map<string, number>()
  for (const { own, organisations } of owners) {
    // somebody who left, or who cannot open the list, is asked nothing
    const owner = [own, organisations].find((id): id is string => id !== null && mayOpen(id))
    for (const id of owner ? [owner] : others) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const [about] = await tx.named('specs.controls.about')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${projectId}`
  for (const [userId, count] of counts) {
    await env.notifier.notify(tx, {
      type: 'specs.controls.went_back',
      orgId: tx.orgId,
      recipients: [userId],
      payload: { projectId, projectKey: about!.key, listId, count },
      dedupeKey: `controls:${listId}:${projectId}:${userId}:${now.getTime()}`,
    })
  }
}

export const followControlsEnv = (deps: AppDeps): FollowControlsEnv => ({
  db: deps.db,
  now: deps.now,
  notifier: createSpecsNotifier(deps.notifier),
  logger: deps.logger,
  flagEnabled: (orgId) => deps.flags.isEnabled('specs.demands', { orgId }) && controlsOn(deps.flags, orgId),
})

/** main.ts: the job of the worker role. */
export function registerControlsJob(registry: JobRegistry, env: () => FollowControlsEnv): void {
  if (registry.has(CONTROLS_JOB)) return
  registry.register(CONTROLS_JOB, {
    samplePayload: {},
    schedule: { everySeconds: CONTROLS_EVERY_SECONDS },
    maxAttempts: 3,
    async handler(_payload, ctx) {
      const done = await followControls({ ...env(), db: ctx.db, now: () => ctx.now().getTime() })
      ctx.log.info('Controls were looked at', { event: 'specs.controls.followed', looked: done.looked, went_back: done.back, failed: done.failed })
    },
  })
}
