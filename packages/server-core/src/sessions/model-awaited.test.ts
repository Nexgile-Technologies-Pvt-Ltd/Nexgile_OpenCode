/**
 * #2305: from a message's arrival until the model has it, long work of the app rests (`utils/give-way.ts`): the index of a large repository's code would take half of a
 * small workspace's processor away from the start of the agent.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { forgetWhoWaits, giveWay } from '@nexgile/shared/utils/give-way'
import { createManagedSession, SessionManager } from './SessionManager.ts'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'model-awaited-'))
  forgetWhoWaits()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

function gate() {
  let open = () => {}
  return { passed: new Promise<void>(resolve => { open = resolve }), open: () => open() }
}

/** A chat whose agent starts when `start` opens, has the message then, and answers when `answer` opens. */
function chatOf(start: ReturnType<typeof gate>, answer: ReturnType<typeof gate>) {
  const sm = new SessionManager()
  sm.setEventSink(() => {})
  const chat = async function* (_message: string, _files: unknown, options?: { onPromptHeard?: () => void }) {
    options?.onPromptHeard?.()
    await answer.passed
    yield { type: 'text_complete', text: 'Done.' }
    yield { type: 'complete' }
  }
  Object.assign(sm, {
    getOrCreateAgent: async (managed: { agent: unknown }) => {
      await start.passed
      return (managed.agent = { getModel: () => 'claude-sonnet-4-6', setAllSources: () => {}, getSessionId: () => 'sdk', dispose: () => {}, chat })
    },
    startPreTurnDecisions: async () => ({ thinkingOverride: null, suggestionHint: null }),
  })
  const managed = createManagedSession({ id: 'chat', name: 'Chat' }, { id: 'ws', name: 'Workspace', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
  sm.sessions.set('chat', managed)
  return { sm, managed }
}

/** Writes what is still to be written before the folder goes. */
async function end(sm: SessionManager): Promise<void> {
  await Bun.sleep(50)
  await sm.flushSession('chat')
  sm.cleanup()
}

/** A piece of long work that asks whether it may go on; `went` once it did. */
function work() {
  const state = { went: false }
  return Object.assign(state, { done: giveWay().then(() => { state.went = true }) })
}

describe('long work while somebody waits for the model', () => {
  it('rests from the message until the model has it, and goes on while the model thinks', async () => {
    const [start, answer] = [gate(), gate()]
    const { sm, managed } = chatOf(start, answer)
    const turn = sm.sendMessage('chat', 'Hello')
    const piece = work()
    await Bun.sleep(150)
    expect(piece.went).toBe(false)
    start.open()
    await piece.done
    expect(managed.isProcessing).toBe(true)
    answer.open()
    await turn
    expect(managed.modelAwaited).toBeUndefined()
    await end(sm)
  })

  it('goes on when the agent could not start', async () => {
    const { sm, managed } = chatOf(gate(), gate())
    Object.assign(sm, { getOrCreateAgent: async () => { await Bun.sleep(100); throw new Error('no program') } })
    const turn = sm.sendMessage('chat', 'Hello')
    const piece = work()
    await turn
    await piece.done
    expect(managed.isProcessing).toBe(false)
    expect(managed.modelAwaited).toBeUndefined()
    await end(sm)
  })

  it('is not held by a message that waits in the queue of a chat at work', async () => {
    const [start, answer] = [gate(), gate()]
    const { sm, managed } = chatOf(start, answer)
    const turn = sm.sendMessage('chat', 'Hello')
    start.open()
    await work().done
    await sm.sendMessage('chat', 'And this, later', undefined, undefined, { queueMode: 'queue' } as never)
    await Bun.sleep(300)
    const from = performance.now()
    await giveWay()
    expect(performance.now() - from).toBeLessThan(100)
    answer.open()
    await turn
    // the message from the queue has its own turn now, and the work rests no longer than that one's start
    await work().done
    await Bun.sleep(100)
    expect([managed.isProcessing, managed.messages.filter(one => one.role === 'user').length]).toEqual([false, 2])
    await end(sm)
  })
})
