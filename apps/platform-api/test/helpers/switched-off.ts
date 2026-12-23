/** RPL-9: a project whose system was switched off, so that it is read only, without the list and its proofs; what `parity-closing.integration.ts` closes for real. */
import type { PlatformTestDb } from './platform-db.ts'

/** Switches the project's system off; the answer turns it on again. */
export async function switchOff(admin: PlatformTestDb['admin'], orgId: string, projectId: string, by = projectId): Promise<() => Promise<void>> {
  const planId = Bun.randomUUIDv7()
  await admin`insert into parity_plans (id, org_id, project_id, name, old_project_id, old_project_name) values (${planId}, ${orgId}, ${by}, 'Closed', ${projectId}, 'Old')`
  await admin`
    insert into parity_closings (id, org_id, project_id, plan_id, read_only_project_id, switched_off_on, closed_at)
    values (${Bun.randomUUIDv7()}, ${orgId}, ${by}, ${planId}, ${projectId}, '2026-12-01', now())`
  return async () => {
    await admin`delete from parity_plans where id = ${planId}`
  }
}
