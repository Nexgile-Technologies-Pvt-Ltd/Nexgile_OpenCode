/** RPL-9: what the project of a system that was switched off says about it, everywhere it is shown. */
import type { OrgTx } from '@nexgile/db'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { z } from 'zod'
import { effectiveRole, findLiveProject } from '../../authz.ts'
import { switchedOffProjects } from './store.ts'

export type SwitchedOff = NonNullable<z.infer<typeof SpecProjectDetail>['switchedOff']>

/** `switchedOff` of these projects as the person sees it: what took a system's place is named for who may see its project. */
export async function switchedOffJson(tx: OrgTx, userId: string, projectIds: readonly string[]): Promise<Map<string, SwitchedOff>> {
  const out = new Map<string, SwitchedOff>()
  for (const [id, row] of await switchedOffProjects(tx, projectIds)) {
    const by = await findLiveProject(tx, row.by)
    const seen = by !== null && (await effectiveRole(tx, { userId }, by)) !== null
    const [name] = seen ? await tx.named('specs.closing.replaced_by')<{ key: string; name: string }>`select key, name from spec_projects where org_id = ${tx.orgId} and id = ${row.by}` : []
    out.set(id, { on: row.on, replacedBy: name ? { ...name, planId: row.planId } : null })
  }
  return out
}
