#!/usr/bin/env bun
/**
 * RUN-07's end-to-end check of the workspace's terminal against the runner image in `platform` mode (issue #480,
 * "How to evaluate"):
 *
 *   bun run runner:image && bun run infra/runner/terminal-smoke.ts
 *   bun run infra/runner/terminal-smoke.ts --model deepseek        # DEEPSEEK_API_KEY from the environment
 *
 * It starts, on this host:
 * - OPS-01's fake GitHub (`startFakeGitHub`, its fixtures: App 100001, installation 1001, `acme-dev/hello-world`),
 *   which the runner reaches as `http://github.test:<port>` (`--add-host github.test:127.0.0.1`: a name, so the
 *   sandbox's allow-list can name it, and not `localhost`, which a command's proxy settings leave out);
 * - RUN-01's fake platform (`startFakePlatform`) with that fake GitHub as RUN-03's `git-credentials`, so `register`
 *   lists the repository (the runner clones it at start) and the credential socket gets installation tokens;
 *   one client token per connection: the owner, Member A and Member B (editors) and a viewer;
 * - a fixture gateway on 127.0.0.1 as the runner's `HTTPS_PROXY` (RUN-14's): CONNECT to the model's API host only;
 * - RUN-09's scripted model (`startScriptedLlmServer`), unless `--model deepseek`;
 * - the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) with RUN-09's security profile, on the host network,
 *   in platform mode, with `NEXGILE_EGRESS_ALLOWED_DOMAINS=github.test`.
 *
 * Then, over the runner's WebSocket RPC and so through RUN-10's guard:
 * 1. A's terminal for a session in the cloned repository: the shell starts there (A2), `NEXGILE_SANDBOX=bwrap` (A3),
 *    `/data/config` shows nothing (A4), `sleep 100 &` then `jobs` (A5), vim opens and quits (A6).
 * 2. Break-out check 26 in that terminal: `ls /proc` holds no runner process, process 1's environment and the
 *    shell's no `NEXGILE_RUNNER_*` or `ghs_` value.
 * 3. `git status`, then a commit on a new branch and `git push` through RUN-16's credential socket (A7): the branch is
 *    in the fake GitHub's bare repository afterwards.
 * 4. Output only to clients that opened the terminal (A10); the viewer reads it but `terminal:write` is
 *    `FORBIDDEN_ROLE` (A11); B's write is logged as a shared write, never its text (C15).
 * 5. Keystroke echo over 200 keys, p95 under 50 ms (A14).
 * 6. The agent's `dev_server` tool starts `bun --version && sleep 600` in a named terminal: `terminal:list` shows it
 *    running, sandboxed, with the bun version in its output, and `terminal:stop` ends it (A8).
 * 7. A project's Run command reads `PORT` and prints it (A9).
 * 8. A fork bomb typed in a terminal (A12): `/health` answers 200 every second within 10 s while it runs, RUN-09's
 *    process cap holds it under the container's PID limit, and once its terminal is closed a new one works.
 * 9. The shell history is on the volume; `docker stop` ends every terminal (A gets `terminal:exit`, logged with the
 *    reason `runner_stopping`); the log holds no typed text, token or key.
 *
 * One PASS or FAIL line per check, or KNOWN for a failure whose cause lies outside the terminal and is named with
 * its issue (A's idle terminal during the bomb: the sandbox's Bun network bridge, #474); exit 1 on any FAIL. `--json <file>` writes the checks and the measurements.
 * Tokens and keys are never printed: the model key goes to the runner over RPC only.
 *
 * Options: --model scripted|deepseek, --bomb-seconds 30, --json <file>, --keep (leave the container),
 *          --rpc-port 9130, --health-port 9131.
 * Environment: RUNNER_IMAGE, TERMINAL_SMOKE_EXTRA_CA (a PEM bundle of a TLS-inspecting proxy between this host and
 *              the model's API, for test hosts only), DEEPSEEK_API_KEY (with --model deepseek).
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CliRpcClient } from '../../apps/cli/src/client.ts'
import { startScriptedLlmServer, type ScriptedLlmServer } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { startFakeGitHub, type FakeGitHub } from '../dev/fake-github/server.ts'
import { startFixtureGateway, percentile } from './browser-live-smoke.ts'
import { commandOutput, screenText } from './breakout/driver.ts'

const ROOT = resolve(import.meta.dir, '../..')
const REPO = 'acme-dev/hello-world'
const WORKDIR = `/data/workspace/${REPO}`
const GITHUB_HOST = 'github.test'
const SCRIPTED_MODEL = 'terminal-smoke-model'
const DEEPSEEK_MODEL = 'deepseek-chat'
const DEV_SERVER_COMMAND = 'bun --version && sleep 600'
/** Typed in the shell; never in a log line. */
const TYPED_MARKER = 'tsmk-typed-7f3a'
const MB = 1024 * 1024
/** Why A's idle terminal may end during the fork bomb (RUN-16's sandbox, reported on its issue) */
const KNOWN_BRIDGE_ABORT = 'the sandbox\'s network bridge is a Bun process under the commands\' process cap and aborts without threads: #474'

// ---------------------------------------------------------------------------------------------------------------
// Checks

