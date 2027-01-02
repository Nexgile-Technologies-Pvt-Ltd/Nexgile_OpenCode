import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listSessions, loadSession, sessionPersistenceQueue } from '@nexgile/shared/sessions'
import { SessionManager, createManagedSession } from '../SessionManager.ts'
import type { ManagedSession } from './managed-session'
import { thisProcess } from './process-mark'
import {
  turnNeverBegan, turnWasCutOff, unansweredNotice, unapprovedNotice, UNFINISHED_TURN_NOTICE, UNFINISHED_TURN_REMINDER, unfinishedTurnReminder, waitedForOf,
} from './unfinished-turn'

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
    expect(next.managed.turnCutOff).toEqual({})
    await next.sm.flushSession('chat')

    const later = await restart('chat')
    expect(later.managed.messages.filter(m => m.role === 'info')).toHaveLength(1)
    // The agent was not told yet
    expect(later.managed.turnCutOff).toEqual({})
  })

  it('repeats what the agent had asked when nobody answered before the stop, and tells the agent what an answer belongs to', async () => {
    const question = { requestId: 'q1', sessionId: 'asks', kind: 'followup' as const, question: 'Which port may I\nuse for the test server?', suggestions: [] }
    const permission = { requestId: 'p1', sessionId: 'may', toolName: 'Bash', command: 'npm publish', description: 'Publish it' }
    const sm = new SessionManager()
    for (const id of ['asks', 'may', 'works']) sm.setProcessing(open(sm, id), true)
    sm.pendingUserQuestions.set('q1', { sessionId: 'asks', request: question } as never)
    sm.pendingPermissionRequests.set('p1', { sessionId: 'may', request: permission } as never)
    const inTurn = () => Object.fromEntries(sm.chatsNow('ws').map(c => [c.id, [c.isProcessing, Object.values(c.asks).flat().filter(Boolean).length, c.waitedFor?.id ?? null]]))
    expect(inTurn()).toEqual({ asks: [true, 1, null], may: [true, 1, null], works: [true, 0, null] })
    await sm.endSessionsForQuit(10)
    await sm.flushAllSessions()
    // The last that the list of all work hears: these wait for a next message, and no longer for an answer in the middle of a turn
    expect(inTurn()).toEqual({ asks: [false, 0, 'q1'], may: [false, 0, 'p1'], works: [true, 0, null] })
    sm.cleanup()

    const unread = new SessionManager()
    unread.ingestWorkspaceSessions(workspace, listSessions(root))
    const told = new Map(unread.chatsNow('ws').map(c => [c.id, c.waitedFor]))
    expect(told.get('asks')).toEqual({ id: 'q1', kind: 'question', text: 'Which port may I use for the test server?' })
    expect(told.get('may')).toEqual({ id: 'p1', kind: 'approval', text: 'npm publish' })
    expect(told.get('works')).toBeNull()

    const notes = new Map<string, string>()
    for (const id of ['asks', 'may', 'works']) {
      const { sm: next, managed } = await restart(id)
      notes.set(id, managed.messages.at(-1)!.content)
      expect(next.chatsNow('ws').find(c => c.id === id)!.waitedFor).toEqual(told.get(id)!)
      await next.flushSession(id)
      // Also when it stops once more before somebody writes
      expect((await restart(id)).managed.turnCutOff).toEqual(told.get(id) ? { waitedFor: told.get(id)! } : {})
    }
    expect(Object.fromEntries(notes)).toEqual({ asks: unansweredNotice('Which port may I use for the test server?'), may: unapprovedNotice('npm publish'), works: UNFINISHED_TURN_NOTICE })

    expect(unfinishedTurnReminder({})).toBe(UNFINISHED_TURN_REMINDER)
    expect(unfinishedTurnReminder({ waitedFor: told.get('asks')! })).toContain('"Which port may I use for the test server?"')
    expect(unfinishedTurnReminder({ waitedFor: told.get('may')! })).toContain('neither given nor refused')
  })

  it('is one line of at most 300 characters, in which a secret is masked', async () => {
    expect(waitedForOf({})).toBeUndefined()
    expect(waitedForOf({ pendingElicitations: [{ requestId: 'f1', message: 'x'.repeat(400) } as never] })?.text).toHaveLength(300)
    const secret = `ghp_${'a1B2'.repeat(9)}`
    expect(waitedForOf({ pendingPermissions: [{ requestId: 'p', command: `curl -H "Authorization: Bearer ${secret}" https://x.test` } as never] })?.text).not.toContain(secret)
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
