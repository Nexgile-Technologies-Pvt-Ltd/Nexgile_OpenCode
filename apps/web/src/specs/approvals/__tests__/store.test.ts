import { describe, expect, test } from 'bun:test'
import type { SpecApprovals } from '@nexgile/platform-client'
import type { SpecsClient } from '../../hooks/useSpecsProject'
import { ApprovalsStore } from '../store'

const tick = (ms = 5) => new Promise<void>((done) => setTimeout(done, ms))
const answer = (specId: string) => ({ specId }) as unknown as SpecApprovals

/** A server that answers when the test says so. */
function world() {
  const calls: Array<{ answer(name: string): void; fail(error: unknown): void }> = []
  const client = { call: () => new Promise((done, fail) => calls.push({ answer: (name) => done(answer(name)), fail })) } as unknown as SpecsClient
  const store = new ApprovalsStore(client, 'org', 'spec')
  const seen: string[] = []
  store.subscribe(() => {
    const s = store.snapshot()
    seen.push(s.status === 'ready' ? (s.value as { specId: string }).specId : s.status)
  })
  return { calls, store, seen }
}

describe('the approvals of a page', () => {
  test('somebody approves and five parts of the page ask: two reads at most, and the first answer is shown at once', async () => {
    const { calls, store, seen } = world()
    calls[0]!.answer('before')
    await tick()
    for (let n = 0; n < 4; n++) void store.load(true)
    await tick()
    void store.load(true)
    await tick()
    expect(calls).toHaveLength(2)
    calls[1]!.answer('approved')
    await tick()
    expect(seen.at(-1)).toBe('approved')
    expect(calls).toHaveLength(3)
    calls[2]!.answer('approved, and read again')
    await tick()
    expect(calls).toHaveLength(3)
    expect(seen).toEqual(['loading', 'before', 'approved', 'approved, and read again'])
  })

  test('what an action answered is not replaced by a read from before it, and is by one from after it', async () => {
    const { calls, store, seen } = world()
    calls[0]!.answer('before')
    await tick()
    void store.load(true)
    await tick()
    store.replace(answer('my approval'))
    void store.load(true)
    calls[1]!.answer('older than my approval')
    await tick()
    expect(seen.at(-1)).toBe('my approval')
    calls[2]!.answer('newer')
    await tick()
    expect(seen.at(-1)).toBe('newer')
    expect(seen).not.toContain('older than my approval')
  })

  test('somebody approves while the page still reads for the first time: that answer is shown at once, and the newer one after it', async () => {
    const { calls, store, seen } = world()
    void store.load(true)
    await tick()
    expect(calls).toHaveLength(2)
    calls[0]!.answer('first')
    await tick()
    expect(seen.at(-1)).toBe('first')
    calls[1]!.answer('approved')
    await tick()
    expect(seen.at(-1)).toBe('approved')
  })

  test('a slow answer that comes after a newer one is not shown', async () => {
    const { calls, store, seen } = world()
    // the first read of the page still runs while somebody approves
    void store.load(true)
    await tick()
    calls[1]!.answer('new')
    await tick()
    calls[0]!.answer('old')
    await tick()
    expect(seen.at(-1)).toBe('new')
    expect(seen).not.toContain('old')
  })

  test('a quiet read that fails keeps what is shown, and the next one is asked all the same', async () => {
    const { calls, store, seen } = world()
    calls[0]!.answer('before')
    await tick()
    void store.load(true)
    await tick()
    void store.load(true)
    calls[1]!.fail(Object.assign(new Error('away'), { status: 503, code: 'unavailable', retryable: true }))
    await tick()
    expect(store.snapshot().status).toBe('ready')
    calls[2]!.answer('after')
    await tick()
    expect(seen.at(-1)).toBe('after')
  })
})
