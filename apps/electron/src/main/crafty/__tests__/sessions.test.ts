import { afterAll, afterEach, describe, expect, it, mock } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Workspace } from '@nexgile/core/types'
import { listLabelsFlat } from '@nexgile/shared/labels/storage'
import type { Session } from '@nexgile/shared/protocol'

// Over the real logger, so its other exports stay for the files that import it later in the run (DSK-13)
const actualLogger = { ...(await import('../../logger')) }
mock.module('../../logger', () => {
  const stubLog = { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} }
  return {
    ...actualLogger,
    mainLog: stubLog,
    sessionLog: stubLog,
    handlerLog: stubLog,
    windowLog: stubLog,
    agentLog: stubLog,
    searchLog: stubLog,
    isDebugMode: false,
    getLogFilePath: () => '/tmp/main.log',
  }
})
// Put the real module back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('../../logger', () => actualLogger)
})

// This app has no remote workspaces (issue #7): upstream's remoteCraftySessions and its tests are left out
const { localCraftySessions } = await import('../sessions')

const session = (id: string, fields: Partial<Session> = {}): Session => ({
  id,
  workspaceId: 'ws',
  workspaceName: 'Work',
  name: `Session ${id}`,
  preview: undefined,
  lastMessageAt: 10,
  messages: [],
  isProcessing: false,
  ...fields,
}) as Session

describe('localCraftySessions', () => {
  let root: string | null = null
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true })
    root = null
  })

  function fakeManager(all: Session[]) {
    const created: Array<{ workspaceId: string; options: unknown }> = []
    let loaded = false
    const manager = {
      async waitForSessionsLoaded() { loaded = true },
      getSessionSnapshot: (id: string) => (loaded ? all.find(s => s.id === id) ?? null : null),
      getSessions: (workspaceId: string) => all.filter(s => s.workspaceId === workspaceId),
      async createSession(workspaceId: string, options: unknown) {
        created.push({ workspaceId, options })
        return session('new', { workspaceId, thinkingLevel: 'medium' })
      },
      runUtilityCompletion: async (workspaceId: string, prompt: string, options: unknown) => JSON.stringify({ workspaceId, prompt, options }),
    }
    return { created, manager: manager as never }
  }

  const localWorkspace = (rootPath: string) => ({ id: 'ws', name: 'Work', slug: 'work', rootPath, createdAt: 0 }) as Workspace
  /** A new workspace starts with default labels; these are Crafty's (a duplicate would be `nexgile-assist-2`). */
  const craftyLabels = (rootPath: string) => listLabelsFlat(rootPath).filter(label => label.id.startsWith('nexgile-assist'))

  it('finds a target once sessions have loaded, only in its own workspace', async () => {
    const { manager } = fakeManager([session('mine', { workspaceId: 'ws' }), session('theirs', { workspaceId: 'other' })])
    const sessions = localCraftySessions(manager, localWorkspace('/unused'))
    expect((await sessions.find('mine'))?.workspaceId).toBe('ws')
    expect(await sessions.find('theirs')).toBeNull()
  })

  it('lists its sessions that can take questions', async () => {
    const { manager } = fakeManager([
      session('a', { workspaceId: 'ws' }),
      session('hidden', { workspaceId: 'ws', hidden: true }),
      session('b', { workspaceId: 'ws' }),
    ])
    expect((await localCraftySessions(manager, localWorkspace('/unused')).list(10)).map(s => s.sessionId)).toEqual(['a', 'b'])
  })

  it('creates a session labelled nexgile-assist, setting the label up in the workspace', async () => {
    root = mkdtempSync(join(tmpdir(), 'crafty-sessions-'))
    const { created, manager } = fakeManager([])
    const result = await localCraftySessions(manager, localWorkspace(root)).create({ model: 'claude-opus-5-5' })
    expect(created).toEqual([{ workspaceId: 'ws', options: { labels: ['nexgile-assist'], model: 'claude-opus-5-5' } }])
    expect(result).toEqual({ sessionId: 'new', workspaceId: 'ws', llmConnection: undefined, model: undefined, thinkingLevel: 'medium' })
    expect(craftyLabels(root).map(({ id, name, color }) => ({ id, name, color }))).toEqual([{ id: 'nexgile-assist', name: 'Nexgile Assist', color: 'foreground/50' }])
  })

  it('creates the label once, also for two sessions at the same time', async () => {
    root = mkdtempSync(join(tmpdir(), 'crafty-sessions-'))
    const { created, manager } = fakeManager([])
    const sessions = localCraftySessions(manager, localWorkspace(root))
    await Promise.all([sessions.create({}), sessions.create({})])
    await sessions.create({})
    expect(craftyLabels(root).map(label => label.id)).toEqual(['nexgile-assist'])
    expect(created.map(entry => entry.options)).toEqual([{ labels: ['nexgile-assist'] }, { labels: ['nexgile-assist'] }, { labels: ['nexgile-assist'] }])
  })

  it('runs a one-shot with the pick connection and model only', async () => {
    const { manager } = fakeManager([])
    const raw = await localCraftySessions(manager, localWorkspace('/unused')).complete('Shorter: hi', { llmConnection: 'c', model: 'm', thinkingLevel: 'high' })
    expect(JSON.parse(raw)).toEqual({ workspaceId: 'ws', prompt: 'Shorter: hi', options: { llmConnection: 'c', model: 'm' } })
  })
})
