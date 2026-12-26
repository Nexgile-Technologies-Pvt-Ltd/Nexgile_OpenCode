/** Deleting a server in the Sources list (`sources.delete`): nothing of it stays on Settings > MCP Servers. */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import type { McpServersView } from '@nexgile/shared/mcp-config/servers'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { createSource } from '@nexgile/shared/sources'
import { getMcpServersService, registerMcpServersHandlers } from '../mcp-servers'
import { registerSourcesHandlers } from '../sources'

const WORKSPACE = 'ws-delete-source'
const handlers = new Map<string, (ctx: unknown, ...args: unknown[]) => Promise<unknown>>()
const call = <T>(channel: string, ...args: unknown[]) => handlers.get(channel)!({}, WORKSPACE, ...args) as Promise<T>
const rowOf = async (slug: string) => (await call<McpServersView>(RPC_CHANNELS.mcpConfig.SERVERS_LIST)).servers.find(s => s.slug === slug)
const addNight = () => createSource(root, { name: 'Night', provider: 'night', type: 'mcp', mcp: { transport: 'http', url: 'http://127.0.0.1:9/mcp', authType: 'none' }, enabled: true })
let root = ''

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'delete-source-'))
  const config = loadStoredConfig() ?? { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
  saveConfig({ ...config, workspaces: [...config.workspaces, { id: WORKSPACE, name: WORKSPACE, slug: WORKSPACE, rootPath: root, createdAt: 1 }] } as never)
  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  const server = { handle: (channel: string, handler: never) => handlers.set(channel, handler), push() {} } as never
  const deps = { sessionManager: { reloadSourcesForWorkspace: async () => {} }, platform: { logger } } as never
  registerMcpServersHandlers(server, deps)
  registerSourcesHandlers(server, deps)
})

afterAll(async () => {
  await getMcpServersService()?.dispose()
  const config = loadStoredConfig()
  if (config) saveConfig({ ...config, workspaces: config.workspaces.filter(w => w.id !== WORKSPACE) } as never)
  rmSync(root, { recursive: true, force: true })
})

it('a server added again under the name of a deleted one does not show the old one\'s error (dev172, #1120)', async () => {
  const { slug } = await addNight()
  await call(RPC_CHANNELS.mcpConfig.SERVER_START, slug)
  expect(await rowOf(slug)).toMatchObject({ status: 'disconnected', error: expect.any(String) })

  await call(RPC_CHANNELS.sources.DELETE, slug)
  expect(await rowOf(slug)).toBeUndefined()

  expect((await addNight()).slug).toBe(slug)
  const again = await rowOf(slug)
  expect({ status: again?.status, error: again?.error }).toEqual({ status: 'not-started', error: undefined })
}, 30_000)
