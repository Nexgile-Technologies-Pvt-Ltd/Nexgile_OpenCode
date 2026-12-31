import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { createProject } from '@nexgile/shared/projects'
import { loadAutomationsConfigLenient } from '@nexgile/shared/automations'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerAutomationsHandlers } from './automations'

// COW-02: `/schedule` creates a scheduled task from the composer. Inside a project it belongs
// to the project (as the project page's tasks do); elsewhere it is a workspace scheduled task.

const WORKSPACE_ID = 'ws-cow02-test'
const configFile = join(CONFIG_DIR, 'config.json')
let savedConfig: string | null = null

function harness() {
  const handlers = new Map<string, HandlerFn>()
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push() {},
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const noop = () => {}
  registerAutomationsHandlers(server, {
    sessionManager: {} as HandlerDeps['sessionManager'],
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
  return (input: unknown) => handlers.get(RPC_CHANNELS.automations.CREATE_SCHEDULE)!(ctx, input)
}

describe('automations:createSchedule from /schedule (COW-02)', () => {
  let root: string

  beforeAll(() => { savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cow02-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'COW-02 test', slug: 'cow02', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const scheduled = () => {
    const raw = JSON.parse(readFileSync(join(root, 'automations.json'), 'utf-8'))
    const { config, issues } = loadAutomationsConfigLenient(raw)
    expect(issues).toEqual([])
    return config.automations.SchedulerTick ?? []
  }

  it('AUT-2: adds one without times of its own, and only when that is said', async () => {
    const project = createProject(root, { name: 'Shop' })
    await harness()({ workspaceId: WORKSPACE_ID, projectId: project.id, name: 'Look at the alarm', prompt: 'look', cron: '', noTimes: true })
    expect(scheduled()).toEqual([expect.objectContaining({ name: 'Look at the alarm', projectId: project.id })])
    expect(scheduled()[0]).not.toHaveProperty('cron')
    await expect(harness()({ workspaceId: WORKSPACE_ID, prompt: 'look', cron: '' })).rejects.toThrow('5-field cron')
  })

  it('adds a workspace scheduled task when no project is given', async () => {
    const created = await harness()({ workspaceId: WORKSPACE_ID, prompt: 'summarise new issues', cron: '0 9 * * 1-5', timezone: 'UTC' }) as { id: string }
    expect(scheduled()).toEqual([
      { id: created.id, cron: '0 9 * * 1-5', timezone: 'UTC', actions: [{ type: 'prompt', prompt: 'summarise new issues' }] },
    ])
  })

  it('keeps what a workspace task may do, and refuses full access', async () => {
    await harness()({ workspaceId: WORKSPACE_ID, prompt: 'update the dependencies', cron: '0 2 * * *', permissionMode: 'guarded' })
    expect(scheduled()[0]).toMatchObject({ permissionMode: 'guarded' })
    await expect(harness()({ workspaceId: WORKSPACE_ID, prompt: 'x', cron: '0 2 * * *', permissionMode: 'allow-all' })).rejects.toThrow('Plan or in Auto')
    expect(scheduled()).toHaveLength(1)
  })

  it('binds the task to the project when one is given', async () => {
    const project = createProject(root, { name: 'Release' })
    await harness()({ workspaceId: WORKSPACE_ID, projectId: project.id, name: 'Digest', prompt: 'x', cron: '0 9 * * *' })
    expect(scheduled()[0]).toMatchObject({ name: 'Digest', projectId: project.id })
  })

  it('refuses an unknown project and an invalid schedule', async () => {
    await expect(harness()({ workspaceId: WORKSPACE_ID, projectId: 'proj_gone', prompt: 'x', cron: '0 9 * * *' })).rejects.toThrow('Project not found')
    await expect(harness()({ workspaceId: WORKSPACE_ID, prompt: 'x', cron: '61 9 * * *' })).rejects.toThrow('Invalid schedule')
  })

  // #1227: the watcher reads GitHub's events only, and a task in a GitLab folder waited for one without a word
  it('refuses a GitHub event for a repository of another Git host, and keeps it for one of GitHub', async () => {
    const githubTrigger = { event: 'pr_opened', filters: [], requireWriteAccess: true }
    const inFolderOf = (name: string, origin?: string) => {
      const folder = join(root, name)
      mkdirSync(join(folder, '.git'), { recursive: true })
      if (origin) writeFileSync(join(folder, '.git', 'config'), `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${origin}\n`)
      return createProject(root, { name, workingDirectory: folder })
    }
    const make = (projectId: string, more: object) => harness()({ workspaceId: WORKSPACE_ID, projectId, name: 'Review', prompt: 'x', cron: '0 9 * * *', ...more })

    for (const [name, origin, host] of [
      ['shop', 'https://gitlab.com/acme/platform/shop.git', 'GitLab'],
      ['cart', 'git@bitbucket.org:acme/cart.git', 'Bitbucket'],
      ['pay', 'https://dev.azure.com/acme/Shop/_git/pay', 'Azure DevOps'],
    ] as const) {
      const project = inFolderOf(name, origin)
      await expect(make(project.id, { githubTrigger })).rejects.toThrow(`The repository of ${name} is on ${host}, so no GitHub event can start this task.`)
      await make(project.id, {})
    }
    const github = [inFolderOf('app', 'https://github.com/acme/app.git'), inFolderOf('own', 'https://git.acme.test/acme/own.git'), inFolderOf('new')]
    for (const project of github) await make(project.id, { githubTrigger })
    expect(scheduled().map(task => !!task.githubTrigger)).toEqual([false, false, false, true, true, true])
  })
})
