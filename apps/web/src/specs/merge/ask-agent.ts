/**
 * RPL-8: **Have the agent compare them**: the agent drawer on a new chat with the request filled in. Nothing is sent: the
 * person reads the request and sends it. What the agent proposes waits on the rows until somebody answers it.
 */
import i18n from 'i18next'
import type { FlagKey, ProductMerge } from '@nexgile/platform-client'
import { flagsStore } from '../../shell/flags'
import { openChatWithSkill } from '../tests/draft-with-agent'

export const MERGE_AGENT_FLAGS = ['specs.agent_chat', 'specs.agent_writes', 'specs.product_merge'] as const satisfies readonly FlagKey[]

/** For who may choose for every row, while a row has no choice: the agent reads all products. */
export const askToCompareShown = (orgId: string, merge: Pick<ProductMerge, 'mayMake' | 'counts'>, isOn: (orgId: string, key: FlagKey) => boolean = (o, k) => flagsStore.isOn(o, k)): boolean =>
  merge.mayMake && merge.counts.open > 0 && MERGE_AGENT_FLAGS.every((key) => isOn(orgId, key))

export function askToCompare(orgId: string, projectId: string, merge: Pick<ProductMerge, 'name'>): void {
  const from = typeof document === 'undefined' ? null : document.activeElement
  // the name is a person's text: on one line, and short, as the request's other names
  const name = merge.name.replace(/\s+/g, ' ').trim().slice(0, 100)
  void openChatWithSkill({ orgId, projectId, request: i18n.t('specs.productMerge.agent.request', { name }), source: null, task: 'propose_merge', from })
}
