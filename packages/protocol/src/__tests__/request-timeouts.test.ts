import { describe, expect, test } from 'bun:test'
import { RPC_CHANNELS, requestTimeoutMs } from '../channels'
import { REQUEST_TIMEOUT_MS } from '../types'

const limit = (channel: string, ...args: unknown[]) => requestTimeoutMs(channel, args, REQUEST_TIMEOUT_MS)

describe('requestTimeoutMs', () => {
  test('a request that waits for a model outlasts the two minutes a model gets', () => {
    expect(limit(RPC_CHANNELS.threads.ASK_SIDE_QUESTION)).toBeGreaterThan(120_000)
    expect(limit(RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION)).toBeGreaterThan(120_000)
    // What went wrong? reads a whole thread and gets three
    expect(limit(RPC_CHANNELS.threads.RUN_INSIGHTS)).toBeGreaterThan(180_000)
    for (const type of ['editorCommand', 'continueInNewSession', 'planPreviewEdit', 'refreshTitle', 'skillProposalAction']) {
      expect([type, limit(RPC_CHANNELS.sessions.COMMAND, 's1', { type }) > 120_000]).toEqual([type, true])
    }
  })

  test('a worktree of a large repository has the time git has', () => {
    for (const channel of [
      RPC_CHANNELS.threads.RESOLVE_THREAD, RPC_CHANNELS.threads.REOPEN_THREAD, RPC_CHANNELS.threads.UPDATE_FROM_BASE,
      RPC_CHANNELS.threads.MOVE_BACK_TO_FOLDER, RPC_CHANNELS.threads.MOVE_CHAT_TO_THREAD, RPC_CHANNELS.git.CREATE_WORKTREE,
    ]) expect([channel, limit(channel) > 360_000]).toEqual([channel, true])
  })

  test('a page\'s button that runs a script waits for the minute the script gets', () => {
    expect(limit(RPC_CHANNELS.pages.EXECUTE_ACTION)).toBeGreaterThan(65_000)
  })

  test('every other request keeps the default', () => {
    expect(limit(RPC_CHANNELS.sessions.COMMAND, 's1', { type: 'rename', name: 'x' })).toBe(REQUEST_TIMEOUT_MS)
    expect(limit(RPC_CHANNELS.sessions.COMMAND)).toBe(REQUEST_TIMEOUT_MS)
    expect(limit(RPC_CHANNELS.sessions.COMMAND, 's1', null)).toBe(REQUEST_TIMEOUT_MS)
    expect(limit('no:such-channel')).toBe(REQUEST_TIMEOUT_MS)
  })
})
