/**
 * A quick edit of the settings (the "mini" agent of the Edit popovers) is told to check its edit
 * with config_validate. The Coding profile has no such tool, so a workspace whose new chats start
 * in coding mode must not hand it down to a mini session.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, ensureConfigDir } from '@nexgile/shared/config'
import { SessionManager } from './SessionManager.ts'

const configPath = join(CONFIG_DIR, 'config.json')
const WS = 'ws-mini-coding'

describe('coding mode as the workspace default, and the quick edits of the settings', () => {
  let previousConfig: string | null = null
  let workspaceRoot: string
  let sm: SessionManager

  beforeAll(() => {
    previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    workspaceRoot = mkdtempSync(join(tmpdir(), 'mini-coding-'))
    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({
      id: WS, name: 'Mini', slug: 'mini', createdAt: 1, updatedAt: 1,
      defaults: { permissionMode: 'ask', codingMode: true },
    }))
    mkdirSync(CONFIG_DIR, { recursive: true })
    ensureConfigDir()
    writeFileSync(configPath, JSON.stringify({
      workspaces: [{ id: WS, name: 'Mini', rootPath: workspaceRoot, createdAt: 1 }],
      activeWorkspaceId: WS,
      activeSessionId: null,
      defaultLlmConnection: 'main',
      llmConnections: [{
        slug: 'main', name: 'Main', providerType: 'anthropic', authType: 'api_key',
        models: ['claude-haiku-5-5'], defaultModel: 'claude-haiku-5-5', createdAt: 1,
      }],
    }))
    sm = new SessionManager()
    sm.setEventSink(() => {})
  })

  afterAll(() => {
    if (previousConfig === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previousConfig)
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  it('starts a chat in coding mode, and a mini session without it', async () => {
    expect((await sm.createSession(WS, {})).codingMode).toBe(true)
    expect((await sm.createSession(WS, { systemPromptPreset: 'mini' })).codingMode).toBeFalsy()
  })

  it('keeps coding mode for a mini session that asks for it', async () => {
    expect((await sm.createSession(WS, { systemPromptPreset: 'mini', codingMode: true })).codingMode).toBe(true)
  })
})
