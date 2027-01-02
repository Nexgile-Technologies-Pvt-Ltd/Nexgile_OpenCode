import { afterEach, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { createStore } from 'jotai'
import type { Message, Session } from '../../../shared/types'
import {
  sessionAtomFamily,
  sessionMetaMapAtom,
  sessionIdsAtom,
  loadedSessionsAtom,
  ensureSessionMessagesLoadedAtom,
  extractSessionMeta,
  forceSessionMessagesReloadAtom,
  refreshSessionsMetadataAtom,
  initializeSessionsAtom,
  replaceLoadedSessionAtom,
  withMessagesOfEvents,
  letGoOfMessagesAtom,
  updateSessionAtom,
  removeSessionAtom,
  CHATS_KEPT_READY,
  KEPT_AFTER_SHOWN_MS,
} from '../sessions'

function msg(id: string, role: Message['role'] = 'user'): Message {
  return {
    id,
    role,
    content: `content:${id}`,
    timestamp: Date.now(),
  }
}

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: overrides.id ?? 'session-1',
    workspaceId: overrides.workspaceId ?? 'workspace-1',
    messages: overrides.messages ?? [],
    permissionMode: overrides.permissionMode ?? 'ask',
    supportsBranching: overrides.supportsBranching ?? true,
    ...overrides,
  } as Session
}

describe('session message loading atoms', () => {
  const originalWindow = globalThis.window

  afterEach(() => {
    if (originalWindow) {
      globalThis.window = originalWindow
    } else {
      // @ts-expect-error test cleanup for window shim
      delete globalThis.window
    }
  })

  it('replaceLoadedSessionAtom marks authoritative full sessions as loaded', () => {
    const store = createStore()
    const sessionId = 'session-1'

    store.set(replaceLoadedSessionAtom, makeSession({
      id: sessionId,
      messages: [msg('m1'), msg('m2', 'assistant')],
    }))

    expect(store.get(loadedSessionsAtom).has(sessionId)).toBe(true)
    expect(store.get(sessionAtomFamily(sessionId))?.messages.map((message) => message.id)).toEqual(['m1', 'm2'])
    expect(store.get(sessionMetaMapAtom).get(sessionId)?.messageCount).toBe(2)
  })

  it('forceSessionMessagesReloadAtom reloads an empty-but-loaded session', async () => {
    const store = createStore()
    const sessionId = 'session-1'
    const calls: string[] = []

    globalThis.window = {
      electronAPI: {
        getSessionMessages: async (id: string) => {
          calls.push(id)
          return makeSession({
            id,
            messages: [msg('m1'), msg('m2', 'assistant')],
          })
        },
      },
    } as unknown as typeof window

    store.set(sessionAtomFamily(sessionId), makeSession({ id: sessionId, messages: [] }))
    store.set(loadedSessionsAtom, new Set([sessionId]))

    const normalResult = await store.set(ensureSessionMessagesLoadedAtom, sessionId)
    expect(calls).toEqual([])
    expect(normalResult?.messages).toHaveLength(0)

    const forcedResult = await store.set(forceSessionMessagesReloadAtom, sessionId)
    expect(calls).toEqual([sessionId])
    expect(forcedResult?.messages.map((message) => message.id)).toEqual(['m1', 'm2'])
    expect(store.get(sessionAtomFamily(sessionId))?.messages.map((message) => message.id)).toEqual(['m1', 'm2'])
    expect(store.get(loadedSessionsAtom).has(sessionId)).toBe(true)
  })

  it('does not mark stale empty-response fallback as loaded', async () => {
    const store = createStore()
    const sessionId = 'session-1'
    const calls: string[] = []

    globalThis.window = {
      electronAPI: {
        getSessionMessages: async (id: string) => {
          calls.push(id)
          if (calls.length === 1) {
            return makeSession({ id, messages: [] })
          }
          return makeSession({
            id,
            messages: [msg('m1'), msg('m2', 'assistant')],
          })
        },
      },
    } as unknown as typeof window

    store.set(sessionAtomFamily(sessionId), makeSession({
      id: sessionId,
      messages: [msg('local-1'), msg('local-2', 'assistant')],
    }))

    const firstResult = await store.set(ensureSessionMessagesLoadedAtom, sessionId)
    expect(firstResult?.messages.map((message) => message.id)).toEqual(['local-1', 'local-2'])
    expect(store.get(loadedSessionsAtom).has(sessionId)).toBe(false)

    const secondResult = await store.set(forceSessionMessagesReloadAtom, sessionId)
    expect(calls).toEqual([sessionId, sessionId])
    expect(secondResult?.messages.map((message) => message.id)).toEqual(['m1', 'm2'])
    expect(store.get(loadedSessionsAtom).has(sessionId)).toBe(true)
  })
})

