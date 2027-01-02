import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerWorkspaceCoreHandlers } from './workspace'

const WORKSPACE_ID = 'ws-icon-test'
const configFile = join(CONFIG_DIR, 'config.json')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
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
  registerWorkspaceCoreHandlers(server, {
    sessionManager: {} as HandlerDeps['sessionManager'],
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: noop, warn: noop, error: noop, debug: noop },
      // As on the desktop, whose image library measures no WebP and no GIF
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
  } as HandlerDeps)
  const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }
  return {
    write: (name: string, content: Buffer, type: string) =>
      handlers.get(RPC_CHANNELS.workspace.WRITE_IMAGE)!(ctx, WORKSPACE_ID, name, content.toString('base64'), type),
    read: (name: string) => handlers.get(RPC_CHANNELS.workspace.READ_IMAGE)!(ctx, WORKSPACE_ID, name),
  }
}

describe('workspace:writeImage', () => {
  let root: string
  const icons = () => readdirSync(root).filter(name => name.startsWith('icon.'))

  beforeAll(() => { savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'icon-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'Icon test', slug: 'icon', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  it('refuses a file that is no picture and keeps the icon there is', async () => {
    const { write } = harness()
    await write('./icon.png', PNG, 'image/png')
    await expect(write('./icon.png', Buffer.from('not a picture'), 'image/png')).rejects.toThrow('not a picture')
    await expect(write('./icon.jpg', Buffer.alloc(0), 'image/jpeg')).rejects.toThrow('not a picture')
    await expect(write('./icon.svg', Buffer.from('<p>text</p>'), 'image/svg+xml')).rejects.toThrow('not a picture')
    expect(icons()).toEqual(['icon.png'])
    expect(readFileSync(join(root, 'icon.png')).equals(PNG)).toBe(true)
  })

  it('takes a WebP and a GIF that the image library cannot measure, and an SVG with any letters', async () => {
    const { write, read } = harness()
    await write('./icon.webp', Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'), 'image/webp')
    expect(icons()).toEqual(['icon.webp'])
    await write('./icon.gif', Buffer.from('GIF89a\x01\x00\x01\x00', 'latin1'), 'image/gif')
    expect(icons()).toEqual(['icon.gif'])
    const svg = '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"><text>水 🏛️</text></svg>'
    await write('./icon.svg', Buffer.from(svg), 'image/svg+xml')
    expect(icons()).toEqual(['icon.svg'])
    expect(await read('./icon.svg')).toBe(svg)
  })

  it.skipIf(process.platform === 'win32')('a link to a file outside is no picture of the workspace on a runner, whoever put it there', async () => {
    const { read } = harness()
    const outside = mkdtempSync(join(tmpdir(), 'icon-outside-'))
    const before = process.env.NEXGILE_SANDBOX_REQUIRED
    try {
      writeFileSync(join(outside, 'note.txt'), 'kept outside')
      symlinkSync(join(outside, 'note.txt'), join(root, 'icon.svg'))
      symlinkSync(outside, join(root, 'pictures'))
      writeFileSync(join(outside, 'b.svg'), 'kept outside')
      writeFileSync(join(root, 'own.svg'), '<svg/>')
      symlinkSync('own.svg', join(root, 'again.svg'))
      process.env.NEXGILE_SANDBOX_REQUIRED = '1'
      for (const name of ['icon.svg', 'pictures/b.svg']) await expect(read(name)).rejects.toThrow('outside workspace directory')
      expect(await read('again.svg')).toBe('<svg/>')
    } finally {
      if (before === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = before
      rmSync(outside, { recursive: true, force: true })
    }
  })
})
