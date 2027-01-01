#!/usr/bin/env bun
/**
 * RUN-18's end-to-end check of the browser features on the runner image (issue #495, "How to evaluate"):
 *
 *   bun run runner:image && bun run infra/runner/browser-features-smoke.ts
 *   bun run infra/runner/browser-features-smoke.ts --model deepseek --evidence <folder>   # DEEPSEEK_API_KEY set
 *
 * It starts, on this host: OPS-01's fake GitHub, whose `acme-dev/hello-world` gets a `.nexgile/browser.json` with a
 * `staging` and a `production` environment (RUN-03 clones it at start); RUN-01's fake platform (an owner, an editor
 * and a viewer); a fixture gateway as the runner's `HTTPS_PROXY` (RUN-09's stands there) that serves three fixture
 * sites, `staging.run18.test`, `app.run18.test` (production) and `other.run18.test`, each with a sign-in form, a
 * cookie session and a careless home page that shows the password it was sent, and on staging a form that creates a
 * task; RUN-09's scripted model. The image runs with RUN-09's security profile on the host network.
 *
 * Then, over the runner's WebSocket RPC (RUN-10's guard):
 * 1. Settings > Browser: the viewer's `SET_SECRET` is FORBIDDEN_ROLE (A1); 4 KiB + 1 byte and a key with a slash are
 *    refused (A3d); the editor saves `staging-admin`; the editor's approval of the project file is FORBIDDEN_ROLE and
 *    the owner's, once the checkout is trusted (RUN-05), sends `browser_project_file.approved` with the hash and no
 *    file content (A3c).
 * 2. The agent signs in to staging with the test account by name (`STAGING_ADMIN_EMAIL`, `secret:staging-admin`)
 *    while tracing and recording a GIF of creating a task, then a WebM (A2a, A5); a watcher's state pushes never
 *    hold the value (A2b); the editor saves the sign-in from the sign-in bar.
 * 3. A second chat's new browser opens staging signed in (A4a); typing the account on the other site and on
 *    production is refused and the pages' input logs stay empty (A3a).
 * 4. The editor records a workflow on their own browser (click, type, submit), saves it as a journey test in a
 *    third chat's folder; the agent's `run_journeys` passes it in the runner, in the chat's sandbox: a second
 *    journey checks that it sees neither the runner's variables nor its credential files (A7). A viewer cannot
 *    record (C22).
 * 5. With `--model deepseek`: the issue's manual check, asked in plain words ("sign in to staging with the admin
 *    test account, record a GIF of creating a task, and show me the recording").
 * 6. The files: the GIF and WebM are whole files, the trace's `index.html`, `steps.json` and `trace.har` are there
 *    and every text file of the bundle is free of the value (A2b, A6).
 * 7. The secret scan: the value in no line of the runner's log, no request the model was sent (the transcript), no
 *    event the platform got, no state push, and in no file of the volume (`credentials.enc` holds it encrypted)
 *    (A2b, A2c).
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL. `--json <file>` writes the checks and the measurements;
 * `--evidence <folder>` keeps the GIF, the WebM, the trace bundle and the scan's output there. Tokens and keys are
 * never printed: the model key goes to the runner over RPC only. The test account's value is made up here.
 *
 * Options: --model scripted|deepseek, --json <file>, --evidence <folder>, --keep, --rpc-port 9130, --health-port 9131.
 * Environment: RUNNER_IMAGE, BROWSER_FEATURES_SMOKE_EXTRA_CA (a PEM bundle of a TLS-inspecting proxy between this host
 * and the model's API, for test hosts only), DEEPSEEK_API_KEY (with --model deepseek).
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BrowserInstanceInfo, BrowserPanelInput } from '@nexgile/shared/protocol'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { startFakeGitHub, type FakeGitHub } from '../dev/fake-github/server.ts'
import { bareRepoPath } from '../dev/fake-github/repos.ts'
import { startFixtureGateway, type FixtureRequest, type FixtureRoute } from './browser-live-smoke.ts'
import { BROWSER_GUIDE, BROWSER_TOOL } from './breakout/scripted-model.ts'

const ROOT = resolve(import.meta.dir, '../..')
const REPO = 'acme-dev/hello-world'
const WORKDIR = `/data/workspace/${REPO}`
const GITHUB_HOST = 'github.test'
const STAGING_HOST = 'staging.run18.test'
const PRODUCTION_HOST = 'app.run18.test'
const OTHER_HOST = 'other.run18.test'
const STAGING = `http://${STAGING_HOST}`
const SCRIPTED_MODEL = 'browser-features-smoke-model'
const DEEPSEEK_MODEL = 'deepseek-chat'
/** The test account's value: made up for this run, never a real account's. */
const VALUE = `Run18-Smoke-${randomUUID().slice(0, 8)}-Pass`
const EMAIL = 'admin@run18.test'
const MB = 1024 * 1024
const PROJECT_FILE = `${JSON.stringify({
  environments: {
    staging: { kind: 'staging', url: STAGING, accounts: { admin: { email: EMAIL, password: 'secret:staging-admin' } } },
    production: { kind: 'production', url: `http://${PRODUCTION_HOST}`, accounts: { admin: { email: EMAIL, password: 'secret:prod-admin' } } },
  },
}, null, 2)}\n`
/**
 * A journey the agent could write: it passes only where it sees none of the runner's own files or variables. The
 * sandbox hides a folder behind an empty tmpfs (the config folder: its files are gone) and a single file by binding
 * /dev/null over it (the runner's credential file outside /run/nexgile: there, but empty).
 */
const SANDBOX_JOURNEY = `import { test, expect } from '@playwright/test'
import { existsSync, readFileSync } from 'node:fs'

const readable = (path: string) => { try { return readFileSync(path, 'utf8') } catch { return '' } }

