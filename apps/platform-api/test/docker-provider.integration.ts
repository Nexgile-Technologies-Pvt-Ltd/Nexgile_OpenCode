/**
 * The Docker provider on a real Docker daemon (PLT-07 M2): the provider contract suite with the runner stub image
 * (step 14), or RUN-02's image with RUNNER_TEST_IMAGE=nexgile/cloud-runner:dev (PLT-15 M2), what `docker inspect`
 * shows of a runner container, the bootstrap file seen from uid 10001, the start and wake timings over 20 runs
 * (printed p95), and the reconciler with this
 * provider: create to running, `docker kill` restarted as a new instance, four kills in 10 minutes ending in
 * `crash_loop`, stop keeping the volume and start bringing back its files.
 *
 * Skipped with a printed reason when `docker info` fails or the image cannot be built. The image is
 * `nexgile/runner-stub:dev` (built here from test/fixtures/runner-stub when missing), or RUNNER_TEST_IMAGE.
 * The reconciler part also needs TEST_DATABASE_URL (`bun run test:platform`).
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createAuditSink } from '../src/audit/sink.ts'
import { testConfig, type PlatformConfig } from '../src/config.ts'
import { createRunnerServices, type RunnerServices } from '../src/modules/runners/index.ts'
import { healthCheck, ReadinessChecks } from '../src/modules/runners/readiness.ts'
import { contractSpec, runProviderContract } from '../src/modules/runners/provider-contract.ts'
import { containerName, DockerRunnerProvider, spawnDocker } from '../src/modules/runners/providers/docker.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { createHttpMetrics } from '../src/observability/metrics.ts'

const STUB = 'nexgile/runner-stub:dev'
const IMAGE = process.env.RUNNER_TEST_IMAGE?.trim() || STUB
const NETWORK = 'nexgile-plt07-test'
const STUB_DIR = resolve(import.meta.dir, 'fixtures/runner-stub')
const bootstrapDir = join(mkdtempSync(join(tmpdir(), 'plt07-docker-')), 'runner-bootstrap')

async function docker(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return spawnDocker(args, { timeoutMs: 300_000 })
}

/** Why the Docker tests cannot run here, or null. Builds the stub image when it is missing. */
const skipReason: Promise<string | null> = (async () => {
  const info = await docker('info', '--format', '{{.ServerVersion}}')
  if (info.code !== 0) return `docker info failed: ${(info.stderr.trim().split('\n')[0] ?? '').slice(0, 200)}`
  if ((await docker('image', 'inspect', '--format', '{{.Id}}', IMAGE)).code === 0) return null
  if (IMAGE !== STUB) return `the image ${IMAGE} is not present (RUNNER_TEST_IMAGE)`
  const built = await docker('build', '-t', STUB, STUB_DIR)
  return built.code === 0 ? null : `could not build ${STUB}: ${(built.stderr.trim().split('\n').at(-1) ?? '').slice(0, 200)}`
})()

/**
 * The provider's own behaviour, without a control channel: the platform URL is a closed port, so the stub's register
 * fails with a network error and it keeps retrying while it answers health (runner-stub.integration.ts covers
 * registration and heartbeats against a real internal listener).
 */
function newProvider(env: 'development' | 'test' = 'test'): DockerRunnerProvider {
  return new DockerRunnerProvider({ env, network: NETWORK, platformUrl: 'http://host.docker.internal:1', bootstrapDir, devGhCaFile: join(bootstrapDir, '..', 'no-cert.pem') })
}

/** The reconciler part waits for `health` only: these runners never register (see `newProvider`). */
function healthOnly(): ReadinessChecks {
  const checks = new ReadinessChecks()
  checks.register('health', healthCheck)
  return checks
}

const provider = newProvider()
const made: Array<{ ref?: string; volume?: string }> = []

async function cleanup(): Promise<void> {
  for (const m of made) {
    if (m.ref) await provider.delete(m.ref).catch(() => {})
    if (m.volume) await provider.deleteVolume(m.volume).catch(() => {})
  }
}

afterAll(async () => {
  await cleanup()
  // Containers and volumes the reconciler part created, then the test network.
  const left = await docker('container', 'ls', '-aq', '--filter', `network=${NETWORK}`)
  for (const id of left.stdout.split('\n').filter(Boolean)) await docker('container', 'rm', '-f', id)
  await docker('network', 'rm', NETWORK)
  rmSync(join(bootstrapDir, '..'), { recursive: true, force: true })
})

