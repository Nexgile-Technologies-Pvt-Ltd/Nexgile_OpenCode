/** What the page Alerts and incidents reads. */
import { INCIDENT_LIMITS, type Incident, type IncidentAgentChoices, type IncidentAgents, type IncidentRow, type PlatformClient } from '@nexgile/platform-client'
import { useAnswer, type Read } from '../use-answer'
import { type ReadPages, usePages } from '../use-pages'
import type { Asked } from './address'

export type IncidentsClient = Pick<PlatformClient, 'call'>

export function useIncidentList(client: IncidentsClient, orgId: string, { state, query }: Asked): ReadPages<IncidentRow> {
  const [limit, q] = [INCIDENT_LIMITS.page, query.trim()]
  return usePages(JSON.stringify([orgId, state, q]), limit, (cursor, signal) => client.call('incidents.list', { params: { orgId }, query: { state, limit, ...(q && { q }), ...(cursor && { cursor }) } }, { signal }))
}
export const useIncident = (client: IncidentsClient, orgId: string, incidentId: string): Read<Incident> => useAnswer(incidentId, (signal) => client.call('incidents.get', { params: { orgId, incidentId } }, { signal }))
export const useAgents = (client: IncidentsClient, orgId: string): Read<IncidentAgents> => useAnswer(orgId, (signal) => client.call('incidents.agents.list', { params: { orgId } }, { signal }))
export const useChoices = (client: IncidentsClient, orgId: string, isAsked: boolean): Read<IncidentAgentChoices> =>
  useAnswer(isAsked ? orgId : null, (signal) => client.call('incidents.agents.choices', { params: { orgId } }, { signal }))
/** The sources of a workspace: `sources: null` when it sleeps. */
export const useSources = (client: IncidentsClient, orgId: string, workspaceId: string | null) =>
  useAnswer(workspaceId, (signal) => client.call('sourceSignIns.listSources', { params: { orgId, workspaceId: workspaceId! } }, { signal }))