test('runs in the chat\\'s sandbox', async ({ page }) => {
  expect(Object.keys(process.env).filter(name => name.startsWith('NEXGILE_RUNNER_'))).toEqual([])
  expect(readable('/run/nexgile-cred/runner-credential')).toBe('')
  expect(existsSync('/data/config/credentials.enc')).toBe(false)
  await page.goto('/tasks')
  await expect(page.getByRole('heading', { name: 'Tasks' })).toBeVisible()
})
`

// ---------------------------------------------------------------------------------------------------------------
// The fixture sites

interface Sites {
  route: FixtureRoute
  /** Each site's sign-in posts, as `<site> <email>` (the password is never kept). */
  posted: string[]
  tasks: string[]
}

function fixtureSites(): Sites {
  const sessions = new Set<string>()
  const posted: string[] = []
  const tasks: string[] = []
  let lastPassword = ''
  const html = (body: string, status = 200, headers: Record<string, string | string[]> = {}) =>
    ({ status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers }, body })
  const form = (body: string) => new URLSearchParams(body)
  const route: FixtureRoute = (req: FixtureRequest): ReturnType<FixtureRoute> => {
    const site = req.host === STAGING_HOST ? 'staging' : req.host === PRODUCTION_HOST ? 'production' : req.host === OTHER_HOST ? 'other' : null
    if (!site) return undefined
    const sid = /(?:^|;\s*)sid=([^;]+)/.exec(String(req.headers.cookie ?? ''))?.[1]
    if (site === 'staging' && req.path === '/tasks/new') {
      return html(`<!doctype html><title>New task</title>
        <form method="post" action="/tasks" style="margin: 40px">
          <label>Title <input id="title" name="title" style="width: 300px; height: 30px"></label>
          <button id="create" type="submit" style="width: 160px; height: 40px">Create task</button>
        </form>`)
    }
    if (site === 'staging' && req.path === '/tasks' && req.method === 'POST') {
      tasks.push(form(req.body).get('title') ?? '')
      return { status: 303, headers: { location: '/tasks' } }
    }
    if (site === 'staging' && req.path === '/tasks') {
      return html(`<!doctype html><title>Tasks</title><h1>Tasks</h1><ul>${tasks.map(task => `<li>${task.replace(/[<&]/g, '')}</li>`).join('')}</ul>`)
    }
    if (req.path === '/login' && req.method === 'POST') {
      const fields = form(req.body)
      posted.push(`${site} ${fields.get('email') ?? ''}`)
      lastPassword = fields.get('password') ?? ''
      if (site !== 'staging' || fields.get('email') !== EMAIL || lastPassword !== VALUE) return html('<title>Wrong</title><p>Wrong email or password</p>', 401)
      const token = randomUUID()
      sessions.add(token)
      return { status: 303, headers: { location: '/home', 'set-cookie': `sid=${token}; Path=/; HttpOnly; SameSite=Lax` } }
    }
    if (req.path === '/login') {
      return html(`<!doctype html><title>Sign in (${site})</title>
        <form id="f" method="post" action="/login" style="margin: 40px">
          <label>Email <input id="email" name="email" type="email"></label>
          <label>Password <input id="password" name="password" type="password"></label>
          <button id="go" type="submit">Sign in</button>
        </form>
        <script>
          window.inputLog = []
          for (const el of document.querySelectorAll('input')) el.addEventListener('input', () => window.inputLog.push(el.name + '=' + el.value))
          document.getElementById('f').addEventListener('submit', () => console.log('signing in with ' + document.getElementById('password').value))
        </script>`)
    }
    if (req.path === '/home') {
      if (!sid || !sessions.has(sid)) return { status: 302, headers: { location: '/login' } }
      // A careless app that shows what it was sent, even in its title
      return html(`<!doctype html><title>Home (${lastPassword || 'restored'})</title>
        <p id="who">Signed in as ${EMAIL}</p><p id="echo">Last password: ${lastPassword}</p>
        <script>window.prefs = localStorage.getItem('prefs'); if (!window.prefs) localStorage.setItem('prefs', 'dark')</script>`)
    }
    return { status: 404, headers: { 'content-type': 'text/plain' }, body: 'not found' }
  }
  return { route, posted, tasks }
}

// ---------------------------------------------------------------------------------------------------------------
// Checks and helpers

interface Check { ok: boolean; what: string; detail?: string }
const checks: Check[] = []
function check(ok: boolean, what: string, detail = ''): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`)
  return ok
}

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms))

async function waitFor<T>(what: string, probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, ms = 15_000, every = 100): Promise<T> {
  const until = Date.now() + ms
  for (;;) {
    const value = await probe()
    if (value) return value
    if (Date.now() > until) throw new Error(`timed out after ${ms / 1000} s waiting for ${what}`)
    await sleep(every)
  }
}