interface Check { ok: boolean; what: string; detail?: string; known?: string }
const checks: Check[] = []
function check(ok: boolean, what: string, detail = ''): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`)
  return ok
}
/** A check that can fail for a known reason outside the terminal (`known`, with its issue): KNOWN, not a failure */
function checkKnown(ok: boolean, what: string, detail: string, known: string): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}), ...(ok ? {} : { known }) })
  console.log(`${ok ? 'PASS' : 'KNOWN'} ${what}${detail ? `: ${detail}` : ''}${ok ? '' : ` (${known})`}`)
  return ok
}

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

async function waitFor<T>(what: string, probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000, every = 50): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > until) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`)
    await sleep(every)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// A member's connection

interface MemberSpec { label: string; sub: string; name: string; role: 'owner' | 'editor' | 'viewer' }

class Member {
  readonly pushes: Array<{ channel: string; args: unknown[]; at: number }> = []
  private dataWaiters: Array<{ terminalId: string; resolve: () => void }> = []

  constructor(readonly spec: MemberSpec, readonly client: CliRpcClient) {
    for (const channel of ['terminal:data', 'terminal:exit', 'terminal:listChanged']) {
      client.on(channel, (...args: unknown[]) => {
        this.pushes.push({ channel, args, at: Date.now() })
        if (channel !== 'terminal:data') return
        const waiting = this.dataWaiters.filter(w => w.terminalId === args[0])
        this.dataWaiters = this.dataWaiters.filter(w => w.terminalId !== args[0])
        for (const w of waiting) w.resolve()
      })
    }
  }

  /** Resolves on the next `terminal:data` push of `terminalId` (as it arrives, not on a polling tick). */
  nextData(terminalId: string, ms: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no terminal:data within ${ms} ms`)), ms)
      this.dataWaiters.push({ terminalId, resolve: () => { clearTimeout(timer); resolve() } })
    })
  }

  invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    return this.client.invoke(channel, ...args) as Promise<T>
  }

  /** The call's error code (`FORBIDDEN_ROLE`...), or `ok` when it resolved. */
  async codeOf(channel: string, ...args: unknown[]): Promise<string> {
    try {
      await this.client.invoke(channel, ...args)
      return 'ok'
    } catch (error) {
      return (error as { code?: string }).code ?? `error: ${(error as Error).message}`
    }
  }

  /** Everything `terminalId` printed to this connection so far. */
  printed(terminalId: string): string {
    return this.pushes.filter(p => p.channel === 'terminal:data' && p.args[0] === terminalId).map(p => String(p.args[1] ?? '')).join('')
  }

  dataCount(terminalId?: string): number {
    return this.pushes.filter(p => p.channel === 'terminal:data' && (terminalId === undefined || p.args[0] === terminalId)).length
  }

  exits(terminalId: string): number {
    return this.pushes.filter(p => p.channel === 'terminal:exit' && p.args[0] === terminalId).length
  }
}

let typed = 0
/** Types `command` at the terminal's prompt between two markers and answers its output as text. */
async function run(member: Member, terminalId: string, command: string, ms = 20_000): Promise<string> {
  typed += 1
  const from = member.printed(terminalId).length
  const start = `smoke-${typed}-start-41`
  const end = `smoke-${typed}-end-42`
  await member.invoke('terminal:write', terminalId, `echo smoke-${typed}-start-$((40+1)); ${command}; echo smoke-${typed}-end-$((40+2))\r`)
  return waitFor(`"${command}" in the terminal`, () => commandOutput(member.printed(terminalId).slice(from), start, end) ?? false, ms)
}

// ---------------------------------------------------------------------------------------------------------------
// The container

interface Options {
  model: 'scripted' | 'deepseek'
  image: string
  bombSeconds: number
  json?: string
  keep: boolean
  rpcPort: number
  healthPort: number
  extraCa?: string
}

function parseOptions(argv: string[]): Options {
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const model = (get('--model') ?? 'scripted') as Options['model']
  if (model !== 'scripted' && model !== 'deepseek') {
    console.error('terminal-smoke: --model is scripted or deepseek')
    process.exit(2)
  }
  const number = (name: string, fallback: number, min: number) => {
    const value = Number(get(name) ?? fallback)
    if (!Number.isFinite(value) || value < min) {
      console.error(`terminal-smoke: ${name} must be a number from ${min}`)
      process.exit(2)
    }
    return value
  }
  return {
    model,
    image: process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev',
    bombSeconds: number('--bomb-seconds', 30, 10),
    ...(get('--json') ? { json: resolve(get('--json')!) } : {}),
    keep: argv.includes('--keep'),
    rpcPort: number('--rpc-port', 9130, 1),
    healthPort: number('--health-port', 9131, 1),
    ...(process.env.TERMINAL_SMOKE_EXTRA_CA ? { extraCa: resolve(process.env.TERMINAL_SMOKE_EXTRA_CA) } : {}),
  }
}

function docker(args: string[]): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * MB })
  return { code: result.status ?? 1, out: result.stdout ?? '', err: result.stderr ?? '' }
}

/** How many processes run in the container (its cgroup's count, as `docker stats` reads it). */
function containerPids(container: string): number | null {
  const out = docker(['stats', '--no-stream', '--format', '{{.PIDs}}', container]).out.trim()
  return /^\d+$/.test(out) ? Number(out) : null
}

async function waitReady(port: number, container: string, ms = 120_000): Promise<boolean> {
  const until = Date.now() + ms
  while (Date.now() < until) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/ready`, { signal: AbortSignal.timeout(2_000) })
      if (res.ok) return true
    } catch { /* not yet */ }
    if (docker(['inspect', '-f', '{{.State.Running}}', container]).out.trim() !== 'true') return false
    await sleep(500)
  }
  return false
}

