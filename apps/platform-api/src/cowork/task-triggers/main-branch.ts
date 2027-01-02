/** LST (#2305): what starts a task of Cowork at a branch goes on when the main branch gets another name at the host (modules/git/main-branch.ts). */
import { TaskTrigger } from '@nexgile/platform-client'
import { triggerAfter } from '../../automations/triggers/main-branch.ts'
import type { FollowsMainBranch } from '../../modules/git/main-branch.ts'

/** A start that a later release wrote and this one does not know keeps what it has. Whose rights count, and since when it listens, stays. */
export const followInTaskStarts: FollowsMainBranch = async (tx, { repositoryId, from, to, now }) => {
  const rows = await tx.named('cowork.task_triggers_main_branch')<{ id: string; trigger: unknown }>`
    select id, settings->'trigger' as trigger from cowork_task_starts
    where org_id = ${tx.orgId} and source_id = ${repositoryId} and kind = 'trigger' order by id for update`
  let n = 0
  for (const row of rows) {
    const read = TaskTrigger.safeParse(row.trigger)
    const trigger = read.success ? triggerAfter(read.data, from, to) : null
    if (!trigger) continue
    await tx.named('cowork.task_triggers_branch')`
      update cowork_task_starts set settings = settings || ${{ trigger }}::jsonb, version = version + 1, updated_at = ${now} where org_id = ${tx.orgId} and id = ${row.id}`
    n++
  }
  return n
}
