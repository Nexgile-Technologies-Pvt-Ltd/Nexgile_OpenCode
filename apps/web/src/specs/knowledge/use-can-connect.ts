/**
 * Whether the person may choose what a connection copies (SRC-4.2, #902): an Owner or Admin of the organisation, while the
 * feature is on for it. It is behind a rollout flag, so it shows only once the platform said that it is on.
 */
import type { OrgRole } from '@nexgile/platform-client'
import { flagsStore, useFlag } from '../../shell/flags'
import { canConnectPlaces } from './choose-model'

export function useCanConnectPlaces(org: { orgId: string; role: OrgRole }): boolean {
  const connections = useFlag('specs.knowledge_connections', org.orgId)
  const sync = useFlag('specs.knowledge_sync', org.orgId)
  // `useFlag` keeps the answer fresh; an answer that is not there yet is no yes here
  useFlag('specs.knowledge_connected_sources', org.orgId)
  return canConnectPlaces(org.role) && connections && sync && flagsStore.isSetOn(org.orgId, 'specs.knowledge_connected_sources')
}
