/**
 * **Ask the agent** beside a chain of batch jobs (DBR-6): the agent drawer on a new chat with the request filled in and the
 * project's copy of the skill **Reverse engineering** chosen, whose run takes this chain as its one area. The person reads
 * the request and sends it.
 */
import type { FlagKey } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { REVERSE_ENGINEERING_SOURCE } from '../home/areas'
import { openChatWithSkill } from '../tests/draft-with-agent'

const AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_questions', 'specs.agent_chat_skills'] as const satisfies readonly FlagKey[]

/** Whether the organisation's switches let the agent be asked. */
export function useJobsAgent(orgId: string): boolean {
  const chat = useFlag(AGENT_FLAGS[0], orgId)
  const writes = useFlag(AGENT_FLAGS[1], orgId)
  const questions = useFlag(AGENT_FLAGS[2], orgId)
  const skills = useFlag(AGENT_FLAGS[3], orgId)
  return chat && writes && questions && skills
}

/** A name of a file, as the request has it: on one line, and short. */
export const inRequest = (name: string): string => name.replace(/\s+/g, ' ').trim().slice(0, 120)

export function askForChain(at: { orgId: string; projectId: string }, request: string, from: Element): void {
  void openChatWithSkill({ ...at, request, source: REVERSE_ENGINEERING_SOURCE, from })
}
