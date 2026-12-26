import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { ArtifactAskToChangeResult } from '@nexgile/shared/artifacts/selection'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerArtifactsHandlers } from './artifacts'
import { getArtifactService, type ArtifactWriter } from '../../artifacts/service'
import { clearSelectionGuards, selectionGuardFor } from '../../artifacts/selection-guards'
import { configureThreadsService, getThreadsService, resetThreadsServiceForTests, type ThreadsServiceHost } from '../../threads/service'

// ART-49 (#282): Ask to change a selected part goes to whoever may change the artifact (ART-24),
// with the selected part as the turn's data, and holds that session's edits to the part.

const WORKSPACE_ID = 'ws-art49-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null
let root: string

const DOC = '# Notes\n\n## Introduction\n\nThis release brings faster sync.\n\n## Setup\n\nInstall the app.\n'

interface Sent { sessionId: string; text: string; options: Record<string, unknown> | undefined }

function harness(sessions: Set<string>) {
  const sent: Sent[] = []
  const created: string[] = []
  const manager = {
    getSession: async (id: string) => (sessions.has(id) ? { id } : null),
    createSession: async () => {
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
  const ask = (request: unknown) => handlers.get(RPC_CHANNELS.artifacts.ASK_TO_CHANGE)!(ctx, WORKSPACE_ID, request) as Promise<ArtifactAskToChangeResult>
  return { ask, sent, created }
}

async function create(writer: ArtifactWriter, content = DOC, type: 'doc' | 'slides' = 'doc'): Promise<string> {
  const written = await getArtifactService().create({ id: WORKSPACE_ID, rootPath: root }, { type, name: 'Release notes', description: 'Notes.', icon: 'doc', content }, writer)
  return written.config.id
}

const heading = { kind: 'text', text: 'Introduction', occurrence: 0 }

describe('artifacts:askToChange (ART-49)', () => {
  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })
  beforeEach(() => {
    clearSelectionGuards()
    resetThreadsServiceForTests()
    root = mkdtempSync(join(tmpdir(), 'art49-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'ART-49 test', slug: 'art49', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
  })
  afterEach(() => {
    clearSelectionGuards()
    resetThreadsServiceForTests()
    rmSync(root, { recursive: true, force: true })
  })

  it('sends the request to the chat that owns the artifact, with the part as data, and holds its edits', async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'chat-1' } })
    const { ask, sent } = harness(new Set(['chat-1', 'chat-2']))
    const result = await ask({ id, version: 1, selection: heading, instruction: 'Reword it as "What is new"', fromSessionId: 'chat-2' })
    expect(result).toEqual({ sentTo: { kind: 'chat', sessionId: 'chat-1' }, where: 'line 3' })
    expect(sent).toHaveLength(1)
    expect(sent[0]!.sessionId).toBe('chat-1')
    expect(sent[0]!.text).toBe('> Introduction\n\nIn "Release notes": Reword it as "What is new"')
    const note = String(sent[0]!.options!.turnNote)
    expect(note).toContain(`<artifact_selection id="${id}" version="1" type="doc" where="line 3">`)
    expect(note).toContain('<selected_part>\n## Introduction\n</selected_part>')
    const guard = selectionGuardFor('chat-1', root, id)
    expect(guard?.id).toBe(sent[0]!.options!.artifactSelectionId as string)
    expect(guard?.guard).toEqual({ kind: 'range', start: DOC.indexOf('## Introduction'), end: DOC.indexOf('## Introduction') + 15 })
  })

  it("sends a request about the person's own artifact to the chat it is open beside, else to a new chat", async () => {
    const id = await create({ kind: 'user' })
    const beside = harness(new Set(['chat-2']))
    expect((await beside.ask({ id, version: 1, selection: heading, instruction: 'Shorter', fromSessionId: 'chat-2' })).sentTo).toEqual({ kind: 'chat', sessionId: 'chat-2' })
    const alone = harness(new Set())
    expect((await alone.ask({ id, version: 1, selection: heading, instruction: 'Shorter' })).sentTo).toEqual({ kind: 'chat', sessionId: 'new-1', created: true })
    expect(alone.created).toEqual(['new-1'])
  })

  it('refuses when the owning chat is gone, the version is not the latest, the text is gone, or there is no instruction', async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'gone' } })
    const { ask, sent } = harness(new Set())
    await expect(ask({ id, version: 1, selection: heading, instruction: 'x' })).rejects.toThrow(/no longer exists/)
    await getArtifactService().update({ id: WORKSPACE_ID, rootPath: root }, id, { base: 1, content: DOC.replace('sync', 'saves') }, { kind: 'user' })
    await expect(ask({ id, version: 1, selection: heading, instruction: 'x' })).rejects.toThrow(/You are looking at version 1; the latest is 2/)
    await expect(ask({ id, version: 2, selection: { kind: 'text', text: 'Nowhere' }, instruction: 'x' })).rejects.toThrow(/not in this version/)
    await expect(ask({ id, version: 2, selection: heading, instruction: '   ' })).rejects.toThrow(/Say what to change/)
    await expect(ask({ id, version: 2, selection: { kind: 'html' }, instruction: 'x' })).rejects.toThrow(/Select part/)
    expect(sent).toHaveLength(0)
  })

  it("sends a thread's artifact to the thread, with the note and the guard's id", async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'thread-session', thread: { projectId: 'p1', threadId: 't1' } } })
    configureThreadsService(() => ({}) as ThreadsServiceHost)
    const threads = getThreadsService()
    const calls: unknown[][] = []
    threads.refuseElsewhere = () => {}
    threads.sendToThread = async (...args: unknown[]) => { calls.push(args); return 'resumed' as const }
    const { ask } = harness(new Set())
    const result = await ask({ id, version: 1, selection: heading, instruction: 'Shorter' })
    expect(result.sentTo).toEqual({ kind: 'thread', projectId: 'p1', threadId: 't1', sessionId: 'thread-session' })
    expect(calls).toHaveLength(1)
    const [, project, thread, text, extra] = calls[0] as [string, string, string, string, { turnNote: string; artifactSelectionId: string }]
    expect([project, thread, text]).toEqual(['p1', 't1', '> Introduction\n\nIn "Release notes": Shorter'])
    expect(extra.turnNote).toContain('<artifact_selection')
    expect(selectionGuardFor('thread-session', root, id)?.id).toBe(extra.artifactSelectionId)
  })

  it("posts a project chat's artifact to its coordinator with the part, held through its wakes", async () => {
    const id = await create({ kind: 'agent', facts: { sessionId: 'coord-session', coordinatorOf: 'p1' } })
    configureThreadsService(() => ({}) as ThreadsServiceHost)
    const threads = getThreadsService()
    const posted: string[] = []
    threads.refuseElsewhere = () => {}
    Object.defineProperty(threads, 'coordinator', { value: { postMessage: (_ws: string, _p: string, text: string) => { posted.push(text); return {} } } })
    const { ask } = harness(new Set())
    expect((await ask({ id, version: 1, selection: heading, instruction: 'Shorter' })).sentTo).toEqual({ kind: 'coordinator', projectId: 'p1' })
    expect(posted[0]).toContain('In "Release notes": Shorter')
    expect(posted[0]).toContain('```\n## Introduction\n```')
    expect(posted[0]).toContain('update_artifact (base 1)')
    expect(selectionGuardFor('coord-session', root, id)?.holdsThroughMessages).toBe(true)
  })
})
