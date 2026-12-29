/** What a step `computer` gives to the steps after it: `${steps.fetch.output.result.prices}`, `${steps.fetch.output.files}`. */
import type { Agent } from '../schema/agents.ts'
import type { ObjectData } from '../schema/data.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'

export const outputOfComputer = (agent: Pick<Agent, 'output'>): ObjectData => ({
  type: 'object',
  properties: {
    result: agent.output,
    files: { type: 'array', items: { type: 'string', format: 'file' }, maxItems: PACKAGE_LIMITS.filesOfComputer, description: 'The files of its folder. None without "files".' },
  },
  required: ['result', 'files'],
})
