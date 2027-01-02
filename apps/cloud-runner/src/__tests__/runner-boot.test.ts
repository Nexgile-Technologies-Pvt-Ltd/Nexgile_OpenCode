/**
 * RUN-01 integration: the real runner process (`bun run src/index.ts` from apps/cloud-runner), its
 * real WsRpcServer and health listener, in `dev` mode and in `platform` mode against the fake
 * platform. `platform` mode runs without root (uid 65534 through setpriv when the tests run as root).
 *
 * Covers: exit 78 cases, the readiness timeline, loopback-only listeners, the working-folder line,
 * Origin checks, capacity, the handshake timeout, an oversized message, every handshake refusal over
 * the wire, concurrent replay, the principal in handlers, platform callers, the credential file, the
 * JWKS outage and rotation, no keys at start, SIGTERM (server:shuttingDown, exit 0, sessions kept),
 * kill -9 and the stale lock, and no secret in the output.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { RULES_ROUTE } from '@nexgile/platform-client/internal'
import { connectRpc, expectRefusal, HandshakeRefused, probeUpgrade, silentSocket, type RpcConn } from './helpers/rpc-client.ts'
import { JWKS_PATH, startFakePlatform, type FakePlatform } from './helpers/fake-platform.ts'
import { canDropRoot, isRoot } from './helpers/run-as.ts'
import { listeningSockets, runnerDirs, runnerMustExit, spawnRunner, type RunnerProcess, runnerEvents } from './helpers/runner-process.ts'
import { foreignKeyToken, hs256Token, personClaims, personToken, platformCallToken, unsignedToken } from './helpers/test-tokens.ts'

const WS_ID = '11111111-2222-4333-8444-555555555555'
const RID = '66666666-7777-4888-8999-aaaaaaaaaaaa'
// Platform mode refuses to start where it cannot make itself non-dumpable (prctl): Linux only (the runner image)
const platformModeRunnable = (!isRoot() || canDropRoot()) && process.platform === 'linux'

/** Lines of one log event, parsed. */
/** The values of every `event` line of the runner's JSON output (RUN-12). */
function events(output: string, event: string): Array<Record<string, unknown>> {
  return runnerEvents(output, event)
}

/** When the runner last fetched its JWKS (the time of its log line), as Date.now() would give it; now when none. */
function lastJwksFetchAt(output: string): number {
  const last = output.split('\n').filter(l => l.includes(' runner.jwks_fetch ')).at(-1)
  return last ? Date.parse(last.slice(0, last.indexOf(' '))) : Date.now()
}

/** No token-like text in the output: no JWT, no runner credential, no dev token. */
function expectNoSecrets(output: string, devToken?: string) {
  expect(output).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/)
  expect(output).not.toMatch(/nr[bs]_[A-Za-z0-9_-]{10,}/)
  if (devToken) expect(output).not.toContain(devToken)
}

/** Bun needs longer for its start on a small Windows or Mac: 8 seconds once, on GitHub's Mac with a simulator beside it. */
const ENDS_WITHIN_MS = process.platform === 'linux' ? 2_000 : 15_000

