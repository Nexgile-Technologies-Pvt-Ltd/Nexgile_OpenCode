import { describe, expect, it } from 'bun:test'
import type { SessionCompletionEvent } from '../../sessions/SessionManager'
import { GO_ON_AT_MOST, GO_ON_MESSAGE, TurnEndedAtBudget, waitForTurnReply } from './tasks'

// Found 2026-10-11: a fixed 180 s limit failed authoring turns that were slow but still writing.
// A turn now fails only when it stops making progress, or runs past a generous cap.
function fakeSessions() {
  const completion = new Set<(evt: SessionCompletionEvent) => void>()
  const activity = new Set<(event?: { type: string; error?: { code: string } }) => void>()
  const sent: Array<{ message: string; options: unknown }> = []
  return {
    sent,
    sessions: {
      sendMessage: async (_sessionId: string, message: string, _files?: unknown, _stored?: unknown, options?: unknown) => { sent.push({ message, options }) },
      onSessionComplete: (listener: (evt: SessionCompletionEvent) => void) => { completion.add(listener); return () => { completion.delete(listener) } },
      onSessionActivity: (_sessionId: string, listener: (event?: { type: string; error?: { code: string } }) => void) => { activity.add(listener); return () => { activity.delete(listener) } },
    },
    complete: (evt: Partial<SessionCompletionEvent>) => { for (const l of [...completion]) l({ sessionId: 's', workspaceId: 'w', reason: 'complete', ...evt }) },
    act: () => { for (const l of [...activity]) l() },
    cutOff: () => { for (const l of [...activity]) l({ type: 'typed_error', error: { code: 'output_limit' } }) },
    listeners: () => completion.size + activity.size,
  }
}
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

