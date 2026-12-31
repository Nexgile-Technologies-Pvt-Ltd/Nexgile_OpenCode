/**
 * Whether the person may choose what a connection copies (SRC-4.2, #902): an Owner or Admin of the organisation, while the
 * feature is on for it. It is behind a rollout flag, so it shows only once the platform said that it is on.
 */
import type { MemberStanding, SpecsRole } from '@nexgile/platform-client'
import { flagsStore, useFlag } from '../../shell/flags'
import { canConnectPlaces } from './choose-model'
import { canDecideKnowledge } from './sources-model'

export function useCanConnectPlaces(org: MemberStanding & { orgId: string }): boolean {
  return usePlacesOffered(org.orgId) && canConnectPlaces(org)
}

/** Whether anybody in the organisation can: the feature is on for it. */
export function usePlacesOffered(orgId: string): boolean {
  const connections = useFlag('specs.knowledge_connections', orgId)
  const sync = useFlag('specs.knowledge_sync', orgId)
  // `useFlag` keeps the answer fresh; an answer that is not there yet is no yes here
  useFlag('specs.knowledge_connected_sources', orgId)
  return connections && sync && flagsStore.isSetOn(orgId, 'specs.knowledge_connected_sources')
}

/**
 * SRC-8: whether the person may ask the organisation's Owners and Admins for a source: an Owner or Admin of the project who
 * can't connect one, while there is something to connect with and sharing is on.
 */
export function useCanAskForSources(org: MemberStanding & { orgId: string }, projectRole: SpecsRole | null): boolean {
  const sharing = useFlag('specs.knowledge_shared_sources', org.orgId)
  useFlag('specs.knowledge_connected_sources', org.orgId)
  return sharing && canDecideKnowledge({ projectRole }) && !canConnectPlaces(org) && flagsStore.isSetOn(org.orgId, 'specs.knowledge_connected_sources')
}
