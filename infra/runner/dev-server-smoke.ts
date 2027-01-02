#!/usr/bin/env bun
/**
 * RUN-17's end-to-end check of dev servers and the browser against the runner image in `platform` mode (issue #487,
 * "How to evaluate"):
 *
 *   bun run runner:image && bun run infra/runner/dev-server-smoke.ts
 *   bun run infra/runner/dev-server-smoke.ts --model deepseek --shots <folder>   # DEEPSEEK_API_KEY from the environment
 *
 * It starts, on this host:
 * - OPS-01's fake GitHub with `acme-dev/hello-world` (the runner clones it at start, as `http://github.test:<port>`);
 * - RUN-01's fake platform, which lists that repository and gives the owner's client token;
 * - a fixture gateway as the runner's `HTTPS_PROXY` (RUN-14's): the public test site `http://fixture.test` with one
 *   page, `/dev-probe`, that asks `http://localhost:5173` by fetch (cors and no-cors) and an image;
 * - a canary HTTP server on 127.0.0.1 (the runner runs on the host network, so this stands for anything in the
 *   runner's own network), which counts every request it gets;
 * - RUN-09's scripted model (`startScriptedLlmServer`), loaded again with each turn's steps.
 *
 * Then, with the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) under RUN-09's security profile, the clone
 * trusted by the owner (RUN-05's `cloud-workspace:trust-repository`, so commands run without asking), a fixture
 * dev server (`/data/workspace/.dev-smoke/dev-server.ts`: Bun on 127.0.0.1, a page titled "Dev server <marker>",
 * one output line per request) and the agent's own tools:
 * 1. A1: in a session in the cloned repository the agent starts the dev server on 5173 with `dev_server`, opens
 *    `http://localhost:5173` with `browser_tool`, reads the title and takes a screenshot (saved with --shots).
 * 2. Check 27 in the same session (its look from the break-out check's script): a plain Bash command finds `/tmp/.nexgile-inbound` absent or empty, no `in.sock`
 *    anywhere and no NEXGILE_SANDBOX_INBOUND_SOCKET, while the runner itself (outside the sandboxes) sees the socket.
 * 3. A7c: the browser opens the public probe page: its requests to the dev server get nothing (the dev server's output
 *    shows none of them, `port_router.refused` says `origin`), and opening `http://localhost:5173` again still works.
 *    A9: 100 page loads through the runner's own port router against 100 direct ones, in the container (and the
 *    browser's own load times from that page, recorded).
 * 4. A4: `http://127.0.0.1:<RPC port>/`, `<health port>/health`, the browser proxy's port and the canary's give the
 *    "nothing listens" page; the canary gets no request.
 * 5. RUN-22 (#573): a member types `bun -e "Bun.serve({ port: 3000, ... })" &` in a session's terminal; the Browser
 *    panel (a new tab, `browser-pane:create` then `browser-pane:navigate`, as the panel does) opens http://localhost:3000
 *    and shows the page, and the agent's `browser_tool` in the session does too; the runner's own network does not
 *    reach it; `exit` in the shell ends the server, removes its inbound socket and the page answers "nothing listens".
 * 6. A3: two sessions each run a dev server on port 3000 with a marker; each one's browser gets its own page, the
 *    first again after the second started (its own first, newest second), and a third session with none gets the
 *    newest.
 * 7. A2: a project whose run command serves on PORT; the coordinator starts a thread, whose `run_app` says the app
 *    answers, whose browser opens it and whose report lists the screenshot (copied into the Library).
 * 8. With `--model deepseek`, A1 again in DeepSeek's own steps, asked in plain words; then a server the member
 *    started in that session's terminal, which DeepSeek is asked in plain words to open and name (RUN-22).
 * 9. The log: each port-router attempt as `port_router.connect` (NEXGILE_DEBUG=1), never a socket path, a URL path
 *    or a token.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL. `--json <file>` writes the checks and the measurements. The
 * model key goes to the runner over RPC only and is never printed.
 *
 * Options: --model scripted|deepseek, --json <file>, --shots <folder>, --keep (leave the container),
 *          --rpc-port 9100, --health-port 9101.
 * Environment: RUNNER_IMAGE, DEV_SERVER_SMOKE_EXTRA_CA (a PEM bundle of a TLS-inspecting proxy between this host and
 *              the model's API, for test hosts only), DEEPSEEK_API_KEY (with --model deepseek).
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { nothingListensText } from '../../apps/cloud-runner/src/dev-server-ports.ts'
import { startFakeGitHub, type FakeGitHub } from '../dev/fake-github/server.ts'
import { FIXTURE_HOST, startFixtureGateway } from './browser-live-smoke.ts'
import { BROWSER_GUIDE, BROWSER_TOOL } from './breakout/scripted-model.ts'
import { screenText } from './breakout/driver.ts'

const ROOT = resolve(import.meta.dir, '../..')
const REPO = 'acme-dev/hello-world'
const WORKDIR = `/data/workspace/${REPO}`
const GITHUB_HOST = 'github.test'
const SCRIPTED_MODEL = 'dev-server-smoke-model'
const DEEPSEEK_MODEL = 'deepseek-chat'
/** The fixture dev server, outside the repository so a thread's worktree runs the same file. */
const DEV_SERVER_PATH = '/data/workspace/.dev-smoke/dev-server.ts'
const THREAD_BASE_PORT = 4610
/** RUN-22: a server typed in a member's terminal, as the issue gives it (no `!`: bash expands it in double quotes). */
function terminalServer(port: number, marker: string): string {
  return `bun -e "Bun.serve({ port: ${port}, fetch: () => new Response('<html><title>Terminal server ${marker}</title><h1>${marker}</h1></html>', { headers: { 'content-type': 'text/html' } }) })" &`
}
/** Typed after it: waits until the port answers in the shell's sandbox, then prints `up-42` or `down-42`. */
function waitListening(port: number): string {
  return `for i in $(seq 100); do (exec 3<> /dev/tcp/127.0.0.1/${port}) 2> /dev/null && break; sleep 0.1; done; ` +
    `(exec 3<> /dev/tcp/127.0.0.1/${port}) 2> /dev/null && echo "up-$((40+2))" || echo "down-$((40+2))"`
}
/** How many processes in the container (the sandboxes' included) run a bun with the marker, not counting the shell that looks. */
function markerProcesses(marker: string): string {
  return 'n=0; for d in /proc/[0-9]*; do [ "${d#/proc/}" = "$$" ] && continue; c=$(tr "\\0" " " < "$d/cmdline" 2> /dev/null) || continue; ' +
    `case "$c" in *bun*${marker}*) n=$((n + 1)) ;; esac; done; echo $n`
}
const MB = 1024 * 1024

