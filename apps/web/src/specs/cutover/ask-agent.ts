/**
 * RPL-5: **Have the agent propose steps** on a plan for a switch-over: the agent drawer on a new chat with the request
 * filled in. Nothing is sent: the person reads the request and sends it. What the agent proposes stands on the plan's
 * page until somebody who edits it takes it over or refuses it.
 */
import i18n from 'i18next'
import type { CutoverPlan, FlagKey } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'

export const CUTOVER_AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.cutover'] as const satisfies readonly FlagKey[]

export const askForStepsShown = (orgId: string, plan: Pick<CutoverPlan, 'mayEdit'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean => plan.mayEdit && CUTOVER_AGENT_FLAGS.every((key) => isOn(orgId, key))

export function askForSteps(orgId: string, projectId: string, plan: Pick<CutoverPlan, 'name'>): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // the name is a person's text: on one line, and short, as the request's other names
  const name = plan.name.replace(/\s+/g, ' ').trim().slice(0, 120)
  void openChatWithSkill({ orgId, projectId, request: i18n.t('specs.cutover.agent.request', { name }), source: null, task: 'propose_cutover', from })
}