async function until<T>(fn: () => Promise<T | null | undefined | false>, ms: number, what: string): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > deadline) throw new Error(`${what} within ${ms} ms`)
    await Bun.sleep(100)
  }
}

/** The health URL answers 200: what the reconciler's `health` readiness check waits for. */
async function healthy(ref: string): Promise<boolean> {
  const s = await provider.status(ref)
  if (s.phase !== 'running' || !s.endpoint) return false
  try {
    const res = await fetch(s.endpoint.healthUrl, { signal: AbortSignal.timeout(1000) })
    await res.body?.cancel()
    return res.status === 200
  } catch {
    return false
  }
}

function p95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil(0.95 * sorted.length) - 1)] as number
}

runProviderContract(
  'docker',
  async () => {
    const reason = await skipReason
    if (reason) return { skip: reason }
    return {
      provider: newProvider(),
      image: IMAGE,
      runningWithinMs: 60_000,
      volume: {
        async write(ref, path, text) {
          const r = await docker('container', 'exec', ref, 'sh', '-c', 'mkdir -p /data/workspace && printf %s "$2" > "/data/workspace/$1"', 'sh', path, text)
          if (r.code !== 0) throw new Error(`docker exec write failed: ${r.stderr}`)
        },
        async read(ref, path) {
          await until(() => healthy(ref), 30_000, 'the runner answers its health URL')
          const r = await docker('container', 'exec', ref, 'cat', `/data/workspace/${path}`)
          return r.code === 0 ? r.stdout : null
        },
      },
    }
  },
  { timeoutMs: 180_000 },
)