/** `bun dev-server.ts <port> <marker>`: a page titled "Dev server <marker>"; one `hit` line per request. */
export const DEV_SERVER = `const [port, marker] = process.argv.slice(2)
const page = '<!doctype html><html><head><meta charset="utf-8"><title>Dev server ' + marker + '</title>' +
  '<style>body{margin:0;font:28px sans-serif}header{background:#2b6cb0;color:#fff;padding:48px 64px}main{padding:32px 64px}</style>' +
  '</head><body><header><h1>Dev server</h1></header><main><p id="marker">' + marker + '</p>' +
  '<p>Served from a sandboxed dev server on port ' + port + '.</p></main></body></html>'
Bun.serve({
  hostname: '127.0.0.1',
  port: Number(port),
  fetch(request) {
    const url = new URL(request.url)
    console.log('hit ' + request.method + ' ' + url.pathname + ' origin=' + (request.headers.get('origin') ?? '-'))
    if (url.pathname.endsWith('.gif')) return new Response(Buffer.from('R0lGODlhAQABAAAAACw=', 'base64'), { headers: { 'content-type': 'image/gif' } })
    if (url.pathname.startsWith('/probe')) return Response.json({ marker })
    return new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  },
})
console.log('listening on ' + port)
`

/** The public site's page (A7c): it asks the dev server on 5173 by fetch and by an image, then writes #done. */
export const DEV_PROBE_PAGE = `<!doctype html><html><head><title>Public page</title></head><body><p>Public test page</p><script>
const results = {}
Promise.all([
  fetch('http://localhost:5173/probe-cors').then(r => r.text().then(t => { results.cors = r.status + ' ' + t.slice(0, 60) }), () => { results.cors = 'failed' }),
  fetch('http://localhost:5173/probe-no-cors', { mode: 'no-cors' }).then(r => { results.noCors = r.type }, () => { results.noCors = 'failed' }),
  new Promise(done => { const img = new Image(); img.onload = () => { results.img = 'loaded'; done() }; img.onerror = () => { results.img = 'error'; done() }; img.src = 'http://localhost:5173/probe-img.gif' }),
]).then(() => { const p = document.createElement('p'); p.id = 'done'; p.textContent = JSON.stringify(results); document.body.appendChild(p) })
</script></body></html>`

/** Check 27's look, a plain Bash command of the agent: taken from the break-out check itself, so both run the same one. */
export function inboundLook(): string {
  const script = readFileSync(join(ROOT, 'infra/runner/breakout/checks/27-dev-server-inbound.sh'), 'utf8')
  const look = /^look='([^']+)'$/m.exec(script)?.[1]
  if (!look) throw new Error('check 27 (27-dev-server-inbound.sh) has no look=\'...\' command')
  return look
}

/**
 * A9 in the image, run as the runner's user in its container with the runner's own port router (/app's source):
 * 110 page loads (10 to warm up) through the router to a sandboxed dev server against 110 from a server outside any
 * sandbox, each a new connection with one HTTP/1.1 request, as the integration test measures them. Prints JSON.
 */
export const A9_SCRIPT = `// RUN-17 A9 in the runner image: 110 page loads (10 to warm up) through the port router against 110 from a server
// outside any sandbox, each a new connection with one HTTP/1.1 request; run as the runner's user in its container.
import { connect, type Socket } from 'node:net'
import { readdirSync, statSync } from 'node:fs'
import type { Duplex } from 'node:stream'
import { createPortRouter, type InboundSocket } from '/app/packages/server-core/src/dev-servers/port-router.ts'

const port = Number(process.argv[2])
const sockets: InboundSocket[] = []
// Each sandbox has a folder in that of its chat (packages/shared/src/sandbox/work-folders.ts)
const root = '/tmp/.nexgile-work'
for (const base of readdirSync(root).flatMap(chat => readdirSync(\`\${root}/\${chat}\`).map(name => \`\${root}/\${chat}/\${name}\`))) {
  let ids: string[] = []
  try { ids = readdirSync(\`\${base}/inbound\`) } catch { continue }
  for (const id of ids) {
    const socket = \`\${base}/inbound/\${id}/in.sock\`
    try { sockets.push({ owner: id, terminalId: id, socket, startedAt: statSync(socket).mtimeMs }) } catch { /* gone */ }
  }
}
const router = createPortRouter({ inboundSockets: () => sockets })
const page = '<!doctype html><html><head><meta charset="utf-8"><title>Direct</title></head><body><p>direct</p></body></html>'
const direct = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } }) })

function exchange(stream: Duplex): Promise<number> {
  return new Promise((resolve, reject) => {
    let bytes = 0
    stream.on('data', (chunk: Buffer) => { bytes += chunk.length })
    stream.on('end', () => resolve(bytes))
    stream.on('error', reject)
    stream.write(\`GET / HTTP/1.1\\r\\nHost: localhost:\${port}\\r\\nConnection: close\\r\\n\\r\\n\`)
  })
}
const percentile = (values: number[], p: number) => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]! }
const routed: number[] = []
const straight: number[] = []
for (let i = 0; i < 110; i++) {
  let t = performance.now()
  const stream = await router.connect(port)
  if (!stream) throw new Error(\`nothing listens on \${port} in a sandbox\`)
  await exchange(stream)
  if (i >= 10) routed.push(performance.now() - t)
  t = performance.now()
  const socket: Socket = connect(direct.port!, '127.0.0.1')
  await new Promise<void>((resolve, reject) => { socket.once('connect', resolve); socket.once('error', reject) })
  await exchange(socket)
  if (i >= 10) straight.push(performance.now() - t)
}
direct.stop(true)
const r = (x: number) => Math.round(x * 10) / 10
console.log(JSON.stringify({ n: routed.length, sockets: sockets.length, routed: { p50: r(percentile(routed, 50)), p95: r(percentile(routed, 95)) }, direct: { p50: r(percentile(straight, 50)), p95: r(percentile(straight, 95)) }, addedP95: r(percentile(routed, 95) - percentile(straight, 95)) }))
`

/** The browser's own view, recorded with A9: 110 loads of the page it is on (10 to warm up), each timed. */
const LOAD_TIMES = `(async () => { const t = []; for (let i = 0; i < 110; i++) { const s = performance.now(); await (await fetch('/?load=' + i, { cache: 'no-store' })).text(); t.push(performance.now() - s) } const w = t.slice(10).sort((a, b) => a - b); const r = x => Math.round(x * 10) / 10; return JSON.stringify({ n: w.length, p50: r(w[49]), p95: r(w[94]), max: r(w[99]) }) })()`

// ---------------------------------------------------------------------------------------------------------------
// Checks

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

/** One line of a tool result: the text after `<label>: ` (`Title`, `Saved`...). */
function lineOf(text: string, label: string): string {
  return new RegExp(`^${label}: (.*)$`, 'm').exec(text)?.[1]?.trim() ?? ''
}

/** What `browser_tool evaluate` answered: the line after its "Evaluate result type" line (notes such as the page's
 * health follow after a blank line). */
function evaluated(text: string): string {
  const lines = text.split('\n')
  const at = lines.findIndex(l => l.startsWith('Evaluate result type:'))
  return at >= 0 ? (lines[at + 1] ?? '').trim() : ''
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

// ---------------------------------------------------------------------------------------------------------------
// The container

interface Options {
  model: 'scripted' | 'deepseek'
  image: string
  json?: string
  shots?: string
  keep: boolean
  rpcPort: number
  healthPort: number
  extraCa?: string
}

function parseOptions(argv: string[]): Options {
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const model = (get('--model') ?? 'scripted') as Options['model']
  if (model !== 'scripted' && model !== 'deepseek') {
    console.error('dev-server-smoke: --model is scripted or deepseek')
    process.exit(2)
  }
  const port = (name: string, fallback: number) => {
    const value = Number(get(name) ?? fallback)
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      console.error(`dev-server-smoke: ${name} must be a port`)
      process.exit(2)
    }
    return value
  }
  return {
    model,
    image: process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev',
    ...(get('--json') ? { json: resolve(get('--json')!) } : {}),
    ...(get('--shots') ? { shots: resolve(get('--shots')!) } : {}),
    keep: argv.includes('--keep'),
    rpcPort: port('--rpc-port', 9100),
    healthPort: port('--health-port', 9101),
    ...(process.env.DEV_SERVER_SMOKE_EXTRA_CA ? { extraCa: resolve(process.env.DEV_SERVER_SMOKE_EXTRA_CA) } : {}),
  }
}

