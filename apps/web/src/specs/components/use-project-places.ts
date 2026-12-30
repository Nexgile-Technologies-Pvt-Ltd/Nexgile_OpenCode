/** SHL-1: the places of a project (`project-places.ts`) that the person has, by the organisation's switches as this tab knows them. */
import { useCallback, useMemo } from 'react'
import type { FlagKey } from '@nexgile/platform-client'
import { useFlags, useSetFlag } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useMayAsk } from '../agent/may-ask'
import { placesFor, type Place, type PlaceAccess } from './project-places'

export function useProjectPlaces(project: PlaceAccess['project'] & { id: string }): { places: readonly Place[]; agentOff: boolean } {
  const org = useOptionalCurrentOrg()
  const isAnyOn = useFlags(org?.orgId ?? null)
  // EAS-1: off until somebody turns it on, so its places do not show while the switches are read
  const isInDepth = useSetFlag('specs.full_depth', org?.orgId ?? null)
  const isOn = useCallback((flag: FlagKey) => (flag === 'specs.full_depth' ? isInDepth : isAnyOn(flag)), [isAnyOn, isInDepth])
  const agentOff = !useMayAsk(org, project.id)
  return { places: useMemo(() => placesFor({ project, isOn, agentOff }), [project, isOn, agentOff]), agentOff }
}
