/**
 * RUN-16 on a running runner (steps 1, 2, 4 and 6).
 *
 * - Platform mode on staging or production without `NEXGILE_SANDBOX_REQUIRED=1` exits 78 before it reads a secret.
 * - A forced development runner, as the image's user would run it: `runner.hardened` (not dumpable, so its
 *   `/proc/<pid>/environ` is root's), `runner.sandbox` with bubblewrap and a ready `/ready`; the sandbox settings are
 *   locked over RPC; a hook's command (Run button, `hooks:run`) runs in bubblewrap through the launcher, with no
 *   `NEXGILE_RUNNER_*` variable, no GitHub token and without the dev token file.
 * - Without the variable a development runner says so (`runner.config_warning`) and the hook runs as on a desktop.
 *
 * Linux only; as root the runner runs as uid 65534 (as in the image), so "owned by root" is a change.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { connectRpc, type RpcConn } from './helpers/rpc-client.ts'
import { canDropRoot, isRoot } from './helpers/run-as.ts'
import { runnerDirs, runnerEvents, runnerMustExit, seedEngineWorkspace, spawnRunner, type RunnerProcess } from './helpers/runner-process.ts'

const WS_ID = '11111111-2222-4333-8444-555555555555'
const RID = '66666666-7777-4888-8999-aaaaaaaaaaaa'
const runnable = process.platform === 'linux' && (!isRoot() || canDropRoot())
const linux = runnable ? describe : describe.skip
const bwrap = runnable && (await detectSandboxBackend('linux')).kind === 'bwrap' ? describe : describe.skip

/** The values of every line of one log event (RUN-12's JSON lines). */
const events = runnerEvents

linux('platform mode on staging and production', () => {
  const tls = mkdtempSync(join(tmpdir(), 'run16-tls-'))
  chmodSync(tls, 0o755)
  writeFileSync(join(tls, 'cert.pem'), 'cert', { mode: 0o644 })
  writeFileSync(join(tls, 'key.pem'), 'key', { mode: 0o644 })
  afterAll(() => rmSync(tls, { recursive: true, force: true }))

  for (const environment of ['staging', 'production']) {
    it(`${environment} without NEXGILE_SANDBOX_REQUIRED=1 exits 78 before reading a secret`, async () => {
      const d = runnerDirs()
      chmodSync(d.root, 0o777)
      for (const value of [undefined, '0', 'true']) {
        const r = await runnerMustExit({
          NEXGILE_RUNNER_MODE: 'platform',
          NEXGILE_ENV: environment,
          NEXGILE_WORKSPACE_ID: WS_ID,
          NEXGILE_RUNNER_ID: RID,
          NEXGILE_PLATFORM_URL: 'https://127.0.0.1:1',
          NEXGILE_RUNNER_TOKEN_ISSUER: 'https://127.0.0.1:1',
          NEXGILE_RUNNER_DATA_DIR: d.root,
          NEXGILE_RPC_TLS_CERT: join(tls, 'cert.pem'),
          NEXGILE_RPC_TLS_KEY: join(tls, 'key.pem'),
          NEXGILE_SANDBOX_REQUIRED: value,
        }, { unprivileged: true })
        expect(r.code).toBe(78)
        expect(r.output).toContain('NEXGILE_SANDBOX_REQUIRED: must be 1 in staging and production')
        expect(events(r.output, 'runner.hardened')).toEqual([{ dumpable: false }])
        // Nothing of the volume was touched
        expect(existsSync(join(d.root, 'config'))).toBe(false)
        expect(existsSync(join(d.root, '.nexgile-volume.json'))).toBe(false)
      }
      rmSync(d.root, { recursive: true, force: true })
    }, 30_000)
  }
})

/** A global hook whose command reports what it sees, saved and run over RPC (the Run button). */
async function runProbeHook(conn: RpcConn, wsId: string, runner: RunnerProcess, id: string): Promise<{ ok: boolean; stdout: string }> {
  const command = [
    'echo "sandbox=[$NEXGILE_SANDBOX]"',
    'echo "names=[$(env | cut -d= -f1 | grep -E \'^(NEXGILE_RUNNER_|GITHUB_TOKEN$|GH_TOKEN$)\' | sort | tr \'\\n\' \' \')]"',
    `cat ${runner.dirs.devTokenFile} 2>/dev/null || echo no-dev-token`,
    'echo "pid1=$(cat /proc/1/comm)"',
  ].join('; ')
  await conn.invoke('hooks:save', wsId, { scope: 'global', id, hook: { name: id, trigger: 'promptSubmit', action: { type: 'shell', command } } })
  const result = await conn.invoke<{ status: string; run?: { ok: boolean; stdout?: string; stderr?: string } }>('hooks:run', wsId, 'global', id)
  expect(result.status).toBe('done')
  return { ok: result.run!.ok, stdout: `${result.run!.stdout ?? ''}${result.run!.stderr ?? ''}` }
}

