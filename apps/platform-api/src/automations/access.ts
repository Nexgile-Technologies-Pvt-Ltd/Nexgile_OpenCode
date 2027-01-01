/**
 * AUTO-1: an automation whose run-as person loses access to its project is paused (`run_as_no_access`) when that
 * happens, and its creator, the run-as person and the project's Admins and Owners are told (`pauseAutomation`), as
 * docs/specs/automations.md says. Before, it was paused only when it next tried to run, so it showed **On** until then
 * and nobody was told.
 *
 * - The person leaves or is removed from the organisation (PLT-04's `onMemberRemoved`, in the removal's transaction):
 *   every automation of the organisation they run.
 * - The person is removed from a project (`specs.member.removed`, a SPC-01 activity job): the automations of that
 *   project they run, when they have no role on it any more (an organisation-visible project can still give them one).
 *
 * `startRun` still pauses one whose run-as person has no access when it runs (a project made private, for one).
 */
import type { Db, OrgTx } from '@nexgile/db'
import { registerOnMemberRemoved } from '../modules/orgs/hooks.ts'
import type { Logger } from '../observability/logger.ts'
import { onSpecsActivity } from '../specs/activity.ts'
import { projectRoleOf } from './authz.ts'
import { pauseAutomation, type AutomationsEnv } from './service.ts'
import { AUTOMATION_COLUMNS, type AutomationRow } from './store.ts'

export const AUTOMATIONS_ACCESS_SUBSCRIBER = 'automations.run-as-access'

/** Pauses the automations of `rows` whose run-as person has no role on their project now. Returns how many. */
export async function pauseWithoutAccess(tx: OrgTx, env: AutomationsEnv, rows: readonly AutomationRow[]): Promise<number> {
  let paused = 0
  for (const row of rows) {
    if (!row.runAsUserId || row.pausedReason === 'run_as_no_access' || row.pausedReason === 'run_as_left') continue
    if (await projectRoleOf(tx, row.runAsUserId, row.projectId)) continue
    await pauseAutomation(tx, env, row, 'run_as_no_access')
    paused++
  }
  return paused
}

async function runAsRows(tx: OrgTx, userId: string, projectId?: string): Promise<AutomationRow[]> {
  return tx.named('automations.run_as_rows')<AutomationRow>`
    select ${AUTOMATION_COLUMNS(tx)} from automations
    where org_id = ${tx.orgId} and run_as_user_id = ${userId} ${projectId ? tx.fragment`and project_id = ${projectId}` : tx.fragment``}
    order by created_at, id
    for no key update`
}

/** main.ts: registers both. Returns a function that removes them (tests). */
export function startAutomationAccessPauses(o: { db: Db; logger: Logger; env: () => Omit<AutomationsEnv, 'log'> }): () => void {
  const offRemoved = registerOnMemberRemoved('automations.run_as_access', async (tx, event) => {
    await pauseWithoutAccess(tx, { ...o.env(), log: o.logger }, await runAsRows(tx, event.userId))
  })
  const offProject = onSpecsActivity(AUTOMATIONS_ACCESS_SUBSCRIBER, ['specs.member.removed'], async (entry) => {
    if (entry.objectType !== 'user') return
    await o.db.withOrg(entry.orgId, async (tx) => pauseWithoutAccess(tx, { ...o.env(), log: o.logger }, await runAsRows(tx, entry.objectId, entry.projectId)), {
      name: 'automations.run_as_access',
    })
  })
  return () => {
    offRemoved()
    offProject()
  }
}
