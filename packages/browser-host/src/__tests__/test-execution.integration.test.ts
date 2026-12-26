/**
 * TST-4.1 on real Chromium: server-core's test execution channel (`spec-test-execution.ts`) driving this package's
 * headless browser host, as the cloud runner wires them (`browserPaneManager: browserHost.manager`), against a fixture
 * shop served on 127.0.0.1. The session manager is a double whose turn browses like the agent (the same session's
 * browser); everything the browser makes is real:
 *
 * - the browser is open on the environment's address and recording before the turn's message goes;
 * - the turn's WebM (and a GIF in the kept session's next execution) and the final PNG screenshot are handed back,
 *   read in parts through the evidence channel, and gone from the browser's own step files;
 * - an address the browser may not open still runs the turn (`navigate_failed`), and closing the run removes the
 *   session's browser files;
 * - a run's sign-ins stay from one execution to the next and end with the run (#1743).
 *
 * Without a Chromium for this Playwright the whole file is skipped with the reason.
 */

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS, type PushTarget } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { specTestRunSourceSlug, type SpecTestExecutionEvidenceChunk, type SpecTestExecutionResult } from '@nexgile/shared/specs/test-execution-runner'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { registerSpecTestExecutionHandlers } from '@nexgile/server-core/handlers/rpc/spec-test-execution'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'
import { mainProfileFile } from '../profiles'
import { NO_SITE_RULES } from '../site-policy'
import { probeChromium, recordingLauncher, sayProbe } from './sealed-helpers'

const probe = await probeChromium()
sayProbe('test-execution.integration', probe)

const WORKSPACE_ID = 'ws-tst4-chromium'
const RUN = '0193c000-0000-7000-8000-000000000001'
const EXECUTION_1 = '0193c000-0000-7000-9000-000000000001'
const EXECUTION_2 = '0193c000-0000-7000-9000-000000000002'
const RUN_BLOCKED = '0193c000-0000-7000-8000-000000000002'
const EXECUTION_3 = '0193c000-0000-7000-9000-000000000003'
const RUN_SIGNED_IN = '0193c000-0000-7000-8000-000000000003'
const EXECUTION_4 = '0193c000-0000-7000-9000-000000000004'
const EXECUTION_5 = '0193c000-0000-7000-9000-000000000005'
const RUN_AFTER = '0193c000-0000-7000-8000-000000000004'
const EXECUTION_6 = '0193c000-0000-7000-9000-000000000006'
const TOKEN = ['nxa', 'testrun', 'chromium', 'token', '0123456789'].join('_')

const SHOP = (title: string, body: string) => `<!doctype html><html><head><title>${title}</title></head><body style="font:16px sans-serif">${body}</body></html>`
/** The cookies each visit of the cart came with. */
const cartCookies: string[] = []
const fixture = (req: Request): Response => {
  const path = new URL(req.url).pathname
  if (path === '/sign-in') return new Response(SHOP('Signed in', '<h1>Hello Carla</h1><script>localStorage.basket = "40"</script>'), { headers: { 'content-type': 'text/html', 'set-cookie': 'customer=carla; Path=/; Max-Age=86400' } })
  if (path === '/cart') cartCookies.push(req.headers.get('cookie') ?? '')
  if (path === '/cart') return new Response(SHOP('Cart', '<h1>Your cart</h1><p id="total">Total: 12.00</p>'), { headers: { 'content-type': 'text/html' } })
  return new Response(SHOP('Fixture shop', '<h1>Fixture shop</h1><a href="/cart">Cart</a>'), { headers: { 'content-type': 'text/html' } })
}

interface Completion { sessionId: string; workspaceId: string; reason: 'complete' | 'interrupted' | 'error'; finalText?: string }

