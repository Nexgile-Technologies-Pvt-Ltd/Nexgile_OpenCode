/** What the agent's program begins by itself is shown in the chat, once, and never beside a turn that runs (own-turns.ts). */
import { describe, expect, it } from 'bun:test'
import { SessionManager, createManagedSession } from './SessionManager.ts'
import { goOnWithOwnTurn } from './session-manager/own-turns.ts'

const WORKSPACE = { id: 'ws-own', name: 'Own', rootPath: '/tmp/ws-own', createdAt: 1 }
const settle = () => Bun.sleep(5)

function chat({ engine = 'claude' }: { engine?: 'claude' | 'pi' } = {}) {
  const sm = new SessionManager()
  const managed = createManagedSession({ id: 'chat', name: 'chat' }, WORKSPACE as never, { messagesLoaded: true })
  let hasOwnTurn = false
  managed.agent = { isProcessing: () => false, ...(engine === 'claude' && { setOwnTurnSink: () => {}, hasOwnTurn: () => hasOwnTurn }) } as never
  sm.sessions.set('chat', managed)
  const sent: Array<{ text: string; options: Record<string, unknown> }> = []
  let ends = () => {}
  /** A turn begins with the next number, as in `sendMessage`, and runs until `ends`. */
  sm.sendMessage = (async (_id: string, text: string, _a: unknown, _b: unknown, options: Record<string, unknown>) => {
    sent.push({ text, options })
    await settle()
    managed.processingGeneration++
    managed.isProcessing = true
    await new Promise<void>(resolve => { ends = resolve })
    managed.isProcessing = false
  }) as never
  sm.sendEvent = () => {}
  const ended = (taskId: string, kind: 'shell' | 'agent' = 'shell') => {
    managed.backgroundTaskRegistry.set(taskId, { taskId, status: 'running', startTime: 1, kind, intent: taskId } as never)
    return sm.processEvent(managed, { type: 'task_completed', taskId, status: 'completed', outputFile: `/tmp/${taskId}.output` } as never)
  }
  return { sm, managed, sent, ended, ends: async () => { ends(); await settle() }, setOwnTurn: (is: boolean) => { hasOwnTurn = is } }
}

describe('a turn that the program began by itself', () => {
  it('is shown once, whoever tells of it first: the ended command, another one, or the turn itself', async () => {
    const { sm, managed, sent, ended } = chat()
    await ended('build')
    await ended('tests')
    goOnWithOwnTurn.call(sm, managed)
    await settle()
    goOnWithOwnTurn.call(sm, managed)
    expect(sent).toHaveLength(1)
    expect(sent[0]!.options).toEqual({ hidden: true, goesOnWithOwnTurn: true })
    // Where the program begins none after all, the model reads what ended
    expect(sent[0]!.text).toContain('/tmp/build.output')
    expect(sent[0]!.text).toContain('not typed by the user')
  })

  it('that began while the chat worked is shown when that turn ends', async () => {
    const { sm, managed, sent, setOwnTurn } = chat()
    managed.isProcessing = true
    goOnWithOwnTurn.call(sm, managed)
    expect(sent).toHaveLength(0)
    setOwnTurn(true)
    await sm.onProcessingStopped('chat', 'complete')
    expect(sent).toHaveLength(1)
    expect(sent[0]!.options).toEqual({ hidden: true, goesOnWithOwnTurn: true })
  })

  it('and the next one after it is shown as well', async () => {
    const { sm, managed, sent, ends } = chat()
    goOnWithOwnTurn.call(sm, managed)
    await settle()
    await ends()
    goOnWithOwnTurn.call(sm, managed)
    expect(sent).toHaveLength(2)
  })

  it('a turn without one asks for none when it ends, and a message of the person goes first', async () => {
    const { sm, managed, sent, setOwnTurn } = chat()
    await sm.onProcessingStopped('chat', 'complete')
    expect(sent).toHaveLength(0)
    setOwnTurn(true)
    managed.messageQueue.push({ message: 'and then?' } as never)
    sm.processNextQueuedMessage = () => {}
    await sm.onProcessingStopped('chat', 'complete')
    expect(sent).toHaveLength(0)
  })

  it('an engine whose program begins none is told of each command that ended', async () => {
    const { sent, ended } = chat({ engine: 'pi' })
    await ended('build')
    await ended('tests')
    expect(sent.map(({ options }) => options)).toEqual([{ hidden: true }, { hidden: true }])
  })
})
