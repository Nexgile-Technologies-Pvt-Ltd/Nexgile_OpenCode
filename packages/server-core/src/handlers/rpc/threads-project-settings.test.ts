import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject, loadProject } from '@nexgile/shared/projects'
import type { ProjectThreadSettings } from '@nexgile/shared/threads/project-settings'
import type { ProjectThreadsSettingsInfo } from '@nexgile/shared/threads/types'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerThreadsHandlers } from './threads'
import { registerProjectsHandlers } from './projects'
import { registerSourcesHandlers } from './sources'
import { startProjectsInBackground } from './threads-background'
import { getThreadsService, resetThreadsServiceForTests, threadsServiceStarted } from '../../threads/service'
import { readProjectChat, readThreadsIndex } from '@nexgile/shared/threads'
import type { SessionCompletionEvent } from '../../sessions/SessionManager'

// THR-21 (#162): Project settings for threads over the threads channel. Only
// threads:updateProjectSettings writes them (projects:update leaves them alone), a bad value is
// refused, and the project's change is pushed; the settings info says whether keep awake works.

const WORKSPACE_ID = 'ws-thr21-test'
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
  registerSourcesHandlers(server, deps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    return handler(ctx, ...args)
  }
  return { call, pushes }
}

describe('project settings for threads (THR-21)', () => {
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
    root = mkdtempSync(join(tmpdir(), 'thr21-ws-'))
    repo = mkdtempSync(join(tmpdir(), 'thr21-repo-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'THR-21 test', slug: 'thr21', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
    writeFileSync(trustFile, JSON.stringify({ folders: [] }))
  })
  afterEach(() => {
    resetThreadsServiceForTests()
    rmSync(root, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  })

  it('saves a change, fills the defaults, and pushes the project change', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const { call, pushes } = harness()
    const saved = await call(RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS, WORKSPACE_ID, project.slug, { verify: true, startPolicy: 'propose' }) as ProjectThreadSettings
    expect(saved.verify).toBe(true)
    expect(saved.startPolicy).toBe('propose')
    expect(saved.keepAwake).toBe(true)
    expect(loadProject(root, project.slug)!.config.threadSettings).toEqual({ verify: true, startPolicy: 'propose' })
    expect(pushes.some(p => p.channel === RPC_CHANNELS.projects.CHANGED)).toBe(true)
    // null puts a field back to its default
    await call(RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS, WORKSPACE_ID, project.id, { verify: null })
    expect(loadProject(root, project.slug)!.config.threadSettings).toEqual({ startPolicy: 'propose' })
  })

  it('refuses a bad value and saves nothing', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const { call } = harness()
    await expect(call(RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS, WORKSPACE_ID, project.slug, { approvals: { commands: ['npm test', 'git push *'] } })).rejects.toThrow(/force-pushing/)
    await expect(call(RPC_CHANNELS.threads.UPDATE_PROJECT_SETTINGS, WORKSPACE_ID, project.slug, { threadsAtOnce: 0 })).rejects.toThrow()
    expect(loadProject(root, project.slug)!.config.threadSettings).toBeUndefined()
  })

  it('projects:update never writes the thread settings', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const { call } = harness()
    await call(RPC_CHANNELS.projects.UPDATE, WORKSPACE_ID, project.slug, { name: 'Shop 2', threadSettings: { approvals: { autoMode: false } } })
    const config = loadProject(root, project.slug)!.config
    expect(config.name).toBe('Shop 2')
    expect(config.threadSettings).toBeUndefined()
  })

  // A Queued thread waits for the cost limit and for the project's (trusted) folder. Each used to be
  // changed without anybody looking again: the thread stayed Queued until the page was next opened.
  it('starts what waited once the cost limit or the folder changes, and for no other change', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const { call } = harness()
    const scheduled: string[] = []
    getThreadsService().runner.schedule = async (_workspaceId, projectId) => { scheduled.push(projectId) }
    await call(RPC_CHANNELS.projects.UPDATE, WORKSPACE_ID, project.slug, { name: 'Shop 2' })
    expect(scheduled).toEqual([])
    await call(RPC_CHANNELS.projects.UPDATE, WORKSPACE_ID, project.slug, { costLimitUsd: null })
    await call(RPC_CHANNELS.projects.UPDATE, WORKSPACE_ID, project.slug, { workingDirectory: repo })
    expect(scheduled).toEqual([project.id, project.id])
    await call(RPC_CHANNELS.trust.ADD, repo)
    expect(scheduled).toEqual([project.id, project.id, project.id])
  })

  // AUT-1: a workspace that was killed with 137 Queued threads stayed shut for everybody until the last of them had started
  it('a cloud workspace that starts waits for the threads that a stop cut off, not for the line of Queued ones', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    harness()
    const { runner, coordinator } = getThreadsService()
    const done: string[] = []
    const note = (what: string, projectId: string) => { if (projectId === project.id) done.push(what) }
    runner.markCutOff = async (_workspaceId, projectId) => { note('cut off', projectId) }
    runner.schedule = (_workspaceId, projectId) => { note('queued', projectId); return new Promise(() => {}) }
    coordinator.resume = (_workspaceId, projectId) => { note('coordinator', projectId) }
    const { projects, failed } = await startProjectsInBackground()
    expect(projects.map(p => p.projectId)).toContain(project.id)
    expect(failed).toEqual([])
    expect(done).toEqual(['cut off', 'queued', 'coordinator'])
  })

  it("says whether keep awake works here and the folder's kind", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const { call } = harness()
    const info = await call(RPC_CHANNELS.threads.GET_SETTINGS_INFO, WORKSPACE_ID, project.slug) as ProjectThreadsSettingsInfo
    // A host without the desktop app's power manager (this test, a headless server) cannot.
    expect(info.keepAwakeAvailable).toBe(false)
    expect(info.folder).toEqual({ path: repo, isGit: false })
    mkdirSync(join(repo, '.git'))
    const again = await call(RPC_CHANNELS.threads.GET_SETTINGS_INFO, WORKSPACE_ID, project.slug) as ProjectThreadsSettingsInfo
    expect(again.folder?.isGit).toBe(true)
  })

  it('measures no worktrees for a project whose threads have none', async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const { call } = harness()
    expect(await call(RPC_CHANNELS.threads.MEASURE_WORKTREES, WORKSPACE_ID, project.slug)).toEqual({ bytes: 0, worktrees: 0 })
  })

  it("restarts the project's coordinator: the chat says so", async () => {
    const project = createProject(root, { name: 'Shop', workingDirectory: repo })
    const { manager } = fakeSessionManager('Hello.')
    const { call } = harness(manager)
    await call(RPC_CHANNELS.threads.RESTART_COORDINATOR, WORKSPACE_ID, project.slug)
    const chat = readProjectChat(root, project.slug)
    expect(chat.map(e => (e.kind === 'event' ? e.event : e.kind))).toEqual(['coordinator_restarted'])
    expect(readThreadsIndex(root, project.slug).coordinatorSessionId).toBeUndefined()
    expect(getThreadsService().coordinator.isWorking(project.id)).toBe(false)
  })
})