describe.skipIf(!probe.available)('a test execution in the runner\'s real browser (TST-4.1)', () => {
  let server: ReturnType<typeof Bun.serve>
  let origin = ''
  let configDir = ''
  let root = ''
  let evidenceRoot = ''
  let manager: HeadlessBrowserPaneManager
  let savedConfig: string | null = null
  const configFile = join(CONFIG_DIR, 'config.json')
  const handlers = new Map<string, HandlerFn>()
  const pushes: Array<{ channel: string; target: PushTarget; args: unknown[] }> = []
  const sent: Array<{ id: string; message: string }> = []
  const deleted: string[] = []
  /** Where each turn found its browser when its message arrived. */
  const urlsAtTurn: string[] = []
  const listeners = new Set<(e: Completion) => void>()
  const activity = new Map<string, Set<(e?: unknown) => void>>()
  let n = 0
  const launcher = recordingLauncher(probe)

  const ctx: RequestContext = { clientId: 'platform-conn-1', workspaceId: null, webContentsId: null }
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  const ended = async (executionId: string): Promise<SpecTestExecutionResult> => {
    const until = Date.now() + 60_000
    while (Date.now() < until) {
      const found = pushes.find((p) => (p.args[1] as SpecTestExecutionResult).executionId === executionId)
      if (found) return found.args[1] as SpecTestExecutionResult
      await Bun.sleep(20)
    }
    throw new Error('no result pushed')
  }
  const readWhole = async (runId: string, executionId: string, name: string): Promise<Buffer> => {
    const parts: Buffer[] = []
    let offset = 0
    for (;;) {
      const c = (await call(RPC_CHANNELS.specs.TEST_EXECUTION_EVIDENCE, WORKSPACE_ID, { runId, executionId, name, offset, maxBytes: 64 * 1024 })) as SpecTestExecutionEvidenceChunk
      parts.push(Buffer.from(c.data, 'base64'))
      offset += c.bytes
      if (c.done) return Buffer.concat(parts)
    }
  }
  const request = (runId: string, executionId: string, extra: Record<string, unknown> = {}) => ({
    runId, executionId, prompt: 'Run the case.', followUp: 'Run the next case.', environmentUrl: `${origin}/`,
    mcp: { url: 'https://platform.example.test/mcp', token: TOKEN }, maxCostUsd: 1, timeoutMs: 60_000, ...extra,
  })

  beforeAll(() => {
    server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: fixture })
    origin = `http://127.0.0.1:${server.port}`
    configDir = mkdtempSync(join(tmpdir(), 'tst4-chromium-config-'))
    root = mkdtempSync(join(tmpdir(), 'tst4-chromium-ws-'))
    evidenceRoot = join(mkdtempSync(join(tmpdir(), 'tst4-chromium-evidence-')), 'test-evidence')
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'TST-4 Chromium', slug: 'tst4c', rootPath: root, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
    manager = new HeadlessBrowserPaneManager({ configDir, network: loopbackOnlyNetwork(), launch: launcher.launch, sweep: false, sitePolicy: NO_SITE_RULES })

    // the agent's turn: it finds the shop open, goes to the cart in the same browser, waits, and records its result
    const sessions = {
      async createSession() { return { id: `s${++n}` } },
      async sendMessage(id: string, message: string) {
        sent.push({ id, message })
        const browserId = await manager.createForSessionAsync(id, { workspaceId: WORKSPACE_ID })
        urlsAtTurn.push(manager.listInstances().find((i) => i.id === browserId)?.url ?? '')
        void (async () => {
          await Bun.sleep(1_200)
          await manager.navigate(browserId, `${origin}/cart`).catch(() => {})
          await Bun.sleep(1_200)
          const slug = specTestRunSourceSlug(id === 's1' || id === 's2' ? RUN : RUN_BLOCKED)
          for (const l of [...(activity.get(id) ?? [])]) l({ type: 'tool_result', toolName: `mcp__${slug}__record_test_result`, isError: false })
          for (const l of [...listeners]) l({ sessionId: id, workspaceId: WORKSPACE_ID, reason: 'complete', finalText: 'Recorded.' })
        })()
      },
      async cancelProcessing() {},
      async deleteSession(id: string) { deleted.push(id) },
      getSessionSnapshot(id: string) { return { id, model: 'deepseek-chat', tokenUsage: { inputTokens: 0, outputTokens: 0, costUsd: 0, totalTokens: 0, contextTokens: 0 } } },
      onSessionComplete(l: (e: Completion) => void) { listeners.add(l); return () => listeners.delete(l) },
      onSessionActivity(id: string, l: (e?: unknown) => void) {
        const set = activity.get(id) ?? new Set()
        set.add(l)
        activity.set(id, set)
        return () => set.delete(l)
      },
    }
    const rpc: RpcServer = {
      handle(channel, handler) { handlers.set(channel, handler) },
      push(channel, target, ...args) { pushes.push({ channel, target, args }) },
      async invokeClient() { return undefined },
      hasClientCapability() { return false },
      findClientsWithCapability() { return [] },
    }
    const quiet = () => {}
    registerSpecTestExecutionHandlers(rpc, {
      sessionManager: sessions as unknown as HandlerDeps['sessionManager'],
      oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
      browserPaneManager: manager,
      platform: { appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true, logger: { info: quiet, warn: quiet, error: quiet, debug: quiet }, imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') } },
    } as HandlerDeps, { probe: async () => true, evidenceRoot })
  })

  afterAll(async () => {
    await manager?.shutdown()
    for (const l of launcher.launched) await l.browser.close().catch(() => {})
    server?.stop(true)
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
    for (const dir of [configDir, root, join(evidenceRoot, '..')]) if (dir) rmSync(dir, { recursive: true, force: true })
  })

  const stepFiles = (sessionId: string, kind: 'recordings' | 'screenshots') => {
    const dir = join(configDir, 'browser', 'artifacts', sessionId, kind)
    return existsSync(dir) ? readdirSync(dir) : []
  }

  test('records the turn as a WebM, photographs where it ended, and hands both back out of the browser\'s step files', async () => {
    await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, WORKSPACE_ID, request(RUN, EXECUTION_1, { idleMs: 120_000 }))
    const result = await ended(EXECUTION_1)
    expect(urlsAtTurn[0]).toBe(`${origin}/`)
    expect(result).toMatchObject({ kind: 'done', recorded: true, sessionId: 's1' })
    expect(result.warnings).toBeUndefined()
    expect(result.evidence.map((e) => [e.name, e.contentType])).toEqual([['recording.webm', 'video/webm'], ['final-screenshot.png', 'image/png']])
    const webm = await readWhole(RUN, EXECUTION_1, 'recording.webm')
    expect(webm.length).toBe(result.evidence[0]!.bytes)
    expect(webm.length).toBeGreaterThan(1_000)
    expect(webm.subarray(0, 4).toString('hex')).toBe('1a45dfa3')
    const png = await readWhole(RUN, EXECUTION_1, 'final-screenshot.png')
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    // the browser keeps no copy: not the video, not its captions file, not the screenshot
    expect(stepFiles('s1', 'recordings')).toEqual([])
    expect(stepFiles('s1', 'screenshots')).toEqual([])
    expect(manager.listInstances().find((i) => i.url === `${origin}/cart`)).toBeDefined()
  }, 90_000)

  test('runs the next execution in the same browser, from where the last one left it, recorded as a GIF', async () => {
    const start = await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, WORKSPACE_ID, request(RUN, EXECUTION_2, { recording: 'gif', idleMs: 120_000 }))
    expect(start).toEqual({ sessionId: 's1', continued: true, toolsReachable: true })
    const result = await ended(EXECUTION_2)
    // opened at the address again before the turn
    expect(urlsAtTurn[1]).toBe(`${origin}/`)
    expect(result.evidence.map((e) => e.name)).toEqual(['recording.gif', 'final-screenshot.png'])
    expect((await readWhole(RUN, EXECUTION_2, 'recording.gif')).subarray(0, 6).toString()).toBe('GIF89a')
    expect(sent.map((s) => [s.id, s.message])).toEqual([['s1', 'Run the case.'], ['s1', 'Run the next case.']])
  }, 90_000)

  test('closing the run removes the session\'s browser files and the evidence', async () => {
    expect(await call(RPC_CHANNELS.specs.CLOSE_TEST_RUN, WORKSPACE_ID, RUN)).toEqual({ closed: true })
    expect(deleted).toEqual(['s1'])
    const until = Date.now() + 5_000
    while (existsSync(join(configDir, 'browser', 'artifacts', 's1')) && Date.now() < until) await Bun.sleep(50)
    expect(existsSync(join(configDir, 'browser', 'artifacts', 's1'))).toBe(false)
    expect(existsSync(join(evidenceRoot, RUN))).toBe(false)
  }, 30_000)

  test('an address the browser may not open still runs the turn, and says so', async () => {
    await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, WORKSPACE_ID, request(RUN_BLOCKED, EXECUTION_3, { environmentUrl: 'https://blocked.example.test/', idleMs: 120_000 }))
    const result = await ended(EXECUTION_3)
    expect(result).toMatchObject({ kind: 'done', warnings: ['navigate_failed'] })
    expect(result.evidence.map((e) => e.name)).toEqual(['recording.webm', 'final-screenshot.png'])
    await call(RPC_CHANNELS.specs.CLOSE_TEST_RUN, WORKSPACE_ID, RUN_BLOCKED)
  }, 90_000)

  test('a sign-in stays for the run\'s next execution, and a later run begins without it', async () => {
    const profile = mainProfileFile(configDir, null)
    rmSync(profile, { force: true })
    await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, WORKSPACE_ID, request(RUN_SIGNED_IN, EXECUTION_4, { idleMs: 120_000 }))
    const first = await ended(EXECUTION_4)
    expect(cartCookies.at(-1)).toBe('')
    const browserId = await manager.createForSessionAsync(first.sessionId!, { workspaceId: WORKSPACE_ID })
    await manager.navigate(browserId, `${origin}/sign-in`)

    await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, WORKSPACE_ID, request(RUN_SIGNED_IN, EXECUTION_5, { idleMs: 120_000 }))
    await ended(EXECUTION_5)
    expect(cartCookies.at(-1)).toBe('customer=carla')
    await call(RPC_CHANNELS.specs.CLOSE_TEST_RUN, WORKSPACE_ID, RUN_SIGNED_IN)
    // a profile would be written when the browser closes
    await Bun.sleep(1_000)
    expect(existsSync(profile)).toBe(false)

    await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, WORKSPACE_ID, request(RUN_AFTER, EXECUTION_6, { idleMs: 120_000 }))
    await ended(EXECUTION_6)
    expect(cartCookies.at(-1)).toBe('')
    await call(RPC_CHANNELS.specs.CLOSE_TEST_RUN, WORKSPACE_ID, RUN_AFTER)
  }, 120_000)
})
