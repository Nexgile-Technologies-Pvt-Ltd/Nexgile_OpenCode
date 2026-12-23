/**
 * The two ways from a project's topics to the agent (SCP-12): **Check with the agent**, with the project's copy of the
 * built-in skill **Missing topics** chosen, and **Ask for a text** about one topic. Both open the agent drawer on a new
 * chat with the request filled in; the person reads the request and sends it.
 */
import type { FlagKey } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'

export const TOPICS_FLAG = 'specs.missing_topics' satisfies FlagKey
/** `MISSING_TOPICS_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const TOPICS_SKILL_SOURCE = 'builtin/missing-topics'

/** Whether the organisation's switches let the agent be asked. */
export function useTopicsAgent(orgId: string): boolean {
  const chat = useFlag('specs.agent_chat', orgId)
  const writes = useFlag('specs.agent_writes', orgId)
  const skills = useFlag('specs.agent_chat_skills', orgId)
  return chat && writes && skills
}

export function askAboutTopics(at: { orgId: string; projectId: string }, request: string, source: string | null, from: Element | null): void {
  void openChatWithSkill({ ...at, request, source, from })
}