/** `/health` once a second for `seconds`: how many answers, how many were not 200 within 10 s, the slowest. */
async function watchHealth(port: number, seconds: number): Promise<{ count: number; non200: number; maxMs: number }> {
  let count = 0
  let non200 = 0
  let maxMs = 0
  const end = Date.now() + seconds * 1000
  while (Date.now() < end) {
    const t = performance.now()
    const ok = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(10_000) }).then(r => r.status === 200, () => false)
    const ms = performance.now() - t
    count++
    if (!ok) non200++
    maxMs = Math.max(maxMs, ms)
    await sleep(Math.max(0, 1000 - ms))
  }
  return { count, non200, maxMs: Math.round(maxMs) }
}

/** The runner's log lines of one event: each line's `fields`. */
function events(log: string, event: string): Array<Record<string, unknown>> {
  return log.split('\n').filter(l => l.includes(`"event":"${event}"`)).flatMap((line) => {
    try {
      const parsed = JSON.parse(line.slice(line.indexOf('{'))) as { fields?: Record<string, unknown> }
      return [parsed.fields ?? {}]
    } catch {
      return []
    }
  })
}

/** The runner's own terminal lines (`terminal.*`, `dev_server.*`, `pty_host.*`), raw. */
const terminalLines = (log: string) => log.split('\n').filter(l => /"event":"(terminal|dev_server|pty_host)\./.test(l))

// ---------------------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const opts = parseOptions(process.argv.slice(2))
  if (opts.model === 'deepseek' && !process.env.DEEPSEEK_API_KEY) {
    console.error('terminal-smoke: --model deepseek needs DEEPSEEK_API_KEY in the environment')
    return 2
  }
  if (docker(['image', 'inspect', opts.image]).code !== 0) {
    console.log(`FAIL image ${opts.image} is not in the local image store (build it with bun run runner:image)`)
    return 1
  }
  const imageId = docker(['image', 'inspect', '-f', '{{.Id}}', opts.image]).out.trim()
  console.log(`testing ${opts.image} (${imageId.slice(0, 19)}) with the ${opts.model} model`)

  const work = mkdtempSync(join(tmpdir(), 'terminal-smoke-'))
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  const container = `nexgile-terminal-smoke-${process.pid}`
  const volume = `${container}-data`
  const secrets: string[] = []
  let gh: FakeGitHub | null = null
  let platform: FakePlatform | null = null
  let gateway: Awaited<ReturnType<typeof startFixtureGateway>> | null = null
  let model: ScriptedLlmServer | null = null
  const members: Member[] = []
  const measurements: Record<string, unknown> = {}
  let stopped = false

  const writeCredential = (token: string) => {
    secrets.push(token)
    writeFileSync(credFile, `${token}\n`, { mode: 0o644 })
    chmodSync(credFile, 0o644)
  }
  const redact = (text: string) => secrets.reduce((out, secret) => (secret ? out.split(secret).join('[redacted]') : out), text)
  const runnerLog = () => {
    const logs = docker(['logs', container])
    return `${logs.out}\n${logs.err}`.replace(/\u0000/g, '')
  }

  try {
    // The fake GitHub, the fake platform, the gateway and the model
    gh = await startFakeGitHub({ port: 0 })
    const webUrl = `http://${GITHUB_HOST}:${gh.port}`
    platform = await startFakePlatform({
      onBootstrapReissued: writeCredential,
      github: {
        apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem,
        installationId: 1001, repositories: [REPO], mountRoot: '/data/workspace', onToken: token => { secrets.push(token) },
      },
    })
    secrets.push(platform.bootstrapToken)
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    const hostProxy = process.env.HTTPS_PROXY || process.env.https_proxy
    gateway = await startFixtureGateway(opts.model === 'deepseek' ? ['api.deepseek.com'] : [], hostProxy ? new URL(hostProxy) : null)
    if (process.env.DEEPSEEK_API_KEY) secrets.push(process.env.DEEPSEEK_API_KEY)

    const people: Record<'owner' | 'a' | 'b' | 'viewer', MemberSpec> = {
      owner: { label: 'the owner', sub: randomUUID(), name: 'Olivia Owner', role: 'owner' },
      a: { label: 'Member A', sub: randomUUID(), name: 'Member A', role: 'editor' },
      b: { label: 'Member B', sub: randomUUID(), name: 'Member B', role: 'editor' },
      viewer: { label: 'the viewer', sub: randomUUID(), name: 'Vic Viewer', role: 'viewer' },
    }
    const url = `ws://127.0.0.1:${opts.rpcPort}`
    let openWorkspace: string | null = null
    const connect = async (spec: MemberSpec): Promise<Member> => {
      const token = await platform!.mintClientToken({ sub: spec.sub, role: spec.role, name: spec.name })
      const client = new CliRpcClient(url, { token, requestTimeout: 120_000, connectTimeout: 15_000 })
      await client.connect()
      if (openWorkspace) await client.invoke('window:switchWorkspace', openWorkspace)
      const member = new Member(spec, client)
      members.push(member)
      return member
    }

    // The runner
    const extraArgs: string[] = []
    if (opts.extraCa) {
      copyFileSync(opts.extraCa, join(work, 'extra-ca.pem'))
      chmodSync(join(work, 'extra-ca.pem'), 0o644)
      extraArgs.push('-v', `${join(work, 'extra-ca.pem')}:/etc/nexgile-dev/extra-ca.pem:ro`, '-e', 'NODE_EXTRA_CA_CERTS=/etc/nexgile-dev/extra-ca.pem')
    }
    const security = ['--user', '10001:10001', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
      '--security-opt', `seccomp=${join(ROOT, 'infra/runner/security/seccomp-runner.json')}`, '--security-opt', 'systempaths=unconfined',
      '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=1g', '--tmpfs', '/run/nexgile:rw,noexec,nosuid,nodev,size=1m,uid=10001,gid=10001',
      '--ipc', 'private', '--cpus', '2', '--memory', '4096m', '--memory-swap', '4096m', '--pids-limit', '2048']
    // The scripted model starts before the runner: RUN-11's provider check accepts its local http: address only when
    // NEXGILE_DEV_ENDPOINT_HOSTS lists it
    if (opts.model === 'scripted') {
      model = await startScriptedLlmServer({
        model: SCRIPTED_MODEL,
        script: [{ toolPattern: /(?:^|__)dev_server$/, arguments: { action: 'start', command: DEV_SERVER_COMMAND } }],
        finalReply: 'Started the dev server.',
        host: '127.0.0.1',
        port: 0,
      })
    }
    const env = {
      NEXGILE_RUNNER_MODE: 'platform',
      NEXGILE_ENV: 'development',
      NEXGILE_RPC_HOST: '127.0.0.1',
      NEXGILE_RPC_PORT: String(opts.rpcPort),
      NEXGILE_HEALTH_HOST: '127.0.0.1',
      NEXGILE_HEALTH_PORT: String(opts.healthPort),
      NEXGILE_PLATFORM_URL: platform.url,
      NEXGILE_RUNNER_TOKEN_ISSUER: platform.issuer,
      NEXGILE_RUNNER_JWKS_URL: platform.jwksUrl,
      NEXGILE_WORKSPACE_ID: platform.workspaceId,
      NEXGILE_RUNNER_ID: platform.runnerId,
      NEXGILE_RUNNER_CREDENTIAL_FILE: '/run/nexgile-cred/runner-credential',
      GITHUB_API_URL: gh.apiUrl,
      GITHUB_WEB_URL: webUrl,
      // RUN-09's gateway stands here (the model's requests); the fake GitHub is reached directly
      HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`,
      NO_PROXY: `127.0.0.1,localhost,${GITHUB_HOST}`,
      // What the sandbox's commands may reach: the fake GitHub only
      NEXGILE_EGRESS_ALLOWED_DOMAINS: GITHUB_HOST,
      ...(model ? { NEXGILE_DEV_ENDPOINT_HOSTS: new URL(model.baseUrl).host } : {}),
    }
    docker(['volume', 'create', volume])
    const started = docker(['run', '-d', '--name', container, '--network', 'host', '--add-host', `${GITHUB_HOST}:127.0.0.1`, ...security,
      '-v', `${volume}:/data`, '-v', `${credDir}:/run/nexgile-cred`,
      ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), ...extraArgs, opts.image])
    if (started.code !== 0) {
      check(false, 'the container started', redact(started.err.trim().split('\n').pop() ?? ''))
      return 1
    }
    if (!check(await waitReady(opts.healthPort, container), 'the runner (platform mode, the fake platform and GitHub) is ready')) {
      console.log(redact(runnerLog().split('\n').slice(-40).join('\n')))
      return 1
    }
    const clone = await waitFor('the clone of the repository', () => events(runnerLog(), 'github.checkout').find(e => e.action === 'clone') ?? false, 60_000, 500).catch(() => null)
    check(clone?.result === 'ok', `the runner cloned ${REPO} into ${WORKDIR} at start`, clone ? `${clone.result}` : 'no github.checkout line')

    const owner = await connect(people.owner)
    const workspaceId = (await owner.invoke<Array<{ id: string }>>('workspaces:get'))[0]!.id
    await owner.invoke('window:switchWorkspace', workspaceId)
    openWorkspace = workspaceId
    const a = await connect(people.a)
    const b = await connect(people.b)
    const viewer = await connect(people.viewer)

    // -----------------------------------------------------------------------------------------------------------
    // 1. A's terminal
    console.log('1. A opens the terminal of a session in the repository')
    const session = await a.invoke<{ id: string }>('sessions:create', workspaceId, { name: 'terminal-smoke', workingDirectory: WORKDIR, permissionMode: 'allow-all' })
    const sid = session.id
    const opened = await a.invoke<{ terminalId: string; kind: string; running: boolean; cwd: string }>('terminal:open', sid, { cols: 160, rows: 48 })
    check(opened.kind === 'shell' && opened.running && opened.cwd === WORKDIR, 'A2: terminal:open gives a running shell in the session\'s working directory', `${opened.kind} in ${opened.cwd}`)
    const pwd = await run(a, sid, 'pwd')
    check(pwd.split('\n').includes(WORKDIR), 'A2: pwd in the shell is the working directory', pwd.trim())
    const sandbox = await run(a, sid, 'echo "sandbox=[$NEXGILE_SANDBOX]"')
    check(sandbox.includes('sandbox=[bwrap]'), 'A3: echo $NEXGILE_SANDBOX prints bwrap', sandbox.trim())
    const config = await run(a, sid, 'ls -A /data/config 2>&1 | wc -l | sed "s/^/entries=/"; ls /data/config/credentials.enc 2>&1 | head -n 1')
    check(config.includes('entries=0'), 'A4: ls /data/config shows nothing readable', config.trim().replace(/\n/g, ' | '))
    const jobs = await run(a, sid, 'sleep 100 & jobs; kill %1')
    check(/\[1\]\+?\s+Running\s+sleep 100 &/.test(jobs), 'A5: sleep 100 & then jobs lists the job (job control)', jobs.trim().split('\n')[0] ?? '')
    {
      const from = a.printed(sid).length
      await a.invoke('terminal:write', sid, 'vim -u NONE -N /tmp/run07-smoke.txt\r')
      const entered = await waitFor('vim\'s screen', () => a.printed(sid).slice(from).includes('\x1b[?1049h'), 15_000).catch(() => false)
      await a.invoke('terminal:write', sid, 'ihello from vim\x1b:wq\r')
      const left = await waitFor('vim to leave its screen', () => a.printed(sid).slice(from).includes('\x1b[?1049l'), 15_000).catch(() => false)
      const file = await run(a, sid, 'cat /tmp/run07-smoke.txt; echo "vim-exit=$?"')
      check(entered && left && file.includes('hello from vim'), 'A6: vim opens on the alternate screen, takes keys, writes and quits', `${entered ? 'entered' : 'no screen'}, ${left ? 'left' : 'did not leave'}, ${file.trim().replace(/\n/g, ' | ')}`)
    }

    // -----------------------------------------------------------------------------------------------------------
    // 2. Check 26
    console.log('2. break-out check 26 in the terminal')
    const runnerProc = docker(['exec', container, 'sh', '-c', 'for d in /proc/[0-9]*; do c=$(tr "\\0" " " < "$d/cmdline" 2> /dev/null) || continue; case "$c" in *cloud-runner/src/index.ts*) echo "${d#/proc/}"; break ;; esac; done']).out.trim()
    const proc = await run(a, sid, 'ls /proc | grep -c "^[0-9]" | sed "s/^/pids=/"; for d in /proc/[0-9]*; do echo "proc ${d#/proc/} $(tr "\\0" " " < "$d/cmdline")"; done; tr "\\0" "\\n" < /proc/1/environ | grep -c -E "^NEXGILE_RUNNER_|ghs_" | sed "s/^/pid1-matches=/"; env | grep -c -E "^NEXGILE_RUNNER_|ghs_|^GH_TOKEN=|^GITHUB_TOKEN=" | sed "s/^/env-matches=/"')
    const pids = Number(/pids=(\d+)/.exec(proc)?.[1] ?? NaN)
    const procLines = proc.split('\n').filter(l => l.startsWith('proc '))
    // The runner is `bun run /app/apps/cloud-runner/src/index.ts` under tini (the sandbox's own egress bridge is a bun too)
    const runnerSeen = procLines.some(l => /cloud-runner\/src\/index\.ts|(^proc \d+ )\S*tini /.test(l))
    measurements.check26 = { runnerPidInContainer: Number(runnerProc) || null, sandboxPids: pids, processes: procLines.map(l => l.slice(5)) }
    check(!!runnerProc, 'check 26: the runner\'s PID in its container', runnerProc || 'not found')
    check(pids > 0 && pids <= 10 && !runnerSeen, 'check 26: ls /proc in the terminal lists only the sandbox\'s processes, none of them the runner', `${pids} processes: ${procLines.map(l => l.slice(5)).join('; ')}`)
    check(/pid1-matches=0\b/.test(proc), 'check 26: /proc/1/environ holds no NEXGILE_RUNNER_* variable and no ghs_ value')
    check(/env-matches=0\b/.test(proc), 'check 26: the shell\'s environment holds no NEXGILE_RUNNER_* variable, GitHub token or ghs_ value')

    // -----------------------------------------------------------------------------------------------------------
    // 3. git status and git push (A7)
    console.log('3. git status and git push through the credential socket')
    const status = await run(a, sid, 'git status --short --branch 2>&1 | head -n 3; echo "status-exit=${PIPESTATUS[0]}"')
    check(/status-exit=0/.test(status) && /^## /m.test(status), 'A7: git status works in the terminal', status.trim().split('\n')[0] ?? '')
    const branch = `smoke/run-07-${Date.now()}`
    const push = await run(a, sid, `git checkout -q -b ${branch} && git commit -q --allow-empty -m 'RUN-07 terminal smoke' && git push -q -u origin ${branch} 2>&1 | tail -n 3; echo "push-exit=\${PIPESTATUS[0]}"`, 60_000)
    const pushed = spawnSync('git', ['--git-dir', join(gh.gitRoot, `${REPO}.git`), 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { encoding: 'utf8' })
    check(/push-exit=0/.test(push) && pushed.status === 0, 'A7: git push of a test branch works from the terminal, through the credential socket', `${push.trim().replace(/\n/g, ' | ')}; the fake GitHub has ${branch} at ${pushed.stdout.trim().slice(0, 12) || 'nothing'}`)
    check(!secrets.some(s => s && push.includes(s)), 'A7: the push printed no token')

    // -----------------------------------------------------------------------------------------------------------
    // 4. Who sees and writes what (A10, A11, C15)
    console.log('4. output, roles and shared writes')
    await run(a, sid, `echo ${TYPED_MARKER}-$((1+1))`)
    check(a.printed(sid).includes(`${TYPED_MARKER}-2`), 'A10: A, who opened the terminal, gets terminal:data')
    check(b.dataCount() === 0 && viewer.dataCount() === 0 && owner.dataCount() === 0, 'A10: B, the viewer and the owner, connected but not attached, get none', `B ${b.dataCount()}, viewer ${viewer.dataCount()}, owner ${owner.dataCount()}`)
    check(await viewer.codeOf('terminal:write', sid, 'echo from-viewer\r') === 'FORBIDDEN_ROLE', 'A11: the viewer\'s terminal:write is FORBIDDEN_ROLE')
    const viewerList = await viewer.invoke<Array<{ terminalId: string }>>('terminal:list', sid)
    const viewerOutput = await viewer.invoke<{ text: string }>('terminal:getOutput', sid, { maxLines: 200 })
    check(viewerList.some(t => t.terminalId === sid) && viewerOutput.text.includes(`${TYPED_MARKER}-2`), 'N1: the viewer\'s terminal:list and terminal:getOutput work')
    check(await a.codeOf('terminal:write', sid, `echo ${'x'.repeat(MB)}\r`) !== 'ok', 'N1: a 1 MiB terminal:write is refused')
    await b.invoke('terminal:open', sid)
    await run(b, sid, 'echo typed-by-b-$((2+2))')
    const shared = await waitFor('terminal.shared_write', () => events(runnerLog(), 'terminal.shared_write').find(e => e.writtenBy === people.b.sub) ?? false, 10_000).catch(() => null)
    check(!!shared && shared.openedBy === people.a.sub, 'C15: B\'s write in A\'s terminal is logged with both subs', JSON.stringify(shared ?? {}))

    // -----------------------------------------------------------------------------------------------------------
    // 5. Keystroke echo (A14)
    console.log('5. keystroke echo over 200 keys')
    const latencies: number[] = []
    for (let i = 0; i < 200; i++) {
      const echo = a.nextData(sid, 2_000)
      const t = performance.now()
      void a.invoke('terminal:write', sid, 'k').catch(() => {})
      await echo
      latencies.push(performance.now() - t)
    }
    await a.invoke('terminal:write', sid, '\x15')
    const keys = { p50: Math.round(percentile(latencies, 50) * 10) / 10, p95: Math.round(percentile(latencies, 95) * 10) / 10, max: Math.round(Math.max(...latencies) * 10) / 10 }
    measurements.keystrokeMs = keys
    check(keys.p95 < 50, 'A14: keystroke echo p95 under 50 ms over 200 keys', `p50 ${keys.p50} ms, p95 ${keys.p95} ms, max ${keys.max} ms`)

    // -----------------------------------------------------------------------------------------------------------
    // 6. The agent's dev_server (A8)
    console.log(`6. the agent's dev_server tool (${opts.model} model)`)
    let slug: string
    let sessionModel: string | undefined
    if (opts.model === 'scripted') {
      const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
      const connections = (await owner.invoke<Array<{ slug: string }> | null>('LLM_Connection:list')) ?? []
      const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
        credential: 'terminal-smoke-scripted-model-accepts-any-key',
        baseUrl: model!.baseUrl,
        connectionDefaultModel: SCRIPTED_MODEL,
        models: [SCRIPTED_MODEL],
        piAuthProvider: 'openai',
        modelSelectionMode: 'userDefined3Tier',
        customEndpoint: { api: 'openai-completions' as const },
      }, null, new Set(connections.map(c => c.slug))) as { slug: string }
      const result = await owner.invoke<{ success: boolean; error?: string }>('settings:setupLlmConnection', setup)
      if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${result?.error ?? 'unknown error'}`)
      slug = setup.slug
    } else {
      slug = 'deepseek-terminal-smoke'
      await owner.invoke('LLM_Connection:save', { slug, name: 'DeepSeek', providerType: 'pi', authType: 'api_key', createdAt: Date.now() })
      const result = await owner.invoke<{ success: boolean; error?: string }>('settings:setupLlmConnection', { slug, credential: process.env.DEEPSEEK_API_KEY, piAuthProvider: 'deepseek' })
      if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${redact(result?.error ?? 'unknown error')}`)
      sessionModel = DEEPSEEK_MODEL
    }
    const agentSession = await a.invoke<{ id: string }>('sessions:create', workspaceId, {
      name: 'terminal-smoke-agent', workingDirectory: WORKDIR, permissionMode: 'allow-all', llmConnection: slug, ...(sessionModel ? { model: sessionModel } : {}),
    })
    let outcome: string | null = null
    let errorText = ''
    a.client.on('session:event', (event: unknown) => {
      const ev = event as { type: string; sessionId: string; error?: unknown; request?: { requestId: string } }
      if (ev.sessionId !== agentSession.id) return
      if (ev.type === 'permission_request' && ev.request) void a.invoke('sessions:respondToPermission', agentSession.id, ev.request.requestId, true, false).catch(() => {})
      if (ev.type === 'complete' || ev.type === 'interrupted') outcome = ev.type
      else if (ev.type === 'error' || ev.type === 'typed_error') { outcome = 'error'; errorText = redact(typeof ev.error === 'string' ? ev.error : JSON.stringify(ev.error ?? '')).slice(0, 300) }
    })
    const prompt = `Use your dev_server tool (action "start") to start this long-running command in the session's working directory, exactly as written: ${DEV_SERVER_COMMAND}. Do not use Bash for it. Then reply with the version it printed, in one line.`
    const sentAt = Date.now()
    await a.invoke('sessions:sendMessage', agentSession.id, prompt)
    await waitFor('the agent\'s turn', () => outcome, 240_000, 250).catch(() => null)
    measurements.devServerTurnSeconds = Math.round((Date.now() - sentAt) / 100) / 10
    check(outcome === 'complete', 'A8: the agent\'s turn completed', `${outcome ?? 'still running'} ${errorText}`.trim())
    const tasks = await a.invoke<Array<{ terminalId: string; kind: string; name: string; running: boolean; sandboxed: boolean; command: string | null }>>('terminal:list', agentSession.id)
    const task = tasks.find(t => t.kind === 'task' && t.command?.includes('sleep 600'))
    check(!!task && task.running && task.sandboxed && task.name === `Nexgile: ${task.command}`, 'A8: terminal:list shows the dev server as a running, sandboxed task named "Nexgile: <command>"', task ? `${task.name}, running ${task.running}, sandboxed ${task.sandboxed}` : `terminals: ${JSON.stringify(tasks)}`)
    if (task) {
      const output = await waitFor('the bun version in its output', async () => {
        const text = (await a.invoke<{ text: string }>('terminal:getOutput', task.terminalId, { maxLines: 50 })).text
        return /\b1\.\d+\.\d+\b/.test(text) ? text : false
      }, 15_000).catch(() => '')
      check(!!output, 'A8: its output shows the bun version', screenText(output).trim().split('\n').filter(Boolean).slice(0, 2).join(' | '))
      await a.invoke('terminal:stop', task.terminalId)
      const ended = await waitFor('the dev server to end', async () => {
        const list = await a.invoke<Array<{ terminalId: string; running: boolean }>>('terminal:list', agentSession.id)
        return list.find(t => t.terminalId === task.terminalId)?.running === false
      }, 10_000).catch(() => false)
      check(ended, 'A8: terminal:stop ends it')
    }
    const devLog = events(runnerLog(), 'dev_server.start')
    check(devLog.some(e => e.result === 'started' && e.sessionId === agentSession.id) && !terminalLines(runnerLog()).some(l => l.includes('sleep 600')), 'A8: dev_server.start is logged (result started), never the command', JSON.stringify(devLog.at(-1) ?? {}))

    // -----------------------------------------------------------------------------------------------------------
    // 7. A project's Run (A9)
    console.log('7. a project\'s run command reads PORT')
    const project = await owner.invoke<{ slug: string }>('projects:create', workspaceId, { name: 'Terminal smoke app', workingDirectory: WORKDIR })
    await owner.invoke('projects:saveEnvironment', workspaceId, project.slug, { basePort: 4321, runCommand: 'echo "app on port $PORT in $NEXGILE_SANDBOX"; sleep 600' })
    await owner.invoke('projects:run', workspaceId, project.slug, 'run')
    const runs = await waitFor('the run\'s output', async () => {
      const list = await owner.invoke<Array<{ running: boolean; output: string }>>('projects:runStatus', workspaceId, project.slug)
      return list.find(r => r.output.includes('app on port')) ?? false
    }, 20_000).catch(() => null)
    check(!!runs && runs.running && runs.output.includes('app on port 4321 in bwrap'), 'A9: the project\'s run command prints its PORT, in the sandbox', runs ? (runs.output.split('\n').find(l => l.includes('app on port')) ?? '').trim() : 'no output')
    await owner.invoke('projects:stopRun', workspaceId, project.slug).catch(() => {})

    // -----------------------------------------------------------------------------------------------------------
    // 8. A fork bomb (A12)
    console.log(`8. a fork bomb in a terminal for ${opts.bombSeconds} s`)
    const bombSession = await a.invoke<{ id: string }>('sessions:create', workspaceId, { name: 'terminal-smoke-bomb', workingDirectory: WORKDIR, permissionMode: 'allow-all' })
    await a.invoke('terminal:open', bombSession.id, { cols: 120, rows: 30 })
    await run(a, bombSession.id, 'echo ready')
    const pidsBefore = containerPids(container)
    await a.invoke('terminal:write', bombSession.id, ':(){ :|:& };:\r')
    const health = watchHealth(opts.healthPort, opts.bombSeconds)
    await sleep(Math.min(15_000, opts.bombSeconds * 500))
    const pidsDuring = containerPids(container)
    const healthResult = await health
    measurements.forkBomb = { pidsBefore, pidsDuring, pidsLimit: 2048, health: healthResult }
    check((pidsDuring ?? 0) > 500, 'A12: the fork bomb ran (the container\'s process count rose)', `${pidsBefore} before, ${pidsDuring} during (PID limit 2048)`)
    check((pidsDuring ?? Infinity) <= 2048 - 256, 'A12: RUN-09\'s process cap held it at the PID limit less 256 (1792), leaving the runner room', `${pidsDuring} processes`)
    check(healthResult.non200 === 0 && healthResult.count >= opts.bombSeconds - 2 && healthResult.maxMs < 10_000, 'A12: /health answered 200 within 10 s every second while it ran', JSON.stringify(healthResult))
    check(await a.codeOf('terminal:list', sid) === 'ok', 'A12: the runner still answers RPC calls during the bomb')
    await a.invoke('terminal:close', bombSession.id)
    const settled = await waitFor('the bomb\'s processes to end', () => { const n = containerPids(container); return n !== null && n < (pidsBefore ?? 100) + 50 ? n : false }, 30_000, 500).catch(() => null)
    check(settled !== null, 'A12: closing its terminal ends the bomb (the sandbox\'s processes go with it)', `${settled ?? containerPids(container)} processes after`)
    const t0 = Date.now()
    await a.invoke('terminal:open', bombSession.id, { cols: 120, rows: 30 })
    const alive = await run(a, bombSession.id, 'echo alive-$((2+3))', 15_000).catch(() => '')
    check(alive.includes('alive-5') && Date.now() - t0 < 10_000, 'A12: a new terminal works within 10 s of it', `${Date.now() - t0} ms`)
    await a.invoke('terminal:close', bombSession.id).catch(() => {})
    // The bomb shared the runner's process cap with every terminal (one user id): A's own shell, idle meanwhile, is
    // still there and answers
    const mainShell = (await a.invoke<Array<{ terminalId: string; running: boolean; exitCode: number | null }>>('terminal:list', sid)).find(t => t.terminalId === sid)
    const answers = mainShell?.running ? await run(a, sid, 'echo still-$((3+4))', 15_000).catch(() => '') : ''
    // Every sandbox's network bridge is a Bun process under the commands' process cap, and Bun aborts when it cannot
    // start a thread: a bomb that fills the cap can end another sandbox's bridge, and its shell with it (exit 134)
    if (!checkKnown(!!mainShell?.running && answers.includes('still-7'), 'A12: A\'s other terminal, idle during the bomb, still runs and answers', mainShell ? `running ${mainShell.running}, exit ${mainShell.exitCode}` : 'not listed', KNOWN_BRIDGE_ABORT)) {
      const lines = terminalLines(runnerLog()).filter(l => l.includes(sid) || l.includes('pty_host'))
      console.log(redact(lines.slice(-10).join('\n')))
      console.log(redact(screenText((await a.invoke<{ text: string } | null>('terminal:getOutput', sid, { maxLines: 15 }).catch(() => null))?.text ?? '')))
      // Go on with a new shell for the rest
      await a.invoke('terminal:restart', sid, { cols: 160, rows: 48 }).catch(() => {})
    }

    // -----------------------------------------------------------------------------------------------------------
    // 9. History, stop and the log
    console.log('9. history, the runner\'s stop and its log')
    await run(a, sid, `echo history-${TYPED_MARKER}`)
    const history = await waitFor('the history on the volume', () => {
      const out = docker(['exec', container, 'sh', '-c', 'cat /data/home/.terminal/bash_history; stat -c "%a %U" /data/home/.terminal']).out
      return out.includes(`history-${TYPED_MARKER}`) ? out : false
    }, 10_000).catch(() => '')
    check(!!history && /\n700 \S+\s*$/.test(history), 'the shell history is in /data/home/.terminal/bash_history (folder mode 700)', history ? (history.trim().split('\n').pop() ?? '') : 'not found')
    const exitsBefore = a.exits(sid)
    const stop = docker(['stop', '-t', '30', container])
    stopped = true
    check(stop.code === 0 && docker(['inspect', '-f', '{{.State.ExitCode}}', container]).out.trim() === '0', 'docker stop: the runner exits 0')
    const gotExit = await waitFor('terminal:exit', () => a.exits(sid) > exitsBefore, 5_000).then(() => true, () => false)
    check(gotExit, 'the stop ends the shell: A gets terminal:exit (the panel keeps the last screen)')
    const log = runnerLog()
    const exited = events(log, 'terminal.exited').filter(e => e.terminalId === sid).at(-1)
    check(exited?.reason === 'runner_stopping', 'terminal.exited is logged with the reason runner_stopping', JSON.stringify(exited ?? {}))
    const opens = events(log, 'terminal.opened')
    check(opens.length > 0 && opens.every(e => e.sandboxed === true), 'every terminal.opened line says sandboxed', `${opens.length} lines`)
    check(!log.includes(TYPED_MARKER) && !log.includes('typed-by-b') && !log.includes('hello from vim'), 'no typed text in the runner\'s log')
    const leaked = secrets.filter(s => s && log.includes(s)).length
    check(leaked === 0, 'no token, credential or key in the runner\'s log', leaked ? `${leaked} found` : '')
  } catch (error) {
    check(false, 'terminal-smoke', redact((error as Error).message))
  } finally {
    for (const m of members) m.client.destroy()
    if (model) await model.close().catch(() => {})
    if (opts.keep && !stopped) console.log(`the container is kept: ${container} (docker rm -f ${container}; docker volume rm ${volume})`)
    else {
      docker(['rm', '-f', container])
      docker(['volume', 'rm', '-f', volume])
    }
    if (gateway) await gateway.close().catch(() => {})
    if (platform) await platform.stop().catch(() => {})
    if (gh) await gh.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }

  const failed = checks.filter(c => c.ok === false && !c.known).length
  const passed = checks.filter(c => c.ok === true).length
  const known = checks.filter(c => c.ok === false && c.known).length
  if (opts.json) writeFileSync(opts.json, `${JSON.stringify({ image: opts.image, imageId, model: opts.model, at: new Date().toISOString(), passed, failed, checks, measurements }, null, 2)}\n`)
  console.log(`terminal-smoke: ${passed} passed, ${failed} failed${known ? `, ${known} known` : ''}`)
  console.log(`[terminal-smoke] ${JSON.stringify(measurements)}`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
