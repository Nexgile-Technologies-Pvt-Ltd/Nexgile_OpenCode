/** The page's notice of a full disk (RUN-09): what the runner answers, and what it pushes. */
import { describe, expect, it } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { watchDiskFull } from '../DiskFullNotice'

function runner() {
  const listeners = new Set<(status: unknown) => void>()
  let answer: (status: unknown) => void = () => {}
  return {
    invoke: async (channel: string) => {
      expect(channel).toBe(RPC_CHANNELS.cloudWorkspace.GET_STATUS)
      return new Promise<unknown>((resolve) => { answer = resolve })
    },
    on: (channel: string, listener: (status: unknown) => void) => {
      expect(channel).toBe(RPC_CHANNELS.cloudWorkspace.STATUS_CHANGED)
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    answer: async (status: unknown) => { answer(status); await Bun.sleep(0) },
    push: (status: unknown) => { for (const listener of listeners) listener(status) },
    listening: () => listeners.size,
  }
}

describe('watchDiskFull', () => {
  it('tells what the runner answers, then each change; a push about the repositories changes nothing', async () => {
    const r = runner()
    const told: boolean[] = []
    const stop = watchDiskFull(r, full => told.push(full))
    await r.answer({ repositories: [], tokenExpiresAt: null, diskFull: true })
    r.push({ repositories: [], tokenExpiresAt: null })
    r.push({ diskFull: false })
    expect(told).toEqual([true, false])
    stop()
    r.push({ diskFull: true })
    expect(told).toEqual([true, false])
    expect(r.listening()).toBe(0)
  })

  it('does not let a late answer undo a newer push', async () => {
    const r = runner()
    const told: boolean[] = []
    watchDiskFull(r, full => told.push(full))
    r.push({ diskFull: false })
    await r.answer({ repositories: [], tokenExpiresAt: null, diskFull: true })
    expect(told).toEqual([false])
  })

  it('takes a runner that says nothing about its disk as one with room', async () => {
    const r = runner()
    const told: boolean[] = []
    watchDiskFull(r, full => told.push(full))
    await r.answer({ repositories: [], tokenExpiresAt: null })
    expect(told).toEqual([false])
  })
})
