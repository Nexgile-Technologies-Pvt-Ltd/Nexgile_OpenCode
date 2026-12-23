/**
 * **Ask the agent** on the page Measurements (IMP-8): the agent drawer on a new chat with the request filled in and the
 * project's copy of the skill **Quality targets** chosen, which reads what was measured and asks for the margins on a card.
 * The person reads the request and sends it.
 */
import type { FlagKey } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { QUALITY_SKILL_SOURCE } from '../quality/ask-agent'
import { openChatWithSkill } from '../tests/draft-with-agent'

const AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_questions', 'specs.agent_chat_skills'] as const satisfies readonly FlagKey[]

/** Whether the organisation's switches let the agent be asked. */
export function useMeasurementsAgent(orgId: string): boolean {
  const chat = useFlag(AGENT_FLAGS[0], orgId)
  const writes = useFlag(AGENT_FLAGS[1], orgId)
  const questions = useFlag(AGENT_FLAGS[2], orgId)
  const skills = useFlag(AGENT_FLAGS[3], orgId)
  return chat && writes && questions && skills
}

export function askAboutMeasurements(at: { orgId: string; projectId: string }, request: string, from: Element | null): void {
  void openChatWithSkill({ ...at, request, source: QUALITY_SKILL_SOURCE, from })
}
