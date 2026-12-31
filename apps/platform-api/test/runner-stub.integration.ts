/**
 * The runner stub in Docker against a real internal listener (PLT-15 M1, step 6): the Docker provider starts the stub,
 * the stub registers with its bootstrap token and heartbeats, and the workspace becomes `running` through the
 * readiness check `registered`. Also: the stub's refusal and retry paths run as plain containers, a revoked token
 * stops its heartbeats, a stop revokes every token, and the create and wake times are printed.
 *
 * The internal listener is a Bun.serve on the Docker bridge gateway (port 0), so containers reach it as
 * `host.docker.internal:<port>`. Needs `docker info` to succeed; otherwise every test is skipped with the reason.
 * The world's clock follows the wall clock here. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Server } from 'bun'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { createRunnerControl } from '../src/modules/runners/control.ts'
import { newRunnerToken } from '../src/modules/runners/credentials.ts'
import { runnerBusyFrom } from '../src/modules/runners/heartbeat.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { DockerRunnerProvider, layerVolumeName, spawnDocker, VOLUME_LAYERS } from '../src/modules/runners/providers/docker.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'

const STUB = 'nexgile/runner-stub:dev'
const NETWORK = 'nexgile-plt15-test'
const STUB_DIR = resolve(import.meta.dir, 'fixtures/runner-stub')
const root = mkdtempSync(join(tmpdir(), 'plt15-stub-'))
const bootstrapDir = join(root, 'runner-bootstrap')
const HEARTBEAT_SECONDS = 5
const TIMING_RUNS = Math.max(1, Number(process.env.RUNNER_TIMING_RUNS ?? 3))
const TOKEN_TEXT = /nr[bs]_[A-Za-z0-9_-]{43}/

async function docker(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return spawnDocker(args, { timeoutMs: 300_000 })
}

/** The bridge gateway the containers reach as host.docker.internal, or the reason the tests cannot run. */
const setup: Promise<{ skip: string } | { gateway: string }> = (async () => {
  const info = await docker('info', '--format', '{{.ServerVersion}}')
  if (info.code !== 0) return { skip: `docker info failed: ${(info.stderr.trim().split('\n')[0] ?? '').slice(0, 200)}` }
  // Always rebuilt: the stub's control-channel client is part of this issue (cached layers make it quick).
  const built = await docker('build', '-t', STUB, STUB_DIR)
  if (built.code !== 0) return { skip: `could not build ${STUB}: ${(built.stderr.trim().split('\n').at(-1) ?? '').slice(0, 200)}` }
  const gw = await docker('network', 'inspect', 'bridge', '--format', '{{(index .IPAM.Config 0).Gateway}}')
  const gateway = gw.stdout.trim()
  if (gw.code !== 0 || !/^\d+\.\d+\.\d+\.\d+$/.test(gateway)) return { skip: `no bridge gateway address: ${gw.stderr.trim().slice(0, 200)}` }
  return { gateway }
})()

let reason: string | null = null
let w: Awaited<ReturnType<typeof import('./helpers/two-orgs.ts').orgsWorld>>
let ctx: Awaited<ReturnType<typeof import('./helpers/two-orgs.ts').twoOrgs>>
let runners: RunnerServices
let dp: DockerRunnerProvider
let listener: Server<undefined> | null = null
let platformUrl = ''
let app: ReturnType<typeof w.app>
let tick: ReturnType<typeof setInterval> | undefined
const captured = createCapturingLogger({ env: 'test', version: 'test' })
const containers: string[] = []
const workspaceIds: string[] = []
let cfg: PlatformConfig

