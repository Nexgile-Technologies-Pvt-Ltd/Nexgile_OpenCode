/**
 * The call counter of development and test builds (WEB-02, `../call-counter.ts`): the settings
 * walk asks it which calls still wait; a production build never has it (`build/guards.ts`).
 */
import { describe, expect, test } from 'bun:test'
import { PENDING_CALLS_GLOBAL_TEXT } from '../../../build/guards'
import { installCallCounter, PENDING_CALLS_GLOBAL, type PendingCall } from '../call-counter'

function client() {
  const resolvers = new Map<string, Array<{ resolve: (value: unknown) => void; reject: (error: unknown) => void }>>()
  return {
    resolvers,
    invoke: (channel: string, ..._args: unknown[]) => new Promise((resolve, reject) => {
      if (!resolvers.has(channel)) resolvers.set(channel, [])
      resolvers.get(channel)!.push({ resolve, reject })
    }),
    on: () => () => {},
    handleCapability: () => {},
  }
}

describe('installCallCounter', () => {
  test('counts each call until it settles, either way, and names its channel and age', async () => {
    let now = 1_000
    const target: { [PENDING_CALLS_GLOBAL]?: () => PendingCall[] } = {}
    const rpc = client()
    const counted = installCallCounter(rpc, { enabled: true, target, now: () => now })
    const a = counted.invoke('sessions:get')
    const b = counted.invoke('workspaces:get')
    now = 1_250
    expect(target[PENDING_CALLS_GLOBAL]!()).toEqual([{ channel: 'sessions:get', ageMs: 250 }, { channel: 'workspaces:get', ageMs: 250 }])
    rpc.resolvers.get('sessions:get')![0]!.resolve('ok')
    rpc.resolvers.get('workspaces:get')![0]!.reject(new Error('no'))
    expect(await a).toBe('ok')
    await expect(b).rejects.toThrow('no')
    expect(target[PENDING_CALLS_GLOBAL]!()).toEqual([])
  })

  test('a call that throws at once is not left counted', () => {
    const target: { [PENDING_CALLS_GLOBAL]?: () => PendingCall[] } = {}
    const counted = installCallCounter({ invoke: (_channel: string, ..._args: unknown[]): Promise<unknown> => { throw new Error('sync') }, on: () => () => {}, handleCapability: () => {} }, { enabled: true, target })
    expect(() => counted.invoke('x')).toThrow('sync')
    expect(target[PENDING_CALLS_GLOBAL]!()).toEqual([])
  })

  test('off: the same client, and no global', () => {
    const target: Record<string, unknown> = {}
    const rpc = client()
    expect(installCallCounter(rpc, { enabled: false, target })).toBe(rpc)
    expect(target).toEqual({})
  })

  test('the build guard looks for the same name', () => {
    expect(PENDING_CALLS_GLOBAL_TEXT).toBe(PENDING_CALLS_GLOBAL)
  })
})
