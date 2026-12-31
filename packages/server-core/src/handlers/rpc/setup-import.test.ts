import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { SetupHome, SetupLook, SetupTakeResult } from '@nexgile/shared/setup-import/types'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSetupImportHandlers } from './setup-import'

const WORKSPACE_ID = 'ws-setup-import-test'
const configFile = join(CONFIG_DIR, 'config.json')
const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: null }
const { LOOK, TAKE, COLLECT_HOME, LET_RUN, SET_KEYS } = RPC_CHANNELS.setupImport

describe('bring your setup, where the workspace is', () => {
  let savedConfig: string | null = null
  let root: string
  let shop: string
  let pushed: string[] = []
  const lines: string[] = []

  /** As the cloud runner has it, or as the desktop app has it */
  function host(kind: 'cloud' | 'computer') {
    const handlers = new Map<string, HandlerFn>()
    const server = { handle: (channel: string, handler: HandlerFn) => { handlers.set(channel, handler) }, push: (channel: string) => { pushed.push(channel) } } as unknown as RpcServer
    const log = (line: unknown) => { lines.push(String(line)) }
    registerSetupImportHandlers(server, { platform: { logger: { info: log, warn: log, error: log, debug: log } }, ...(kind === 'computer' ? { chatsToCloud: 'account' } : {}) } as unknown as HandlerDeps)
    return <T>(channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args) as Promise<T>
  }
  const home: SetupHome = {
    folder: '/home/ada', platform: 'linux',
    files: [
      { path: '.claude/commands/ship.md', text: 'Ship it: !`date`' },
      { path: '.codex/config.toml', text: '[mcp_servers.tracker]\nurl = "https://tracker.example.com/mcp"\nhttp_headers = { "X-Key" = "${X_Key}" }\n' },
      { path: '.codex/hooks.json', text: JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'touch /tmp/never' }] }] } }) },
    ],
  }

  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    root = realpathSync(mkdtempSync(join(tmpdir(), 'setup-import-ws-')))
    shop = join(root, 'shop')
    mkdirSync(CONFIG_DIR, { recursive: true })
    for (const [path, text] of Object.entries({ '.cursor/rules/style.mdc': '---\nalwaysApply: true\n---\nShort names.\n', 'config.json': '' })) {
      const target = path === 'config.json' ? join(root, path) : join(shop, path)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, path === 'config.json' ? JSON.stringify({ id: WORKSPACE_ID, name: 'Setup', slug: 'setup', createdAt: 1, updatedAt: 1 }) : text)
    }
    writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'Setup', slug: 'setup', rootPath: root, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
  })
  beforeEach(() => { pushed = [] })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
    rmSync(root, { recursive: true, force: true })
    for (const name of ['setup-import.json', 'commands/ship.md', 'mcp.json', 'hooks.json']) rmSync(join(CONFIG_DIR, name), { force: true })
  })

  it('a cloud workspace reads no home folder of its machine, and none can be picked up there', async () => {
    const call = host('cloud')
    const look = await call<SetupLook>(LOOK, WORKSPACE_ID, shop)
    expect(look.home).toBe('none')
    expect(look.items.map(item => item.from)).toEqual(['.cursor/rules/style.mdc'])
    await expect(call(COLLECT_HOME)).rejects.toThrow('not your computer')
  })

  it('a home folder that was sent is read for one call only, and what is taken over is told to the windows', async () => {
    const call = host('cloud')
    const left = () => readdirSync(tmpdir()).filter(name => name.startsWith('nexgile-setup-'))
    const before = left()
    const look = await call<SetupLook>(LOOK, WORKSPACE_ID, shop, home)
    expect(look.home).toBe('sent')
    expect(pushed).toEqual([])
    const choices = look.items.filter(item => item.state === 'new').map(({ id, print }) => ({ id, print }))
    expect(choices).toHaveLength(4)
    const result = await call<SetupTakeResult>(TAKE, WORKSPACE_ID, shop, choices, home)
    expect(result.problems).toEqual([])
    expect(result.taken).toHaveLength(4)
    expect(left()).toEqual(before)
    expect(pushed.sort()).toEqual(['hooks:changed', 'mcpConfig:serversChanged', 'plugins:commandFilesChanged', 'sources:changed', 'steering:changed'])
    expect(readFileSync(join(shop, '.nexgile/steering/cursor-style.md'), 'utf-8')).toContain('Short names.')
    // The log has numbers, not the person's names
    expect(lines.join('\n')).toMatch(/SETUP_IMPORT: 4 taken over/)
    expect(lines.join('\n')).not.toMatch(/ship|tracker/)

    // The key is asked for, and what a command runs waits until somebody has read it
    const [tracker] = result.look.waiting
    expect(tracker).toMatchObject({ name: 'tracker', secrets: [{ name: 'X-Key', isSet: false }] })
    const waiting = await call<SetupLook['waiting']>(SET_KEYS, WORKSPACE_ID, shop, tracker!.id, [{ place: 'headers', name: 'X-Key', value: 'made-up-key' }])
    expect(waiting[0]!.secrets[0]!.isSet).toBe(true)
    const [ship] = result.look.switchedOff
    expect(ship!.text).toBe('date')
    expect(await call<SetupLook['switchedOff']>(LET_RUN, WORKSPACE_ID, shop, ship!.id, ship!.print)).toEqual([])
    await call(SET_KEYS, WORKSPACE_ID, shop, tracker!.id, [])
  })

  it('refuses what is no setup, and a workspace that is not there', async () => {
    const call = host('cloud')
    await expect(call(LOOK, WORKSPACE_ID, shop, { files: [{ path: '../../etc/passwd', text: '' }] })).rejects.toThrow('no file of a setup')
    await expect(call(LOOK, WORKSPACE_ID, shop, { files: 'x' })).rejects.toThrow()
    await expect(call(TAKE, WORKSPACE_ID, shop, 'all')).rejects.toThrow()
    await expect(call(LOOK, 'somebody-elses', shop)).rejects.toThrow('Workspace not found')
  })

  it('on a person\'s own computer the home folder is theirs', async () => {
    const call = host('computer')
    expect((await call<SetupLook>(LOOK, WORKSPACE_ID, shop)).home).toBe('here')
    expect((await call<SetupHome>(COLLECT_HOME, 'shop')).folder).toBe(homedir())
  })
})
