/**
 * RPL-9: a project whose system was switched off, so that it can only be read, without the list of what has to be closed
 * and its proofs; `specs-closing.e2e.ts` closes one for real.
 */
import { randomUUID } from 'node:crypto'
import { literal, systemSql } from './chat-turns.ts'

/** Switches the project's system off; `by` is the project of what took its place. The answer opens it again. */
export async function switchOffSystem(orgId: string, projectId: string, by = projectId): Promise<() => Promise<void>> {
  const planId = randomUUID()
  const project = `${literal(orgId)}, ${literal(by)}`
  await systemSql([
    `insert into parity_plans (id, org_id, project_id, name, old_project_id, old_project_name) values (${literal(planId)}, ${project}, 'Closed', ${literal(projectId)}, 'Old')`,
    `insert into parity_closings (id, org_id, project_id, plan_id, read_only_project_id, switched_off_on, closed_at) values (${literal(randomUUID())}, ${project}, ${literal(planId)}, ${literal(projectId)}, '2026-12-01', now())`,
  ])
  return async () => {
    await systemSql([`delete from parity_plans where id = ${literal(planId)}`])
  }
}