describe('waitForTurnReply', () => {
  it('keeps waiting while the turn shows activity, and resolves with its reply', async () => {
    const fake = fakeSessions()
    // 600 ms in all, never 400 ms idle. With 40 ms and an act every 20 ms, one 20 ms sleep on the shared macOS
    // runner once took over 40 ms (DSK-12, Tests run 48977818912)
    const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 400, maxMs: 5_000 })
    for (let i = 0; i < 6; i++) { await sleep(100); fake.act() }
    fake.complete({ finalText: 'id: demo' })
    expect(await reply).toBe('id: demo')
    expect(fake.listeners()).toBe(0)
  })

  it('fails a turn that stops making progress', async () => {
    const fake = fakeSessions()
    const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 30, maxMs: 1_000 })
    await expect(reply).rejects.toThrow('stalled')
    expect(fake.listeners()).toBe(0)
  })

  it('fails a working turn at the cap', async () => {
    const fake = fakeSessions()
    const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 400, maxMs: 800 })
    const ticker = setInterval(fake.act, 50)
    try {
      await expect(reply).rejects.toThrow('timed out')
    } finally {
      clearInterval(ticker)
    }
  })

  it('waits on for a turn that got more time meanwhile, and fails it once that is over too', async () => {
    const until = Date.now() + 700
    const leftMs = () => until - Date.now()
    const fake = fakeSessions()
    const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 200, maxMs: 200, leftMs })
    await sleep(450)
    fake.complete({ finalText: 'the first area' })
    expect(await reply).toBe('the first area')

    const slow = fakeSessions()
    await expect(waitForTurnReply(slow.sessions, 's', () => {}, { idleMs: 200, maxMs: 200, leftMs })).rejects.toThrow(/stalled|timed out/)
    expect(Date.now()).toBeGreaterThanOrEqual(until - 5)
    expect(slow.listeners()).toBe(0)
  })

  it('waits for as long as the turn asks the person something, and gives it all its time after the answer', async () => {
    const fake = fakeSessions()
    let asks = false
    const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 150, maxMs: 300, asksPerson: () => asks })
    asks = true
    fake.act()
    await sleep(700)
    asks = false
    fake.act()
    // Past the first cap and past a cap that would have been set while it asked
    await sleep(100)
    fake.act()
    await sleep(100)
    fake.complete({ finalText: '{"done":["3"]}' })
    expect(await reply).toBe('{"done":["3"]}')
    expect(fake.listeners()).toBe(0)

    // Answered and then silent: that is a stall again
    const silent = fakeSessions()
    asks = true
    const stalled = waitForTurnReply(silent.sessions, 's', () => {}, { idleMs: 100, maxMs: 5_000, asksPerson: () => asks })
    silent.act()
    await sleep(250)
    asks = false
    silent.act()
    await expect(stalled).rejects.toThrow('stalled')
  })

  it('fails at once on a stopped or failed turn, and on a failed send', async () => {
    const stopped = fakeSessions()
    const a = waitForTurnReply(stopped.sessions, 's', () => {}, { idleMs: 1_000 })
    stopped.complete({ reason: 'interrupted' })
    await expect(a).rejects.toThrow('stopped')

    const failed = fakeSessions()
    const b = waitForTurnReply(failed.sessions, 's', () => {}, { idleMs: 1_000 })
    failed.complete({ reason: 'error' })
    await expect(b).rejects.toThrow('failed')

    const unsent = fakeSessions()
    await expect(waitForTurnReply(unsent.sessions, 's', () => { throw new Error('no session') }, { idleMs: 1_000 })).rejects.toThrow('no session')
  })

  // Found with DIGIT-OSS (#1121): a model that thinks used up its 8,192 output tokens after 81 tool calls. The turn
  // "finished" with nothing, and the area of the long recovery run failed with "it proposed nothing".
  it('asks a turn that ended at the output limit to go on, and answers with all of its parts', async () => {
    const fake = fakeSessions()
    const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 1_000 })
    fake.cutOff()
    fake.complete({ reason: 'error' })
    await sleep(1)
    expect(fake.sent).toEqual([{ message: GO_ON_MESSAGE.nothing, options: { thinkingLevel: 'low' } }])
    fake.cutOff()
    fake.complete({ finalText: 'The first ha' })
    await sleep(1)
    expect(fake.sent.at(-1)).toEqual({ message: GO_ON_MESSAGE.cut, options: undefined })
    fake.complete({ finalText: 'lf and the second.' })
    expect(await reply).toBe('The first half and the second.')
    expect(fake.listeners()).toBe(0)
  })

  it('goes on a few times only, never after a stop, and gives what was said or says that nothing was', async () => {
    const wordy = fakeSessions()
    const some = waitForTurnReply(wordy.sessions, 's', () => {}, { idleMs: 1_000 })
    for (let i = 0; i <= GO_ON_AT_MOST; i++) { wordy.cutOff(); wordy.complete({ finalText: `${i} ` }); await sleep(1) }
    expect(await some).toBe('0 1 2 3 ')
    expect(wordy.sent.length).toBe(GO_ON_AT_MOST)

    const silent = fakeSessions()
    const none = waitForTurnReply(silent.sessions, 's', () => {}, { idleMs: 1_000, mayGoOn: () => false })
    silent.cutOff()
    silent.complete({ reason: 'error' })
    await expect(none).rejects.toThrow('output limit')
    expect(silent.sent).toEqual([])

    const stopped = fakeSessions()
    const ended = waitForTurnReply(stopped.sessions, 's', () => {}, { idleMs: 1_000 })
    stopped.cutOff()
    stopped.complete({ reason: 'interrupted' })
    await expect(ended).rejects.toThrow('stopped')
    expect(stopped.sent).toEqual([])
  })

  it('says that a budget in money ended the turn, in the words of the chat (CTL-1)', async () => {
    const budgetEnd = { scope: 'organization', work: 'all', period: 'month', amountUsd: 5, resetsAt: '2027-02-01T00:00:00.000Z', timeZone: 'UTC' } as const
    for (const evt of [{ reason: 'error', refused: true, finalText: 'It is used up.' }, { reason: 'interrupted', errorText: 'It is used up.' }] as const) {
      const fake = fakeSessions()
      const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 1_000 })
      fake.complete({ ...evt, budgetEnd })
      const error = await reply.catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TurnEndedAtBudget)
      expect((error as Error).message).toBe('It is used up.')
    }
  })

  it('ignores other sessions', async () => {
    const fake = fakeSessions()
    const reply = waitForTurnReply(fake.sessions, 's', () => {}, { idleMs: 1_000 })
    fake.complete({ sessionId: 'other', finalText: 'nope' })
    fake.complete({ finalText: 'mine' })
    expect(await reply).toBe('mine')
  })
})
