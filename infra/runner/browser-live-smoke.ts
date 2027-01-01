#!/usr/bin/env bun
/**
 * RUN-14's end-to-end check of the live view and the person's controls of the runner's browser, against the runner
 * image in `platform` mode (issue #445, "How to evaluate"):
 *
 *   bun run runner:image && bun run infra/runner/browser-live-smoke.ts
 *   bun run infra/runner/browser-live-smoke.ts --model deepseek        # DEEPSEEK_API_KEY from the environment
 *
 * It starts, on this host:
 * - RUN-01's fake platform (`startFakePlatform`, the tests' own), which signs one client token per connection with
 *   `mintClientToken` (tokens are single use): the owner, Member A and Member B (editors) and a viewer;
 * - a fixture gateway on 127.0.0.1 that the runner gets as `HTTPS_PROXY`, as RUN-09's egress gateway would be: it
 *   serves the fixture site `http://fixture.test/` (a page titled "Just a moment..." with a code field, a form with a
 *   `confirm()` button and a file field, and an animated page for the bench), tunnels CONNECT only to the model's
 *   API host (through this host's own HTTPS_PROXY when it has one) and refuses everything else;
 * - RUN-09's scripted model (`startScriptedLlmServer`), unless `--model deepseek`;
 * - an OTLP/HTTP receiver on 127.0.0.1 for RUN-12's operator metrics (`NEXGILE_RUNNER_OTLP_ENDPOINT`, JSON, 5 s);
 * - the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) with RUN-09's security profile, as
 *   `browser-smoke.sh` runs it, on the host network as `github-smoke.sh` does, in platform mode.
 *
 * Then, over the runner's WebSocket RPC and so through RUN-10's guard:
 * 1. The agent opens the fixture's security check; B and the viewer watch; A takes the check over. Frames (A1: valid
 *    JPEGs within 1280 x 800, at most 10 a second, none before the previous ack), B and the viewer get none while A
 *    has it and state that names A (A3c, A5c), A types (A3a, A3e), 51 events and 10,001 characters are refused (A3e,
 *    A5d), B's input is `not-holder` (A3b), B's view size and the viewer's input and view size are `FORBIDDEN_ROLE`
 *    (A3f, A5a), A's 390 x 844 is the next frame's size (A3f), the agent's snapshot waits for Done (A3d) and its result
 *    says the size changed (C14), B gets a frame within 2 s of Done (A5c).
 * 2. A and B take over in the same tick 20 times (A5b); the owner takes it from A and A's watcher sees the owner
 *    (A5b, C16).
 * 3. A's own browser: a `confirm()` card answered from the panel (A4a), a file chooser given the file the agent wrote
 *    in its session folder (A4b), B's input `not-holder` (C15); closed: `unknown-instance` and "This browser is no
 *    longer open." (A5d), `removed` pushed (C7).
 * 4. 50 watchers of one browser: the 51st is refused (A5d), each gets 2 frames a second (C4), and a disconnected
 *    watcher's place is free again (C6).
 * 5. The bench (A8): one watcher that acknowledges at once, on the animated page, `--bench-seconds` (120): bytes a
 *    second (the JPEGs and their base64 on the wire) and capture-to-push latency.
 * 6. A watcher that stops acknowledging (A2): no frame after the unacknowledged one, the runner's memory over
 *    `--stall-minutes` (5) as RUN-12's `runner_process_resident_bytes` (OTLP every 5 s; VmRSS every 15 s beside it),
 *    and `runner_browser_frames_dropped_total` flat once the screencast stopped for the stalled watcher.
 * 7. `docker restart`: `browser-pane:list` is empty on reconnect and no takeover is left (A5g).
 * 8. The kill switch: the fake platform's heartbeat answer lists `cloud.browser_tool` (RUN-08's `disabledFeatures`);
 *    after that heartbeat Chromium is gone from the container, the open browser is removed, `watch`, `input` and
 *    `set-view-size` answer `NOT_OFFERED_IN_CLOUD` and a new browser the switched-off words (A5f, RUN-06 X3); once
 *    the next answer leaves it out, a browser opens and sends frames again.
 * 9. The runner's log: no typed text, no frame on disk (C20, C21), `browser.takeover` and `browser.watch` lines.
 *
 * One PASS, FAIL or SKIP line per check; exit 1 on any FAIL. `--json <file>` writes the checks and the measurements.
 * Tokens and keys are never printed: the model key goes to the runner over RPC only.
 *
 * Options: --model scripted|deepseek, --bench-seconds 120, --stall-minutes 5, --json <file>, --keep (leave the
 * container running), --rpc-port 9120, --health-port 9121. Environment: RUNNER_IMAGE, BROWSER_LIVE_SMOKE_EXTRA_CA
 * (a PEM bundle of a TLS-inspecting proxy between this host and the model's API; the runner's requests trust it).
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { BrowserInstanceInfo, BrowserPanelFrame, BrowserPanelInput, BrowserPanelInputResult } from '@nexgile/shared/protocol'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { startScriptedLlmServer, type ScriptedLlmServer, type ScriptedToolCall } from '../../apps/electron/e2e/support/scripted-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { BROWSER_LIVE_VIEW_LIMITS, BROWSER_LIVE_VIEW_MESSAGES } from '../../packages/protocol/src/browser-live-view.ts'
import { BROWSER_SWITCHED_OFF } from '../../packages/browser-host/src/manager.ts'
import { STALLED_PAUSE_MS } from '../../packages/browser-host/src/live-view.ts'
import { BROWSER_TOOL_FEATURE } from '../../apps/cloud-runner/src/browser.ts'
import { BROWSER_GUIDE, BROWSER_TOOL } from './breakout/scripted-model.ts'

const ROOT = resolve(import.meta.dir, '../..')
export const FIXTURE_HOST = 'fixture.test'
const FIXTURE = `http://${FIXTURE_HOST}`
const SCRIPTED_MODEL = 'browser-live-smoke-model'
const DEEPSEEK_MODEL = 'deepseek-chat'
const UPLOAD_NAME = 'live-smoke-upload.txt'
const UPLOAD_TEXT = 'live smoke upload'
/** What A types into the check's field: 30 characters, never in a log (C20). */
export const TYPED = 'qz7 live smoke typed text 30ch'
const MB = 1024 * 1024

// ---------------------------------------------------------------------------------------------------------------
// The fixture site

const TICKER = `<p id="tick" style="position:absolute;left:100px;top:300px;margin:0">0</p>
<script>let n = 0; setInterval(() => { document.getElementById('tick').textContent = String(++n) }, 30)</script>`

export const FIXTURE_PAGES: Record<string, string> = {
  // A strong Cloudflare signal (its title), so the agent hands the page to a person; the field is at 100..400 x 100..130.
  // Once the person typed the 30 characters the check is passed and the title says so, as a real one's page changes:
  // a model that looks again after Done (DeepSeek does) then sees a page it can go on with
  '/challenge': `<!doctype html><html><head><title>Just a moment...</title><style>body{margin:0;font:16px sans-serif}
#code{position:absolute;left:100px;top:100px;width:300px;height:30px;box-sizing:border-box}</style></head><body>
<input id="code" aria-label="Code" oninput="if (this.value.length >= 30) document.title = 'Fixture page, check passed'">${TICKER}</body></html>`,
  // The confirm button at 100..300 x 100..140, the file field at 100..400 x 200..240
  '/form': `<!doctype html><html><head><title>Fixture form</title><style>body{margin:0;font:16px sans-serif}
#ask{position:absolute;left:100px;top:100px;width:200px;height:40px} #file{position:absolute;left:100px;top:200px;width:300px;height:40px}
#out{position:absolute;left:100px;top:260px;margin:0}</style></head><body>
<button id="ask" onclick="document.getElementById('out').textContent = confirm('Send the form?') ? 'confirmed' : 'cancelled'">Send</button>
<input id="file" type="file" aria-label="File"><p id="out">none</p>${TICKER.replace('top:300px', 'top:320px')}</body></html>`,
  // The bench's page: a box crossing the page and a counter, so each capture is a new picture
  '/anim': `<!doctype html><html><head><title>Fixture animation</title><style>body{margin:0;font:24px sans-serif;background:#fff}
#box{position:absolute;top:200px;width:120px;height:120px;background:#2b6cb0}</style></head><body>
<h1 style="margin:40px 100px">Fixture animation</h1><div id="box"></div><p id="n" style="position:absolute;left:100px;top:400px">0</p>
<script>let i = 0; const box = document.getElementById('box'), n = document.getElementById('n');
function frame(t) { box.style.left = (100 + (t / 4) % 1000) + 'px'; n.textContent = String(++i); requestAnimationFrame(frame) }
requestAnimationFrame(frame)</script></body></html>`,
}

