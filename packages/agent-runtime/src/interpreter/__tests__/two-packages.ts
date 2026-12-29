/** Two packages for the tests of agents that ask agents of other packages: `lead` here asks `expert` of "credit-check". */
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ModelRequest } from '../../contracts/index.ts'
import { ScriptedModel, type ScriptedModelOptions } from '../../testing/index.ts'
import { fixtureWith, packageWith, workflowFile } from './made-up.ts'

export const EXPERT_INPUT = 'input: { type: object, properties: { customerId: { type: string, maxLength: 40 } }, required: [customerId] }'
export const EXPERT = (id: string, more: string) => `id: ${id}
title: ${id}
role: You are ${id}.
instructions: Work as ${id}.
model: main
${more}
budget: { money: { amount: "0.50", currency: USD } }
max_model_calls: 4
`
export const experts = (version = '3.2.0', change = (text: string) => text): AgentPackage =>
  fixtureWith('credit-check', {
    'agent-package.yaml': (text) => (version === '3.2.0' ? `${text}\n` : text.replace('3.2.0', version)),
    'agents/expert.yaml': change(EXPERT('expert', `mode: act\ntools: [read:get-customer, action:write-note]\nopen_to: [refund]\n${EXPERT_INPUT}\noutput: { type: object, properties: { why: { type: string }, secret: { type: string } }, required: [why] }`)),
  })
export const HELPER = `{ package: credit-check, release: ^3.2, agent: expert, expects: { ${EXPERT_INPUT}, output: { type: object, properties: { why: { type: string } }, required: [why] }, changes: true } }`
export const asksExpert = (more = '', step = ''): AgentPackage =>
  packageWith(workflowFile('flow', `- { id: assess, title: Assess, kind: agent, agent: lead, with: { customerId: "\${input.invoiceId}" }${step} }`, 'output: { got: "${steps.assess.output}" }'), ['agents/lead.yaml', EXPERT('lead', `mode: act\ntools: []\nteam: { helpers: [${HELPER}]${more} }\n${EXPERT_INPUT}\noutput: { type: object, properties: { text: { type: string } }, required: [text] }`)])
export const CUSTOMER = { customerId: 'C-1' }
export const ask = { calls: [{ name: 'expert', input: CUSTOMER }] }
export const note = { calls: [{ name: 'get-customer', input: CUSTOMER }, { name: 'write-note', input: { ...CUSTOMER, note: 'seen' } }] }
type Said = ConstructorParameters<typeof ScriptedModel>[0] extends infer S ? Extract<S, (...all: never[]) => unknown> : never
/** `lead` and `expert` say their answers one after the other, over all their steps. */
export function saying(scripts: Record<'lead' | 'expert', unknown[]>, options?: ScriptedModelOptions): ScriptedModel {
  const at = { lead: 0, expert: 0 }
  return new ScriptedModel(((request: ModelRequest) => {
    const who = request.instructions.includes('Work as expert.') ? 'expert' : 'lead'
    const next = scripts[who][at[who]++]
    if (next === undefined) throw new Error(`Nobody wrote answer ${at[who]} of ${who}`)
    return typeof next === 'string' || 'calls' in (next as object) || 'fails' in (next as object) ? next : JSON.stringify(next)
  }) as Said, options)
}
