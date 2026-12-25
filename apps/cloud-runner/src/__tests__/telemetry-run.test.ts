/**
 * RUN-12 on the real runner (platform mode, as uid 65534 when the tests run as root) against RUN-01's fake platform,
 * the fake OpenAI-compatible model and two OTLP/HTTP JSON receivers: the operator's collector
 * (`NEXGILE_RUNNER_OTLP_ENDPOINT`) and the customer's (Settings → OpenTelemetry, `telemetry:setOtelSettings`).
 *
 * Checked: usage events add up to what the session counted and are never doubled across SIGKILLs at the five points;
 * operator metrics at the interval with clean labels; an RPC span child of the upgrade's `traceparent`; the two
 * exports kept apart; the redaction and volume limits; crash and rejection; and, over every runner started here,
 * every output line is JSON with the required fields and holds no token, key or prompt text. Every runner here has
 * NEXGILE_OTEL_LOG_CONTENT=1, which the operator's export ignores (OPS-07 step 6).
 *
 * About 2 minutes. `RUN12_LONG=1` makes the closed-collector run 10 minutes instead of 1.
 */
import { afterAll, beforeAll, describe, expect } from 'bun:test'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { agentTurnRequests, lastUserText, startFakeLlmServer, type FakeLlmServer } from '../../../electron/e2e/support/fake-llm-server.ts'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, giveToChild, isRoot } from './helpers/run-as.ts'
import { devEndpointEnv, freePort, parseRunnerLine, runnerDirs as newRunnerDirs, runnerEvents, runnerMustExit, spawnRunner, type RunnerDirs, type RunnerProcess } from './helpers/runner-process.ts'
import { storySteps } from './helpers/story.ts'
import { LOW_PRIORITY_LINES_PER_SECOND } from '../telemetry/logger.ts'
import { TEST_KILL_POINTS } from '../telemetry/usage.ts'

// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'
const LONG = process.env.RUN12_LONG === '1'

const FAKE_MODEL = 'fake-model'
const CONNECTION_KEY = ['sk-run12-', randomBytes(12).toString('hex')].join('')
const PROMPT_MARK = 'RUN12_PROMPT_TEXT_ALPHA_7Q'
const REPLY_MARK = 'RUN12_REPLY_TEXT_OMEGA_3Z'
/** What each scripted turn reports: prompt (input) and completion (output) tokens. */
const TURN_USAGE: Record<string, { prompt_tokens: number; completion_tokens: number }> = {
  T1: { prompt_tokens: 1200, completion_tokens: 40 },
  T2: { prompt_tokens: 1500, completion_tokens: 60 },
  T3: { prompt_tokens: 1700, completion_tokens: 70 },
  T4: { prompt_tokens: 1900, completion_tokens: 80 },
  T5: { prompt_tokens: 2100, completion_tokens: 90 },
  T6: { prompt_tokens: 2300, completion_tokens: 100 },
  T7: { prompt_tokens: 2500, completion_tokens: 110 },
  T8: { prompt_tokens: 2700, completion_tokens: 120 },
}
/** What a request beside a turn reports: the chat's title and the like, which are billed as events of their own. */
const SIDE_USAGE = { prompt_tokens: 17, completion_tokens: 3 }

const made: string[] = []
const tempDir = (prefix: string) => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  made.push(dir)
  return dir
}
function runnerDirs(): RunnerDirs {
  const dirs = newRunnerDirs()
  made.push(dirs.root)
  return dirs
}
const RUNNER_TMP = tempDir('runner-tmp-')
giveToChild(RUNNER_TMP)

/** Every runner this file started, so the last test reads all their output. */
const started: RunnerProcess[] = []

interface Received {
  path: string
  body: any
}