describe('Docker provider on a daemon', () => {
  let reason: string | null = null
  beforeAll(async () => {
    reason = await skipReason
    if (reason) console.log(`[docker-provider] skipped: ${reason}`)
  })

  test(
    'docker inspect: /data volume, read-only bootstrap mount, tmpfs, loopback ports, limits, RUN-01 variables, no token; the folder goes',
    async () => {
      if (reason) return
      const spec = contractSpec(IMAGE)
      const { volumeRef } = await provider.ensureVolume(spec)
      const { providerRef } = await provider.create(spec)
      made.push({ ref: providerRef, volume: volumeRef })
      await provider.start(providerRef)
      await until(() => healthy(providerRef), 60_000, 'the runner answers its health URL')

      const raw = (await docker('container', 'inspect', providerRef)).stdout
      const [c] = JSON.parse(raw) as Array<Record<string, any>>
      expect(c?.Name).toBe(`/nexgile-runner-${spec.runnerInstanceId}`)
      const mounts = (c?.Mounts as Array<Record<string, any>>).map((m) => ({ type: m.Type, name: m.Name ?? null, destination: m.Destination, rw: m.RW }))
      expect(mounts).toContainEqual({ type: 'volume', name: `nexgile-ws-${spec.workspaceId}`, destination: '/data', rw: true })
      expect(mounts).toContainEqual({ type: 'bind', name: null, destination: '/run/nexgile-bootstrap', rw: false })
      expect(Object.keys(c?.HostConfig.Tmpfs ?? {}).sort()).toEqual(['/run/nexgile', '/tmp'])
      for (const port of ['9100/tcp', '9101/tcp']) {
        const bindings = c?.NetworkSettings.Ports[port] as Array<{ HostIp: string; HostPort: string }>
        expect([port, bindings.map((b) => b.HostIp)]).toEqual([port, ['127.0.0.1']])
      }
      expect([c?.HostConfig.NanoCpus, c?.HostConfig.Memory, c?.HostConfig.MemorySwap, c?.HostConfig.PidsLimit]).toEqual([1e9, 2048 * 1024 * 1024, 2048 * 1024 * 1024, 1024])
      expect(c?.Config.Labels).toMatchObject(spec.labels)
      const env = Object.fromEntries((c?.Config.Env as string[]).map((e) => e.split(/=(.*)/s).slice(0, 2) as [string, string]))
      for (const name of ['NEXGILE_RUNNER_MODE', 'NEXGILE_ENV', 'NEXGILE_WORKSPACE_ID', 'NEXGILE_RUNNER_ID', 'NEXGILE_PLATFORM_URL', 'NEXGILE_RUNNER_TOKEN_ISSUER', 'NEXGILE_RUNNER_CREDENTIAL_FILE']) expect([name, typeof env[name]]).toEqual([name, 'string'])
      expect(raw).not.toContain(spec.bootstrapToken)
      expect(Object.keys(c?.NetworkSettings.Networks ?? {})).toEqual([NETWORK])

      // uid 10001 reads the token through the read-only mount, as a runner does at start (any image; the stub also
      // says whether it could at its own start).
      const read = await docker('container', 'exec', providerRef, 'sh', '-c', 'wc -c < "$NEXGILE_RUNNER_CREDENTIAL_FILE"')
      expect([read.code, read.stdout.trim()]).toEqual([0, String(spec.bootstrapToken.length)])
      if (IMAGE === STUB) {
        const ep = (await provider.status(providerRef)).endpoint!
        const boot = (await (await fetch(ep.healthUrl.replace('/health', '/bootstrap'))).json()) as { readable: boolean; bytes: number }
        expect(boot).toMatchObject({ readable: true, bytes: spec.bootstrapToken.length })
      }
      expect((await docker('container', 'exec', providerRef, 'id', '-u')).stdout.trim()).toBe('10001')
      // The runner cannot delete or change it (read-only mount; RUN-01 logs that once and carries on).
      expect((await docker('container', 'exec', providerRef, 'rm', '-f', '/run/nexgile-bootstrap/runner-credential')).code).not.toBe(0)
      expect(existsSync(join(bootstrapDir, spec.runnerInstanceId, 'runner-credential'))).toBe(true)

      await provider.stop(providerRef, { graceSeconds: 5 })
      expect(existsSync(join(bootstrapDir, spec.runnerInstanceId))).toBe(false)
      const stopped = await provider.status(providerRef)
      expect([stopped.phase, stopped.exitCode]).toEqual(['stopped', 0])
    },
    120_000,
  )

  test(
    'docker kill reports failed with exit code 137',
    async () => {
      if (reason) return
      const spec = contractSpec(IMAGE)
      const { volumeRef } = await provider.ensureVolume(spec)
      const { providerRef } = await provider.create(spec)
      made.push({ ref: providerRef, volume: volumeRef })
      await provider.start(providerRef)
      await until(() => healthy(providerRef), 60_000, 'healthy')
      expect((await docker('container', 'kill', providerRef)).code).toBe(0)
      const s = await until(async () => {
        const st = await provider.status(providerRef)
        return st.phase === 'failed' ? st : null
      }, 10_000, 'failed')
      expect(s.exitCode).toBe(137)
    },
    120_000,
  )

  test(
    'start and wake timings over 20 runs (create to healthy, wake from stopped to healthy): p95 printed',
    async () => {
      if (reason) return
      const runs = Number(process.env.PLT07_TIMING_RUNS ?? 20)
      const starts: number[] = []
      const wakes: number[] = []
      for (let i = 0; i < runs; i++) {
        const spec = contractSpec(IMAGE)
        let t = performance.now()
        const { volumeRef } = await provider.ensureVolume(spec)
        const { providerRef } = await provider.create(spec)
        const entry: { ref?: string; volume?: string } = { ref: providerRef, volume: volumeRef }
        made.push(entry)
        await provider.start(providerRef)
        await until(() => healthy(providerRef), 90_000, 'healthy after create')
        await provider.onRunning(providerRef)
        starts.push(performance.now() - t)
        await provider.stop(providerRef, { graceSeconds: 10 })
        const next = contractSpec(IMAGE, { orgId: spec.orgId, workspaceId: spec.workspaceId })
        t = performance.now()
        const woke = await provider.wake(providerRef, next)
        entry.ref = woke.providerRef
        await until(() => healthy(woke.providerRef), 30_000, 'healthy after wake')
        wakes.push(performance.now() - t)
        await provider.delete(woke.providerRef)
        await provider.deleteVolume(volumeRef)
        entry.ref = undefined
        entry.volume = undefined
      }
      const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number
      const fmt = (xs: number[]) => `p95 ${(p95(xs) / 1000).toFixed(2)} s, median ${(median(xs) / 1000).toFixed(2)} s, max ${(Math.max(...xs) / 1000).toFixed(2)} s`
      console.log(`[docker-provider] ${IMAGE}, ${runs} runs: create→healthy ${fmt(starts)}; wake→healthy ${fmt(wakes)}`)
      expect(p95(starts)).toBeLessThan(90_000)
      expect(p95(wakes)).toBeLessThan(30_000)
    },
    600_000,
  )
})