describe('a chat opened while it works', () => {
  const originalWindow = globalThis.window
  afterEach(() => {
    if (originalWindow) globalThis.window = originalWindow
    // @ts-expect-error test cleanup for window shim
    else delete globalThis.window
  })

  const at = 1_800_000_000_000
  const said = (id: string, content: string, seconds: number, more: Partial<Message> = {}): Message =>
    ({ id, role: 'assistant', content, timestamp: at + seconds * 1000, ...more })
  const tool = (id: string, toolUseId: string, seconds: number, toolStatus: Message['toolStatus'], more: Partial<Message> = {}): Message =>
    ({ id, role: 'tool', content: '', toolUseId, toolName: 'Bash', toolStatus, timestamp: at + seconds * 1000, ...more })
  const history = [
    { ...msg('m1'), content: 'Build the gateway', timestamp: at },
    said('m2', 'I read the code first.', 5),
    tool('m3', 'call-1', 10, 'completed'),
    tool('m4', 'call-2', 90, 'executing'),
  ]

  it('shows its whole history, not only what came since the window was loaded', async () => {
    const store = createStore()
    const sessionId = 'session-1'
    globalThis.window = {
      electronAPI: { getSessionMessages: async (id: string) => makeSession({ id, isProcessing: true, messages: history }) },
    } as unknown as typeof window
    // Never opened here: its events put the last call into the empty list the window started with
    store.set(sessionAtomFamily(sessionId), makeSession({
      id: sessionId,
      isProcessing: true,
      messages: [tool('window-1', 'call-2', 90, 'executing')],
    }))

    await store.set(ensureSessionMessagesLoadedAtom, sessionId)

    expect(store.get(sessionAtomFamily(sessionId))?.messages.map(m => m.id)).toEqual(['m1', 'm2', 'm3', 'm4'])
    expect(store.get(loadedSessionsAtom).has(sessionId)).toBe(true)
  })

  it('keeps what the answer of the server does not know yet, after its messages', () => {
    const writing = said('window-3', 'The build pas', 95, { isStreaming: true, turnId: 'turn-9' })
    const merged = withMessagesOfEvents(history, [
      tool('window-1', 'call-2', 90, 'completed', { toolResult: 'ok' }),
      { ...msg('window-2', 'info'), content: 'Compacted', timestamp: at + 93_000 },
      writing,
    ])
    expect(merged.map(m => m.id)).toEqual(['m1', 'm2', 'm3', 'window-1', 'window-2', 'window-3'])
    // The call that ended in the meantime stays ended
    expect(merged[3]).toMatchObject({ toolStatus: 'completed', toolResult: 'ok' })
  })

  it('shows no message twice that the window knows under an id of its own', () => {
    const merged = withMessagesOfEvents(history, [
      { ...msg('window-0'), content: 'Build the gateway', timestamp: at + 300 },
      said('window-1', 'I read the code first.', 6),
      { ...msg('window-9'), content: 'And the docs', timestamp: at + 95_000, serverId: 'm9' },
    ])
    expect(merged.map(m => m.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'window-9'])
    expect(withMessagesOfEvents([...history, { ...msg('m9'), content: 'And the docs, please', timestamp: at + 95_000 }], [merged[4]!]).map(m => m.id)).toEqual(['m1', 'm2', 'm3', 'm4', 'm9'])
  })
})