/** An OTLP/HTTP JSON receiver (`Bun.serve`), as a collector with a debug exporter would see the data. */
function otlpReceiver() {
  const received: Received[] = []
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname
      const text = await req.text()
      try {
        received.push({ path, body: JSON.parse(text) })
      } catch {
        received.push({ path, body: { raw: text.length } })
      }
      return Response.json({})
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    received,
    stop: () => server.stop(true),
    metricPoints(name: string): Array<{ attributes: Record<string, string>; value: number }> {
      const out: Array<{ attributes: Record<string, string>; value: number }> = []
      for (const r of received.filter(x => x.path === '/v1/metrics')) {
        for (const rm of r.body.resourceMetrics ?? []) for (const sm of rm.scopeMetrics ?? []) for (const m of sm.metrics ?? []) {
          if (m.name !== name) continue
          const points = m.sum?.dataPoints ?? m.gauge?.dataPoints ?? m.histogram?.dataPoints ?? []
          for (const p of points) out.push({ attributes: Object.fromEntries((p.attributes ?? []).map((kv: any) => [kv.key, kv.value.stringValue ?? String(kv.value.intValue ?? kv.value.doubleValue)])), value: Number(p.asDouble ?? p.count ?? 0) })
        }
      }
      return out
    },
    metricNames(): Set<string> {
      const names = new Set<string>()
      for (const r of received.filter(x => x.path === '/v1/metrics')) for (const rm of r.body.resourceMetrics ?? []) for (const sm of rm.scopeMetrics ?? []) for (const m of sm.metrics ?? []) names.add(m.name)
      return names
    },
    spans(): any[] {
      return received.filter(x => x.path === '/v1/traces').flatMap(r => (r.body.resourceSpans ?? []).flatMap((rs: any) => (rs.scopeSpans ?? []).flatMap((ss: any) => ss.spans ?? [])))
    },
    logEvents(): string[] {
      return received.filter(x => x.path === '/v1/logs').flatMap(r => (r.body.resourceLogs ?? []).flatMap((rl: any) => (rl.scopeLogs ?? []).flatMap((sl: any) => (sl.logRecords ?? []).map((l: any) => String(l.eventName)))))
    },
    resources(): Array<Record<string, string>> {
      return received.flatMap(r => [...(r.body.resourceMetrics ?? []), ...(r.body.resourceSpans ?? [])].map((x: any) => Object.fromEntries((x.resource?.attributes ?? []).map((kv: any) => [kv.key, kv.value.stringValue]))))
    },
  }
}

async function until<T>(what: string, check: () => T | undefined | null | false, timeoutMs = 20_000): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    const value = check()
    if (value) return value
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(50)
  }
}

