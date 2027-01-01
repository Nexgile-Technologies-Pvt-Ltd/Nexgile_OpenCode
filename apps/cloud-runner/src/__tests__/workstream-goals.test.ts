/** AUT-7: when workstreams have goals that are a number in this runner, and what the platform hears of what people do with them. */
import { afterEach, describe, expect, it } from 'bun:test'
import { RUNNER_EVENT_TYPES, RUNNER_ROLLOUT_FLAGS } from '@nexgile/platform-client/internal'
import { resetDisabledFeatures, setEnabledFeatures } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { WORKSTREAM_GOAL_CHANGED_EVENT, WORKSTREAM_GOAL_FEATURE, workstreamGoals } from '../workstream-goals.ts'

afterEach(resetDisabledFeatures)

const make = () => {
  const sent: RunnerEventEntry[] = []
  return { sent, hook: workstreamGoals({ emit: events => void sent.push(...events), may: () => 'yes', now: () => Date.parse('2026-12-31T12:00:00.000Z') }) }
}

describe('goals of workstreams', () => {
  it('are there only when the platform says so, and gone when it says so no more', () => {
    const { hook } = make()
    expect(RUNNER_ROLLOUT_FLAGS).toContain(WORKSTREAM_GOAL_FEATURE)
    expect(hook.isOn()).toBe(false)
    setEnabledFeatures([WORKSTREAM_GOAL_FEATURE])
    expect(hook.isOn()).toBe(true)
    setEnabledFeatures([])
    expect(hook.isOn()).toBe(false)
  })

  it('what a person did goes to the platform in their name, without a word that they typed', () => {
    const { hook, sent } = make()
    const done = { workspaceId: 'ws', projectId: 'p1', goalId: 'g1', change: 'set', measure: 'command', target: 60, weeklyUsd: 20 } as const
    hook.acted!({ ...done, by: '01a2273d-97a2-7000-9e62-918f72541c99', title: 'secret' } as never)
    hook.acted!(done)
    // What the platform would refuse is not sent
    hook.acted!({ ...done, weeklyUsd: -1 })
    expect(sent).toEqual([
      { id: expect.any(String), type: WORKSTREAM_GOAL_CHANGED_EVENT, at: '2026-12-31T12:00:00.000Z', userId: '01a2273d-97a2-7000-9e62-918f72541c99', data: { projectId: 'p1', goalId: 'g1', change: 'set', measure: 'command', target: 60, weeklyUsd: 20 } },
      { id: expect.any(String), type: WORKSTREAM_GOAL_CHANGED_EVENT, at: '2026-12-31T12:00:00.000Z', data: { projectId: 'p1', goalId: 'g1', change: 'set', measure: 'command', target: 60, weeklyUsd: 20 } },
    ])
    for (const { data } of sent) RUNNER_EVENT_TYPES[WORKSTREAM_GOAL_CHANGED_EVENT].parse(data)
  })
})
