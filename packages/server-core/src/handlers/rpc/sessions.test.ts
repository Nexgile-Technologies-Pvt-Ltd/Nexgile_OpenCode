import { afterEach, describe, expect, it } from 'bun:test'
import { deleteSessionDraft, setSessionDraft } from '@nexgile/shared/config'
import { setManagedSettingsStateForTests } from '@nexgile/shared/managed-settings'
import { EMPTY_MANAGED_SETTINGS_STATE } from '@nexgile/shared/managed-settings/types'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext, RpcServer } from '../../transport/types'
import type { HandlerDeps } from '../handler-deps'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests } from '../../threads/service'
import type { ThreadChatSend } from '../../threads/runner'
import { registerSessionsHandlers } from './sessions'

/** The sessions handlers over a stand-in session manager: what each call reached. */
function harness() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const calls: Array<{ method: string; args: unknown[] }> = []
  const record = (method: string) => (...args: unknown[]) => { calls.push({ method, args }) }
  const sessionManager = {
    async waitForSessionsLoaded() {},
    getSessions: () => [{ id: 'known', workspaceId: 'ws', messages: [] }, { id: 'gone', workspaceId: 'ws', messages: [] }],
    getSessionPermissionModeState: (sessionId: string) => (sessionId === 'known' ? { permissionMode: 'safe', modeVersion: 3, changedAt: '2026-12-24T00:00:00.000Z', changedBy: 'user' } : null),
    getSessionSnapshot: (sessionId: string) => (sessionId === 'known' ? { id: 'known', workspaceId: 'ws', messages: [] } : null),
    async createSession(workspaceId: string, options: unknown, internal: unknown) {
      record('createSession')(workspaceId, options, internal)
      return { id: 'new-session', workspaceId, messages: [] }
    },
    notifySessionCreated: record('notifySessionCreated'),
    setSessionPermissionMode: record('setSessionPermissionMode'),
    async editCheckpointMessage(...args: unknown[]) {
      record('editCheckpointMessage')(...args)
      return { ok: true }
    },
    async restoreCheckpoint(...args: unknown[]) {
      record('restoreCheckpoint')(...args)
      return { ok: true }
    },
    async previewCheckpointRestore(_sessionId: string, messageId: string) { return { messageId, changes: [], removedMessageCount: 1 } },
    async lastPromptId(sessionId: string) { return sessionId === 'talked-in' ? 'm9' : undefined },
    async revertLatestTurn(...args: unknown[]) { record('revertLatestTurn')(...args) },
    getSessionPath: (sessionId: string) => (sessionId === 'gone' ? null : `/sessions/${sessionId}`),
    async getSession(sessionId: string) {
      const messages = sessionId === 'written-in' ? [{ id: 'm1', role: 'user', content: 'Which tables are there?', timestamp: 1 }] : []
      return sessionId === 'gone' ? null : { id: sessionId, workspaceId: 'ws', messages, isProcessing: sessionId === 'at-work' }
    },
    async sendMessage(sessionId: string, text: string, _files: unknown, _stored: unknown, options: unknown, _id: unknown, _retry: unknown, onAck: (messageId: string) => void) {
      record('sendMessage')(sessionId, text, options)
      onAck('m-sent')
    },
    async deleteSession(sessionId: string) { record('deleteSession')(sessionId) },
    async runUtilityCompletion(workspaceId: string, prompt: string, options: unknown) {
      record('runUtilityCompletion')(workspaceId, prompt, options)
      return 'done'
    },
  }
  const log = { info() {}, warn() {}, error() {}, debug() {} }
  registerSessionsHandlers(server, { sessionManager, platform: { logger: log } } as unknown as HandlerDeps)
  const call = (channel: string, ctx: Partial<RequestContext>, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`${channel} isn't registered`)
    return handler({ clientId: 'client-1', workspaceId: 'ws', webContentsId: null, ...ctx }, ...args)
  }
  return { call, calls }
}

/** A document says when it was written. */
const withoutDays = (copy: unknown) => JSON.stringify(copy).replaceAll(/\d{1,4}[-:.T/ ,]+/g, '')

