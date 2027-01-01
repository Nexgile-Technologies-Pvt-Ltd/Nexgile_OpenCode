/**
 * The new parts of Studio, each behind the switch of its group: `studio.gaps.<group>` (BAS-1; docs/agents/new-parts.md). They show only
 * once the platform said that the group is on: not while the answer is on its way, and not when nobody could ask.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { STUDIO_GAPS_GROUPS, type StudioGapsGroup } from '@nexgile/platform-client'
import type { GroupsOn, NewPartsGroup } from '@nexgile/agent-spec/new-parts'
import { type FlagsStore, flagsStore, useSetFlag } from '../shell/flags'

/** Whether the new part shows for the person in this organisation. */
export const useGap = (group: StudioGapsGroup, orgId: string, store: FlagsStore = flagsStore): boolean => useSetFlag(`studio.gaps.${group}`, orgId, store)

/** All of them at once, for a page whose parts belong to many groups. The set is another one only when a switch was turned. */
export function useGroupsOn(orgId: string, store: FlagsStore = flagsStore): GroupsOn {
  useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => store.watch(orgId), [store, orgId])
  // what goes across several sources came with the company map, and is behind its switch (#2424)
  const on = [...STUDIO_GAPS_GROUPS.filter((group) => store.isSetOn(orgId, `studio.gaps.${group}`)), ...(store.isSetOn(orgId, 'cloud.company_map') ? ['map'] : [])].join(' ')
  return useMemo(() => new Set(on.split(' ').filter(Boolean) as NewPartsGroup[]), [on])
}
