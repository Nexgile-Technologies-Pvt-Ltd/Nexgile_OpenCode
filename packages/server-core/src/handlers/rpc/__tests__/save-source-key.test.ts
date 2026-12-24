/** Settings > MCP Servers and a page's sign-in line: the key or token entered there (`sources.saveCredentials`). */
import { afterAll, beforeAll, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { createSource, getSourceCredentialManager, loadSource } from '@nexgile/shared/sources'
import { registerSourcesHandlers } from '../sources'

const WORKSPACE = 'ws-save-source-key'
const handlers = new Map<string, (ctx: unknown, ...args: unknown[]) => Promise<unknown>>()
const save = (slug: string, key: string) => handlers.get(RPC_CHANNELS.sources.SAVE_CREDENTIALS)!({}, WORKSPACE, slug, key)
const saved = (slug: string) => getSourceCredentialManager().getToken(loadSource(root, slug)!)
let root = ''

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'save-source-key-'))
  const config = loadStoredConfig() ?? { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
  saveConfig({ ...config, workspaces: [...config.workspaces, { id: WORKSPACE, name: WORKSPACE, slug: WORKSPACE, rootPath: root, createdAt: 1 }] } as never)
  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  registerSourcesHandlers({ handle: (channel: string, handler: never) => handlers.set(channel, handler) } as never, { sessionManager: {}, platform: { logger } } as never)
})

afterAll(() => {
  const config = loadStoredConfig()
  if (config) saveConfig({ ...config, workspaces: config.workspaces.filter(w => w.id !== WORKSPACE) } as never)
  rmSync(root, { recursive: true, force: true })
})

it('refuses a token that no header can hold, and keeps the one there was', async () => {
  const { slug } = await createSource(root, { name: 'Night', provider: 'night', type: 'mcp', mcp: { transport: 'http', url: 'http://127.0.0.1:9/mcp', authType: 'bearer' } })
  await save(slug, 'good-token')
  await expect(save(slug, 'falsch-夜')).rejects.toThrow('Character 8 of this key cannot be sent')
  expect(await saved(slug)).toBe('good-token')
})

it('a key that goes into the address may hold any letter', async () => {
  const { slug } = await createSource(root, { name: 'Search', provider: 'search', type: 'api', api: { baseUrl: 'http://127.0.0.1:9/', authType: 'query', queryParam: 'key' } })
  await save(slug, 'schlüssel-夜')
  expect(await saved(slug)).toBe('schlüssel-夜')
})
