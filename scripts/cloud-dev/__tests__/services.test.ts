/**
 * OPS-01 step 3: the host services of the local cloud stack. Dependency order, a service with no
 * `dev` script (or helper file) skipped with its issue and started once the script exists, the
 * runner's environment, and the token line filtered from the logs (by the line filter and by the
 * real supervisor, run-service.ts, which this test starts with bun and small commands only).
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { createLineFilter, redactLine } from '../log-filter.ts'
import { parseFlags } from '../flags.ts'
import { stackPaths } from '../paths.ts'
import { STACK_PORTS } from '../ports.ts'
import { DEV_SERVICES, WEB_DIST_START_TIMEOUT_MS, planService, platformApiWithheld, runnerEnv, serviceById, startHealth, startOrder, type DevContext, type DevService } from '../services.ts'
import { checkHealth, inheritedEnv, livePidFiles, startService, waitHealthy } from '../processes.ts'

const SUPERVISOR = resolve(import.meta.dir, '..', 'run-service.ts')
const DEFAULT_ENV: Record<string, string> = Object.fromEntries(STACK_PORTS.map(p => [p.env, String(p.default)]))

const temps: string[] = []
afterEach(() => { for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true }) })
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cloud-dev-services-'))
  temps.push(dir)
  return dir
}

/** A checkout with only a root package.json; `files` adds more (path -> content). */
function checkout(files: Record<string, string> = {}, rootScripts: Record<string, string> = {}): string {
  const root = tempDir()
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'repo', scripts: rootScripts }))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

const pkg = (scripts: Record<string, string>) => JSON.stringify({ name: 'pkg', scripts })

function ctx(root: string, argv: string[] = ['up']): DevContext {
  return { paths: stackPaths(root), env: DEFAULT_ENV, flags: parseFlags(argv), runnerToken: 'a'.repeat(48) }
}

const plan = (id: DevService['id'], c: DevContext) => planService(serviceById(id), c)

describe('dependency order', () => {
  it('starts every service after the services it depends on, in waves', () => {
    expect(startOrder(DEV_SERVICES)).toEqual([
      ['fake-github', 'fake-gitlab', 'fake-llm', 'fake-oauth-mcp', 'fake-documents', 'fake-azure-devops', 'fake-bitbucket', 'fake-open-git', 'fake-chats', 'fake-clouds', 'dev-oidc'],
      ['platform-api', 'runner'],
      ['web', 'webhook-proxy', 'container-gateway'],
    ])
  })

  it('with --only, starts the named services and everything they need', () => {
    expect(startOrder(DEV_SERVICES, ['web'])).toEqual([['fake-github', 'dev-oidc'], ['platform-api'], ['web']])
    expect(startOrder(DEV_SERVICES, ['runner'])).toEqual([['fake-llm'], ['runner']])
    expect(startOrder(DEV_SERVICES, ['fake-llm', 'fake-llm'])).toEqual([['fake-llm']])
  })

  it('refuses an unknown service and a dependency cycle', () => {
    expect(() => startOrder(DEV_SERVICES, ['api'])).toThrow('unknown service "api" in --only')
    const a = { ...serviceById('fake-llm'), dependsOn: ['runner'] } as DevService
    const b = { ...serviceById('runner'), dependsOn: ['fake-llm'] } as DevService
    expect(() => startOrder([a, b])).toThrow('dependency cycle: fake-llm -> runner -> fake-llm')
  })

  it('every dependency is a registered service', () => {
    const ids = new Set(DEV_SERVICES.map(s => s.id))
    for (const s of DEV_SERVICES) for (const d of s.dependsOn) expect(ids.has(d)).toBe(true)
  })
})

