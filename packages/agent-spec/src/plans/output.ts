/** What a step `plan` gives to the steps after it: `${steps.offer.output.result.total}`, `${steps.offer.output.complete}`. */
import type { Agent } from '../schema/agents.ts'
import type { DataSchema, ObjectData } from '../schema/data.ts'
import { PACKAGE_LIMITS } from '../schema/limits.ts'
import { JOB_STATES, STOPS_OF_PLAN } from './plan.ts'

export function outputOfPlan(agent: Pick<Agent, 'output'>): ObjectData {
  const whole: DataSchema = { type: 'integer' }
  const words: DataSchema = { type: 'string' }
  return {
    type: 'object',
    properties: {
      result: agent.output,
      complete: { type: 'boolean', description: 'Everything in the plan was done, and nobody has said that something is missing.' },
      missing: { type: 'array', items: words },
      stopped: { type: 'string', enum: [...STOPS_OF_PLAN] },
      rounds: whole,
      jobs: {
        type: 'array',
        maxItems: PACKAGE_LIMITS.plannedJobs,
        items: { type: 'object', properties: { id: words, title: words, state: { type: 'string', enum: [...JOB_STATES] }, workers: whole }, required: ['id', 'title', 'state', 'workers'] },
      },
    },
    required: ['result', 'complete', 'missing', 'stopped', 'rounds', 'jobs'],
  }
}
