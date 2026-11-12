import { describe, expect, it } from 'bun:test'
import { endSessionsForQuit } from './session-end'

describe('SessionEnd hooks when the app quits', () => {
  it('asks every chat with a live agent, side by side, with reason app_quit and the budget', async () => {
    const calls: Array<{ reason: string; budget: number; at: number }> = []
    const agent = (ms: number) => ({
      endSessionHooks: async (reason: 'other' | 'app_quit', budget: number) => {
        calls.push({ reason, budget, at: Date.now() })
        await new Promise(r => setTimeout(r, ms))
      },
    })
    const start = Date.now()
    const count = await endSessionsForQuit([agent(300), null, undefined, {}, agent(300)], 2_000)
    expect(count).toBe(2)
    expect(calls).toEqual([
      { reason: 'app_quit', budget: 2_000, at: expect.any(Number) },
      { reason: 'app_quit', budget: 2_000, at: expect.any(Number) },
    ])
    // Side by side: two 300 ms runs take about 300 ms, not 600
    expect(Date.now() - start).toBeLessThan(550)
  })

  it('never waits much past the budget, even for a run that never settles', async () => {
    const start = Date.now()
    await endSessionsForQuit([{ endSessionHooks: () => new Promise<void>(() => {}) }], 200)
    const took = Date.now() - start
    expect(took).toBeGreaterThanOrEqual(200)
    expect(took).toBeLessThan(1_200)
  })

  it('a failing run does not stop the others or the quit', async () => {
    let ran = false
    const count = await endSessionsForQuit([
      { endSessionHooks: async () => { throw new Error('boom') } },
      { endSessionHooks: async () => { ran = true } },
    ], 1_000)
    expect(count).toBe(2)
    expect(ran).toBe(true)
  })

  it('resolves at once with no open chats', async () => {
    const start = Date.now()
    expect(await endSessionsForQuit([], 5_000)).toBe(0)
    expect(Date.now() - start).toBeLessThan(50)
  })
})
