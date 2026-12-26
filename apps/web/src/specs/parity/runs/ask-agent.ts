/**
 * RPL-6: **Ask the agent for reasons** on the compared runs: the agent drawer on a new chat with the request filled in.
 * Nothing is sent: the person reads the request and sends it. What the agent suggests stands beside the differences until
 * a person decides.
 */
import i18n from 'i18next'
import type { FlagKey, ParityPlan, ParityRuns } from '@nexgile/platform-client'
import { flagsStore } from '../../../shell/flags'
import { openChatWithSkill } from '../../tests/draft-with-agent'

export const RUNS_AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.parity_runs'] as const satisfies readonly FlagKey[]

export const askForReasonsShown = (orgId: string, runs: Pick<ParityRuns, 'mayEdit' | 'openInAll'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  runs.mayEdit && runs.openInAll > 0 && RUNS_AGENT_FLAGS.every((key) => isOn(orgId, key))

export function askForReasons(orgId: string, projectId: string, plan: Pick<ParityPlan, 'name'>): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // the name is a person's text: on one line, and short, as the request's other names
  const name = plan.name.replace(/\s+/g, ' ').trim().slice(0, 120)
  void openChatWithSkill({ orgId, projectId, request: i18n.t('specs.parityRuns.agent.request', { name }), source: null, task: 'propose_difference_reasons', from })
}