describe('configuration errors exit 78 within 2 s, naming the variable, and create nothing', () => {
  const cases: Array<[string, (d: ReturnType<typeof runnerDirs>) => Record<string, string | undefined>, string]> = [
    ['platform without NEXGILE_WORKSPACE_ID', d => ({ NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'test', NEXGILE_RUNNER_ID: RID, NEXGILE_PLATFORM_URL: 'http://127.0.0.1:1', NEXGILE_RUNNER_TOKEN_ISSUER: 'http://127.0.0.1:1', NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home }), 'NEXGILE_WORKSPACE_ID'],
    ['dev on production', d => ({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_ENV: 'production', NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile, NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home }), 'NEXGILE_RUNNER_MODE'],
    ['platform on staging without TLS', d => ({ NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'staging', NEXGILE_WORKSPACE_ID: WS_ID, NEXGILE_RUNNER_ID: RID, NEXGILE_PLATFORM_URL: 'https://platform.example', NEXGILE_RUNNER_TOKEN_ISSUER: 'https://platform.example', NEXGILE_RUNNER_DATA_DIR: d.root, NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home }), 'NEXGILE_RPC_TLS_CERT'],
    ['dev without NEXGILE_CONFIG_DIR', d => ({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home }), 'NEXGILE_CONFIG_DIR'],
    ['dev without NEXGILE_WORKSPACE_ROOT', d => ({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile, NEXGILE_CONFIG_DIR: d.config, HOME: d.home }), 'NEXGILE_WORKSPACE_ROOT'],
    ['dev without NEXGILE_RUNNER_DEV_TOKEN_FILE', d => ({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home }), 'NEXGILE_RUNNER_DEV_TOKEN_FILE'],
    ['a relative path', d => ({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile, NEXGILE_CONFIG_DIR: 'relative/config', NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home }), 'NEXGILE_CONFIG_DIR'],
    ['an unknown mode', d => ({ NEXGILE_RUNNER_MODE: 'cloud', NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home }), 'NEXGILE_RUNNER_MODE'],
  ]
  for (const [name, env, variable] of cases) {
    it(name, async () => {
      const d = runnerDirs()
      const r = await runnerMustExit(env(d))
      expect(r.code).toBe(78)
      expect(r.output).toContain(variable)
      expect(r.ms).toBeLessThan(ENDS_WITHIN_MS)
      expect(existsSync(d.config)).toBe(false)
      expect(existsSync(d.workspace)).toBe(false)
    })
  }

  it('a dev token shorter than 32 characters, without printing it', async () => {
    const d = runnerDirs()
    writeFileSync(d.devTokenFile, 'short-token-0123\n')
    const r = await runnerMustExit({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile, NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home })
    expect(r.code).toBe(78)
    expect(r.output).toContain('NEXGILE_RUNNER_DEV_TOKEN_FILE')
    expect(r.output).not.toContain('short-token-0123')
  })

  it('a config folder that cannot be created (no volume)', async () => {
    const d = runnerDirs()
    // Below a file, on every OS (Windows would create /dev/null/config as D:\dev\null\config)
    const r = await runnerMustExit({ NEXGILE_RUNNER_MODE: 'dev', NEXGILE_RUNNER_DEV_TOKEN_FILE: d.devTokenFile, NEXGILE_CONFIG_DIR: join(d.devTokenFile, 'config'), NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home })
    expect(r.code).toBe(78)
    expect(r.output).toContain('NEXGILE_CONFIG_DIR: the folder cannot be created or written')
  })

  it.skipIf(!isRoot())('platform mode as root: "the runner must not run as root"', async () => {
    const d = runnerDirs()
    const r = await runnerMustExit({ NEXGILE_RUNNER_MODE: 'platform', NEXGILE_ENV: 'test', NEXGILE_WORKSPACE_ID: WS_ID, NEXGILE_RUNNER_ID: RID, NEXGILE_PLATFORM_URL: 'http://127.0.0.1:1', NEXGILE_RUNNER_TOKEN_ISSUER: 'http://127.0.0.1:1', NEXGILE_RUNNER_DATA_DIR: d.root, NEXGILE_CONFIG_DIR: d.config, NEXGILE_WORKSPACE_ROOT: d.workspace, HOME: d.home })
    expect(r.code).toBe(78)
    expect(r.output).toContain('the runner must not run as root')
    expect(existsSync(d.config)).toBe(false)
  })
})

