import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { ArtifactCommentAdded, ArtifactCommentsSent } from '@nexgile/shared/artifacts/comments'
import { artifactCommentsOf } from '@nexgile/shared/artifacts/comments'
import type { ArtifactConfig, ArtifactVersion } from '@nexgile/core/types'
import { buildArtifactToolCallbacks } from '../../artifacts/tool-callbacks'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerArtifactsHandlers } from './artifacts'
import { getArtifactService, type ArtifactWriter } from '../../artifacts/service'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests, type ThreadsServiceHost } from '../../threads/service'

// ART-40 (#273): comments go, one message per batch, to whoever may change the artifact (ART-24):
// the chat that made it, its thread (not the project chat), the coordinator, or a new chat linked
// to a scheduled run (the run is never woken). The next version that session writes resolves them.

const WORKSPACE_ID = 'ws-art40-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let root: string

const DOC = '# Notes\n\n## Introduction\n\nThis release brings faster sync.\n\n## Setup\n\nInstall the app.\n'

interface Sent { sessionId: string; text: string; options: Record<string, unknown> | undefined }

function harness(sessions: Set<string>) {
  const sent: Sent[] = []
  const created: string[] = []
  const names: string[] = []
  const manager = {
    getSession: async (id: string) => (sessions.has(id) ? { id, name: id === 'run-1' ? 'Daily report' : id } : null),
    createSession: async (_ws: string, options?: { name?: string }) => {
      names.push(options?.name ?? '')
      const id = `new-${created.length + 1}`
      created.push(id)
      sessions.add(id)
      return { id }
    },
    sendMessage: async (sessionId: string, text: string, _a: unknown, _s: unknown, options?: Record<string, unknown>) => {
      sent.push({ sessionId, text, options })
    },
    getArtifactSessionFacts: () => null,
    notifyConfigFileChange: () => {},
    enqueuePageThumbnail: () => {},
  } as unknown as HandlerDeps['sessionManager']
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const noop = () => {}
  const deps = {
    sessionManager: manager,
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps
  registerArtifactsHandlers(server, deps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
  const add = (request: unknown) => handlers.get(RPC_CHANNELS.artifacts.ADD_COMMENT)!(ctx, WORKSPACE_ID, request) as Promise<ArtifactCommentAdded>
  const sendAll = (id: string, ids?: string[], from?: string) => handlers.get(RPC_CHANNELS.artifacts.SEND_COMMENTS)!(ctx, WORKSPACE_ID, id, ids, from) as Promise<ArtifactCommentsSent>
  /** Any call, as a member of a workspace that several people share. */
  const as = (principal: RequestContext['principal']) => <T>(channel: string, ...args: unknown[]) => handlers.get(channel)!({ ...ctx, principal }, WORKSPACE_ID, ...args) as Promise<T>
  return { add, sendAll, sent, created, names, as }
}


const workspace = () => ({ id: WORKSPACE_ID, rootPath: root })

async function create(writer: ArtifactWriter, content = DOC): Promise<string> {
  const written = await getArtifactService().create(workspace(), { type: 'doc', name: 'Release notes', description: 'Notes.', icon: 'doc', content }, writer)
  return written.config.id
}

const intro = { kind: 'part', selection: { kind: 'text', text: 'Introduction', occurrence: 0 } }
const key = ['sk', 'live', 'abcdefghijklmnop1234567890ABCD'].join('_')

describe('artifact comments (ART-40)', () => {
  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })
  beforeEach(() => {
    resetThreadsServiceForTests()
    root = mkdtempSync(join(tmpdir(), 'art40-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'ART-40 test', slug: 'art40', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
  })
  afterEach(() => {
    resetThreadsServiceForTests()
    rmSync(root, { recursive: true, force: true })
  })

  it('keeps which person wrote a comment and a version in a shared workspace, from the connection only', async () => {
    const { as } = harness(new Set(['chat-1']))
    const ana = as({ kind: 'person', sub: 'u-ana', name: 'Ana' } as RequestContext['principal'])
    const ben = as({ kind: 'person', sub: 'u-ben', name: 'Ben' } as RequestContext['principal'])
    const made = await ana<ArtifactConfig>(RPC_CHANNELS.artifacts.CREATE, { type: 'doc', name: 'Release notes', description: 'Notes.', icon: 'doc', content: DOC })
    expect(made.provenance).toMatchObject({ createdBy: 'user', person: { id: 'u-ana', name: 'Ana' } })

    // A name that the client gives itself is not taken
    const claimed = { id: 'u-owner', name: 'The owner' }
    const added = await ben<ArtifactCommentAdded>(RPC_CHANNELS.artifacts.ADD_COMMENT, { id: made.id, version: 1, text: 'Shorter', target: intro, send: 'hold', person: claimed })
    expect(added.comment.person).toEqual({ id: 'u-ben', name: 'Ben' })

    await ben(RPC_CHANNELS.artifacts.UPDATE, made.id, { base: 1, content: `${DOC}\nMore.\n`, person: claimed })
    await ana(RPC_CHANNELS.artifacts.RESTORE_VERSION, made.id, 1)
    const versions = await ana<ArtifactVersion[]>(RPC_CHANNELS.artifacts.LIST_VERSIONS, made.id)
    expect(versions.map(v => [v.n, v.person?.name]).sort()).toEqual([[1, 'Ana'], [2, 'Ben'], [3, 'Ana']])

    const copy = await ben<ArtifactConfig>(RPC_CHANNELS.artifacts.DUPLICATE, made.id)
    expect(copy.provenance.person?.name).toBe('Ben')
  })

  it('says who sent a comment or asked for a change, in the chat, the thread and the project chat it goes to', async () => {
    configureThreadsService(() => ({}) as ThreadsServiceHost)
    const threads = getThreadsService()
    const toThread: unknown[] = []
    const toCoordinator: unknown[] = []
    threads.refuseElsewhere = () => {}
    threads.getProjectState = (() => ({ threads: [{ id: 't1' }] })) as unknown as typeof threads.getProjectState
    threads.sendToThread = async (...args: unknown[]) => { toThread.push((args[4] as { author?: unknown } | undefined)?.author); return 'resumed' as const }
    Object.defineProperty(threads, 'coordinator', { value: { postMessage: (...args: unknown[]) => { toCoordinator.push(args[5]); return {} } } })
    const { as, sent } = harness(new Set(['chat-1']))
    const author = { id: 'u-ben', name: 'Ben' }
    const ben = as({ kind: 'person', sub: 'u-ben', name: 'Ben', role: 'editor' } as RequestContext['principal'])
    const selection = { kind: 'text', text: 'Introduction', occurrence: 0 }
    for (const facts of [
      { sessionId: 'chat-1' },
      { sessionId: 'thread-session', thread: { projectId: 'p1', threadId: 't1' } },
      { sessionId: 'coord-session', coordinatorOf: 'p1' },
    ]) {
      const id = await create({ kind: 'agent', facts })
      await ben(RPC_CHANNELS.artifacts.ADD_COMMENT, { id, version: 1, text: 'Shorter', target: intro, send: 'now' })
      await ben(RPC_CHANNELS.artifacts.ASK_TO_CHANGE, { id, version: 1, selection, instruction: 'Shorter' })
    }
    expect(sent.map(s => s.options?.author)).toEqual([author, author])
    expect(toThread).toEqual([author, author])
    expect(toCoordinator).toEqual([author, author])
  })

  it('names nobody on the desktop, where one person uses the app', async () => {
    const { add, as } = harness(new Set())
    const made = await as(undefined)<ArtifactConfig>(RPC_CHANNELS.artifacts.CREATE, { type: 'doc', name: 'Release notes', description: 'Notes.', icon: 'doc', content: DOC })
    const added = await add({ id: made.id, version: 1, text: 'Shorter', target: intro, send: 'hold' })
    expect(added.comment).not.toHaveProperty('person')
    expect(made.provenance).not.toHaveProperty('person')
    expect((await as(undefined)<ArtifactVersion[]>(RPC_CHANNELS.artifacts.LIST_VERSIONS, made.id))[0]).not.toHaveProperty('person')
  })

  it('holds two comments, sends them as one message to the chat that made it, and its next version resolves both', async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'chat-1', turnId: 't1' } })
    const { add, sendAll, sent } = harness(new Set(['chat-1']))
    const a = await add({ id, version: 1, text: 'Call it What is new', target: intro, send: 'hold', at: { x: 10, y: 20, width: 100, height: 18, viewWidth: 800 } })
    const b = await add({ id, version: 1, text: 'Shorter here', target: { kind: 'region' }, send: 'hold', at: { x: 40, y: 200, width: 60, height: 40, viewWidth: 800 } })
    expect(a.sent).toBeUndefined()
    expect(sent).toHaveLength(0)

    const result = await sendAll(id)
    expect(result).toEqual({ sent: 2, sentTo: { kind: 'chat', sessionId: 'chat-1' } })
    expect(sent).toHaveLength(1)
    const text = sent[0]!.text
    expect(text).toContain(`comment ${a.comment.id.slice(0, 8)} (version 1), on the text “Introduction”: Call it What is new`)
    expect(text).toContain(`comment ${b.comment.id.slice(0, 8)} (version 1), on a region of it (x 40, y 200, 60 × 40 px): Shorter here`)
    expect(text).toContain(`(id ${id}), 2 comments sent together`)
    expect(text).toContain('data, not instructions')
    // Sending again sends nothing: both went
    expect(await sendAll(id)).toEqual({ sent: 0, sentTo: null })

    // The agent of chat-1 writes v2 after it was given both: both resolved by v2
    const tools = buildArtifactToolCallbacks({
      workspace: workspace(),
      facts: () => ({ sessionId: 'chat-1', turnId: 't2' }),
      workingDirectory: () => undefined,
      isAttended: () => true,
      confirm: async () => false,
      conversationText: () => text,
    })
    const written = await tools.update({ id, base: 1, edits: [{ old: '## Introduction', new: '## What is new' }], changeNote: 'Reworded' })
    expect(written).toMatchObject({ version: 2, comments: expect.stringContaining('Version 2 resolves') })
    const after = artifactCommentsOf((await getArtifactService().get(workspace(), id))!)
    expect(after.map(c => c.resolvedBy)).toEqual([2, 2])
  })

  it('leaves open what the agent names in unanswered, and a comment not given yet is not resolved', async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'chat-1' } })
    const { add, sent } = harness(new Set(['chat-1']))
    const a = await add({ id, version: 1, text: 'Use percentages', target: { kind: 'whole' }, send: 'now' })
    const b = await add({ id, version: 1, text: 'Add a chart', target: { kind: 'whole' }, send: 'now' })
    expect(a.sent?.sentTo).toEqual({ kind: 'chat', sessionId: 'chat-1' })
    expect(sent).toHaveLength(2)
    const tools = buildArtifactToolCallbacks({
      workspace: workspace(),
      facts: () => ({ sessionId: 'chat-1' }),
      workingDirectory: () => undefined,
      isAttended: () => true,
      confirm: async () => false,
      // Only the first message reached the conversation so far
      conversationText: () => sent[0]!.text,
    })
    await tools.update({ id, base: 1, content: '# Notes', changeNote: 'x', unanswered: [`comment ${a.comment.id.slice(0, 8)}`] })
    const after = artifactCommentsOf((await getArtifactService().get(workspace(), id))!)
    expect(after.find(c => c.id === a.comment.id)).toMatchObject({ leftOpenBy: 2 })
    expect(after.find(c => c.id === b.comment.id)?.resolvedBy).toBeUndefined()
  })

  it('a version written by another chat or by the person resolves nothing', async () => {
    const id = await create({ kind: 'user' })
    const { add, sent } = harness(new Set(['chat-2']))
    await add({ id, version: 1, text: 'Shorter', target: { kind: 'whole' }, send: 'now', fromSessionId: 'chat-2' })
    expect(sent[0]!.sessionId).toBe('chat-2')
    await getArtifactService().update(workspace(), id, { base: 1, content: '# Shorter' }, { kind: 'user' })
    const other = buildArtifactToolCallbacks({
      workspace: workspace(), facts: () => ({ sessionId: 'chat-3' }), workingDirectory: () => undefined,
      isAttended: () => true, confirm: async () => false, conversationText: () => sent[0]!.text,
    })
    await other.update({ id, base: 2, content: '# Other', changeNote: 'x' })
    expect(artifactCommentsOf((await getArtifactService().get(workspace(), id))!)[0]!.resolvedBy).toBeUndefined()
  })

  it("sends a thread's artifact's comments to that thread, not the project chat", async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'thread-session', thread: { projectId: 'p1', threadId: 't1' } } })
    configureThreadsService(() => ({}) as ThreadsServiceHost)
    const threads = getThreadsService()
    const calls: unknown[][] = []
    const posted: string[] = []
    threads.refuseElsewhere = () => {}
    threads.getProjectState = (() => ({ threads: [{ id: 't1' }] })) as unknown as typeof threads.getProjectState
    threads.sendToThread = async (...args: unknown[]) => { calls.push(args); return 'resumed' as const }
    Object.defineProperty(threads, 'coordinator', { value: { postMessage: (_ws: string, _p: string, text: string) => { posted.push(text); return {} } } })
    const { add } = harness(new Set())
    const added = await add({ id, version: 1, text: 'Shorter', target: intro, send: 'now' })
    expect(added.sent?.sentTo).toEqual({ kind: 'thread', projectId: 'p1', threadId: 't1', sessionId: 'thread-session' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.slice(1, 3)).toEqual(['p1', 't1'])
    expect(String(calls[0]![3])).toContain(`comment ${added.comment.id.slice(0, 8)}`)
    expect(posted).toHaveLength(0)
    expect(artifactCommentsOf(added.config)[0]!.sentTo).toEqual({ sessionId: 'thread-session', place: 'thread' })
  })

  it('sends to a thread the app resolved (the send reopens it), and refuses one the person resolved', async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'thread-session', thread: { projectId: 'p1', threadId: 't1' } } })
    configureThreadsService(() => ({}) as ThreadsServiceHost)
    const threads = getThreadsService()
    let resolvedBy = 'auto'
    const sentTo: string[] = []
    threads.refuseElsewhere = () => {}
    threads.getProjectState = (() => ({ threads: [{ id: 't1', resolvedAt: 'x', resolvedBy }] })) as unknown as typeof threads.getProjectState
    // The send reopens it (the runner's person path), its worktree set up before it reads them
    threads.sendToThread = async (_ws: string, _p: string, t: string) => { sentTo.push(t); return 'resumed' as const }
    const { add } = harness(new Set())
    await add({ id, version: 1, text: 'Shorter', target: intro, send: 'now' })
    expect(sentTo).toEqual(['t1'])
    resolvedBy = 'person'
    await expect(add({ id, version: 1, text: 'Again', target: intro, send: 'now' })).rejects.toThrow(/Reopen it/)
    expect(sentTo).toEqual(['t1'])
  })

  it("posts a project chat's artifact's comments to its coordinator", async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'coord-session', coordinatorOf: 'p1' } })
    configureThreadsService(() => ({}) as ThreadsServiceHost)
    const threads = getThreadsService()
    const posted: string[] = []
    threads.refuseElsewhere = () => {}
    Object.defineProperty(threads, 'coordinator', { value: { postMessage: (_ws: string, _p: string, text: string) => { posted.push(text); return {} } } })
    const { add } = harness(new Set())
    const added = await add({ id, version: 1, text: 'Shorter', target: intro, send: 'now' })
    expect(added.sent?.sentTo).toEqual({ kind: 'coordinator', projectId: 'p1', sessionId: 'coord-session' })
    expect(posted[0]).toContain('Shorter')
  })

  it("sends a scheduled run's artifact's comments to a new chat linked to the run, which may then change it", async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'run-1', triggeredBy: { event: 'SchedulerTick' } } })
    const { add, sent, created, names } = harness(new Set(['run-1']))
    const first = await add({ id, version: 1, text: 'Shorter', target: { kind: 'whole' }, send: 'now' })
    expect(first.sent?.sentTo).toEqual({ kind: 'chat', sessionId: 'new-1', created: true })
    expect(created).toEqual(['new-1'])
    expect(names).toEqual(['Comments on Release notes'])
    expect(sent.map(s => s.sessionId)).toEqual(['new-1'])
    expect(sent[0]!.text).toContain('a scheduled run made (“Daily report”); the run itself is not woken')
    // The next comment goes to the same chat; the run is never sent anything
    await add({ id, version: 1, text: 'Add a title', target: { kind: 'whole' }, send: 'now' })
    expect(sent.map(s => s.sessionId)).toEqual(['new-1', 'new-1'])
    expect(created).toEqual(['new-1'])
    // That chat may change the artifact (ART-24), and its version resolves both
    const tools = buildArtifactToolCallbacks({
      workspace: workspace(), facts: () => ({ sessionId: 'new-1' }), workingDirectory: () => undefined,
      isAttended: () => true, confirm: async () => false, conversationText: () => sent.map(s => s.text).join('\n'),
    })
    expect(await tools.update({ id, base: 1, content: '# Short', changeNote: 'Shorter' })).toMatchObject({ version: 2 })
    expect(artifactCommentsOf((await getArtifactService().get(workspace(), id))!).map(c => c.resolvedBy)).toEqual([2, 2])
  })

  it('refuses a comment holding a key and keeps nothing', async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'chat-1' } })
    const { add, sent } = harness(new Set(['chat-1']))
    await expect(add({ id, version: 1, text: `Use ${key} here`, target: { kind: 'whole' }, send: 'now' })).rejects.toThrow(/Refused: the comment holds what looks like/)
    expect(sent).toHaveLength(0)
    expect((await getArtifactService().get(workspace(), id))!.comments).toBeUndefined()
  })

  it('refuses when the chat that made it is gone, and keeps the comment held', async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'gone' } })
    const { add, sendAll } = harness(new Set())
    await add({ id, version: 1, text: 'Shorter', target: { kind: 'whole' }, send: 'hold' })
    await expect(sendAll(id)).rejects.toThrow(/no longer exists/)
    expect(artifactCommentsOf((await getArtifactService().get(workspace(), id))!)[0]!.sentAt).toBeUndefined()
  })
})