describe('sessions:create', () => {
  it('announces the session to every client of the workspace but the one that created it', async () => {
    const { call, calls } = harness()
    const session = await call(RPC_CHANNELS.sessions.CREATE, { clientId: 'crafty' }, 'ws', { labels: ['crafty'] })
    expect(session).toMatchObject({ id: 'new-session' })
    expect(calls).toEqual([
      { method: 'createSession', args: ['ws', { labels: ['crafty'] }, { emitCreatedEvent: false }] },
      { method: 'notifySessionCreated', args: ['ws', 'new-session', { exclude: 'crafty' }] },
    ])
  })
})

describe('sessions:get', () => {
  it('brings the permission mode of each chat along, so the app needs no call per chat', async () => {
    const { call } = harness()
    const sessions = await call(RPC_CHANNELS.sessions.GET, {}) as Array<{ id: string; permissionModeState?: { permissionMode: string; modeVersion: number } }>
    expect(sessions.map(s => [s.id, s.permissionModeState?.permissionMode, s.permissionModeState?.modeVersion])).toEqual([['known', 'safe', 3], ['gone', undefined, undefined]])
  })
})

describe('sessions:getMetadata', () => {
  it('returns one session without its messages, null for an unknown id', async () => {
    const { call } = harness()
    expect(await call(RPC_CHANNELS.sessions.GET_METADATA, {}, 'known')).toMatchObject({ id: 'known' })
    expect(await call(RPC_CHANNELS.sessions.GET_METADATA, {}, 'missing')).toBeNull()
  })
})

describe('sessions:delete', () => {
  it('deletes the empty chat that a window leaves', async () => {
    const { call, calls } = harness()
    expect(await call(RPC_CHANNELS.sessions.DELETE, {}, 'empty', { ifUnused: true })).toBeUndefined()
    expect(calls).toEqual([{ method: 'deleteSession', args: ['empty'] }])
  })

  it('keeps it when somebody has written in it meanwhile: a message, one that is being answered, or words in a box', async () => {
    const { call, calls } = harness()
    setSessionDraft('in-a-box', { text: 'Half a question' }, 'user-adam')
    try {
      for (const id of ['written-in', 'at-work', 'in-a-box']) expect(await call(RPC_CHANNELS.sessions.DELETE, {}, id, { ifUnused: true })).toEqual({ kept: true })
      expect(calls).toEqual([])
      // a person who asks for it deletes it all the same
      await call(RPC_CHANNELS.sessions.DELETE, {}, 'in-a-box')
      expect(calls).toEqual([{ method: 'deleteSession', args: ['in-a-box'] }])
    } finally {
      deleteSessionDraft('in-a-box', 'user-adam')
    }
  })
})

describe('sessions:command', () => {
  it('sends an edited message again as the person of the connection', async () => {
    const { call, calls } = harness()
    const principal = { sub: 'user-erin', orgId: 'org', workspaceId: 'ws', role: 'editor', name: 'Erin Editor', kind: 'person', tokenId: 't1' } as const
    await call(RPC_CHANNELS.sessions.COMMAND, { principal }, 'known', { type: 'editCheckpointMessage', messageId: 'm1', text: 'Again' })
    await call(RPC_CHANNELS.sessions.COMMAND, {}, 'known', { type: 'editCheckpointMessage', messageId: 'm1', text: 'On the desktop' })
    expect(calls.map(c => c.args)).toEqual([
      ['known', 'm1', 'Again', { id: 'user-erin', name: 'Erin Editor' }],
      ['known', 'm1', 'On the desktop', undefined],
    ])
  })

  it('restores a checkpoint for the person of the connection, whose box takes the prompt', async () => {
    const { call, calls } = harness()
    const principal = { sub: 'user-erin', orgId: 'org', workspaceId: 'ws', role: 'editor', name: 'Erin Editor', kind: 'person', tokenId: 't1' } as const
    await call(RPC_CHANNELS.sessions.COMMAND, { principal }, 'known', { type: 'restoreCheckpoint', messageId: 'm1' })
    expect(calls).toEqual([{ method: 'restoreCheckpoint', args: ['known', 'm1', { stopReply: true, by: 'user-erin' }] }])
  })

  it('takes nothing out of a chat in which somebody wrote after the person was asked', async () => {
    const { call, calls } = harness()
    const command = (command: unknown) => call(RPC_CHANNELS.sessions.COMMAND, {}, 'talked-in', command)
    const preview = await command({ type: 'previewCheckpointRestore', messageId: 'm1' }) as { lastPromptId?: string }
    expect(preview.lastPromptId).toBe('m9')
    // The question was asked when m5 was the newest message: m9 is a colleague's, and it is being answered
    const meanwhile = 'A message was sent in this chat in the meantime'
    await expect(command({ type: 'restoreCheckpoint', messageId: 'm1', lastPromptId: 'm5' })).rejects.toThrow(meanwhile)
    await expect(command({ type: 'editCheckpointMessage', messageId: 'm1', text: 'Again', lastPromptId: 'm5' })).rejects.toThrow(meanwhile)
    expect(calls).toEqual([])
    await command({ type: 'restoreCheckpoint', messageId: 'm1', lastPromptId: 'm9' })
    await command({ type: 'editCheckpointMessage', messageId: 'm1', text: 'Again', lastPromptId: 'm9' })
    await command({ type: 'revertLatestTurn', messageId: 'm9' })
    expect(calls.map(c => c.method)).toEqual(['restoreCheckpoint', 'editCheckpointMessage', 'revertLatestTurn'])
    expect(calls.at(-1)?.args).toEqual(['talked-in', { includeLater: false, messageId: 'm9' }])
  })

  it('refuses Bypass permissions in words where the organization forbids it, and only that level', async () => {
    const { call, calls } = harness()
    const choose = (mode: string) => call(RPC_CHANNELS.sessions.COMMAND, {}, 'known', { type: 'setPermissionMode', mode })
    try {
      setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE, active: true, settings: { allowBypassPermissions: false } })
      await expect(choose('allow-all')).rejects.toThrow('Your organisation does not allow Bypass permissions')
      await choose('guarded')
      setManagedSettingsStateForTests({ ...EMPTY_MANAGED_SETTINGS_STATE })
      await choose('allow-all')
    } finally {
      setManagedSettingsStateForTests(null)
    }
    expect(calls).toEqual([
      { method: 'setSessionPermissionMode', args: ['known', 'guarded'] },
      { method: 'setSessionPermissionMode', args: ['known', 'allow-all'] },
    ])
  })
})

