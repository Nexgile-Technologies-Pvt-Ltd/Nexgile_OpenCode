/**
 * REG-1.2: the ways from the open points to the agent. Each opens the agent drawer on a new chat with the request
 * filled in and sends nothing: the person reads it, may add to it, and sends it.
 *
 * - **Find contradictions** on the page of the points: with the project's copy of the built-in skill chosen. A project
 *   without its copy gets the request alone, whose words are the skill's own.
 * - **Find oddities** on the page Oddities (IMP-7), the same way: what in the code looks wrong and may be relied on.
 * - **Ask the agent for the changes** on a decided point: which documents still say something else, and a suggestion for
 *   each, that a person accepts or rejects.
 *
 * Shown while Ask the agent and the agent's writes are on (`specs.agent_chat`, `specs.agent_writes`); finding
 * contradictions needs the knowledge files too (`specs.knowledge`).
 */
import type { SpecProjectDetail } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'

/** The built-in skill's source (`FIND_CONTRADICTIONS_SOURCE` of `@nexgile/spec-model`, whose catalogue stays out of the web app; a test keeps them equal). */
export const FIND_CONTRADICTIONS = 'builtin/find-contradictions'

/** IMP-7: the same for `FIND_ODDITIES_SOURCE`. */
export const FIND_ODDITIES = 'builtin/find-oddities'

/** Which of them the organisation's switches allow; none to a guest (SGN-10). */
export function usePointsAgent(orgId: string, project: Pick<SpecProjectDetail, 'guest'>): { changes: boolean; find: boolean; oddities: boolean } {
  const chat = useFlag('specs.agent_chat', orgId) && !project.guest
  const writes = useFlag('specs.agent_writes', orgId)
  const knowledge = useFlag('specs.knowledge', orgId)
  const oddities = useFlag('specs.oddities', orgId)
  return { changes: chat && writes, find: chat && writes && knowledge, oddities: chat && writes && oddities }
}

/** Opens the drawer with a request. `source`: the built-in skill whose project copy is chosen; null: none. */
export const askAboutPoints = (at: { orgId: string; projectId: string }, request: string, source: string | null, from: Element | null) => openChatWithSkill({ ...at, request, source, from })
