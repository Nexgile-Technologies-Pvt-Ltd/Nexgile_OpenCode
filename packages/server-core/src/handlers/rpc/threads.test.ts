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
import { registerProjectsHandlers } from './projects'
import { getThreadsService, resetThreadsServiceForTests, threadsServiceStarted } from '../../threads/service'
import { readProjectChat, readThreadsIndex } from '@nexgile/shared/threads'
import type { SessionCompletionEvent } from '../../sessions/SessionManager'

// THR-01 (#142): the threads channel. Registering it reads nothing (lazy start); the project
// page gets the project's chat and threads from its folder, and whether its folder may take a
// thread (trusted folders, #15); the threads.* settings save and are pushed to every window.

const WORKSPACE_ID = 'ws-thr01-test'
const configFile = join(CONFIG_DIR, 'config.json')
const trustFile = join(CONFIG_DIR, 'trusted-folders.json')
let savedConfig: string | null = null
let savedTrust: string | null = null

/** A session manager whose coordinator answers every wake with `reply`. */
function fakeSessionManager(reply: string) {
  const listeners = new Set<(evt: SessionCompletionEvent) => void>()
  const wakes: string[] = []
  return {
    wakes,
    manager: {
      createSession: async () => ({ id: 'coord-1' }),
      getSession: async () => ({ id: 'coord-1' }),
      sendMessage: async (sessionId: string, message: string) => {
        wakes.push(message)
        queueMicrotask(() => { for (const l of [...listeners]) l({ sessionId, workspaceId: WORKSPACE_ID, reason: 'complete', finalText: reply }) })
      },
      onSessionComplete: (l: (evt: SessionCompletionEvent) => void) => { listeners.add(l); return () => { listeners.delete(l) } },
      onSessionActivity: () => () => {},
    } as unknown as HandlerDeps['sessionManager'],
  }
}

