/**
 * DBR-10 on real Chromium: a turn that goes through a program whose source is lost (server-core's `spec-test-execution.ts`
 * with its `program` field, `program-pages.ts` and `browser/real-system.ts`) in this package's headless browser, against the
 * made-up program of the tests (`packages/spec-model/src/__tests__/fixtures/lost-invoices.ts`), served on 127.0.0.1. The
 * session is a double that browses and records like the agent; the browser, its pages, dialogs and pictures are real:
 *
 * - the words of all six screens and four of four messages are handed back, the one in an `alert` too, and how much a field
 *   takes; and a picture of each screen and each value that was recorded;
 * - a link to an address that is marked as the real system is not opened, no request of it leaves the browser, and the turn
 *   ends there; the same for a frame in a page.
 *
 * Without a Chromium for this Playwright the whole file is skipped with the reason.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { programPictureName } from '@nexgile/shared/specs/program-picture'
import { SPEC_PROGRAM_PAGES_FILE, specProgramPictureFile, specTestRunSourceSlug, type SpecProgramPages, type SpecTestExecutionEvidenceChunk, type SpecTestExecutionResult } from '@nexgile/shared/specs/test-execution-runner'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '@nexgile/server-core/handlers'
import { registerSpecTestExecutionHandlers } from '@nexgile/server-core/handlers/rpc/spec-test-execution'
import { explore, lostInvoices, LOST_INVOICES, readPage, type ExplorerBrowser } from '../../../spec-model/src/__tests__/fixtures/lost-invoices.ts'
import { HeadlessBrowserPaneManager } from '../manager'
import { loopbackOnlyNetwork } from '../network'
import { NO_SITE_RULES } from '../site-policy'
import { probeChromium, recordingLauncher, sayProbe } from './sealed-helpers'

const probe = await probeChromium()
sayProbe('lost-program.integration', probe)

const WORKSPACE_ID = 'ws-dbr10-chromium'
const TOKEN = ['nxa', 'program', 'chromium', 'token', '0123456789'].join('_')
let made = 0
const ids = () => ({ runId: `0193c000-0000-7000-8000-${String(++made).padStart(12, '0')}`, executionId: `0193c000-0000-7000-9000-${String(made).padStart(12, '0')}` })

interface Completion { sessionId: string; workspaceId: string; reason: 'complete' | 'interrupted' | 'error'; finalText?: string }
/** What the turn does: `browsed` says that a tool of the browser ended, `record` is a call of the session's own tools. */
interface Agent {
  browserId: string
  browsed: () => Promise<void>
  record: (tool: string, input: Record<string, unknown>) => Promise<void>
}