describe('refreshSessionsMetadataAtom', () => {
  it('preserves messages for already-loaded sessions', () => {
    const store = createStore()
    const existingMessages = [msg('m1'), msg('m2', 'assistant')]

    // Pre-populate: session has messages and is marked loaded
    store.set(sessionAtomFamily('s1'), makeSession({ id: 's1', messages: existingMessages }))
    store.set(loadedSessionsAtom, new Set(['s1']))

    // Refresh with metadata-only payload (empty messages, like getSessions returns)
    const freshSessions = [makeSession({ id: 's1', messages: [] })]
    store.set(refreshSessionsMetadataAtom, {
      sessions: freshSessions,
      loadedSessionIds: new Set(['s1']),
    })

    // Messages should be preserved from the existing atom
    const session = store.get(sessionAtomFamily('s1'))
    expect(session?.messages.map(m => m.id)).toEqual(['m1', 'm2'])
  })

  it('marks sessions as unloaded when atom was cleared but loadedSessionIds still tracked them', () => {
    const store = createStore()

    // Session was previously loaded, but its atom was cleared (e.g., by remove + re-add)
    // while loadedSessionsAtom still tracks it. The atom value is null.
    store.set(loadedSessionsAtom, new Set(['s1']))
    // sessionAtomFamily('s1') defaults to null — no store.set needed

    // Refresh — s1 is in loadedSessionIds but current atom is null,
    // so shouldPreserveMessages is false. Since it was in loadedSessionIds,
    // it should be removed so lazy-loading re-fetches messages.
    const freshSessions = [makeSession({ id: 's1', messages: [] })]
    store.set(refreshSessionsMetadataAtom, {
      sessions: freshSessions,
      loadedSessionIds: new Set(['s1']),
    })

    expect(store.get(loadedSessionsAtom).has('s1')).toBe(false)
  })

  it('removes stale sessions from all atoms', () => {
    const store = createStore()

    // Initialize with two sessions via initializeSessionsAtom
    store.set(initializeSessionsAtom, [
      makeSession({ id: 's1' }),
      makeSession({ id: 's2' }),
    ])
    expect(store.get(sessionMetaMapAtom).size).toBe(2)
    expect(store.get(sessionIdsAtom)).toContain('s2')

    // Refresh with only s1 — s2 should be removed
    store.set(refreshSessionsMetadataAtom, {
      sessions: [makeSession({ id: 's1' })],
      loadedSessionIds: new Set<string>(),
    })

    expect(store.get(sessionMetaMapAtom).has('s2')).toBe(false)
    expect(store.get(sessionIdsAtom)).not.toContain('s2')
    expect(store.get(sessionAtomFamily('s2'))).toBe(null)
  })

  it('preserves omitted sessions when removeMissing is false', () => {
    const store = createStore()

    store.set(initializeSessionsAtom, [
      makeSession({ id: 's1', name: 'First', lastMessageAt: 200 }),
      makeSession({ id: 's2', name: 'Second', lastMessageAt: 100 }),
    ])

    const result = store.set(refreshSessionsMetadataAtom, {
      sessions: [makeSession({ id: 's1', name: 'First refreshed', lastMessageAt: 300 })],
      loadedSessionIds: new Set<string>(),
      removeMissing: false,
    })

    expect(result.has('s1')).toBe(true)
    expect(result.has('s2')).toBe(true)
    expect(result.get('s1')?.name).toBe('First refreshed')
    expect(result.get('s2')?.name).toBe('Second')

    const storeMap = store.get(sessionMetaMapAtom)
    expect(storeMap.has('s2')).toBe(true)
    expect(store.get(sessionIdsAtom)).toEqual(['s1', 's2'])
    expect(store.get(sessionAtomFamily('s2'))?.name).toBe('Second')
  })

  it('non-destructive refresh still preserves loaded messages for returned sessions', () => {
    const store = createStore()
    const existingMessages = [msg('m1'), msg('m2', 'assistant')]

    store.set(initializeSessionsAtom, [
      makeSession({ id: 's1', name: 'First', messages: [] }),
      makeSession({ id: 's2', name: 'Second', messages: [] }),
    ])
    store.set(sessionAtomFamily('s1'), makeSession({ id: 's1', name: 'First', messages: existingMessages }))
    store.set(loadedSessionsAtom, new Set(['s1']))

    store.set(refreshSessionsMetadataAtom, {
      sessions: [makeSession({ id: 's1', name: 'First refreshed', messages: [] })],
      loadedSessionIds: new Set(['s1']),
      removeMissing: false,
    })

    expect(store.get(sessionAtomFamily('s1'))?.messages.map(m => m.id)).toEqual(['m1', 'm2'])
    expect(store.get(sessionMetaMapAtom).get('s1')?.name).toBe('First refreshed')
    expect(store.get(sessionMetaMapAtom).get('s2')?.name).toBe('Second')
  })

  it('updates metadata map and returns it', () => {
    const store = createStore()

    const sessions = [
      makeSession({ id: 's1', name: 'First' }),
      makeSession({ id: 's2', name: 'Second' }),
    ]

    const result = store.set(refreshSessionsMetadataAtom, {
      sessions,
      loadedSessionIds: new Set<string>(),
    })

    // Returned map matches store state
    expect(result.size).toBe(2)
    expect(result.get('s1')?.name).toBe('First')
    expect(result.get('s2')?.name).toBe('Second')

    // Store is consistent
    const storeMap = store.get(sessionMetaMapAtom)
    expect(storeMap.size).toBe(2)
    expect(storeMap.get('s1')?.name).toBe('First')

    // IDs are set
    expect(store.get(sessionIdsAtom)).toHaveLength(2)
  })
})

