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
import { DEV_SERVICES, planService, platformApiWithheld, runnerEnv, serviceById, startOrder, type DevContext, type DevService } from '../services.ts'
import { startService } from '../processes.ts'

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
      ['fake-github', 'fake-llm', 'dev-oidc'],
      ['platform-api', 'runner'],
      ['web'],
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

  it('a helper is skipped until its file exists', () => {
    expect(plan('dev-oidc', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by PLT-03)' })
    expect(plan('fake-github', ctx(checkout()))).toEqual({ kind: 'skip', reason: 'skipped (added by OPS-01 M3)' })
    const root = checkout({ 'apps/platform-api/scripts/dev-oidc.ts': '', 'infra/dev/fake-llm.ts': '' })
    expect(plan('dev-oidc', ctx(root))).toEqual({ kind: 'command', cwd: root, command: ['bun', 'apps/platform-api/scripts/dev-oidc.ts', '--port', '9400', '--users', 'infra/dev/seed/users.json'] })
    expect(plan('fake-llm', ctx(root))).toEqual({ kind: 'command', cwd: root, command: ['bun', 'infra/dev/fake-llm.ts', '--port', '4120'] })
  })

  it('flags turn services off or change how they start', () => {
    const root = checkout({ 'apps/web/package.json': pkg({ dev: 'vite' }), 'infra/dev/fake-github/server.ts': '' })
    expect(plan('web', ctx(root, ['up', '--no-web']))).toEqual({ kind: 'skip', reason: 'not started (--no-web)' })
    expect(plan('fake-github', ctx(root, ['up', '--github=app']))).toEqual({ kind: 'skip', reason: 'not started (--github=app)' })
    expect(plan('web', ctx(root, ['up', '--web=dist']))).toEqual({ kind: 'skip', reason: 'skipped (--web=dist added by WEB-10)' })
    const withDist = checkout({ 'apps/web/package.json': pkg({ dev: 'vite' }) }, { 'web:build': 'x', 'web:serve': 'y' })
    expect(plan('web', ctx(withDist, ['up', '--web=dist']))).toEqual({ kind: 'command', cwd: withDist, command: ['sh', '-c', 'bun run web:build && exec bun run web:serve'] })
  })
})

describe('ports and health', () => {
  it('every service has a port, a loopback health URL and a log prefix', () => {
    const prefixes = new Set<string>()
    for (const s of DEV_SERVICES) {
      expect(s.port(DEFAULT_ENV)).toBeGreaterThan(0)
      expect(new URL(s.health(DEFAULT_ENV).url).hostname).toBe('127.0.0.1')
      expect(s.health(DEFAULT_ENV).timeoutMs).toBeGreaterThan(0)
      prefixes.add(s.logPrefix)
    }
    expect(prefixes.size).toBe(DEV_SERVICES.length)
  })

  it('a changed port in the environment moves the service', () => {
    const env = { ...DEFAULT_ENV, NEXGILE_DEV_LLM_PORT: '4999' }
    expect(serviceById('fake-llm').health(env).url).toBe('http://127.0.0.1:4999/v1/models')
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
  })

  it('the token file is a secret of the runner', () => {
    const c = ctx(checkout())
    expect(serviceById('runner').secretFiles?.(c)).toEqual([c.paths.runnerTokenFile])
  })
})

describe('token line filtered from logs', () => {
  const secret = '0123456789abcdef0123456789abcdef0123456789abcdef'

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

  it('writes the pid file while the service runs and stops the whole process group on SIGTERM', async () => {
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
