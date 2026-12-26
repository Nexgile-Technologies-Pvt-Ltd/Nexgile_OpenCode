import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR, ensureConfigDir } from '@nexgile/shared/config'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerModesHandlers } from './modes'

// "Preview System Prompt" showed the prompt of a session on Claude's own SDK, whatever connection the workspace uses.

const WORKSPACE_ID = 'ws-mode-preview-test'
const configFile = join(CONFIG_DIR, 'config.json')
const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }

describe('Settings → Modes → Preview System Prompt', () => {
  let savedConfig: string | null = null
  let root: string
  const handlers = new Map<string, HandlerFn>()
  const previewWith = (connection: string) => {
    writeFileSync(join(root, 'config.json'), JSON.stringify({ id: WORKSPACE_ID, name: 'Modes', slug: 'modes', defaults: { defaultLlmConnection: connection }, createdAt: 1, updatedAt: 1 }))
    return handlers.get(RPC_CHANNELS.modes.SYSTEM_PROMPT)!(ctx, WORKSPACE_ID, undefined, 'code') as Promise<string>
  }

  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    root = mkdtempSync(join(tmpdir(), 'mode-preview-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'Modes', slug: 'modes', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
      llmConnections: [
        { slug: 'own-server', name: 'Own server', providerType: 'pi_compat', authType: 'api_key_with_endpoint', baseUrl: 'https://models.example.test/v1', defaultModel: 'm', models: ['m'], createdAt: 1 },
        { slug: 'claude', name: 'Claude', providerType: 'anthropic', authType: 'api_key', createdAt: 1 },
      ],
    }))
    ensureConfigDir()
    const server: RpcServer = {
      handle(channel, handler) { handlers.set(channel, handler) },
      push() {},
      async invokeClient() { return undefined },
      hasClientCapability() { return false },
      findClientsWithCapability() { return [] },
    }
    registerModesHandlers(server, { platform: {} } as HandlerDeps)
  })
  afterAll(() => {
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
    rmSync(root, { recursive: true, force: true })
  })

  it("is the prompt a session gets on the workspace's default connection", async () => {
    const own = await previewWith('own-server')
    expect(own).toContain('powered by Nexgile Code Backend')
    expect(own).not.toContain('powered by Claude Code')
    expect(await previewWith('claude')).toContain('powered by Claude Code')
  })
})
