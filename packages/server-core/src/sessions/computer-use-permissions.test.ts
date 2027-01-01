/**
 * Computer use per-app prompts (issue #73, CW-49): the session layer shows them as permission
 * requests and routes the user's Allow / Always Allow / Deny back to the waiting tool call.
 */
import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { tmpdir } from 'os'
import { setThreadApprovals } from '@nexgile/shared/agent'
import { getSessionScopedToolCallbacks, unregisterSessionScopedToolCallbacks } from '@nexgile/shared/agent'
import { isComputerUseAllowedForSession, setComputerUsePlace, type ComputerUseHost } from '@nexgile/shared/computer-use'
import {
  claimComputer,
  computerUseCommandRefusal,
  disposeComputerUse,
  registerComputerUseFns,
  setComputerUseForChat,
  denyPendingComputerUsePrompts,
  pendingComputerUseAsks,
  requestComputerUsePermission,
  resolveComputerUsePermission,
  tryOutScreen,
  type ComputerUseClaim,
  type PendingComputerUsePrompt,
} from './session-manager/computer-use'
import { SessionManager } from './SessionManager'
import type { ManagedSession } from './session-manager/managed-session'

function fakeManager() {
  const events: Array<{ event: any; workspaceId?: string }> = []
  const activity: string[] = []
  const self = {
    pendingComputerUsePrompts: new Map<string, PendingComputerUsePrompt>(),
    computerUseClaim: null as ComputerUseClaim | null,
    screenTries: new Map<string, ReadonlySet<string>>(),
    sessions: new Map<string, { isProcessing: boolean }>(),
    sendEvent: (event: unknown, workspaceId?: string) => { events.push({ event, workspaceId }) },
    notifySessionActivity: (sessionId: string) => { activity.push(sessionId) },
  }
  return { self: self as unknown as SessionManager, raw: self, events, activity, pending: self.pendingComputerUsePrompts }
}

const managed = { id: 's1', workspace: { id: 'w1' } } as unknown as ManagedSession

