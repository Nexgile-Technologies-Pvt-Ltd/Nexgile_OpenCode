/** The address of the page that proposes a model for an agent (BLD-2). It is a page of the step Procedure, so its address is that of the picture with the agent in `model`. */
import { isId, studioProjectPath } from '../paths'

export interface ModelPlace {
  agent: string
  /** The area for which the models are looked at. Null: the first one that is there. */
  at: { runtimeId: string; area: string } | null
}

const AGENT = /^[a-z0-9][a-z0-9_-]{0,99}$/
const AREA = /^[a-z][a-z0-9-]{0,62}$/

/** Null: the address is one of the picture. */
export function modelPlaceOf(search: string): ModelPlace | null {
  const query = new URLSearchParams(search)
  const [agent, runtimeId, area] = ['model', 'runtime', 'area'].map((name) => query.get(name) ?? '')
  if (!AGENT.test(agent!)) return null
  return { agent: agent!, at: isId(runtimeId!) && AREA.test(area!) ? { runtimeId: runtimeId!, area: area! } : null }
}

export const modelPath = (orgSlug: string, projectId: string, agent: string, at: ModelPlace['at'] = null): string =>
  studioProjectPath(orgSlug, projectId, 'picture', { model: agent, runtime: at?.runtimeId ?? null, area: at?.area ?? null })
