import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject } from '@nexgile/shared/projects'
import { appendProjectChatEntry, updateThreads } from '@nexgile/shared/threads'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerThreadsHandlers } from './threads'
import { resetThreadsServiceForTests, threadsServiceStarted } from '../../threads/service'

// THR-01 (#142): the threads channel. Registering it reads nothing (lazy start); the project
// page gets the project's chat and threads from its folder, and whether its folder may take a
// thread (trusted folders, #15); the threads.* settings save and are pushed to every window.

const WORKSPACE_ID = 'ws-thr01-test'
const configFile = join(CONFIG_DIR, 'config.json')
const trustFile = join(CONFIG_DIR, 'trusted-folders.json')
let savedConfig: string | null = null
let savedTrust: string | null = null

function harness() {
  const handlers = new Map<string, HandlerFn>()
  const pushes: Array<{ channel: string; args: unknown[] }> = []
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push(channel, _target, ...args) { pushes.push({ channel, args }) },
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const noop = () => {}
  const deps = {
    sessionManager: {} as HandlerDeps['sessionManager'],
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps
  registerThreadsHandlers(server, deps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    return handler(ctx, ...args)
  }
  return { call, pushes }
}

describe('threads channel (THR-01)', () => {
  let root: string
  let repo: string

  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    savedTrust = existsSync(trustFile) ? readFileSync(trustFile, 'utf-8') : null
  })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
    if (savedTrust === null) rmSync(trustFile, { force: true })
    else writeFileSync(trustFile, savedTrust)
  })

  beforeEach(() => {
    resetThreadsServiceForTests()
    root = mkdtempSync(join(tmpdir(), 'thr01-ws-'))
    repo = mkdtempSync(join(tmpdir(), 'thr01-repo-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'THR-01 test', slug: 'thr01', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
    writeFileSync(trustFile, JSON.stringify({ folders: [] }))
  })
  afterEach(() => {
    resetThreadsServiceForTests()
    rmSync(root, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  })

  it('starts nothing at registration, with 10 projects that have threads', () => {
    for (let i = 0; i < 10; i++) {
      const project = createProject(root, { name: `Project ${i}`, workingDirectory: repo })
      updateThreads(root, project.slug, () => [])
      appendProjectChatEntry(root, project.slug, { id: `msg_${i}`, at: new Date().toISOString(), kind: 'user_message', text: 'hi', files: [] })
    }
    const started = performance.now()
    harness()
    const elapsed = performance.now() - started
    expect(threadsServiceStarted()).toBe(false)
    expect(elapsed).toBeLessThan(50)
  })

  it("returns a project's chat and threads and starts the service on first use", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const at = new Date().toISOString()
    appendProjectChatEntry(root, project.slug, { id: 'msg_1', at, kind: 'user_message', text: 'Add a health endpoint', files: [] })
    updateThreads(root, project.slug, threads => {
      threads.push({ id: 'thr_1', title: 'Health endpoint', task: 'Add /health', createdAt: at, folder: repo, isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] })
    })
    const { call } = harness()
    const state = await call(RPC_CHANNELS.threads.GET_PROJECT, WORKSPACE_ID, project.slug) as import('@nexgile/shared/threads/types').ProjectThreadsState
    expect(threadsServiceStarted()).toBe(true)
    expect(state.projectId).toBe(project.id)
    expect(state.chat.map(e => e.id)).toEqual(['msg_1'])
    expect(state.threads.map(t => t.id)).toEqual(['thr_1'])
    // By id too.
    const byId = await call(RPC_CHANNELS.threads.GET_PROJECT, WORKSPACE_ID, project.id) as { projectSlug: string }
    expect(byId.projectSlug).toBe(project.slug)
  })

  it('says whether the folder is trusted, and when there is none', async () => {
    const { call } = harness()
    const withFolder = createProject(root, { name: 'Repo', workingDirectory: repo })
    const withoutFolder = createProject(root, { name: 'Questions' })
    let state = await call(RPC_CHANNELS.threads.GET_PROJECT, WORKSPACE_ID, withFolder.slug) as { folderTrusted: boolean | null; folder: string | null }
    expect(state).toMatchObject({ folderTrusted: false, folder: repo })
    writeFileSync(trustFile, JSON.stringify({ folders: [{ path: repo, addedAt: new Date().toISOString() }] }))
    // The list is cached by mtime: make sure this write reads as a change.
    const later = new Date(Date.now() + 5_000)
    utimesSync(trustFile, later, later)
    state = await call(RPC_CHANNELS.threads.GET_PROJECT, WORKSPACE_ID, withFolder.slug) as typeof state
    expect(state.folderTrusted).toBe(true)
    state = await call(RPC_CHANNELS.threads.GET_PROJECT, WORKSPACE_ID, withoutFolder.slug) as typeof state
    expect(state).toMatchObject({ folderTrusted: null, folder: null })
  })

  it('saves the settings and pushes them to every window', async () => {
    const { call, pushes } = harness()
    expect(await call(RPC_CHANNELS.threads.GET_SETTINGS)).toMatchObject({ enabled: true, maxAtOnce: 3 })
    const next = await call(RPC_CHANNELS.threads.SET_SETTINGS, { enabled: false })
    expect(next).toMatchObject({ enabled: false })
    expect(JSON.parse(readFileSync(configFile, 'utf-8')).threads.enabled).toBe(false)
    expect(pushes).toEqual([{ channel: RPC_CHANNELS.threads.SETTINGS_CHANGED, args: [next] }])
    await expect(async () => call(RPC_CHANNELS.threads.SET_SETTINGS, { maxAtOnce: 0 })).toThrow()
  })

  // THR-02 (#143): each project's line on the Projects page.
  it("counts each project's threads for its row, and marks one whose record cannot be read", async () => {
    const at = new Date().toISOString()
    const base = { task: '', createdAt: at, folder: repo, isolation: 'worktree' as const, waitsFor: [], doneWhen: [], labels: [] }
    const busy = createProject(root, { name: 'Busy', workingDirectory: repo })
    updateThreads(root, busy.slug, () => [
      { ...base, id: 'thr_1', title: 'Working', sessionId: 's1', running: true },
      { ...base, id: 'thr_2', title: 'Queued' },
      { ...base, id: 'thr_3', title: 'Asks', sessionId: 's3', needsYou: true },
      { ...base, id: 'thr_4', title: 'Done', sessionId: 's4', resolvedAt: at },
    ])
    const fresh = createProject(root, { name: 'Fresh' })
    const broken = createProject(root, { name: 'Broken' })
    mkdirSync(join(root, 'projects', broken.slug, 'threads'), { recursive: true })
    writeFileSync(join(root, 'projects', broken.slug, 'threads', 'threads.json'), '{not json')
    const { call } = harness()
    const summaries = await call(RPC_CHANNELS.threads.GET_SUMMARIES, WORKSPACE_ID) as Record<string, import('@nexgile/shared/threads/state').ProjectThreadsSummary>
    expect(summaries[busy.id]).toEqual({ working: 2, needsYou: 1, idle: 0, total: 4 })
    expect(summaries[fresh.id]).toEqual({ working: 0, needsYou: 0, idle: 0, total: 0 })
    expect(summaries[broken.id]).toMatchObject({ unreadable: true })
    // The broken file is left as it was.
    expect(readFileSync(join(root, 'projects', broken.slug, 'threads', 'threads.json'), 'utf-8')).toBe('{not json')
  })

  it('checks the GitHub CLI for New project', async () => {
    const { call } = harness()
    const check = await call(RPC_CHANNELS.threads.CHECK_GITHUB_CLI, WORKSPACE_ID, repo) as import('@nexgile/shared/threads/types').GitHubCliCheck
    // Whatever this machine has: a typed answer, never a throw.
    expect(typeof check.ok).toBe('boolean')
    if (!check.ok) expect(['gh-missing', 'gh-signed-out', 'gh-error']).toContain(check.problem!)
  })
})
