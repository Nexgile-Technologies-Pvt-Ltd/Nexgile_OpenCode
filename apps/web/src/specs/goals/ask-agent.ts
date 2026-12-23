/**
 * From the page Goals to the agent (SCP-14): **Let the agent link them**, or for goals without IDs **Let the agent suggest
 * IDs**. Both open the agent drawer on a new chat with the request filled in and the project's copy of the built-in skill
 * **Link requirements to goals** chosen; the person reads the request and sends it.
 */
import { useFlag } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'

/** `LINK_TO_GOALS_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const GOALS_SKILL_SOURCE = 'builtin/link-to-goals'

/** Whether the organisation's switches let the agent be asked. */
export function useGoalsAgent(orgId: string): boolean {
  const chat = useFlag('specs.agent_chat', orgId)
  const writes = useFlag('specs.agent_writes', orgId)
  const skills = useFlag('specs.agent_chat_skills', orgId)
  return chat && writes && skills
}

export function askAboutGoals(at: { orgId: string; projectId: string }, request: string, from: Element | null): void {
  void openChatWithSkill({ ...at, request, source: GOALS_SKILL_SOURCE, from })
}