describe('dev mode', () => {
  let runner: RunnerProcess
  /** /ready and upgrade results seen from spawn until ready. */
  const timeline: Array<{ ready: number | null; failing?: unknown; health: number | null }> = []
  let readyMs = 0

  beforeAll(async () => {
    runner = await spawnRunner({ mode: 'dev', env: { NEXGILE_RUNNER_ALLOWED_ORIGINS: 'https://app.example' } })
    // The health server listens before this line. Windows takes about 2 s to refuse a connection to a port nobody
    // listens on yet, and by then the engine was ready: there /ready is asked from this line, and is seen saying 503
    // first. Elsewhere a refusal is immediate, so it is asked from the start: from this line the macOS runner once
    // saw the engine ready at the first answer (Tests run 48927842701, attempt 2).
    // Until the first answer it is asked every 2 ms: the runner answers at once only for a few ms after the health
    // server listens; then loading the engine's modules holds its thread for about 1.5 s, and a /ready asked then is
    // answered after it. Asked every 20 ms, the macOS runner's first answer once came after that, and said 200
    // (Tests run 48969160423)
    if (process.platform === 'win32') await runner.waitForEvent('runner.process_limits')
    const end = performance.now() + 20_000
    while (performance.now() < end) {
      const ready = await runner.ready()
      const health = ready ? await fetch(`${runner.healthUrl}/health`).then(r => r.status).catch(() => null) : null
      timeline.push({ ready: ready?.status ?? null, failing: (ready?.body as { failing?: unknown } | undefined)?.failing, health })
      if (ready?.status === 200) break
      await Bun.sleep(ready ? 20 : 2)
    }
    readyMs = await runner.waitReady()
  }, 30_000)
  afterAll(async () => { if (runner.proc.exitCode === null) await runner.stop('SIGKILL') }, 15_000)

  it('answers /health throughout and /ready 503 until the engine is ready (cold start under 10 s)', () => {
    console.log(`[runner-boot] dev cold start to /ready 200: ${Math.round(readyMs)} ms`)
    expect(readyMs).toBeLessThan(10_000)
    const answered = timeline.filter(t => t.ready !== null)
    expect(answered.length).toBeGreaterThan(0)
    // Before the engine is ready /ready says 503 with bootstrap failing (health.test.ts checks that answer). The process
    // answers at once only for a few ms after its health server listens, so a slow runner's first answer can come
    // once the engine is ready, already 200 (macOS, Tests run 49454516264): each 503 that came is checked
    const notReady = answered.filter(t => t.ready === 503)
    console.log(`[runner-boot] /ready answered 503 ${notReady.length} time(s) before 200`)
    for (const t of notReady) expect(t.failing).toEqual(expect.arrayContaining(['bootstrap']))
    expect(answered.at(-1)!.ready).toBe(200)
    // Never 200 then 503 during the start, and /health was 200 whenever /ready answered
    const firstOk = answered.findIndex(t => t.ready === 200)
    expect(answered.slice(firstOk).every(t => t.ready === 200)).toBe(true)
    expect(answered.every(t => t.health === 200)).toBe(true)
  })

  it('has the app\'s guides, icons and permission defaults, and the agent finds them where the prompt says (#1123)', () => {
    const folder = join(runner.dirs.home, '.nexgile-opencode')
    for (const file of ['docs/skills.md', 'docs/browser-tools.md', 'permissions/default.json', 'tool-icons/tool-icons.json']) {
      expect(existsSync(join(runner.dirs.config, file)), file).toBe(true)
      expect(existsSync(join(folder, file)), `~/.nexgile-opencode/${file}`).toBe(true)
    }
    expect(events(runner.output(), 'runner.app_folder')).toEqual([])
  })

  it('logs the working folder apps/cloud-runner, skips the platform once, and listens on 127.0.0.1 only', async () => {
    const start = events(runner.output(), 'runner.start')
    expect(String(start[0]!.workingFolder)).toMatch(/[/\\]apps[/\\]cloud-runner$/)
    expect(start[0]).toMatchObject({ mode: 'dev', environment: 'test' })
    expect(events(runner.output(), 'runner.platform_skipped')).toHaveLength(1)
    expect(start.at(-1)).toMatchObject({ result: 'listening', rpcHost: '127.0.0.1', healthHost: '127.0.0.1', rpcPort: runner.rpcPort, healthPort: runner.healthPort })
    const sockets = await listeningSockets()
    if (sockets) {
      const mine = sockets.filter(s => s.port === runner.rpcPort || s.port === runner.healthPort)
      expect(mine.map(s => s.port).sort()).toEqual([runner.rpcPort, runner.healthPort].sort())
      expect(mine.every(s => s.address === '127.0.0.1')).toBe(true)
    }
    // The dev token file stays in place
    expect(existsSync(runner.dirs.devTokenFile)).toBe(true)
  })

  it('accepts the dev token and hands handlers the dev principal; refuses another token with 4005', async () => {
    const c = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
    expect(await c.invoke<unknown>('test:whoami')).toEqual({ sub: 'dev', orgId: 'dev', workspaceId: 'dev', role: 'owner', name: 'Developer', kind: 'person', tokenId: 'dev' })
    await c.close()
    const refused = await expectRefusal(runner.rpcUrl, `${runner.dirs.devToken.slice(0, -1)}x`)
    expect(refused.closeCode).toBe(4005)
    expect(refused.errorCode).toBe('AUTH_FAILED')
    await runner.waitFor(/"reason":"dev_token"/, 3_000)
    expect(events(runner.output(), 'runner.handshake').at(-1)).toMatchObject({ result: 'refused', reason: 'dev_token' })
  })

  it('refuses an upgrade from an Origin outside the allow list with 403 and takes a listed one', async () => {
    expect(await probeUpgrade(runner.rpcPort, 'https://evil.example')).toBe(403)
    expect(await probeUpgrade(runner.rpcPort, 'https://app.example')).toBe(101)
    expect(await probeUpgrade(runner.rpcPort)).toBe(101)
    const c = await connectRpc(runner.rpcUrl, runner.dirs.devToken, { origin: 'https://app.example' })
    await c.close()
    await expect(connectRpc(runner.rpcUrl, runner.dirs.devToken, { origin: 'https://evil.example' })).rejects.toBeInstanceOf(HandshakeRefused)
    await runner.waitForEvent('runner.upgrade_refused', f => f.reason === 'origin', 3_000)
  })

  it('gives the 51st client 4008 "Server at capacity" while the 50 keep answering', async () => {
    const conns: RpcConn[] = []
    try {
      for (let i = 0; i < 50; i++) conns.push(await connectRpc(runner.rpcUrl, runner.dirs.devToken))
      const extra = await expectRefusal(runner.rpcUrl, runner.dirs.devToken)
      expect(extra.closeCode).toBe(4008)
      expect(extra.closeReason).toBe('Server at capacity')
      const answers = await Promise.all(conns.map(c => c.invoke<{ healthy: boolean }>('credentials:healthCheck')))
      expect(answers.every(a => a.healthy === true)).toBe(true)
    } finally {
      await Promise.all(conns.map(c => c.close()))
    }
  }, 30_000)

  it('closes a socket that sends no handshake for 5 s with 4001', async () => {
    const closed = await silentSocket(runner.rpcUrl)
    expect(closed.code).toBe(4001)
    expect(closed.reason).toBe('Handshake timeout')
    expect(closed.ms).toBeGreaterThan(4_500)
    expect(closed.ms).toBeLessThan(8_000)
  }, 15_000)

  it('closes only the socket that sends a message over the limit', async () => {
    const big = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
    const other = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
    const limit = big.ack.maxMessageBytes as number
    expect(limit).toBeGreaterThan(0)
    big.sendRaw(JSON.stringify({ id: randomUUID(), type: 'request', channel: 'test:echo', args: ['x'.repeat(limit + 1024)] }))
    const closed = await Promise.race([big.closed, Bun.sleep(10_000).then(() => null)])
    expect(closed).not.toBeNull()
    expect(await other.invoke<{ healthy: boolean }>('credentials:healthCheck')).toMatchObject({ healthy: true })
    await other.close()
  }, 20_000)

  it('starts commands with no token or credential variable in their environment', async () => {
    const c = await connectRpc(runner.rpcUrl, runner.dirs.devToken)
    const names = await c.invoke<string[]>('test:childEnvNames')
    await c.close()
    expect(names).toContain('NEXGILE_SCRIPTS')
    expect(names).toContain('NEXGILE_UV')
    expect(names.filter(n => /RUNNER_CREDENTIAL|DEV_TOKEN|SERVER_TOKEN/.test(n))).toEqual([])
  })

  // Windows has no signals between processes: kill('SIGTERM') ends the runner at once (exit 143)
  it.skipIf(process.platform === 'win32')('on SIGTERM: pushes server:shuttingDown, says "Shutting down", exits 0; a restart lists the session', async () => {
    // A runner of its own, as in the next test: stopping the shared one left none for the tests that a random
    // order (`bun test --randomize`) puts after this one (DSK-13)
    let own = await spawnRunner({ mode: 'dev' })
    try {
      await own.waitReady()
      const c = await connectRpc(own.rpcUrl, own.dirs.devToken)
      // The runner made its engine workspace at start (a client cannot create one in the cloud, RUN-10)
      const workspaces = await c.invoke<Array<{ id: string; rootPath: string }>>('workspaces:get')
      expect(workspaces).toHaveLength(1)
      const ws = workspaces[0]!
      expect(ws.rootPath.startsWith(own.dirs.workspace)).toBe(true)
      expect(events(own.output(), 'runner.engine_workspace')).toEqual([expect.objectContaining({ result: 'created', id: ws.id })])
      await c.invoke('window:switchWorkspace', ws.id)
      const session = await c.invoke<{ id: string }>('sessions:create', ws.id, { permissionMode: 'allow-all', unattended: true })
      const shuttingDown = c.waitEvent('server:shuttingDown', 15_000)
      const started = performance.now()
      const code = await own.stop('SIGTERM')
      const stopMs = performance.now() - started
      expect(code).toBe(0)
      expect(stopMs).toBeLessThan(25_000)
      expect((await shuttingDown).channel).toBe('server:shuttingDown')
      expect(own.output()).toContain('Shutting down (SIGTERM)...')
      expect(events(own.output(), 'runner.shutdown_step').at(-1)).toMatchObject({ step: 'done', exitCode: 0 })
      expectNoSecrets(own.output(), own.dirs.devToken)

      // Same folders: the session is still there
      own = await spawnRunner({ mode: 'dev', dirs: own.dirs })
      await own.waitReady()
      const again = await connectRpc(own.rpcUrl, own.dirs.devToken)
      expect(events(own.output(), 'runner.engine_workspace')).toEqual([expect.objectContaining({ result: 'existing', id: ws.id })])
      const list = await again.invoke<Array<{ id: string }>>('sessions:get', ws.id)
      expect(list.map(s => s.id)).toContain(session.id)

      // kill -9: the next start takes over the stale lock and is ready within 10 s with the session
      await again.close()
      expect(await own.stop('SIGKILL')).not.toBe(0)
      expect(readdirSync(own.dirs.config)).toContain('.server.lock')
      own = await spawnRunner({ mode: 'dev', dirs: own.dirs })
      expect(await own.waitReady(10_000)).toBeLessThan(10_000)
      const third = await connectRpc(own.rpcUrl, own.dirs.devToken)
      expect((await third.invoke<Array<{ id: string }>>('sessions:get', ws.id)).map(s => s.id)).toContain(session.id)
      await third.close()
      expectNoSecrets(own.output(), own.dirs.devToken)
    } finally {
      if (own.proc.exitCode === null) await own.stop('SIGKILL')
    }
  }, 60_000)

  // Windows has no signals between processes: kill('SIGTERM') ends the runner at once (exit 143)
  it.skipIf(process.platform === 'win32')('exits 130 on a second signal during the stop', async () => {
    // A runner of its own (see above), with a session as the shared one has after the other tests
    const own = await spawnRunner({ mode: 'dev' })
    try {
      await own.waitReady()
      const c = await connectRpc(own.rpcUrl, own.dirs.devToken)
      // Its engine workspace, made at start (RUN-10)
      const [ws] = await c.invoke<Array<{ id: string }>>('workspaces:get')
      await c.invoke('window:switchWorkspace', ws!.id)
      await c.invoke('sessions:create', ws!.id, { permissionMode: 'allow-all', unattended: true })
      own.proc.kill('SIGTERM')
      await own.waitFor(/Shutting down \(SIGTERM\)/)
      own.proc.kill('SIGINT')
      expect(await own.exited).toBe(130)
      await c.closed
    } finally {
      if (own.proc.exitCode === null) await own.stop('SIGKILL')
    }
  }, 20_000)
})

