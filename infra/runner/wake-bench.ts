#!/usr/bin/env bun
/**
 * RUN-08's wake bench, with PLT-07's local Docker provider (`DockerRunnerProvider`) and RUN-02's image. Development
 * and test only; no gateway or browser is involved, so the numbers are the runner's own.
 *
 * - Wakes (`--runs`, default 50): one runner in `dev` mode on a fresh volume (`create`, `start`), then `stop` and
 *   `wake` in a loop. Each run is timed from the `wake()` call to the first `credentials:healthCheck` answered over
 *   the dev token on the published RPC port.
 * - Crash recovery (`--crash-runs`, default 0): one runner in `platform` mode against the fake platform and OPS-01's
 *   fake GitHub (relayed to the Docker network's gateway, `infra/dev/relay.ts`), with a fake model whose thread
 *   turn never answers. Each run starts a thread, `docker kill`s the runner mid-turn and wakes a new instance (a new
 *   instance id, so RUN-04's stale-lease wait of up to 90 s is part of it), and times the replacement's `/ready`
 *   and the thread's finished report (the runner resumes it by itself, RUN-08 step 6).
 *
 * - Scheduled wakes (`--schedule-runs`, default 0), on the same `platform` runner after the crash runs: a Once task
 *   at a minute at least 150 s away, the heartbeat's `nextWakeAt` (that minute less 60 s) read, a `stop`, then a
 *   `wake` at `nextWakeAt` as PLT-07's reconciler does; timed from the task's minute to its prompt at the model
 *   (RUN-08: within 2 minutes).
 *
 * Prints p50, p95 and the slowest of each, and writes them to `--out` (default `wake-bench.json`).
 *
 *   bash infra/runner/wake-bench.sh --runs 50 --crash-runs 10 --schedule-runs 2
 */
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { CREDENTIAL_FILE, DockerRunnerProvider } from '../../apps/platform-api/src/modules/runners/providers/docker.ts'
import { runnerLabels, volumeSpec, type RunnerSpec } from '../../apps/platform-api/src/modules/runners/provider.ts'
import { loadDockerRunnerSecurity } from '../../apps/platform-api/src/modules/runners/providers/docker-security.ts'
import { connectRpc, type RpcConn } from '../../apps/cloud-runner/src/__tests__/helpers/rpc-client.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { freePort } from '../../apps/cloud-runner/src/__tests__/helpers/runner-process.ts'
import { allMessagesText, lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, type FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { startFakeGitHub } from '../dev/fake-github/server.ts'
import { startRelay, type Relay } from '../dev/relay.ts'

interface Options { runs: number; crashRuns: number; scheduleRuns: number; image: string; out: string; network: string }

function parseArgs(argv: string[]): Options {
  const get = (name: string) => {
    const i = argv.indexOf(name)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const int = (name: string, fallback: number) => {
    const raw = get(name)
    const n = raw === undefined ? fallback : Number(raw)
    if (!Number.isInteger(n) || n < 0 || n > 1000) {
      console.error(`${name} must be a whole number from 0 to 1000`)
      process.exit(2)
    }
    return n
  }
  return {
    runs: int('--runs', 50),
    crashRuns: int('--crash-runs', 0),
    scheduleRuns: int('--schedule-runs', 0),
    image: get('--image') ?? process.env.RUNNER_IMAGE ?? 'nexgile/cloud-runner:dev',
    out: resolve(get('--out') ?? 'wake-bench.json'),
    network: get('--network') ?? 'nexgile-wake-bench',
  }
}

const RESUMED_WORDS = 'The cloud runner stopped while you were working'
const REPO = 'acme-dev/hello-world'
const FAKE_MODEL = 'fake-model'

function docker(...args: string[]): string {
  const r = spawnSync('docker', args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`docker ${args[0]} ${args[1] ?? ''}: ${(r.stderr || r.stdout).trim().split('\n')[0]}`)
  return r.stdout.trim()
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))] ?? 0
}

function summary(values: number[]) {
  return { runs: values.length, p50Ms: percentile(values, 50), p95Ms: percentile(values, 95), slowestMs: values.length ? Math.max(...values) : 0, runsMs: values }
}

async function until<T>(what: string, read: () => Promise<T> | T, ok: (value: T) => boolean, timeoutMs: number, stepMs = 100): Promise<T> {
  const end = performance.now() + timeoutMs
  for (;;) {
    let value: T | undefined
    try {
      value = await read()
      if (ok(value)) return value
    } catch {
      // not yet
    }
    if (performance.now() > end) throw new Error(`${what}: not within ${timeoutMs} ms`)
    await Bun.sleep(stepMs)
  }
}