beforeAll(async () => {
  const s = await setup
  if ('skip' in s) {
    reason = s.skip
    console.warn(`[runner-stub] skipped: ${reason}`)
    return
  }
  const helpers = await import('./helpers/two-orgs.ts')
  w = await helpers.orgsWorld()
  ctx = await helpers.twoOrgs(w, 'stub')
  w.clock.now = Date.now()
  tick = setInterval(() => {
    w.clock.now = Date.now()
  }, 50)
  const base = testConfig()
  cfg = { ...base, runners: { ...base.runners, provider: 'docker', image: STUB, startTimeoutSeconds: 90, stopGraceSeconds: 5, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
  const metrics = createHttpMetrics()
  const auditSink = createAuditSink({ db: w.t.db, env: 'test' })
  // The listener first (port 0), then the provider that tells runners where it is.
  let fetchInternal: ((req: Request, socketIp: string | undefined) => Response | Promise<Response>) | null = null
  listener = Bun.serve<undefined>({
    hostname: s.gateway,
    port: 0,
    fetch: (req, server) => (fetchInternal ? fetchInternal(req, server.requestIP(req)?.address) : new Response(null, { status: 503 })),
  })
  platformUrl = `http://host.docker.internal:${listener.port}`
  mkdirSync(bootstrapDir, { recursive: true })
  dp = new DockerRunnerProvider({ env: 'test', network: NETWORK, platformUrl, bootstrapDir, devGhCaFile: join(root, 'no-cert.pem') })
  runners = createRunnerServices({
    config: cfg,
    db: w.t.db,
    logger: captured.logger,
    metrics,
    auditSink,
    keys: w.deps.keys,
    now: () => Date.now(),
    provider: dp,
    inProcess: false,
    activity: { openConnections: async () => 0, runnerBusy: runnerBusyFrom(w.t.db, () => Date.now()) },
  })
  const runnerControl = createRunnerControl({ config: cfg, db: w.t.db, logger: captured.logger, metrics, auditSink, providerOf: () => dp, keys: w.deps.keys, now: () => Date.now(), heartbeatSeconds: HEARTBEAT_SECONDS })
  app = w.app({ config: { runners: cfg.runners }, deps: { runners, runnerControl } })
  fetchInternal = (req, socketIp) => app.internalApp.app.fetch(req, { socketIp })
}, 300_000)

afterAll(async () => {
  if (tick) clearInterval(tick)
  for (const c of containers) await docker('container', 'rm', '-f', c)
  const left = await docker('container', 'ls', '-aq', '--filter', `network=${NETWORK}`)
  for (const id of left.stdout.split('\n').filter(Boolean)) await docker('container', 'rm', '-f', id)
  // The workspace volume and its three overlay layers (RUN-09).
  for (const id of workspaceIds) await docker('volume', 'rm', '-f', `nexgile-ws-${id}`, ...VOLUME_LAYERS.map((l) => layerVolumeName(id, l)))
  await docker('network', 'rm', NETWORK)
  listener?.stop(true)
  if (w) {
    // No runner token in the platform's log lines.
    expect([...captured.lines, ...app.lines].filter((l) => TOKEN_TEXT.test(l))).toEqual([])
    await w.close()
  }
  rmSync(root, { recursive: true, force: true })
}, 120_000)

// ---- helpers ----

let n = 0
async function newWorkspace(): Promise<string> {
  const orgId = ctx.orgA.id
  const inst = Bun.randomUUIDv7()
  const repo = Bun.randomUUIDv7()
  const now = new Date()
  const k = ++n + Math.floor(Math.random() * 1e5) * 100
  await w.t.admin`
    insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
    values (${inst}, ${orgId}, 'github', ${String(27_000_000 + k)}, ${`st-${k}`}, 'organization', 'selected', ${now}, ${now})`
  await w.t.admin`
    insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
    values (${repo}, ${orgId}, ${inst}, 'github', ${String(28_000_000 + k)}, ${`acme-dev/st-${k}`}, 'main', true,
      ${`http://127.0.0.1:4110/acme-dev/st-${k}`}, ${`http://127.0.0.1:4110/acme-dev/st-${k}.git`}, ${now})`
  // Creates are limited per member: each through an app of its own.
  const res = await w.app({ config: { runners: cfg.runners }, deps: { runners } }).call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `stub-${k}`, repositoryIds: [repo] })
  if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
  workspaceIds.push(res.body.workspace.id)
  return res.body.workspace.id as string
}

async function row(id: string): Promise<Record<string, any>> {
  const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
  return r!
}

async function activeInstance(id: string): Promise<string | null> {
  const [r] = (await w.t.admin`select id from runner_instances where workspace_id = ${id} and stopped_at is null`) as Array<{ id: string }>
  return r?.id ?? null
}

/** Reconcile until `done` or `ms` pass. */
async function drive(id: string, done: (r: Record<string, any>) => boolean, ms: number): Promise<{ row: Record<string, any>; ms: number }> {
  const started = performance.now()
  for (;;) {
    await runners.reconciler!.reconcileOne(ctx.orgA.id, id)
    const r = await row(id)
    if (done(r)) return { row: r, ms: performance.now() - started }
    if (performance.now() - started > ms) throw new Error(`workspace ${id} is ${r.state}/${r.state_reason} after ${ms} ms`)
    await Bun.sleep(200)
  }
}

async function logsOf(container: string): Promise<string> {
  const r = await docker('container', 'logs', container)
  return `${r.stdout}${r.stderr}`
}

async function until<T>(fn: () => Promise<T | null | undefined | false>, ms: number, what: string): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > deadline) throw new Error(`${what} within ${ms} ms`)
    await Bun.sleep(200)
  }
}

