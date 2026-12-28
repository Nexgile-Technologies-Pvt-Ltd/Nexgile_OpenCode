/** SHL-1: the places of a project (`project-places.ts`) that the person has, by the organisation's switches as this tab knows them. */
import { useMemo } from 'react'
import { useFlags } from '../../shell/flags'
import { useOptionalCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { guestMayAsk, useAgentReadiness } from '../agent/readiness'
import { placesFor, type Place, type PlaceAccess } from './project-places'

export function useProjectPlaces(project: PlaceAccess['project'] & { id: string }): { places: readonly Place[]; agentOff: boolean } {
  const org = useOptionalCurrentOrg()
  const isOn = useFlags(org?.orgId ?? null)
  // SGN-10: where guests work without the agent, nothing here leads to it
  const agentOff = !guestMayAsk(org?.guest, useAgentReadiness(org?.guest ? platform : null, org?.orgId ?? '', project.id))
  return { places: useMemo(() => placesFor({ project, isOn, agentOff }), [project, isOn, agentOff]), agentOff }
}
