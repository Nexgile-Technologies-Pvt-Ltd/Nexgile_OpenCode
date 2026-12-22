/**
 * **Draft with the agent** in a theme's Case section (SCP-8): the agent drawer on a new chat with the request filled in
 * and the project's copy of the built-in skill **Theme business case** chosen (`openChatWithSkill`, TST-2.2). Nothing is
 * sent: the person reads the request and sends it. What the agent drafts is a proposal the person applies.
 */
import type { FlagKey } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { openChatWithSkill } from '../tests/draft-with-agent'

/** `THEME_BUSINESS_CASE_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const THEME_CASE_SKILL_SOURCE = 'builtin/theme-business-case'

const FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.feedback_agent', 'specs.theme_cases'] as const satisfies readonly FlagKey[]

export const draftCaseShown = (orgId: string, isOn: (orgId: string, key: (typeof FLAGS)[number]) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean => FLAGS.every((key) => isOn(orgId, key))

export function draftCaseWithAgent(input: { orgId: string; projectId: string; request: string; from?: Element | null; client?: SpecsClient }): Promise<unknown> {
  return openChatWithSkill({ orgId: input.orgId, projectId: input.projectId, request: input.request, source: THEME_CASE_SKILL_SOURCE, ...(input.from !== undefined ? { from: input.from } : {}), ...(input.client ? { client: input.client as never } : {}) })
}