// ---------------------------------------------------------------------------------------------------------------
// The reconciler with the Docker provider (needs TEST_DATABASE_URL).

describe.skipIf(!process.env.TEST_DATABASE_URL)('the reconciler with the Docker provider', () => {
  let reason: string | null = null
  // Loaded lazily: the helpers connect to the test database.
  let w: Awaited<ReturnType<typeof import('./helpers/two-orgs.ts').orgsWorld>>
  let ctx: Awaited<ReturnType<typeof import('./helpers/two-orgs.ts').twoOrgs>>
  let runners: RunnerServices
  let cfg: PlatformConfig
  let app: ReturnType<typeof w.app>
  const dp = newProvider()

  beforeAll(async () => {
    reason = await skipReason
    if (reason) return
    const helpers = await import('./helpers/two-orgs.ts')
    w = await helpers.orgsWorld()
    ctx = await helpers.twoOrgs(w, 'dk')
    const base = testConfig()
    cfg = { ...base, runners: { ...base.runners, provider: 'docker', image: IMAGE, startTimeoutSeconds: 60, stopGraceSeconds: 5, maxRunning: 1000, maxRunningRunners: 1000, maxWorkspaces: 1000 } }
    runners = createRunnerServices({
      config: cfg,
      db: w.t.db,
      logger: createCapturingLogger({ env: 'test', version: 'test' }).logger,
      metrics: createHttpMetrics(),
      auditSink: createAuditSink({ db: w.t.db, env: 'test' }),
      keys: w.deps.keys,
      now: () => w.clock.now,
      provider: dp,
      readiness: healthOnly(),
      inProcess: false,
    })
    app = w.app({ config: { runners: cfg.runners }, deps: { runners } })
  }, 120_000)
  afterAll(async () => {
    await w?.close()
  })

  async function newWorkspace(): Promise<string> {
    const orgId = ctx.orgA.id
    const inst = Bun.randomUUIDv7()
    const repo = Bun.randomUUIDv7()
    const now = new Date(w.clock.now)
    const k = Math.floor(Math.random() * 1e6)
    await w.t.admin`
      insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
      values (${inst}, ${orgId}, 'github', ${String(7_000_000 + k)}, ${`dk-${k}`}, 'organization', 'selected', ${now}, ${now})`
    await w.t.admin`
      insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
      values (${repo}, ${orgId}, ${inst}, 'github', ${String(8_000_000 + k)}, ${`dk-${k}/repo`}, 'main', true, ${`https://github.com/dk-${k}/repo`}, ${`https://github.com/dk-${k}/repo.git`}, ${now})`
    const res = await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${orgId}/workspaces`, { name: `"; rm -rf / # ${k}`, repositoryIds: [repo] })
    if (res.status !== 201) throw new Error(`create answered ${res.status} ${res.text}`)
    return res.body.workspace.id as string
  }

  async function row(id: string): Promise<Record<string, any>> {
    const [r] = (await w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>
    return r!
  }

  /** Reconcile with the world's clock following the wall clock, until `done` or `ms` pass. */
  async function drive(id: string, done: (r: Record<string, any>) => boolean, ms: number): Promise<{ row: Record<string, any>; ms: number }> {
    const started = performance.now()
    for (;;) {
      w.clock.now = Date.now()
      await runners.reconciler!.reconcileOne(ctx.orgA.id, id)
      const r = await row(id)
      if (done(r)) return { row: r, ms: performance.now() - started }
      if (performance.now() - started > ms) throw new Error(`workspace ${id} is ${r.state}/${r.state_reason} after ${ms} ms`)
      await Bun.sleep(250)
    }
  }

  async function containerOf(id: string): Promise<string> {
    return (await row(id)).provider_ref as string
  }

  test(
    'create to running; docker kill restarts a new instance within 30 s; the fourth kill in 10 minutes ends in crash_loop',
    async () => {
      if (reason) return
      const id = await newWorkspace()
      const first = await drive(id, (r) => r.state === 'running', 90_000)
      console.log(`[docker-provider] reconciler create→running ${(first.ms / 1000).toFixed(2)} s`)
      const names = await docker('container', 'ls', '--filter', `label=nexgile.workspace=${id}`, '--format', '{{.Names}} {{.Ports}}')
      const [name, ...ports] = names.stdout.trim().split(' ')
      expect(name).toBe(await containerOf(id))
      expect(ports.join(' ')).toMatch(/^127\.0\.0\.1:\d+->9100\/tcp, 127\.0\.0\.1:\d+->9101\/tcp$/)
      // The token went when the instance became running; its folder stays mounted (emptied) until the runner stops
      expect(readdirSync(join(bootstrapDir, String(name).replace('nexgile-runner-', '')))).toEqual([])

      for (let i = 1; i <= 3; i++) {
        const before = await containerOf(id)
        expect((await docker('container', 'kill', before)).code).toBe(0)
        const back = await drive(id, (r) => r.state === 'running' && r.provider_ref !== before, 30_000)
        console.log(`[docker-provider] kill ${i}: running again as a new instance after ${(back.ms / 1000).toFixed(2)} s`)
        expect(back.row.restart_count).toBe(i)
        // The crashed container was replaced, not kept beside the new one.
        expect((await docker('container', 'inspect', before)).code).not.toBe(0)
      }
      const last = await containerOf(id)
      await docker('container', 'kill', last)
      const failed = await drive(id, (r) => r.state === 'failed', 30_000)
      expect([failed.row.state_reason, failed.row.desired_state]).toEqual(['crash_loop', 'stopped'])
      const evs = (await w.t.admin`select reason from workspace_events where workspace_id = ${id} order by at, id`) as Array<{ reason: string }>
      expect(evs.filter((e) => e.reason === 'crash_restart')).toHaveLength(3)
      expect((await docker('container', 'ls', '-aq', '--filter', `label=nexgile.workspace=${id}`)).stdout.trim()).toBe('')
      await dp.deleteVolume(`nexgile-ws-${id}`)
    },
    240_000,
  )

  test(
    'stop keeps the volume; start runs a new container that sees the file; the folder is gone after stop',
    async () => {
      if (reason) return
      const id = await newWorkspace()
      await drive(id, (r) => r.state === 'running', 90_000)
      const first = await containerOf(id)
      expect((await docker('container', 'exec', first, 'sh', '-c', 'echo hi > /data/workspace/manual.txt')).code).toBe(0)
      expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${id}/stop`)).status).toBe(200)
      const stopped = await drive(id, (r) => r.state === 'stopped', 60_000)
      console.log(`[docker-provider] reconciler stop→stopped ${(stopped.ms / 1000).toFixed(2)} s`)
      expect((await docker('volume', 'ls', '-q', '--filter', `name=nexgile-ws-${id}`)).stdout.trim()).toBe(`nexgile-ws-${id}`)
      expect(existsSync(join(bootstrapDir, first.replace('nexgile-runner-', '')))).toBe(false)
      expect((await app.call(ctx.members.A.owner, 'POST', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${id}/start`)).status).toBe(200)
      const woke = await drive(id, (r) => r.state === 'running', 30_000)
      console.log(`[docker-provider] reconciler start→running ${(woke.ms / 1000).toFixed(2)} s`)
      const second = await containerOf(id)
      expect(second).not.toBe(first)
      expect(second).toBe(containerName(String((await w.t.admin`select id from runner_instances where workspace_id = ${id} and provider_ref = ${second}`)[0]?.id)))
      expect((await docker('container', 'exec', second, 'cat', '/data/workspace/manual.txt')).stdout).toBe('hi\n')
      // RUN-09 check 2: the woken runner's /data is the workspace overlay, nosuid and nodev (profile.json's volume options).
      expect((await docker('container', 'exec', second, 'grep', ' /data ', '/proc/mounts')).stdout).toMatch(/^overlay \/data overlay rw,nosuid,nodev,/)
      expect((await docker('container', 'inspect', first)).code).not.toBe(0)
      // Delete removes the container at once and keeps the volume for the retention time.
      expect((await app.call(ctx.members.A.owner, 'DELETE', `/api/v1/orgs/${ctx.orgA.id}/workspaces/${id}`, { confirmName: (await row(id)).name })).status).toBe(202)
      await drive(id, (r) => r.state === 'deleted', 30_000)
      expect((await docker('container', 'inspect', second)).code).not.toBe(0)
      expect((await docker('volume', 'inspect', `nexgile-ws-${id}`)).code).toBe(0)
      await dp.deleteVolume(`nexgile-ws-${id}`)
    },
    240_000,
  )
})