describe('sessions:getCopy', () => {
  it('hands out a chat as Markdown, as HTML and as the path of its folder, the same as the commands of an older page, and changes nothing', async () => {
    const { call, calls } = harness()
    for (const [as, command] of [['markdown', { type: 'exportMarkdown' }], ['html', { type: 'exportHtml' }], ['path', { type: 'copyPath' }]] as const) {
      const copy = await call(RPC_CHANNELS.sessions.GET_COPY, {}, 'written-in', as)
      expect(copy).toMatchObject({ success: true })
      expect(withoutDays(copy)).toEqual(withoutDays(await call(RPC_CHANNELS.sessions.COMMAND, {}, 'written-in', command)))
    }
    expect(await call(RPC_CHANNELS.sessions.GET_COPY, {}, 'written-in', 'path')).toEqual({ success: true, path: '/sessions/written-in' })
    expect(calls).toEqual([])
  })

  it('says so for a chat that is gone, and knows no other form', async () => {
    const { call } = harness()
    for (const as of ['markdown', 'html']) expect(await call(RPC_CHANNELS.sessions.GET_COPY, {}, 'gone', as)).toEqual({ success: false, error: 'Session gone not found' })
    expect(await call(RPC_CHANNELS.sessions.GET_COPY, {}, 'gone', 'path')).toEqual({ success: false })
    for (const as of [undefined, 'delete', { type: 'rename', name: 'Mine' }]) await expect((async () => call(RPC_CHANNELS.sessions.GET_COPY, {}, 'known', as))()).rejects.toThrow('markdown, html or path')
  })
})

