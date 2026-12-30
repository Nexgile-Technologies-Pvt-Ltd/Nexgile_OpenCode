/** The numbers of the service and the bounds of what an organisation may set for its agents, from the configuration. */
import { describe, expect, test } from 'bun:test'
import { AGENT_LIMIT_NAMES } from '@nexgile/platform-client'
import { testConfig } from '../../config.ts'
import { agentLimitBounds, standardAgentLimits } from '../limits.ts'

describe('agentLimitBounds', () => {
  const config = testConfig()

  test('the standard always lies between the bounds', () => {
    const { min, max } = agentLimitBounds(config)
    const standard = standardAgentLimits(config)
    for (const name of AGENT_LIMIT_NAMES) expect([name, min[name] <= standard[name] && standard[name] <= max[name]]).toEqual([name, true])
  })

  test('a day of Specs and Studio is worth one piece of work at least: with less, none would ever start', () => {
    expect(agentLimitBounds(config).min.specsDayUsd).toBe(config.specsAgent.jobMaxCostUsd)
    expect(agentLimitBounds({ ...config, specsAgent: { ...config.specsAgent, chatMaxCostUsd: 3 } }).min.specsDayUsd).toBe(3)
    // or one test case, which the agent runs under the same limit
    expect(agentLimitBounds({ ...config, specsTestAgent: { ...config.specsTestAgent, executionMaxCostUsd: 4 } }).min.specsDayUsd).toBe(4)
  })

  test("a service whose own numbers are outside of the bounds keeps them settable", () => {
    const own = { ...config, specsAgent: { ...config.specsAgent, orgDailyCostUsd: 4000, jobMaxCostUsd: 5000, orgConcurrentJobs: 40 } }
    const { min, max } = agentLimitBounds(own)
    expect([min.specsDayUsd, max.specsDayUsd, max.jobsAtOnce]).toEqual([4000, 4000, 40])
  })
})
