/**
 * RUN-06 step 4: a session created over RPC on a cloud runner records the member who created it
 * (`startedBy`, their token's `sub`), so the browser uses that member's own profile. It is kept in the
 * session's header, survives a reload, passes to subtasks and branches, and is never taken from the
 * client's options. The desktop's RPC carries no principal, so its sessions have none.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { CONFIG_DIR, ensureConfigDir } from '@nexgile/shared/config'
import { loadSession as loadStoredSession } from '@nexgile/shared/sessions'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { HandlerFn, RequestContext } from '../transport/types'
import { registerSessionsHandlers } from '../handlers/rpc/sessions'
import { SessionManager } from './SessionManager.ts'

const configPath = join(CONFIG_DIR, 'config.json')
const WS = 'ws-run06-started-by'

describe('startedBy (RUN-06)', () => {
  let previousConfig: string | null = null
  let workspaceRoot: string
  let sm: SessionManager
  const handlers = new Map<string, HandlerFn>()

  beforeAll(() => {
    previousConfig = existsSync(configPath) ? readFileSync(configPath, 'utf-8') : null
    workspaceRoot = mkdtempSync(join(tmpdir(), 'run06-started-by-'))
    writeFileSync(join(workspaceRoot, 'config.json'), JSON.stringify({ id: WS, name: 'RUN-06', slug: 'run06', createdAt: 1, updatedAt: 1 }))
    mkdirSync(CONFIG_DIR, { recursive: true })
    ensureConfigDir()
    writeFileSync(configPath, JSON.stringify({
      workspaces: [{ id: WS, name: 'RUN-06', rootPath: workspaceRoot, createdAt: 1 }],
      activeWorkspaceId: WS,
      activeSessionId: null,
      llmConnections: [{ slug: 'p', name: 'P', providerType: 'anthropic', authType: 'api_key', models: ['claude-sonnet-5-5'], defaultModel: 'claude-sonnet-5-5', createdAt: 1 }],
      defaultLlmConnection: 'p',
    }, null, 2))
    sm = new SessionManager()
    sm.setEventSink(() => {})
    const server = { handle: (channel: string, fn: HandlerFn) => { handlers.set(channel, fn) }, push: () => {} }
    const logger = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} }
    registerSessionsHandlers(server as never, { sessionManager: sm, platform: { logger } } as never)
  })

  afterAll(() => {
    if (previousConfig === null) rmSync(configPath, { force: true })
    else writeFileSync(configPath, previousConfig)
    rmSync(workspaceRoot, { recursive: true, force: true })
  })

  const ctx = (sub?: string): RequestContext => ({ clientId: 'c1', workspaceId: WS, webContentsId: null, ...(sub ? { principal: { sub, role: 'editor' } } : {}) } as unknown as RequestContext)
  const create = (context: RequestContext, options?: Record<string, unknown>) => handlers.get(RPC_CHANNELS.sessions.CREATE)!(context, WS, options) as Promise<{ id: string }>

  it('records the caller\'s sub over RPC, keeps it in the header, and ignores one the client sends', async () => {
    const session = await create(ctx('member-a'), { startedBy: 'member-b', name: 'Mine' })
    expect(sm.sessions.get(session.id)?.startedBy).toBe('member-a')
    expect(loadStoredSession(workspaceRoot, session.id)?.startedBy).toBe('member-a')
  })

  it('records none without a principal (the desktop), even when the client sends one', async () => {
    const session = await create(ctx(), { startedBy: 'member-b' })
    expect(sm.sessions.get(session.id)?.startedBy).toBeUndefined()
    expect(loadStoredSession(workspaceRoot, session.id)?.startedBy).toBeUndefined()
  })

  it('passes it to a subtask, and a session created in-process has none of its own', async () => {
    const parent = await create(ctx('member-a'))
    const child = await sm.createSession(WS, { parentSessionId: parent.id })
    expect(sm.sessions.get(child.id)?.startedBy).toBe('member-a')
    const scheduled = await sm.createSession(WS, {})
    expect(sm.sessions.get(scheduled.id)?.startedBy).toBeUndefined()
  })
})