describe.skipIf(!platformModeRunnable)('platform mode (fake platform)', () => {
  let platform: FakePlatform
  let runner: RunnerProcess
  let credentialFile: string
  /** A second runner whose JWKS never answers at first (no cached keys). */
  let noKeysPlatform: FakePlatform
  let noKeys: RunnerProcess

  const platformEnv = (p: FakePlatform, credential: string) => ({
    NEXGILE_ENV: 'test',
    NEXGILE_WORKSPACE_ID: p.workspaceId,
    NEXGILE_RUNNER_ID: p.runnerId,
    NEXGILE_PLATFORM_URL: p.url,
    NEXGILE_RUNNER_TOKEN_ISSUER: p.issuer,
    NEXGILE_RUNNER_JWKS_URL: p.jwksUrl,
    NEXGILE_RUNNER_CREDENTIAL_FILE: credential,
  })
  const jwksFetches = (p: FakePlatform) => p.requests.filter(r => r.path === JWKS_PATH).length

  beforeAll(async () => {
    platform = await startFakePlatform()
    const dirs = runnerDirs()
    credentialFile = join(dirs.root, 'secrets', 'runner-credential')
    platform.writeCredentialFile(credentialFile)
    runner = await spawnRunner({ mode: 'platform', dirs, unprivileged: true, env: platformEnv(platform, credentialFile) })

    noKeysPlatform = await startFakePlatform()
    noKeysPlatform.route('GET', JWKS_PATH, () => new Response('down', { status: 500 }))
    const d2 = runnerDirs()
    const cred2 = join(d2.root, 'secrets', 'runner-credential')
    noKeysPlatform.writeCredentialFile(cred2)
    noKeys = await spawnRunner({ mode: 'platform', dirs: d2, unprivileged: true, env: platformEnv(noKeysPlatform, cred2) })

    await runner.waitReady()
  }, 30_000)
  afterAll(async () => {
    for (const r of [runner, noKeys]) if (r && r.proc.exitCode === null) await r.stop('SIGKILL')
    await platform?.stop()
    await noKeysPlatform?.stop()
  })

  it('deletes the credential file after reading it, and runs without root', async () => {
    expect(existsSync(credentialFile)).toBe(false)
    expect(events(runner.output(), 'runner.credential')).toEqual([{ result: 'deleted' }])
    expect(events(runner.output(), 'runner.platform_skipped')).toHaveLength(0)
    expect(events(runner.output(), 'runner.start')[0]).toMatchObject({ mode: 'platform', workspaceId: platform.workspaceId, runnerId: platform.runnerId })
  })

  it('accepts a valid client token and hands the handler the principal', async () => {
    const sub = randomUUID()
    const token = await platform.mintClientToken({ sub, role: 'viewer', name: 'Vera Viewer' })
    const c = await connectRpc(runner.rpcUrl, token)
    const jti = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).jti
    expect(await c.invoke<unknown>('test:whoami')).toEqual({ sub, orgId: platform.orgId, workspaceId: platform.workspaceId, role: 'viewer', name: 'Vera Viewer', kind: 'person', tokenId: jti })
    await c.close()
  })

  it('refuses every bad token over the wire with 4005, one log line each, and no token text', async () => {
    const now = Math.floor(Date.now() / 1000)
    const other = randomUUID()
    const cases: Array<[string, string]> = [
      ['expired', await personToken(platform, { iat: now - 100, exp: now - 40 })],
      ['audience', await personToken(platform, { aud: `nexgile-runner:${other}`, ws: other })],
      ['issuer', await personToken(platform, { iss: 'https://evil.example' })],
      ['signature', await foreignKeyToken(platform, personClaims(platform))],
      ['signature', unsignedToken(personClaims(platform))],
      ['signature', await hs256Token(platform, personClaims(platform))],
      ['lifetime', await personToken(platform, { iat: now, exp: now + 61 })],
      ['runner_id', await platform.mintClientToken({ sub: randomUUID(), role: 'editor', rid: randomUUID() })],
      ['malformed', await personToken(platform, { role: undefined })],
      ['malformed', await personToken(platform, { role: 'admin' })],
      ['platform_service_unknown', await platform.mintPlatformCall({ service: 'unknown', actSub: randomUUID() })],
    ]
    const before = events(runner.output(), 'runner.handshake').length
    let seen = before
    /** The handshake line of the attempt just made (the output pipe can lag the close a little). */
    const nextHandshake = async () => {
      const end = performance.now() + 3_000
      while (events(runner.output(), 'runner.handshake').length <= seen && performance.now() < end) await Bun.sleep(10)
      const lines = events(runner.output(), 'runner.handshake')
      expect(lines.length).toBe(seen + 1)
      seen = lines.length
      return lines.at(-1)
    }
    for (const [reason, token] of cases) {
      const refused = await expectRefusal(runner.rpcUrl, token)
      expect(refused.closeCode).toBe(4005)
      expect(await nextHandshake()).toMatchObject({ result: 'refused', reason })
    }
    // Replay: the same token twice
    const once = await platform.mintClientToken({ sub: randomUUID(), role: 'editor' })
    await (await connectRpc(runner.rpcUrl, once)).close()
    expect(await nextHandshake()).toMatchObject({ result: 'accepted' })
    expect((await expectRefusal(runner.rpcUrl, once)).closeCode).toBe(4005)
    expect(await nextHandshake()).toMatchObject({ result: 'refused', reason: 'replay' })
    await Bun.sleep(200)
    expect(events(runner.output(), 'runner.handshake').length - before).toBe(cases.length + 2)
    expectNoSecrets(runner.output())
  }, 30_000)

  it('accepts exactly one of two handshakes made at once with the same token', async () => {
    const token = await platform.mintClientToken({ sub: randomUUID(), role: 'editor' })
    const results = await Promise.allSettled([connectRpc(runner.rpcUrl, token), connectRpc(runner.rpcUrl, token)])
    const ok = results.filter(r => r.status === 'fulfilled')
    const refused = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[]
    expect(ok).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect((refused[0]!.reason as HandshakeRefused).closeCode).toBe(4005)
    await (ok[0] as PromiseFulfilledResult<RpcConn>).value.close()
  })

  it('lets a platform caller call only its service channels and receive only its pushes', async () => {
    const act = randomUUID()
    const svc = await connectRpc(runner.rpcUrl, await platform.mintPlatformCall({ service: 'test', actSub: act }))
    const echoed = await svc.invoke<{ args: unknown[]; principal: Record<string, unknown> }>('test:echo', 'hi', 2)
    expect(echoed.args).toEqual(['hi', 2])
    expect(echoed.principal).toMatchObject({ sub: 'platform:test', kind: 'platform', role: 'platform', actingFor: { sub: act } })
    const refused = await svc.request('sessions:sendMessage', 'session-1', 'hello')
    expect(refused.error?.code).toBe('NOT_OFFERED_IN_CLOUD')
    await runner.waitFor(/"channel":"sessions:sendMessage"[^\n]*"result":"refused"/, 3_000)
    expect(events(runner.output(), 'runner.platform_request').at(-1)).toEqual({ service: 'test', channel: 'sessions:sendMessage', actingFor: act, result: 'refused' })

    // A person may not call the service channel; pushes: the service sees test:tick only
    const person = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'owner' }))
    expect((await person.request('test:echo', 'x')).error?.code).toBe('NOT_OFFERED_IN_CLOUD')
    await person.invoke('test:pushBoth')
    await person.waitEvent('test:other')
    await svc.waitEvent('test:tick')
    await Bun.sleep(200)
    expect(svc.events.map(e => e.channel)).toEqual(['test:tick'])
    expect(person.events.map(e => e.channel)).toEqual(expect.arrayContaining(['test:tick', 'test:other']))
    await svc.close()
    await person.close()
  })

  it('refuses an upgrade with any Origin when the allow list is empty', async () => {
    expect(await probeUpgrade(runner.rpcPort, 'https://evil.example')).toBe(403)
    expect(await probeUpgrade(runner.rpcPort)).toBe(101)
  })

  it('keeps accepting tokens from the cached keys while the JWKS route fails', async () => {
    platform.route('GET', JWKS_PATH, () => new Response('down', { status: 500 }))
    try {
      const c = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'editor' }))
      await c.close()
      expect((await runner.ready())?.status).toBe(200)
    } finally {
      platform.unroute('GET', JWKS_PATH)
    }
  })

  it('takes a rotated key after one refetch, and refetches at most once for a flood of unknown kids', async () => {
    // The last fetch counts against the 30 s cooldown: wait it out. That is the start's, or in a random order
    // (`bun test --randomize`) one that an unknown kid of an earlier test caused (DSK-13)
    const wait = 31_000 - (Date.now() - lastJwksFetchAt(runner.output()))
    if (wait > 0) await Bun.sleep(wait)
    const before = jwksFetches(platform)
    await platform.rotateKey()
    const c = await connectRpc(runner.rpcUrl, await platform.mintClientToken({ sub: randomUUID(), role: 'editor' }))
    await c.close()
    expect(jwksFetches(platform) - before).toBe(1)
    for (let i = 0; i < 20; i++) {
      expect((await expectRefusal(runner.rpcUrl, await foreignKeyToken(platform, personClaims(platform)))).closeCode).toBe(4005)
    }
    expect(jwksFetches(platform) - before).toBeLessThanOrEqual(2)
    await Bun.sleep(200)
    expect(events(runner.output(), 'runner.handshake').slice(-20).every(e => e.reason === 'signature')).toBe(true)
  }, 60_000)

  it('without cached keys: 503 failing ["jwks"] after 3 failed fetches (upgrades 403), 200 within 60 s of the JWKS answering', async () => {
    const end = performance.now() + 60_000
    let r = await noKeys.ready()
    while (performance.now() < end && !(r?.status === 503 && JSON.stringify(r.body).includes('"jwks"'))) {
      await Bun.sleep(250)
      r = await noKeys.ready()
    }
    expect(r).toEqual({ status: 503, body: { status: 'not_ready', failing: ['jwks'] } })
    expect(jwksFetches(noKeysPlatform)).toBeGreaterThanOrEqual(3)
    expect(await probeUpgrade(noKeys.rpcPort)).toBe(403)

    noKeysPlatform.unroute('GET', JWKS_PATH)
    const answering = performance.now()
    const readyMs = (await noKeys.waitReady(60_000)) - (answering - noKeys.startedAt)
    console.log(`[runner-boot] ready again ${Math.round(readyMs)} ms after the JWKS answered`)
    expect(readyMs).toBeLessThan(60_000)
    const c = await connectRpc(noKeys.rpcUrl, await noKeysPlatform.mintClientToken({ sub: randomUUID(), role: 'editor' }))
    await c.close()
  }, 120_000)

  it('stops on SIGTERM with exit 0 and printed no secret', async () => {
    // A platform and runner of their own: stopping the shared runner left none for the tests that a random order
    // (`bun test --randomize`) puts after this one (DSK-13)
    const own = await startFakePlatform()
    const dirs = runnerDirs()
    const credential = join(dirs.root, 'secrets', 'runner-credential')
    own.writeCredentialFile(credential)
    const stopping = await spawnRunner({ mode: 'platform', dirs, unprivileged: true, env: platformEnv(own, credential) })
    try {
      await stopping.waitReady()
      await (await connectRpc(stopping.rpcUrl, await own.mintClientToken({ sub: randomUUID(), role: 'editor' }))).close()
      expect((await expectRefusal(stopping.rpcUrl, await personToken(own, { iss: 'https://evil.example' }))).closeCode).toBe(4005)
      expect(await stopping.stop('SIGTERM')).toBe(0)
      expectNoSecrets(stopping.output())
      expect(stopping.output()).not.toContain(own.bootstrapToken)
    } finally {
      if (stopping.proc.exitCode === null) await stopping.stop('SIGKILL')
      await own.stop()
    }
  }, 30_000)

  it('takes rules while there is no engine yet: what asks for the engine finds none, and never one that index.ts makes only later', async () => {
    const own = await startFakePlatform({ rulesVersion: '7' })
    // An answer that nobody signed is taken for no rules, and everything that holds them hears so at once
    own.route('GET', `/internal/v1/runner/${RULES_ROUTE}`, () => Response.json({ answer: 'not.signed.at-all' }))
    const dirs = runnerDirs()
    const credential = join(dirs.root, 'secrets', 'runner-credential')
    own.writeCredentialFile(credential)
    const runner = await spawnRunner({ mode: 'platform', dirs, unprivileged: true, env: platformEnv(own, credential) })
    try {
      await runner.waitReady()
      expect(events(runner.output(), 'rules.held').map(({ result }) => result)).toContain('refused')
      expect(runner.output()).not.toContain('before initialization')
      expect(events(runner.output(), 'rules.held').map(({ result }) => result)).not.toContain('not_all_told')
    } finally {
      await runner.stop('SIGKILL')
      await own.stop()
    }
  }, 30_000)
})