async function stubState(id: string): Promise<Record<string, any>> {
  const s = await dp.status((await row(id)).provider_ref)
  const res = await fetch(new URL('/stub', s.endpoint!.healthUrl), { signal: AbortSignal.timeout(2000) })
  return (await res.json()) as Record<string, any>
}

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)] as number
}

// ---- tests ----

describe('the runner stub on the Docker provider', () => {
  test(
    'registers with its bootstrap token (the workspace becomes running), heartbeats every 5 s, and prints no token',
    async () => {
      if (reason) return
      const id = await newWorkspace()
      const up = await drive(id, (r) => r.state === 'running' || r.state === 'failed', 90_000)
      expect([up.row.state, up.row.state_reason]).toEqual(['running', 'ready'])
      console.log(`[runner-stub] create→running (registered) ${(up.ms / 1000).toFixed(2)} s`)
      const container = up.row.provider_ref as string
      const instance = (await activeInstance(id))!
      expect(container).toBe(`nexgile-runner-${instance}`)
      // The token went once the workspace was running; its folder stays mounted (emptied) until the runner stops
      expect(readdirSync(join(bootstrapDir, instance))).toEqual([])

      // Two heartbeats, about 5 s apart, and the stored row moves.
      await until(async () => ((await logsOf(container)).match(/^heartbeat 200 running$/gm)?.length ?? 0) >= 1, 20_000, 'a first heartbeat')
      const first = (await w.t.admin`select busy, at from runner_heartbeats where runner_instance_id = ${instance}`) as Array<{ busy: boolean; at: Date }>
      expect(first).toHaveLength(1)
      expect(first[0]!.busy).toBe(false)
      await until(async () => ((await logsOf(container)).match(/^heartbeat 200 running$/gm)?.length ?? 0) >= 2, 20_000, 'a second heartbeat')
      const second = (await w.t.admin`select at from runner_heartbeats where runner_instance_id = ${instance}`) as Array<{ at: Date }>
      expect(new Date(second[0]!.at).getTime()).toBeGreaterThan(new Date(first[0]!.at).getTime())

      const logs = await logsOf(container)
      expect(logs.match(/^registered (.+)$/gm)).toEqual([`registered ${instance}`])
      expect(logs).not.toMatch(TOKEN_TEXT)
      expect(logs.match(/nr[bs]_/g)).toBeNull()
      // The register answer's clone URLs went through the provider's reachableFromRunner.
      const state = await stubState(id)
      expect(state.cloneUrls).toHaveLength(1)
      expect(state.cloneUrls[0]).toStartWith('http://host.docker.internal:4110/acme-dev/')
      expect(JSON.stringify(state)).not.toMatch(TOKEN_TEXT)

      // busy reported by the stub reaches runnerBusy within one heartbeat.
      const healthUrl = (await dp.status(container)).endpoint!.healthUrl
      await fetch(new URL('/stub', healthUrl), { method: 'POST', body: JSON.stringify({ busy: true }) })
      const busy = runnerBusyFrom(w.t.db, () => Date.now())
      await until(() => busy(id, ctx.orgA.id), 15_000, 'runnerBusy true')
      await fetch(new URL('/stub', healthUrl), { method: 'POST', body: JSON.stringify({ busy: false }) })
      await until(async () => (await busy(id, ctx.orgA.id)) === false, 15_000, 'runnerBusy false')

      // A revoked session: the stub prints `heartbeat refused 401`, stops heartbeating and keeps answering health.
      await w.t.admin`update runner_credentials set revoked_at = now() where runner_instance_id = ${instance}`
      await until(async () => (await logsOf(container)).includes('heartbeat refused 401'), 20_000, 'heartbeat refused 401')
      const count = ((await logsOf(container)).match(/^heartbeat /gm) ?? []).length
      await Bun.sleep(HEARTBEAT_SECONDS * 1000 + 1500)
      expect(((await logsOf(container)).match(/^heartbeat /gm) ?? []).length).toBe(count)
      expect((await fetch(healthUrl)).status).toBe(200)

      // Stop: stopped within 60 s, and no credential of the instance is left active.
      expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${id}/stop`)).status).toBe(200)
      const stopped = await drive(id, (r) => r.state === 'stopped', 60_000)
      console.log(`[runner-stub] stop→stopped ${(stopped.ms / 1000).toFixed(2)} s`)
      const active = (await w.t.admin`select count(*)::int as c from runner_credentials where runner_instance_id = ${instance} and (revoked_at is null or revoked_at > now())`)[0].c
      expect(active).toBe(0)
    },
    240_000,
  )

  test(
    `create and wake times over ${TIMING_RUNS} runs (registered included)`,
    async () => {
      if (reason) return
      const creates: number[] = []
      const wakes: number[] = []
      for (let i = 0; i < TIMING_RUNS; i++) {
        const id = await newWorkspace()
        creates.push((await drive(id, (r) => r.state === 'running', 90_000)).ms)
        expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${id}/stop`)).status).toBe(200)
        await drive(id, (r) => r.state === 'stopped', 60_000)
        expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${id}/start`)).status).toBe(200)
        wakes.push((await drive(id, (r) => r.state === 'running', 60_000)).ms)
        const container = (await row(id)).provider_ref as string
        expect((await logsOf(container)).match(/^registered /gm)).toHaveLength(1)
        expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${id}/stop`)).status).toBe(200)
        await drive(id, (r) => r.state === 'stopped', 60_000)
      }
      const s = (ms: number) => `${(ms / 1000).toFixed(2)} s`
      console.log(`[runner-stub] ${TIMING_RUNS} runs: create p95 ${s(p95(creates))} (max ${s(Math.max(...creates))}), wake p95 ${s(p95(wakes))} (max ${s(Math.max(...wakes))})`)
      expect(p95(creates)).toBeLessThanOrEqual(90_000)
      expect(p95(wakes)).toBeLessThanOrEqual(30_000)
    },
    TIMING_RUNS * 200_000,
  )
})

