import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listSessions, loadSession, sessionPersistenceQueue } from '@nexgile/shared/sessions'
import { SessionManager, createManagedSession } from '../SessionManager.ts'
import type { ManagedSession } from './managed-session'
import { thisProcess } from './process-mark'
import { turnNeverBegan, turnWasCutOff, UNFINISHED_TURN_NOTICE } from './unfinished-turn'

/** No process has this id (Linux's largest is 4,194,304). */
const GONE = 2 ** 30

describe('a turn cut off by a stop of the app or workspace', () => {
  let root: string
  let workspace: never

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'unfinished-turn-'))
    workspace = { id: 'ws', name: 'Workspace', rootPath: root, createdAt: Date.now() } as never
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  function open(sm: SessionManager, id: string, extra: Partial<ManagedSession> = {}): ManagedSession {
    const managed = createManagedSession({ id, name: 'Chat' }, workspace, { messagesLoaded: true })
    managed.messages = [
      { id: 'm1', role: 'user', content: 'Run the unit tests', timestamp: 1 },
      { id: 'm2', role: 'tool', content: '', timestamp: 2, toolName: 'Bash', toolUseId: 't1', toolStatus: 'executing' },
    ] as ManagedSession['messages']
    Object.assign(managed, extra)
    sm.sessions.set(id, managed)
    return managed
  }

  /** The same folder read by the process that comes after. */
  async function restart(id: string): Promise<{ sm: SessionManager; managed: ManagedSession }> {
    const sm = new SessionManager()
    sm.ingestWorkspaceSessions(workspace, listSessions(root))
    const managed = sm.sessions.get(id)!
    await sm.ensureMessagesLoaded(managed)
    return { sm, managed }
  }

  it('is marked in the file while the turn runs, and unmarked when it ends', async () => {
    const sm = new SessionManager()
    const managed = open(sm, 'chat')
    sm.setProcessing(managed, true)
    await sm.flushSession('chat')
    expect(loadSession(root, 'chat')!.turnInFlight).toEqual({ startedAt: expect.any(Number), ...thisProcess() })
    sm.setProcessing(managed, false)
    await sm.flushSession('chat')
    expect(loadSession(root, 'chat')!.turnInFlight).toBeUndefined()
    expect((await restart('chat')).managed.messages.map(m => m.role)).toEqual(['user', 'tool'])
  })

  it('says so in the chat at the next start, once, with what the agent had written so far', async () => {
    const sm = new SessionManager()
    const managed = open(sm, 'chat')
    sm.setProcessing(managed, true)
    managed.streamingText = 'The tests need Java, which I am '
    // The stop: the app ends its sessions, writes them and is gone before the turn ends
    await sm.endSessionsForQuit(10)
    await sm.flushAllSessions()
    sm.cleanup()

    const next = await restart('chat')
    expect(next.managed.messages.slice(2).map(m => [m.role, m.content])).toEqual([
      ['assistant', 'The tests need Java, which I am '],
      ['info', UNFINISHED_TURN_NOTICE],
    ])
    expect(next.managed.cutOffByStop).toBe(true)
    await next.sm.flushSession('chat')

    const later = await restart('chat')
    expect(later.managed.messages.filter(m => m.role === 'info')).toHaveLength(1)
    expect(later.managed.cutOffByStop).toBeUndefined()
  })

  it('stays marked when the stop makes the turn end with an error, but not when its answer came', async () => {
    for (const [reason, marked] of [['error', true], ['complete', false]] as const) {
      const sm = new SessionManager()
      const managed = open(sm, reason)
      sm.setProcessing(managed, true)
      await sm.endSessionsForQuit(10)
      await sm.onProcessingStopped(reason, reason)
      await sm.flushAllSessions()
      expect([reason, loadSession(root, reason)!.turnInFlight !== undefined]).toEqual([reason, marked])
    }
  })

  it('comes before messages that were waiting, which are sent next', async () => {
    const sm = new SessionManager()
    const managed = open(sm, 'chat', { turnInFlight: { startedAt: 1, pid: GONE } })
    managed.messages.push({ id: 'm3', role: 'user', content: 'And the linter', timestamp: 3, isQueued: true } as never)
    sm.persistSession(managed)
    await sm.flushSession('chat')
    const next = new SessionManager()
    next.processNextQueuedMessage = () => undefined
    next.ingestWorkspaceSessions(workspace, listSessions(root))
    await next.ensureMessagesLoaded(next.sessions.get('chat')!)
    expect(next.sessions.get('chat')!.messages.map(m => m.role)).toEqual(['user', 'tool', 'info', 'user'])
    expect(next.sessions.get('chat')!.messageQueue).toHaveLength(1)
  })

  it('says it too of a message whose turn did not begin any more, once, and the next turn still gives it to the agent', async () => {
    const sm = new SessionManager()
    const managed = open(sm, 'chat', { unheard: { ids: ['m3'], pid: GONE }, lastMessageRole: 'user' })
    managed.messages.push({ id: 'm3', role: 'user', content: 'And the linter', timestamp: 3 } as never)
    sm.persistSession(managed)
    await sm.flushSession('chat')

    const unread = new SessionManager()
    unread.ingestWorkspaceSessions(workspace, listSessions(root))
    expect(unread.chatsNow('ws').map(c => c.endedWith)).toEqual(['stop'])

    const next = await restart('chat')
    expect(next.managed.messages.slice(2).map(m => [m.role, m.content])).toEqual([['user', 'And the linter'], ['info', UNFINISHED_TURN_NOTICE]])
    expect(next.managed.unheard?.ids).toEqual(['m3'])
    expect(next.sm.chatsNow('ws').map(c => c.endedWith)).toEqual(['stop'])
    await next.sm.flushSession('chat')
    expect((await restart('chat')).managed.messages.filter(m => m.role === 'info')).toHaveLength(1)
  })

  it('a message that the agent has, or that this process gives it just now, or that waits, is none of those', () => {
    const user = (id: string, isQueued = false) => ({ id, role: 'user', content: id, timestamp: 1, isQueued })
    const chat = (extra: object) => ({ isProcessing: false, messages: [user('m1')], unheard: { ids: ['m1'], pid: GONE }, ...extra }) as never
    expect(turnNeverBegan(chat({}))).toBe(true)
    expect(turnNeverBegan(chat({ messages: [user('m1'), user('m2', true)] }))).toBe(true)
    expect(turnNeverBegan(chat({ unheard: undefined }))).toBe(false)
    expect(turnNeverBegan(chat({ unheard: { ids: ['m0'], pid: GONE } }))).toBe(false)
    expect(turnNeverBegan(chat({ unheard: { ids: ['m1'], ...thisProcess() } }))).toBe(false)
    // The person stopped it, which the chat says
    expect(turnNeverBegan(chat({ unheard: { ids: ['m1'], pid: GONE, stopped: ['m1'] } }))).toBe(false)
    expect(turnNeverBegan(chat({ isProcessing: true }))).toBe(false)
    expect(turnNeverBegan(chat({ turnInFlight: { startedAt: 1, pid: GONE } }))).toBe(false)
    expect(turnNeverBegan(chat({ messages: [user('m1'), { id: 'a1', role: 'assistant', content: 'Done', timestamp: 2 }] }))).toBe(false)
  })

  it('threads, which go on by themselves, and hidden sessions get no note', async () => {
    const sm = new SessionManager()
    for (const [id, extra] of [['thread', { modeLocked: true }], ['hidden', { hidden: true }]] as const) {
      sm.persistSession(open(sm, id, { ...extra, turnInFlight: { startedAt: 1, pid: GONE } }))
      await sm.flushSession(id)
      const { managed } = await restart(id)
      expect([id, managed.messages.length, managed.turnInFlight]).toEqual([id, 2, undefined])
    }
  })

  it('a turn that another running process works on is not cut off', () => {
    const turn = (pid: number) => ({ isProcessing: false, turnInFlight: { startedAt: 1, pid } })
    expect(turnWasCutOff(turn(4711), { runs: () => true, born: () => null })).toBe(false)
    expect(turnWasCutOff(turn(4711), { runs: () => false, born: () => null })).toBe(true)
    expect(turnWasCutOff(turn(process.pid), { runs: () => true, born: () => null })).toBe(true)
    expect(turnWasCutOff({ ...turn(process.pid), isProcessing: true })).toBe(false)
    expect(turnWasCutOff({ isProcessing: false })).toBe(false)
  })
})

afterEach(async () => { await sessionPersistenceQueue.flushAll() })