describe('computer use permission prompts', () => {
  it('emits a computer_use permission request and resolves with the answer', async () => {
    const { self, events } = fakeManager()
    const answer = requestComputerUsePermission.call(self, managed, { app: 'TextEdit', action: 'take a screenshot', windowTitle: 'Notes' })
    expect(events).toHaveLength(1)
    const { event, workspaceId } = events[0]!
    expect(workspaceId).toBe('w1')
    expect(event.type).toBe('permission_request')
    expect(event.request).toMatchObject({ toolName: 'computer_use', type: 'computer_use', appName: 'TextEdit', canRemember: true, sessionId: 's1' })
    expect(event.request.description).toContain('TextEdit')
    expect(event.request.requestId.startsWith('cu-perm-')).toBe(true)

    expect(resolveComputerUsePermission.call(self, event.request.requestId, true, true)).toBe(true)
    expect(await answer).toBe('always')
  })

  it('maps Allow to once and Deny to deny', async () => {
    const { self, events } = fakeManager()
    const once = requestComputerUsePermission.call(self, managed, { app: 'A', action: 'click' })
    const deny = requestComputerUsePermission.call(self, managed, { app: 'B', action: 'click' })
    resolveComputerUsePermission.call(self, events[0]!.event.request.requestId, true, false)
    resolveComputerUsePermission.call(self, events[1]!.event.request.requestId, false, false)
    expect(await once).toBe('once')
    expect(await deny).toBe('deny')
  })

  it('leaves other permission requests to the agent', () => {
    const { self } = fakeManager()
    expect(resolveComputerUsePermission.call(self, 'pi-perm-123', true, false)).toBe(false)
  })

  it('closes open prompts when the session stops, as dismissed, not as the user saying no (issue 8)', async () => {
    const { self, pending } = fakeManager()
    const answer = requestComputerUsePermission.call(self, managed, { app: 'A', action: 'click' })
    const other = { id: 's2', workspace: { id: 'w1' } } as unknown as ManagedSession
    requestComputerUsePermission.call(self, other, { app: 'A', action: 'click' })
    denyPendingComputerUsePrompts.call(self, 's1')
    expect(await answer).toBe('dismissed')
    expect(pending.size).toBe(1)
  })

  it('a prompt nobody answers in 10 minutes is dismissed, not denied (issue 8)', async () => {
    setSystemTime(new Date('2026-11-12T12:00:00Z'))
    const { self } = fakeManager()
    const real = globalThis.setTimeout
    let fire: (() => void) | null = null
    globalThis.setTimeout = ((fn: () => void, ms: number) => { if (ms === 10 * 60_000) fire = fn; return real(() => {}, 0) }) as typeof setTimeout
    try {
      const answer = requestComputerUsePermission.call(self, managed, { app: 'A', action: 'click' })
      expect(fire).not.toBeNull()
      fire!()
      expect(await answer).toBe('dismissed')
    } finally {
      globalThis.setTimeout = real
      setSystemTime()
    }
  })

  it('the entire screen can never be remembered', async () => {
    const { self, events } = fakeManager()
    const answer = requestComputerUsePermission.call(self, managed, { app: 'Entire screen', action: 'see the entire screen' })
    expect(events[0]!.event.request.canRemember).toBe(false)
    expect(events[0]!.event.request.description).toContain('once for this session')
    // Even an "Always Allow" sent anyway only allows it for this session.
    resolveComputerUsePermission.call(self, events[0]!.event.request.requestId, true, true)
    expect(await answer).toBe('once')
  })

  it('threads see the prompt as an ask, and every window drops the card once answered (CU-04)', async () => {
    const { self, events, activity } = fakeManager()
    const answer = requestComputerUsePermission.call(self, managed, { app: 'XClock', action: 'take a screenshot', windowTitle: 'xclock' })
    expect(activity).toEqual(['s1'])
    const asks = pendingComputerUseAsks.call(self, 's1')
    expect(asks).toHaveLength(1)
    expect(asks[0]).toMatchObject({ type: 'computer_use', toolName: 'computer_use' })
    expect(asks[0]!.description).toContain('XClock')
    expect(pendingComputerUseAsks.call(self, 's2')).toEqual([])

    const requestId = events[0]!.event.request.requestId
    resolveComputerUsePermission.call(self, requestId, true, false)
    expect(await answer).toBe('once')
    expect(events[1]!.event).toEqual({ type: 'permission_answered', sessionId: 's1', requestId })
    expect(activity).toEqual(['s1', 's1'])
    expect(pendingComputerUseAsks.call(self, 's1')).toEqual([])
  })

  it('a stopped session drops its prompt cards too', async () => {
    const { self, events } = fakeManager()
    void requestComputerUsePermission.call(self, managed, { app: 'A', action: 'click' })
    const requestId = events[0]!.event.request.requestId
    denyPendingComputerUsePrompts.call(self, 's1')
    expect(events[1]!.event).toEqual({ type: 'permission_answered', sessionId: 's1', requestId })
  })

  it('a thread in auto mode is refused at once, without a prompt nobody would see', async () => {
    const { self, events } = fakeManager()
    const auto = { id: 'thread-s', workspace: { id: 'w1' }, permissionMode: 'guarded' } as unknown as ManagedSession
    setThreadApprovals('thread-s', { autoMode: true } as never)
    try {
      const refused = await requestComputerUsePermission.call(self, auto, { app: 'XClock', action: 'click' }).then(() => null, (error: Error) => error.message)
      expect(refused).toMatch(/Auto mode refused this.*Always allowed apps/s)
      expect(refused).not.toContain('..')
      expect(events).toEqual([])
    } finally {
      setThreadApprovals('thread-s', undefined)
    }
  })

  it('one session uses the computer at a time', () => {
    const { self, raw } = fakeManager()
    raw.sessions.set('s1', { isProcessing: true })
    raw.sessions.set('s2', { isProcessing: true })
    claimComputer.call(self, 's1')
    claimComputer.call(self, 's1')
    expect(() => claimComputer.call(self, 's2')).toThrow(/Another chat is using the computer/)
    // Free again once the first session's turn ended, or after two idle minutes.
    raw.sessions.get('s1')!.isProcessing = false
    claimComputer.call(self, 's2')
    expect(raw.computerUseClaim?.sessionId).toBe('s2')
    raw.sessions.get('s2')!.isProcessing = true
    raw.computerUseClaim = { sessionId: 's2', at: Date.now() - 3 * 60_000 }
    claimComputer.call(self, 's1')
    expect(raw.computerUseClaim?.sessionId).toBe('s1')
  })

  it('a session waiting on its prompt keeps the computer however long the person takes (issue 9)', () => {
    const { self, raw } = fakeManager()
    raw.sessions.set('s1', { isProcessing: true })
    raw.sessions.set('s2', { isProcessing: true })
    claimComputer.call(self, 's1')
    requestComputerUsePermission.call(self, managed, { app: 'A', action: 'click' })
    raw.computerUseClaim = { sessionId: 's1', at: Date.now() - 5 * 60_000 }
    expect(() => claimComputer.call(self, 's2')).toThrow(/Another chat is using the computer/)
    // Answered: the usual two minutes apply again
    denyPendingComputerUsePrompts.call(self, 's1')
    claimComputer.call(self, 's2')
    expect(raw.computerUseClaim?.sessionId).toBe('s2')
  })
})