describe.skipIf(!platformModeRunnable)('platform mode, read-only credential', () => {
  it('leaves a read-only credential in place with one log line', async () => {
    const platform = await startFakePlatform()
    const dirs = runnerDirs()
    const secrets = join(dirs.root, 'secrets')
    const credentialFile = join(secrets, 'runner-credential')
    platform.writeCredentialFile(credentialFile)
    chmodSync(credentialFile, 0o644)
    let mounted = false
    if (isRoot()) {
      // A read-only mount, as the Docker provider gives it (EROFS)
      mkdirSync(join(dirs.root, 'ro'), { mode: 0o755 })
      const ro = join(dirs.root, 'ro')
      mounted = Bun.spawnSync(['mount', '--bind', secrets, ro]).exitCode === 0 && Bun.spawnSync(['mount', '-o', 'remount,ro,bind', ro]).exitCode === 0
      if (!mounted) {
        console.log('[runner-boot] read-only credential check skipped: cannot bind-mount here')
        await platform.stop()
        return
      }
    }
    const credential = isRoot() ? join(dirs.root, 'ro', 'runner-credential') : credentialFile
    if (!isRoot()) chmodSync(secrets, 0o555)
    const runner = await spawnRunner({
      mode: 'platform',
      dirs,
      unprivileged: true,
      env: { NEXGILE_ENV: 'test', NEXGILE_WORKSPACE_ID: platform.workspaceId, NEXGILE_RUNNER_ID: platform.runnerId, NEXGILE_PLATFORM_URL: platform.url, NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer, NEXGILE_RUNNER_CREDENTIAL_FILE: credential },
    })
    try {
      await runner.waitReady()
      expect(existsSync(credential)).toBe(true)
      expect(runner.output().match(/credential file is read-only; left in place/g)).toHaveLength(1)
      expectNoSecrets(runner.output())
    } finally {
      await runner.stop('SIGKILL')
      if (mounted) Bun.spawnSync(['umount', join(dirs.root, 'ro')])
      if (!isRoot()) chmodSync(secrets, 0o755)
      await platform.stop()
    }
  }, 30_000)
})