describe('the stub as a plain container', () => {
  async function runStub(env: Record<string, string>, token: string | null): Promise<string> {
    const dir = mkdtempSync(join(root, 'cred-'))
    chmodSync(dir, 0o755)
    const file = join(dir, 'runner-credential')
    if (token !== null) {
      writeFileSync(file, token)
      chmodSync(file, 0o644)
    }
    const name = `nexgile-plt15-stub-${Bun.randomUUIDv7()}`
    containers.push(name)
    const args = ['run', '-d', '--name', name, '--add-host', 'host.docker.internal:host-gateway', '-v', `${dir}:/run/nexgile-bootstrap:ro`, '-e', 'NEXGILE_RUNNER_CREDENTIAL_FILE=/run/nexgile-bootstrap/runner-credential']
    for (const [k, v] of Object.entries(env)) args.push('-e', `${k}=${v}`)
    const r = await docker(...args, STUB)
    if (r.code !== 0) throw new Error(`docker run failed: ${r.stderr}`)
    return name
  }

  test(
    'an unknown bootstrap token: `register refused 401` and exit 75 (and the platform logs runner_auth_refused)',
    async () => {
      if (reason) return
      const name = await runStub({ NEXGILE_PLATFORM_URL: platformUrl }, newRunnerToken('bootstrap'))
      const exit = await until(async () => {
        const r = await docker('container', 'inspect', '--format', '{{.State.Status}} {{.State.ExitCode}}', name)
        return r.stdout.trim().startsWith('exited') ? r.stdout.trim() : null
      }, 30_000, 'the stub exits')
      expect(exit).toBe('exited 75')
      const logs = await logsOf(name)
      expect(logs).toContain('register refused 401')
      expect(logs).not.toMatch(TOKEN_TEXT)
      expect(app.logs().some((e) => e.event === 'runner_auth_refused' && e.reason === 'token_invalid')).toBe(true)
    },
    60_000,
  )

  test(
    'a platform that cannot be reached: `register failed network`, retried, and health keeps answering',
    async () => {
      if (reason) return
      const name = await runStub({ NEXGILE_PLATFORM_URL: 'http://host.docker.internal:1' }, newRunnerToken('bootstrap'))
      await until(async () => ((await logsOf(name)).match(/^register failed network$/gm)?.length ?? 0) >= 2, 30_000, 'two failed registers')
      const status = await docker('container', 'inspect', '--format', '{{.State.Status}}', name)
      expect(status.stdout.trim()).toBe('running')
      const health = await docker('container', 'exec', name, 'bun', '-e', "const r = await fetch('http://127.0.0.1:9101/health'); console.log(r.status)")
      expect(health.stdout.trim()).toBe('200')
    },
    60_000,
  )

  test(
    'no NEXGILE_PLATFORM_URL or no token: `register skipped`, and health answers',
    async () => {
      if (reason) return
      const noUrl = await runStub({}, newRunnerToken('bootstrap'))
      const noToken = await runStub({ NEXGILE_PLATFORM_URL: platformUrl }, null)
      await until(async () => (await logsOf(noUrl)).includes('register skipped no NEXGILE_PLATFORM_URL'), 20_000, 'skipped (no URL)')
      await until(async () => (await logsOf(noToken)).includes('register skipped no bootstrap token'), 20_000, 'skipped (no token)')
      for (const name of [noUrl, noToken]) expect((await docker('container', 'inspect', '--format', '{{.State.Status}}', name)).stdout.trim()).toBe('running')
    },
    60_000,
  )
})
