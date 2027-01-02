/**
 * "What agents may spend" on Settings > AI: the rules of the form without React (what may be typed, the bounds, what is sent,
 * what stays after someone else saved) and the words of each refusal that names this card. The card in the browser with the
 * real API, each role, a phone and axe: apps/web/e2e/specs/agent-limits.e2e.ts.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_LIMIT_NAMES, AgentLimits } from '@nexgile/platform-client'
import { en } from '../../specs/__tests__/fixtures'
import { agentLimitProblems, agentLimitsBody, agentLimitsChanged, agentLimitsForm, LIMIT_GROUPS, LIMIT_KEYS, reloadedAgentLimits, usedOf } from '../agent-limits-model'

const limits = (own: Partial<AgentLimits['own']> = {}, o: Partial<AgentLimits> = {}): AgentLimits =>
  AgentLimits.parse({
    own: { specsDayUsd: null, recoveryDayUsd: null, requestUsd: null, runsDayUsd: null, runUsd: null, runsAtOnce: null, jobsAtOnce: null, answersPerPerson: null, ...own },
    defaults: { specsDayUsd: 25, recoveryDayUsd: 25, requestUsd: 10, runsDayUsd: 200, runUsd: 50, runsAtOnce: 20, jobsAtOnce: 3, answersPerPerson: 60 },
    min: { specsDayUsd: 1, recoveryDayUsd: 0.01, requestUsd: 0.01, runsDayUsd: 0.01, runUsd: 0.01, runsAtOnce: 1, jobsAtOnce: 1, answersPerPerson: 1 },
    max: { specsDayUsd: 1000, recoveryDayUsd: 1000, requestUsd: 200, runsDayUsd: 5000, runUsd: 500, runsAtOnce: 100, jobsAtOnce: 10, answersPerPerson: 500 },
    today: { specsDayUsd: 20, recoveryDayUsd: 0, runsDayUsd: 260, runsAtOnce: 4, jobsAtOnce: 0, runsHeld: 0, resetsAt: '2026-12-28T00:00:00.000Z' },
    withoutPrice: [],
    version: 3,
    updatedAt: null,
    ...o,
  })

describe('the form', () => {
  test('every number is on the page once, with words of its own', () => {
    expect(LIMIT_GROUPS.flatMap((group) => group.names).sort()).toEqual([...AGENT_LIMIT_NAMES].sort())
    for (const { label, hint } of Object.values(LIMIT_KEYS)) for (const key of [label, hint]) expect(en(key)).not.toBe(key)
  })

  test('an empty line keeps the standard, and is sent as null', () => {
    const stored = limits({ runsDayUsd: 500 })
    const form = agentLimitsForm(stored)
    expect(form).toMatchObject({ runsDayUsd: '500', specsDayUsd: '' })
    expect(agentLimitsChanged(form, stored)).toBe(false)
    const next = { ...form, runsDayUsd: ' ', specsDayUsd: ' 40.50 ', jobsAtOnce: '５' }
    expect(agentLimitProblems(next, stored, 'en')).toEqual({})
    expect(agentLimitsBody(next, stored.version)).toEqual({ expectedVersion: 3, own: { specsDayUsd: 40.5, recoveryDayUsd: null, requestUsd: null, runsDayUsd: null, runUsd: null, runsAtOnce: null, jobsAtOnce: 5, answersPerPerson: null } })
    expect(agentLimitsChanged({ ...form, runsDayUsd: '500.00' }, stored)).toBe(false)
  })

  test('what is no number, or out of bounds, says so in the words of its field', () => {
    const stored = limits()
    const said = (form: Partial<ReturnType<typeof agentLimitsForm>>) =>
      Object.fromEntries(Object.entries(agentLimitProblems({ ...agentLimitsForm(stored), ...form }, stored, 'en')).map(([name, problem]) => [name, en(problem.key, problem.values)]))
    expect(said({ specsDayUsd: '0.5', runsDayUsd: '5000.01', runUsd: 'a lot', runsAtOnce: '2.5', jobsAtOnce: '11', answersPerPerson: '-1' })).toEqual({
      specsDayUsd: 'At least $1.00: with less, no agent could start.',
      runsDayUsd: 'At most $5,000.00.',
      runUsd: 'Enter an amount such as 25 or 25.50.',
      runsAtOnce: 'Enter a whole number.',
      jobsAtOnce: 'At most 10.',
      answersPerPerson: 'Enter a whole number.',
    })
    // 1,000 means different things to different people and is not guessed at; 2,50 means one
    expect(said({ runUsd: '1,000', runsAtOnce: '1.000' })).toEqual({
      runUsd: '“1,000” can be read in two ways. Write 1000 or 1.',
      runsAtOnce: '“1.000” can be read in two ways. Write 1000, without a sign between the digits.',
    })
    expect(said({ specsDayUsd: '2,50', runUsd: '2,50' })).toEqual({})
    expect(agentLimitsBody({ ...agentLimitsForm(stored), runUsd: '2,50' }, stored.version).own.runUsd).toBe(2.5)
    expect(said({ specsDayUsd: '1000', runsAtOnce: '1' })).toEqual({})
  })

  test('someone else saved meanwhile: their numbers, with what this person changed on top', () => {
    const before = limits({ runsDayUsd: 500 })
    const now = limits({ runsDayUsd: 800, jobsAtOnce: 5 }, { version: 4 })
    const typed = { ...agentLimitsForm(before), specsDayUsd: '40' }
    expect(reloadedAgentLimits(typed, before, now)).toMatchObject({ runsDayUsd: '800', jobsAtOnce: '5', specsDayUsd: '40' })
    expect(reloadedAgentLimits({ ...typed, runsDayUsd: '600' }, before, now).runsDayUsd).toBe('600')
  })

  test('how much is used, against the number that holds; never more than a full bar', () => {
    expect(usedOf(limits(), 'specsDayUsd')).toEqual({ used: 20, limit: 25, percent: 80 })
    expect(usedOf(limits({ specsDayUsd: 40 }), 'specsDayUsd')).toEqual({ used: 20, limit: 40, percent: 50 })
    expect(usedOf(limits(), 'runsDayUsd')).toEqual({ used: 260, limit: 200, percent: 100 })
    expect([usedOf(limits(), 'runUsd'), usedOf(limits(), 'answersPerPerson')]).toEqual([null, null])
  })
})
