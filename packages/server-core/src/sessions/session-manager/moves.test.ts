/** CLI-6: an agent whose chat is to go to a computer ends the step that it is in, and stops then. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createManagedSession, SessionManager } from '../SessionManager'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any

describe('a chat ends its step', () => {
  let root: string
  let sm: SessionManager
  let aborts: string[]
  let managed: Any

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'end-step-'))
    sm = new SessionManager()
    aborts = []
    ;(sm as Any).sendEvent = () => {}
    ;(sm as Any).persistSession = () => {}
    managed = createManagedSession({ id: 'a', name: 't' }, { id: 'ws', name: 'T', rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.agent = { forceAbort: (reason: string) => aborts.push(reason), stopTurn: () => false }
    managed.isProcessing = true
    ;(sm as Any).sessions.set('a', managed)
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const start = (id: string, more: Record<string, unknown> = {}) => (sm as Any).processEvent(managed, { type: 'tool_start', toolUseId: id, toolName: 'Bash', input: { command: 'x' }, ...more })
  const end = (id: string, more: Record<string, unknown> = {}) => (sm as Any).processEvent(managed, { type: 'tool_result', toolUseId: id, toolName: 'Bash', result: 'ok', isError: false, ...more })

  it('the command that runs is done first, and all that run beside it', async () => {
    await start('1')
    await start('2')
    expect(await sm.endStep('a', 'after_step')).toBe(false)
    await end('1')
    expect(aborts).toEqual([])
    await end('2')
    expect(aborts).toHaveLength(1)
    // Both results are in the chat, and it says that it was stopped
    expect(managed.messages.filter((m: Any) => m.role === 'tool').map((m: Any) => m.toolStatus)).toEqual(['completed', 'completed'])
    expect(managed.messages.at(-1).content).toBe('Response interrupted')
    managed.isProcessing = false
    expect(await sm.endStep('a', 'after_step')).toBe(true)
  })

  it('a command that an earlier Stop cut off has no end: this turn does not wait for it', async () => {
    await start('cut off')
    ;(sm as Any).setProcessing(managed, false)
    await Bun.sleep(2)
    ;(sm as Any).setProcessing(managed, true)
    await sm.endStep('a', 'after_step')
    await start('1')
    await end('1')
    expect(aborts).toHaveLength(1)
  })

  it('a step of a helper of the agent is not its own: the helper gets to its end', async () => {
    await start('task', { toolName: 'Task' })
    await sm.endStep('a', 'after_step')
    await start('inner', { parentToolUseId: 'task' })
    await end('inner', { parentToolUseId: 'task' })
    expect(aborts).toEqual([])
    await end('task', { toolName: 'Task' })
    expect(aborts).toHaveLength(1)
  })

  it('taken back, nothing stops; "now" stops at once; without the wish a step is a step', async () => {
    await start('1')
    await sm.endStep('a', 'after_step')
    await sm.endStep('a', null)
    await end('1')
    expect(aborts).toEqual([])
    await start('2')
    await sm.endStep('a', 'now')
    await sm.endStep('a', 'now')
    expect(aborts).toHaveLength(1)
  })

  it('a chat that does nothing, or that is not there, need not stop, and the next turn is not cut', async () => {
    managed.isProcessing = false
    expect(await sm.endStep('a', 'after_step')).toBe(true)
    expect(await sm.endStep('nobody', 'now')).toBe(true)
    managed.isProcessing = true
    await start('1')
    await end('1')
    expect(aborts).toEqual([])
  })
})