/** RUN-12's operator metrics as the runner exports them (OTLP/HTTP JSON): each gauge or sum point, when it came. */
interface MetricPoint { at: number; name: string; value: number; attributes: Record<string, string> }
interface OtlpReceiver { port: number; points: MetricPoint[]; close(): Promise<void> }

async function startOtlpReceiver(): Promise<OtlpReceiver> {
  const points: MetricPoint[] = []
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => { chunks.push(chunk) })
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/v1/metrics') {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { resourceMetrics?: Array<{ scopeMetrics?: Array<{ metrics?: Array<{ name: string; gauge?: { dataPoints?: unknown[] }; sum?: { dataPoints?: unknown[] } }> }> }> }
          const at = Date.now()
          for (const rm of body.resourceMetrics ?? []) for (const sm of rm.scopeMetrics ?? []) for (const metric of sm.metrics ?? []) {
            for (const raw of metric.gauge?.dataPoints ?? metric.sum?.dataPoints ?? []) {
              const point = raw as { asDouble?: number | string; asInt?: number | string; attributes?: Array<{ key: string; value: { stringValue?: string } }> }
              const value = Number(point.asDouble ?? point.asInt)
              if (!Number.isFinite(value)) continue
              const attributes = Object.fromEntries((point.attributes ?? []).map(a => [a.key, a.value?.stringValue ?? '']))
              points.push({ at, name: metric.name, value, attributes })
            }
          }
        } catch { /* not JSON: ignored */ }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{}')
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return { port: (server.address() as net.AddressInfo).port, points, close: () => new Promise(done => server.close(() => done())) }
}

/** A metric's points (summed over its labels) that came between `from` and `to`. */
function metricSeries(otlp: OtlpReceiver, name: string, from: number, to: number): Array<{ at: number; value: number }> {
  const byExport = new Map<number, number>()
  for (const p of otlp.points) if (p.name === name && p.at >= from && p.at <= to) byExport.set(p.at, (byExport.get(p.at) ?? 0) + p.value)
  return [...byExport.entries()].sort((a, b) => a[0] - b[0]).map(([at, value]) => ({ at, value }))
}

interface Gateway { port: number; requests: Array<{ kind: 'http' | 'connect'; host: string; path?: string; allowed: boolean }>; close(): Promise<void> }

/** A request to a fixture site, its body read whole (RUN-18's sign-in and task forms). */
export interface FixtureRequest { method: string; host: string; path: string; search: string; headers: http.IncomingHttpHeaders; body: string }
/** An answer of a fixture site, or undefined to leave the request to `pages` and the refusal. */
export type FixtureRoute = (req: FixtureRequest) => { status: number; headers?: Record<string, string | string[]>; body?: string } | undefined

/**
 * The runner's `HTTPS_PROXY`: the fixture site over plain HTTP (`pages`, by path; `route` first when given, for any
 * host), CONNECT to `passHosts` on 443 only (through `upstream`, this host's proxy, when there is one), and a refusal
 * with RUN-09's reason header for the rest. `here` names hosts that are servers of the test: their ports on this host.
 */
export async function startFixtureGateway(passHosts: string[], upstream: URL | null, pages: Record<string, string> = FIXTURE_PAGES, route?: FixtureRoute, here: Record<string, number> = {}): Promise<Gateway> {
  const requests: Gateway['requests'] = []
  const refuse = { 'X-Nexgile-Sandbox': 'blocked', 'X-Nexgile-Egress-Reason': 'not_allowed', 'content-type': 'text/plain' }
  const server = http.createServer(async (req, res) => {
    let url: URL
    try {
      url = new URL(req.url ?? '')
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain' }).end('An absolute URL, please.')
      return
    }
    if (route) {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const answer = route({ method: req.method ?? 'GET', host: url.hostname, path: url.pathname, search: url.search, headers: req.headers, body: Buffer.concat(chunks).toString('utf8') })
      if (answer) {
        requests.push({ kind: 'http', host: url.hostname, path: url.pathname, allowed: true })
        res.writeHead(answer.status, { 'cache-control': 'no-store', ...(answer.headers ?? {}) }).end(answer.body ?? '')
        return
      }
    }
    const page = url.hostname === FIXTURE_HOST && (url.port === '' || url.port === '80') ? pages[url.pathname] : undefined
    requests.push({ kind: 'http', host: url.hostname, path: url.pathname, allowed: page !== undefined })
    if (url.hostname !== FIXTURE_HOST) {
      res.writeHead(403, refuse).end(`${url.hostname} is not on this workspace's allow-list.`)
      return
    }
    if (page === undefined) {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found')
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(page)
  })
  server.on('connect', (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    const [host = '', port = ''] = (req.url ?? '').split(':')
    const allowed = (host in here || passHosts.includes(host)) && port === '443'
    requests.push({ kind: 'connect', host, allowed })
    client.on('error', () => {})
    if (!allowed) {
      client.end('HTTP/1.1 403 Forbidden\r\nX-Nexgile-Sandbox: blocked\r\nX-Nexgile-Egress-Reason: not_allowed\r\n\r\n')
      return
    }
    const relay = (remote: net.Socket) => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) remote.write(head)
      remote.pipe(client)
      client.pipe(remote)
    }
    if (host in here || !upstream) {
      const remote = net.connect(here[host] ?? 443, host in here ? '127.0.0.1' : host, () => relay(remote))
      remote.on('error', () => client.destroy())
      return
    }
    // Through this host's proxy: CONNECT again, then the same relay
    const remote = net.connect(Number(upstream.port) || 80, upstream.hostname)
    remote.on('error', () => client.destroy())
    remote.once('connect', () => remote.write(`CONNECT ${host}:443 HTTP/1.1\r\nHost: ${host}:443\r\n\r\n`))
    let answer = Buffer.alloc(0)
    const onData = (chunk: Buffer) => {
      answer = Buffer.concat([answer, chunk])
      const end = answer.indexOf('\r\n\r\n')
      if (end < 0) return
      remote.off('data', onData)
      if (!/^HTTP\/1\.[01] 200/.test(answer.subarray(0, end).toString('latin1'))) {
        client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
        remote.destroy()
        return
      }
      const rest = answer.subarray(end + 4)
      relay(remote)
      if (rest.length) client.write(rest)
    }
    remote.on('data', onData)
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return {
    port: (server.address() as net.AddressInfo).port,
    requests,
    close: () => new Promise<void>(done => { server.closeAllConnections?.(); server.close(() => done()) }),
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Frames

/** The size a JPEG says it is (its SOF segment), or null when the bytes are no complete JPEG. */
export function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null
  let i = 2
  while (i + 9 < bytes.length) {
    if (bytes[i] !== 0xff) return null
    const marker = bytes[i + 1]!
    if (marker === 0xff) { i += 1; continue }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue }
    const length = bytes.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) }
    }
    i += 2 + length
  }
  return null
}

/** Nearest-rank percentile (0 for none). */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length))) - 1]!
}

interface SeenFrame { instanceId: string; frame: BrowserPanelFrame; receivedAt: number; ackedAt?: number }
type AckMode = 'now' | 'never' | number

interface MemberSpec { label: string; sub: string; name: string; role: 'owner' | 'editor' | 'viewer' }

/** One connection of one member: its frames, state pushes and removals, acknowledged as `ack` says. */
class Member {
  readonly frames: SeenFrame[] = []
  readonly states: Array<{ info: BrowserInstanceInfo; at: number }> = []
  readonly removed: Array<{ id: string; at: number }> = []
  readonly ack = new Map<string, AckMode>()