describe.skipIf(!platformModeRunnable)('runner telemetry on a running runner (RUN-12)', () => {
  // One story on one runner: the turns counted, the crash at exit 70, the restarts and the closed collector are
  // what later tests read, so each test first runs the ones before it, each once (`storySteps`, DSK-13)
  const step = storySteps()
  let platform: FakePlatform
  let llm: FakeLlmServer
  let operator: ReturnType<typeof otlpReceiver>
  let customer: ReturnType<typeof otlpReceiver>
  const dirs = runnerDirs()
  let runner: RunnerProcess
  let conn: RpcConn
  let wsId = ''
  let sessionId = ''
  const personSub = randomUUID()
  const tokens: string[] = []

  function credentialFor(): string {
    const dir = tempDir('runner-cred-')
    const file = join(dir, 'runner-credential')
    platform.writeCredentialFile(file)
    giveToChild(dir)
    return file
  }

  async function start(env: Record<string, string> = {}): Promise<RunnerProcess> {
    const r = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: {
        NEXGILE_WORKSPACE_ID: platform.workspaceId,
        NEXGILE_RUNNER_ID: platform.runnerId,
        NEXGILE_PLATFORM_URL: platform.url,
        NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
        NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
        NEXGILE_RUNNER_CREDENTIAL_FILE: credentialFor(),
        NEXGILE_RUNNER_TEST_TIME_SCALE: '0.05',
        NEXGILE_RUNNER_OTLP_ENDPOINT: operator.url,
        NEXGILE_RUNNER_OTLP_PROTOCOL: 'http/json',
        NEXGILE_RUNNER_OTLP_INTERVAL_MS: '1000',
        NEXGILE_RUNNER_OTLP_HEADERS: 'x-collector-key=run12-collector-header-value',
        // OPS-07 step 6: the customer's content switch is set on every runner here; the operator's export ignores it
        NEXGILE_OTEL_LOG_CONTENT: '1',
        TMPDIR: RUNNER_TMP,
        ...devEndpointEnv(llm?.baseUrl),
        ...env,
      },
    })
    started.push(r)
    await r.waitReady(40_000)
    return r
  }

  async function connect(r: RunnerProcess, role: 'owner' | 'editor' | 'viewer' = 'owner', headers: Record<string, string> = {}, sub = personSub): Promise<RpcConn> {
    wsId = String(runnerEvents(r.output(), 'runner.engine_workspace').at(-1)?.id)
    const token = await platform.mintClientToken({ sub, role })
    tokens.push(token)
    const c = await connectRpc(r.rpcUrl, token, { workspaceId: wsId, headers })
    await c.invoke('window:switchWorkspace', wsId)
    return c
  }

  async function runTurn(c: RpcConn, id: string, mark: string): Promise<void> {
    const from = c.events.length
    await c.invoke('sessions:sendMessage', id, `${mark} ${PROMPT_MARK} please`)
    await until(`complete of ${mark}`, () => c.events.slice(from).some(e => e.channel === 'session:event' && (e.args?.[0] as { type?: string; sessionId?: string })?.type === 'complete' && (e.args?.[0] as { sessionId?: string }).sessionId === id), 90_000)
  }

  async function sessionUsage(c: RpcConn, id: string): Promise<{ inputTokens: number; outputTokens: number; costUsd: number }> {
    const sessions = await c.invoke<Array<{ id: string; tokenUsage?: { inputTokens: number; outputTokens: number; costUsd: number } }>>('sessions:get')
    return sessions.find(s => s.id === id)!.tokenUsage!
  }

  const billedEvents = () => platform.runnerEvents().filter(e => e.type === 'usage.ai_tokens' && e.sessionId === sessionId)
  const isSide = (e: { data: Record<string, unknown> }) => e.data.inputTokens === SIDE_USAGE.prompt_tokens
  /** The usage of the turns, without that of the requests beside them. */
  const usageEvents = () => billedEvents().filter(e => !isSide(e))

  /** The turns' billed input as the fake model reported it (one request per turn: no tools). */
  const billedInput = (marks: string[]) => marks.reduce((n, m) => n + TURN_USAGE[m]!.prompt_tokens, 0)

  beforeAll(async () => {
    platform = await startFakePlatform({ onBootstrapReissued: () => {} })
    operator = otlpReceiver()
    customer = otlpReceiver()
    llm = await startFakeLlmServer({
      reply: `${REPLY_MARK} done`,
      model: FAKE_MODEL,
      respond: body => {
        const text = lastUserText(body)
        const mark = Object.keys(TURN_USAGE).find(m => text.includes(`${m} ${PROMPT_MARK}`))
        // the agent's own requests carry tools, those beside a turn do not
        return mark ? { content: `${REPLY_MARK} ${mark}`, usage: Array.isArray(body?.tools) && body.tools.length > 0 ? TURN_USAGE[mark] : SIDE_USAGE } : undefined
      },
    })
    runner = await start()
    conn = await connect(runner, 'owner', { traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01' })
    await conn.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    expect(await conn.invoke<unknown>('settings:setupLlmConnection', {
      slug: 'fake-llm', credential: CONNECTION_KEY, baseUrl: llm.baseUrl, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL],
    })).toEqual({ success: true })
    await conn.invoke('LLM_Connection:setDefault', 'fake-llm')
    sessionId = (await conn.invoke<{ id: string }>('sessions:create', wsId, { permissionMode: 'allow-all', llmConnection: 'fake-llm', workingDirectory: 'none' })).id
  }, 90_000)

  afterAll(async () => {
    for (const r of started) if (r.proc.exitCode === null) await r.stop('SIGKILL')
    await platform?.stop()
    await llm?.close()
    operator?.stop()
    customer?.stop()
    for (const dir of made) rmSync(dir, { recursive: true, force: true })
  })

  step('two turns: two usage.ai_tokens events with each turn\'s billed input and the session\'s output and cost, no content, the sender as userId', async () => {
    await runTurn(conn, sessionId, 'T1')
    await runTurn(conn, sessionId, 'T2')
    const events = await until('two usage events at the platform', () => (usageEvents().length >= 2 ? usageEvents() : null))
    expect(events).toHaveLength(2)
    const usage = await sessionUsage(conn, sessionId)
    const sum = (key: string) => events.reduce((n, e) => n + Number(e.data[key]), 0)
    expect(sum('outputTokens')).toBe(usage.outputTokens)
    expect(sum('costUsd')).toBeCloseTo(usage.costUsd, 9)
    // The session's inputTokens is the last request's context (1500); the events bill each turn's input (1200 + 1500)
    expect(usage.inputTokens).toBe(TURN_USAGE.T2!.prompt_tokens)
    expect(sum('inputTokens')).toBe(billedInput(['T1', 'T2']))
    expect(agentTurnRequests(llm.requests, PROMPT_MARK).length).toBeGreaterThanOrEqual(2)
    // The requests beside the turns are billed too, each once and with its own tokens, and are in no turn's usage
    const beside = () => llm.requests.filter(r => r.method === 'POST' && !(r.body?.tools?.length > 0) && Object.keys(TURN_USAGE).some(m => lastUserText(r.body).includes(`${m} ${PROMPT_MARK}`)))
    const side = await until('an event for each request beside the turns', () => (billedEvents().filter(isSide).length === beside().length ? billedEvents().filter(isSide) : null))
    expect(side.length).toBeGreaterThan(0)
    expect(new Set(side.map(e => e.id)).size).toBe(side.length)
    for (const e of [...events, ...side]) {
      expect(e).toMatchObject({ sessionId, userId: personSub, data: { model: FAKE_MODEL, connectionKind: 'byok' } })
      expect(JSON.stringify(e)).not.toContain(PROMPT_MARK)
      expect(JSON.stringify(e)).not.toContain(REPLY_MARK)
    }
    const finished = await until('two turn_finished events', () => {
      const list = platform.runnerEvents().filter(e => e.type === 'session.turn_finished' && e.sessionId === sessionId)
      return list.length >= 2 ? list : null
    })
    expect(finished[0]).toMatchObject({ userId: personSub, data: { model: FAKE_MODEL, toolCalls: 0 } })
    expect(Number(finished[0]!.data.durationMs)).toBeGreaterThan(0)
  }, 120_000)

  step('exports the operator metrics at the interval, with the resource and no id in any label', async () => {
    const before = operator.received.filter(r => r.path === '/v1/metrics').length
    await Bun.sleep(2_600)
    expect(operator.received.filter(r => r.path === '/v1/metrics').length - before).toBeGreaterThanOrEqual(2)
    const names = operator.metricNames()
    for (const name of ['runner_up', 'runner_ready', 'runner_start_seconds', 'runner_rpc_requests_total', 'runner_rpc_duration_seconds', 'runner_ws_clients', 'runner_sessions_processing', 'runner_turns_total', 'runner_turn_seconds', 'runner_process_resident_bytes', 'runner_heap_used_bytes', 'runner_event_loop_lag_seconds', 'runner_disk_used_ratio', 'runner_volume_claim_total', 'runner_data_key_fetch_seconds']) {
      expect(names.has(name), name).toBe(true)
    }
    expect(operator.metricPoints('runner_turns_total').some(p => p.attributes.backend === 'pi' && p.attributes.outcome === 'ok' && p.value >= 2)).toBe(true)
    expect(operator.metricPoints('runner_ready').at(-1)!.value).toBe(1)
    const resource = operator.resources().at(-1)!
    expect(resource).toEqual({ 'service.name': 'nexgile-runner', 'service.version': expect.any(String), 'service.instance.id': platform.runnerId, 'nexgile.workspace_id': platform.workspaceId, 'nexgile.runner_id': platform.runnerId, 'deployment.environment': 'test' })
    // Every label value of every metric: never a session, thread, user or workspace id, nor a repository name
    const ids = [sessionId, personSub, platform.workspaceId, platform.runnerId, wsId]
    for (const r of operator.received.filter(x => x.path === '/v1/metrics')) {
      for (const rm of r.body.resourceMetrics) for (const sm of rm.scopeMetrics) for (const m of sm.metrics) {
        for (const p of m.sum?.dataPoints ?? m.gauge?.dataPoints ?? m.histogram?.dataPoints ?? []) {
          for (const kv of p.attributes ?? []) {
            const value = String(kv.value.stringValue ?? '')
            for (const id of ids) expect(value).not.toContain(id)
            expect(value).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/)
            // A path only as the disk's mount point (/data, /tmp), never a repository's owner/name
            if (kv.key !== 'mount') expect(value).not.toContain('/')
          }
        }
      }
    }
  }, 30_000)

  step('an RPC request makes a span with rpc.channel and rpc.code, the child of the upgrade request\'s traceparent', async () => {
    await conn.invoke('LLM_Connection:list')
    await expect(conn.invoke('nexgile:noSuchChannel')).rejects.toThrow()
    const channelOf = (s: any) => s.attributes.find((kv: any) => kv.key === 'rpc.channel')?.value.stringValue
    const span = await until('the RPC span of LLM_Connection:list', () => operator.spans().filter(s => s.name === 'rpc LLM_Connection' && channelOf(s) === 'LLM_Connection:list').at(-1))
    expect(span.traceId).toBe('0af7651916cd43dd8448eb211c80319c')
    expect(span.parentSpanId).toBe('b7ad6b7169203331')
    const attrs = Object.fromEntries(span.attributes.map((kv: any) => [kv.key, kv.value.stringValue]))
    expect(attrs).toMatchObject({ 'rpc.channel': 'LLM_Connection:list', 'rpc.code': 'OK', 'nexgile.principal_kind': 'person' })
    expect(attrs['nexgile.principal_id_hash']).toMatch(/^[0-9a-f]{16}$/)
    expect(JSON.stringify(span)).not.toContain(personSub)
    // No argument or result in any span: the prompt and the reply appear nowhere
    expect(JSON.stringify(operator.spans())).not.toContain(PROMPT_MARK)
    expect(JSON.stringify(operator.spans())).not.toContain(REPLY_MARK)
    expect(operator.spans().some(s => s.name === 'nexgile.turn')).toBe(true)
  }, 30_000)

  step('the customer\'s own export (set by the owner) gets nexgile.api_request; the operator collector gets none of its records', async () => {
    const editor = await connect(runner, 'editor', {}, randomUUID())
    await expect(editor.invoke('telemetry:setOtelSettings', { enabled: true, endpoint: customer.url, protocol: 'http/json', includeContent: false })).rejects.toThrow('FORBIDDEN_ROLE')
    await editor.close()
    await conn.invoke('telemetry:setOtelSettings', { enabled: true, endpoint: customer.url, protocol: 'http/json', includeContent: false })
    await runTurn(conn, sessionId, 'T3')
    await until('nexgile.api_request at the customer collector', () => customer.logEvents().includes('nexgile.api_request'), 30_000)
    expect(operator.logEvents()).toEqual([])
    expect(JSON.stringify(operator.received)).not.toContain('nexgile.api_request')
    // The customer never gets operator telemetry
    expect(JSON.stringify(customer.received)).not.toContain('runner_rpc_requests_total')
    expect(JSON.stringify(customer.received)).not.toContain('nexgile-runner')
    await conn.invoke('telemetry:setOtelSettings', { enabled: false, protocol: 'http/json', includeContent: false })
  }, 60_000)

  step('OPS-07: with NEXGILE_OTEL_LOG_CONTENT=1 and the customer\'s export including content, the customer gets the prompt and the operator collector never does', async () => {
    await conn.invoke('telemetry:setOtelSettings', { enabled: true, endpoint: customer.url, protocol: 'http/json', includeContent: true })
    await runTurn(conn, sessionId, 'T4')
    await until('the prompt at the customer collector', () => JSON.stringify(customer.received).includes(`T4 ${PROMPT_MARK}`), 30_000)
    // The operator's collector has exported since the turn (the interval is 1 s), and holds no prompt or reply
    const sent = operator.received.length
    await until('an operator export after the turn', () => operator.received.length > sent, 15_000)
    expect(JSON.stringify(operator.received)).not.toContain(PROMPT_MARK)
    expect(JSON.stringify(operator.received)).not.toContain(REPLY_MARK)
    expect(operator.logEvents()).toEqual([])
    await conn.invoke('telemetry:setOtelSettings', { enabled: false, protocol: 'http/json', includeContent: false })
  }, 120_000)

  step('a test hook\'s error line holds no JWT, Bearer token, nrs_, glpat- or registered key, only their markers', async () => {
    const jwt = ['eyJhbGciOiJFZERTQSJ9', 'eyJzdWIiOiJydW4xMiJ9', 'c2lnbmF0dXJlLXJ1bjEy'].join('.')
    const nrs = ['nr', 's_', randomBytes(16).toString('hex')].join('')
    const glpat = ['gl', 'pat-', randomBytes(10).toString('hex')].join('')
    const provider = `prov${randomBytes(9).toString('hex')}`
    await conn.invoke('test:logError', `failed with ${jwt} and Bearer abc.def then ${nrs} and ${glpat} and ${provider}`, provider)
    const line = await until('the hook\'s line', () => runner.output().split('\n').find(l => l.includes('"event":"test.log_error"')))
    for (const secret of [jwt, 'abc.def', nrs, glpat, provider]) expect(line).not.toContain(secret)
    for (const marker of ['[redacted:jwt]', '[redacted:bearer]', '[redacted:platform-token]', '[redacted:gitlab-token]', '[redacted:registered]']) expect(line).toContain(marker)
  }, 20_000)

  step('10,000 info and 10 error lines at once: all 10 errors, at most 1,100 lines, the drops counted by level', async () => {
    const dropsBefore = await droppedInfo()
    const outputBefore = runner.output().length
    await conn.invoke('test:logFlood', 10_000, 10)
    await Bun.sleep(300)
    const lines = runner.output().slice(outputBefore).split('\n').map(parseRunnerLine).filter(l => l?.component === 'test')
    expect(lines.filter(l => l!.level === 'error')).toHaveLength(10)
    // The limit holds per calendar second (admit() in telemetry/logger.ts), so a flood that runs into the next second
    // gets that second's allowance too (1,151 lines on a slow CI runner): each second is checked on its own
    const bySecond = Map.groupBy(lines, l => String(l!.ts).slice(0, 19))
    for (const [, inSecond] of bySecond) {
      expect(inSecond.filter(l => l!.level === 'info').length).toBeLessThanOrEqual(LOW_PRIORITY_LINES_PER_SECOND)
      expect(inSecond.length).toBeLessThanOrEqual(1_100)
    }
    const infos = lines.filter(l => l!.level === 'info').length
    // Every flood line not written is counted; the runner's own info lines in that second can be dropped too
    const counted = await droppedInfo() - dropsBefore
    expect(counted).toBeGreaterThanOrEqual(10_000 - infos)
    expect(counted).toBeLessThanOrEqual(10_000 - infos + 20)
  }, 30_000)

  async function droppedInfo(): Promise<number> {
    const metrics = await conn.invoke<Array<{ name: string; points: Array<{ labels: Record<string, string>; value: number }> }> | null>('test:metrics')
    return metrics?.find(m => m.name === 'runner_log_lines_dropped_total')?.points.find(p => p.labels.level === 'info')?.value ?? 0
  }

  step('an unhandled rejection is one error line and the runner keeps serving; a throw outside a request is one fatal line and exit 70', async () => {
    await conn.invoke('test:reject')
    await until('the rejection line', () => runnerEvents(runner.output(), 'runner.unhandled_rejection').length === 1)
    expect(await conn.invoke('test:whoami')).toMatchObject({ sub: personSub })
    await conn.invoke('test:crash')
    expect(await runner.exited).toBe(70)
    const fatal = runner.output().split('\n').map(parseRunnerLine).filter(l => l?.level === 'fatal')
    expect(fatal).toHaveLength(1)
    expect(fatal[0]).toMatchObject({ event: 'runner.crash', err: { message: 'test:crash: an error no handler caught' } })
    expect(String((fatal[0]!.err as { stack: string }).stack)).toContain('test-handlers.ts')
  }, 30_000)

  for (const point of TEST_KILL_POINTS) {
    step(`SIGKILL ${point.replace('_', ' ')}: after a restart and one more turn, the distinct ids sum to the session, and no id has two bodies`, async () => {
      if (runner.proc.exitCode === null) await runner.stop()
      const killed = await start({ NEXGILE_RUNNER_TEST_USAGE_KILL_AT: point })
      const c = await connect(killed)
      const mark = { noted: 'T7', session_saved: 'T8', marks_written: 'T4', queued: 'T5', sent: 'T6' }[point]
      const before = await sessionUsage(c, sessionId)
      await c.invoke('sessions:sendMessage', sessionId, `${mark} ${PROMPT_MARK} please`)
      const code = await killed.exited
      expect(code === 137 || code === -9 || killed.proc.signalCode === 'SIGKILL').toBe(true)
      runner = await start()
      conn = await connect(runner)
      await runTurn(conn, sessionId, 'T1')
      const usage = await sessionUsage(conn, sessionId)
      // Before the session was saved with it, the turn is in no total. After that it is in the session's, and billed (#1518)
      const lost = point === 'noted' ? 0 : TURN_USAGE[mark]!.completion_tokens
      expect(usage.outputTokens - before.outputTokens).toBe(lost + TURN_USAGE.T1!.completion_tokens)
      const all = await until('the usage after the restart', () => {
        const events = usageEvents()
        const byId = new Map(events.map(e => [e.id, e]))
        const sum = [...byId.values()].reduce((n, e) => n + Number(e.data.outputTokens), 0)
        return sum === usage.outputTokens ? events : null
      }, 30_000)
      const bodies = new Map<string, string>()
      for (const e of all) {
        const body = JSON.stringify(e.data)
        if (bodies.has(e.id)) expect(bodies.get(e.id)).toBe(body)
        bodies.set(e.id, body)
      }
      const distinct = [...new Map(all.map(e => [e.id, e])).values()]
      expect(distinct.reduce((n, e) => n + Number(e.data.outputTokens), 0)).toBe(usage.outputTokens)
      expect(distinct.reduce((n, e) => n + Number(e.data.costUsd), 0)).toBeCloseTo(usage.costUsd, 9)
    }, 150_000)
  }

  step('NEXGILE_RUNNER_TEST_HOOKS is refused in staging and production with exit 78, as a JSON line', async () => {
    for (const environment of ['staging', 'production']) {
      const { code, output } = await runnerMustExit({ NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: environment, NEXGILE_RUNNER_TEST_HOOKS: '1' })
      expect(code).toBe(78)
      expect(output).toContain(`NEXGILE_RUNNER_TEST_HOOKS is refused when NEXGILE_ENV is ${environment}`)
      for (const line of output.split('\n').filter(Boolean)) expect(parseRunnerLine(line), line).not.toBeNull()
    }
  }, 30_000)

  step(`with the collector's port closed for ${LONG ? 10 : 1} minute(s) the runner serves, counts the drops, and its heap stays bounded`, async () => {
    if (runner.proc.exitCode === null) await runner.stop()
    const closed = await freePort()
    runner = await start({ NEXGILE_RUNNER_OTLP_ENDPOINT: `http://127.0.0.1:${closed}` })
    conn = await connect(runner)
    const read = async () => {
      const metrics = await conn.invoke<Array<{ name: string; points: Array<{ labels: Record<string, string>; value: number }> }>>('test:metrics')
      const value = (name: string, labels: Record<string, string> = {}) => metrics.find(m => m.name === name)?.points.find(p => Object.entries(labels).every(([k, v]) => p.labels[k] === v))?.value ?? 0
      return { dropped: value('runner_telemetry_dropped_total', { signal: 'metrics' }) + value('runner_telemetry_dropped_total', { signal: 'traces' }), heap: value('runner_heap_used_bytes') }
    }
    const minutes = LONG ? 10 : 1
    const first = await read()
    const heaps: number[] = []
    const end = performance.now() + minutes * 60_000
    while (performance.now() < end) {
      await conn.invoke('LLM_Connection:list')
      heaps.push((await read()).heap)
      await Bun.sleep(1_000)
    }
    const last = await read()
    expect(last.dropped).toBeGreaterThan(first.dropped)
    const firstMinute = heaps.slice(0, 30).filter(Boolean)
    const lastMinute = heaps.slice(-30).filter(Boolean)
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0
    console.log(`[telemetry-run] collector closed ${minutes} min: dropped ${first.dropped} -> ${last.dropped}, heap median ${Math.round(median(firstMinute) / 1048576)} -> ${Math.round(median(lastMinute) / 1048576)} MiB`)
    expect(median(lastMinute) - median(firstMinute)).toBeLessThan(20 * 1024 * 1024)
    expect(runnerEvents(runner.output(), 'runner.telemetry_export_failed').length).toBeGreaterThan(0)
    expect(runnerEvents(runner.output(), 'runner.telemetry_export_failed').length).toBeLessThanOrEqual(minutes * 2 + 2)
  }, (LONG ? 11 : 2) * 60_000)

  step('every line every runner wrote is JSON with the required fields, and none holds a token, key or the prompt and reply', () => {
    const output = started.map(r => r.output()).join('\n')
    const lines = output.split('\n').filter(l => l.trim())
    expect(lines.length).toBeGreaterThan(100)
    const bad: string[] = []
    for (const line of lines) {
      const parsed = parseRunnerLine(line)
      if (!parsed) { bad.push(line.slice(0, 200)); continue }
      for (const key of ['ts', 'level', 'msg', 'component', 'workspace_id', 'runner_id', 'service', 'version', 'env']) if (!(key in parsed)) bad.push(`${key} missing: ${line.slice(0, 200)}`)
    }
    expect(bad).toEqual([])
    for (const secret of [dirs.devToken, CONNECTION_KEY, PROMPT_MARK, REPLY_MARK, 'run12-collector-header-value', ...tokens]) {
      expect(lines.filter(l => l.includes(secret)).map(l => l.slice(0, 400)), secret.slice(0, 12)).toEqual([])
    }
    expect(output).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}\.eyJ/)
    expect(output).not.toMatch(/ghs_[A-Za-z0-9]{8,}/)
    expect(output).not.toMatch(/nr[bs]_[A-Za-z0-9_-]{10,}/)
  })
})