describe('what a list knows of a chat whose turn was stopped', () => {
  const stopped: Message = { ...msg('i1', 'info'), content: 'Response interrupted' }

  it('comes from its messages once the window has some, else from the server', () => {
    expect(extractSessionMeta(makeSession({ lastTurnStopped: true })).lastTurnStopped).toBe(true)
    expect(extractSessionMeta(makeSession({ messages: [msg('u1'), msg('a1', 'assistant'), stopped] })).lastTurnStopped).toBe(true)
    // Somebody went on since the server said it
    expect(extractSessionMeta(makeSession({ lastTurnStopped: true, messages: [msg('u2')] })).lastTurnStopped).toBe(false)
  })
})

describe('messages of chats that nobody looks at', () => {
  const START = new Date('2027-01-04T09:00:00Z').getTime()
  let asked: string[] = []
  const originalWindow = globalThis.window
  let round = 0

  beforeEach(() => {
    round += 1
    asked = []
    setSystemTime(START)
    const electronAPI: Partial<Window['electronAPI']> = {
      getSessionMessages: async (id: string) => {
        asked.push(id)
        return makeSession({ id, messages: [msg(`${id}-question`), msg(`${id}-answer`, 'assistant')] })
      },
    }
    globalThis.window = { electronAPI } as unknown as typeof globalThis.window
  })
  afterEach(() => {
    setSystemTime()
    globalThis.window = originalWindow
  })

  /** A window with so many chats, of which each was opened for a minute, one after the other. */
  async function afterLookingAt(count: number, over: Partial<Session> = {}) {
    const store = createStore()
    const ids = Array.from({ length: count }, (_, i) => `r${round}-chat-${i}`)
    store.set(initializeSessionsAtom, ids.map(id => makeSession({ id, messageCount: 2, ...over })))
    for (const id of ids) {
      const leave = store.sub(sessionAtomFamily(id), () => {})
      await store.set(ensureSessionMessagesLoadedAtom, id)
      setSystemTime(Date.now() + 60_000)
      leave()
    }
    return { store, ids }
  }
  const held = (store: ReturnType<typeof createStore>, ids: string[]) => ids.filter(id => store.get(sessionAtomFamily(id))!.messages.length > 0)

  it('stay for the chats looked at last, and for none that was left longer than a few minutes ago', async () => {
    const { store, ids } = await afterLookingAt(CHATS_KEPT_READY + 8)
    // Each of the first eight was left ten minutes ago or earlier
    expect(store.set(letGoOfMessagesAtom).sort()).toEqual(ids.slice(0, 8).sort())
    expect(held(store, ids)).toEqual(ids.slice(8))
    expect([...store.get(loadedSessionsAtom)]).toEqual(ids.slice(8))
    expect(store.set(letGoOfMessagesAtom)).toEqual([])
  })

  it('stay while somebody only just left them, however many they are', async () => {
    const { store, ids } = await afterLookingAt(CHATS_KEPT_READY)
    for (const id of ids) store.sub(sessionAtomFamily(id), () => {})()
    const more = Array.from({ length: 3 }, (_, i) => `r${round}-more-${i}`)
    for (const id of more) {
      store.set(sessionAtomFamily(id), makeSession({ id }))
      await store.set(ensureSessionMessagesLoadedAtom, id)
    }
    setSystemTime(Date.now() + KEPT_AFTER_SHOWN_MS - 1)
    expect(store.set(letGoOfMessagesAtom)).toEqual([])
    setSystemTime(Date.now() + 1)
    expect(store.set(letGoOfMessagesAtom)).toHaveLength(3)
  })

  it('are read again when the chat is opened again', async () => {
    const { store, ids } = await afterLookingAt(CHATS_KEPT_READY + 6)
    const first = ids[0]!
    store.set(letGoOfMessagesAtom)
    expect(held(store, [first])).toEqual([])
    asked = []
    await store.set(ensureSessionMessagesLoadedAtom, first)
    expect(asked).toEqual([first])
    expect(store.get(sessionAtomFamily(first))!.messages.map(m => m.id)).toEqual([`${first}-question`, `${first}-answer`])
    // It was just asked for, so the next round leaves it alone, also before the page shows it
    expect(store.set(letGoOfMessagesAtom)).not.toContain(first)
  })

  it('stay for a chat on the screen, one that works, one that is being read and one of which only this page has a message', async () => {
    const { store, ids } = await afterLookingAt(CHATS_KEPT_READY + 9)
    const [shown, works, reading, unsent, other] = ids as [string, string, string, string, string]
    const leave = [store.sub(sessionAtomFamily(shown), () => {}), store.sub(sessionAtomFamily(shown), () => {})]
    leave[0]!()
    store.set(updateSessionAtom, works, session => session && { ...session, isProcessing: true })
    let arrive = () => {}
    window.electronAPI.getSessionMessages = (id: string) => new Promise((resolve) => { arrive = () => resolve(makeSession({ id, messages: [msg('late')] })) })
    const read = store.set(forceSessionMessagesReloadAtom, reading)
    setSystemTime(Date.now() + 24 * 60 * 60_000)

    const gone = store.set(letGoOfMessagesAtom, id => id === unsent)
    expect(held(store, [shown, works, reading, unsent, other])).toEqual([shown, works, reading, unsent])
    expect(gone).toContain(other)
    arrive()
    await read
    expect(store.get(sessionAtomFamily(reading))!.messages.map(m => m.id)).toEqual(['late'])
    leave[1]!()
  })

  it('go for a chat that was never opened here and only told its events', async () => {
    const { store, ids } = await afterLookingAt(CHATS_KEPT_READY)
    const background = `r${round}-background`
    store.set(initializeSessionsAtom, [...ids.map(id => store.get(sessionAtomFamily(id))!), makeSession({ id: background, messages: [msg('told', 'assistant')] })])
    expect(store.set(letGoOfMessagesAtom)).toEqual([background])
  })

  it('leave what the list shows of the chat as it was', async () => {
    const { store, ids } = await afterLookingAt(CHATS_KEPT_READY + 6)
    const first = ids[0]!
    // More came while the chat was open than the server had counted when the list was read
    store.set(updateSessionAtom, first, session => session && { ...session, messages: [...session.messages, msg('more'), { ...msg('end', 'assistant'), isIntermediate: false }] })
    const before = extractSessionMeta(store.get(sessionAtomFamily(first))!)
    const inList = store.get(sessionMetaMapAtom)
    expect(before.messageCount).toBe(4)
    expect(store.set(letGoOfMessagesAtom)).toContain(first)
    expect(extractSessionMeta(store.get(sessionAtomFamily(first))!)).toEqual(before)
    expect(store.get(sessionMetaMapAtom)).toBe(inList)
  })

  it('a chat that is deleted is forgotten', async () => {
    const { store, ids } = await afterLookingAt(CHATS_KEPT_READY + 6)
    store.set(removeSessionAtom, ids[0]!)
    expect(store.set(letGoOfMessagesAtom)).not.toContain(ids[0])
  })
})
