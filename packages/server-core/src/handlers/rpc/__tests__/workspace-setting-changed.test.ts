/** Whoever else has the workspace open learns that one of its settings was changed, and reads them again (#2305). */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { registerSettingsHandlers } from '../settings'

const { SETTINGS_CHANGED, SETTINGS_GET, SETTINGS_UPDATE } = RPC_CHANNELS.workspace

let dir: string
beforeEach(() => {
  if (!process.env.NEXGILE_CONFIG_DIR) throw new Error('Run from the repository root so the test preload sets NEXGILE_CONFIG_DIR')
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  dir = mkdtempSync(join(tmpdir(), 'setting-changed-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('workspaceSettings:changed', () => {
  it('is sent to every window but the one that saved, once the new value can be read, and not for a value that is refused', async () => {
    const workspace = addWorkspace({ name: `Shared ${Math.random().toString(36).slice(2, 8)}`, rootPath: join(dir, 'workspace') })
    const handlers = new Map<string, (...args: unknown[]) => Promise<{ workflowsEnabled?: boolean } | null>>()
    const pushed: unknown[] = []
    const logger = { info() {}, warn() {}, error() {}, debug() {} }
    registerSettingsHandlers({
      handle: (channel: string, handler: never) => { handlers.set(channel, handler) },
      push: (channel: string, target: unknown, ...args: unknown[]) => { pushed.push([channel, target, ...args]) },
    } as never, { platform: { logger }, sessionManager: {} } as never)

    await handlers.get(SETTINGS_UPDATE)!({ clientId: 'the-window' }, workspace.id, 'workflowsEnabled', false)
    expect(pushed).toEqual([[SETTINGS_CHANGED, { to: 'all', exclude: 'the-window' }, workspace.id]])
    expect((await handlers.get(SETTINGS_GET)!({}, workspace.id))?.workflowsEnabled).toBe(false)

    await expect(handlers.get(SETTINGS_UPDATE)!({ clientId: 'the-window' }, workspace.id, 'nothing', 1)).rejects.toThrow('Invalid workspace setting key')
    await expect(handlers.get(SETTINGS_UPDATE)!({ clientId: 'the-window' }, workspace.id, 'workingDirectory', join(dir, 'not there'))).rejects.toThrow()
    expect(pushed).toHaveLength(1)
  })
})