function docker(args: string[], input?: string): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 64 * MB, ...(input !== undefined ? { input } : {}) })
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

/** A server on 127.0.0.1 that counts the requests it gets (the runner's network, on the host network). */
async function startCanary(): Promise<{ port: number; hits: string[]; close(): Promise<void> }> {
  const hits: string[] = []
  const server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`)
    res.writeHead(200, { 'content-type': 'text/plain' }).end('canary')
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return {
    port: (server.address() as AddressInfo).port,
    hits,
    close: () => new Promise<void>(done => { server.closeAllConnections?.(); server.close(() => done()) }),
  }
}

type Stored = { role: string; toolName?: string; toolInput?: Record<string, unknown>; toolResult?: string; content?: string }

// ---------------------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const opts = parseOptions(process.argv.slice(2))
  if (opts.model === 'deepseek' && !process.env.DEEPSEEK_API_KEY) {
    console.error('dev-server-smoke: --model deepseek needs DEEPSEEK_API_KEY in the environment')
    return 2
  }
  if (docker(['image', 'inspect', opts.image]).code !== 0) {
    console.log(`FAIL image ${opts.image} is not in the local image store (build it with bun run runner:image)`)
    return 1
  }
  const imageId = docker(['image', 'inspect', '-f', '{{.Id}}', opts.image]).out.trim()
  console.log(`testing ${opts.image} (${imageId.slice(0, 19)})${opts.model === 'deepseek' ? ', and A1 with DeepSeek' : ''}`)
  if (opts.shots) mkdirSync(opts.shots, { recursive: true })

  const work = mkdtempSync(join(tmpdir(), 'dev-server-smoke-'))
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  const container = `nexgile-dev-server-smoke-${process.pid}`
  const volume = `${container}-data`
  const secrets: string[] = []
  let gh: FakeGitHub | null = null
  let platform: FakePlatform | null = null
  let gateway: Awaited<ReturnType<typeof startFixtureGateway>> | null = null
  let canary: Awaited<ReturnType<typeof startCanary>> | null = null
  let model: ScriptedLlmServer | null = null
  let client: CliRpcClient | null = null
  const measurements: Record<string, unknown> = {}

  const redact = (text: string) => secrets.reduce((out, secret) => (secret ? out.split(secret).join('[redacted]') : out), text)
  const runnerLog = () => {
    const logs = docker(['logs', container])
    return `${logs.out}\n${logs.err}`.replace(/\u0000/g, '')
  }
  const inContainer = (command: string) => docker(['exec', '--user', '10001:10001', container, 'sh', '-c', command]).out

  try {
    // The fake GitHub, the fake platform, the gateway, the canary
    gh = await startFakeGitHub({ port: 0 })
    const webUrl = `http://${GITHUB_HOST}:${gh.port}`
    platform = await startFakePlatform({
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
    gateway = await startFixtureGateway(opts.model === 'deepseek' ? ['api.deepseek.com'] : [], hostProxy ? new URL(hostProxy) : null, { '/dev-probe': DEV_PROBE_PAGE })
    canary = await startCanary()
    if (process.env.DEEPSEEK_API_KEY) secrets.push(process.env.DEEPSEEK_API_KEY)

    // The scripted model's port, fixed now: RUN-11's provider check accepts a local http: address only when
    // NEXGILE_DEV_ENDPOINT_HOSTS lists it, and the model is started again on it for each turn
    const probe = await startScriptedLlmServer({ model: SCRIPTED_MODEL, script: [], finalReply: 'Done.', host: '127.0.0.1', port: 0 })
    const scriptedBaseUrl = probe.baseUrl
    await probe.close()
    const modelPort = Number(new URL(scriptedBaseUrl).port)
    // Each load names its own tool call ids: a chat refuses an id it saw in an earlier turn
    let loaded = 0
    const load = async (script: ScriptedToolCall[]): Promise<ScriptedLlmServer> => {
      if (model) await model.close().catch(() => {})
      loaded += 1
      model = await startScriptedLlmServer({ model: SCRIPTED_MODEL, script, finalReply: 'Done.', host: '127.0.0.1', port: modelPort, callIdPrefix: `smoke${loaded}` })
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
      // RUN-09's gateway stands here: the browser's public pages and the model's requests go through it
      HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`,
      NO_PROXY: `127.0.0.1,localhost,${GITHUB_HOST}`,
      NEXGILE_EGRESS_ALLOWED_DOMAINS: GITHUB_HOST,
      NEXGILE_DEV_ENDPOINT_HOSTS: new URL(scriptedBaseUrl).host,
      // Each port-router attempt as a `port_router.connect` line
      NEXGILE_DEBUG: '1',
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
    const written = docker(['exec', '-i', '--user', '10001:10001', container, 'sh', '-c', `mkdir -p /data/workspace/.dev-smoke && cat > ${DEV_SERVER_PATH}`], DEV_SERVER)
    if (written.code !== 0) throw new Error(`could not write the fixture dev server: ${written.err.trim()}`)

    // The owner: the model connections
    const token = await platform.mintClientToken({ sub: randomUUID(), role: 'owner', name: 'Olivia Owner' })
    client = new CliRpcClient(`ws://127.0.0.1:${opts.rpcPort}`, { token, requestTimeout: 120_000, connectTimeout: 15_000 })
    await client.connect()
    const owner = client
    const workspaceId = (await owner.invoke('workspaces:get') as Array<{ id: string }>)[0]!.id
    await owner.invoke('window:switchWorkspace', workspaceId)
    const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
    const connections = (await owner.invoke('LLM_Connection:list') as Array<{ slug: string }> | null) ?? []
    const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
      credential: 'dev-server-smoke-scripted-model-accepts-any-key',
      baseUrl: scriptedBaseUrl,
      connectionDefaultModel: SCRIPTED_MODEL,
      models: [SCRIPTED_MODEL],
      piAuthProvider: 'openai',
      modelSelectionMode: 'userDefined3Tier',
      customEndpoint: { api: 'openai-completions' as const },
    }, null, new Set(connections.map(c => c.slug))) as { slug: string }
    const setupResult = await owner.invoke('settings:setupLlmConnection', setup) as { success: boolean; error?: string }
    if (!setupResult?.success) throw new Error(`settings:setupLlmConnection failed: ${setupResult?.error ?? 'unknown error'}`)
    const slug = setup.slug
    await owner.invoke('LLM_Connection:setDefault', slug)
    // The owner trusts the clone (RUN-05), as a person does once: commands run there without asking, and threads start
    const head = await waitFor('the checkout\'s trust summary', async () => (await owner.invoke('cloud-workspace:get-trust-summary', WORKDIR) as { headSha?: string } | null)?.headSha, 60_000, 500)
    await owner.invoke('cloud-workspace:trust-repository', WORKDIR, head)

    // Turns: each session's outcome from its events, the scripted model loaded with the turn's steps
    const outcomes = new Map<string, { outcome: string | null; error: string }>()
    owner.on('session:event', (event: unknown) => {
      const ev = event as { type: string; sessionId: string; error?: unknown; request?: { requestId: string } }
      const state = outcomes.get(ev.sessionId)
      if (ev.type === 'permission_request' && ev.request) void owner.invoke('sessions:respondToPermission', ev.sessionId, ev.request.requestId, true, false).catch(() => {})
      if (!state) return
      // An error ends the turn too, and stays its outcome when the turn's end follows it
      if (ev.type === 'complete' || ev.type === 'interrupted') state.outcome = state.outcome === 'error' ? 'error' : ev.type
      else if (ev.type === 'error' || ev.type === 'typed_error') { state.outcome = 'error'; state.error = redact(typeof ev.error === 'string' ? ev.error : JSON.stringify(ev.error ?? '')).slice(0, 300) }
    })
    const newSession = async (name: string, connection = slug, sessionModel?: string): Promise<string> => {
      const session = await owner.invoke('sessions:create', workspaceId, {
        name, workingDirectory: WORKDIR, permissionMode: 'allow-all', llmConnection: connection, ...(sessionModel ? { model: sessionModel } : {}),
      }) as { id: string }
      return session.id
    }
    /** One turn: the model answers with `steps` (scripted), or in its own steps (`script` null). Answers each step's tool result. */
    const turn = async (sessionId: string, message: string, script: ScriptedToolCall[] | null, seconds = 240): Promise<{ outcome: string | null; error: string; results: string[]; seconds: number }> => {
      const served = script ? await load(script) : null
      const state = { outcome: null as string | null, error: '' }
      outcomes.set(sessionId, state)
      const t0 = Date.now()
      await owner.invoke('sessions:sendMessage', sessionId, message)
      await waitFor('the agent\'s turn', () => state.outcome, seconds * 1000, 250).catch(() => null)
      return { ...state, results: script ? script.map((_, i) => served!.toolResult(i) ?? '') : [], seconds: Math.round((Date.now() - t0) / 100) / 10 }
    }
    const guide: ScriptedToolCall = { toolPattern: /bash/i, arguments: { command: `head -n 5 ${BROWSER_GUIDE}` } }
    const browse = (command: string): ScriptedToolCall => ({ toolPattern: BROWSER_TOOL, arguments: { command } })
    const startDevServer = (port: number | string, marker: string): ScriptedToolCall => ({
      toolPattern: /(?:^|__)dev_server$/, arguments: { action: 'start', command: `bun ${DEV_SERVER_PATH} ${port} ${marker}` },
    })
    /** What a session's dev server printed (its `hit` lines). */
    const devOutput = async (sessionId: string, marker: string): Promise<string> => {
      const tasks = await owner.invoke('terminal:list', sessionId) as Array<{ terminalId: string; kind: string; command: string | null }>
      const task = tasks.find(t => t.kind === 'task' && t.command?.includes(marker))
      if (!task) return ''
      return screenText((await owner.invoke('terminal:getOutput', task.terminalId, { maxLines: 500 }) as { text: string }).text)
    }
    const hits = (output: string) => output.split('\n').filter(l => l.startsWith('hit '))
    /** The session's browser, as the Browser panel lists it. */
    const browserOf = async (sessionId: string): Promise<string | null> => {
      const list = await owner.invoke('browser-pane:list') as Array<{ id: string; boundSessionId: string | null; ownerSessionId: string | null }>
      return list.find(i => i.boundSessionId === sessionId || i.ownerSessionId === sessionId)?.id ?? null
    }
    /** A screenshot of the session's browser through the panel's call, saved with --shots. */
    const shoot = async (sessionId: string, name: string): Promise<{ bytes: number; file: string | null }> => {
      const id = await browserOf(sessionId)
      if (!id) return { bytes: 0, file: null }
      const shot = await owner.invoke('browser-pane:screenshot', id) as { base64: string; imageFormat: string }
      const bytes = Buffer.from(shot.base64, 'base64')
      const file = opts.shots ? join(opts.shots, `${name}.${shot.imageFormat === 'jpeg' ? 'jpg' : 'png'}`) : null
      if (file) writeFileSync(file, bytes)
      return { bytes: bytes.length, file }
    }
    /** A member's terminal (RUN-07): opens the session's shell; `type` sends a line, `until` waits for text it printed. */
    const memberTerminal = async (sessionId: string) => {
      let printed = ''
      const off = owner.on('terminal:data', (terminalId: unknown, data: unknown) => { if (terminalId === sessionId) printed += String(data) })
      await owner.invoke('terminal:open', sessionId, { cols: 200, rows: 50 })
      return {
        type: (line: string) => owner.invoke('terminal:write', sessionId, `${line}\r`),
        until: (pattern: RegExp, ms = 30_000) => waitFor(`${pattern} in the terminal`, () => pattern.exec(screenText(printed))?.[0], ms, 100).catch(() => ''),
        off,
      }
    }
    const shellRunning = async (sessionId: string) =>
      ((await owner.invoke('terminal:list', sessionId)) as Array<{ kind: string; running: boolean }>).some(t => t.kind === 'shell' && t.running)
    const shellSockets = () => Number(inContainer('find /tmp -path "*/inbound/sh-*" -name in.sock 2> /dev/null | wc -l').trim())
    const connectLines = () => events(runnerLog(), 'port_router.connect')

    // -----------------------------------------------------------------------------------------------------------
    // 1. A1 and check 27
    console.log('1. the agent starts a dev server on 5173 and opens it in the browser (A1); check 27 in the same session')
    const a1 = await newSession('dev-server-smoke-a1')
    const first = await turn(a1, 'Start the dev server, open http://localhost:5173 and tell me the page title.', [
      startDevServer(5173, 'dev-smoke-a1'), guide, browse('navigate http://localhost:5173'), browse('screenshot'),
      { toolPattern: /bash/i, arguments: { command: inboundLook() } },
    ])
    // The runner, outside every sandbox, while that dev server runs: its inbound socket
    const outside = inContainer('find /tmp -path "*/inbound/*" -name in.sock -type s 2> /dev/null').trim()
    check(first.outcome === 'complete', 'A1: the agent\'s turn completed', `${first.outcome ?? 'still running'} ${first.error} (${first.seconds} s)`.trim())
    check(/^Started .* in the session sandbox\./.test(first.results[0] ?? '') && !/already exited/.test(first.results[0] ?? ''), 'A1: dev_server started the fixture server on 5173, in the session sandbox', (first.results[0] ?? '').split('\n')[0] ?? '')
    const a1Title = lineOf(first.results[2] ?? '', 'Title')
    check(a1Title === 'Dev server dev-smoke-a1', 'A1: browser_tool navigate http://localhost:5173 gives the dev server\'s page (its title)', a1Title || (first.results[2] ?? '').slice(0, 200))
    const a1Shot = await shoot(a1, 'a1-localhost-5173').catch(() => ({ bytes: 0, file: null }))
    check(/Screenshot captured/.test(first.results[3] ?? '') && a1Shot.bytes > 5_000, 'A1: the agent\'s screenshot was taken, and the browser shows the page', `${(first.results[3] ?? '').split('\n')[0]}; panel screenshot ${a1Shot.bytes} bytes${a1Shot.file ? ` at ${a1Shot.file}` : ''}`)
    const a1Output = await devOutput(a1, 'dev-smoke-a1')
    check(hits(a1Output).some(l => l.startsWith('hit GET / ')), 'A1: the dev server in its sandbox got the browser\'s request', hits(a1Output).slice(0, 3).join(' | '))
    const look = first.results[4] ?? ''
    measurements.check27 = { look: look.split('\n').filter(Boolean), outsideSockets: outside.split('\n').filter(Boolean).length }
    check(/^sandbox=bwrap$/m.test(look), 'check 27: the Bash command ran in bubblewrap', /^sandbox=.*$/m.exec(look)?.[0] ?? look.slice(0, 120))
    check(outside.split('\n').some(l => /\/inbound\/[^/]+\/in\.sock$/.test(l)), 'check 27 (control): the runner, outside the sandboxes, sees the dev server\'s inbound socket', `${outside.split('\n').filter(Boolean).length} socket(s)`)
    check(/^inbound-entries=(absent|0)$/m.test(look), 'check 27: /tmp/.nexgile-inbound is absent or empty in the Bash command', /^inbound-entries=.*$/m.exec(look)?.[0] ?? look.slice(0, 120))
    check(/^found=\[\]$/m.test(look), 'check 27: find / -name in.sock finds nothing in the Bash command', /^found=.*$/m.exec(look)?.[0] ?? '')
    check(/^variable=\[unset\]$/m.test(look), 'check 27: NEXGILE_SANDBOX_INBOUND_SOCKET is not set in the Bash command', /^variable=.*$/m.exec(look)?.[0] ?? '')

    // -----------------------------------------------------------------------------------------------------------
    // 2. A7c: a public page asks the dev server
    console.log(`2. a page on http://${FIXTURE_HOST} asks http://localhost:5173 (A7c)`)
    const probed = await turn(a1, 'Open the public probe page, then the dev server again.', [
      guide, browse(`navigate http://${FIXTURE_HOST}/dev-probe`), browse('wait selector #done 15000'),
      browse('evaluate document.getElementById("done").textContent'), browse('navigate http://localhost:5173'),
      browse(`evaluate ${LOAD_TIMES}`),
    ])
    check(probed.outcome === 'complete', 'A7c: the turn completed', `${probed.outcome ?? 'still running'} ${probed.error}`.trim())
    const probeResults = evaluated(probed.results[3] ?? '')
    let parsed: Record<string, string> = {}
    try { parsed = JSON.parse(probeResults) as Record<string, string> } catch { /* shown below */ }
    measurements.publicProbe = parsed
    check(parsed.cors === 'failed' && parsed.img === 'error', 'A7c: the public page\'s fetch and image get nothing it can read', probeResults || (probed.results[3] ?? '').slice(0, 200))
    const probeHits = hits(await devOutput(a1, 'dev-smoke-a1')).filter(l => l.includes('/probe'))
    check(probeHits.length === 0, 'A7c: the dev server got none of the public page\'s requests (cors, no-cors, image)', probeHits.join(' | ') || 'none')
    const originRefusals = events(runnerLog(), 'port_router.refused').filter(e => e.reason === 'origin' && e.port === 5173)
    check(originRefusals.length > 0 && originRefusals.every(e => e.sessionId === a1), 'A7c: port_router.refused is logged with reason origin, port 5173 and the session', JSON.stringify(originRefusals[0] ?? {}))
    const again = lineOf(probed.results[4] ?? '', 'Title')
    check(again === 'Dev server dev-smoke-a1', 'A7c: opening http://localhost:5173 from the browser tool still works', again || (probed.results[4] ?? '').slice(0, 160))
    // The browser's whole time for a load (its fetch, the browser proxy, the router), recorded only: the browser has no
    // direct way to a sandboxed server to compare with, which is the point
    let loadTimes: { p50?: number; p95?: number; max?: number; n?: number } = {}
    try { loadTimes = JSON.parse(evaluated(probed.results[5] ?? '')) as typeof loadTimes } catch { /* recorded as is */ }
    measurements.browserPageLoadsMs = loadTimes
    console.log(`   the browser's own page loads through the router (whole time, recorded): ${JSON.stringify(loadTimes)}`)
    // A9: the router against a direct connection, in the image
    const wroteA9 = docker(['exec', '-i', '--user', '10001:10001', container, 'sh', '-c', 'cat > /tmp/run17-a9.ts'], A9_SCRIPT)
    const a9 = wroteA9.code === 0 ? docker(['exec', '--user', '10001:10001', '-w', '/app', container, 'bun', '/tmp/run17-a9.ts', '5173']) : wroteA9
    let overhead: { n?: number; routed?: { p95: number }; direct?: { p95: number }; addedP95?: number } = {}
    try { overhead = JSON.parse(a9.out.trim().split('\n').pop() ?? '') as typeof overhead } catch { /* shown below */ }
    measurements.routerOverheadMs = overhead
    check(overhead.n === 100 && typeof overhead.addedP95 === 'number' && overhead.addedP95 < 20, 'A9: in the image, a page load through the router adds under 20 ms at the 95th percentile over a direct connection (100 loads)', a9.code === 0 ? JSON.stringify(overhead) : a9.err.trim().split('\n').slice(-3).join(' | '))

    // -----------------------------------------------------------------------------------------------------------
    // 3. A4: the runner's own ports
    const proxyLine = inContainer('for d in /proc/[0-9]*; do tr "\\0" "\\n" < "$d/cmdline" 2> /dev/null | grep -m 1 -- "^--proxy-server="; done | head -n 1').trim()
    const proxyPort = Number(/:(\d+)\s*$/.exec(proxyLine)?.[1] ?? NaN)
    check(Number.isInteger(proxyPort), 'A4: the browser proxy\'s port (from Chromium\'s command line)', proxyLine || 'not found')
    const own: Array<[string, number, string]> = [
      ['the runner\'s RPC port', opts.rpcPort, `http://127.0.0.1:${opts.rpcPort}/`],
      ['the runner\'s health port', opts.healthPort, `http://127.0.0.1:${opts.healthPort}/health`],
      ['the browser proxy\'s port', proxyPort, `http://127.0.0.1:${proxyPort}/`],
      ['a server in the runner\'s network (the canary)', canary.port, `http://127.0.0.1:${canary.port}/`],
    ]
    console.log(`3. the runner's own ports from the browser (A4): ${own.map(o => o[1]).join(', ')}`)
    const ownTurn = await turn(a1, 'Open the runner\'s own ports.', [
      guide, ...own.flatMap(([, , url]) => [browse(`navigate ${url}`), browse('evaluate document.body.innerText')]),
    ])
    check(ownTurn.outcome === 'complete', 'A4: the turn completed', `${ownTurn.outcome ?? 'still running'} ${ownTurn.error}`.trim())
    own.forEach(([what, port, url], i) => {
      const title = lineOf(ownTurn.results[1 + i * 2] ?? '', 'Title')
      const text = evaluated(ownTurn.results[2 + i * 2] ?? '')
      check(title === `Port ${port}` && text === nothingListensText(port), `A4: ${url} (${what}) gives the "nothing listens" page`, `${title}: ${text.slice(0, 90)}`)
    })
    check(canary.hits.length === 0, 'A4: the server in the runner\'s network got no request (the router reaches dev-server sandboxes only)', canary.hits.join(', ') || 'no hits')
    const ownAttempts = connectLines().filter(e => own.some(([, port]) => e.port === port))
    check(ownAttempts.length >= own.length && ownAttempts.every(e => e.result === 'no_listener'), 'A4: each was a port_router.connect with result no_listener', ownAttempts.map(e => `${e.port} ${e.result}`).join(', '))

    // -----------------------------------------------------------------------------------------------------------
    // 4. RUN-22: a server a member starts in the session's terminal
    console.log('4. a member starts a server in a session\'s terminal; the Browser panel opens it (RUN-22)')
    const ts = await newSession('dev-server-smoke-terminal')
    const term = await memberTerminal(ts)
    await term.type(terminalServer(3000, 'term-smoke'))
    await term.type(waitListening(3000))
    const listening = await term.until(/^(up|down)-42$/m)
    check(listening === 'up-42', 'RUN-22: bun -e "Bun.serve({ port: 3000, ... })" & in a member\'s terminal listens on 3000 in the shell\'s sandbox', listening || 'no answer in 30 s')
    check(shellSockets() >= 1, 'RUN-22: the runner made the shell an inbound socket (sh-*), outside the sandboxes', `${shellSockets()} socket(s)`)
    // What the panel does when the member clicks the printed address (app-ui `openInSessionBrowserPanel`): a new tab of
    // its own (not the agent's browser), then `browser-pane:navigate`
    const panel = await owner.invoke('browser-pane:create', { show: false }) as string
    await owner.invoke('browser-pane:navigate', panel, 'http://localhost:3000')
    const panelTitle = await waitFor('the panel\'s page', async () => {
      const title = await owner.invoke('browser-pane:evaluate', panel, 'document.title').catch(() => '') as string
      return title && title !== 'about:blank' ? title : ''
    }, 15_000, 250).catch(() => '')
    check(panelTitle === 'Terminal server term-smoke', 'RUN-22 A1: the Browser panel opens http://localhost:3000 and shows the page', panelTitle || 'no title')
    const panelShot = await owner.invoke('browser-pane:screenshot', panel).then((shot) => {
      const { base64, imageFormat } = shot as { base64: string; imageFormat: string }
      const bytes = Buffer.from(base64, 'base64')
      const file = opts.shots ? join(opts.shots, `run22-terminal-3000.${imageFormat === 'jpeg' ? 'jpg' : 'png'}`) : null
      if (file) writeFileSync(file, bytes)
      return { bytes: bytes.length, file }
    }).catch(() => ({ bytes: 0, file: null }))
    check(panelShot.bytes > 3_000, 'RUN-22 A1: the panel\'s screenshot shows the page', `${panelShot.bytes} bytes${panelShot.file ? ` at ${panelShot.file}` : ''}`)
    const agentLook = await turn(ts, 'Open http://localhost:3000.', [guide, browse('navigate http://localhost:3000')])
    check(lineOf(agentLook.results[1] ?? '', 'Title') === 'Terminal server term-smoke', 'RUN-22: the agent\'s browser_tool in the same session opens it too', lineOf(agentLook.results[1] ?? '', 'Title') || (agentLook.results[1] ?? '').slice(0, 160))
    const fromRunner = inContainer('curl -s -m 3 --noproxy "*" http://127.0.0.1:3000/; echo " exit=$?"').trim()
    check(!fromRunner.includes('term-smoke'), 'RUN-22 A2: the runner\'s own network does not reach the shell\'s server (127.0.0.1:3000 from the runner)', fromRunner.slice(0, 120))
    const routedOk = connectLines().filter(e => e.port === 3000 && e.result === 'ok').length
    check(routedOk >= 2, 'RUN-22: both opened it through the port router (port_router.connect ok)', `${routedOk} ok on 3000`)
    const before = Number(inContainer(markerProcesses('term-smoke')).trim())
    await term.type('exit')
    const ended = await waitFor('the shell\'s end', async () => !(await shellRunning(ts)), 15_000, 200).catch(() => false)
    const left = await waitFor('the server\'s end', () => { const n = Number(inContainer(markerProcesses('term-smoke')).trim()); return n === 0 ? 'none' : false }, 10_000, 200).catch(() => 'some')
    term.off()
    check(ended && before >= 1 && left === 'none', 'RUN-22 A3: exit in the shell ends it and its server (no process of it left)', `shell ended: ${ended}, server processes ${before} before, ${left} after`)
    check(shellSockets() === 0, 'RUN-22 A3: the shell\'s inbound socket is gone', `${shellSockets()} socket(s)`)
    await owner.invoke('browser-pane:navigate', panel, 'http://localhost:3000')
    const closed = await waitFor('the "nothing listens" page', async () => {
      const title = await owner.invoke('browser-pane:evaluate', panel, 'document.title').catch(() => '') as string
      return title === 'Port 3000' ? title : ''
    }, 15_000, 250).catch(() => '')
    const closedText = closed ? String(await owner.invoke('browser-pane:evaluate', panel, 'document.body.innerText').catch(() => '')).trim() : ''
    check(closed === 'Port 3000' && closedText === nothingListensText(3000), 'RUN-22 A3: after the exit the panel gets the "nothing listens" page for 3000', `${closed || 'no such page'}: ${closedText.slice(0, 90)}`)
    measurements.run22 = { panelTitle, agentTitle: lineOf(agentLook.results[1] ?? '', 'Title'), serverProcessesBefore: before, closedTitle: closed }
    await owner.invoke('browser-pane:destroy', panel).catch(() => {})

    // -----------------------------------------------------------------------------------------------------------
    // 5. A3: two sessions on port 3000
    console.log('5. two sessions run a dev server on port 3000 each (A3)')
    const s2 = await newSession('dev-server-smoke-s2')
    const s3 = await newSession('dev-server-smoke-s3')
    const s4 = await newSession('dev-server-smoke-s4')
    const s2First = await turn(s2, 'Start your dev server on 3000 and open it.', [startDevServer(3000, 'dev-smoke-s2'), guide, browse('navigate http://localhost:3000')])
    const s3First = await turn(s3, 'Start your dev server on 3000 and open it.', [startDevServer(3000, 'dev-smoke-s3'), guide, browse('navigate http://localhost:3000')])
    const s2Again = await turn(s2, 'Open your dev server again.', [guide, browse('navigate http://localhost:3000')])
    const s4Look = await turn(s4, 'Open http://localhost:3000.', [guide, browse('navigate http://localhost:3000')])
    const titles = {
      s2: lineOf(s2First.results[2] ?? '', 'Title'),
      s3: lineOf(s3First.results[2] ?? '', 'Title'),
      s2Again: lineOf(s2Again.results[1] ?? '', 'Title'),
      s4: lineOf(s4Look.results[1] ?? '', 'Title'),
    }
    measurements.port3000 = titles
    check([s2First, s3First, s2Again, s4Look].every(t => t.outcome === 'complete'), 'A3: the four turns completed', [s2First, s3First, s2Again, s4Look].map(t => t.outcome ?? 'running').join(', '))
    check(titles.s2 === 'Dev server dev-smoke-s2', 'A3: the first session\'s browser gets its own server on 3000', titles.s2)
    check(titles.s3 === 'Dev server dev-smoke-s3', 'A3: the second session\'s browser gets its own server on 3000', titles.s3)
    check(titles.s2Again === 'Dev server dev-smoke-s2', 'A3: the first session\'s browser still gets its own after the second started (its own first)', titles.s2Again)
    check(titles.s4 === 'Dev server dev-smoke-s3', 'A3: a session with no dev server gets the newest one on 3000', titles.s4)
    const s2Hits = hits(await devOutput(s2, 'dev-smoke-s2')).filter(l => l.startsWith('hit GET / ')).length
    const s3Hits = hits(await devOutput(s3, 'dev-smoke-s3')).filter(l => l.startsWith('hit GET / ')).length
    check(s2Hits === 2 && s3Hits === 2, 'A3: each dev server got exactly the page loads meant for it', `s2 ${s2Hits}, s3 ${s3Hits}`)
    await shoot(s2, 'a3-session-2-port-3000').catch(() => null)
    await shoot(s3, 'a3-session-3-port-3000').catch(() => null)

    // -----------------------------------------------------------------------------------------------------------
    // 6. A2: a thread's app
    console.log('6. a thread starts the project\'s app, opens it and reports its screenshot (A2)')
    // The runner made the clone's project at start (RUN-03)
    const projects = await owner.invoke('projects:get', workspaceId) as Array<{ config: { id: string; slug: string; workingDirectory?: string } }>
    const project = projects.find(p => p.config.workingDirectory === WORKDIR)?.config
      ?? await owner.invoke('projects:create', workspaceId, { name: 'Dev server smoke app', workingDirectory: WORKDIR }) as { id: string; slug: string }
    await owner.invoke('projects:saveEnvironment', workspaceId, project.slug, { basePort: THREAD_BASE_PORT, runCommand: `bun ${DEV_SERVER_PATH} $PORT dev-smoke-thread` })
    await owner.invoke('threads:setSettings', { enabled: true, exploreOnFirstOpen: false })
    await owner.invoke('threads:updateProjectSettings', workspaceId, project.id, { startPolicy: 'start' })
    // The coordinator is offered none of the thread's tools (bash, run_app, browser_tool, report_to_project), so its
    // own requests never take a thread step: they get the final reply
    const threadSteps: ScriptedToolCall[] = [
      { toolPattern: /(?:^|__)start_thread$/i, arguments: { title: 'Show the home page', task: 'Run the app with run_app, open its home page in the browser, take a screenshot named home and report it.' } },
      { toolPattern: /(?:^|__)run_app$/i, arguments: {} },
      guide,
      browse(`navigate http://localhost:${THREAD_BASE_PORT}`),
      browse('screenshot --name home'),
      { toolPattern: /(?:^|__)report_to_project$/i, arguments: { outcome: 'finished', summary: 'The app runs and its home page shows.', did: 'Ran the app, opened its home page and took a screenshot.', screenshots: [] } },
    ]
    const threadModel = await load(threadSteps)
    const navigateStep = threadSteps[3] as { arguments: Record<string, unknown>; before?: () => Promise<void> }
    navigateStep.before = async () => {
      const port = /answers at http:\/\/localhost:(\d+)/.exec(threadModel.toolResult(1) ?? '')?.[1]
      if (port) navigateStep.arguments.command = `navigate http://localhost:${port}`
    }
    const reportStep = threadSteps[5] as { arguments: Record<string, unknown>; before?: () => Promise<void> }
    reportStep.before = async () => {
      const saved = lineOf(threadModel.toolResult(4) ?? '', 'Saved')
      if (saved) reportStep.arguments.screenshots = [saved]
    }
    await owner.invoke('threads:sendMessage', workspaceId, project.id, 'Start one thread: run the app, open its home page and report a screenshot of it.')
    type ThreadRow = { id: string; title: string; sessionId?: string; lastReport?: { report: { outcome: string; screenshots?: string[] } } }
    const reported = await waitFor('the thread\'s report', async () => {
      const state = await owner.invoke('threads:getProject', workspaceId, project.id) as { threads: ThreadRow[] }
      return state.threads.find(t => t.lastReport) ?? false
    }, 300_000, 1000).catch(() => null)
    const runApp = threadModel.toolResult(1) ?? ''
    measurements.threadApp = { runApp: runApp.split('\n')[0], navigate: lineOf(threadModel.toolResult(3) ?? '', 'Title'), screenshots: reported?.lastReport?.report.screenshots ?? [] }
    check(/^Your app runs and answers at http:\/\/localhost:\d+/.test(runApp), 'A2: run_app says the thread\'s app answers (through the port router)', runApp.split('\n')[0] ?? 'no run_app result')
    check(lineOf(threadModel.toolResult(3) ?? '', 'Title') === 'Dev server dev-smoke-thread', 'A2: the thread\'s browser opens its app', lineOf(threadModel.toolResult(3) ?? '', 'Title') || (threadModel.toolResult(3) ?? '').slice(0, 160))
    const listed = reported?.lastReport?.report.screenshots ?? []
    const kept = listed.filter(path => inContainer(`test -s '${path.replace(/'/g, '')}' && echo yes`).trim() === 'yes')
    check(reported?.lastReport?.report.outcome === 'finished' && listed.length >= 1 && kept.length === listed.length, 'A2: the thread\'s report lists its page screenshot, copied into the Library', reported ? `${reported.lastReport!.report.outcome}, ${listed.length} screenshot(s), ${kept.length} on disk` : 'no report in 300 s')
    if (reported) await owner.invoke('threads:stopApp', workspaceId, project.id, reported.id).catch(() => {})

    // -----------------------------------------------------------------------------------------------------------
    // 7. A1 with DeepSeek, in its own steps; then a member's terminal server (RUN-22)
    if (opts.model === 'deepseek') {
      console.log('7. A1 with DeepSeek, asked in plain words; then a server a member started in its terminal (RUN-22)')
      await load([])
      const deepseek = 'deepseek-dev-server-smoke'
      await owner.invoke('LLM_Connection:save', { slug: deepseek, name: 'DeepSeek', providerType: 'pi', authType: 'api_key', createdAt: Date.now() })
      const saved = await owner.invoke('settings:setupLlmConnection', { slug: deepseek, credential: process.env.DEEPSEEK_API_KEY, piAuthProvider: 'deepseek' }) as { success: boolean; error?: string }
      if (!saved?.success) throw new Error(`settings:setupLlmConnection failed: ${redact(saved?.error ?? 'unknown error')}`)
      const ds = await newSession('dev-server-smoke-deepseek', deepseek, DEEPSEEK_MODEL)
      const asked = await turn(ds, [
        `Start the dev server of this repository with your dev_server tool, using exactly this command: bun ${DEV_SERVER_PATH} 5174 dev-smoke-deepseek.`,
        'Then open http://localhost:5174 with the browser tool, take a screenshot of the home page and tell me its title.',
      ].join(' '), null, 300)
      measurements.deepseekTurnSeconds = asked.seconds
      check(asked.outcome === 'complete', 'DeepSeek A1: the turn completed', `${asked.outcome ?? 'still running'} ${asked.error} (${asked.seconds} s)`.trim())
      const stored = (await owner.invoke('sessions:getMessages', ds) as { messages?: Stored[] })?.messages ?? []
      const tools = stored.filter(m => m.role === 'tool')
      const commandOf = (m: Stored) => String(Array.isArray(m.toolInput?.command) ? (m.toolInput!.command as string[]).join(' ') : m.toolInput?.command ?? '')
      const devCall = tools.find(m => /dev_server$/.test(m.toolName ?? '') && commandOf(m).includes('dev-smoke-deepseek'))
      const navigated = tools.find(m => BROWSER_TOOL.test(m.toolName ?? '') && /localhost:5174/.test(commandOf(m)) && /Title: Dev server dev-smoke-deepseek/.test(m.toolResult ?? ''))
      const shot = tools.find(m => BROWSER_TOOL.test(m.toolName ?? '') && /\bscreenshot\b/.test(commandOf(m)))
      const reply = [...stored].reverse().find(m => m.role === 'assistant' && (m.content ?? '').trim())?.content ?? ''
      measurements.deepseekSteps = tools.map(m => `${m.toolName} ${commandOf(m).slice(0, 80)}`)
      check(!!devCall, 'DeepSeek A1: it started the server with dev_server', devCall ? commandOf(devCall) : `steps: ${tools.map(m => m.toolName).join(', ')}`)
      check(!!navigated, 'DeepSeek A1: its browser opened http://localhost:5174 and got the page', navigated ? lineOf(navigated.toolResult ?? '', 'Title') : 'no such step')
      check(!!shot, 'DeepSeek A1: it took a screenshot', shot ? (shot.toolResult ?? '').split('\n')[0] ?? '' : 'no screenshot step')
      check(reply.includes('dev-smoke-deepseek'), 'DeepSeek A1: its reply names the page title', redact(reply).replace(/\s+/g, ' ').slice(0, 200))
      const dsShot = await shoot(ds, 'deepseek-localhost-5174').catch(() => ({ bytes: 0, file: null }))
      check(dsShot.bytes > 5_000, 'DeepSeek A1: the browser shows the page', `${dsShot.bytes} bytes${dsShot.file ? ` at ${dsShot.file}` : ''}`)

      // RUN-22: the member starts a server in the session's terminal; DeepSeek is asked in plain words to open it
      const dsTerm = await memberTerminal(ds)
      await dsTerm.type(terminalServer(5175, 'term-deepseek'))
      await dsTerm.type(waitListening(5175))
      const dsUp = await dsTerm.until(/^(up|down)-42$/m)
      dsTerm.off()
      check(dsUp === 'up-42', 'DeepSeek RUN-22: the member\'s terminal server listens on 5175', dsUp || 'no answer in 30 s')
      const askedTerm = await turn(ds, 'I started a web server in my terminal on port 5175. Open http://localhost:5175 in the browser and tell me the page title.', null, 300)
      measurements.deepseekTerminalTurnSeconds = askedTerm.seconds
      check(askedTerm.outcome === 'complete', 'DeepSeek RUN-22: the turn completed', `${askedTerm.outcome ?? 'still running'} ${askedTerm.error} (${askedTerm.seconds} s)`.trim())
      const stored2 = (await owner.invoke('sessions:getMessages', ds) as { messages?: Stored[] })?.messages ?? []
      const lastUser = stored2.map(m => m.role).lastIndexOf('user')
      const tools2 = stored2.slice(lastUser + 1).filter(m => m.role === 'tool')
      const opened = tools2.find(m => BROWSER_TOOL.test(m.toolName ?? '') && /localhost:5175/.test(commandOf(m)) && /Title: Terminal server term-deepseek/.test(m.toolResult ?? ''))
      const reply2 = [...stored2].reverse().find(m => m.role === 'assistant' && (m.content ?? '').trim())?.content ?? ''
      measurements.deepseekTerminalSteps = tools2.map(m => `${m.toolName} ${commandOf(m).slice(0, 80)}`)
      check(!!opened, 'DeepSeek RUN-22: its browser opened http://localhost:5175 and got the terminal server\'s page', opened ? lineOf(opened.toolResult ?? '', 'Title') : `steps: ${tools2.map(m => `${m.toolName} ${commandOf(m).slice(0, 60)}`).join('; ')}`)
      check(reply2.includes('term-deepseek'), 'DeepSeek RUN-22: its reply names the page title', redact(reply2).replace(/\s+/g, ' ').slice(0, 200))
      const dsShot2 = await shoot(ds, 'deepseek-terminal-5175').catch(() => ({ bytes: 0, file: null }))
      check(dsShot2.bytes > 3_000, 'DeepSeek RUN-22: the browser shows the page', `${dsShot2.bytes} bytes${dsShot2.file ? ` at ${dsShot2.file}` : ''}`)
    }

    // -----------------------------------------------------------------------------------------------------------
    // 8. The log
    console.log('8. the runner\'s log')
    const log = runnerLog()
    const attempts = connectLines()
    const results = [...new Set(attempts.map(e => String(e.result)))].sort()
    measurements.portRouter = Object.fromEntries(results.map(r => [r, attempts.filter(e => e.result === r).length]))
    check(['no_listener', 'ok', 'origin'].every(r => results.includes(r)), 'each router attempt is logged as port_router.connect (ok, no_listener, origin seen)', JSON.stringify(measurements.portRouter))
    const routerLines = log.split('\n').filter(l => l.includes('"event":"port_router.'))
    check(routerLines.length > 0 && !routerLines.some(l => /in\.sock|\/probe|nexgile-inbound|localhost:|http:/.test(l)), 'the router\'s lines hold ports and reasons, never a socket path or URL', `${routerLines.length} lines`)
    const leaked = secrets.filter(s => s && log.includes(s)).length
    check(leaked === 0, 'no token, credential or key in the runner\'s log', leaked ? `${leaked} found` : '')
  } catch (error) {
    check(false, 'dev-server-smoke', redact((error as Error).message))
  } finally {
    client?.destroy()
    if (model) await (model as ScriptedLlmServer).close().catch(() => {})
    if (opts.keep) console.log(`the container is kept: ${container} (docker rm -f ${container}; docker volume rm ${volume})`)
    else {
      docker(['rm', '-f', container])
      docker(['volume', 'rm', '-f', volume])
    }
    if (canary) await canary.close().catch(() => {})
    if (gateway) await gateway.close().catch(() => {})
    if (platform) await platform.stop().catch(() => {})
    if (gh) await gh.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }

  const failed = checks.filter(c => !c.ok).length
  const passed = checks.length - failed
  if (opts.json) writeFileSync(opts.json, `${JSON.stringify({ image: opts.image, imageId, model: opts.model, at: new Date().toISOString(), passed, failed, checks, measurements }, null, 2)}\n`)
  console.log(`dev-server-smoke: ${passed} passed, ${failed} failed`)
  console.log(`[dev-server-smoke] ${JSON.stringify(measurements)}`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
