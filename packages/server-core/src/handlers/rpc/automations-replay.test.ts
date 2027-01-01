import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, setSystemTime } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { AutomationSystem } from '@nexgile/shared/automations'
import { BLOCKED_HEADER } from '@nexgile/shared/sandbox'
import type { RpcServer, HandlerFn, RequestContext } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerAutomationsHandlers } from './automations'

// Retry and Run test of a webhook: they sent `${NEXGILE_LABEL}` and `${NEXGILE_WH_TOKEN}` as they are written,
// and Retry called a refused request completed (#1123).

const WORKSPACE_ID = 'ws-replay-test'
const configFile = join(CONFIG_DIR, 'config.json')
const ctx: RequestContext = { clientId: 'c1', workspaceId: WORKSPACE_ID, webContentsId: 1 }

type History = Array<{ ts: number; ok: boolean; webhook: { url: string; statusCode: number; error?: string } }>

describe('a webhook sent again', () => {
  let savedConfig: string | null = null
  let root: string
  let status = 403
  let headers: Record<string, string> = {}
  let received: Array<{ path: string; authorization: string | null; body: string }> = []
  let receiver: ReturnType<typeof Bun.serve>
  const handlers = new Map<string, HandlerFn>()
  /** The limits of the task and the chats that a test of it starts (#2352). */
  const sessions: Partial<HandlerDeps['sessionManager']> = {}
  const call = <T>(channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args) as Promise<T>
  const history = () => call<History>(RPC_CHANNELS.automations.GET_HISTORY, WORKSPACE_ID, 'pager1')

  beforeAll(() => {
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    receiver = Bun.serve({
      port: 0,
      async fetch(request) {
        received.push({ path: new URL(request.url).pathname, authorization: request.headers.get('authorization'), body: await request.text() })
        return new Response('No.\n', { status, headers })
      },
    })
    const noop = () => {}
    const server: RpcServer = {
      handle(channel, handler) { handlers.set(channel, handler) },
      push() {},
      async invokeClient() { return undefined },
      hasClientCapability() { return false },
      findClientsWithCapability() { return [] },
    }
    registerAutomationsHandlers(server, {
      sessionManager: sessions as HandlerDeps['sessionManager'],
      oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
      platform: {
        appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
        logger: { info: noop, warn: noop, error: noop, debug: noop },
        imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
      },
    } as HandlerDeps)
  })
  afterAll(() => {
    void receiver.stop(true)
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
  })

  const webhook = (path: string) => ({
    type: 'webhook', url: `http://127.0.0.1:${receiver.port}/${path}`, auth: { type: 'bearer', token: '${NEXGILE_WH_REPLAY}' },
    body: { label: '${NEXGILE_LABEL}', chat: '$NEXGILE_SESSION_NAME' },
  })

  beforeEach(() => {
    process.env.NEXGILE_WH_REPLAY = 'secret-1'
    status = 403
    headers = {}
    received = []
    root = mkdtempSync(join(tmpdir(), 'replay-ws-'))
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({
      workspaces: [{ id: WORKSPACE_ID, name: 'Replay test', slug: 'replay', rootPath: root, createdAt: 1 }],
      activeWorkspaceId: WORKSPACE_ID,
    }))
    writeFileSync(join(root, 'automations.json'), JSON.stringify({
      version: 2,
      automations: { LabelAdd: [{ id: 'pager1', name: 'Tell the pager', actions: [webhook('first'), webhook('second')] }] },
    }))
  })
  afterEach(() => {
    delete process.env.NEXGILE_WH_REPLAY
    rmSync(root, { recursive: true, force: true })
  })

  async function fireAndFail(): Promise<History> {
    const system = new AutomationSystem({ workspaceRootPath: root, workspaceId: WORKSPACE_ID })
    await system.eventBus.emit('LabelAdd', { workspaceId: WORKSPACE_ID, sessionId: 's1', sessionName: 'Night "shift"', timestamp: Date.now(), label: 'bug' } as never)
    await system.dispose()
    return history()
  }

  it('Retry sends the one webhook that failed, with what the event said and the secret of now', async () => {
    // both webhooks fail in the same millisecond, as two of one automation often do
    setSystemTime(new Date())
    const runs = await fireAndFail()
    setSystemTime()
    expect(runs.map(run => run.ok)).toEqual([false, false])
    const second = runs.find(run => run.webhook.url.endsWith('/second'))!
    received = []
    status = 200
    process.env.NEXGILE_WH_REPLAY = 'secret-2'

    const { results } = await call<{ results: Array<{ success: boolean }> }>(RPC_CHANNELS.automations.REPLAY, WORKSPACE_ID, 'pager1', 'LabelAdd', second.ts)
    expect(results.map(result => result.success)).toEqual([true])
    expect(received).toEqual([{ path: '/second', authorization: 'Bearer secret-2', body: JSON.stringify({ label: 'bug', chat: 'Night "shift"' }) }])
  })

  it('a Retry that fails keeps the values for the next one, and no secret is written down', async () => {
    const [last] = await fireAndFail()
    await call(RPC_CHANNELS.automations.REPLAY, WORKSPACE_ID, 'pager1', 'LabelAdd', last!.ts)
    const [again] = await history()
    received = []
    await call(RPC_CHANNELS.automations.REPLAY, WORKSPACE_ID, 'pager1', 'LabelAdd', again!.ts)
    expect(received.map(request => JSON.parse(request.body).label)).toEqual(['bug'])
    expect(readFileSync(join(root, 'automations-history.jsonl'), 'utf-8')).not.toContain('secret-1')
    // The page needs none of it
    expect(again).not.toHaveProperty('replay')
  })

  it('Run test fills the secret in and leaves what only an event has as it is written', async () => {
    status = 200
    await call(RPC_CHANNELS.automations.TEST, { workspaceId: WORKSPACE_ID, automationId: 'pager1', event: 'LabelAdd', actions: [webhook('test')] })
    expect(received).toEqual([{ path: '/test', authorization: 'Bearer secret-1', body: JSON.stringify({ label: '${NEXGILE_LABEL}', chat: '${NEXGILE_SESSION_NAME}' }) }])
  })

  it('Run test of a task counts as a run of it: it keeps to its limits, and one that is full starts nothing', async () => {
    const started: unknown[] = []
    const began: unknown[] = []
    let full = false
    sessions.admitTaskTest = async (_workspace, taskId) => (full
      ? { ok: false, by: 'hour', until: null, waits: false, words: `${taskId} is full` }
      : { ok: true, runUsd: 5, began: (place: unknown) => void began.push(place) }) as never
    sessions.executePromptAutomation = async input => {
      started.push(input.costLimitUsd)
      input.onCreated?.('chat-1')
      return { sessionId: 'chat-1' }
    }
    const test = () => call<{ actions: Array<{ success: boolean; stderr?: string }> }>(RPC_CHANNELS.automations.TEST, { workspaceId: WORKSPACE_ID, automationId: 'pager1', actions: [{ type: 'prompt', prompt: 'Look' }] })
    expect((await test()).actions).toMatchObject([{ success: true }])
    expect([started, began]).toEqual([[5], [{ sessionId: 'chat-1' }]])
    full = true
    expect((await test()).actions).toMatchObject([{ success: false, stderr: 'pager1 is full' }])
    expect(started).toHaveLength(1)
  })

  it('says that the network policy stopped a request, not that the receiver did', async () => {
    headers = { [BLOCKED_HEADER]: 'blocked' }
    const [last] = await fireAndFail()
    expect(last!.webhook).toMatchObject({ statusCode: 403, error: 'No.' })
  })

  it('says that the automation is gone, not which file is missing, when another window took the last one away', async () => {
    rmSync(join(root, 'automations.json'))
    const told = async (channel: string, ...args: unknown[]) => call(channel, ...args).then(() => 'done', (error: Error) => error.message)
    expect(await told(RPC_CHANNELS.automations.REPLAY, WORKSPACE_ID, 'pager1', 'LabelAdd')).toBe('Automation not found')
    expect(await told(RPC_CHANNELS.automations.DUPLICATE, WORKSPACE_ID, 'LabelAdd', 0)).toBe('Invalid automation reference: LabelAdd[0]')
    expect(await told(RPC_CHANNELS.automations.DELETE, WORKSPACE_ID, 'LabelAdd', 0)).toBe('Invalid automation reference: LabelAdd[0]')
    expect(await told(RPC_CHANNELS.automations.UPDATE_SCHEDULE, { workspaceId: WORKSPACE_ID, id: 'pager1' })).toBe('Scheduled task not found')
  })
})