describe('skip when no dev script, start once it exists', () => {
  it('a package with no dev script is skipped with the issue that adds it', () => {
    const c = ctx(checkout({ 'apps/platform-api/package.json': pkg({ test: 'bun test' }) }))
    expect(plan('platform-api', c)).toEqual({ kind: 'skip', reason: 'skipped (added by PLT-01)' })
    // No package.json at all: the same.
    expect(plan('web', c)).toEqual({ kind: 'skip', reason: 'skipped (added by WEB-01)' })
  })

  it('adding the dev script starts the package with bun run dev from its own folder', () => {
    const root = checkout({ 'apps/platform-api/package.json': pkg({ dev: 'bun --watch src/index.ts' }) })
    expect(plan('platform-api', ctx(root))).toEqual({ kind: 'package', cwd: join(root, 'apps/platform-api'), command: ['bun', 'run', 'dev'] })
  })

  it('the runner uses the stand-in until apps/cloud-runner has a dev script (RUN-01)', () => {
    const before = plan('runner', ctx(checkout()))
    expect(before).toMatchObject({ kind: 'stand-in', command: ['bun', 'run', 'packages/server/src/index.ts'], prepare: [['bun', 'run', 'server:build:subprocess']] })
    const root = checkout({ 'apps/cloud-runner/package.json': pkg({ dev: 'bun run src/index.ts' }) })
    expect(plan('runner', ctx(root))).toEqual({ kind: 'package', cwd: join(root, 'apps/cloud-runner'), command: ['bun', 'run', 'dev'] })
  })

  it('the runner is started once /ready answers 200: /health answers from process start, before its socket listens', async () => {
    // The runner's health listener (apps/cloud-runner/src/health.ts) as it answers during start-up: /health 200
    // at once, /ready 503 until bootstrap and the session manager are done. The seeds connect to the runner's
    // WebSocket right after this check (runner-fake-llm), so a check of /health let them in too early (#396).
    let ready = false
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(req) {
        const path = new URL(req.url).pathname
        if (path === '/health') return Response.json({ status: 'ok' })
        if (path === '/ready') return ready ? Response.json({ status: 'ok' }) : Response.json({ status: 'not_ready', failing: ['bootstrap'] }, { status: 503 })
        return new Response(null, { status: 404 })
      },
    })
    try {
      const health = serviceById('runner').health({ ...DEFAULT_ENV, NEXGILE_DEV_RUNNER_HEALTH_PORT: String(server.port) })!
      expect(health).toEqual({ url: `http://127.0.0.1:${server.port}/ready`, expectStatus: 200, timeoutMs: 120_000 })
      expect(await waitHealthy({ ...health, timeoutMs: 600 }, { exitCode: null }, 50)).toEqual({ ok: false, reason: `no healthy answer from ${health.url} within 1 s (answered 503)` })
      setTimeout(() => { ready = true }, 300)
      expect(await waitHealthy(health, { exitCode: null }, 50)).toEqual({ ok: true })
    } finally {
      server.stop(true)
    }
  })

  it('a helper is skipped until its file exists', () => {
    expect(plan('dev-oidc', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by PLT-03)' })
    expect(plan('fake-github', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by OPS-01)' })
    expect(plan('fake-oauth-mcp', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by WEB-16)' })
    expect(plan('fake-documents', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by SRC-2)' })
    expect(plan('fake-azure-devops', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by RPO-3)' })
    expect(plan('fake-bitbucket', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by RPO-4)' })
    expect(plan('fake-open-git', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by BLD-7)' })
    expect(plan('fake-chats', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by DOR-5)' })
    expect(plan('fake-clouds', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by MCH-13)' })
    const root = checkout({ 'apps/platform-api/scripts/dev-oidc.ts': '', 'infra/dev/fake-llm.ts': '', 'infra/dev/fake-oauth-mcp.ts': '' })
    expect(plan('dev-oidc', ctx(root))).toEqual({ kind: 'command', cwd: root, command: ['bun', 'apps/platform-api/scripts/dev-oidc.ts', '--port', '9400', '--users', 'infra/dev/seed/users.json'] })
    expect(plan('fake-llm', ctx(root))).toEqual({ kind: 'command', cwd: root, command: ['bun', 'infra/dev/fake-llm.ts', '--port', '4120'] })
    expect(plan('fake-oauth-mcp', ctx(root))).toEqual({ kind: 'command', cwd: root, command: ['bun', 'infra/dev/fake-oauth-mcp.ts', '--port', '4130'] })
  })

  it('flags turn services off or change how they start', () => {
    const root = checkout({ 'apps/web/package.json': pkg({ dev: 'vite' }), 'infra/dev/fake-github/server.ts': '' })
    expect(plan('web', ctx(root, ['up', '--no-web']))).toEqual({ kind: 'skip', reason: 'not started (--no-web)' })
    expect(plan('fake-github', ctx(root, ['up', '--github=app']))).toEqual({ kind: 'skip', reason: 'not started (--github=app)' })
    expect(plan('fake-github', ctx(root))).toMatchObject({ kind: 'command', command: ['bun', '--watch', 'infra/dev/fake-github/server.ts', '--port', '4110', '--tls-port', '4112', '--data-dir', join(root, 'infra', '.data'), '--webhook-target', 'http://127.0.0.1:4100/api/v1/webhooks/github'] })
    expect(plan('web', ctx(root, ['up', '--web=dist']))).toEqual({ kind: 'skip', reason: 'skipped (--web=dist added by WEB-10)' })
    const withDist = checkout({ 'apps/web/package.json': pkg({ dev: 'vite' }) }, { 'web:build': 'x', 'web:serve': 'y' })
    expect(plan('web', ctx(withDist, ['up', '--web=dist']))).toEqual({ kind: 'command', cwd: withDist, command: ['sh', '-c', 'bun run web:build && exec bun run web:serve'], startTimeoutMs: WEB_DIST_START_TIMEOUT_MS })
    // the build for the browser tests: the same server, another folder (web:build:tests)
    expect(plan('web', ctx(withDist, ['up', '--web=tests']))).toEqual({ kind: 'command', cwd: withDist, command: ['sh', '-c', 'bun run web:build:tests && exec bun run web:serve --tests'], startTimeoutMs: WEB_DIST_START_TIMEOUT_MS })
    expect(() => parseFlags(['up', '--web=test'])).toThrow('--web takes dev or dist or tests (got "test")')
  })

  it("RUN-19: the fake GitLab starts with --gitlab=fake only, over HTTPS on 4111, and platform-api and the runner trust it", () => {
    const root = checkout({ 'infra/dev/fake-gitlab/server.ts': '' })
    expect(plan('fake-gitlab', ctx(root))).toEqual({ kind: 'skip', reason: 'not started (without --gitlab=fake)' })
    expect(plan('fake-gitlab', ctx(checkout(), ['up', '--gitlab=fake']))).toEqual({ kind: 'skip', reason: 'skipped (added by RUN-19)' })
    const on = ctx(root, ['up', '--gitlab=fake'])
    expect(plan('fake-gitlab', on)).toEqual({ kind: 'command', cwd: root, command: ['bun', '--watch', 'infra/dev/fake-gitlab/server.ts', '--port', '4111', '--data-dir', join(root, 'infra', '.data')] })
    expect(serviceById('fake-gitlab').secretFiles!(on)).toEqual([join(root, 'infra', '.data', 'fake-gitlab', 'token')])
    const ca = join(root, 'infra', '.data', 'fake-gitlab', 'tls', 'cert.pem')
    // PLT-06 connects https:// hosts only and refuses private addresses unless allowed
    expect(serviceById('platform-api').env(on)).toMatchObject({ PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: '127.0.0.1/32,::1/128', NODE_EXTRA_CA_CERTS: ca })
    expect(serviceById('platform-api').env({ ...on, env: { ...on.env, PLATFORM_ALLOW_PRIVATE_GIT_HOSTS: '10.0.0.0/8' } }).PLATFORM_ALLOW_PRIVATE_GIT_HOSTS).toBe('10.0.0.0/8,127.0.0.1/32,::1/128')
    // the runner: its API calls trust the certificate; Git trusts it for the fake's address only
    expect(runnerEnv(on)).toMatchObject({ NODE_EXTRA_CA_CERTS: ca, NEXGILE_DEV_GITLAB_HOST: 'localhost:4111', NEXGILE_DEV_GITLAB_CA_FILE: ca })
    expect(runnerEnv(on)).not.toHaveProperty('GIT_CONFIG_COUNT')
    expect(runnerEnv({ ...on, env: { ...on.env, NEXGILE_DEV_GITLAB_PORT: '4211' } }).NEXGILE_DEV_GITLAB_HOST).toBe('localhost:4211')
    // without the flag nothing changes
    for (const key of ['PLATFORM_ALLOW_PRIVATE_GIT_HOSTS', 'NODE_EXTRA_CA_CERTS']) expect(serviceById('platform-api').env(ctx(root))).not.toHaveProperty(key)
    for (const key of ['NODE_EXTRA_CA_CERTS', 'NEXGILE_DEV_GITLAB_HOST', 'NEXGILE_DEV_GITLAB_CA_FILE']) expect(runnerEnv(ctx(root))).not.toHaveProperty(key)
    expect(() => parseFlags(['up', '--gitlab=real'])).toThrow('--gitlab takes fake or off (got "real")')
    expect(parseFlags(['up']).gitlab).toBe('off')
  })

  it('a database of this machine can be asked by a chat (WIS-4), and the ranges of the developer stay', () => {
    const own = ctx(checkout())
    expect(serviceById('platform-api').env(own).PLATFORM_ALLOW_PRIVATE_DATA_HOSTS).toBe('127.0.0.1/32,::1/128')
    expect(serviceById('platform-api').env({ ...own, env: { ...own.env, PLATFORM_ALLOW_PRIVATE_DATA_HOSTS: '10.0.0.0/8' } }).PLATFORM_ALLOW_PRIVATE_DATA_HOSTS).toBe('10.0.0.0/8,127.0.0.1/32,::1/128')
  })

  it('--web=dist may take minutes to answer, because it builds the app first; every other start keeps its own wait', () => {
    // `vite build` plus the frames build took 90 to 115 s on 4 cores (GitHub's runners, a cloud container):
    // Cloud CI's security job stopped at the dev server's 90 s on every run of 2026-12-02.
    const withDist = checkout({ 'apps/web/package.json': pkg({ dev: 'vite' }) }, { 'web:build': 'x', 'web:serve': 'y' })
    const web = serviceById('web')
    expect(startHealth(web, plan('web', ctx(withDist)), DEFAULT_ENV)).toEqual({ url: 'http://127.0.0.1:5180/', expectStatus: 200, timeoutMs: 90_000 })
    expect(startHealth(web, plan('web', ctx(withDist, ['up', '--web=dist'])), DEFAULT_ENV)).toEqual({ url: 'http://127.0.0.1:5180/', expectStatus: 200, timeoutMs: WEB_DIST_START_TIMEOUT_MS })
    expect(WEB_DIST_START_TIMEOUT_MS).toBeGreaterThanOrEqual(900_000)
    const all = checkout({
      'apps/web/package.json': pkg({ dev: 'vite' }), 'apps/platform-api/package.json': pkg({ dev: 'x' }), 'apps/cloud-runner/package.json': pkg({ dev: 'x' }),
      'infra/dev/fake-github/server.ts': '', 'infra/dev/fake-llm.ts': '', 'infra/dev/fake-oauth-mcp.ts': '', 'apps/platform-api/scripts/dev-oidc.ts': '',
    })
    for (const service of DEV_SERVICES) {
      const p = planService(service, ctx(all))
      if (p.kind !== 'skip') expect(startHealth(service, p, DEFAULT_ENV)).toEqual(service.health(DEFAULT_ENV))
    }
  })
})

describe('ports and health', () => {
  it('every service has a port and a loopback health URL (or neither), and a log prefix', () => {
    const prefixes = new Set<string>()
    for (const s of DEV_SERVICES) {
      const p = s.port(DEFAULT_ENV)
      const health = s.health(DEFAULT_ENV)
      if (p === null) expect(health).toBeNull()
      else {
        expect(p).toBeGreaterThan(0)
        expect(new URL(health!.url).hostname).toBe('127.0.0.1')
        expect(health!.timeoutMs).toBeGreaterThan(0)
      }
      for (const other of s.otherPorts?.(DEFAULT_ENV) ?? []) expect(other).toBeGreaterThan(0)
      prefixes.add(s.logPrefix)
    }
    expect(prefixes.size).toBe(DEV_SERVICES.length)
    // Only the webhook forwarder and container-gateway listen on nothing on 127.0.0.1.
    expect(DEV_SERVICES.filter(s => s.port(DEFAULT_ENV) === null).map(s => s.id)).toEqual(['webhook-proxy', 'container-gateway'])
  })

  it('the web app listens on the address its health check probes, not on Vite\'s `localhost` (::1 on CI)', () => {
    const web = serviceById('web')
    const env = web.env(ctx(checkout()))
    expect(env.NEXGILE_WEB_HOST).toBe(new URL(web.health(DEFAULT_ENV)!.url).hostname)
    // vite.config.ts reads it for the development and preview servers
    const vite = readFileSync(resolve(import.meta.dir, '..', '..', '..', 'apps', 'web', 'vite.config.ts'), 'utf8')
    expect(vite.match(/host: process\.env\.NEXGILE_WEB_HOST \|\| undefined/g)?.length).toBe(2)
  })

  it('the webhook forwarder runs only with --github=app and an https NEXGILE_DEV_WEBHOOK_PROXY_URL', () => {
    const root = checkout({ 'node_modules/smee-client/bin/smee.js': '' })
    const withUrl = (url?: string, argv = ['up', '--github=app']) => plan('webhook-proxy', { ...ctx(root, argv), env: { ...DEFAULT_ENV, ...(url ? { NEXGILE_DEV_WEBHOOK_PROXY_URL: url } : {}) } })
    expect(withUrl('https://smee.io/abc', ['up'])).toEqual({ kind: 'skip', reason: 'not started (--github=app only)' })
    expect(withUrl()).toEqual({ kind: 'skip', reason: 'not started (NEXGILE_DEV_WEBHOOK_PROXY_URL is not set)' })
    expect(withUrl('http://smee.io/abc')).toEqual({ kind: 'skip', reason: 'not started (NEXGILE_DEV_WEBHOOK_PROXY_URL is not an https address)' })
    expect(withUrl('https://smee.io/abc')).toEqual({ kind: 'command', cwd: root, command: ['bun', 'node_modules/smee-client/bin/smee.js', '--url', 'https://smee.io/abc', '--target', 'http://127.0.0.1:4100/api/v1/webhooks/github'] })
    expect(plan('webhook-proxy', { ...ctx(checkout(), ['up', '--github=app']), env: { ...DEFAULT_ENV, NEXGILE_DEV_WEBHOOK_PROXY_URL: 'https://smee.io/abc' } })).toEqual({ kind: 'skip', reason: 'skipped (added by OPS-01)' })
  })

  it('container-gateway runs only in provider mode with a gateway address, relaying the runner ports', () => {
    const root = checkout({ 'infra/dev/relay.ts': '' })
    const withEnv = (extra: Record<string, string>) => plan('container-gateway', { ...ctx(root), env: { ...DEFAULT_ENV, ...extra } })
    expect(withEnv({})).toEqual({ kind: 'skip', reason: 'not started (NEXGILE_DEV_RUNNERS=host)' })
    expect(withEnv({ NEXGILE_DEV_RUNNERS: 'provider' })).toEqual({ kind: 'skip', reason: 'not started (not needed: Docker forwards host.docker.internal)' })
    expect(withEnv({ NEXGILE_DEV_RUNNERS: 'provider', NEXGILE_DEV_CONTAINER_HOST: '172.17.0.1' })).toEqual({
      kind: 'command', cwd: root, command: ['bun', 'infra/dev/relay.ts', '--host', '172.17.0.1', '--ports', '4100,4101,4110,4111,4112,4120,4130,4146'],
    })
    const gateway = serviceById('container-gateway')
    expect(gateway.health({ ...DEFAULT_ENV, NEXGILE_DEV_RUNNERS: 'provider', NEXGILE_DEV_CONTAINER_HOST: '172.17.0.1' })).toEqual({ url: 'http://172.17.0.1:4100/healthz', expectStatus: 200, timeoutMs: 30_000 })
    expect(gateway.dependsOn).toEqual(['platform-api', 'fake-llm'])
  })

  it('with --profile=otel (OPS-04) in host mode, container-gateway relays only the internal port; the services get the collector', () => {
    const root = checkout({ 'infra/dev/relay.ts': '', 'apps/platform-api/package.json': JSON.stringify({ scripts: { dev: 'x' } }), 'apps/cloud-runner/package.json': JSON.stringify({ scripts: { dev: 'x' } }) })
    const otelCtx = (extra: Record<string, string>) => ({ ...ctx(root), flags: { ...ctx(root).flags, profiles: ['otel'] }, env: { ...DEFAULT_ENV, ...extra } })
    expect(plan('container-gateway', otelCtx({}))).toEqual({ kind: 'skip', reason: 'not started (not needed: Docker forwards host.docker.internal)' })
    expect(plan('container-gateway', otelCtx({ NEXGILE_DEV_CONTAINER_HOST: '172.17.0.1' }))).toEqual({
      kind: 'command', cwd: root, command: ['bun', 'infra/dev/relay.ts', '--host', '172.17.0.1', '--ports', '4101'],
    })
    const gateway = serviceById('container-gateway')
    expect(gateway.health({ ...DEFAULT_ENV, NEXGILE_DEV_CONTAINER_HOST: '172.17.0.1' })).toBeNull()
    expect(serviceById('platform-api').env(otelCtx({}))).toMatchObject({ NEXGILE_OTEL_ENABLED: '1', OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:4318', PLATFORM_LOG_FORMAT: 'json' })
    expect(serviceById('runner').env(otelCtx({ NEXGILE_DEV_OTLP_PORT: '14318' }))).toMatchObject({ NEXGILE_RUNNER_OTLP_ENDPOINT: 'http://127.0.0.1:14318' })
    // Without the profile nothing changes
    expect(serviceById('platform-api').env(ctx(root))).not.toHaveProperty('NEXGILE_OTEL_ENABLED')
    expect(serviceById('platform-api').env(ctx(root))).not.toHaveProperty('PLATFORM_LOG_FORMAT')
    expect(serviceById('runner').env(ctx(root))).not.toHaveProperty('NEXGILE_RUNNER_OTLP_ENDPOINT')
  })

  it('a service with no health URL is healthy once it has run for a moment without exiting', async () => {
    expect(await waitHealthy(null, { exitCode: null }, 10, 20)).toEqual({ ok: true })
    expect(await waitHealthy(null, { exitCode: 1 }, 10, 20)).toEqual({ ok: false, reason: 'exited with code 1 during start' })
    expect(await checkHealth(null)).toBe(true)
  })

  it('health checks go straight to the address, never through a proxy set in the shell', async () => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok') })
    try {
      const script = [
        `import { checkHealth, waitHealthy } from ${JSON.stringify(join(import.meta.dir, '..', 'processes.ts'))}`,
        `const h = { url: 'http://127.0.0.1:${server.port}/healthz', expectStatus: 200, timeoutMs: 3000 }`,
        `const viaFetch = await fetch(h.url).then(r => r.status).catch(() => 'no answer')`,
        `console.log(JSON.stringify({ viaFetch, check: await checkHealth(h), wait: await waitHealthy(h, { exitCode: null }), wrong: await checkHealth({ ...h, expectStatus: 204 }) }))`,
      ].join('\n')
      const proxy = 'http://127.0.0.1:9'
      const child = Bun.spawn(['bun', '-e', script], { env: { ...process.env, HTTPS_PROXY: proxy, https_proxy: proxy, HTTP_PROXY: proxy, http_proxy: proxy, NO_PROXY: '', no_proxy: '' }, stdout: 'pipe', stderr: 'pipe' })
      const out = await new Response(child.stdout).text()
      expect(await child.exited).toBe(0)
      // fetch goes to the (dead) proxy; the health checks do not.
      expect(JSON.parse(out)).toEqual({ viaFetch: 'no answer', check: true, wait: { ok: true }, wrong: false })
    } finally {
      server.stop(true)
    }
  })

  // In a bun of its own: in the whole run, Bun 1.3.10 on macOS crashed in this test's sockets (a socket poll used
  // after it was freed, in us_internal_dispatch_ready_poll), as it did on Windows; alone it never has (DSK-06, DSK-12)
  it('a health probe reads the status line, and fails on a silent, closed or non-HTTP listener; HTTPS on 127.0.0.1 only (RUN-19)', async () => {
    const tlsDir = tempDir()
    const script = `
const { createServer } = await import('node:net')
const { probeStatus } = await import(${JSON.stringify(join(import.meta.dir, '..', 'processes.ts'))})
const { ensureTlsCert } = await import(${JSON.stringify(join(import.meta.dir, '..', '..', '..', 'infra', 'dev', 'fake-github', 'tls.ts'))})
const cert = ensureTlsCert(${JSON.stringify(tlsDir)})
const tls = 'error' in cert ? null : Bun.serve({ port: 0, hostname: '127.0.0.1', tls: { cert: Bun.file(cert.certFile), key: Bun.file(cert.keyFile) }, fetch: () => new Response(null, { status: 200 }) })
const listen = (onConnection) => new Promise((r) => {
  const server = createServer(onConnection)
  server.listen(0, '127.0.0.1', () => r({ port: server.address().port, close: () => server.close() }))
})
const http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: req => new Response(null, { status: new URL(req.url).pathname === '/missing' ? 404 : 204 }) })
const silent = await listen(() => {})
const closes = await listen(socket => socket.destroy())
// Writes its banner and stays open, as an SSH server does: one that ends at once is reset by the request
// arriving after it closed, and on Windows a reset throws away the banner the probe has not read yet
const notHttp = await listen((socket) => {
  socket.on('data', () => {})
  socket.write('SSH-2.0-OpenSSH_9.6\\r\\n')
})
const outcome = promise => promise.then(status => status, error => error.message)
const result = {
  ok: await outcome(probeStatus('http://127.0.0.1:' + http.port + '/healthz?x=1', 2000)),
  missing: await outcome(probeStatus('http://127.0.0.1:' + http.port + '/missing', 2000)),
  silent: await outcome(probeStatus('http://127.0.0.1:' + silent.port + '/', 300)),
  closes: await outcome(probeStatus('http://127.0.0.1:' + closes.port + '/', 2000)),
  notHttp: await outcome(probeStatus('http://127.0.0.1:' + notHttp.port + '/', 2000)),
  https: await outcome(probeStatus('https://localhost:1/', 2000)),
  tls: tls ? await outcome(probeStatus('https://127.0.0.1:' + tls.port + '/healthz', 2000)) : 'no openssl',
  tlsAsHttp: tls ? await outcome(probeStatus('http://127.0.0.1:' + tls.port + '/healthz', 2000)) : 'no openssl',
}
console.log(JSON.stringify(result))
http.stop(true)
tls?.stop(true)
for (const s of [silent, closes, notHttp]) s.close()
process.exit(0)`
    const child = Bun.spawn([process.execPath, '-e', script], { stdout: 'pipe', stderr: 'pipe' })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    expect({ code, err: code === 0 ? '' : err }).toEqual({ code: 0, err: '' })
    const result = JSON.parse(out.trim().split('\n').at(-1)!)
    expect(result).toMatchObject({ ok: 204, missing: 404, silent: 'no answer within 300 ms', notHttp: 'the answer is not HTTP', https: 'https://localhost:1/ is not a plain HTTP address' })
    if (result.tls !== 'no openssl') {
      expect(result.tls).toBe(200)
      expect(result.tlsAsHttp).not.toBe(200)
    }
    expect(result.closes).toMatch(/closed without an answer|ECONNRESET/)
  }, 30_000)

  it('the ready table and cloud:status say when the fake GitHub has no HTTPS listener for gh', async () => {
    let body: unknown = { ok: true, tls: false, tlsError: 'openssl is not installed' }
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => Response.json(body) })
    try {
      const env = { ...DEFAULT_ENV, NEXGILE_DEV_GITHUB_PORT: String(server.port) }
      const note = serviceById('fake-github').note!
      expect(await note(env)).toBe('no HTTPS listener for gh: openssl is not installed')
      body = { ok: true, tls: true }
      expect(await note(env)).toBeNull()
    } finally {
      server.stop(true)
    }
    expect(await serviceById('fake-github').note!({ ...DEFAULT_ENV, NEXGILE_DEV_GITHUB_PORT: '9' })).toBeNull()
  })

  it('a changed port in the environment moves the service', () => {
    const env = { ...DEFAULT_ENV, NEXGILE_DEV_LLM_PORT: '4999' }
    expect(serviceById('fake-llm').health(env)!.url).toBe('http://127.0.0.1:4999/v1/models')
    expect(plan('fake-llm', { ...ctx(checkout({ 'infra/dev/fake-llm.ts': '' })), env })).toMatchObject({ command: ['bun', 'infra/dev/fake-llm.ts', '--port', '4999'] })
  })
})

describe('platform-api\'s typo guard (PLT-01)', () => {
  const REPO = resolve(import.meta.dir, '..', '..', '..')
  const stackEnv = { PLATFORM_PORT: '4100', PLATFORM_PUBLIC_URL: 'http://localhost:5180', PLATFORM_SMTP_URL: 'smtp://127.0.0.1:1025', PLATFORM_OIDC_CLIENT_ID: 'nexgile-web-dev', PLATFORM_EMAIL_PROVIDER: 'smtp', NEXGILE_ENV: 'development', DATABASE_URL: 'postgres://x' }

  it('withholds only the PLATFORM_* variables platform-api does not read yet', async () => {
    const { KNOWN_PLATFORM_VARIABLES } = await import('../../../apps/platform-api/src/config.ts')
    const withheld = platformApiWithheld(REPO, stackEnv)
    expect(withheld).toEqual(Object.keys(stackEnv).filter(k => k.startsWith('PLATFORM_') && !KNOWN_PLATFORM_VARIABLES.includes(k)).sort())
    expect(withheld).not.toContain('PLATFORM_PORT')
    expect(withheld).not.toContain('PLATFORM_PUBLIC_URL')
    const service = serviceById('platform-api')
    expect(service.withheldEnv!(ctx(REPO), stackEnv).keys).toEqual(withheld)
  })

  it('withholds nothing in a checkout without platform-api', () => {
    expect(platformApiWithheld(checkout(), stackEnv)).toEqual([])
  })

  it('startService does not give the service a withheld variable, and logs which', async () => {
    // The supervisor comes from this checkout; logs and pid files go to a temporary folder.
    const root = tempDir()
    const c = { ...ctx(REPO), paths: { ...stackPaths(REPO), logsDir: join(root, 'logs'), pidsDir: join(root, 'pids') }, env: { ...DEFAULT_ENV, KEEP_ME: 'yes', DROP_ME: 'no' } }
    mkdirSync(c.paths.logsDir, { recursive: true })
    mkdirSync(c.paths.pidsDir, { recursive: true })
    const service: DevService = {
      ...serviceById('fake-llm'),
      env: () => ({}),
      withheldEnv: (_c, env) => ({ keys: Object.keys(env).filter(k => k === 'DROP_ME'), reason: 'test' }),
    }
    const started = startService(service, { kind: 'command', cwd: root, command: ['bun', '-e', 'console.log(`keep=${process.env.KEEP_ME} drop=${process.env.DROP_ME ?? "unset"}`)'] }, c, { detach: false })
    expect(started.withheld).toEqual(['DROP_ME'])
    expect(await started.exited).toBe(0)
    const log = readFileSync(started.logFile, 'utf8')
    expect(log).toContain('keep=yes drop=unset')
    expect(log).toContain('[cloud:dev] not passed to fake-llm: DROP_ME (test)')
  })
})

describe('the developer\'s own credentials', () => {
  const shell = { PATH: '/usr/bin', HOME: '/home/dev', GITHUB_TOKEN: 'ghp_x', GH_TOKEN: 'gho_x', GH_CONFIG_DIR: '/home/dev/.config/gh', AWS_SECRET_ACCESS_KEY: 's', ANTHROPIC_API_KEY: 'sk-ant', DEEPSEEK_API_KEY: 'sk-ds' }

  it('never reach a service: GitHub and cloud sign-ins always, model keys with --llm=fake', () => {
    expect(inheritedEnv(shell, 'fake')).toEqual({ PATH: '/usr/bin', HOME: '/home/dev' })
    expect(inheritedEnv(shell, 'real')).toEqual({ PATH: '/usr/bin', HOME: '/home/dev', ANTHROPIC_API_KEY: 'sk-ant', DEEPSEEK_API_KEY: 'sk-ds' })
  })

  it('a started service does not see the shell\'s GitHub token, but sees infra/.env.local\'s values', async () => {
    const root = tempDir()
    const REPO = resolve(import.meta.dir, '..', '..', '..')
    const c = { ...ctx(REPO), paths: { ...stackPaths(REPO), logsDir: join(root, 'logs'), pidsDir: join(root, 'pids') }, env: { ...DEFAULT_ENV, GITHUB_APP_ID: '100001' } }
    mkdirSync(c.paths.logsDir, { recursive: true })
    mkdirSync(c.paths.pidsDir, { recursive: true })
    const saved = process.env.GH_TOKEN
    process.env.GH_TOKEN = 'gho_from_the_shell'
    try {
      const service: DevService = { ...serviceById('fake-llm'), env: () => ({}) }
      const started = startService(service, { kind: 'command', cwd: root, command: ['bun', '-e', 'console.log(`gh=${process.env.GH_TOKEN ?? "unset"} app=${process.env.GITHUB_APP_ID}`)'] }, c, { detach: false })
      expect(await started.exited).toBe(0)
      expect(readFileSync(started.logFile, 'utf8')).toContain('gh=unset app=100001')
    } finally {
      if (saved === undefined) delete process.env.GH_TOKEN
      else process.env.GH_TOKEN = saved
    }
  })
})

describe('runner environment', () => {
  it('uses absolute paths under infra/.data/runner-1 and never the developer config folder', () => {
    const root = checkout()
    const env = runnerEnv(ctx(root))
    for (const name of ['NEXGILE_CONFIG_DIR', 'NEXGILE_BUNDLED_ASSETS_ROOT', 'NEXGILE_RUNNER_DEV_TOKEN_FILE', 'HOME', 'NEXGILE_WORKSPACE_ROOT']) {
      expect(isAbsolute(env[name]!)).toBe(true)
    }
    expect(env.NEXGILE_CONFIG_DIR).toBe(join(root, 'infra/.data/runner-1/config'))
    expect(env.HOME).toBe(join(root, 'infra/.data/runner-1/home'))
    expect(env.NEXGILE_RUNNER_DEV_TOKEN_FILE).toBe(join(root, 'infra/.data/runner-1/token'))
    expect(Object.values(env).some(v => v.includes(join(homedir(), '.nexgile-opencode')))).toBe(false)
    expect(env).toMatchObject({ NEXGILE_RPC_HOST: '127.0.0.1', NEXGILE_HEALTH_HOST: '127.0.0.1', NEXGILE_RPC_PORT: '9100', NEXGILE_HEALTH_PORT: '9101', NEXGILE_ENV: 'development', NEXGILE_RUNNER_ALLOWED_ORIGINS: 'http://localhost:5180' })
    expect(env.NEXGILE_SERVER_TOKEN).toHaveLength(48)
    expect(env.NEXGILE_RUNNER_DATA_DIR).toBeUndefined()
    // RUN-11: the fake model's address is the one local address the runner's provider setup accepts
    expect(env.NEXGILE_DEV_ENDPOINT_HOSTS).toBe('127.0.0.1:4120')
  })

  it('lets the runner use the fake model on its configured port (RUN-11)', () => {
    const c = ctx(checkout())
    expect(runnerEnv({ ...c, env: { ...c.env, NEXGILE_DEV_LLM_PORT: '4777' } }).NEXGILE_DEV_ENDPOINT_HOSTS).toBe('127.0.0.1:4777')
  })

  it('the token file is a secret of the runner', () => {
    const c = ctx(checkout())
    expect(serviceById('runner').secretFiles?.(c)).toEqual([c.paths.runnerTokenFile])
  })
})

describe('token line filtered from logs', () => {
  const secret = '0123456789abcdef0123456789abcdef0123456789abcdef' // gitleaks:allow: a test value, not a secret (OPS-05)

  it('drops the stand-in token line and redacts the token anywhere else', () => {
    expect(redactLine(`NEXGILE_SERVER_TOKEN=${secret}`, [secret])).toBeNull()
    expect(redactLine(`  NEXGILE_SERVER_TOKEN=${secret}`, [])).toBeNull()
    expect(redactLine(`connect with --token ${secret} now`, [secret])).toBe('connect with --token [redacted] now')
    expect(redactLine(`${secret}${secret}`, [secret])).toBe('[redacted][redacted]')
    expect(redactLine('nothing secret here', [secret])).toBe('nothing secret here')
  })

  it('catches a token split across chunks and lines ending in CRLF', () => {
    const lines: string[] = []
    const f = createLineFilter([secret], l => lines.push(l))
    f.write(`first\r\nNEXGILE_SERVER_TOKEN=${secret.slice(0, 10)}`)
    f.write(`${secret.slice(10)}\nhalf ${secret.slice(0, 20)}`)
    f.write(Buffer.from(`${secret.slice(20)} end\nlast without newline`))
    f.flush()
    expect(lines).toEqual(['first', 'half [redacted] end', 'last without newline'])
  })

  it('the supervisor keeps the token out of its log file and its output', async () => {
    const dir = tempDir()
    const tokenFile = join(dir, 'token')
    writeFileSync(tokenFile, `${secret}\n`, { mode: 0o600 })
    const script = `console.log('NEXGILE_SERVER_TOKEN=${secret}'); console.error('auth ${secret} ok'); console.log('ready')`
    const r = await supervise(dir, ['bun', '-e', script], { NEXGILE_DEV_REDACT_FILES: tokenFile })
    const log = readFileSync(join(dir, 'svc.log'), 'utf8')
    expect(r.code).toBe(0)
    for (const text of [log, r.stdout]) {
      expect(text).not.toContain(secret)
      expect(text).not.toContain('NEXGILE_SERVER_TOKEN')
      expect(text).toContain('auth [redacted] ok')
      expect(text).toContain('ready')
    }
    expect(log).toContain('[cloud:dev] exited with code 0')
    expect(existsSync(join(dir, 'svc.json'))).toBe(false)
  })
})

describe('supervisor', () => {
  it('passes on the exit code and does not leak its own variables to the service', async () => {
    const dir = tempDir()
    const r = await supervise(dir, ['bun', '-e', 'console.log("vars", process.env.NEXGILE_DEV_REDACT_FILES ?? "none", process.env.NEXGILE_DEV_SUPERVISOR_PARENT ?? "none"); process.exit(3)'], { NEXGILE_DEV_REDACT_FILES: join(dir, 'missing') })
    expect(r.code).toBe(3)
    expect(r.stdout).toContain('vars none none')
    expect(readFileSync(join(dir, 'svc.log'), 'utf8')).toContain('[cloud:dev] exited with code 3')
  })

  // Windows has no SIGTERM to catch (kill ends the process at once) and no process groups
  it.skipIf(process.platform === 'win32')('writes the pid file while the service runs and stops the whole process group on SIGTERM', async () => {
    const dir = tempDir()
    // The service starts a grandchild that would outlive it if only the service were stopped.
    const script = `const c = require('node:child_process').spawn('sleep', ['30'], { stdio: 'ignore' }); console.log('grandchild', c.pid); setInterval(() => {}, 1000)`
    const child = spawn('bun', [SUPERVISOR, join(dir, 'svc.json'), join(dir, 'svc.log'), '--', 'bun', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
    const grandchild = await waitFor(() => Number(/grandchild (\d+)/.exec(stdout)?.[1] ?? 0) || null, 15_000)
    const info = JSON.parse(readFileSync(join(dir, 'svc.json'), 'utf8'))
    expect(info.supervisorPid).toBe(child.pid)
    expect(info.childPid).toBeGreaterThan(0)
    expect(info.command).toEqual(['bun', '-e', script])
    const started = performance.now()
    child.kill('SIGTERM')
    const code = await new Promise<number | null>(r => child.on('close', r))
    expect(code).toBe(0)
    expect(performance.now() - started).toBeLessThan(5000)
    await waitFor(() => (alive(grandchild) ? null : true), 5000)
    expect(alive(grandchild)).toBe(false)
    expect(existsSync(join(dir, 'svc.json'))).toBe(false)
    expect(readFileSync(join(dir, 'svc.log'), 'utf8')).toContain('[cloud:dev] stopped')
  }, 30_000)

  // the next start after a restart of the machine: the numbers in the pid files belong to other programs, once to cloud:dev itself
  it.skipIf(process.platform === 'win32')('a pid file whose supervisor is gone stops the service it left behind, and no program that only got its number', async () => {
    const paths = stackPaths(checkout())
    mkdirSync(paths.pidsDir, { recursive: true })
    const gone = spawn('true')
    await new Promise(r => gone.on('close', r))
    const program = () => spawn('sleep', ['30'], { stdio: 'ignore', detached: true }).pid!
    const [left, other] = [program(), program()]
    try {
      const file = (name: string, childPid: number, startedAt: number) => writeFileSync(join(paths.pidsDir, `${name}.json`), JSON.stringify({ supervisorPid: gone.pid, childPid, command: [], cwd: '', parentPid: null, startedAt: new Date(startedAt).toISOString() }))
      file('left', left, Date.now())
      file('other', other, Date.now() - 3_600_000)
      expect(await livePidFiles(paths)).toEqual([])
      await waitFor(() => (alive(left) ? null : true), 5000)
      expect([alive(left), alive(other)]).toEqual([false, true])
      expect([existsSync(join(paths.pidsDir, 'left.json')), existsSync(join(paths.pidsDir, 'other.json'))]).toEqual([false, false])
    } finally {
      for (const pid of [left, other]) if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
  })

  it('stops the service when cloud:dev (its parent) is gone', async () => {
    const dir = tempDir()
    // A stand-in parent that exits at once: its pid is gone when the supervisor checks it.
    const parent = spawn('true')
    await new Promise(r => parent.on('close', r))
    const r = await supervise(dir, ['bun', '-e', 'setInterval(() => console.log("tick"), 200)'], { NEXGILE_DEV_SUPERVISOR_PARENT: String(parent.pid) }, 15_000)
    expect(r.code).toBe(0)
    expect(readFileSync(join(dir, 'svc.log'), 'utf8')).toContain('[cloud:dev] stopped')
    expect(existsSync(join(dir, 'svc.json'))).toBe(false)
  }, 30_000)
})

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

async function waitFor<T>(fn: () => T | null, timeoutMs: number): Promise<T> {
  const until = Date.now() + timeoutMs
  for (;;) {
    const value = fn()
    if (value) return value
    if (Date.now() > until) throw new Error('timed out')
    await new Promise(r => setTimeout(r, 50))
  }
}

function supervise(dir: string, command: string[], env: Record<string, string>, timeoutMs = 15_000): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn('bun', [SUPERVISOR, join(dir, 'svc.json'), join(dir, 'svc.log'), '--', ...command], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`supervisor did not end in ${timeoutMs} ms`)) }, timeoutMs)
    child.on('close', (code) => { clearTimeout(timer); resolvePromise({ code, stdout }) })
  })
}