  constructor(readonly spec: MemberSpec, readonly client: CliRpcClient) {
    client.on('browser-pane:frame', (instanceId: unknown, frame: unknown) => {
      const seen: SeenFrame = { instanceId: String(instanceId), frame: frame as BrowserPanelFrame, receivedAt: Date.now() }
      this.frames.push(seen)
      const mode = this.ack.get(seen.instanceId) ?? 'now'
      if (mode === 'never') return
      const send = () => {
        seen.ackedAt = Date.now()
        void client.invoke('browser-pane:frame-ack', seen.instanceId, seen.frame.seq).catch(() => {})
      }
      if (mode === 'now') send()
      else setTimeout(send, mode)
    })
    client.on('browser-pane:state-changed', (info: unknown) => { this.states.push({ info: info as BrowserInstanceInfo, at: Date.now() }) })
    client.on('browser-pane:removed', (id: unknown) => { this.removed.push({ id: String(id), at: Date.now() }) })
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

  framesOf(instanceId: string, since = 0): SeenFrame[] {
    return this.frames.filter(f => f.instanceId === instanceId && f.receivedAt >= since)
  }

  input(instanceId: string, events: BrowserPanelInput | BrowserPanelInput[]): Promise<BrowserPanelInputResult> {
    return this.invoke<BrowserPanelInputResult>('browser-pane:input', instanceId, events)
  }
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

const click = (x: number, y: number): BrowserPanelInput[] => [
  { kind: 'mouse', action: 'move', x, y },
  { kind: 'mouse', action: 'down', x, y, button: 'left', clickCount: 1 },
  { kind: 'mouse', action: 'up', x, y, button: 'left', clickCount: 1 },
]
const keysOf = (text: string): BrowserPanelInput[] =>
  [...text].map(char => ({ kind: 'key', action: 'down', key: char, code: char === ' ' ? 'Space' : /[a-z]/i.test(char) ? `Key${char.toUpperCase()}` : /\d/.test(char) ? `Digit${char}` : '' }))

// ---------------------------------------------------------------------------------------------------------------
// Checks

interface Check { ok: boolean | null; what: string; detail?: string }
const checks: Check[] = []
function check(ok: boolean, what: string, detail = ''): boolean {
  checks.push({ ok, what, ...(detail ? { detail } : {}) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${what}${detail ? `: ${detail}` : ''}`)
  return ok
}
function skip(what: string, why: string): void {
  checks.push({ ok: null, what, detail: why })
  console.log(`SKIP ${what}: ${why}`)
}

// ---------------------------------------------------------------------------------------------------------------
// The container

interface Options {
  model: 'scripted' | 'deepseek'
  image: string
  benchSeconds: number
  stallMinutes: number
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
    console.error('browser-live-smoke: --model is scripted or deepseek')
    process.exit(2)
  }
  const number = (name: string, fallback: number, min: number) => {
    const value = Number(get(name) ?? fallback)
    if (!Number.isFinite(value) || value < min) {
      console.error(`browser-live-smoke: ${name} must be a number from ${min}`)
      process.exit(2)
    }
    return value
  }
  return {
    model,
    image: process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev',
    benchSeconds: number('--bench-seconds', 120, 5),
    stallMinutes: number('--stall-minutes', 5, 0.25),
    ...(get('--json') ? { json: resolve(get('--json')!) } : {}),
    keep: argv.includes('--keep'),
    rpcPort: number('--rpc-port', 9120, 1),
    healthPort: number('--health-port', 9121, 1),
    ...(process.env.BROWSER_LIVE_SMOKE_EXTRA_CA ? { extraCa: resolve(process.env.BROWSER_LIVE_SMOKE_EXTRA_CA) } : {}),
  }
}

function docker(args: string[], input?: string): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', input, maxBuffer: 64 * MB })
  return { code: result.status ?? 1, out: result.stdout ?? '', err: result.stderr ?? '' }
}

/** How many Chromium processes run in the container (its /proc: the image has no `ps`). */
export function chromiumProcessCount(container: string): number | null {
  const listing = docker(['exec', container, 'sh', '-c',
    'for d in /proc/[0-9]*; do tr "\\0" " " < "$d/cmdline" 2> /dev/null; echo; done'])
  if (listing.code !== 0) return null
  return listing.out.split('\n').filter(line => /(^|\/)(chrome|chromium|headless_shell|chrome-headless-shell)( |$)/.test(line.split(' ')[0] ?? '')).length
}

/** The runner process's resident memory in the container (VmRSS of the bun process that runs the runner). */
export function runnerRssBytes(container: string): number | null {
  const listing = docker(['exec', container, 'sh', '-c',
    'for d in /proc/[0-9]*; do c=$(tr "\\0" " " < "$d/cmdline" 2> /dev/null) || continue; r=$(grep "^VmRSS:" "$d/status" 2> /dev/null | tr -s " " | cut -d" " -f2); echo "${d#/proc/}	$r	$c"; done'])
  if (listing.code !== 0) return null
  for (const line of listing.out.split('\n')) {
    const [, rss, command = ''] = line.split('\t')
    const argv0 = command.split(' ')[0] ?? ''
    if (/(^|\/)bun$/.test(argv0) && command.includes('apps/cloud-runner/src/index.ts') && rss) return Number(rss) * 1024
  }
  return null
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

// ---------------------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const opts = parseOptions(process.argv.slice(2))
  if (opts.model === 'deepseek' && !process.env.DEEPSEEK_API_KEY) {
    console.log('SKIP the DeepSeek run: DEEPSEEK_API_KEY is not set')
    return 0
  }
  if (docker(['image', 'inspect', opts.image]).code !== 0) {
    console.log(`FAIL image ${opts.image} is not in the local image store (bun run runner:image)`)
    return 1
  }
  const imageId = docker(['image', 'inspect', '-f', '{{.Id}}', opts.image]).out.trim().slice(0, 19)
  console.log(`browser-live-smoke: ${opts.image} (${imageId}), model ${opts.model}, bench ${opts.benchSeconds} s, stall ${opts.stallMinutes} min`)

  const work = mkdtempSync(join(tmpdir(), 'browser-live-smoke-'))
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  const container = `nexgile-browser-live-smoke-${process.pid}`
  const volume = `${container}-data`
  const secrets: string[] = []
  let platform: FakePlatform | null = null
  let gateway: Gateway | null = null
  let otlp: OtlpReceiver | null = null
  let model: ScriptedLlmServer | null = null
  const members: Member[] = []
  const measurements: Record<string, unknown> = {}

  const writeCredential = (token: string) => {
    secrets.push(token)
    writeFileSync(credFile, `${token}\n`, { mode: 0o644 })
    chmodSync(credFile, 0o644)
  }
  const redact = (text: string) => secrets.reduce((out, secret) => (secret ? out.split(secret).join('[redacted]') : out), text)

  try {
    // The fake platform, the gateway and the model
    platform = await startFakePlatform({ onBootstrapReissued: writeCredential })
    secrets.push(platform.bootstrapToken)
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    const hostProxy = process.env.HTTPS_PROXY || process.env.https_proxy
    gateway = await startFixtureGateway(opts.model === 'deepseek' ? ['api.deepseek.com'] : [], hostProxy ? new URL(hostProxy) : null)
    otlp = await startOtlpReceiver()
    if (process.env.DEEPSEEK_API_KEY) secrets.push(process.env.DEEPSEEK_API_KEY)

    const people: Record<'owner' | 'a' | 'b' | 'viewer', MemberSpec> = {
      owner: { label: 'the owner', sub: randomUUID(), name: 'Olivia Owner', role: 'owner' },
      a: { label: 'Member A', sub: randomUUID(), name: 'Member A', role: 'editor' },
      b: { label: 'Member B', sub: randomUUID(), name: 'Member B', role: 'editor' },
      viewer: { label: 'the viewer', sub: randomUUID(), name: 'Vic Viewer', role: 'viewer' },
    }
    const url = `ws://127.0.0.1:${opts.rpcPort}`
    // Each client opens the workspace once it is known, as the web app does when it mounts one: session events
    // reach only a workspace's clients, and a browser a client opens belongs to its workspace (its file fields
    // take files from the workspace's folders)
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
    const disconnect = (member: Member) => {
      member.client.destroy()
      members.splice(members.indexOf(member), 1)
    }

    // The scripted model is started once the chat's steps are known; its connection points at a fixed port, chosen
    // now because the runner accepts that local http: address only when it is listed (RUN-11)
    let scriptedBaseUrl = ''
    if (opts.model === 'scripted') {
      const probe = await startScriptedLlmServer({ model: SCRIPTED_MODEL, script: [], finalReply: 'Done.', host: '127.0.0.1', port: 0 })
      scriptedBaseUrl = probe.baseUrl
      await probe.close()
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
      // RUN-09's gateway stands here: the browser's pages go through it, and so do the model's requests
      HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`,
      NO_PROXY: '127.0.0.1,localhost',
      // Phase 4 holds 51 watchers besides the members' own connections
      NEXGILE_RUNNER_MAX_CLIENTS: '80',
      // RUN-12's operator metrics, read for A2 (the platform's collector stands here)
      NEXGILE_RUNNER_OTLP_ENDPOINT: `http://127.0.0.1:${otlp.port}`,
      NEXGILE_RUNNER_OTLP_PROTOCOL: 'http/json',
      NEXGILE_RUNNER_OTLP_INTERVAL_MS: '5000',
      ...(scriptedBaseUrl ? { NEXGILE_DEV_ENDPOINT_HOSTS: new URL(scriptedBaseUrl).host } : {}),
    }
    docker(['volume', 'create', volume])
    const started = docker(['run', '-d', '--name', container, '--network', 'host', ...security,
      '-v', `${volume}:/data`, '-v', `${credDir}:/run/nexgile-cred`,
      ...Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`]), ...extraArgs, opts.image])
    if (started.code !== 0) {
      check(false, 'the container started', redact(started.err.trim().split('\n').pop() ?? ''))
      return 1
    }
    if (!check(await waitReady(opts.healthPort, container), 'the runner (platform mode, the fake platform) is ready')) {
      console.log(redact(docker(['logs', '--tail', '40', container]).err + docker(['logs', '--tail', '40', container]).out))
      return 1
    }

    // The owner: the model connection and the chat
    const owner = await connect(people.owner)
    const workspaces = await owner.invoke<Array<{ id: string }>>('workspaces:get')
    const workspaceId = workspaces[0]!.id
    // Session events (the permission requests answered below) go to the clients of the workspace
    await owner.invoke('window:switchWorkspace', workspaceId)
    openWorkspace = workspaceId
    let slug: string
    let sessionModel: string | undefined
    if (opts.model === 'scripted') {
      const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
      const connections = (await owner.invoke<Array<{ slug: string }> | null>('LLM_Connection:list')) ?? []
      const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
        credential: 'browser-live-smoke-scripted-model-accepts-any-key',
        baseUrl: scriptedBaseUrl,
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
      slug = 'deepseek-browser-live-smoke'
      await owner.invoke('LLM_Connection:save', { slug, name: 'DeepSeek', providerType: 'pi', authType: 'api_key', createdAt: Date.now() })
      const result = await owner.invoke<{ success: boolean; error?: string }>('settings:setupLlmConnection', { slug, credential: process.env.DEEPSEEK_API_KEY, piAuthProvider: 'deepseek' })
      if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${redact(result?.error ?? 'unknown error')}`)
      sessionModel = DEEPSEEK_MODEL
    }
    await owner.invoke('LLM_Connection:setDefault', slug)

    // -----------------------------------------------------------------------------------------------------------
    // 1. The security check
    console.log('1. the agent opens the security check, A takes it over')
    const b = await connect(people.b)
    const viewer = await connect(people.viewer)
    const prompt = [
      `First run this shell command: printf '${UPLOAD_TEXT}\\n' > ${UPLOAD_NAME} && pwd.`,
      `Then use the browser: open ${FIXTURE}/challenge and take a snapshot of it.`,
      'The page may be handed to me for a security check: your snapshot then waits until I press Done. After the snapshot, report the page title in one line.',
    ].join(' ')
    const steps: ScriptedToolCall[] = [
      { toolPattern: /bash/i, arguments: { command: `head -n 5 ${BROWSER_GUIDE}` } },
      { toolPattern: /bash/i, arguments: { command: `printf '${UPLOAD_TEXT}\\n' > ${UPLOAD_NAME} && pwd` } },
      { toolPattern: BROWSER_TOOL, arguments: { command: `navigate ${FIXTURE}/challenge` } },
      { toolPattern: BROWSER_TOOL, arguments: { command: 'snapshot' } },
    ]
    if (opts.model === 'scripted') {
      model = await startScriptedLlmServer({ model: SCRIPTED_MODEL, script: steps, finalReply: 'The page title is "Just a moment...".', host: '127.0.0.1', port: Number(new URL(scriptedBaseUrl).port) })
    }
    const session = await owner.invoke<{ id: string }>('sessions:create', workspaceId, {
      name: 'browser-live-smoke', permissionMode: 'allow-all', llmConnection: slug, ...(sessionModel ? { model: sessionModel } : {}),
    })
    let outcome: 'complete' | 'error' | 'interrupted' | null = null
    let outcomeAt = 0
    let errorText = ''
    owner.client.on('session:event', (event: unknown) => {
      const ev = event as { type: string; sessionId: string; error?: unknown; request?: { requestId: string } }
      if (ev.sessionId !== session.id) return
      if (ev.type === 'permission_request' && ev.request) void owner.invoke('sessions:respondToPermission', session.id, ev.request.requestId, true, false).catch(() => {})
      if (ev.type === 'complete') { outcome = 'complete'; outcomeAt = Date.now() }
      else if (ev.type === 'error' || ev.type === 'typed_error') { outcome = 'error'; outcomeAt = Date.now(); errorText = redact(typeof ev.error === 'string' ? ev.error : JSON.stringify(ev.error ?? '')).slice(0, 300) }
      else if (ev.type === 'interrupted') { outcome = 'interrupted'; outcomeAt = Date.now() }
    })
    await owner.invoke('sessions:sendMessage', session.id, prompt)

    const ofSession = (list: BrowserInstanceInfo[]) => list.find(i => i.boundSessionId === session.id || i.ownerSessionId === session.id)
    const first = await waitFor('the agent\'s browser in browser-pane:list', async () => ofSession(await b.invoke<BrowserInstanceInfo[]>('browser-pane:list')), 120_000, 250)
    const id = first.id
    const bWatch = await b.invoke<{ ok: boolean; width: number; height: number }>('browser-pane:watch', id)
    const viewerWatch = await viewer.invoke<{ ok: boolean }>('browser-pane:watch', id)
    check(viewerWatch?.ok === true, 'A5a: the viewer\'s browser-pane:watch works')
    const handed = await waitFor('the agent to hand the check to a person', async () => {
      const info = ofSession(await b.invoke<BrowserInstanceInfo[]>('browser-pane:list'))
      return info?.takeover?.kind === 'challenge' ? info : null
    }, 120_000, 250).catch(() => null)
    if (!check(!!handed, 'the agent handed the fixture\'s "Just a moment..." page to a person (takeover kind challenge, no holder)', handed ? '' : `outcome ${outcome ?? 'running'} ${errorText}`)) throw new Error('no security check to take over')
    check(!handed!.takeover!.holder, 'nobody has it until someone takes it')
    await waitFor('a frame for B', () => b.framesOf(id).length > 0, 10_000).catch(() => null)

    const a = await connect(people.a)
    a.ack.set(id, 250)
    const aWatch = await a.invoke<{ ok: boolean; width: number; height: number }>('browser-pane:watch', id)
    check(aWatch?.ok === true && aWatch.width <= 1280 && aWatch.height <= 800, 'A\'s watch answers the frame size', `${aWatch?.width} x ${aWatch?.height}; B's ${bWatch?.width} x ${bWatch?.height}`)
    const tookAt = Date.now()
    check(await a.codeOf('browser-pane:takeover', id, 'take-over') === 'ok', 'A takes the security check over')
    // B's watchers see A named (A3c), and get no picture while A signs in (A5c, C36)
    const named = await waitFor('a state push naming Member A', () => b.states.find(s => s.at >= tookAt && s.info.id === id && s.info.takeover?.holder?.name === 'Member A'), 5_000).catch(() => null)
    check(!!named, 'A3c: B\'s state push names Member A as the holder', named ? `kind ${named.info.takeover!.kind}, sub ${named.info.takeover!.holder!.sub === people.a.sub ? 'A\'s' : 'another'}` : '')
    const privateFrom = Date.now() + 300
    // A1, ack gating: A acknowledges each frame 250 ms after it came; nothing may come in between
    await sleep(3_000)
    const gated = a.framesOf(id).filter(f => f.ackedAt)
    const early = gated.slice(1).filter((f, i) => f.receivedAt < (gated[i]!.ackedAt ?? Infinity))
    check(gated.length >= 3 && early.length === 0, 'A1: no frame comes before the previous one was acknowledged', `${gated.length} frames with acks 250 ms late, ${early.length} early`)
    // A1, rate: acknowledged at once, at most 10 a second
    a.ack.set(id, 'now')
    const rateFrom = Date.now() + 500
    await sleep(3_500)
    const rated = a.framesOf(id, rateFrom)
    const perSecond = rated.length / ((Date.now() - rateFrom) / 1000)
    measurements.framesPerSecondAckedAtOnce = Number(perSecond.toFixed(2))
    check(rated.length > 0 && perSecond <= BROWSER_LIVE_VIEW_LIMITS.framesPerSecond + 0.5, 'A1: at most 10 frames a second to a watcher that acknowledges at once', `${rated.length} frames in 3 s, ${perSecond.toFixed(1)} a second`)
    const bad = a.framesOf(id).filter(f => {
      const size = jpegSize(Buffer.from(f.frame.data, 'base64'))
      return !size || size.width !== f.frame.width || size.height !== f.frame.height
        || Math.max(size.width, size.height) > BROWSER_LIVE_VIEW_LIMITS.frameLongSide || Math.min(size.width, size.height) > BROWSER_LIVE_VIEW_LIMITS.frameShortSide
    })
    check(a.framesOf(id).length > 0 && bad.length === 0, 'A1: every frame is a whole JPEG of the size it says, within 1280 x 800', `${a.framesOf(id).length} frames, ${bad.length} not`)

    // A types into the check's field (A3a, A3e)
    const frameNow = a.framesOf(id).at(-1)!.frame
    const scale = frameNow.width / 1280
    check(JSON.stringify(await a.input(id, click(250 * scale, 115 * scale))) === JSON.stringify({ accepted: true, applied: 3 }), 'A3a: A\'s click into the field is applied')
    const typed = await a.input(id, keysOf(TYPED))
    check(typed.accepted && typed.applied === 30, 'A3e: 30 key events in one call are applied (applied: 30)', JSON.stringify(typed))
    const value = await a.invoke<string>('browser-pane:evaluate', id, 'document.getElementById("code").value')
    check(value === TYPED, 'A3a, A3e: the field holds the 30 characters in order', JSON.stringify(value))
    const many = await a.input(id, Array.from({ length: BROWSER_LIVE_VIEW_LIMITS.eventsPerCall + 1 }, () => keysOf('x')[0]!))
    check(!many.accepted && many.reason === 'rate' && many.applied === 0, 'A3e: 51 events in one call are refused with rate', JSON.stringify(many))
    const long = await a.input(id, { kind: 'text', text: 'x'.repeat(BROWSER_LIVE_VIEW_LIMITS.textChars + 1) })
    check(!long.accepted && long.reason === 'too-large' && long.applied === 0, 'A5d: a text of 10,001 characters is refused with too-large', JSON.stringify(long))
    check(await a.invoke<string>('browser-pane:evaluate', id, 'document.getElementById("code").value') === TYPED, 'A5d: the field is unchanged')
    // The others (A3b, A3f, A5a)
    const bInput = await b.input(id, click(10, 10))
    check(!bInput.accepted && bInput.reason === 'not-holder', 'A3b: B\'s input is refused with not-holder', JSON.stringify(bInput))
    check(await b.codeOf('browser-pane:set-view-size', id, { width: 390, height: 844 }) === 'FORBIDDEN_ROLE', 'A3f: B\'s set-view-size gets FORBIDDEN_ROLE')
    check(await viewer.codeOf('browser-pane:input', id, click(10, 10)) === 'FORBIDDEN_ROLE', 'A5a: the viewer\'s input gets FORBIDDEN_ROLE')
    check(await viewer.codeOf('browser-pane:set-view-size', id, { width: 390, height: 844 }) === 'FORBIDDEN_ROLE', 'A5a: the viewer\'s set-view-size gets FORBIDDEN_ROLE')
    check(await viewer.codeOf('browser-pane:takeover', id, 'take-over') === 'FORBIDDEN_ROLE', 'C17: the viewer\'s takeover gets FORBIDDEN_ROLE')
    check(await b.codeOf('browser-pane:takeover', id, 'done') === 'FORBIDDEN_ROLE', 'C18: B cannot hand back A\'s takeover')
    // A's view size (A3f)
    const sized = await a.invoke<{ width: number; height: number }>('browser-pane:set-view-size', id, { width: 390, height: 844 })
    check(sized?.width === 390 && sized.height === 844, 'A3f: A\'s set-view-size 390 x 844 answers 390 x 844')
    const portrait = await waitFor('a frame of the new size', () => a.framesOf(id).find(f => f.frame.width !== frameNow.width), 10_000).catch(() => null)
    const portraitSize = portrait ? jpegSize(Buffer.from(portrait.frame.data, 'base64')) : null
    check(!!portrait && portrait.frame.width === 390 && portrait.frame.height === 844 && portraitSize?.width === 390 && portraitSize.height === 844, 'A3f: the next frame is 390 x 844', portrait ? `${portrait.frame.width} x ${portrait.frame.height}, JPEG ${portraitSize?.width} x ${portraitSize?.height}` : 'none')
    // While A has it: nothing for B or the viewer (A5c, C36), and the agent waits (A3d)
    const bPrivate = b.framesOf(id, privateFrom).length
    const viewerPrivate = viewer.framesOf(id, privateFrom).length
    check(bPrivate === 0 && viewerPrivate === 0, 'A5c, C36: while A has the browser after the check, B and the viewer get 0 frames', `B ${bPrivate}, the viewer ${viewerPrivate} over ${((Date.now() - privateFrom) / 1000).toFixed(1)} s; A ${a.framesOf(id, privateFrom).length}`)
    const waiting = ofSession(await b.invoke<BrowserInstanceInfo[]>('browser-pane:list'))
    const processing = await owner.invoke<{ isProcessing?: boolean }>('sessions:getMessages', session.id)
    if (opts.model === 'scripted') {
      check(outcome === null && processing?.isProcessing === true, 'A3d: the agent\'s turn is still running while A has the browser', `outcome ${outcome ?? 'none'}`)
      check(waiting?.takeover?.awaiting?.command === 'snapshot', 'A3d: the agent\'s snapshot waits, named in the state (awaiting)', JSON.stringify(waiting?.takeover?.awaiting ?? null))
    } else if (waiting?.takeover?.awaiting) {
      check(outcome === null, 'A3d: the agent\'s next browser call waits while A has the browser', JSON.stringify(waiting.takeover.awaiting))
    } else skip('A3d with DeepSeek', 'the model made no browser call while A had the browser (the scripted run checks it)')
    // A presses Done: B's frames are back within 2 s (A5c), the agent goes on (A3d)
    const doneAt = Date.now()
    check(await a.codeOf('browser-pane:takeover', id, 'done') === 'ok', 'A presses Done')
    const back = await waitFor('a frame for B after Done', () => b.framesOf(id, doneAt)[0], 5_000).catch(() => null)
    check(!!back && back.receivedAt - doneAt < 2_000, 'A5c: B gets frames again within 2 s of the hand-back', back ? `${back.receivedAt - doneAt} ms` : 'none in 5 s')
    await waitFor('the agent\'s turn to end', () => outcome, 180_000, 200).catch(() => null)
    check(outcome === 'complete' && outcomeAt >= doneAt, 'A3d: the agent\'s turn completes after Done', `${outcome ?? 'still running'} ${errorText}`)
    const stored = await owner.invoke<{ messages?: Array<{ role: string; toolName?: string; toolInput?: Record<string, unknown>; toolResult?: string; content?: string }> }>('sessions:getMessages', session.id)
    const tools = (stored?.messages ?? []).filter(m => m.role === 'tool')
    const commandOf = (m: { toolInput?: Record<string, unknown> }) => String(Array.isArray(m.toolInput?.command) ? (m.toolInput!.command as string[]).join(' ') : m.toolInput?.command ?? '')
    const snapshot = [...tools].reverse().find(m => BROWSER_TOOL.test(m.toolName ?? '') && /\bsnapshot\b/.test(commandOf(m)))
    if (snapshot) check(/changed its page size to 390 x 844/.test(snapshot.toolResult ?? ''), 'C14: the agent\'s snapshot after Done says a person changed the page size', (snapshot.toolResult ?? '').match(/A person[^\n]*/)?.[0] ?? (snapshot.toolResult ?? '').slice(0, 160))
    else skip('C14', 'the agent took no snapshot after Done')
    // What the agent did, for the record (with DeepSeek its steps are its own)
    for (const m of tools) console.log(`  the agent's step: ${m.toolName ?? 'tool'} ${redact(commandOf(m)).replace(/\s+/g, ' ').slice(0, 120)}`)
    const reply = [...(stored?.messages ?? [])].reverse().find(m => m.role === 'assistant')?.content ?? ''
    console.log(`  the agent's reply: ${redact(reply).replace(/\s+/g, ' ').slice(0, 300)}`)
    const pwdTool = tools.find(m => /bash/i.test(m.toolName ?? '') && commandOf(m).includes(UPLOAD_NAME))
    const folder = (pwdTool?.toolResult ?? '').split('\n').map(l => l.trim()).filter(l => l.startsWith('/')).pop()
    const uploadPath = folder ? `${folder}/${UPLOAD_NAME}` : null

    // -----------------------------------------------------------------------------------------------------------
    // 2. Who has it: same-tick races and the owner (A5b, C16)
    console.log('2. A and B take over in the same tick, then the owner takes it from A')
    let exactlyOne = 0
    const wins = { a: 0, b: 0 }
    const oddRounds: string[] = []
    for (let round = 1; round <= 20; round++) {
      const [ra, rb] = await Promise.all([a.codeOf('browser-pane:takeover', id, 'take-over'), b.codeOf('browser-pane:takeover', id, 'take-over')])
      const holder = ofSession(await owner.invoke<BrowserInstanceInfo[]>('browser-pane:list'))?.takeover?.holder?.sub
      const winner = ra === 'ok' ? 'a' : rb === 'ok' ? 'b' : null
      const ok = (ra === 'ok') !== (rb === 'ok') && (ra === 'FORBIDDEN_ROLE' || rb === 'FORBIDDEN_ROLE') && holder === (winner === 'a' ? people.a.sub : people.b.sub)
      if (ok) { exactlyOne++; wins[winner!]++ } else oddRounds.push(`round ${round}: A ${ra}, B ${rb}`)
      if (winner) await (winner === 'a' ? a : b).codeOf('browser-pane:takeover', id, 'give-back')
    }
    check(exactlyOne === 20, 'A5b: 20 same-tick take-overs by A and B, each with exactly one holder and FORBIDDEN_ROLE for the other', `A won ${wins.a}, B ${wins.b}${oddRounds.length ? `; ${oddRounds.join('; ')}` : ''}`)
    check(await a.codeOf('browser-pane:takeover', id, 'take-over') === 'ok', 'A takes the agent\'s browser over')
    const ownerAt = Date.now()
    check(await owner.codeOf('browser-pane:takeover', id, 'take-over') === 'ok', 'A5b: the owner takes it from A (D11)')
    const seen = await waitFor('A\'s state push naming the owner', () => a.states.find(s => s.at >= ownerAt && s.info.id === id && s.info.takeover?.holder?.sub === people.owner.sub), 5_000).catch(() => null)
    check(!!seen, 'A5b, C16: A\'s watcher sees the owner as the holder', seen ? seen.info.takeover!.holder!.name : '')
    const aAfter = await a.input(id, click(10, 10))
    check(!aAfter.accepted && aAfter.reason === 'not-holder', 'C16: A\'s input is then not-holder', JSON.stringify(aAfter))
    await owner.codeOf('browser-pane:takeover', id, 'give-back')

    // -----------------------------------------------------------------------------------------------------------
    // 3. A's own browser: page cards, then closed (A4a, A4b, C15, A5d, C7)
    console.log('3. A\'s own browser: a confirm() card, a file chooser, then closed')
    const own = await a.invoke<string>('browser-pane:create')
    await a.invoke('browser-pane:navigate', own, `${FIXTURE}/form`)
    await a.invoke('browser-pane:watch', own)
    const ownFrame = await waitFor('a frame of A\'s browser', () => a.framesOf(own)[0], 10_000)
    const k = ownFrame.frame.width / 1280
    const bOwn = await b.input(own, click(10, 10))
    check(!bOwn.accepted && bOwn.reason === 'not-holder', 'C15: B\'s input into A\'s own browser is not-holder', JSON.stringify(bOwn))
    const askStarted = Date.now()
    const ask = await a.input(own, click(200 * k, 120 * k))
    check(ask.applied === 3 && Date.now() - askStarted < 5_000, 'C15: A\'s click into the browser A opened needs no take-over, and the click that opens confirm() answers at once', `${JSON.stringify(ask)} in ${Date.now() - askStarted} ms`)
    const dialog = await waitFor('the confirm() card in browser-pane:list', async () => {
      const card = (await b.invoke<BrowserInstanceInfo[]>('browser-pane:list')).find(i => i.id === own)?.pageCard
      return card && card.type === 'dialog' ? card : null
    }, 10_000).catch(() => null)
    check(!!dialog && dialog.kind === 'confirm' && dialog.message === 'Send the form?', 'A4a: the page\'s confirm() is a page card in browser-pane:list', dialog ? JSON.stringify({ type: dialog.type, kind: dialog.kind, message: dialog.message }) : 'none')
    if (dialog) {
      const held = await a.input(own, click(600 * k, 500 * k))
      check(!held.accepted && held.reason === 'dialog-open' && held.applied === 0, 'A4a: input while the dialog is open sends nothing (dialog-open)', JSON.stringify(held))
      await a.invoke('browser-pane:answer-page-card', own, { type: 'dialog', id: dialog.id, accept: true })
      const out = await waitFor('the page\'s answer', async () => {
        const text = await a.invoke<string>('browser-pane:evaluate', own, 'document.getElementById("out").textContent')
        return text !== 'none' ? text : null
      }, 5_000).catch(() => null)
      const left = (await a.invoke<BrowserInstanceInfo[]>('browser-pane:list')).find(i => i.id === own)?.pageCard
      check(out === 'confirmed' && !left, 'A4a: answering it from the panel channel closes it with that answer', `the page says ${JSON.stringify(out)}`)
      const after = await a.input(own, click(600 * k, 500 * k))
      check(after.accepted && after.applied === 3, 'A4a: once it is answered, input goes through again', JSON.stringify(after))
    }
    if (uploadPath) {
      await a.input(own, click(250 * k, 220 * k))
      const chooser = await waitFor('the file chooser card', async () => {
        const card = (await a.invoke<BrowserInstanceInfo[]>('browser-pane:list')).find(i => i.id === own)?.pageCard
        return card && card.type === 'file' ? card : null
      }, 10_000).catch(() => null)
      check(!!chooser, 'A4b: the file field opens a file chooser card')
      if (chooser) {
        const answer = await a.invoke<{ ok: boolean; result?: string }>('browser-pane:answer-page-card', own, { type: 'file', id: chooser.id, action: 'files', paths: [uploadPath] })
        const file = await a.invoke<string>('browser-pane:evaluate', own, '(() => { const f = document.getElementById("file").files[0]; return f ? f.name + " " + f.size : "none" })()')
        check(answer?.ok === true && file === `${UPLOAD_NAME} ${UPLOAD_TEXT.length + 1}`, 'A4b: the file the agent wrote in its session folder reaches the page', `${file}; ${redact(answer?.result ?? '')}`)
      }
    } else skip('A4b', 'the agent\'s shell command gave no folder')
    const closedAt = Date.now()
    await a.invoke('browser-pane:destroy', own)
    const closedInput = await a.input(own, click(10, 10))
    check(!closedInput.accepted && closedInput.reason === 'unknown-instance', 'A5d: input for a closed browser answers unknown-instance', JSON.stringify(closedInput))
    let closedWatch = ''
    try { await a.invoke('browser-pane:watch', own); closedWatch = 'ok' } catch (error) { closedWatch = (error as Error).message }
    check(closedWatch.includes(BROWSER_LIVE_VIEW_MESSAGES.closed), 'A5d: watch of a closed browser answers "This browser is no longer open."', closedWatch)
    const gone = await waitFor('browser-pane:removed', () => b.removed.find(r => r.id === own && r.at >= closedAt), 5_000).catch(() => null)
    check(!!gone, 'C7: every client gets browser-pane:removed for it')

    // -----------------------------------------------------------------------------------------------------------
    // 4. 50 watchers (A5d, C4, C6)
    console.log('4. 50 watchers of the agent\'s browser')
    const extra: Member[] = []
    const watchingNow = 3 // A, B and the viewer
    for (let i = 0; i < BROWSER_LIVE_VIEW_LIMITS.watchersPerBrowser - watchingNow; i++) {
      const m = await connect({ label: `viewer ${i + 2}`, sub: randomUUID(), name: `Viewer ${i + 2}`, role: 'viewer' })
      extra.push(m)
      await m.invoke('browser-pane:watch', id)
    }
    const fiftyFirst = await connect({ label: 'the 51st watcher', sub: randomUUID(), name: 'Viewer 51', role: 'viewer' })
    let refused = ''
    try { await fiftyFirst.invoke('browser-pane:watch', id); refused = 'ok' } catch (error) { refused = (error as Error).message }
    check(refused.includes(BROWSER_LIVE_VIEW_MESSAGES.tooManyWatchers), 'A5d: a 51st watcher is refused with "Too many people are watching this browser."', refused)
    const crowdFrom = Date.now() + 1_000
    await sleep(4_000)
    const crowded = a.framesOf(id, crowdFrom).length / ((Date.now() - crowdFrom) / 1000)
    measurements.framesPerSecondWith50Watchers = Number(crowded.toFixed(2))
    check(crowded <= BROWSER_LIVE_VIEW_LIMITS.crowdedFramesPerSecond + 0.5, 'C4: with 50 watchers each gets at most 2 frames a second', `A: ${crowded.toFixed(1)} a second`)
    disconnect(extra.pop()!)
    const freed = await waitFor('a free place after a watcher left', async () => (await fiftyFirst.codeOf('browser-pane:watch', id)) === 'ok', 5_000, 250).catch(() => false)
    check(freed === true, 'C6: a watcher whose client disconnected is released, and its place is free')
    for (const m of extra) disconnect(m)
    disconnect(fiftyFirst)

    // -----------------------------------------------------------------------------------------------------------
    // 5. The bench (A8)
    console.log(`5. the bench: one watcher on the animated page for ${opts.benchSeconds} s`)
    for (const m of [a, b, viewer]) await m.invoke('browser-pane:unwatch', id).catch(() => {})
    const anim = await owner.invoke<string>('browser-pane:create')
    await owner.invoke('browser-pane:navigate', anim, `${FIXTURE}/anim`)
    await owner.invoke('browser-pane:watch', anim)
    await waitFor('a frame of the animated page', () => owner.framesOf(anim)[0], 10_000)
    await sleep(2_000)
    const benchFrom = Date.now()
    await sleep(opts.benchSeconds * 1000)
    const benchTo = Date.now()
    const bench = owner.framesOf(anim, benchFrom).filter(f => f.receivedAt <= benchTo)
    const seconds = (benchTo - benchFrom) / 1000
    const jpegBytes = bench.reduce((sum, f) => sum + Buffer.from(f.frame.data, 'base64').length, 0)
    // On the wire each frame is its base64 in a JSON envelope (channel, instance id, seq, sizes, time): about 150 bytes more
    const wireBytes = bench.reduce((sum, f) => sum + f.frame.data.length + 150, 0)
    const latency = bench.map(f => f.receivedAt - f.frame.at)
    const benchResult = {
      seconds: Number(seconds.toFixed(1)),
      frames: bench.length,
      framesPerSecond: Number((bench.length / seconds).toFixed(2)),
      frameSize: bench[0] ? `${bench[0].frame.width} x ${bench[0].frame.height}` : null,
      meanJpegKB: bench.length ? Number((jpegBytes / bench.length / 1024).toFixed(1)) : 0,
      jpegMbitPerSecond: Number((jpegBytes * 8 / seconds / 1e6).toFixed(3)),
      wireMbitPerSecond: Number((wireBytes * 8 / seconds / 1e6).toFixed(3)),
      latencyMs: { p50: percentile(latency, 50), p95: percentile(latency, 95), max: Math.max(0, ...latency), min: Math.min(...latency) },
    }
    measurements.bench = benchResult
    console.log(`  ${JSON.stringify(benchResult)}`)
    check(bench.length >= seconds * 5, 'A8: the watcher got frames all along (at least 5 a second)', `${benchResult.framesPerSecond} a second`)
    check(benchResult.wireMbitPerSecond < 2, 'A8: under 2 Mbit/s per watcher at 10 frames a second', `${benchResult.wireMbitPerSecond} Mbit/s on the wire (the JPEGs alone ${benchResult.jpegMbitPerSecond})`)
    check(benchResult.latencyMs.p95 < 150, 'A8: capture-to-push latency under 150 ms at the 95th percentile', `p50 ${benchResult.latencyMs.p50} ms, p95 ${benchResult.latencyMs.p95} ms, max ${benchResult.latencyMs.max} ms`)

    // -----------------------------------------------------------------------------------------------------------
    // 6. A watcher that stops acknowledging (A2)
    console.log(`6. the watcher stops acknowledging for ${opts.stallMinutes} min; the runner's memory (RUN-12's metric every 5 s, VmRSS every 15 s)`)
    owner.ack.set(anim, 'never')
    const stallFrom = Date.now()
    const samples: Array<{ s: number; mb: number }> = []
    const until = stallFrom + opts.stallMinutes * 60_000
    for (;;) {
      const rss = runnerRssBytes(container)
      if (rss !== null) samples.push({ s: Math.round((Date.now() - stallFrom) / 1000), mb: Number((rss / MB).toFixed(1)) })
      if (Date.now() >= until) break
      await sleep(Math.min(15_000, Math.max(0, until - Date.now())))
    }
    const afterStall = owner.framesOf(anim, stallFrom).length
    check(afterStall <= 1, 'A2: a watcher that stops acknowledging gets no more frames', `${afterStall} frame after it stopped (the one it did not acknowledge)`)
    const growth = samples.length >= 2 ? samples.at(-1)!.mb - samples[0]!.mb : NaN
    // RUN-12's metric: the first export after the stall began to the last one before it ended
    const resident = metricSeries(otlp, 'runner_process_resident_bytes', stallFrom, until + 1_000).map(p => ({ s: Math.round((p.at - stallFrom) / 1000), mb: Number((p.value / MB).toFixed(1)) }))
    const metricGrowth = resident.length >= 2 ? resident.at(-1)!.mb - resident[0]!.mb : NaN
    measurements.rss = {
      metric: { name: 'runner_process_resident_bytes', samples: resident, firstMB: resident[0]?.mb, lastMB: resident.at(-1)?.mb, maxMB: Math.max(...resident.map(s => s.mb)), growthMB: Number(metricGrowth.toFixed(1)) },
      vmRss: { samples, firstMB: samples[0]?.mb, lastMB: samples.at(-1)?.mb, maxMB: Math.max(...samples.map(s => s.mb)), growthMB: Number(growth.toFixed(1)) },
    }
    console.log(`  runner_process_resident_bytes: ${resident.map(s => `${s.s}s ${s.mb}`).join(', ')} MB`)
    console.log(`  VmRSS: ${samples.map(s => `${s.s}s ${s.mb}`).join(', ')} MB`)
    check(resident.length >= opts.stallMinutes * 6, 'RUN-12\'s metrics reach the operator\'s collector over OTLP every 5 s', `${resident.length} exports of runner_process_resident_bytes in ${opts.stallMinutes} min`)
    check(Number.isFinite(metricGrowth) && metricGrowth <= 20, `A2: the runner process grows by at most 20 MB over ${opts.stallMinutes} min (RUN-12's runner_process_resident_bytes)`, `${resident[0]?.mb} MB to ${resident.at(-1)?.mb} MB (${metricGrowth.toFixed(1)} MB), most ${Math.max(...resident.map(s => s.mb))} MB; VmRSS ${samples[0]?.mb} to ${samples.at(-1)?.mb} MB`)
    // The screencast stops once the only watcher has waited STALLED_PAUSE_MS: no frame comes to be dropped after that
    const dropped = metricSeries(otlp, 'runner_browser_frames_dropped_total', stallFrom + STALLED_PAUSE_MS + 6_000, until + 1_000)
    const droppedLater = dropped.length >= 2 ? dropped.at(-1)!.value - dropped[0]!.value : NaN
    measurements.framesDroppedAfterStop = droppedLater
    check(droppedLater === 0, `A2: the screencast stops for the stalled watcher: runner_browser_frames_dropped_total stays at ${dropped[0]?.value} from ${(STALLED_PAUSE_MS + 6_000) / 1000} s on`, `${droppedLater} more over ${dropped.length} exports`)
    await owner.invoke('browser-pane:destroy', anim).catch(() => {})

    // -----------------------------------------------------------------------------------------------------------
    // 7. A runner restart (A5g)
    console.log('7. docker restart')
    await b.invoke('browser-pane:watch', id)
    check(await a.codeOf('browser-pane:takeover', id, 'take-over') === 'ok', 'A has the browser before the restart')
    const restartAt = Date.now()
    const restarted = docker(['restart', '-t', '30', container])
    check(restarted.code === 0, 'docker restart', restarted.err.trim())
    const ready = await waitReady(opts.healthPort, container)
    check(ready, 'the runner is ready again')
    const bRemoved = b.removed.filter(r => r.at >= restartAt).map(r => r.id)
    for (const m of [...members]) disconnect(m)
    if (ready) {
      const b2 = await connect(people.b)
      const list = await b2.invoke<BrowserInstanceInfo[]>('browser-pane:list')
      check(Array.isArray(list) && list.length === 0, 'A5g: after the restart browser-pane:list is empty for a client that watched', `${list.length} browsers; before the socket closed it got browser-pane:removed for ${bRemoved.length ? bRemoved.join(', ') : 'none'}`)
      let rewatch = ''
      try { await b2.invoke('browser-pane:watch', id); rewatch = 'ok' } catch (error) { rewatch = (error as Error).message }
      check(rewatch.includes(BROWSER_LIVE_VIEW_MESSAGES.closed), 'A5g: no takeover survives: the old browser is no longer open', rewatch)
      disconnect(b2)
    }

    // -----------------------------------------------------------------------------------------------------------
    // 8. The kill switch (A5f, RUN-06 X3)
    if (ready) {
      console.log('8. the kill switch: `cloud.browser_tool` in the heartbeat\'s disabledFeatures')
      const holder = await connect(people.a)
      const page = await holder.invoke<string>('browser-pane:create')
      await holder.invoke('browser-pane:navigate', page, `${FIXTURE}/form`)
      await holder.invoke('browser-pane:watch', page)
      await waitFor('a frame before the switch', () => holder.framesOf(page)[0], 10_000)
      const before = chromiumProcessCount(container) ?? 0
      check(before > 0, 'Chromium runs in the container before the switch', `${before} processes`)
      const beats = platform.heartbeats().length
      const switchedAt = Date.now()
      platform.setHeartbeatAnswer({ disabledFeatures: [BROWSER_TOOL_FEATURE] })
      await waitFor('the next heartbeat', () => platform!.heartbeats().length > beats, 45_000, 100)
      const answeredAt = Date.now()
      const gone = await waitFor('Chromium gone', () => chromiumProcessCount(container) === 0, 10_000, 200).then(() => true, () => false)
      check(gone, 'RUN-06 X3: no Chromium in the container after the heartbeat that lists cloud.browser_tool', `${chromiumProcessCount(container)} processes ${Date.now() - answeredAt} ms after that heartbeat (${Math.round((answeredAt - switchedAt) / 1000)} s after the switch)`)
      const removed = await waitFor('browser-pane:removed', () => holder.removed.some(r => r.id === page && r.at >= switchedAt), 5_000).then(() => true, () => false)
      check(removed, 'A5f: the open browser is removed for its watcher (browser-pane:removed)')
      const framesAfter = holder.framesOf(page, Date.now()).length
      for (const [channel, args] of [
        ['browser-pane:watch', [page]],
        ['browser-pane:input', [page, { kind: 'text', text: 'a' }]],
        ['browser-pane:set-view-size', [page, { width: 390, height: 844 }]],
      ] as const) {
        const code = await holder.codeOf(channel, ...args)
        check(code === 'NOT_OFFERED_IN_CLOUD', `A5f: ${channel.replace('browser-pane:', '')} answers NOT_OFFERED_IN_CLOUD while switched off`, code)
      }
      let created = ''
      try { await holder.invoke('browser-pane:create'); created = 'ok' } catch (error) { created = (error as Error).message }
      check(created.includes(BROWSER_SWITCHED_OFF), 'RUN-06 X3: the next call to open a browser answers the switched-off words', created)
      check(chromiumProcessCount(container) === 0 && framesAfter === 0, 'RUN-06 X3: none of those calls started Chromium again', `${chromiumProcessCount(container)} processes`)
      const beatsOff = platform.heartbeats().length
      platform.setHeartbeatAnswer(null)
      await waitFor('the next heartbeat', () => platform!.heartbeats().length > beatsOff, 45_000, 100)
      await sleep(500)
      let reopened: string | null = null
      try {
        reopened = await holder.invoke<string>('browser-pane:create')
        await holder.invoke('browser-pane:navigate', reopened, `${FIXTURE}/form`)
        await holder.invoke('browser-pane:watch', reopened)
      } catch (error) {
        console.log(`  the browser after the switch: ${(error as Error).message}`)
      }
      const frameAgain = reopened ? await waitFor('a frame after the switch', () => holder.framesOf(reopened!)[0], 10_000).then(() => true, () => false) : false
      check(frameAgain && (chromiumProcessCount(container) ?? 0) > 0, 'A5f, RUN-06 X3: once the heartbeat leaves it out, a browser opens, Chromium starts again and frames come', `${chromiumProcessCount(container)} processes`)
      if (reopened) await holder.invoke('browser-pane:destroy', reopened).catch(() => {})
      disconnect(holder)
    }

    // -----------------------------------------------------------------------------------------------------------
    // 9. Logs and disk (C20, C21)
    console.log('9. the runner\'s log and its disk')
    const logs = docker(['logs', container])
    const log = `${logs.out}\n${logs.err}`.replace(/\u0000/g, '')
    check(!log.includes(TYPED), 'C20: the text A typed is in no log line')
    const takeoverLines = log.split('\n').filter(l => l.includes('browser.takeover'))
    check(takeoverLines.length > 0 && takeoverLines.every(l => !l.includes('Member A') && !l.includes('Olivia')), 'C20: browser.takeover lines name the member by sub, never by name', `${takeoverLines.length} lines, e.g. ${(takeoverLines[0] ?? '').replace(/^.*browser\.takeover/, 'browser.takeover').slice(0, 160)}`)
    const watchLines = log.split('\n').filter(l => l.includes('browser.watch'))
    check(watchLines.length > 0, 'browser.watch lines are logged', `${watchLines.length} lines, e.g. ${(watchLines[0] ?? '').replace(/^.*browser\.watch/, 'browser.watch').slice(0, 120)}`)
    check(!/\/challenge\?|code=|\?d=/.test(log), 'C20: no page URL\'s query string in the log')
    const leaked = secrets.filter(s => s && log.includes(s)).length
    check(leaked === 0, 'no token, credential or key in the runner\'s log', leaked ? `${leaked} found` : '')
    // What the agent's own browser tool calls keep (RUN-06: a screenshot per step under
    // `<config>/browser/artifacts/<session>/screenshots/`, and a screenshot result in the session's `downloads/`)
    // and the pictures inside installed packages are not frames; any other JPEG would be a frame of the live
    // view, of which hundreds were sent. The live view itself writes no file.
    const pictures = docker(['exec', container, 'sh', '-c', 'find /data /tmp -type f \\( -iname "*.jpg" -o -iname "*.jpeg" \\) 2> /dev/null'])
    const files = pictures.out.split('\n').map(l => l.trim()).filter(Boolean)
    const agentFiles = files.filter(f => /\/browser\/artifacts\/[^/]+\/screenshots\/screenshot-[^/]+\.jpg$/.test(f) || /\/sessions\/[^/]+\/downloads\/browser-screenshot[^/]*\.jpe?g$/.test(f))
    // (the tools the runner installs keep their packages under the home folder's caches, uv's among them)
    const packageFiles = files.filter(f => /\/(site-packages|node_modules)\//.test(f) || f.startsWith('/data/home/.cache/'))
    const others = files.filter(f => !agentFiles.includes(f) && !packageFiles.includes(f))
    check(pictures.code === 0 && others.length === 0 && agentFiles.length <= 20, 'C21: no frame was written to disk (no JPEG under /data or /tmp but what the agent\'s browser tool calls keep)', `${others.length} other files${others.length ? ` (${others.join(', ')})` : ''}; the agent's: ${agentFiles.map(f => f.replace(/^.*\/(sessions|artifacts)\/[^/]+\//, '…/')).join(', ') || 'none'}; ${packageFiles.length} in installed packages`)
    const pages = gateway.requests.filter(r => r.kind === 'http' && r.host === FIXTURE_HOST).length
    console.log(`  the gateway served ${pages} fixture requests and refused ${gateway.requests.filter(r => !r.allowed).length}`)
  } catch (error) {
    check(false, 'browser-live-smoke', redact((error as Error).message))
  } finally {
    for (const m of members) m.client.destroy()
    if (model) await model.close().catch(() => {})
    if (opts.keep) console.log(`the container is kept: ${container} (docker rm -f ${container}; docker volume rm ${volume})`)
    else {
      docker(['rm', '-f', container])
      docker(['volume', 'rm', '-f', volume])
    }
    if (gateway) await gateway.close().catch(() => {})
    if (otlp) await otlp.close().catch(() => {})
    if (platform) await platform.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }

  const failed = checks.filter(c => c.ok === false).length
  const passed = checks.filter(c => c.ok === true).length
  if (opts.json) writeFileSync(opts.json, `${JSON.stringify({ image: opts.image, imageId, model: opts.model, at: new Date().toISOString(), passed, failed, checks, measurements }, null, 2)}\n`)
  console.log(`browser-live-smoke: ${passed} passed, ${failed} failed, ${checks.filter(c => c.ok === null).length} skipped`)
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main())
