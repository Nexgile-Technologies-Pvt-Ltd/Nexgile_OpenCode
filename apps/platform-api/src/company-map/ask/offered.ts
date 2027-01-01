/** USE-10 (#2474): whether the chat without a workspace may hand a question over to Ask, so that no model offers what the person cannot have. */
import { memberAllows, type Standing } from '../../authz/policy.ts'
import { dataEnv } from '../../data-connections/env.ts'
import * as store from '../../data-connections/store.ts'
import type { AppDeps } from '../../http/deps.ts'
import { isReady } from './sources.ts'

export const MAP_FLAG = 'cloud.company_map'

export async function mayAskMap(deps: AppDeps, orgId: string, { userId, standing }: { userId: string; standing: Standing }): Promise<boolean> {
  if (!memberAllows(standing, 'data.ask') || !deps.flags.isEnabled(MAP_FLAG, { orgId }) || !dataEnv(deps).isOn(orgId)) return false
  const open = await deps.db.withOrg(orgId, (tx) => store.connectionsFor(tx, { userId, manages: memberAllows(standing, 'data.manage') }), { userId, name: 'map_ask.offered' })
  return open.some(isReady)
}
