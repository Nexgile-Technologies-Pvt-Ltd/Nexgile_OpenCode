/**
 * The labels that the models of the agents of an area need (`model_labels` in the file of an agent, MDL-2). A text comes into an area before
 * it is known which agent will read it. So the models beside the agents, which look for topics or make vectors, need the labels of all of them.
 */
import type { StoredReleases } from '@nexgile/agent-runtime/releases'
import { modelLabelsOf } from '@nexgile/agent-spec/schema'

export type LabelsOfAgents = (area: string) => Promise<string[]>

export const labelsOfAgents = (releases: Pick<StoredReleases, 'activeReleases'>): LabelsOfAgents => async (area) =>
  modelLabelsOf((await releases.activeReleases(area)).flatMap(({ pkg }) => Object.values(pkg.agents)))