/** The published host port of a container's port. */
function hostPort(container: string, port: number): number {
  const line = docker('port', container, `${port}/tcp`).split('\n').find(l => l.startsWith('127.0.0.1:')) ?? ''
  const n = Number(line.split(':').at(-1))
  if (!Number.isInteger(n) || n <= 0) throw new Error(`no published port ${port} on ${container}`)
  return n
}

async function ready(container: string): Promise<boolean> {
  const res = await fetch(`http://127.0.0.1:${hostPort(container, 9101)}/ready`).catch(() => null)
  return res?.status === 200
}

const token = () => `bench_${randomBytes(32).toString('base64url')}`

/**
 * RUN-09's profile, as platform-api's Docker provider gives every runner (`providerFor`, RUNNER_DOCKER_SECURITY_DIR):
 * since RUN-16 a runner without it cannot start bubblewrap and never becomes ready, so a bench without it timed out.
 */
const runnerSecurity = () => loadDockerRunnerSecurity(process.env.RUNNER_DOCKER_SECURITY_DIR || resolve(import.meta.dir, 'security'))

function baseSpec(opts: Options, ids: { orgId: string; workspaceId: string }, runnerInstanceId: string, bootstrapToken: string, env: Record<string, string>): RunnerSpec {
  return {
    ...ids,
    runnerInstanceId,
    image: opts.image,
    resourceClass: 'small',
    volume: volumeSpec('small'),
    env,
    bootstrapToken,
    security: runnerSecurity(),
    labels: runnerLabels({ ...ids, runnerInstanceId }),
  }
}

function provider(opts: Options, dir: string): DockerRunnerProvider {
  return new DockerRunnerProvider({
    env: 'development',
    network: opts.network,
    platformUrl: 'http://127.0.0.1:9',
    bootstrapDir: join(dir, 'bootstrap'),
    // No fake GitHub certificate: the runners get no NEXGILE_DEV_GH_* (the crash runs use the fake's HTTP listener)
    devGhCaFile: join(dir, 'no-fake-github-ca.pem'),
  })
}

/** Wakes in `dev` mode: stop, then wake, timed to the first answered `credentials:healthCheck`. */
async function wakeBench(opts: Options, dir: string): Promise<{ firstStartMs: number; wakes: ReturnType<typeof summary> }> {
  const p = provider(opts, dir)
  const ids = { orgId: randomUUID(), workspaceId: randomUUID() }
  const devEnv = {
    NEXGILE_RUNNER_MODE: 'dev',
    NEXGILE_ENV: 'development',
    NEXGILE_RUNNER_DEV_TOKEN_FILE: CREDENTIAL_FILE,
    NEXGILE_RUNNER_DATA_DIR: '/data',
    NEXGILE_CONFIG_DIR: '/data/config',
    NEXGILE_WORKSPACE_ROOT: '/data/workspace',
    HOME: '/data/home',
  }
  let instance = randomUUID()
  let devToken = token()
  const spec = () => baseSpec(opts, ids, instance, devToken, devEnv)
  const answered = async (ref: string): Promise<number> => {
    const t0 = performance.now()
    await until('credentials:healthCheck', async () => {
      const conn: RpcConn = await connectRpc(`ws://127.0.0.1:${hostPort(ref, 9100)}`, devToken)
      try {
        await conn.invoke('credentials:healthCheck')
        return true
      } finally {
        await conn.close().catch(() => {})
      }
    }, ok => ok, 180_000, 50)
    return performance.now() - t0
  }
  const { volumeRef } = await p.ensureVolume(spec())
  let ref = ''
  let firstStartMs = 0
  const wakes: number[] = []
  try {
    ref = (await p.create(spec())).providerRef
    const started = performance.now()
    await p.start(ref)
    await answered(ref)
    firstStartMs = Math.round(performance.now() - started)
    console.log(`first start: ${firstStartMs} ms`)
    for (let i = 1; i <= opts.runs; i++) {
      await p.stop(ref, { graceSeconds: 25 })
      instance = randomUUID()
      devToken = token()
      const t0 = performance.now()
      ref = (await p.wake(ref, spec())).providerRef
      await answered(ref)
      const ms = Math.round(performance.now() - t0)
      wakes.push(ms)
      console.log(`wake ${i}/${opts.runs}: ${ms} ms`)
    }
  } finally {
    if (ref) await p.delete(ref).catch(() => {})
    await p.deleteVolume(volumeRef).catch(() => {})
  }
  return { firstStartMs, wakes: summary(wakes) }
}