describe.skipIf(!probe.available)('a program without source in the runner\'s real browser (DBR-10)', () => {
  let server: ReturnType<typeof Bun.serve>
  let real: ReturnType<typeof Bun.serve>
  let origin = ''
  /** The "real system": another port of this machine, which must never be asked. */
  let live = ''
  const askedLive: string[] = []
  const dirs: string[] = []
  let manager: HeadlessBrowserPaneManager
  let savedConfig: string | null = null
  const configFile = join(CONFIG_DIR, 'config.json')
  const handlers = new Map<string, HandlerFn>()
  const results: SpecTestExecutionResult[] = []
  const launcher = recordingLauncher(probe)
  const listeners = new Set<(e: Completion) => void>()
  const activity = new Map<string, Set<(e?: unknown) => void>>()
  let turn: (agent: Agent) => Promise<void> = async () => {}
  let slug = ''
  let sessions = 0

  const ctx: RequestContext = { clientId: 'platform-conn-1', workspaceId: null, webContentsId: null }
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  async function run(id: ReturnType<typeof ids>, play: typeof turn, blocked: string[], path = '/'): Promise<SpecTestExecutionResult> {
    turn = play
    slug = specTestRunSourceSlug(id.runId)
    await call(RPC_CHANNELS.specs.RUN_TEST_EXECUTION, WORKSPACE_ID, {
      ...id, prompt: 'Go through it.', followUp: 'Go on.', environmentUrl: `${origin}${path}`, mcp: { url: 'https://platform.example.test/mcp', token: TOKEN }, maxCostUsd: 1, timeoutMs: 90_000, idleMs: 120_000, program: { blocked },
    })
    const until = Date.now() + 90_000
    while (Date.now() < until) {
      const found = results.find((r) => r.executionId === id.executionId)
      if (found) return found
      await Bun.sleep(20)
    }
    throw new Error('no result pushed')
  }
  async function pagesOf(id: ReturnType<typeof ids>): Promise<string[]> {
    const parts: Buffer[] = []
    for (let offset = 0; ; ) {
      const c = (await call(RPC_CHANNELS.specs.TEST_EXECUTION_EVIDENCE, WORKSPACE_ID, { ...id, name: SPEC_PROGRAM_PAGES_FILE, offset })) as SpecTestExecutionEvidenceChunk
      parts.push(Buffer.from(c.data, 'base64'))
      offset += c.bytes
      if (c.done) return (JSON.parse(Buffer.concat(parts).toString('utf-8')) as SpecProgramPages).pages
    }
  }

  beforeAll(() => {
    real = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (req) => { askedLive.push(new URL(req.url).pathname); return new Response('LIVE') } })
    live = `http://127.0.0.1:${real.port}`
    const program = lostInvoices({ realSystem: `${live}/orders` })
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (req) => (new URL(req.url).pathname === '/framed' ? new Response(`<!doctype html><title>Framed</title><h1>Framed</h1><iframe src="${live}/frame"></iframe>`, { headers: { 'content-type': 'text/html' } }) : program.handle(req)),
    })
    origin = `http://127.0.0.1:${server.port}`
    const dir = (name: string) => { const d = mkdtempSync(join(tmpdir(), `dbr10-${name}-`)); dirs.push(d); return d }
    const root = dir('ws')
    savedConfig = existsSync(configFile) ? readFileSync(configFile, 'utf-8') : null
    mkdirSync(CONFIG_DIR, { recursive: true })
    writeFileSync(configFile, JSON.stringify({ workspaces: [{ id: WORKSPACE_ID, name: 'DBR-10 Chromium', slug: 'dbr10c', rootPath: root, createdAt: 1 }], activeWorkspaceId: WORKSPACE_ID }))
    manager = new HeadlessBrowserPaneManager({ configDir: dir('config'), network: loopbackOnlyNetwork(), launch: launcher.launch, sweep: false, sitePolicy: NO_SITE_RULES })

    const emit = (id: string, e: unknown) => { for (const l of [...(activity.get(id) ?? [])]) l(e) }
    const complete = (e: Completion) => { for (const l of [...listeners]) l(e) }
    const manager_ = {
      async createSession() { return { id: `s${++sessions}` } },
      async sendMessage(id: string) {
        const browserId = await manager.createForSessionAsync(id, { workspaceId: WORKSPACE_ID })
        const own = slug
        const settled = () => Bun.sleep(60)
        const agent: Agent = {
          browserId,
          async browsed() { emit(id, { type: 'tool_result', toolName: 'mcp__session__browser_tool', isError: false }); await settled() },
          async record(tool, input) {
            const toolUseId = crypto.randomUUID()
            emit(id, { type: 'tool_start', toolName: `mcp__${own}__${tool}`, toolUseId, input })
            emit(id, { type: 'tool_result', toolName: `mcp__${own}__${tool}`, toolUseId, isError: false })
            await settled()
          },
        }
        void turn(agent).then(() => complete({ sessionId: id, workspaceId: WORKSPACE_ID, reason: 'complete', finalText: 'Done.' }), (err) => { console.error('the turn failed', err); complete({ sessionId: id, workspaceId: WORKSPACE_ID, reason: 'error' }) })
      },
      async cancelProcessing(id: string) { setTimeout(() => complete({ sessionId: id, workspaceId: WORKSPACE_ID, reason: 'interrupted' }), 5) },
      async deleteSession() {},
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
      push(_channel, _target, ...args) { results.push(args[1] as SpecTestExecutionResult) },
      async invokeClient() { return undefined },
      hasClientCapability() { return false },
      findClientsWithCapability() { return [] },
    }
    const quiet = () => {}
    registerSpecTestExecutionHandlers(rpc, {
      sessionManager: manager_ as unknown as HandlerDeps['sessionManager'],
      oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
      browserPaneManager: manager,
      platform: { appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true, logger: { info: quiet, warn: quiet, error: quiet, debug: quiet }, imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') } },
    } as HandlerDeps, { probe: async () => true, evidenceRoot: join(dir('evidence'), 'test-evidence') })
  })

  afterAll(async () => {
    await manager?.shutdown()
    for (const l of launcher.launched) await l.browser.close().catch(() => {})
    server?.stop(true)
    real?.stop(true)
    if (savedConfig === null) rmSync(configFile, { force: true })
    else writeFileSync(configFile, savedConfig)
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
  })

  /** Opens and sends pages in the real browser, as a person would: fills the fields and presses the button. */
  function browserOf(agent: Agent): ExplorerBrowser {
    const now = async () => {
      // an alert of the page is open: it is read, and then closed as the agent does with browser_handle_dialog
      let message: string | null = null
      const session = `s${sessions}`
      for (let i = 0; i < 100; i++) {
        const { card } = await manager.pageCardsAsync(session, undefined, { op: 'status' })
        if (card?.type === 'dialog') {
          message = card.message
          await agent.browsed()
          await manager.pageCardsAsync(session, undefined, { op: 'dialog', accept: true })
          break
        }
        if ((await Promise.race([manager.evaluate(agent.browserId, 'document.readyState').catch(() => null), Bun.sleep(300).then(() => null)])) === 'complete') break
        await Bun.sleep(20)
      }
      await agent.browsed()
      const page = readPage(String(await manager.evaluate(agent.browserId, 'document.documentElement.outerHTML')).replace(/<script[\s\S]*?<\/script>/g, ''))
      return { ...page, message: message ?? page.message }
    }
    return {
      async open(to) {
        if (to.startsWith(live)) throw new Error('not this one')
        await manager.navigate(agent.browserId, new URL(to, origin).href)
        return now()
      },
      async send(_to, values) {
        const before = await manager.evaluate(agent.browserId, `(() => { window.name = 'before'; const v = ${JSON.stringify(values)}; for (const [n, x] of Object.entries(v)) document.querySelector('[name="' + n + '"]').value = x; document.title = 'sent'; setTimeout(() => document.querySelector('form button').click(), 0); return document.title })()`)
        expect(before).toBe('sent')
        for (let i = 0; i < 100; i++) {
          await Bun.sleep(20)
          const { card } = await manager.pageCardsAsync(`s${sessions}`, undefined, { op: 'status' })
          if (card?.type === 'dialog') break
          const title = await Promise.race([manager.evaluate(agent.browserId, 'document.readyState + document.title').catch(() => 'sent'), Bun.sleep(300).then(() => 'sent')])
          if (typeof title === 'string' && title.startsWith('complete') && !title.endsWith('sent')) break
        }
        return now()
      },
    }
  }

  test('hands back the words of six screens and four of four messages, and a picture of each record', async () => {
    const id = ids()
    const recorded: Array<[string, Record<string, unknown>]> = []
    const result = await run(id, async (agent) => {
      const browser = browserOf(agent)
      await explore({ ...browser, open: async (to) => { const page = await browser.open(to.startsWith(live) ? '/' : to); return { ...page, links: page.links.filter((l) => !l.to.startsWith(live)) } } }, async (tool, input) => {
        recorded.push([tool, input])
        await agent.record(tool, input)
      })
    }, [live])
    expect([result.kind, result.error]).toEqual(['done', undefined])
    const pages = (await pagesOf(id)).join('\n')
    for (const name of Object.keys(LOST_INVOICES.screens)) expect([name, pages.includes(name)]).toEqual([name, true])
    for (const message of LOST_INVOICES.messages) expect([message, pages.includes(message)]).toEqual([message, true])
    for (const field of Object.values(LOST_INVOICES.screens).flatMap((s) => s.fields)) expect([field, pages.includes(field)]).toEqual([field, true])
    for (const words of ['maxlength 6', 'maxlength 40', '30 days', '1999']) expect([words, pages.includes(words)]).toEqual([words, true])
    // what somebody typed is not among the words
    expect(pages).not.toContain('24.12.1998')
    const names = new Set(recorded.flatMap(([tool, input]) => programPictureName(tool, input) ?? []))
    expect(new Set(result.evidence.map((e) => e.name))).toEqual(new Set([...[...names].map((n) => specProgramPictureFile(n)), SPEC_PROGRAM_PAGES_FILE]))
    expect(result.evidence.filter((e) => e.kind === 'screenshot').every((e) => e.bytes > 1_000)).toBe(true)
    expect(askedLive).toEqual([])
  }, 120_000)

  test('a link to the real system is not opened, and the turn ends there', async () => {
    const id = ids()
    const result = await run(id, async (agent) => {
      await agent.record('record_screen', { name: 'Main menu' })
      await manager.evaluate(agent.browserId, `[...document.links].find((l) => l.textContent === 'Live data').click()`)
      await Bun.sleep(5_000)
    }, [live])
    expect([result.kind, result.error]).toEqual(['error', 'production_address'])
    expect(result.evidence.map((e) => e.name)).toContain(specProgramPictureFile(programPictureName('record_screen', { name: 'Main menu' })!))
    expect(askedLive).toEqual([])
  }, 60_000)

  test('neither is it in a frame of a page, nor when the program itself is marked', async () => {
    const framed = await run(ids(), async () => { await Bun.sleep(5_000) }, [live], '/framed')
    expect(framed.error).toBe('production_address')
    const itself = await run(ids(), async () => { await Bun.sleep(5_000) }, [origin])
    expect(itself.error).toBe('production_address')
    expect(askedLive).toEqual([])
  }, 60_000)
})
