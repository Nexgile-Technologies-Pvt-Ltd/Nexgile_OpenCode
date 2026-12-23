/**
 * **Let the agent ask** in Choose quality targets (SCP-5): the agent drawer on a new chat with the request filled in and
 * the project's copy of the built-in skill **Quality targets** chosen (`openChatWithSkill`, TST-2.2). The chat is on this
 * document, which the editor names to the drawer. Nothing is sent: the person reads the request and sends it.
 */
import i18n from 'i18next'
import type { FlagKey } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import type { SpecDocumentContext } from '../editor/registries'
import { openChatWithSkill } from '../tests/draft-with-agent'

/** `QUALITY_TARGETS_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const QUALITY_SKILL_SOURCE = 'builtin/quality-targets'

export const QUALITY_AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_questions', 'specs.agent_chat_skills', 'specs.quality_targets'] as const satisfies readonly FlagKey[]

export const askAboutQualityShown = (ctx: Pick<SpecDocumentContext, 'orgId' | 'allowed' | 'shared'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  !ctx.shared && ctx.allowed.includes('document.suggest') && QUALITY_AGENT_FLAGS.every((key) => isOn(ctx.orgId, key))

export function askAboutQuality(ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId'>): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  void openChatWithSkill({ orgId: ctx.orgId, projectId: ctx.projectId, request: i18n.t('specs.quality.agentRequest'), source: QUALITY_SKILL_SOURCE, from })
}
