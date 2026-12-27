/** What the page of all agents shows, as it stands in its address (#1770), and where one of them leads. Without React. */
import { STUDIO_AGENT_DOES, STUDIO_AGENT_STAGES, STUDIO_AGENTS_LIMITS as L, type StudioAgentDoes, type StudioAgentItem, type StudioAgentStage } from '@nexgile/platform-client'
import { studioAgentsPath, studioProjectPath } from '../paths'

export interface Wanted {
  search: string
  does: StudioAgentDoes | null
  stage: StudioAgentStage | null
}

/** What is no such word in the address is left out. */
export function wantedOf(query: string): Wanted {
  const params = new URLSearchParams(query)
  return {
    search: params.get('search')?.slice(0, L.search) ?? '',
    does: STUDIO_AGENT_DOES.find((does) => does === params.get('does')) ?? null,
    stage: STUDIO_AGENT_STAGES.find((stage) => stage === params.get('stage')) ?? null,
  }
}
export const wantedPath = (orgSlug: string, { search, does, stage }: Wanted): string => studioAgentsPath(orgSlug, { search: search.trim(), does, stage })
export const isFiltered = ({ search, does, stage }: Wanted): boolean => search.trim() !== '' || does !== null || stage !== null

export const keyOf = ({ project, id }: Pick<StudioAgentItem, 'project' | 'id'>): string => `${project.id}/${id}`

/** Whoever may edit gets the form of the agent, and everybody else its file. One that the newest version no longer has leads to the versions. */
export function pathOfAgent(orgSlug: string, { project, id, inNewest, isBroken }: StudioAgentItem, mayEdit: boolean): string {
  if (!inNewest) return studioProjectPath(orgSlug, project.id, 'versions')
  return mayEdit && !isBroken ? studioProjectPath(orgSlug, project.id, 'picture', { thing: `agents/${id}` }) : studioProjectPath(orgSlug, project.id, 'code', { file: `agents/${id}.yaml` })
}

/** The pages one after the other. While somebody saves, an agent can move from one page to the next: it stays where it was first. */
export function joined(before: readonly StudioAgentItem[], next: readonly StudioAgentItem[]): StudioAgentItem[] {
  const there = new Set(before.map(keyOf))
  return [...before, ...next.filter((one) => !there.has(keyOf(one)))]
}