describe('/computer-use in a chat', () => {
  const chat = (modeSlug: string, id = 'cu-cmd-1') => ({ id, modeSlug, workspace: { id: 'w1', rootPath: tmpdir() } }) as unknown as ManagedSession
  const manager = (status: { supported: boolean; reason: string | null }) => {
    const persisted: string[] = []
    const self = {
      getComputerUseStatus: async () => status,
      persistSession: (m: ManagedSession) => { persisted.push(m.id) },
    }
    return { self: self as unknown as SessionManager, persisted }
  }

  it('turns computer use on for that chat only, stored on the session, and off again', async () => {
    const { self, persisted } = manager({ supported: true, reason: null })
    const managed = chat('code')
    await setComputerUseForChat.call(self, managed, true)
    expect(managed.computerUseAllowed).toBe(true)
    expect(isComputerUseAllowedForSession('cu-cmd-1')).toBe(true)
    expect(isComputerUseAllowedForSession('cu-cmd-other')).toBe(false)
    expect(persisted).toEqual(['cu-cmd-1'])
    await setComputerUseForChat.call(self, managed, false)
    expect(managed.computerUseAllowed).toBeUndefined()
    expect(isComputerUseAllowedForSession('cu-cmd-1')).toBe(false)
  })

  it('runs in a mode that may run commands, on a computer that can be controlled', async () => {
    const { self } = manager({ supported: true, reason: null })
    expect(await computerUseCommandRefusal.call(self, chat('code'))).toBeNull()
  })

  it('says why it cannot run: a mode without commands, or this computer', async () => {
    const ready = manager({ supported: true, reason: null }).self
    const inChat = await computerUseCommandRefusal.call(ready, chat('chat'))
    expect(inChat?.text).toContain('This chat is in Chat mode')
    expect(inChat?.text).toContain('Switch the chat to Code mode')
    expect((await computerUseCommandRefusal.call(ready, chat('plan')))?.text).toContain('Plan mode')

    const noHost = manager({ supported: false, reason: 'Computer use needs the Nexgile Code desktop app on macOS, Windows or Linux (X11).' }).self
    expect((await computerUseCommandRefusal.call(noHost, chat('code')))?.text).toBe('Computer use cannot run on this computer: Computer use needs the Nexgile Code desktop app on macOS, Windows or Linux (X11).')
    const noXdotool = manager({ supported: true, reason: 'Computer use on Linux needs xdotool.' }).self
    expect((await computerUseCommandRefusal.call(noXdotool, chat('code')))?.title).toBe('Computer use is not available')
  })
})

