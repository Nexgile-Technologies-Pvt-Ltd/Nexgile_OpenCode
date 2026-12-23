/**
 * **Pair with the agent** on the parity page (RPL-1.2): the agent drawer on a new chat with the request filled in and
 * the project's copy of the built-in skill **Parity** chosen (`openChatWithSkill`, TST-2.2). Nothing is sent: the person
 * reads the request and sends it. The agent goes on with the first folder that nobody looked at yet, so the same button
 * starts a run and continues one.
 */
import i18n from 'i18next'
import type { FlagKey, ParityPlan } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'

/** `PARITY_SOURCE` of `@nexgile/spec-model/skills/rubric-checks`, whose catalogue stays out of the web app. */
export const PARITY_SKILL_SOURCE = 'builtin/parity'

export const PARITY_AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.agent_chat_skills', 'specs.parity'] as const satisfies readonly FlagKey[]

export const askToPairShown = (orgId: string, plan: Pick<ParityPlan, 'mayDecide' | 'agent'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  plan.mayDecide && plan.agent.left > 0 && PARITY_AGENT_FLAGS.every((key) => isOn(orgId, key))

export function askToPair(orgId: string, projectId: string, plan: Pick<ParityPlan, 'name' | 'agent'>): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // the name is a person's text: on one line, and short, as the request's other names
  const name = plan.name.replace(/\s+/g, ' ').trim().slice(0, 120)
  void openChatWithSkill({ orgId, projectId, request: i18n.t(plan.agent.looked > 0 ? 'specs.parity.agent.requestOn' : 'specs.parity.agent.request', { name }), source: PARITY_SKILL_SOURCE, from })
}
