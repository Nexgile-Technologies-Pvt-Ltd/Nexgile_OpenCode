/** What a step `workbench` gives to the steps after it: `${steps.repair.output.result.table}`, `${steps.repair.output.files}`. */
import type { Agent } from '../schema/agents.ts'
import type { ObjectData } from '../schema/data.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'

export const outputOfWorkbench = (agent: Pick<Agent, 'output'>): ObjectData => ({
  type: 'object',
  properties: {
    result: agent.output,
    files: { type: 'array', items: { type: 'string', format: 'file' }, maxItems: PACKAGE_LIMITS.filesOfWorkbench, description: 'The files that the agent has handed out, the first one first.' },
  },
  required: ['result', 'files'],
})
