/**
 * "Yes, and don't ask again" saves a rule and is also stored in the chat it was answered in. When the rule is removed
 * in Settings, or a connector's tool no longer has "Always allow", the open chats of the workspace ask again.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addPermissionRule } from '@nexgile/shared/agent'
import { PermissionManager } from '@nexgile/shared/agent/core'
import type { PermissionRule } from '@nexgile/shared/agent/modes'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { SessionManager, createManagedSession } from '../../../sessions/SessionManager'
import { registerSourcesHandlers } from '../sources'

const WORKSPACE = 'ws-removed-rule'
const TOUCH: PermissionRule = { capability: 'shell', match: 'touch *', effect: 'allow' }
const handlers = new Map<string, (ctx: unknown, ...args: unknown[]) => Promise<{ success: boolean }>>()
const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args)
let root = ''
let chats: Record<'open' | 'elsewhere', PermissionManager>

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'removed-rule-'))
  const config = loadStoredConfig() ?? { workspaces: [], activeWorkspaceId: null, activeSessionId: null }
  saveConfig({ ...config, workspaces: [...config.workspaces, { id: WORKSPACE, name: WORKSPACE, slug: WORKSPACE, rootPath: root, createdAt: 1 }] } as never)
})

afterAll(() => {
  const config = loadStoredConfig()
  if (config) saveConfig({ ...config, workspaces: config.workspaces.filter(w => w.id !== WORKSPACE) } as never)
  rmSync(root, { recursive: true, force: true })
})

beforeEach(() => {
  const sessionManager = new SessionManager()
  const chat = (id: string, workspaceId: string) => {
    const permissions = new PermissionManager({ workspaceId, sessionId: id })
    permissions.remember({ kind: 'command', key: 'touch' })
    const managed = createManagedSession({ id }, { id: workspaceId, name: workspaceId, rootPath: root, createdAt: 1 } as never, { messagesLoaded: true })
    managed.agent = { forgetAllowedCalls: () => permissions.clearWhitelists() } as never
    sessionManager.sessions.set(id, managed)
    return permissions
  }
  chats = { open: chat('open', WORKSPACE), elsewhere: chat('elsewhere', 'ws-another') }
  // A chat nobody opened yet has no agent
  sessionManager.sessions.set('closed', createManagedSession({ id: 'closed' }, { id: WORKSPACE, name: WORKSPACE, rootPath: root, createdAt: 1 } as never))
  const logger = { info() {}, warn() {}, error() {}, debug() {} }
  registerSourcesHandlers({ handle: (channel: string, handler: never) => handlers.set(channel, handler) } as never, { sessionManager, platform: { logger } } as never)
})

const stillAllowed = () => ({ open: chats.open.isCommandWhitelisted('touch'), elsewhere: chats.elsewhere.isCommandWhitelisted('touch') })

describe('a rule that no longer allows', () => {
  it('is forgotten by the open chats of its workspace when it is removed', async () => {
    addPermissionRule(root, TOUCH)
    expect(await call(RPC_CHANNELS.permissions.REMOVE_RULE, WORKSPACE, TOUCH)).toEqual({ success: true })
    expect(stillAllowed()).toEqual({ open: false, elsewhere: true })
  })

  it('changes nothing in the chats when the rule was not there, or did not allow', async () => {
    expect((await call(RPC_CHANNELS.permissions.REMOVE_RULE, WORKSPACE, TOUCH)).success).toBe(false)
    addPermissionRule(root, { ...TOUCH, effect: 'deny' })
    expect(await call(RPC_CHANNELS.permissions.REMOVE_RULE, WORKSPACE, { ...TOUCH, effect: 'deny' })).toEqual({ success: true })
    expect(stillAllowed()).toEqual({ open: true, elsewhere: true })
  })

  it("is forgotten when a connector's tool needs approval again", async () => {
    await call(RPC_CHANNELS.sources.SET_TOOL_PERMISSION, WORKSPACE, 'night', 'close_alert', 'allow')
    expect(stillAllowed().open).toBe(true)
    expect(await call(RPC_CHANNELS.sources.SET_TOOL_PERMISSION, WORKSPACE, 'night', 'close_alert', null)).toEqual({ success: true })
    expect(stillAllowed()).toEqual({ open: false, elsewhere: true })
  })
})
