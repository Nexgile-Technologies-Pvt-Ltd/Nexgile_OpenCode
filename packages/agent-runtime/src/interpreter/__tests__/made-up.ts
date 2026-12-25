/** A package to run: the entries of the example "refund", some more, and the workflows of a test. */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { AgentStepRequest } from '../../agent-step/index.ts'
import type { JsonObject } from '../../contracts/index.ts'
import type { AgentRequests } from '../index.ts'

const EXAMPLE = resolve(import.meta.dir, '../../../../agent-spec/fixtures/v1/refund')
const filesOf = (folder: string): Array<[string, Uint8Array]> =>
  readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .map(path => join(folder, path))
    .filter(path => statSync(path).isFile())
    .map(path => [relative(folder, path).replaceAll('\\', '/'), readFileSync(path)])

const APPROVED = `state: approved
source: { kind: document, ref: made-up.pdf }
owner: role:finance-head
valid: { from: 2027-01-01, until: null }
`

/** Beside those of the example. */
const MORE: Record<string, string> = {
  'ontology/reads/find-invoices.yaml': `id: find-invoices
title: Find invoices
connection: ledgerly
call: { method: GET, path: /invoices }
input: { type: object, properties: { customerId: { type: string } } }
output:
  type: object
  properties:
    invoices: { type: array, maxItems: 100000, items: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] } }
  required: [invoices]
${APPROVED}`,
  'ontology/rules/goodwill.yaml': `id: goodwill
title: Whether the shop pays out of goodwill
description: Finance decides whether this customer gets the money all the same.
input: { type: object, properties: { invoiceId: { type: string } }, required: [invoiceId] }
output: { type: object, properties: { allowed: { type: boolean } }, required: [allowed] }
decided_by: role:finance-lead
${APPROVED}`,
}

/** One workflow as its file. `steps` is the YAML of the list, each step on a line of its own. */
export function workflowFile(id: string, steps: string, more = ''): [path: string, text: string] {
  return [
    `workflows/${id}.yaml`,
    `id: ${id}
title: ${id}
time_zone: Europe/Berlin
case: { key: "\${run.id}" }
triggers: []
input:
  type: object
  properties:
    invoiceId: { type: string }
    day: { type: string, format: date }
    list: { type: array, maxItems: 100000, items: { type: string } }
steps:
${steps.trim().split('\n').map(line => `  ${line}`).join('\n')}
${/^deadline:/m.test(more) ? '' : 'deadline: 30d'}
${more}
`,
  ]
}

export function packageWith(...workflows: Array<[path: string, text: string]>): AgentPackage {
  const files = new Map<string, Uint8Array>(filesOf(EXAMPLE))
  for (const [path, text] of [...Object.entries(MORE), ...workflows]) files.set(path, new TextEncoder().encode(text))
  const result = readPackage(files)
  if (!result.ok) throw new Error(result.problems.map(({ file, line, message }) => `${file}:${line} ${message}`).join('\n'))
  return result.package.model
}

/** A workflow with the id `flow`, alone in its package. */
export const flow = (steps: string, more?: string): AgentPackage => packageWith(workflowFile('flow', steps, more))

/** The request of an agent step, without the words that the agent is told. */
export const madeUpAgents: AgentRequests = {
  requestFor({ pkg, agentId, key, scope, workflowId, forPerson, input, observationIds }): AgentStepRequest {
    const agent = pkg.agents[agentId]!
    return {
      key, scope, workflowId, forPerson, input, observationIds, knowledge: [], documents: [],
      agent: {
        id: agentId, role: agent.role, instructions: agent.instructions, model: 'main', outputSchema: agent.output as unknown as JsonObject, maxOutputTokens: 1_000,
        tools: agent.tools.map(ref => ({ ref: { kind: 'read', id: ref.split(':')[1]! }, description: ref, input: pkg.reads[ref.split(':')[1]!]!.input as unknown as JsonObject })),
        limits: { costUsd: '1.00', tokens: null, modelCalls: 8, toolCalls: 5, activeMs: 300_000 },
      },
    }
  },
}
