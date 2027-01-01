/** CTL-14: the list of the organisation as the plugins page asks for it, installing one of it, and what running chats hear when something changed. */
import { afterAll, afterEach, beforeAll, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, ensureConfigDir } from '@nexgile/shared/config'
import { type ListedPlugin, loadInstalledPlugins, type PluginInstallResult, type OrganizationPlugins, type PluginRules, setPluginRuleSource } from '@nexgile/shared/plugins'
import { readPluginContent } from '@nexgile/shared/plugins/content'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import { SessionManager } from '../../sessions/SessionManager.ts'
import type { HandlerDeps } from '../handler-deps'
import { registerPluginsHandlers } from './plugins'

const configPath = join(CONFIG_DIR, 'config.json')
const WS = 'ws-ctl14'
let previousConfig: string | null = null
let workspaceRoot: string
let copy: string
let rules: PluginRules | null = null
/** Whether the copy comes when somebody waits for it. */
let comes = true
let isHere = false
const handlers = new Map<string, (ctx: unknown, ...args: unknown[]) => Promise<unknown>>()
const pushed: string[] = []
const list = () => handlers.get(RPC_CHANNELS.plugins.LIST_OF_ORGANIZATION)!(null, WS) as Promise<OrganizationPlugins | null>
const install = (name: string, options?: object) => handlers.get(RPC_CHANNELS.plugins.INSTALL_FROM_ORGANIZATION)!(null, WS, name, options) as Promise<PluginInstallResult>

beforeAll(() => {
  previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
  workspaceRoot = mkdtempSync(join(tmpdir(), 'ctl14-ws-'))
  copy = join(mkdtempSync(join(tmpdir(), 'ctl14-copy-')), 'depot')
  for (const [path, text] of Object.entries({ '.claude-plugin/plugin.json': '{"name":"depot","version":"1.2.0"}', 'commands/go.md': 'Go.', '.mcp.json': '{"mcpServers":{"depot":{"type":"http","url":"https://depot.acme.test/mcp"}}}' })) {
    mkdirSync(join(copy, path, '..'), { recursive: true })
    writeFileSync(join(copy, path), text)
  }
  ensureConfigDir()
  writeFileSync(configPath, JSON.stringify({ workspaces: [{ id: WS, name: 'CTL-14', rootPath: workspaceRoot, createdAt: 1 }], activeWorkspaceId: WS, activeSessionId: null }))
  setPluginRuleSource({ rules: () => rules, copyOf: () => (isHere ? copy : null), ready: async () => (isHere ||= comes) })
  registerPluginsHandlers(
    { handle: (channel: string, handler: never) => { handlers.set(channel, handler) }, push: (channel: string) => { pushed.push(channel) } } as unknown as RpcServer,
    { platform: { logger: { info() {}, warn() {}, error() {}, debug() {} } } } as unknown as HandlerDeps,
  )
})
afterEach(() => { rules = null; isHere = false; comes = true; pushed.length = 0 })
afterAll(() => {
  setPluginRuleSource(null)
  if (previousConfig === null) rmSync(configPath, { force: true })
  else writeFileSync(configPath, previousConfig)
  for (const dir of [workspaceRoot, join(copy, '..')]) rmSync(dir, { recursive: true, force: true })
})

const depot = (standing: ListedPlugin['standing']): ListedPlugin => ({ id: 'p1', name: 'depot', standing, description: 'Orders', version: '1.2.0', number: 3, contentHash: readPluginContent(copy).hash })
const acme = (which: PluginRules['which'], plugins: ListedPlugin[] = []): PluginRules => ({ which, organization: 'Acme', plugins, forbidden: [], forbiddenMarketplaces: [] })

it('says what the organisation allows, and nothing where nobody says anything', async () => {
  expect(await list()).toBeNull()
  rules = acme('none', [depot('recommended')])
  expect(await list()).toEqual({ organization: 'Acme', which: 'none', plugins: [] })
  rules = { ...acme('none'), unknown: true }
  expect(await list()).toMatchObject({ unknown: true })
  rules = acme('list', [depot('recommended')])
  expect(await list()).toEqual({ organization: 'Acme', which: 'list', plugins: [{ name: 'depot', description: 'Orders', version: '1.2.0', standing: 'recommended', isInstalled: false }] })
  rules = acme('all', [depot('everybody')])
  expect((await list())!.plugins[0]!.isInstalled).toBe(true)
})

it('installs one of the list, waits for its copy, and tells every page', async () => {
  rules = acme('list', [depot('recommended')])
  comes = false
  expect(await install('depot')).toMatchObject({ success: false, error: 'The copy of "depot" that Acme gives out is not here yet.' })
  expect(pushed).toEqual([])
  comes = true
  expect(await install('depot')).toMatchObject({ success: true, plugin: { name: 'depot', enabled: true, path: copy } })
  expect(pushed).toEqual([RPC_CHANNELS.plugins.CHANGED, RPC_CHANNELS.skills.CHANGED, RPC_CHANNELS.sources.CHANGED])
  expect((await list())!.plugins[0]!.isInstalled).toBe(true)
  for (const name of ['depot', 'other', '../x', undefined as never]) expect((await install(name)).success).toBe(false)
  expect(existsSync(join(workspaceRoot, 'plugins', 'depot'))).toBe(false)
})

it('a change reaches the pages and the sources of the chats that run, of the workspaces that it is for', async () => {
  const sm = new SessionManager()
  const heard: string[] = []
  sm.setEventSink((channel: string) => { heard.push(channel) })
  const reloaded: string[] = []
  sm.reloadSourcesForWorkspace = async (root: string) => { reloaded.push(root) }
  rules = acme('list', [])
  await sm.pluginsChanged()
  expect([heard, reloaded]).toEqual([[RPC_CHANNELS.plugins.CHANGED, RPC_CHANNELS.skills.CHANGED, RPC_CHANNELS.sources.CHANGED], [workspaceRoot]])
  expect(loadInstalledPlugins(workspaceRoot).map(({ enabled, heldBack }) => [enabled, heldBack?.why])).toEqual([[false, 'not_listed']])
  await sm.pluginsChanged(['/elsewhere'])
  expect(reloaded).toHaveLength(1)
})