describe('the screen of a cloud workspace (MCH-7)', () => {
  beforeEach(() => setComputerUsePlace('workspace'))
  afterEach(() => setComputerUsePlace('computer'))

  it('asks for the workspace, and only its owner allows a program for good, in Settings', async () => {
    const { self, events } = fakeManager()
    const till = requestComputerUsePermission.call(self, managed, { app: 'Till', action: 'click' })
    const whole = requestComputerUsePermission.call(self, managed, { app: 'Entire screen', action: 'see the entire screen' })
    expect(events.map(({ event }) => event.request.canRemember)).toEqual([false, false])
    expect(events[1]!.event.request.description).toBe('The agent wants to see the whole screen of this workspace (once for this session).')
    // An "Always Allow" that is sent anyway allows it for this chat only
    for (const { event } of [...events]) resolveComputerUsePermission.call(self, event.request.requestId, true, true)
    expect(await Promise.all([till, whole])).toEqual(['once', 'once'])
  })

  it('a chat waits for the screen until its turn is stopped, films into its own folder, and leaves the screen when it goes', async () => {
    const calls: unknown[] = []
    let goesOn: () => boolean = () => false
    const host = {
      place: 'workspace', unavailableReason: async () => null, listWindows: async () => [],
      claim: async (sessionId: string, goOn: () => boolean) => { calls.push(['claim', sessionId]); goesOn = goOn; return { changedHands: false } },
      startFilm: async (sessionId: string) => { calls.push(['start', sessionId]) },
      finishFilm: async (sessionId: string, folder: string) => { calls.push(['finish', sessionId, folder]); return null },
      release: (sessionId: string) => { calls.push(['release', sessionId]) },
    } as unknown as ComputerUseHost
    const { self } = fakeManager()
    const chat = { id: 'screen-chat', workspace: { id: 'w1', rootPath: '/w' }, isProcessing: true, stopEpoch: 1 } as unknown as ManagedSession
    Object.assign(self, {
      computerUseHost: host, computerUseControllers: new Map(), denyPendingComputerUsePrompts: () => {}, cancelPendingMcpElicitations: () => {}, cancelPendingUserQuestions: () => {},
    })
    registerComputerUseFns.call(self, chat)
    try {
      const { execute } = getSessionScopedToolCallbacks('screen-chat')!.computerUseFns!
      await execute({ action: 'start_film' })
      expect(goesOn()).toBe(true)
      chat.stopRequested = true
      expect(goesOn()).toBe(false)
      chat.stopRequested = false
      expect(goesOn()).toBe(true)
      // The next turn's screen is not this turn's
      chat.stopEpoch = 2
      expect(goesOn()).toBe(false)
      await execute({ action: 'stop_film' }).catch(() => undefined)
      disposeComputerUse.call(self, 'screen-chat')
      const [finish] = calls.filter(call => (call as string[])[0] === 'finish') as string[][]
      expect(finish![2]).toMatch(/^\/w\/.*screen-chat\/screen-films$/)
      expect(calls.at(-1)).toEqual(['release', 'screen-chat'])
    } finally {
      unregisterSessionScopedToolCallbacks('screen-chat')
    }
  })

  it('an agent that was at work before there was a screen can use it once it is there', async () => {
    const host = { place: 'workspace', unavailableReason: async () => null, listWindows: async () => [], claim: async () => ({ changedHands: false }) } as unknown as ComputerUseHost
    const { self } = fakeManager()
    const chat = (id: string, agent: unknown) => ({ id, agent, workspace: { id: 'w1', rootPath: '/w' }, isProcessing: true }) as unknown as ManagedSession
    const [early, asleep] = [chat('early', {}), chat('asleep', null)]
    Object.assign(self, { computerUseHost: null, computerUseControllers: new Map(), sessions: new Map([['early', early], ['asleep', asleep]]), registerComputerUseFns, getComputerUseStatus: async () => ({ supported: true, reason: null }) })
    registerComputerUseFns.call(self, early)
    expect(getSessionScopedToolCallbacks('early')?.computerUseFns).toBeUndefined()
    try {
      SessionManager.prototype.setComputerUseHost.call(self, host)
      expect((await getSessionScopedToolCallbacks('early')!.computerUseFns!.execute({ action: 'list_apps' })).text).toContain('No app windows are open')
      // One without an agent gets it with its agent
      expect(getSessionScopedToolCallbacks('asleep')?.computerUseFns).toBeUndefined()
    } finally {
      (self as unknown as { stopRevokingComputerUseGrants(): void }).stopRevokingComputerUseGrants()
      setComputerUsePlace('computer')
      unregisterSessionScopedToolCallbacks('early')
    }
  })

  it('the agent that tries a program out uses that one and no other, without asking, and its film outlives its turn', async () => {
    const calls: string[][] = []
    let windows = [{ id: '1', app: 'Notes', title: 'Mine' }, { id: '2', app: 'Till', title: 'Till' }, { id: '3', app: 'Till', title: '', popup: true }]
    const host = {
      place: 'workspace', unavailableReason: async () => null, listWindows: async () => windows, screenBounds: async () => ({ x: 0, y: 0, width: 100, height: 100 }),
      claim: async () => ({ changedHands: false }), startFilm: async (id: string) => { calls.push(['film', id]) },
      finishFilm: async (id: string, folder: string, about: { name: string }) => { calls.push(['cut', id, folder, about.name]); return null },
      release: (id: string) => { calls.push(['release', id]) },
      captureWindow: async () => ({ png: Buffer.from('x'), width: 1, height: 1, bounds: { x: 0, y: 0, width: 1, height: 1 } }),
    } as unknown as ComputerUseHost
    const { self, events } = fakeManager()
    expect(tryOutScreen.call(self)).toBeUndefined()
    Object.assign(self, { computerUseHost: host, computerUseControllers: new Map(), requestComputerUsePermission })
    const screen = tryOutScreen.call(self)!
    expect(await screen.unavailable()).toBeNull()
    expect((await screen.windows()).map(({ id }) => id)).toEqual(['1', '2'])
    const tester = { id: 'tester', workspace: { id: 'w1', rootPath: '/w' }, isProcessing: true, permissionMode: 'safe' } as unknown as ManagedSession
    screen.lend('tester', 'builder', new Set(['1']))
    registerComputerUseFns.call(self, tester)
    try {
      const { execute } = getSessionScopedToolCallbacks('tester')!.computerUseFns!
      windows = windows.map(window => ({ ...window, bounds: { x: 0, y: 0, width: 10, height: 10 } }))
      expect((await execute({ action: 'screenshot', app: 'Till' })).text).toContain('Screenshot of Till')
      await expect(execute({ action: 'screenshot', app: 'Notes' })).rejects.toThrow('"Notes" is not the program that you try out')
      await expect(execute({ action: 'screenshot' })).rejects.toThrow('Other programs are open on this screen')
      await expect(execute({ action: 'start_film' })).rejects.toThrow('recorded already')
      await expect(execute({ action: 'stop_film' })).rejects.toThrow('recorded already')
      expect(events).toEqual([])
      await screen.startFilm('tester')
      await screen.finishFilm('tester', '/films', { name: '1-1', marks: [] })
      screen.takeBack('tester')
      expect(calls).toEqual([['release', 'builder'], ['film', 'tester'], ['cut', 'tester', '/films', '1-1'], ['release', 'tester']])
    } finally {
      unregisterSessionScopedToolCallbacks('tester')
    }
    // On a person's own computer nothing is tried this way
    setComputerUsePlace('computer')
    expect(tryOutScreen.call(self)).toBeUndefined()
  })

  it('/computer-use says why there is no screen, not something about a person’s computer', async () => {
    const reason = 'The screen is switched off for this workspace right now.'
    const self = { getComputerUseStatus: async () => ({ supported: true, reason }) } as unknown as SessionManager
    expect(await computerUseCommandRefusal.call(self, managed)).toEqual({ title: 'Computer use is not available', text: reason })
  })
})
