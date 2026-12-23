/**
 * The two ways from a list of demands to the agent (SCP-1): **Let the agent read** and **Let the agent look for
 * requirements**. Both open the agent drawer on a new chat with the request filled in and the project's copy of the
 * built-in skill **Demand list** chosen; the person reads the request and sends it.
 */
import { openChatWithSkill } from '../tests/draft-with-agent'

/** `DEMAND_LIST_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const DEMAND_SKILL_SOURCE = 'builtin/demand-list'

export function askAboutDemands(at: { orgId: string; projectId: string }, request: string): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  void openChatWithSkill({ ...at, request, source: DEMAND_SKILL_SOURCE, from })
}
