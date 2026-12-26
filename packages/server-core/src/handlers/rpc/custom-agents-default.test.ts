import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { addTrustedFolder, removeTrustedFolder } from '@nexgile/shared/config/trusted-folders'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerCustomAgentsHandlers } from './custom-agents'

// The default agent of a workspace could be one that is not there: every new chat then began without it, silently.

const WORKSPACE_ID = 'ws-default-agent-test'
const configFile = join(CONFIG_DIR, 'config.json')
const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }

describe('the default agent of a workspace', () => {
  let savedConfig: string | null = null
  let root: string
  let project: string
  const handlers = new Map<string, HandlerFn>()
  const call = <T>(channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args) as Promise<T>
  const defaultAgent = async () => (await call<{ defaultAgentId: string }>(RPC_CHANNELS.customAgents.LIST, WORKSPACE_ID, project)).defaultAgentId

  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    root = mkdtempSync(join(tmpdir(), 'default-agent-ws-'))
    project = mkdtempSync(join(tmpdir(), 'default-agent-project-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'Agents', slug: 'agents', rootPath: root, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
    writeFileSync(join(root, 'config.json'), JSON.stringify({ id: WORKSPACE_ID, name: 'Agents', slug: 'agents', createdAt: 1, updatedAt: 1 }))
    mkdirSync(join(project, '.nexgile', 'agents'), { recursive: true })
    writeFileSync(join(project, '.nexgile', 'agents', 'fees.md'), '---\nname: Fees\ndescription: Knows the fees\n---\nLook at the fees first.\n')
    addTrustedFolder(project)
    const server: RpcServer = {
      handle(channel, handler) { handlers.set(channel, handler) },
      push() {},
      async invokeClient() { return undefined },
      hasClientCapability() { return false },
      findClientsWithCapability() { return [] },
    }
    registerCustomAgentsHandlers(server, { platform: {} } as HandlerDeps)
  })
  afterAll(() => {
    removeTrustedFolder(project)
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
    for (const folder of [root, project]) rmSync(folder, { recursive: true, force: true })
  })

  it('takes a built-in agent and one of the chat\'s folder, and refuses one that is not there', async () => {
    const { agents } = await call<{ agents: Array<{ id: string; scope: string }> }>(RPC_CHANNELS.customAgents.LIST, WORKSPACE_ID, project)
    const fees = agents.find(agent => agent.id === 'fees')!.id
    await call(RPC_CHANNELS.customAgents.SET_DEFAULT, WORKSPACE_ID, fees, project)
    expect(await defaultAgent()).toBe(fees)
    await expect(call(RPC_CHANNELS.customAgents.SET_DEFAULT, WORKSPACE_ID, 'nobody', project)).rejects.toThrow('There is no agent "nobody" here')
    expect(await defaultAgent()).toBe(fees)
    await call(RPC_CHANNELS.customAgents.SET_DEFAULT, WORKSPACE_ID, 'default', project)
    expect(await defaultAgent()).toBe('default')
  })

  it('makes no agent whose name a command of the folder has: the command could not be run any more', async () => {
    mkdirSync(join(project, '.nexgile', 'commands'), { recursive: true })
    writeFileSync(join(project, '.nexgile', 'commands', 'night-report.md'), 'Write the report of the night.\n')
    const create = (id: string) => call<string>(RPC_CHANNELS.customAgents.CREATE, WORKSPACE_ID, project, { scope: 'workspace', id })
    await expect(create('night-report')).rejects.toThrow('There is already a command /night-report')
    await expect(create('btw')).rejects.toThrow("one of the app's own commands")
    expect(await create('night-reader')).toBe(join(project, '.nexgile', 'agents', 'night-reader.md'))
  })
})
