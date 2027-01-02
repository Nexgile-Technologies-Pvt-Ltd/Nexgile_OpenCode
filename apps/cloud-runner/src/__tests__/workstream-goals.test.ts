/** AUT-7: when workstreams have goals that are a number in this runner, and what the platform hears of what people do with them. */
import { afterEach, describe, expect, it } from 'bun:test'
import { RUNNER_EVENT_TYPES, RUNNER_ROLLOUT_FLAGS } from '@nexgile/platform-client/internal'
import { resetDisabledFeatures, setEnabledFeatures } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { WORKSTREAM_GOAL_CHANGED_EVENT, WORKSTREAM_GOAL_FEATURE, WORKSTREAM_GOAL_NUMBER_EVENT, workstreamGoals } from '../workstream-goals.ts'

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

  it('how a goal of a number of the company map stands goes to the platform, and what it would refuse does not (#2470)', () => {
    const { hook, sent } = make()
    const now = { workstream: 'Less returns', slug: 'less-returns', way: 'over', target: 95, until: null, unit: '%', isPaused: false, numbers: [{ id: 'on-time', days: 7, isMain: true }] } as const
    const by = '01a2273d-97a2-7000-9e62-918f72541c99'
    hook.numbers!.stands({ projectId: 'p1', goalId: 'g1', version: 3, now: { ...now, numbers: [...now.numbers] }, by })
    hook.numbers!.stands({ projectId: 'p1', goalId: 'g1', version: 4, now: null })
    hook.numbers!.stands({ projectId: 'p1', goalId: 'g1', version: 5, now: { ...now, numbers: [] } })
    expect(sent.map(({ type, userId, data }) => ({ type, userId, data }))).toEqual([
      { type: WORKSTREAM_GOAL_NUMBER_EVENT, userId: by, data: { projectId: 'p1', goalId: 'g1', version: 3, now: { ...now, numbers: [...now.numbers] } } },
      { type: WORKSTREAM_GOAL_NUMBER_EVENT, userId: undefined, data: { projectId: 'p1', goalId: 'g1', version: 4, now: null } },
    ])
    for (const { data } of sent) RUNNER_EVENT_TYPES[WORKSTREAM_GOAL_NUMBER_EVENT].parse(data)
  })

  it('without a platform that asks there is no number (#2470)', async () => {
    const { hook } = make()
    expect(hook.numbers!.isOn()).toBe(false)
    expect(await hook.numbers!.find('a', '')).toBe('off')
    expect(await hook.numbers!.ask({ personId: 'a', projectId: 'p1', number: 'on-time', days: 7, timeZone: 'UTC', goal: null }, new AbortController().signal)).toBe('off')
  })
})
