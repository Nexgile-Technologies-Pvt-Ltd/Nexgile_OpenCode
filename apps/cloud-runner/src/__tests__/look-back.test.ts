/** WIS-6: when chats can be looked back at in this runner, and what the platform hears of what people decide. */
import { afterEach, describe, expect, it } from 'bun:test'
import { RUNNER_EVENT_TYPES, RUNNER_ROLLOUT_FLAGS } from '@nexgile/platform-client/internal'
import { ENVIRONMENTS_FEATURE, resetDisabledFeatures, setEnabledFeatures } from '../disabled-features.ts'
import type { RunnerEventEntry } from '../events-outbox.ts'
import { LOOK_BACK_CHANGED_EVENT, LOOK_BACK_FEATURE, lookBackHost } from '../look-back.ts'

afterEach(resetDisabledFeatures)

const make = (options: Partial<Parameters<typeof lookBackHost>[0]> = {}) => {
  const sent: RunnerEventEntry[] = []
  return { sent, hook: lookBackHost({ workspaceId: 'ws-1', emit: events => void sent.push(...events), may: () => true, isAllowed: () => true, services: () => null, now: () => Date.parse('2026-12-31T12:00:00.000Z'), ...options }) }
}

describe('the look back at chats', () => {
  it('is there only when the platform says so and the organisation did not switch it off', () => {
    let isAllowed = true
    const { hook } = make({ isAllowed: () => isAllowed })
    for (const flag of [LOOK_BACK_FEATURE, ENVIRONMENTS_FEATURE]) expect(RUNNER_ROLLOUT_FLAGS).toContain(flag as never)
    expect([hook.isOn(), hook.hasEnvironments!()]).toEqual([false, false])
    setEnabledFeatures([LOOK_BACK_FEATURE, ENVIRONMENTS_FEATURE])
    expect([hook.isOn(), hook.hasEnvironments!()]).toEqual([true, true])
    isAllowed = false
    expect(hook.isOn()).toBe(false)
    isAllowed = true
    setEnabledFeatures([])
    expect(hook.isOn()).toBe(false)
  })

  it('knows the databases of the workspace only where the organisation has them', () => {
    expect(make().hook.services!()).toBeUndefined()
    const host = (isOffered: boolean) => ({ state: () => ({ isOffered, services: [] }), set: () => {} }) as never
    expect(make({ services: () => host(false) }).hook.services!()).toBeUndefined()
    expect(make({ services: () => host(true) }).hook.services!()!.isOn('postgres')).toBe(false)
  })

  it('what a person decided goes to the platform in their name, the same act as the same event, without a word of the proposal', () => {
    const { hook, sent } = make()
    const act = { key: 'd1:taken', change: 'taken', target: 'workstream', sessionId: 'chat-1' } as const
    hook.acted!({ ...act, by: '01a2273d-97a2-7000-9e62-918f72541c99', text: 'secret' } as never)
    hook.acted!(act)
    hook.acted!({ key: 'ws:1', change: 'on_for_all' })
    make({ workspaceId: 'ws-2', emit: events => void sent.push(...events) }).hook.acted!(act)
    // What the platform would refuse is not sent
    hook.acted!({ ...act, change: 'merged' as never })
    expect(sent.map(({ userId, data }) => [userId, data])).toEqual([
      ['01a2273d-97a2-7000-9e62-918f72541c99', { change: 'taken', target: 'workstream', sessionId: 'chat-1' }],
      [undefined, { change: 'taken', target: 'workstream', sessionId: 'chat-1' }],
      [undefined, { change: 'on_for_all' }],
      [undefined, { change: 'taken', target: 'workstream', sessionId: 'chat-1' }],
    ])
    expect(sent[0]!.id).toBe(sent[1]!.id)
    expect(new Set(sent.map(({ id }) => id)).size).toBe(3)
    for (const event of sent) {
      expect(event.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
      RUNNER_EVENT_TYPES[LOOK_BACK_CHANGED_EVENT].parse(event.data)
    }
  })
})
