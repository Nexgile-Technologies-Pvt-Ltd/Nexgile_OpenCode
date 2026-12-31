/** What the list of all work (CLI-8) reads of a real session manager, and when it hears that something changed. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { tmpdir } from 'node:os'
import { SessionManager } from '../../sessions/SessionManager'
import { createManagedSession, type ManagedSession } from '../../sessions/session-manager/managed-session'
import { thisProcess } from '../../sessions/session-manager/process-mark'
import { setSessionRuntimeHooks } from '../../sessions/session-manager/runtime'
import { followWork, workOfProcess } from '../of-process'

const NOW = Date.now()
let sm: SessionManager
let stops: Array<() => void> = []
beforeEach(() => {
  sm = new SessionManager()
  sm.setEventSink(() => {})
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})

function chat(id: string, more: Partial<ManagedSession> = {}, workspaceId = 'ws'): ManagedSession {
  const managed = createManagedSession({ id, name: id }, { id: workspaceId, name: workspaceId, rootPath: tmpdir(), createdAt: 1 } as never, { messagesLoaded: true, createdAt: NOW - 1_000, lastMessageAt: NOW, ...more })
  sm.sessions.set(id, managed)
  return managed
}
const message = (id: string, role: string, more: Record<string, unknown> = {}) => ({ id, role, content: `${role} ${id}`, timestamp: NOW, ...more }) as never
const now = (id: string) => sm.chatsNow('ws').find(one => one.id === id)!

describe('a chat now', () => {
  test('only those of the workspace, with a name or their first words', () => {
    chat('a')
    chat('b', { name: undefined, preview: 'Fix the export please' })
    chat('elsewhere', {}, 'other')
    expect(sm.chatsNow('ws').map(({ id, title }) => [id, title])).toEqual([['a', 'a'], ['b', 'Fix the export please']])
  })

  test('its last answer, not a step on the way to it; an error when it ended with one', () => {
    const messages = [message('1', 'user'), message('2', 'assistant', { isIntermediate: true }), message('3', 'assistant'), message('4', 'tool')]
    chat('a', { messages, lastMessageRole: 'assistant' })
    expect(now('a')).toMatchObject({ endedWith: null, last: { id: '3', text: 'assistant 3' }, isEmpty: false })
    chat('a', { messages: [...messages, message('5', 'error')], lastMessageRole: 'error' })
    expect(now('a')).toMatchObject({ endedWith: 'error', last: { id: '5', text: 'error 5' } })
    chat('a', { messagesLoaded: false, messageCount: 4, lastFinalMessageId: '3' })
    expect(now('a')).toMatchObject({ isEmpty: false, last: { id: '3', text: null } })
    chat('a', {})
    expect(now('a').isEmpty).toBe(true)
  })

  test('what it does in this moment: the step that runs, in the words of the chat; between two steps nothing', () => {
    const running = message('2', 'tool', { toolName: 'Bash', toolStatus: 'executing', toolIntent: 'Runs the tests' })
    chat('a', { isProcessing: true, messages: [message('1', 'user'), running] })
    expect(now('a')).toMatchObject({ isProcessing: true, doing: 'Runs the tests' })
    chat('a', { isProcessing: true, messages: [message('1', 'user'), message('2', 'tool', { toolName: 'Bash', toolStatus: 'completed' })] })
    expect(now('a').doing).toBeNull()
    chat('a', { isProcessing: false, messages: [running] })
    expect(now('a').doing).toBeNull()
  })

  test('cut off by a program that was killed or ended: stopped, not finished, before and after somebody opens the chat', () => {
    const gone = { startedAt: NOW - 60_000, pid: 2 ** 30 }
    chat('a', { turnInFlight: gone, lastMessageRole: 'user', messagesLoaded: false, messageCount: 1 })
    expect(now('a')).toMatchObject({ isProcessing: false, endedWith: 'stop', changedAt: NOW })
    chat('a', { cutOffByStop: true, lastMessageRole: 'assistant' })
    expect(now('a').endedWith).toBe('stop')
    // A turn that still runs, here or in another window's process
    chat('a', { turnInFlight: { startedAt: NOW, ...thisProcess() }, isProcessing: true })
    expect(now('a').endedWith).toBeNull()
    chat('a', { turnInFlight: { startedAt: NOW, pid: process.ppid } })
    expect(now('a').endedWith).toBeNull()
  })

  test('stopped, a plan, a sign-in; one that went on somewhere else until somebody writes here again', () => {
    chat('a', { lastTurnStopped: true, lastMessageRole: 'assistant' })
    expect(now('a').endedWith).toBe('stop')
    chat('a', { lastMessageRole: 'plan' })
    expect(now('a').endedWith).toBe('plan')
    chat('a', { pendingAuthRequestId: 'x' } as never)
    expect(now('a').endedWith).toBe('sign_in')
    chat('a', { moves: [{ way: 'out', at: NOW }] } as never)
    expect(now('a').hasMoved).toBe(true)
    chat('a', { moves: [{ way: 'out', at: NOW }], lastMessageAt: NOW + 1 } as never)
    expect(now('a').hasMoved).toBe(false)
  })
})

describe('of this process', () => {
  test('hears of each event of a chat but the words as they come, until it stops', () => {
    let heard = 0
    const stop = followWork(sm, () => heard++)
    stops.push(stop)
    chat('a')
    sm.sendEvent({ type: 'text_delta', sessionId: 'a', delta: 'x' } as never, 'ws')
    expect(heard).toBe(0)
    sm.sendEvent({ type: 'status', sessionId: 'a', message: 'x' } as never, 'ws')
    expect(heard).toBe(1)
    stop()
    sm.sendEvent({ type: 'status', sessionId: 'a', message: 'x' } as never, 'ws')
    expect(heard).toBe(1)
  })

  test('answers what a chat of the manager asks, and says when it is over', async () => {
    const work = workOfProcess(sm, { home: null })!
    chat('a', { isProcessing: true, messages: [message('1', 'user')] })
    sm.pendingPermissionRequests.set('r1', { sessionId: 'a', request: { requestId: 'r1', sessionId: 'a', type: 'bash', toolName: 'Bash', command: 'bun test', description: '' } } as never)
    const at = { id: 'ws', name: 'ws', root: tmpdir() }
    expect((await work.entries(at)).map(({ id, state, ask }) => [id, state, ask?.id])).toEqual([['a', 'waits', 'r1']])
    // The agent that asked is gone, so nobody can take the answer
    expect(await work.answer(at, 'chat', 'a', 'r1', { isAllowed: true })).toBe('over')
    expect(workOfProcess({} as never, { home: null })).toBeNull()
  })
})

test('the number on the icon: what waits everywhere while there is such a list, otherwise the chats with something new', () => {
  const shown: number[] = []
  setSessionRuntimeHooks({ updateBadgeCount: count => { shown.push(count) } })
  stops.push(() => setSessionRuntimeHooks({ updateBadgeCount: () => {} }))
  chat('a', { hasUnread: true })
  sm.refreshBadge()
  sm.countOnIcon(4)
  // Something new in a chat does not bring the other number back
  sm.emitUnreadSummaryChanged()
  sm.countOnIcon(0)
  sm.countOnIcon(null)
  expect(shown).toEqual([1, 4, 4, 0, 1])
})