describe('Restore and Edit in the chat of a thread', () => {
  afterEach(resetThreadsServiceForTests)

  it('go to the thread; another chat keeps its own', async () => {
    const { call, calls } = harness()
    const asked: unknown[] = []
    configureThreadsService(() => ({ resolveWorkspaceRoot: () => null }) as never)
    const threads = getThreadsService()
    const outcome = { written: [], deleted: [], skipped: [], failed: [] }
    const ofThread = (name: string) => async (...args: unknown[]) => { asked.push([name, ...args]); return args[1] === 'known' ? outcome : undefined }
    Object.assign(threads, { restoreChat: ofThread('restore'), editChat: ofThread('edit'), previewChatRestore: ofThread('preview') })
    const principal = { sub: 'user-erin', orgId: 'org', workspaceId: 'ws', role: 'editor', name: 'Erin Editor', kind: 'person', tokenId: 't1' } as const
    expect(await call(RPC_CHANNELS.sessions.COMMAND, { principal }, 'known', { type: 'restoreCheckpoint', messageId: 'm1' })).toEqual(outcome)
    expect(await call(RPC_CHANNELS.sessions.COMMAND, { principal }, 'known', { type: 'editCheckpointMessage', messageId: 'm1', text: 'Again' })).toEqual(outcome)
    expect(await call(RPC_CHANNELS.sessions.COMMAND, {}, 'known', { type: 'previewCheckpointRestore', messageId: 'm1' })).toEqual(outcome)
    expect(asked).toEqual([
      ['restore', 'ws', 'known', 'm1', { by: 'user-erin' }],
      ['edit', 'ws', 'known', 'm1', 'Again', { id: 'user-erin', name: 'Erin Editor' }],
      ['preview', 'ws', 'known', 'm1'],
    ])
    expect(calls).toEqual([])
    await call(RPC_CHANNELS.sessions.COMMAND, {}, 'gone', { type: 'restoreCheckpoint', messageId: 'm1' })
    expect(calls).toEqual([{ method: 'restoreCheckpoint', args: ['gone', 'm1', { stopReply: true, by: undefined }] }])
  })
})

describe('A message from the page of a chat', () => {
  afterEach(resetThreadsServiceForTests)
  const principal = { sub: 'user-erin', orgId: 'org', workspaceId: 'ws', role: 'editor', name: 'Erin Editor', kind: 'person', tokenId: 't1' } as const

  it('goes to the thread when the chat is one, and answers once it is in the chat', async () => {
    const { call, calls } = harness()
    configureThreadsService(() => ({ resolveWorkspaceRoot: () => null }) as never)
    let refuse: Error | undefined
    Object.assign(getThreadsService(), {
      sendFromChat: async (_ws: string, sessionId: string, text: string, send: ThreadChatSend) => {
        if (sessionId !== 'known') return false
        if (refuse) throw refuse
        if (text === 'No room') send.notSent(new Error('Its folder did not come back.'))
        else void send.deliver(text, { ...send.options, turnNote: 'From the thread' })
        return true
      },
    })
    const send = (sessionId: string, text: string) => call(RPC_CHANNELS.sessions.SEND_MESSAGE, { principal }, sessionId, text, undefined, undefined, { optimisticMessageId: 'o1' })
    expect(await send('known', 'Leave it out')).toEqual({ accepted: true, messageId: 'm-sent' })
    const author = { id: 'user-erin', name: 'Erin Editor' }
    expect(calls).toEqual([{ method: 'sendMessage', args: ['known', 'Leave it out', { optimisticMessageId: 'o1', author, turnNote: 'From the thread' }] }])
    expect(await send('gone', 'Hello')).toEqual({ accepted: true, messageId: 'm-sent' })
    expect(calls.at(-1)).toEqual({ method: 'sendMessage', args: ['gone', 'Hello', { optimisticMessageId: 'o1', author }] })

    await expect(send('known', 'No room')).rejects.toThrow('Its folder did not come back.')
    refuse = new Error('This thread reached its budget.')
    await expect(send('known', 'More')).rejects.toThrow('reached its budget')
    expect(calls).toHaveLength(2)
  })
})

describe('sessions:runUtilityCompletion', () => {
  it('runs the prompt in the workspace on the given connection and model', async () => {
    const { call, calls } = harness()
    expect(await call(RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION, {}, 'ws', 'Translate: hi', { llmConnection: 'claude-max', model: 'claude-opus-5-5' })).toBe('done')
    expect(calls).toEqual([{ method: 'runUtilityCompletion', args: ['ws', 'Translate: hi', { llmConnection: 'claude-max', model: 'claude-opus-5-5' }] }])
  })

  it('passes only string options on', async () => {
    const { call, calls } = harness()
    await call(RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION, {}, 'ws', 'Shorter: hi', { llmConnection: 42, model: '' })
    expect(calls[0]?.args[2]).toEqual({ llmConnection: undefined, model: undefined })
  })

  it('refuses an empty or oversized prompt before any model runs', async () => {
    const { call, calls } = harness()
    await expect(call(RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION, {}, 'ws', '   ')).rejects.toThrow('The prompt is empty.')
    await expect(call(RPC_CHANNELS.sessions.RUN_UTILITY_COMPLETION, {}, 'ws', 'x'.repeat(50_001))).rejects.toThrow('too long')
    expect(calls).toEqual([])
  })
})