/** The ref of a snapshot line `@eN [role] "name"`, or ''. */
export function refIn(snapshot: string, role: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(@e\\d+) \\[${role}\\] "${escaped}"`).exec(snapshot)?.[1] ?? ''
}

/** What `browser_tool evaluate` answered: the line after its "Evaluate result type" line. */
function evaluated(text: string): string {
  const lines = text.split('\n')
  const at = lines.findIndex(l => l.startsWith('Evaluate result type:'))
  return at >= 0 ? (lines[at + 1] ?? '').trim() : ''
}

/** How long a GIF plays: the sum of its frames' delays. */
function gifSeconds(bytes: Buffer): number {
  let hundredths = 0
  for (let at = bytes.indexOf(Buffer.from([0x21, 0xf9, 0x04])); at >= 0; at = bytes.indexOf(Buffer.from([0x21, 0xf9, 0x04]), at + 8)) {
    hundredths += bytes[at + 4]! | (bytes[at + 5]! << 8)
  }
  return hundredths / 100
}

/** How long a WebM plays and how many frames decode, by ffprobe; null without one. */
function webmSeconds(file: string): { seconds: number; frames: number } | null {
  const packets = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  if (packets.error || packets.status !== 0) return null
  const lines = packets.stdout.trim().split('\n').filter(Boolean)
  const last = lines.at(-1)?.split(',') ?? []
  const decoded = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file], { encoding: 'utf8' })
  return { seconds: Number(last[0] ?? 0) + (Number(last[1]) || 0), frames: Number(decoded.stdout.trim()) || 0 }
}

/** The path a `stop-video` / `stop-tracing` result names. */
export function savedPath(text: string, kind: 'Recording' | 'Trace'): string {
  return new RegExp(`^${kind} saved: (\\S+)`, 'm').exec(text)?.[1] ?? ''
}

/** The runner's log lines of one event: each line's `fields`. */
function events(log: string, event: string): Array<Record<string, unknown>> {
  return log.split('\n').filter(l => l.includes(`"event":"${event}"`)).flatMap((line) => {
    try {
      return [(JSON.parse(line.slice(line.indexOf('{'))) as { fields?: Record<string, unknown> }).fields ?? {}]
    } catch {
      return []
    }
  })
}

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'safe.directory=*', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' })
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.trim()
}

/** Commits `files` on the fake GitHub's `main` of `REPO`. */
function pushToFake(gh: FakeGitHub, files: Record<string, string>): void {
  const work = mkdtempSync(join(tmpdir(), 'run18-smoke-push-'))
  try {
    git(work, 'clone', '-q', bareRepoPath(gh.gitRoot, REPO), 'repo')
    const repo = join(work, 'repo')
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true })
      writeFileSync(join(repo, path), content)
    }
    git(repo, 'add', '-A')
    git(repo, 'commit', '-q', '-m', 'RUN-18 smoke: browser project file')
    git(repo, 'push', '-q', 'origin', 'HEAD:main')
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** Every file under `dir` whose bytes hold `needle`, and how many files were read. */
function filesHolding(dir: string, needle: string): { found: string[]; read: number } {
  const found: string[] = []
  let read = 0
  const bytes = Buffer.from(needle)
  const walk = (path: string) => {
    // A link is read where it leads, if that is inside the folder: the walk reaches it there
    const stat = lstatSync(path)
    if (stat.isDirectory()) for (const name of readdirSync(path)) walk(join(path, name))
    else if (stat.isFile()) {
      read += 1
      if (readFileSync(path).includes(bytes)) found.push(path)
    }
  }
  if (existsSync(dir)) walk(dir)
  return { found, read }
}

// ---------------------------------------------------------------------------------------------------------------
// The container

interface Options {
  model: 'scripted' | 'deepseek'
  image: string
  json?: string
  evidence?: string
  keep: boolean
  rpcPort: number
  healthPort: number
  extraCa?: string
}

function parseOptions(argv: string[]): Options {
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const model = (get('--model') ?? 'scripted') as Options['model']
  if (model !== 'scripted' && model !== 'deepseek') {
    console.error('browser-features-smoke: --model is scripted or deepseek')
    process.exit(2)
  }
  const port = (name: string, fallback: number) => {
    const value = Number(get(name) ?? fallback)
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      console.error(`browser-features-smoke: ${name} must be a port`)
      process.exit(2)
    }
    return value
  }
  return {
    model,
    image: process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev',
    ...(get('--json') ? { json: resolve(get('--json')!) } : {}),
    ...(get('--evidence') ? { evidence: resolve(get('--evidence')!) } : {}),
    keep: argv.includes('--keep'),
    rpcPort: port('--rpc-port', 9130),
    healthPort: port('--health-port', 9131),
    ...(process.env.BROWSER_FEATURES_SMOKE_EXTRA_CA ? { extraCa: resolve(process.env.BROWSER_FEATURES_SMOKE_EXTRA_CA) } : {}),
  }
}

function docker(args: string[], input?: string | Buffer, env?: Record<string, string>): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * MB, ...(input !== undefined ? { input } : {}), ...(env ? { env: { ...process.env, ...env } } : {}) })
  return { code: result.status ?? 1, out: result.stdout ?? '', err: result.stderr ?? '' }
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

type RpcConn = CliRpcClient
type Stored = { role: string; toolName?: string; toolInput?: Record<string, unknown>; toolResult?: string; content?: string }

async function codeOf(conn: RpcConn, channel: string, ...args: unknown[]): Promise<string> {
  try {
    await conn.invoke(channel, ...args)
    return 'ok'
  } catch (error) {
    return (error as { code?: string }).code ?? `error: ${(error as Error).message}`
  }
}

async function errorOf(conn: RpcConn, channel: string, ...args: unknown[]): Promise<string> {
  try {
    await conn.invoke(channel, ...args)
    return ''
  } catch (error) {
    return (error as Error).message
  }
}

// ---------------------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const opts = parseOptions(process.argv.slice(2))
  if (opts.model === 'deepseek' && !process.env.DEEPSEEK_API_KEY) {
    console.error('browser-features-smoke: --model deepseek needs DEEPSEEK_API_KEY in the environment')
    return 2
  }
  if (docker(['image', 'inspect', opts.image]).code !== 0) {
    console.log(`FAIL image ${opts.image} is not in the local image store (build it with bun run runner:image)`)
    return 1
  }
  const imageId = docker(['image', 'inspect', '-f', '{{.Id}}', opts.image]).out.trim()
  console.log(`testing ${opts.image} (${imageId.slice(0, 19)})${opts.model === 'deepseek' ? ', and the manual check with DeepSeek' : ''}`)
  if (opts.evidence) mkdirSync(opts.evidence, { recursive: true })

  const work = mkdtempSync(join(tmpdir(), 'browser-features-smoke-'))
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  const container = `nexgile-browser-features-smoke-${process.pid}`
  const volume = `${container}-data`
  const secrets: string[] = []
  const conns: RpcConn[] = []
  let gh: FakeGitHub | null = null
  let platform: FakePlatform | null = null
  let gateway: Awaited<ReturnType<typeof startFixtureGateway>> | null = null
  let model: ScriptedLlmServer | null = null
  const measurements: Record<string, unknown> = {}
  const sites = fixtureSites()
  /** Every text the model was sent and every state push a watcher got: the scan reads them at the end. */
  const watched: string[] = []
  const servedModels: ScriptedLlmServer[] = []

  const redact = (text: string) => [...secrets, VALUE].reduce((out, secret) => (secret ? out.split(secret).join('[redacted]') : out), text)
  const runnerLog = () => {
    const logs = docker(['logs', container])
    return `${logs.out}\n${logs.err}`.replace(/\u0000/g, '')
  }
  const inContainer = (command: string, input?: string | Buffer) => docker(['exec', ...(input !== undefined ? ['-i'] : []), '--user', '10001:10001', container, 'sh', '-c', command], input)

  try {
    // The fake GitHub with the project file, the fake platform, the gateway
    gh = await startFakeGitHub({ port: 0 })
    pushToFake(gh, { '.nexgile/browser.json': PROJECT_FILE })
    const webUrl = `http://${GITHUB_HOST}:${gh.port}`
    platform = await startFakePlatform({
      heartbeatSeconds: 5,
      onBootstrapReissued: (token: string) => {
        secrets.push(token)
        writeFileSync(credFile, `${token}\n`, { mode: 0o644 })
        chmodSync(credFile, 0o644)
      },
      github: {
        apiUrl: gh.apiUrl, webUrl, appId: gh.appId, appSlug: gh.appSlug, privateKeyPem: gh.privateKeyPem,
        installationId: 1001, repositories: [REPO], mountRoot: '/data/workspace', onToken: token => { secrets.push(token) },
      },
    })
    secrets.push(platform.bootstrapToken)
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    const hostProxy = process.env.HTTPS_PROXY || process.env.https_proxy
    gateway = await startFixtureGateway(opts.model === 'deepseek' ? ['api.deepseek.com'] : [], hostProxy ? new URL(hostProxy) : null, {}, sites.route)
    if (process.env.DEEPSEEK_API_KEY) secrets.push(process.env.DEEPSEEK_API_KEY)

    // The scripted model's port, fixed now (RUN-11 accepts a local http: address only when listed)
    const probe = await startScriptedLlmServer({ model: SCRIPTED_MODEL, script: [], finalReply: 'Done.', host: '127.0.0.1', port: 0 })
    const scriptedBaseUrl = probe.baseUrl
    await probe.close()
    const modelPort = Number(new URL(scriptedBaseUrl).port)
    let loaded = 0
    const load = async (script: ScriptedToolCall[], finalReply = 'Done.'): Promise<ScriptedLlmServer> => {
      if (model) await model.close().catch(() => {})
      loaded += 1
      model = await startScriptedLlmServer({ model: SCRIPTED_MODEL, script, finalReply, host: '127.0.0.1', port: modelPort, callIdPrefix: `features${loaded}` })
      servedModels.push(model)
      return model
    }
    await load([])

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
      // RUN-09's gateway stands here: the browser's pages, the sandboxes' allowed requests and the model's go through it
      HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`,
      NO_PROXY: `127.0.0.1,localhost,${GITHUB_HOST}`,
      // The workspace's allow-list: the fake GitHub and the fixture sites (the journeys' browser is a command's)
      NEXGILE_EGRESS_ALLOWED_DOMAINS: [GITHUB_HOST, STAGING_HOST, PRODUCTION_HOST, OTHER_HOST].join(','),
      NEXGILE_DEV_ENDPOINT_HOSTS: new URL(scriptedBaseUrl).host,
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
    const clone = await waitFor('the clone', () => events(runnerLog(), 'github.checkout').find(e => e.action === 'clone') ?? false, 60_000, 500).catch(() => null)
    check(clone?.result === 'ok', `the runner cloned ${REPO} (with .nexgile/browser.json) into ${WORKDIR}`, clone ? String(clone.result) : 'no github.checkout line')

    // The members
    const people = {
      owner: { sub: randomUUID(), role: 'owner', name: 'Olivia Owner' },
      editor: { sub: randomUUID(), role: 'editor', name: 'Member A' },
      viewer: { sub: randomUUID(), role: 'viewer', name: 'Vic Viewer' },
    } as const
    let workspaceId = ''
    const connect = async (spec: { sub: string; role: string; name: string }): Promise<RpcConn> => {
      const token = await platform!.mintClientToken({ sub: spec.sub, role: spec.role as 'owner', name: spec.name })
      const client = new CliRpcClient(`ws://127.0.0.1:${opts.rpcPort}`, { token, requestTimeout: 180_000, connectTimeout: 15_000 })
      await client.connect()
      if (workspaceId) await client.invoke('window:switchWorkspace', workspaceId)
      conns.push(client)
      return client
    }
    const owner = await connect(people.owner)
    workspaceId = ((await owner.invoke('workspaces:get')) as Array<{ id: string }>)[0]!.id
    await owner.invoke('window:switchWorkspace', workspaceId)
    const editor = await connect(people.editor)
    const viewer = await connect(people.viewer)

    // The model connections
    const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
    const connections = ((await owner.invoke('LLM_Connection:list')) as Array<{ slug: string }> | null) ?? []
    const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
      credential: 'browser-features-smoke-scripted-model-accepts-any-key',
      baseUrl: scriptedBaseUrl,
      connectionDefaultModel: SCRIPTED_MODEL,
      models: [SCRIPTED_MODEL],
      piAuthProvider: 'openai',
      modelSelectionMode: 'userDefined3Tier',
      customEndpoint: { api: 'openai-completions' as const },
    } as Parameters<typeof apiSetupMethodToConnectionSetup>[1], null, new Set(connections.map(c => c.slug))) as { slug: string }
    const setupResult = (await owner.invoke('settings:setupLlmConnection', setup)) as { success: boolean; error?: string }
    if (!setupResult?.success) throw new Error(`settings:setupLlmConnection failed: ${setupResult?.error ?? 'unknown error'}`)
    const slug = setup.slug
    await owner.invoke('LLM_Connection:setDefault', slug)

    // Turns
    const outcomes = new Map<string, { outcome: string | null; error: string }>()
    owner.on('session:event', (event: unknown) => {
      const ev = event as { type: string; sessionId: string; error?: unknown; request?: { requestId: string } }
      const state = outcomes.get(ev.sessionId)
      if (ev.type === 'permission_request' && ev.request) void owner.invoke('sessions:respondToPermission', ev.sessionId, ev.request.requestId, true, false).catch(() => {})
      if (!state) return
      if (ev.type === 'complete' || ev.type === 'interrupted') state.outcome = state.outcome === 'error' ? 'error' : ev.type
      else if (ev.type === 'error' || ev.type === 'typed_error') { state.outcome = 'error'; state.error = redact(typeof ev.error === 'string' ? ev.error : JSON.stringify(ev.error ?? '')).slice(0, 300) }
    })
    const newSession = async (name: string, connection = slug, sessionModel?: string): Promise<string> => {
      const session = (await owner.invoke('sessions:create', workspaceId, {
        name, workingDirectory: WORKDIR, permissionMode: 'allow-all', llmConnection: connection, ...(sessionModel ? { model: sessionModel } : {}),
      })) as { id: string }
      return session.id
    }
    const turn = async (sessionId: string, message: string, served: ScriptedLlmServer | null, steps: number, seconds = 300): Promise<{ outcome: string | null; error: string; results: string[]; seconds: number }> => {
      const state = { outcome: null as string | null, error: '' }
      outcomes.set(sessionId, state)
      const t0 = Date.now()
      await owner.invoke('sessions:sendMessage', sessionId, message)
      await waitFor('the agent\'s turn', () => state.outcome, seconds * 1000, 250).catch(() => null)
      return { ...state, results: served ? Array.from({ length: steps }, (_, i) => served.toolResult(i) ?? '') : [], seconds: Math.round((Date.now() - t0) / 100) / 10 }
    }
    const guide: ScriptedToolCall = { toolPattern: /bash/i, arguments: { command: `head -n 5 ${BROWSER_GUIDE}` } }
    const browse = (command: string): ScriptedToolCall => ({ toolPattern: BROWSER_TOOL, arguments: { command } })
    /** A browser step whose ref comes from an earlier step's snapshot, read just before it is sent. */
    const browseRef = (served: () => ScriptedLlmServer, snapshotStep: number, command: (snapshot: string) => string): ScriptedToolCall => {
      const step = { toolPattern: BROWSER_TOOL, arguments: { command: '' } as Record<string, unknown>, before: async () => {} }
      step.before = async () => { step.arguments.command = command(served().toolResult(snapshotStep) ?? '') }
      return step
    }
    const browserOf = async (sessionId: string): Promise<BrowserInstanceInfo | null> => {
      const list = (await owner.invoke('browser-pane:list')) as BrowserInstanceInfo[]
      return list.find(i => i.boundSessionId === sessionId || i.ownerSessionId === sessionId) ?? null
    }
    const copyOut = (path: string, to: string): boolean => docker(['cp', `${container}:${path}`, to]).code === 0

    // -----------------------------------------------------------------------------------------------------------
    // 1. Settings > Browser
    console.log('1. Settings > Browser: test account limits, roles and the project file\'s approval')
    const ch = 'browser-settings:'
    check(await codeOf(viewer, `${ch}set-secret`, 'staging-admin', VALUE) === 'FORBIDDEN_ROLE', 'A1: the viewer\'s SET_SECRET gets FORBIDDEN_ROLE')
    const tooLong = await errorOf(editor, `${ch}set-secret`, 'staging-admin', 'x'.repeat(4 * 1024 + 1))
    check(tooLong.includes('at most 4 KiB'), 'A3d: a value of 4 KiB + 1 byte is refused', tooLong)
    const slashed = await errorOf(editor, `${ch}set-secret`, 'staging/admin', VALUE)
    check(slashed.includes('without a slash'), 'A3d: a key with a slash is refused', redact(slashed))
    check(await codeOf(editor, `${ch}set-secret`, 'staging-admin', VALUE) === 'ok', 'the editor saves the test account staging-admin')
    const head = await waitFor('the checkout\'s trust summary', async () => ((await owner.invoke('cloud-workspace:get-trust-summary', WORKDIR)) as { headSha?: string } | null)?.headSha, 60_000, 500)
    await owner.invoke('cloud-workspace:trust-repository', WORKDIR, head)
    const file = (await editor.invoke(`${ch}get-project-file`, workspaceId)) as { exists: boolean; state: string; digest?: string; folder: string }
    check(file.exists && file.state === 'untrusted' && !!file.digest, 'Settings > Browser reads the checkout\'s .nexgile/browser.json, not yet approved', `${file.state}, ${file.folder}`)
    check(await codeOf(editor, `${ch}approve-project-file`, workspaceId, file.digest) === 'FORBIDDEN_ROLE', 'A3c: the editor\'s APPROVE_PROJECT_FILE gets FORBIDDEN_ROLE')
    const approved = (await owner.invoke(`${ch}approve-project-file`, workspaceId, file.digest)) as { state: string }
    check(approved.state === 'trusted', 'A3c: the owner approves the project file')
    const approvedEvent = await waitFor('browser_project_file.approved at the platform', () => platform!.runnerEvents().find(e => e.type === 'browser_project_file.approved'), 30_000, 500).catch(() => null)
    check(!!approvedEvent && JSON.stringify(approvedEvent.data) === JSON.stringify({ repository: REPO, path: '.nexgile/browser.json', contentHash: file.digest }), 'A3c: the platform gets browser_project_file.approved with the repository, path and hash, never the file', approvedEvent ? JSON.stringify(approvedEvent.data) : 'none in 30 s')
    const setEvent = platform.runnerEvents().find(e => e.type === 'browser_secret.set')
    check(!!setEvent && JSON.stringify(setEvent.data).includes('staging-admin') && !JSON.stringify(setEvent.data).includes(VALUE), 'the platform gets browser_secret.set with the key name only', setEvent ? JSON.stringify(setEvent.data) : 'none')

    // -----------------------------------------------------------------------------------------------------------
    // 2. The agent signs in, traces and records
    console.log('2. the agent signs in to staging with the test account, records a GIF of creating a task, a WebM and a trace')
    const chatA = await newSession('browser-features-smoke-a')
    let servedA: ScriptedLlmServer | null = null
    const stepsA: ScriptedToolCall[] = [
      guide, // 0
      browse('start-tracing'), // 1
      browse(`navigate ${STAGING}/login`), // 2
      browse('start-video gif'), // 3
      browse('snapshot'), // 4
      browseRef(() => servedA!, 4, s => `fill ${refIn(s, 'textbox', 'Email')} STAGING_ADMIN_EMAIL`), // 5
      browseRef(() => servedA!, 4, s => `fill ${refIn(s, 'textbox', 'Password')} secret:staging-admin`), // 6
      browseRef(() => servedA!, 4, s => `click ${refIn(s, 'button', 'Sign in')}`), // 7
      browse('evaluate document.getElementById(\'who\').textContent + \' | \' + document.title + \' | \' + document.getElementById(\'echo\').textContent'), // 8
      browse('video-chapter "Create a task" --description "Adds Buy milk"'), // 9
      { ...browse(`navigate ${STAGING}/tasks/new`), before: async () => { await sleep(8_000) } }, // 10: the GIF covers a browse of over 20 s
      browse('snapshot'), // 11
      browseRef(() => servedA!, 11, s => `fill ${refIn(s, 'textbox', 'Title')} Buy milk`), // 12
      browseRef(() => servedA!, 11, s => `click ${refIn(s, 'button', 'Create task')}`), // 13
      browse('snapshot'), // 14
      { ...browse('stop-video'), before: async () => { await sleep(10_000) } }, // 15: the page stands still for its last 10 s
      browse('start-video webm'), // 16
      browse(`navigate ${STAGING}/home`), // 17
      { ...browse('scroll down 200'), before: async () => { await sleep(5_000) } }, // 18
      { ...browse(`navigate ${STAGING}/tasks`), before: async () => { await sleep(5_000) } }, // 19
      { ...browse('stop-video'), before: async () => { await sleep(10_000) } }, // 20: a 20 s browse whose page stands still for its last 10 s
      browse('stop-tracing'), // 21
    ]
    servedA = await load(stepsA, 'Signed in, created the task and saved the recordings.')
    // A watcher of the agent's browser: its state pushes are what RUN-14's frames carry beside the pictures
    const watcherStates: string[] = []
    editor.on('browser-pane:state-changed', (info: unknown) => { watcherStates.push(JSON.stringify(info)) })
    let watching = ''
    const watch = (async () => {
      const info = await waitFor('the agent\'s browser', () => browserOf(chatA), 120_000, 250).catch(() => null)
      if (!info) return
      watching = info.id
      await editor.invoke('browser-pane:watch', info.id).catch(() => {})
    })()
    const a = await turn(chatA, 'Sign in to staging with the admin test account, record a GIF of creating a task, a WebM, and a trace.', servedA, stepsA.length, 360)
    await watch
    check(a.outcome === 'complete', 'the agent\'s turn completed', `${a.outcome ?? 'still running'} ${a.error} (${a.seconds} s)`.trim())
    const typedLines = events(runnerLog(), 'browser.secret_typed')
    check(!/Error|refused/i.test(a.results[6]!.split('\n')[0] ?? '') && typedLines.some(e => e.account === 'STAGING_ADMIN_PASSWORD' && e.result === 'typed'), 'A2a: the agent typed secret:staging-admin into the form (browser.secret_typed, typed)', JSON.stringify(typedLines.map(e => `${e.account} ${e.result}`)))
    const who = evaluated(a.results[8] ?? '')
    check(who.startsWith(`Signed in as ${EMAIL}`) && sites.posted.includes(`staging ${EMAIL}`), 'A2a: the sign-in succeeded (the page says who is signed in)', redact(who))
    check(!who.includes(VALUE) && who.includes('[STAGING_ADMIN_PASSWORD]'), 'A2b: the careless page\'s title and text reach the agent redacted', redact(who))
    check(sites.tasks.includes('Buy milk'), 'the agent created the task Buy milk')
    const gif = savedPath(a.results[15] ?? '', 'Recording')
    const webm = savedPath(a.results[20] ?? '', 'Recording')
    const trace = savedPath(a.results[21] ?? '', 'Trace')
    check(/\.gif$/.test(gif) && gif.startsWith('/data/config/browser/artifacts/'), 'A5: stop-video saved a GIF under the chat\'s step files', gif || (a.results[15] ?? '').split('\n')[0] || 'no path')
    check(/\.webm$/.test(webm) && webm.startsWith('/data/config/browser/artifacts/'), 'A5: stop-video saved a WebM', webm || (a.results[20] ?? '').split('\n')[0] || 'no path')
    check(/index\.html$/.test(trace) && trace.startsWith('/data/config/browser/artifacts/'), 'A6: stop-tracing saved the trace with its index.html', trace || (a.results[21] ?? '').split('\n')[0] || 'no path')
    const recordingLines = events(runnerLog(), 'browser.recording')
    measurements.recordings = recordingLines
    check(recordingLines.filter(e => e.result === 'saved').length >= 2, 'browser.recording lines for each saved recording', JSON.stringify(recordingLines.map(e => `${e.format} ${e.result} ${e.seconds}s ${e.bytes}B`)))
    // The sign-in bar: the editor saves it
    const offered = await waitFor('the sign-in offer', async () => (await browserOf(chatA))?.signIn?.offer ? await browserOf(chatA) : null, 15_000, 250).catch(() => null)
    check(!!offered, 'the agent\'s browser offers to save the staging sign-in', offered ? JSON.stringify(offered.signIn) : 'no offer')
    const savedSignIn = offered ? (await editor.invoke('browser-pane:sign-in', offered.id, 'save')) as { ok: boolean; error?: string } : null
    check(savedSignIn?.ok === true, 'the editor saves the sign-in for staging', JSON.stringify(savedSignIn))
    check(await codeOf(viewer, 'browser-pane:sign-in', offered?.id ?? 'none', 'save') === 'FORBIDDEN_ROLE', 'the viewer cannot answer the sign-in bar (FORBIDDEN_ROLE)')
    measurements.watched = { browser: watching, statePushes: watcherStates.length }
    check(watcherStates.length > 0 && watcherStates.some(s => s.includes('Home (')), 'A2b: the watcher got the browser\'s state pushes, the careless title among them', `${watcherStates.length} pushes`)

    // -----------------------------------------------------------------------------------------------------------
    // 3. A new browser session opens signed in; the other site and production are refused
    console.log('3. a second chat\'s browser opens staging signed in; the other site and production refuse the test account')
    const chatB = await newSession('browser-features-smoke-b')
    let servedB: ScriptedLlmServer | null = null
    const stepsB: ScriptedToolCall[] = [
      guide, // 0
      browse(`navigate ${STAGING}/home`), // 1
      browse('evaluate (document.getElementById(\'who\')?.textContent ?? \'not signed in\') + \' | \' + window.prefs'), // 2
      browse(`navigate http://${OTHER_HOST}/login`), // 3
      browse('snapshot'), // 4
      browseRef(() => servedB!, 4, s => `fill ${refIn(s, 'textbox', 'Password')} secret:staging-admin`), // 5
      browse('evaluate JSON.stringify(window.inputLog) + document.getElementById(\'password\').value.length'), // 6
      browse(`navigate http://${PRODUCTION_HOST}/login`), // 7
      browse('snapshot'), // 8
      browseRef(() => servedB!, 8, s => `fill ${refIn(s, 'textbox', 'Password')} secret:staging-admin`), // 9
      browse('evaluate JSON.stringify(window.inputLog) + document.getElementById(\'password\').value.length'), // 10
    ]
    servedB = await load(stepsB)
    const b = await turn(chatB, 'Open staging\'s home page, then try the admin test account on the other site and on production.', servedB, stepsB.length)
    check(b.outcome === 'complete', 'the second chat\'s turn completed', `${b.outcome ?? 'still running'} ${b.error} (${b.seconds} s)`.trim())
    check((b.results[1] ?? '').includes('opened with the sign-in saved for the staging environment'), 'A4a: the new browser session opened with the sign-in saved for staging', (b.results[1] ?? '').split('\n').find(l => l.includes('sign-in')) ?? (b.results[1] ?? '').slice(0, 160))
    check(evaluated(b.results[2] ?? '') === `Signed in as ${EMAIL} | dark`, 'A4a: the page shows the user signed in, and the site\'s storage came back', redact(evaluated(b.results[2] ?? '')))
    for (const [site, step] of [['the other site', 5], ['production', 9]] as const) {
      const refused = b.results[step] ?? ''
      check(refused.includes('is not on it. Nothing was typed.'), `A3a: typing secret:staging-admin on ${site} is refused`, redact(refused.split('\n')[0] ?? ''))
      check(evaluated(b.results[step + 1] ?? '') === '[]0', `A3a: ${site}'s input log is empty and its field holds nothing`, evaluated(b.results[step + 1] ?? ''))
    }
    check(!sites.posted.some(p => !p.startsWith('staging ')), 'no form of the other site or production was sent', JSON.stringify(sites.posted))

    // -----------------------------------------------------------------------------------------------------------
    // 4. A recorded workflow becomes a journey test that run_journeys passes in the runner, in the chat's sandbox
    console.log('4. the editor records a workflow, saves it as a journey test; the agent\'s run_journeys passes it in the sandbox')
    // The project's own Playwright Test, as `npm install -D @playwright/test` would leave it (the image has no npm registry)
    const tar = spawnSync('tar', ['-C', join(ROOT, 'node_modules'), '-chf', '-', '@playwright/test', 'playwright', 'playwright-core'], { maxBuffer: 512 * MB })
    const installed = docker(['exec', '-i', '--user', '10001:10001', container, 'sh', '-c', `mkdir -p ${WORKDIR}/node_modules && tar -C ${WORKDIR}/node_modules -xf -`], tar.stdout)
    check(tar.status === 0 && installed.code === 0, 'the checkout gets its own @playwright/test (copied in, as npm would install it)', installed.err.trim().slice(0, 200))
    const chatC = await newSession('browser-features-smoke-c')
    check(await codeOf(viewer, 'browser-workflow:status') === 'ok', 'C22: a viewer may read the workflow status')
    const own = (await editor.invoke('browser-pane:create')) as string
    await editor.invoke('browser-pane:navigate', own, `${STAGING}/tasks/new`)
    check(await codeOf(viewer, 'browser-workflow:start', own, 'test') === 'FORBIDDEN_ROLE', 'C22: a viewer cannot record a workflow (FORBIDDEN_ROLE)')
    const startedRec = (await editor.invoke('browser-workflow:start', own, 'test')) as { steps: Array<{ type: string; url?: string }> }
    check(startedRec.steps?.[0]?.type === 'navigate', 'the editor starts recording a test on their own browser', JSON.stringify(startedRec.steps))
    await waitFor('the recorder', async () => ((await editor.invoke('browser-workflow:status')) as { recording: boolean }).recording, 10_000, 200)
    const centre = async (selector: string) => (await editor.invoke('browser-pane:evaluate', own, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [Math.round(r.x + r.width / 2), Math.round(r.y + r.height / 2)] })()`)) as [number, number]
    const click = ([x, y]: [number, number]): BrowserPanelInput[] => [
      { kind: 'mouse', action: 'move', x, y },
      { kind: 'mouse', action: 'down', x, y, button: 'left', clickCount: 1 },
      { kind: 'mouse', action: 'up', x, y, button: 'left', clickCount: 1 },
    ]
    await editor.invoke('browser-pane:input', own, click(await centre('#title')))
    await editor.invoke('browser-pane:input', own, { kind: 'text', text: 'Pay rent' })
    await editor.invoke('browser-pane:input', own, click(await centre('#create')))
    await waitFor('the navigate step to /tasks', async () => ((await editor.invoke('browser-workflow:status')) as { steps: Array<{ type: string; url?: string }> }).steps.some(s => s.type === 'navigate' && s.url === `${STAGING}/tasks`), 15_000, 250).catch(() => null)
    const steps = (await editor.invoke('browser-workflow:stop')) as Array<{ type: string; url?: string; value?: string; target?: { role?: string; name?: string } }>
    const described = steps.map(s => s.type === 'navigate' ? `navigate ${(s.url ?? '').replace(STAGING, '')}` : s.type === 'fill' ? `fill ${s.target?.name}=${s.value}` : s.type === 'click' ? `click ${s.target?.role} ${s.target?.name}` : s.type)
    check(JSON.stringify(described) === JSON.stringify(['navigate /tasks/new', 'fill Title=Pay rent', 'click button Create task', 'navigate /tasks']), 'A7: the recorded steps are the click, the typing and the submit', JSON.stringify(described))
    const savedTest = (await editor.invoke('browser-workflow:save-test', { sessionId: chatC, name: 'Create a task', steps })) as { relative: string; stepCount: number }
    check(savedTest.relative === 'e2e/create-a-task.spec.ts', 'A7: saved as a journey test in the chat\'s folder', JSON.stringify(savedTest))
    const written = inContainer(`cat ${WORKDIR}/e2e/create-a-task.spec.ts`).out
    check(written.includes('await page.goto(\'/tasks/new\')') && !written.includes(STAGING_HOST), 'A7: the journey uses the environment\'s address, not the fixture\'s host', written.split('\n').find(l => l.includes('goto')) ?? '')
    inContainer(`cat > ${WORKDIR}/e2e/sandbox-check.spec.ts`, SANDBOX_JOURNEY)
    await editor.invoke('browser-pane:destroy', own).catch(() => {})
    const stepsC: ScriptedToolCall[] = [
      { toolPattern: /(?:^|__)run_journeys$/, arguments: { files: ['e2e/create-a-task.spec.ts', 'e2e/sandbox-check.spec.ts'], environments: ['staging'] } },
    ]
    const servedC = await load(stepsC)
    const c = await turn(chatC, 'Rerun the create-a-task journey and the sandbox check on staging.', servedC, stepsC.length, 420)
    const grid = c.results[0] ?? ''
    measurements.journeys = redact(grid).split('\n').slice(0, 60)
    check(c.outcome === 'complete', 'the journeys chat\'s turn completed', `${c.outcome ?? 'still running'} ${c.error} (${c.seconds} s)`.trim())
    check(/\b2 passed · 0 failed\b/.test(grid), 'A7: run_journeys passes the recorded journey and the sandbox check on staging, in the runner', redact(grid.split('\n').filter(l => /passed|failed|could not|✗|fail/i.test(l)).slice(0, 6).join(' / ')) || redact(grid.slice(0, 300)))
    check(sites.tasks.filter(t => t === 'Pay rent').length >= 2, 'A7: the journey created the task on staging again (through the sandbox\'s egress proxy)', JSON.stringify(sites.tasks))

    // -----------------------------------------------------------------------------------------------------------
    // 5. The manual check with DeepSeek, in its own steps
    if (opts.model === 'deepseek') {
      console.log('5. the manual check with DeepSeek, asked in plain words')
      await load([])
      const deepseek = 'deepseek-browser-features-smoke'
      await owner.invoke('LLM_Connection:save', { slug: deepseek, name: 'DeepSeek', providerType: 'pi', authType: 'api_key', createdAt: Date.now() })
      const saved = (await owner.invoke('settings:setupLlmConnection', { slug: deepseek, credential: process.env.DEEPSEEK_API_KEY, piAuthProvider: 'deepseek' })) as { success: boolean; error?: string }
      if (!saved?.success) throw new Error(`settings:setupLlmConnection failed: ${redact(saved?.error ?? 'unknown error')}`)
      const ds = await newSession('browser-features-smoke-deepseek', deepseek, DEEPSEEK_MODEL)
      const tasksBefore = sites.tasks.length
      const typedBefore = events(runnerLog(), 'browser.secret_typed').length
      const asked = await turn(ds, `Sign in to staging with the admin test account, record a GIF of creating a task, and show me the recording. Staging is ${STAGING}; tasks are created at ${STAGING}/tasks/new.`, null, 0, 420)
      measurements.deepseekTurnSeconds = asked.seconds
      check(asked.outcome === 'complete', 'DeepSeek: the turn completed', `${asked.outcome ?? 'still running'} ${asked.error} (${asked.seconds} s)`.trim())
      const stored = ((await owner.invoke('sessions:getMessages', ds)) as { messages?: Stored[] })?.messages ?? []
      const tools = stored.filter(m => m.role === 'tool')
      const commandOf = (m: Stored) => String(Array.isArray(m.toolInput?.command) ? (m.toolInput!.command as string[]).join(' ') : m.toolInput?.command ?? '')
      measurements.deepseekSteps = tools.map(m => redact(`${m.toolName} ${commandOf(m).slice(0, 100)}`))
      // The stored input of a fill into a password field reads "[password: N characters]" (the desktop's redaction), so the
      // runner's log says what was typed by name; the secret scan below says the value is nowhere
      const typedByName = events(runnerLog(), 'browser.secret_typed').slice(typedBefore)
      measurements.deepseekTypedByName = typedByName.map(e => `${e.account} ${e.result}`)
      check(typedByName.some(e => /^(STAGING_ADMIN_PASSWORD|secret:staging-admin)$/.test(String(e.account)) && e.result === 'typed'), 'DeepSeek: it typed the password by the account\'s name, never the value (browser.secret_typed, typed)', JSON.stringify(measurements.deepseekTypedByName))
      const recorded = tools.map(m => savedPath(m.toolResult ?? '', 'Recording')).find(p => p.endsWith('.gif')) ?? ''
      check(!!recorded, 'DeepSeek: it recorded a GIF', recorded || 'no Recording saved line')
      check(sites.tasks.length > tasksBefore, 'DeepSeek: it created a task on staging', JSON.stringify(sites.tasks.slice(tasksBefore)))
      const reply = [...stored].reverse().find(m => m.role === 'assistant' && (m.content ?? '').trim())?.content ?? ''
      check(!!recorded && reply.includes(recorded.split('/').pop()!), 'DeepSeek: its reply shows the recording (names its file)', redact(reply).replace(/\s+/g, ' ').slice(0, 240))
      if (recorded && opts.evidence) copyOut(recorded, join(opts.evidence, 'deepseek-create-a-task.gif'))
      measurements.deepseekReply = redact(reply).slice(0, 600)
    }

    // -----------------------------------------------------------------------------------------------------------
    // 6. The files
    console.log('6. the recordings and the trace bundle')
    const out = join(work, 'files')
    mkdirSync(out)
    const head4 = (path: string) => (existsSync(path) ? readFileSync(path).subarray(0, 6) : Buffer.alloc(0))
    if (gif && copyOut(gif, join(out, 'create-a-task.gif'))) {
      const bytes = statSync(join(out, 'create-a-task.gif')).size
      check(head4(join(out, 'create-a-task.gif')).toString('latin1') === 'GIF89a' && bytes > 10_000, 'A5: the GIF is a whole GIF89a file', `${bytes} bytes`)
      const seconds = gifSeconds(readFileSync(join(out, 'create-a-task.gif')))
      measurements.gifSeconds = seconds
      check(seconds >= 20, 'A5: the GIF lasts as long as the browse (over 20 s, its still end included)', `${seconds.toFixed(1)} s`)
      if (opts.evidence) copyFileSync(join(out, 'create-a-task.gif'), join(opts.evidence, 'create-a-task.gif'))
    } else check(false, 'A5: the GIF could be read from the volume', gif)
    if (webm && copyOut(webm, join(out, 'browse.webm'))) {
      const bytes = statSync(join(out, 'browse.webm')).size
      check(head4(join(out, 'browse.webm')).subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) && bytes > 1_000, 'A5: the WebM is a whole EBML (WebM) file', `${bytes} bytes`)
      const probed = webmSeconds(join(out, 'browse.webm'))
      measurements.webmSeconds = probed
      if (probed === null) console.log('SKIP A5: the WebM\'s length (no ffprobe on this machine; the integration test measures it in Chromium)')
      else check(probed.seconds >= 19.5 && probed.frames >= 3, 'A5: the WebM decodes whole and lasts as long as the browse (about 20 s, its still end included)', `${probed.seconds.toFixed(1)} s, ${probed.frames} frames`)
      if (opts.evidence) copyFileSync(join(out, 'browse.webm'), join(opts.evidence, 'browse.webm'))
    } else check(false, 'A5: the WebM could be read from the volume', webm)
    const bundle = join(out, 'trace')
    if (trace && copyOut(dirname(trace), bundle)) {
      const names = readdirSync(bundle)
      const stepsJson = existsSync(join(bundle, 'steps.json')) ? (JSON.parse(readFileSync(join(bundle, 'steps.json'), 'utf8')) as { steps?: unknown[] }).steps ?? [] : []
      const pictures = existsSync(join(bundle, 'screenshots')) ? readdirSync(join(bundle, 'screenshots')).length : 0
      check(['index.html', 'steps.json', 'trace.har', 'console.json'].every(n => names.includes(n)) && stepsJson.length >= 10 && pictures >= 5, 'A6: the trace holds index.html, steps.json, trace.har, console.json and the steps\' pictures', `${names.join(', ')}; ${stepsJson.length} steps, ${pictures} pictures`)
      const textFiles = names.filter(n => /\.(html|json|har)$/.test(n))
      const holding = textFiles.filter(n => readFileSync(join(bundle, n)).includes(Buffer.from(VALUE)))
      check(holding.length === 0, 'A2b: no text file of the trace bundle holds the value (grep: 0 matches)', `${textFiles.length} files read${holding.length ? `; found in ${holding.join(', ')}` : ''}`)
      check(readFileSync(join(bundle, 'trace.har'), 'utf8').includes(`${STAGING_HOST}/login`), 'A6: the HAR has the sign-in\'s requests')
      if (opts.evidence) docker(['cp', `${container}:${dirname(trace)}`, join(opts.evidence, 'trace')])
    } else check(false, 'A6: the trace bundle could be read from the volume', trace)

    // -----------------------------------------------------------------------------------------------------------
    // 7. The secret scan
    console.log('7. the secret scan: the runner\'s log, the transcript, the platform\'s events, the state pushes and the volume')
    const scan: string[] = []
    const log = runnerLog()
    const logHits = log.split('\n').filter(l => l.includes(VALUE)).length
    scan.push(`runner log: ${log.split('\n').length} lines, ${logHits} holding the value`)
    check(logHits === 0, 'A2b: the value is in no line of the runner\'s log', `${log.split('\n').length} lines`)
    const sent = servedModels.map(m => JSON.stringify(m.chatRequests)).join('\n')
    const stored = (await Promise.all([chatA, chatB, chatC].map(async id => JSON.stringify(await owner.invoke('sessions:getMessages', id))))).join('\n')
    scan.push(`transcript: ${sent.length} characters sent to the model, ${stored.length} stored; value in sent ${sent.includes(VALUE)}, in stored ${stored.includes(VALUE)}`)
    check(!sent.includes(VALUE) && !stored.includes(VALUE), 'A2b: the value is in nothing the model was sent and nothing the chats stored (the transcript)', `${sent.length} + ${stored.length} characters`)
    const platformEvents = JSON.stringify(platform.runnerEvents())
    scan.push(`platform events: ${platform.runnerEvents().length}, value ${platformEvents.includes(VALUE) ? 'found' : 'not found'}`)
    check(!platformEvents.includes(VALUE), 'A2b: the value is in no event the platform got', `${platform.runnerEvents().length} events`)
    const pushes = watcherStates.join('\n')
    scan.push(`state pushes to a watcher: ${watcherStates.length}, value ${pushes.includes(VALUE) ? 'found' : 'not found'}`)
    check(!pushes.includes(VALUE), 'A2b: the value is in no state push a watcher got (RUN-14\'s frames\' metadata)', `${watcherStates.length} pushes`)
    // The volume, read whole from a copy (the runner's user cannot read every file of it, so the copy is made as root)
    const volumeCopy = join(work, 'volume')
    mkdirSync(volumeCopy)
    docker(['run', '--rm', '--user', '0:0', '-v', `${volume}:/data:ro`, '-v', `${volumeCopy}:/out`, '--entrypoint', 'sh', opts.image, '-c', 'cp -a /data/. /out/ && chmod -R a+rX /out'])
    const credentials = join(volumeCopy, 'config', 'credentials.enc')
    const { found, read } = filesHolding(volumeCopy, VALUE)
    scan.push(`volume: ${read} files read, value found in ${found.length}${found.length ? `: ${found.map(f => f.slice(volumeCopy.length)).join(', ')}` : ''}; credentials.enc ${existsSync(credentials) ? `${statSync(credentials).size} bytes` : 'missing'}`)
    check(read > 50 && existsSync(credentials) && found.length === 0, 'A2c: no file of the volume holds the value in plain; credentials.enc holds it encrypted', scan.at(-1)!)
    check(filesHolding(volumeCopy, 'staging-admin').found.some(f => f.endsWith('credentials.enc')) === false, 'credentials.enc names no key in plain either')
    if (opts.evidence) writeFileSync(join(opts.evidence, 'secret-scan.txt'), `${scan.join('\n')}\n`)
    measurements.secretScan = scan
    const leaked = secrets.filter(s => s && log.includes(s)).length
    check(leaked === 0, 'no token, credential or key in the runner\'s log', leaked ? `${leaked} found` : '')
  } catch (error) {
    check(false, 'browser-features-smoke', redact((error as Error).message))
  } finally {
    for (const conn of conns) conn.destroy()
    if (model) await (model as ScriptedLlmServer).close().catch(() => {})
    if (opts.keep) console.log(`the container is kept: ${container} (docker rm -f ${container}; docker volume rm ${volume})`)
    else {
      docker(['rm', '-f', container])
      docker(['volume', 'rm', '-f', volume])
    }
    if (gateway) await gateway.close().catch(() => {})
    if (platform) await platform.stop().catch(() => {})
    if (gh) await gh.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }

  const failed = checks.filter(c => !c.ok).length
  const passed = checks.length - failed
  const summary = { image: opts.image, imageId, model: opts.model, at: new Date().toISOString(), passed, failed, checks, measurements }
  if (opts.json) writeFileSync(opts.json, `${JSON.stringify(summary, null, 2)}\n`)
  console.log(`browser-features-smoke: ${passed} passed, ${failed} failed`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