function harness(sessionManager: HandlerDeps['sessionManager'] = {} as HandlerDeps['sessionManager']) {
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
    sessionManager,
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps
  registerThreadsHandlers(server, deps)
  registerProjectsHandlers(server, deps)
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

  // THR-04-14: raising Settings → Workstreams' Threads at once starts the open projects' Queued threads
  // then, not only once a thread stops.
  it('schedules the open projects again when Threads at once changes, and only then', async () => {
    const fake = fakeSessionManager('ok')
    const { call } = harness(fake.manager)
    await call(RPC_CHANNELS.threads.SET_SETTINGS, { exploreOnFirstOpen: false })
    const shop = await call(RPC_CHANNELS.projects.CREATE, WORKSPACE_ID, { name: 'Shop', workingDirectory: repo }) as { id: string; slug: string }
    await call(RPC_CHANNELS.projects.CREATE, WORKSPACE_ID, { name: 'Closed', workingDirectory: repo })
    await call(RPC_CHANNELS.threads.OPEN_PROJECT, WORKSPACE_ID, shop.slug)
    const runner = getThreadsService().runner
    const scheduled: string[] = []
    runner.schedule = async (_workspaceId: string, projectIdOrSlug: string) => { scheduled.push(projectIdOrSlug) }

    await call(RPC_CHANNELS.threads.SET_SETTINGS, { maxAtOnce: 5 })
    // Only the project the app has open; a project nobody opened starts its threads when it opens.
    expect(scheduled).toEqual([shop.id])
    await call(RPC_CHANNELS.threads.SET_SETTINGS, { dailyCap: 50 })
    expect(scheduled).toEqual([shop.id])
  })

  it('does not start the threads service when Threads at once changes before any project opened', async () => {
    const { call } = harness()
    await call(RPC_CHANNELS.threads.SET_SETTINGS, { maxAtOnce: 4 })
    expect(threadsServiceStarted()).toBe(false)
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

  // THR-03 (#144): the project chat's coordinator and a new project's first open.
  it('marks a project made while Threads is on for its first open, and not one made while it is off', async () => {
    const { call } = harness()
    const on = await call(RPC_CHANNELS.projects.CREATE, WORKSPACE_ID, { name: 'On', workingDirectory: repo }) as { slug: string }
    expect(readThreadsIndex(root, on.slug).firstOpenPending).toBe(true)
    await call(RPC_CHANNELS.threads.SET_SETTINGS, { enabled: false })
    const off = await call(RPC_CHANNELS.projects.CREATE, WORKSPACE_ID, { name: 'Off', workingDirectory: repo }) as { slug: string }
    expect(readThreadsIndex(root, off.slug).firstOpenPending).toBeUndefined()
  })

  it('skips first look by default and runs it only when enabled', async () => {
    const fake = fakeSessionManager('Taking a look.')
    const { call } = harness(fake.manager)
    // The coordinator reads only a trusted folder (an untrusted one waits for Trust folder).
    writeFileSync(trustFile, JSON.stringify({ folders: [{ path: repo, addedAt: new Date().toISOString() }] }))
    const later = new Date(Date.now() + 5_000)
    utimesSync(trustFile, later, later)
    const defaultProject = await call(RPC_CHANNELS.projects.CREATE, WORKSPACE_ID, { name: 'Default', workingDirectory: repo }) as { slug: string }
    expect(await call(RPC_CHANNELS.threads.OPEN_PROJECT, WORKSPACE_ID, defaultProject.slug)).toEqual({ firstLook: false })
    expect(readProjectChat(root, defaultProject.slug)).toEqual([])
    expect(fake.wakes).toHaveLength(0)

    await call(RPC_CHANNELS.threads.SET_SETTINGS, { exploreOnFirstOpen: true })
    const looked = await call(RPC_CHANNELS.projects.CREATE, WORKSPACE_ID, { name: 'Looked', workingDirectory: repo }) as { id: string; slug: string }
    expect(await call(RPC_CHANNELS.threads.OPEN_PROJECT, WORKSPACE_ID, looked.slug)).toEqual({ firstLook: true })
    await getThreadsService().coordinator.idle(WORKSPACE_ID, looked.id)
    expect(readProjectChat(root, looked.slug).map(e => e.kind)).toEqual(['event', 'coordinator_message'])
    expect(fake.wakes[0]).toContain('kind="first_open"')

    await call(RPC_CHANNELS.threads.SET_SETTINGS, { exploreOnFirstOpen: false })
    const quiet = await call(RPC_CHANNELS.projects.CREATE, WORKSPACE_ID, { name: 'Quiet', workingDirectory: repo }) as { slug: string }
    expect(await call(RPC_CHANNELS.threads.OPEN_PROJECT, WORKSPACE_ID, quiet.slug)).toEqual({ firstLook: false })
    expect(readProjectChat(root, quiet.slug)).toEqual([])
    expect(fake.wakes).toHaveLength(1)
  })

  it('records the person\'s message and posts the coordinator\'s answer', async () => {
    const fake = fakeSessionManager('It sells things.')
    const { call, pushes } = harness(fake.manager)
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const entry = await call(RPC_CHANNELS.threads.SEND_MESSAGE, WORKSPACE_ID, project.slug, 'What does this project do?') as { id: string }
    await getThreadsService().coordinator.idle(WORKSPACE_ID, project.id)
    const chat = readProjectChat(root, project.slug)
    expect(chat.map(e => e.kind)).toEqual(['user_message', 'coordinator_message'])
    expect(chat[1]).toMatchObject({ text: 'It sells things.', replyTo: entry.id })
    expect(pushes.some(p => p.channel === RPC_CHANNELS.threads.CHANGED)).toBe(true)
    await expect(async () => call(RPC_CHANNELS.threads.SEND_MESSAGE, WORKSPACE_ID, project.slug, '   ')).toThrow()
  })
})
