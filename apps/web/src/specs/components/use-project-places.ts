/** SHL-1: the places of a project (`project-places.ts`) that the person has, by the organisation's switches as this tab knows them. */
import { useMemo } from 'react'
import { useFlags } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { useMayAsk } from '../agent/may-ask'
import { placesFor, type Place, type PlaceAccess } from './project-places'

export function useProjectPlaces(project: PlaceAccess['project'] & { id: string }): { places: readonly Place[]; agentOff: boolean } {
  const org = useOptionalCurrentOrg()
  const isOn = useFlags(org?.orgId ?? null)
  const agentOff = !useMayAsk(org, project.id)
  return { places: useMemo(() => placesFor({ project, isOn, agentOff }), [project, isOn, agentOff]), agentOff }
}
