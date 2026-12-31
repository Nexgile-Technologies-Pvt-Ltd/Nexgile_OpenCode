/**
 * What nobody needs any more goes (MCH-3): the copies of older builds, the records and logs of builds after 30 days, and environments that somebody
 * deleted, with everything of theirs; also the proposals that are over for 30 days, unless their pull request is still open. Runs every few minutes, and does nothing twice.
 *
 * A copy stays while a workspace that began with it may still need it: until its machine has started, and on Docker as long as its volume is there
 * (`neededUntil`, the provider refuses then). So a row that waits for that is looked at again and again, and nothing is forgotten.
 */
import type { Db } from '@nexgile/db'
import { ENVIRONMENT_PROPOSAL_LIMITS, ENVIRONMENTS_LIMITS } from '@nexgile/platform-client'
import { VolumeCopyError } from '../modules/runners/volume-copies.ts'
import type { EnvironmentsEnv } from './env.ts'

const DAY_MS = 86_400_000
/** Copies that one look deletes at most. */
const PER_LOOK = 200

export async function cleanEnvironments(env: EnvironmentsEnv): Promise<{ copies: number; builds: number; environments: number; proposals: number }> {
  const { db, machines } = env
  const at = new Date(env.now())
  // Of an environment that is deleted, every copy goes once nothing of it runs
  await db.system(
    'environments',
    (tx) => tx.named('environments.deleted_copies')`
      update environment_builds b set copy_state = 'going' from environments e
      where e.org_id = b.org_id and e.id = b.environment_id and e.deleted_at is not null and b.copy_state in ('making', 'kept') and not b.is_active`,
    { name: 'environments.deleted_copies' },
  )
  let copies = 0
  if (machines) {
    const going = await db.system(
      'environments',
      (tx) => tx.named('environments.copies_going')<{ orgId: string; id: string; copyRef: string }>`
        select b.org_id as "orgId", b.id, b.copy_ref as "copyRef" from environment_builds b
        where b.copy_state = 'going' and not exists (
          select 1 from workspaces w where w.org_id = b.org_id and w.environment_build_id = b.id and w.desired_state <> 'deleted' and w.state <> 'deleted'
            and not exists (select 1 from workspace_events e where e.org_id = w.org_id and e.workspace_id = w.id and e.to_state = 'running'))
        order by b.ended_at nulls first, b.id limit ${PER_LOOK}`,
      { name: 'environments.copies_going' },
    )
    for (const { orgId, id, copyRef } of going) {
      try {
        await machines.copies.deleteCopy(copyRef)
      } catch (error) {
        if (!(error instanceof VolumeCopyError && error.code === 'in_use')) {
          env.logger.warn('The copy of an old build could not be deleted', { event: 'environment_copy_delete_failed', org_id: orgId, build_id: id, error_message: error instanceof Error ? error.message.slice(0, 300) : 'error' })
        }
        continue
      }
      await db.withOrg(orgId, (tx) => tx.named('environments.copy_gone')`update environment_builds set copy_state = 'gone' where org_id = ${tx.orgId} and id = ${id} and copy_state = 'going'`, { name: 'environments.copy_gone' })
      copies++
    }
  }
  const { builds, environments, proposals } = await db.system(
    'environments',
    async (tx) => {
      const old = await tx.named('environments.old_proposals')`
        delete from environment_proposals where ended_at < ${new Date(at.getTime() - ENVIRONMENT_PROPOSAL_LIMITS.keptDays * DAY_MS)} and (state <> 'proposed' or pr_state <> 'open' or look_at is null) returning id`
      // A hidden environment goes with its proposal, also when the repository was taken out and its rows with it
      await tx.named('environments.trials_left')`
        update environments e set deleted_at = ${at} where e.is_trial and e.deleted_at is null and not exists (select 1 from environment_proposals p where p.org_id = e.org_id and p.environment_id = e.id)
          and not exists (select 1 from environment_builds b where b.org_id = e.org_id and b.environment_id = e.id and b.is_active)`
      const oldBuilds = await tx.named('environments.old_builds')`
        delete from environment_builds b where b.ended_at < ${new Date(at.getTime() - ENVIRONMENTS_LIMITS.recordDays * DAY_MS)} and (b.copy_state is null or b.copy_state = 'gone')
          and b.number < (select max(n.number) from environment_builds n where n.org_id = b.org_id and n.environment_id = b.environment_id)
          and not exists (select 1 from workspaces w where w.org_id = b.org_id and w.environment_build_id = b.id and w.state <> 'deleted') returning b.id`
      const gone = await tx.named('environments.gone')`
        delete from environments e where e.deleted_at is not null and not exists (
          select 1 from environment_builds b where b.org_id = e.org_id and b.environment_id = e.id and (b.is_active or b.copy_state in ('making', 'kept', 'going'))) returning e.id`
      return { builds: oldBuilds.length, environments: gone.length, proposals: old.length }
    },
    { name: 'environments.clean' },
  )
  return { copies, builds, environments, proposals }
}

/** The copies that a build still names (copies-sweep.ts). */
export const copiesOfBuilds = async (db: Db, refs: readonly string[]): Promise<string[]> =>
  (await db.system('environments', (tx) => tx.named('environments.copies_named')<{ ref: string }>`select copy_ref as ref from environment_builds where copy_ref = any(${`{${refs.join(',')}}`}::text[]) and copy_state <> 'gone'`, { name: 'environments.copies_named' })).map((r) => r.ref)

/** The copies of an organisation that is deleted for good, whose workspaces and their volumes are gone already. */
export async function deleteCopiesOfOrg(env: Pick<EnvironmentsEnv, 'db' | 'machines'>, orgId: string): Promise<number> {
  const rows = await env.db.withOrg(orgId, (tx) => tx.named('environments.copies_of_org')<{ id: string; copyRef: string }>`
    select id, copy_ref as "copyRef" from environment_builds where org_id = ${tx.orgId} and copy_ref is not null and copy_state <> 'gone' order by id`, { name: 'environments.copies_of_org' })
  if (rows.length > 0 && !env.machines) throw new Error('no runner provider with copies is configured, so the copies of builds cannot be deleted')
  for (const { id, copyRef } of rows) {
    await env.machines!.copies.deleteCopy(copyRef)
    await env.db.withOrg(orgId, (tx) => tx.named('environments.copy_of_org_gone')`update environment_builds set copy_state = 'gone' where org_id = ${tx.orgId} and id = ${id}`, { name: 'environments.copy_of_org_gone' })
  }
  return rows.length
}
