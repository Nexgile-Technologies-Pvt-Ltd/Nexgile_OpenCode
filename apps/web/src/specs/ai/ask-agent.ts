/**
 * **Let the agent draft it** in AI behaviour (DSI-7): the agent drawer on a new chat with the request filled in and the project's
 * copy of the built-in skill **AI behaviour** chosen (`openChatWithSkill`, TST-2.2). The chat is on this document. Nothing is
 * sent: the person reads the request and sends it.
 */
import i18n from 'i18next'
import type { FlagKey } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import type { SpecDocumentContext } from '../editor/registries'
import { openChatWithSkill } from '../tests/draft-with-agent'
import { AI_FEATURES_FLAG } from '../tests/ai/test-sets'

/** `AI_BEHAVIOR_SOURCE` of `@nexgile/spec-model/skills/ai-behavior`, whose catalogue stays out of the web app. */
export const AI_BEHAVIOR_SKILL = 'builtin/describe-ai-behavior'

const FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills', AI_FEATURES_FLAG] as const satisfies readonly FlagKey[]

export const askAboutAiShown = (ctx: Pick<SpecDocumentContext, 'orgId' | 'allowed' | 'shared'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  !ctx.shared && ctx.allowed.includes('document.suggest') && FLAGS.every((key) => isOn(ctx.orgId, key))

export function askAboutAi(ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId'>): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: i18n.t('specs.ai.agentRequest'), source: AI_BEHAVIOR_SKILL, from })
}