bwrap('a forced development runner', () => {
  let runner: RunnerProcess
  let conn: RpcConn
  let wsId: string

  beforeAll(async () => {
    const dirs = runnerDirs()
    wsId = seedEngineWorkspace(dirs).id
    runner = await spawnRunner({
      mode: 'dev',
      dirs,
      unprivileged: true,
      env: { NEXGILE_SANDBOX_REQUIRED: '1', GITHUB_TOKEN: 'gh-planted-value', NEXGILE_RUNNER_PLANTED: 'runner-planted-value' },
    })
    await runner.waitReady(30_000)
    conn = await connectRpc(runner.rpcUrl, dirs.devToken, { workspaceId: wsId })
  }, 60_000)

  afterAll(async () => {
    await conn?.close()
    await runner?.stop()
    if (runner) rmSync(runner.dirs.root, { recursive: true, force: true })
  })

  it('is not dumpable, so its environment is root\'s to read, and its sandbox is bubblewrap', async () => {
    const out = runner.output()
    expect(events(out, 'runner.hardened')).toEqual([{ dumpable: false }])
    expect(events(out, 'runner.sandbox')).toEqual([{ backend: 'bwrap' }])
    expect(events(out, 'runner.config_warning').map(e => e.warning)).not.toContainEqual(expect.stringContaining('NEXGILE_SANDBOX_REQUIRED'))
    const pid = events(out, 'runner.start')[0]!.pid as number
    expect(statSync(`/proc/${pid}/environ`).uid).toBe(0)
    const ready = await runner.ready()
    expect(ready?.status).toBe(200)
  })

  it('the sandbox settings are locked: read as forced, and turning the sandbox off is refused', async () => {
    const settings = await conn.invoke<Record<string, unknown>>('sandbox:getSettings')
    expect(settings).toMatchObject({ enabled: true, requireSandbox: true, mcpServers: true, locked: true, lockedFields: ['enabled', 'requireSandbox', 'mcpServers'] })
    const refused = await conn.request('sandbox:setSettings', { enabled: false })
    expect(refused.error?.message).toContain('The cloud always runs agent commands and local MCP servers in the sandbox')
    expect((await conn.invoke<Record<string, unknown>>('sandbox:getSettings')).enabled).toBe(true)
    const status = await conn.invoke<Record<string, unknown>>('sandbox:getStatus')
    expect(status).toMatchObject({ locked: true })
  })

  it('a hook\'s command runs in bubblewrap, without the runner\'s variables, a GitHub token or the dev token file', async () => {
    const { ok, stdout } = await runProbeHook(conn, wsId, runner, 'probe-forced')
    expect(ok).toBe(true)
    expect(stdout).toContain('sandbox=[bwrap]')
    expect(stdout).toContain('names=[]')
    expect(stdout).toContain('no-dev-token')
    expect(stdout).not.toContain(runner.dirs.devToken)
    // Its own PID namespace: the runner is not process 1 there
    expect(stdout).not.toContain('pid1=bun')
    expect(runner.output()).not.toContain('sandbox.launch_refused')
  }, 30_000)
})

linux('a development runner without the variable', () => {
  let runner: RunnerProcess
  let conn: RpcConn
  let wsId: string

  beforeAll(async () => {
    const dirs = runnerDirs()
    wsId = seedEngineWorkspace(dirs).id
    runner = await spawnRunner({ mode: 'dev', dirs, unprivileged: true, env: { NEXGILE_RUNNER_PLANTED: 'runner-planted-value' } })
    await runner.waitReady(30_000)
    conn = await connectRpc(runner.rpcUrl, dirs.devToken, { workspaceId: wsId })
  }, 60_000)

  afterAll(async () => {
    await conn?.close()
    await runner?.stop()
    if (runner) rmSync(runner.dirs.root, { recursive: true, force: true })
  })

  it('says commands run as the settings say, and runs a hook as on a desktop', async () => {
    expect(events(runner.output(), 'runner.config_warning').map(e => e.warning)).toContainEqual(expect.stringContaining('NEXGILE_SANDBOX_REQUIRED is not 1'))
    expect(events(runner.output(), 'runner.sandbox')).toEqual([])
    expect((await conn.invoke<Record<string, unknown>>('sandbox:getSettings')).locked).toBe(false)
    const { stdout } = await runProbeHook(conn, wsId, runner, 'probe-desktop')
    expect(stdout).toContain('sandbox=[]')
    expect(stdout).not.toContain('no-dev-token')
  }, 30_000)
})