/** Crash recovery in `platform` mode: kill mid-turn, wake a new instance, time `/ready` and the finished report. */
async function crashBench(opts: Options, dir: string): Promise<{ ready: ReturnType<typeof summary>; finished: ReturnType<typeof summary>; scheduled?: ReturnType<typeof summary> }> {
  const p = provider(opts, dir)
  docker('network', 'inspect', opts.network) // made by the wake runs, or below
  const gateway = docker('network', 'inspect', '--format', '{{(index .IPAM.Config 0).Gateway}}', opts.network)
  const relays: Relay[] = []
  const relay = async (port: number) => { relays.push(await startRelay(gateway, port, port)) }

  const gh = await startFakeGitHub({ port: 0 })
  const ghPort = Number(new URL(gh.apiUrl).port)
  await relay(ghPort)
  const ghUrl = `http://${gateway}:${ghPort}`

  const threads = new Map<string, { first: number; resumed: number }>()
  /** Scheduled prompts the model was asked to run: marker and when (epoch ms). */
  const scheduled = new Map<string, number>()
  const llm = await startFakeLlmServer({
    reply: 'Done.',
    model: FAKE_MODEL,
    respond: (body): FakeTurn | undefined => {
      const startTool = offeredToolName(body, /start_thread$/)
      if (startTool) {
        if (lastMessageRole(body) !== 'user') return { content: 'Started a thread.' }
        const text = lastUserText(body)
        const at = text.lastIndexOf('<event source="person"')
        const kind = /BENCH_([A-Z0-9]+) please/.exec(at >= 0 ? text.slice(at) : '')?.[1]
        return kind ? { toolCalls: [{ name: startTool, arguments: { title: `Bench ${kind}`, task: `BENCHTASK_${kind}: say hello.` } }] } : { content: 'NO_REPLY' }
      }
      const report = offeredToolName(body, /report_to_project$/)
      if (report) {
        if (lastMessageRole(body) !== 'user') return { content: 'Reported.' }
        const kind = /BENCHTASK_([A-Z0-9]+)/.exec(allMessagesText(body))?.[1]
        if (!kind) return undefined
        const seen = threads.get(kind) ?? { first: 0, resumed: 0 }
        threads.set(kind, seen)
        if (lastUserText(body).includes(RESUMED_WORDS)) {
          seen.resumed++
          return { toolCalls: [{ name: report, arguments: { outcome: 'finished', summary: 'Said hello.', did: 'Said hello.' } }] }
        }
        seen.first++
        return { content: 'Working on it.', holdUntil: new Promise(() => {}) }
      }
      const marker = /(BENCHSCHED_[0-9]+): say pong/.exec(lastUserText(body))?.[1]
      if (marker && Array.isArray(body?.tools) && body.tools.length > 0 && lastMessageRole(body) === 'user') {
        if (!scheduled.has(marker)) scheduled.set(marker, Date.now())
        return { content: 'Pong.' }
      }
      return undefined
    },
  })
  const llmPort = Number(new URL(llm.baseUrl).port)
  await relay(llmPort)

  const platformPort = await freePort()
  let bootstrap = ''
  const platform: FakePlatform = await startFakePlatform({
    port: platformPort,
    publicUrl: `http://${gateway}:${platformPort}`,
    onBootstrapReissued: next => { bootstrap = next },
    github: { apiUrl: ghUrl, webUrl: ghUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem, installationId: 1001, repositories: [REPO], mountRoot: '/data/workspace' },
  })
  await relay(platformPort)
  bootstrap = platform.bootstrapToken

  const ids = { orgId: platform.orgId, workspaceId: platform.workspaceId }
  let instance = randomUUID()
  const spec = () => baseSpec(opts, ids, instance, bootstrap, {
    NEXGILE_RUNNER_MODE: 'platform',
    NEXGILE_ENV: 'development',
    NEXGILE_WORKSPACE_ID: platform.workspaceId,
    NEXGILE_RUNNER_ID: instance,
    NEXGILE_PLATFORM_URL: platform.url,
    NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
    NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
    GITHUB_API_URL: ghUrl,
    GITHUB_WEB_URL: ghUrl,
    // The provider takes upper-case names only; the runner's HTTP clients read NO_PROXY too
    NO_PROXY: `${gateway},localhost,127.0.0.1`,
    // RUN-11: the fake model through the relay, the one local address the provider setup accepts
    NEXGILE_DEV_ENDPOINT_HOSTS: `${gateway}:${llmPort}`,
  })
  const ownerSub = randomUUID()
  const connect = async (ref: string): Promise<RpcConn> => connectRpc(`ws://127.0.0.1:${hostPort(ref, 9100)}`, await platform.mintClientToken({ sub: ownerSub, role: 'owner', rid: instance }))
  const checkout = `/data/workspace/${REPO}`

  const { volumeRef } = await p.ensureVolume(spec())
  let ref = ''
  const readyMs: number[] = []
  const finishedMs: number[] = []
  const scheduledMs: number[] = []
  try {
    ref = (await p.create(spec())).providerRef
    await p.start(ref)
    await until('the first start ready', () => ready(ref), ok => ok, 240_000, 250)
    let conn = await connect(ref)
    const wsId = (await conn.invoke<Array<{ id: string }>>('workspaces:get'))[0]!.id
    await conn.invoke('window:switchWorkspace', wsId)
    const projects = await conn.invoke<Array<{ config: { id: string; workingDirectory?: string } }>>('projects:get', wsId)
    const projectId = projects.find(x => x.config.workingDirectory === checkout)!.config.id
    // RUN-03 clones after /ready; the summary answers once the checkout is there
    const head = (await until('the checkout', () => conn.invoke<{ headSha: string }>('cloud-workspace:get-trust-summary', checkout), s => !!s?.headSha, 180_000, 500)).headSha
    await conn.invoke('cloud-workspace:trust-repository', checkout, head)
    await conn.invoke('LLM_Connection:save', { slug: 'fake-llm', name: 'Fake model', providerType: 'pi_compat', authType: 'api_key_with_endpoint', createdAt: Date.now() })
    await conn.invoke('settings:setupLlmConnection', { slug: 'fake-llm', credential: 'sk-bench-fake', baseUrl: `http://${gateway}:${llmPort}/v1`, customEndpoint: { api: 'openai-completions' }, defaultModel: FAKE_MODEL, models: [FAKE_MODEL] })
    await conn.invoke('LLM_Connection:setDefault', 'fake-llm')
    await conn.invoke('threads:setSettings', { exploreOnFirstOpen: false, maxAtOnce: 3, defaultIsolation: 'folder' })
    await conn.invoke('threads:updateProjectSettings', wsId, projectId, { startPolicy: 'start' })
    for (let i = 1; i <= opts.crashRuns; i++) {
      const kind = `C${i}`
      await conn.invoke('threads:sendMessage', wsId, projectId, `BENCH_${kind} please`)
      await until(`thread ${kind} working`, () => threads.get(kind)?.first ?? 0, n => n > 0, 120_000)
      await conn.close().catch(() => {})
      docker('kill', ref)
      const t0 = performance.now()
      instance = randomUUID()
      ref = (await p.wake(ref, spec())).providerRef
      await until(`instance ${i} ready`, () => ready(ref), ok => ok, 300_000, 250)
      const r = Math.round(performance.now() - t0)
      await until(`thread ${kind} resumed`, () => threads.get(kind)?.resumed ?? 0, n => n > 0, 120_000)
      conn = await connect(ref)
      await conn.invoke('window:switchWorkspace', wsId)
      await until(`thread ${kind} finished`, async () => {
        const state = await conn.invoke<{ threads: Array<{ task: string; lastReport?: { report: { outcome: string } } }> }>('threads:getProject', wsId, projectId)
        return state.threads.find(t => t.task.includes(`BENCHTASK_${kind}`))?.lastReport?.report.outcome
      }, outcome => outcome === 'finished', 120_000, 250)
      const f = Math.round(performance.now() - t0)
      readyMs.push(r)
      finishedMs.push(f)
      console.log(`crash ${i}/${opts.crashRuns}: ready ${r} ms, thread finished ${f} ms after the kill`)
    }
    for (let i = 1; i <= opts.scheduleRuns; i++) {
      const marker = `BENCHSCHED_${i}`
      const due = Math.ceil((Date.now() + 150_000) / 60_000) * 60_000
      const d = new Date(due)
      await conn.invoke('automations:createSchedule', {
        workspaceId: wsId,
        name: marker,
        prompt: `${marker}: say pong.`,
        cron: `${d.getUTCMinutes()} ${d.getUTCHours()} ${d.getUTCDate()} ${d.getUTCMonth() + 1} *`,
        timezone: 'UTC',
        runAt: d.toISOString(),
      })
      const from = platform.heartbeats().length
      const wakeAt = new Date(due - 60_000).toISOString()
      await until(`nextWakeAt ${wakeAt}`, () => platform.heartbeats().slice(from).some(b => b.nextWakeAt === wakeAt), ok => ok, 60_000, 250)
      await conn.close().catch(() => {})
      await p.stop(ref, { graceSeconds: 25 })
      // PLT-07 wakes it at nextWakeAt
      const wait = Date.parse(wakeAt) - Date.now()
      if (wait > 0) await Bun.sleep(wait)
      instance = randomUUID()
      ref = (await p.wake(ref, spec())).providerRef
      await until(`scheduled run ${i}`, () => scheduled.get(marker) ?? 0, at => at > 0, 240_000, 250)
      const late = scheduled.get(marker)! - due
      scheduledMs.push(late)
      console.log(`scheduled ${i}/${opts.scheduleRuns}: woken at nextWakeAt, its prompt reached the model ${late} ms after its minute`)
      await until(`instance ready after scheduled run ${i}`, () => ready(ref), ok => ok, 120_000, 250)
      conn = await connect(ref)
      await conn.invoke('window:switchWorkspace', wsId)
    }
    await conn.close().catch(() => {})
  } catch (error) {
    // The runner's own lines say why, before its container goes
    if (ref) {
      const lines = spawnSync('docker', ['logs', ref], { encoding: 'utf8' }).stdout.split('\n').filter(l => l && !/heartbeat|SchedulerService/.test(l))
      console.error(`runner log (without heartbeats, last 100 lines):\n${lines.slice(-100).join('\n')}`)
    }
    throw error
  } finally {
    if (ref) await p.delete(ref).catch(() => {})
    await p.deleteVolume(volumeRef).catch(() => {})
    for (const r of relays) await r.close().catch(() => {})
    await platform.stop()
    await llm.close()
    await gh.stop()
  }
  return { ready: summary(readyMs), finished: summary(finishedMs), ...(opts.scheduleRuns > 0 ? { scheduled: summary(scheduledMs) } : {}) }
}

