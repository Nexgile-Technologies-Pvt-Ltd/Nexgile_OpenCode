import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject, loadProject, updateProject, addProjectContextUrl } from '@nexgile/shared/projects'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerProjectsHandlers } from './projects'
import { registerAutomationsHandlers } from './automations'

// PRJ-04: Archive hides a project and pauses its scheduled tasks, Unarchive brings it back
// unchanged with each task's previous on/off state, and Delete is refused while archived and
// otherwise removes the project's folder and its scheduled tasks.

const WORKSPACE_ID = 'ws-prj04-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null

function harness() {
  const handlers = new Map<string, HandlerFn>()
  const pushes: string[] = []
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push(channel) { pushes.push(channel) },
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
  registerProjectsHandlers(server, deps)
  registerAutomationsHandlers(server, deps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
  const call = (channel: string, ...args: unknown[]) => {
    const handler = handlers.get(channel)
    if (!handler) throw new Error(`no handler for ${channel}`)
    return handler(ctx, ...args)
  }
  return { call, pushes }
}

describe('project archive, unarchive and delete (PRJ-04)', () => {
  let root: string
  let workDir: string

  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
  })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'prj04-ws-'))
    workDir = mkdtempSync(join(tmpdir(), 'prj04-workdir-'))
    writeFileSync(join(workDir, 'keep.txt'), 'mine')
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'PRJ-04 test', slug: 'prj04', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
    rmSync(workDir, { recursive: true, force: true })
  })

  function seed() {
    const project = createProject(root, { name: 'Release', workingDirectory: workDir, details: 'Use semver' })
    addProjectContextUrl(root, project.slug, { url: 'https://example.com/docs' })
    const other = createProject(root, { name: 'Other' })
    writeFileSync(join(root, 'automations.json'), JSON.stringify({
      version: 2,
      automations: {
        SchedulerTick: [
          { id: 'on1', cron: '0 9 * * *', projectId: project.id, actions: [{ type: 'prompt', prompt: 'a' }] },
          { id: 'off1', cron: '0 9 * * *', projectId: project.id, enabled: false, actions: [{ type: 'prompt', prompt: 'b' }] },
          { id: 'oth1', cron: '0 9 * * *', projectId: other.id, actions: [{ type: 'prompt', prompt: 'c' }] },
          { id: 'ws1', cron: '0 9 * * *', actions: [{ type: 'prompt', prompt: 'd' }] },
        ],
      },
    }, null, 2))
    return { project, other }
  }
  const schedules = () => JSON.parse(readFileSync(join(root, 'automations.json'), 'utf-8')).automations.SchedulerTick as Array<Record<string, unknown>>
  const byId = (id: string) => schedules().find(m => m.id === id)

  it('archive hides the project, keeps its folders and pauses its scheduled tasks', async () => {
    const { project } = seed()
    const { call, pushes } = harness()
    const before = loadProject(root, project.slug)!

    const archived = await call(RPC_CHANNELS.projects.ARCHIVE, WORKSPACE_ID, project.slug) as { archivedAt?: number }
    expect(typeof archived.archivedAt).toBe('number')
    expect(pushes).toContain(RPC_CHANNELS.projects.CHANGED)

    const after = loadProject(root, project.slug)!
    expect(existsSync(after.folderPath)).toBe(true)
    expect(after.config.workingDirectory).toBe(before.config.workingDirectory)
    expect(readFileSync(join(workDir, 'keep.txt'), 'utf-8')).toBe('mine')
    expect(after.config.archivedScheduleStates).toEqual({ on1: true, off1: false })

    expect(byId('on1')!.enabled).toBe(false)
    expect(byId('off1')!.enabled).toBe(false)
    expect(byId('oth1')!.enabled).toBeUndefined()
    expect(byId('ws1')!.enabled).toBeUndefined()
  })

  it('unarchive brings the project back unchanged and restores each task to its previous state', async () => {
    const { project } = seed()
    const { call } = harness()
    const before = loadProject(root, project.slug)!.config

    await call(RPC_CHANNELS.projects.ARCHIVE, WORKSPACE_ID, project.slug)
    await call(RPC_CHANNELS.projects.UNARCHIVE, WORKSPACE_ID, project.slug)

    const after = loadProject(root, project.slug)!.config
    expect(after.archivedAt).toBeUndefined()
    expect(after.archivedScheduleStates).toBeUndefined()
    const { updatedAt: _a, ...beforeRest } = before
    const { updatedAt: _b, ...afterRest } = after
    expect(afterRest).toEqual(beforeRest)

    expect('enabled' in byId('on1')!).toBe(false)
    expect(byId('off1')!.enabled).toBe(false)
  })

  it('refuses to delete an archived project or add a schedule to it', async () => {
    const { project } = seed()
    const { call } = harness()
    await call(RPC_CHANNELS.projects.ARCHIVE, WORKSPACE_ID, project.slug)

    await expect(call(RPC_CHANNELS.projects.DELETE, WORKSPACE_ID, project.slug)).rejects.toThrow('Unarchive')
    expect(existsSync(loadProject(root, project.slug)!.folderPath)).toBe(true)

    await expect(call(RPC_CHANNELS.automations.CREATE_SCHEDULE, {
      workspaceId: WORKSPACE_ID, projectId: project.id, prompt: 'x', cron: '0 9 * * *',
    })).rejects.toThrow('Unarchive')
  })

  it('delete removes the project folder and its scheduled tasks, and leaves the working directory', async () => {
    const { project } = seed()
    const { call } = harness()
    const folder = loadProject(root, project.slug)!.folderPath

    await call(RPC_CHANNELS.projects.DELETE, WORKSPACE_ID, project.slug)

    expect(existsSync(folder)).toBe(false)
    expect(schedules().map(m => m.id)).toEqual(['oth1', 'ws1'])
    expect(readFileSync(join(workDir, 'keep.txt'), 'utf-8')).toBe('mine')
  })

  it('archive and unarchive twice are no-ops', async () => {
    const { project } = seed()
    const { call } = harness()
    await call(RPC_CHANNELS.projects.ARCHIVE, WORKSPACE_ID, project.slug)
    const first = loadProject(root, project.slug)!.config.archivedAt
    await call(RPC_CHANNELS.projects.ARCHIVE, WORKSPACE_ID, project.slug)
    expect(loadProject(root, project.slug)!.config.archivedAt).toBe(first)
    expect(loadProject(root, project.slug)!.config.archivedScheduleStates).toEqual({ on1: true, off1: false })

    updateProject(root, project.slug, {})
    await call(RPC_CHANNELS.projects.UNARCHIVE, WORKSPACE_ID, project.slug)
    await call(RPC_CHANNELS.projects.UNARCHIVE, WORKSPACE_ID, project.slug)
    expect(loadProject(root, project.slug)!.config.archivedAt).toBeUndefined()
  })
})
