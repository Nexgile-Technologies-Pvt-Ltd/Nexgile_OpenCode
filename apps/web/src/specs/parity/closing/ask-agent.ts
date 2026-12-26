/**
 * RPL-9: **Have the agent fill the list** of closing an old system: the agent drawer on a new chat with the request filled
 * in. Nothing is sent: the person reads the request and sends it. What the agent proposes stands on the page until somebody
 * who edits the plan takes it over or refuses it.
 */
import i18n from 'i18next'
import type { Closing, FlagKey, ParityPlan } from '@nexgile/platform-client'
import { flagsStore } from '../../../shell/flags'
import { openChatWithSkill } from '../../tests/draft-with-agent'

export const CLOSING_AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.closing'] as const satisfies readonly FlagKey[]

export const askToFillShown = (orgId: string, closing: Pick<Closing, 'mayEdit' | 'list'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  closing.mayEdit && closing.list !== null && closing.list.closed === null && CLOSING_AGENT_FLAGS.every((key) => isOn(orgId, key))

export function askToFill(orgId: string, projectId: string, plan: Pick<ParityPlan, 'name'>): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // the name is a person's text: on one line, and short, as the request's other names
  const name = plan.name.replace(/\s+/g, ' ').trim().slice(0, 120)
  void openChatWithSkill({ orgId, projectId, request: i18n.t('specs.closing.agent.request', { name }), source: null, task: 'propose_closing', from })
}