async function main(): Promise<number> {
  const opts = parseArgs(process.argv.slice(2))
  if (process.env.NEXGILE_ENV === 'staging' || process.env.NEXGILE_ENV === 'production') {
    console.error('wake-bench is for development and test only')
    return 2
  }
  // This process calls the relays on the Docker gateway too (the fake platform mints tokens at the fake GitHub's
  // gateway address). Bun reads the proxy variables once at start and matches no address range in NO_PROXY, so with
  // a proxy set those calls would go to the proxy: wake-bench.sh starts it without them.
  const proxied = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy'].filter(name => process.env[name])
  if (proxied.length > 0) {
    console.error(`wake-bench talks only to local fakes and Docker: run it without ${proxied.join(', ')} (wake-bench.sh does)`)
    return 2
  }
  const imageId = docker('image', 'inspect', '--format', '{{.Id}}', opts.image)
  const dir = mkdtempSync(join(tmpdir(), 'wake-bench-'))
  mkdirSync(join(dir, 'bootstrap'), { recursive: true })
  const result: Record<string, unknown> = { image: opts.image, imageId, at: new Date().toISOString() }
  let failed = false
  // Each part's numbers are written even when a later part fails
  const part = async (name: string, run: () => Promise<unknown>) => {
    try {
      result[name] = await run()
    } catch (error) {
      failed = true
      result[name] = { error: error instanceof Error ? error.message : String(error) }
      console.error(`${name} failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
    }
  }
  try {
    if (opts.runs > 0) await part('wake', () => wakeBench(opts, dir))
    if (opts.crashRuns > 0 || opts.scheduleRuns > 0) {
      if (opts.runs === 0) spawnSync('docker', ['network', 'create', '--label', 'nexgile.managed=1', opts.network])
      await part('crashRecovery', () => crashBench(opts, dir))
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
    writeFileSync(opts.out, `${JSON.stringify(result, null, 2)}\n`)
  }
  const w = result.wake as { wakes?: ReturnType<typeof summary> } | undefined
  if (w?.wakes) console.log(`wakes: p50 ${w.wakes.p50Ms} ms, p95 ${w.wakes.p95Ms} ms, slowest ${w.wakes.slowestMs} ms over ${w.wakes.runs}`)
  const c = result.crashRecovery as { ready: ReturnType<typeof summary>; finished: ReturnType<typeof summary>; scheduled?: ReturnType<typeof summary> } | undefined
  if (c?.ready && c.ready.runs > 0) console.log(`crash recovery: ready p50 ${c.ready.p50Ms} ms, slowest ${c.ready.slowestMs} ms; finished slowest ${c.finished.slowestMs} ms over ${c.ready.runs}`)
  if (c?.scheduled) console.log(`scheduled wakes: run p50 ${c.scheduled.p50Ms} ms, slowest ${c.scheduled.slowestMs} ms after the task's minute over ${c.scheduled.runs}`)
  console.log(`wrote ${opts.out}`)
  return failed ? 1 : 0
}

process.exit(await main())
