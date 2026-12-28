/**
 * The new parts of Studio, each behind the switch of its group: `studio.gaps.<group>` (BAS-1; docs/agents/new-parts.md). They show only
 * once the platform said that the group is on: not while the answer is on its way, and not when nobody could ask.
 */
import type { StudioGapsGroup } from '@nexgile/platform-client'
import { type FlagsStore, flagsStore, useSetFlag } from '../shell/flags'

/** Whether the new part shows for the person in this organisation. */
export const useGap = (group: StudioGapsGroup, orgId: string, store: FlagsStore = flagsStore): boolean => useSetFlag(`studio.gaps.${group}`, orgId, store)
