/** Where the page Alerts and incidents is, for whatever leads there: it is a part of the app that is loaded on its own (AUT-6). */
export const INCIDENT_FILTERS = ['all', 'open', 'over'] as const
export type IncidentFilter = (typeof INCIDENT_FILTERS)[number]
export interface Asked {
  state: IncidentFilter
  query: string
}

const base = (orgSlug: string) => `/o/${encodeURIComponent(orgSlug)}/agents/incidents`
export function incidentsPath(orgSlug: string, { state = 'all', query = '' }: Partial<Asked> = {}): string {
  const params = new URLSearchParams({ ...(state !== 'all' && { state }), ...(query && { query }) })
  return `${base(orgSlug)}${params.size > 0 ? `?${params}` : ''}`
}
export const incidentPath = (orgSlug: string, id: string): string => `${base(orgSlug)}/${id}`
export const setUpPath = (orgSlug: string, agentId?: string): string => `${base(orgSlug)}/set-up${agentId ? `/${agentId}` : ''}`
