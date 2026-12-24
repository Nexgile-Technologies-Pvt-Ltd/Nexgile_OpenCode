/**
 * The thread actions that take longer than a request normally waits (30 s in the app, 60 s in the server): each channel
 * waits longer than the work behind it may take, so the person sees how it ended and not "Request timeout" while it goes on.
 */
import { describe, expect, test } from 'bun:test'
import { REQUEST_TIMEOUT_MS, RPC_CHANNELS, SLOW_CHANNEL_TIMEOUTS_MS } from '@nexgile/shared/protocol'
import { INSIGHTS_TIMEOUT_MS } from './service'
import { ADD_TIMEOUT_MS } from './worktrees'

const waits = (channel: string) => Math.max(REQUEST_TIMEOUT_MS, SLOW_CHANNEL_TIMEOUTS_MS[channel] ?? 0)

describe('the channels of slow thread actions', () => {
  test('What went wrong? waits as long as its question to the model', () => {
    expect(waits(RPC_CHANNELS.threads.RUN_INSIGHTS)).toBeGreaterThan(INSIGHTS_TIMEOUT_MS)
  })

  test('what checks out, snapshots or removes a worktree waits as long as Git may take', () => {
    const { threads } = RPC_CHANNELS
    for (const channel of [threads.MOVE_CHAT_TO_THREAD, threads.MOVE_BACK_TO_FOLDER, threads.APPLY_TO_FOLDER, threads.REWIND_THREAD, threads.UNDO_REWIND, threads.RESOLVE_THREAD, threads.REOPEN_THREAD, threads.KEEP_ATTEMPT]) {
      expect(waits(channel), channel).toBeGreaterThan(ADD_TIMEOUT_MS)
    }
  })
})
