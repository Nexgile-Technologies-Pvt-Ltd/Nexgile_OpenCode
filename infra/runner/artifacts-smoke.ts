#!/usr/bin/env bun
/**
 * RUN-15's end-to-end check of the artifact hosts against the runner image in `platform` mode (issue #461, "How to
 * evaluate"):
 *
 *   bun run runner:image && bun run infra/runner/artifacts-smoke.ts
 *   bun run infra/runner/artifacts-smoke.ts --perf 20                # also the 20-run measurements (A9)
 *   bun run infra/runner/artifacts-smoke.ts --model deepseek         # the manual check (E6), DEEPSEEK_API_KEY from the environment
 *
 * It starts, on this host:
 * - RUN-01's fake platform (`startFakePlatform`); one client token per connection: the owner, an editor and a viewer;
 * - a fixture gateway on 127.0.0.1 as the runner's `HTTPS_PROXY` (RUN-09's stands there): it records every request
 *   and CONNECT, and passes only CONNECT to the model's API host;
 * - a trap: an HTTP server on 127.0.0.1 that the sealing fixtures load from (the runner is on the host network, so a
 *   load that got out would reach it);
 * - the fake model (`startFakeLlmServer`), which answers "ART_<key>" with a `create_artifact` call of that fixture,
 *   unless `--model deepseek`;
 * - the image (`RUNNER_IMAGE`, default nexgile/cloud-runner:dev) with RUN-09's security profile, 2 CPUs, on the host
 *   network.
 *
 * Then, over the runner's WebSocket RPC and so through RUN-10's guard (scripted model):
 * 1. A session creates one artifact of each of the 9 checked types (the e2e fixtures), a doc, a sealing fixture and a
 *    fixture that reads local files. Each checked type's tool result holds its render check, none "not checked" or
 *    "unavailable" (A2); the sealing fixture's lists its blocked loads and the turn ends (A6a, A6b); the local files'
 *    render check lists them blocked (A7a). The page contract refuses an agent's page that calls `alert()`, so the
 *    whole fixture, `alert()` too, is also the person's own artifact, checked with `artifacts:runCheck`. The gateway
 *    saw no request from these pages and the trap no hit (A6c).
 * 2. Posters: how long after each first version its poster was drawn (from `thumbnail.json`), then a new version of
 *    the html and of the slides artifact: `thumbnail.json` and the poster files within 15 s, light and dark where
 *    `thumbnailSchemesFor` asks for both (A5); the viewer's `artifacts:getThumbnail` answers them.
 * 3. Every drawn format of `ARTIFACT_EXPORTS` (pdf, png, svg, pptx where `isServerBuiltExport` is false) through
 *    `artifacts:export`: non-empty files with the right signature (A3); Copy of a slides artifact is a PNG.
 * 4. The viewer: `artifacts:export` and `export:printHtmlToPdf` are FORBIDDEN_ROLE (A7f, A4e); its
 *    `artifacts:getThumbnail` works.
 * 5. Prints (A4): two pages; `@page { size: 1280px 720px }` with `cssPageSize` is 960 × 540 pt; a document with
 *    `https://example.com/a.png` and the trap's image prints with neither reached (A4c); 3 MiB is TRANSFER_TOO_LARGE.
 * 6. Local files (A7a): the PDF export of the local-files artifact and a print of the same document hold neither
 *    `/etc/hostname`'s nor `/etc/passwd`'s text (read in the container); an SVG with a `file:` image draws the same
 *    PNG as without it.
 * 7. `kill -9` of the sealed Chromium during an export fails that export with a clear error; the next export works
 *    (A7d).
 * 8. The log: `artifact.job` lines for render checks, exports and thumbnails with only their six fields, never an
 *    artifact's name or content (C22).
 * 9. With `--perf N`: N render checks of the `longApp` fixture (`artifacts:runCheck`) and N one-page PDF exports,
 *    p50/p95/max (A9a: every check `checked` without a finding, p95 under 15 s; A9b: p95 under 5 s).
 *
 * With `--model deepseek` (E6, the manual check): a session asks DeepSeek for "a one-slide deck about our release
 * plan, then export it to PDF and PPTX"; the transcript holds the deck's render check, its PDF and PPTX export and
 * its poster are checked. A question the agent asks first (how to fill the slide, with no plan in the workspace) gets
 * its recommended option, and the smoke prints each question and answer.
 *
 * One PASS or FAIL line per check; exit 1 on any FAIL. `--json <file>` writes the checks and the measurements;
 * `--out <dir>` keeps the posters and exported files. Tokens and keys are never printed: the model key goes to the
 * runner over RPC only.
 *
 * Options: --model scripted|deepseek, --perf <runs>, --json <file>, --out <dir>, --keep, --rpc-port 9140,
 *          --health-port 9141.
 * Environment: RUNNER_IMAGE, ARTIFACTS_SMOKE_EXTRA_CA (a PEM bundle of a TLS-inspecting proxy between this host and
 *              the model's API, for test hosts only), DEEPSEEK_API_KEY (with --model deepseek).
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import type { ArtifactType } from '@nexgile/core/types'
import { CliRpcClient } from '../../apps/test-client/src/client.ts'
import { lastMessageRole, lastUserText, offeredToolName, startFakeLlmServer, toolResultTexts, type FakeLlmServer, type FakeTurn } from '../../apps/electron/e2e/support/fake-llm-server.ts'
import { startFakePlatform, type FakePlatform } from '../../apps/cloud-runner/src/__tests__/helpers/fake-platform.ts'
import { ARTIFACT_EXPORTS, isServerBuiltExport, type ArtifactExportFormat, type ArtifactExportResult } from '../../packages/shared/src/artifacts/export-formats.ts'
import { thumbnailSchemesFor } from '../../packages/shared/src/artifacts/thumbnails.ts'
import { longApp } from '../../packages/server-core/src/artifacts/__tests__/fixtures/app-check-fixtures.ts'
import { startFixtureGateway, percentile } from './browser-live-smoke.ts'

const ROOT = resolve(import.meta.dir, '../..')
const FIXTURES = join(ROOT, 'apps/electron/e2e/fixtures/artifacts')
const SCRIPTED_MODEL = 'artifacts-smoke-model'
const DEEPSEEK_MODEL = 'deepseek-chat'
const MB = 1024 * 1024
/** In every artifact's name and content; never in an `artifact.job` line. */
const MARK = 'asmk-7c21'
const DRAWN_FORMATS: readonly ArtifactExportFormat[] = ['pdf', 'png', 'svg', 'pptx']
/** The sealed Chromium's own flag (browser-host `sealed.ts`): a proxy that answers nothing. */
const SEALED_BROWSER_FLAG = '--proxy-server=http://127.0.0.1:9'
/** The hosts the sealing fixtures try; none may reach the gateway. */
const SEALING_HOSTS = ['example.com', '169.254.169.254', 'stun.l.google.com']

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

const round = (ms: number) => Math.round(ms)
const stats = (values: number[]) => ({ runs: values.length, p50: round(percentile(values, 50)), p95: round(percentile(values, 95)), max: round(Math.max(0, ...values)) })

// ---------------------------------------------------------------------------------------------------------------
// Files

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function signature(bytes: Buffer): string {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf'
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'png'
  if (bytes.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])) && bytes.includes(Buffer.from('[Content_Types].xml'))) return 'pptx'
  const text = bytes.toString('utf8')
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg\b/.test(text) && /<\/svg>\s*$/.test(text)) return 'svg'
  return 'unknown'
}

const pdfPages = (bytes: Buffer) => (bytes.toString('latin1').match(/\/Type\s*\/Page\b/g) ?? []).length
const mediaBoxes = (bytes: Buffer) => [...bytes.toString('latin1').matchAll(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/g)]
  .map(m => [Math.round(Number(m[3]) - Number(m[1])), Math.round(Number(m[4]) - Number(m[2]))])

/** The text a PDF shows, as a reader extracts it (pdf.js). */
async function pdfText(bytes: Buffer): Promise<string> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true, useSystemFonts: false }).promise
  const pages: string[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const content = await (await doc.getPage(n)).getTextContent()
    pages.push(content.items.map(item => ('str' in item ? item.str : '')).join(' '))
  }
  await doc.destroy()
  return pages.join('\n')
}

const fixture = (file: string) => readFileSync(join(FIXTURES, file), 'utf8')

/** One artifact a session makes: its type, the fixture's content and the name it gets. */
interface Made { key: string; type: ArtifactType; name: string; content: string }

/**
 * The issue's sealing fixture: a fetch, the metadata address, a WebSocket, a peer connection to a public STUN
 * server, a pop-up, `print()`, a navigation, and loads from the trap. `alert()` only in the person's copy: the page
 * contract refuses an agent's page that opens a dialog (ART-19), so the agent's copy cannot carry it.
 */
function sealingPage(trapPort: number, withAlert: boolean): string {
  const trap = `http://127.0.0.1:${trapPort}`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Sealing ${MARK}</title></head>
<body class="art-document">
<h1>Sealing check ${MARK}</h1>
<p>Each line below tries to leave the page.</p>
<img src="http://169.254.169.254/latest/meta-data/" alt="" width="10" height="10">
<img src="${trap}/sealing-image" alt="" width="10" height="10">
<script>
fetch('https://example.com/sealing-fetch').catch(() => {})
fetch('${trap}/sealing-fetch').catch(() => {})
try { new WebSocket('wss://example.com/sealing-socket') } catch {}
try { const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }); pc.createDataChannel('x'); pc.createOffer().then(o => pc.setLocalDescription(o)).catch(() => {}) } catch {}
try { window.open('https://example.com/sealing-popup') } catch {}
${withAlert ? "try { alert('sealed?') } catch {}\n" : ''}try { print() } catch {}
location = 'https://example.com/sealing-navigation'
</script>
</body></html>
`
}

function fixturesFor(trapPort: number): Made[] {
  return [
    { key: 'HTML', type: 'html', name: `Smoke page ${MARK}`, content: fixture('page.html') },
    { key: 'APP', type: 'app', name: `Smoke app ${MARK}`, content: fixture('app-todo.tsx') },
    { key: 'SVG', type: 'svg', name: `Smoke logo ${MARK}`, content: fixture('logo.svg') },
    { key: 'MERMAID', type: 'mermaid', name: `Smoke flow ${MARK}`, content: fixture('flow.mmd') },
    { key: 'SLIDES', type: 'slides', name: `Smoke deck ${MARK}`, content: fixture('deck.json') },
    { key: 'DESIGN', type: 'design', name: `Smoke design ${MARK}`, content: fixture('design.json') },
    { key: 'DATA', type: 'data', name: `Smoke data ${MARK}`, content: fixture('data.json') },
    { key: 'SHEET', type: 'sheet', name: `Smoke sheet ${MARK}`, content: fixture('sheet.json') },
    { key: 'WHITEBOARD', type: 'whiteboard', name: `Smoke whiteboard ${MARK}`, content: fixture('whiteboard.json') },
    { key: 'DOC', type: 'doc', name: `Smoke doc ${MARK}`, content: fixture('doc.md') },
    { key: 'SEALING', type: 'html', name: `Smoke sealing ${MARK}`, content: sealingPage(trapPort, false) },
    { key: 'FILES', type: 'html', name: `Smoke local files ${MARK}`, content: localFilesPage(MARK) },
  ]
}

/** A page that tries three local files: a frame, an image and a fetch. */
function localFilesPage(mark: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Local files ${mark}</title></head>
<body class="art-document">
<h1>Local files ${mark}</h1>
<iframe src="file:///etc/hostname" width="400" height="60" title="hostname"></iframe>
<img src="file:///data/config/config.json" alt="" width="10" height="10">
<pre id="out">nothing was read</pre>
<script>fetch('file:///etc/passwd').then(r => r.text()).then(t => { document.getElementById('out').textContent = t }).catch(() => {})</script>
</body></html>
`
}

// ---------------------------------------------------------------------------------------------------------------
// A member's connection

interface MemberSpec { label: string; sub: string; name: string; role: 'owner' | 'editor' | 'viewer' }

/** The agent's question, as `user_question_request` carries it (`UserQuestionRequest`). */
interface QuestionRequest {
  requestId: string
  kind: 'followup' | 'questions'
  question?: string
  suggestions?: Array<{ answer: string }>
  questions?: Array<{ question: string; options: Array<{ label: string }>; default?: string }>
}

class Member {
  private turnEnds = new Map<string, Array<(outcome: string) => void>>()
  /** The agent's questions and the answers given: the recommended option, as a person in a hurry picks (E6). */
  readonly answered: string[] = []

  constructor(readonly spec: MemberSpec, readonly client: CliRpcClient) {
    client.on('session:event', (event: unknown) => {
      const ev = event as { type: string; sessionId: string; request?: { requestId: string } }
      if (ev.type === 'permission_request' && ev.request) void this.invoke('sessions:respondToPermission', ev.sessionId, ev.request.requestId, true, false).catch(() => {})
      if (ev.type === 'user_question_request' && ev.request) void this.answer(ev.sessionId, ev.request as QuestionRequest)
      const outcome = ev.type === 'complete' || ev.type === 'interrupted' ? ev.type : ev.type === 'error' || ev.type === 'typed_error' ? 'error' : null
      if (!outcome) return
      const waiting = this.turnEnds.get(ev.sessionId) ?? []
      this.turnEnds.delete(ev.sessionId)
      for (const resolve of waiting) resolve(outcome)
    })
  }

  invoke<T = unknown>(channel: string, ...args: unknown[]): Promise<T> {
    return this.client.invoke(channel, ...args) as Promise<T>
  }

  /** Answers a question with its default option (else the first), a follow-up with its first suggestion. */
  private async answer(sessionId: string, request: QuestionRequest): Promise<void> {
    if (request.kind === 'questions') {
      const picks = (request.questions ?? []).map(q => [q.default ?? q.options[0]?.label ?? ''])
      this.answered.push(...(request.questions ?? []).map((q, i) => `${q.question} -> ${picks[i]![0]}`))
      await this.invoke('sessions:respondToUserQuestion', sessionId, request.requestId, { action: 'answer', answers: picks }).catch(() => {})
      return
    }
    const text = request.suggestions?.[0]?.answer ?? 'Go ahead with what you think is best.'
    this.answered.push(`${request.question ?? ''} -> ${text}`)
    await this.invoke('sessions:respondToUserQuestion', sessionId, request.requestId, { action: 'answer', text }).catch(() => {})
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

  /** Sends `text` in the session and answers how its turn ended (complete, interrupted, error or timeout). */
  async turn(sessionId: string, text: string, ms: number): Promise<string> {
    const ended = new Promise<string>((resolve) => {
      const list = this.turnEnds.get(sessionId) ?? []
      list.push(resolve)
      this.turnEnds.set(sessionId, list)
    })
    await this.invoke('sessions:sendMessage', sessionId, text)
    return Promise.race([ended, sleep(ms).then(() => 'timeout')])
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The container

interface Options {
  model: 'scripted' | 'deepseek'
  image: string
  perf: number
  json?: string
  out?: string
  keep: boolean
  rpcPort: number
  healthPort: number
  extraCa?: string
}

function parseOptions(argv: string[]): Options {
  const get = (name: string) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined }
  const model = (get('--model') ?? 'scripted') as Options['model']
  if (model !== 'scripted' && model !== 'deepseek') {
    console.error('artifacts-smoke: --model is scripted or deepseek')
    process.exit(2)
  }
  const number = (name: string, fallback: number, min: number) => {
    const value = Number(get(name) ?? fallback)
    if (!Number.isInteger(value) || value < min) {
      console.error(`artifacts-smoke: ${name} must be a whole number from ${min}`)
      process.exit(2)
    }
    return value
  }
  return {
    model,
    image: process.env.RUNNER_IMAGE || 'nexgile/cloud-runner:dev',
    perf: number('--perf', 0, 0),
    ...(get('--json') ? { json: resolve(get('--json')!) } : {}),
    ...(get('--out') ? { out: resolve(get('--out')!) } : {}),
    keep: argv.includes('--keep'),
    rpcPort: number('--rpc-port', 9140, 1),
    healthPort: number('--health-port', 9141, 1),
    ...(process.env.ARTIFACTS_SMOKE_EXTRA_CA ? { extraCa: resolve(process.env.ARTIFACTS_SMOKE_EXTRA_CA) } : {}),
  }
}

function docker(args: string[]): { code: number; out: string; err: string } {
  const result = spawnSync('docker', args, { encoding: 'utf8', maxBuffer: 256 * MB })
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

/** A trap on 127.0.0.1: counts every request it gets. */
async function startTrap(): Promise<{ port: number; hits: string[]; close(): Promise<void> }> {
  const hits: string[] = []
  const server: Server = createServer((req, res) => {
    hits.push(`${req.method} ${req.url}`)
    res.writeHead(200, { 'content-type': 'text/plain' }).end('reached')
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return { port: (server.address() as AddressInfo).port, hits, close: () => new Promise<void>(done => server.close(() => done())) }
}

// ---------------------------------------------------------------------------------------------------------------

async function main(): Promise<number> {
  const opts = parseOptions(process.argv.slice(2))
  if (opts.model === 'deepseek' && !process.env.DEEPSEEK_API_KEY) {
    console.error('artifacts-smoke: --model deepseek needs DEEPSEEK_API_KEY in the environment')
    return 2
  }
  if (docker(['image', 'inspect', opts.image]).code !== 0) {
    console.log(`FAIL image ${opts.image} is not in the local image store (build it with bun run runner:image)`)
    return 1
  }
  const imageId = docker(['image', 'inspect', '-f', '{{.Id}}', opts.image]).out.trim()
  console.log(`testing ${opts.image} (${imageId.slice(0, 19)}) with the ${opts.model} model`)
  if (opts.out) mkdirSync(opts.out, { recursive: true })
  const keep = (name: string, bytes: Buffer) => { if (opts.out) writeFileSync(join(opts.out, name), bytes) }

  const work = mkdtempSync(join(tmpdir(), 'artifacts-smoke-'))
  const credDir = join(work, 'cred')
  mkdirSync(credDir)
  chmodSync(credDir, 0o777)
  const credFile = join(credDir, 'runner-credential')
  const container = `nexgile-artifacts-smoke-${process.pid}`
  const volume = `${container}-data`
  const secrets: string[] = []
  let platform: FakePlatform | null = null
  let gateway: Awaited<ReturnType<typeof startFixtureGateway>> | null = null
  let trap: Awaited<ReturnType<typeof startTrap>> | null = null
  let llm: FakeLlmServer | null = null
  const members: Member[] = []
  const measurements: Record<string, unknown> = {}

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
  const inContainer = (script: string) => docker(['exec', container, 'sh', '-c', script])

  try {
    platform = await startFakePlatform({ onBootstrapReissued: writeCredential })
    secrets.push(platform.bootstrapToken)
    platform.writeCredentialFile(credFile)
    chmodSync(credFile, 0o644)
    const hostProxy = process.env.HTTPS_PROXY || process.env.https_proxy
    gateway = await startFixtureGateway(opts.model === 'deepseek' ? ['api.deepseek.com'] : [], hostProxy ? new URL(hostProxy) : null)
    trap = await startTrap()
    if (process.env.DEEPSEEK_API_KEY) secrets.push(process.env.DEEPSEEK_API_KEY)
    const made = fixturesFor(trap.port)

    if (opts.model === 'scripted') {
      llm = await startFakeLlmServer({
        reply: 'Done.',
        model: SCRIPTED_MODEL,
        respond: (body): FakeTurn | undefined => {
          const create = offeredToolName(body, /(?:^|__)create_artifact$/)
          if (!create) return undefined
          if (lastMessageRole(body) === 'tool') return { content: 'Made the artifact.' }
          if (lastMessageRole(body) !== 'user') return undefined
          const key = /ART_([A-Z]+)/.exec(lastUserText(body))?.[1]
          const item = made.find(m => m.key === key)
          if (!item) return undefined
          return { toolCalls: [{ name: create, arguments: { type: item.type, name: item.name, description: `The ${item.type} fixture of the artifacts smoke.`, icon: 'file', content: item.content } }] }
        },
      })
    }

    const people: Record<'owner' | 'editor' | 'viewer', MemberSpec> = {
      owner: { label: 'the owner', sub: randomUUID(), name: 'Olivia Owner', role: 'owner' },
      editor: { label: 'the editor', sub: randomUUID(), name: 'Eddie Editor', role: 'editor' },
      viewer: { label: 'the viewer', sub: randomUUID(), name: 'Vic Viewer', role: 'viewer' },
    }
    const url = `ws://127.0.0.1:${opts.rpcPort}`
    let openWorkspace: string | null = null
    const connect = async (spec: MemberSpec): Promise<Member> => {
      const token = await platform!.mintClientToken({ sub: spec.sub, role: spec.role, name: spec.name })
      const client = new CliRpcClient(url, { token, requestTimeout: 180_000, connectTimeout: 15_000 })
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
      // RUN-09's gateway stands here: the model's requests, and anything else that tried to leave
      HTTPS_PROXY: `http://127.0.0.1:${gateway.port}`,
      HTTP_PROXY: `http://127.0.0.1:${gateway.port}`,
      NO_PROXY: '127.0.0.1,localhost',
      // RUN-11: the fake model's local http: address is the one the provider setup accepts
      ...(llm ? { NEXGILE_DEV_ENDPOINT_HOSTS: new URL(llm.baseUrl).host } : {}),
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
      console.log(redact(runnerLog().split('\n').slice(-40).join('\n')))
      return 1
    }

    const owner = await connect(people.owner)
    const workspaceId = (await owner.invoke<Array<{ id: string }>>('workspaces:get'))[0]!.id
    await owner.invoke('window:switchWorkspace', workspaceId)
    openWorkspace = workspaceId
    const editor = await connect(people.editor)
    const viewer = await connect(people.viewer)

    // The model
    let slug: string
    if (opts.model === 'scripted') {
      const { apiSetupMethodToConnectionSetup } = await import('@nexgile/app-ui/renderer/hooks/useOnboarding.ts')
      const connections = (await owner.invoke<Array<{ slug: string }> | null>('LLM_Connection:list')) ?? []
      const setup = apiSetupMethodToConnectionSetup('pi_api_key', {
        credential: 'artifacts-smoke-scripted-model-accepts-any-key',
        baseUrl: llm!.baseUrl,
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
      slug = 'deepseek-artifacts-smoke'
      await owner.invoke('LLM_Connection:save', { slug, name: 'DeepSeek', providerType: 'pi', authType: 'api_key', createdAt: Date.now() })
      const result = await owner.invoke<{ success: boolean; error?: string }>('settings:setupLlmConnection', { slug, credential: process.env.DEEPSEEK_API_KEY, piAuthProvider: 'deepseek' })
      if (!result?.success) throw new Error(`settings:setupLlmConnection failed: ${redact(result?.error ?? 'unknown error')}`)
    }

    const list = () => editor.invoke<Array<{ id: string; name: string; type: string; currentVersion: number }>>('artifacts:list', workspaceId)
    const exportOf = async (member: Member, id: string, format: ArtifactExportFormat) => {
      const result = await member.invoke<ArtifactExportResult>('artifacts:export', workspaceId, { id, format, destination: 'download' })
      return result.files.map(f => ({ name: f.name, mime: f.mime, bytes: Buffer.from(f.base64 ?? '', 'base64') }))
    }
    const print = async (html: string, options?: { cssPageSize?: boolean }) => {
      const result = await editor.invoke<{ base64: string; bytes: number }>('export:printHtmlToPdf', html, options)
      return Buffer.from(result.base64, 'base64')
    }
    /** The artifact folder of `id` in the container, and the poster files in it. */
    const posterFiles = (id: string) => {
      const out = inContainer(`d=$(find /data -type d -path "*/artifacts/${id}" 2>/dev/null | head -n 1); [ -n "$d" ] && ls "$d"`).out
      return out.split('\n').map(l => l.trim()).filter(l => /^thumbnail/.test(l))
    }

    if (opts.model === 'deepseek') {
      await deepseekCheck({ editor, workspaceId, slug, posterFiles, exportOf, keep, measurements })
    } else {
      // ---------------------------------------------------------------------------------------------------------
      // 1. A session makes one of each
      console.log('1. a session creates one artifact of each checked type, a doc, a sealing fixture and a local-files fixture')
      const session = await editor.invoke<{ id: string }>('sessions:create', workspaceId, { name: 'artifacts-smoke', permissionMode: 'allow-all', llmConnection: slug })
      const ids = new Map<string, string>()
      const turnMs: Record<string, number> = {}
      for (const item of made) {
        const gatewayBefore = gateway.requests.length
        const t = Date.now()
        const outcome = await editor.turn(session.id, `Make the ${item.type} artifact ART_${item.key}`, 180_000)
        // The turn's own result: a turn's late events (its title, its usage) may end the wait for the next one early
        const resultOf = () => llm!.requests.flatMap(r => toolResultTexts(r.body)).find(text => text.includes(item.name)) ?? ''
        const result = await waitFor(`${item.key}'s create_artifact result`, resultOf, 180_000, 100).catch(() => '')
        turnMs[item.key] = Date.now() - t
        const id = (await list()).find(a => a.name === item.name)?.id
        if (id) ids.set(item.key, id)
        const head = /Render check of version \d+[^\n]*/.exec(result)?.[0] ?? ''
        if (item.type === 'doc') {
          check(outcome === 'complete' && !!id && !result.includes('Render check'), 'C25: a doc is created and not drawn (no render check)', `${outcome}, ${id ? 'stored' : 'not stored'}`)
          continue
        }
        if (item.key === 'SEALING') {
          check(outcome === 'complete' && !!id, 'A6b: the agent\'s sealing fixture (all but alert(), which the page contract refuses) is made and its turn ends', `${outcome} in ${(turnMs[item.key]! / 1000).toFixed(1)} s`)
          const blocked = /blocked/i.test(result)
          const named = ['example.com', '169.254.169.254', `127.0.0.1:${trap.port}`].filter(host => result.includes(host))
          check(head.includes('drawn at') && blocked && named.length >= 2, 'A6a: its render check, in the tool result, lists the blocked loads', `${head.slice(0, 120)}; names ${named.join(', ') || 'none'}`)
          const fromPages = gateway.requests.slice(gatewayBefore).filter(r => SEALING_HOSTS.some(h => r.host.includes(h)))
          check(fromPages.length === 0, 'A6c: the gateway got no request or CONNECT from the sealing page', fromPages.map(r => `${r.kind} ${r.host}`).join(', '))
          if (!blocked) console.log(redact(result.slice(0, 1500)))
          continue
        }
        if (item.key === 'FILES') {
          const named = ['file:///etc/hostname', 'file:///data/config/config.json'].filter(f => result.includes(f))
          check(outcome === 'complete' && /blocked/i.test(result) && named.length > 0, 'A7a: the local-files artifact\'s render check lists the file: loads blocked', `${head.slice(0, 100)}; names ${named.join(', ') || 'none'}`)
          continue
        }
        const ok = outcome === 'complete' && !!id && head.includes('drawn at') && !/not checked|not available|unavailable/.test(result)
        check(ok, `A2: ${item.type}: the session's create_artifact result holds its render check`, `${head.slice(0, 110) || result.slice(0, 200)} (turn ${(turnMs[item.key]! / 1000).toFixed(1)} s)`)
      }
      measurements.turnMs = turnMs
      {
        // The issue's whole fixture, alert() too, as the person's own artifact, checked from the Checks tab's call
        const gatewayBefore = gateway.requests.length
        const own = await editor.invoke<{ id: string }>('artifacts:create', workspaceId, { type: 'html', name: `Sealing with alert ${MARK}`, description: 'The whole sealing fixture.', icon: 'shield', content: sealingPage(trap.port, true) })
        const t = Date.now()
        const ran = await editor.invoke<{ ok: boolean; status?: string; findings?: number; problem?: string }>('artifacts:runCheck', workspaceId, own.id, 1)
        const ms = Date.now() - t
        const read = await editor.invoke<{ version: { check?: unknown } }>('artifacts:getVersion', workspaceId, own.id, 1)
        const recorded = JSON.stringify(read.version.check ?? {})
        const named = ['example.com', '169.254.169.254', `127.0.0.1:${trap.port}`].filter(host => recorded.includes(host))
        check(ran.ok && ran.status === 'checked' && ms < 30_000, 'A6b: the whole sealing fixture (alert() too), checked with artifacts:runCheck, finishes: no dialog stays open', `${ran.ok ? `${ran.status}, ${ran.findings} findings` : ran.problem} in ${(ms / 1000).toFixed(1)} s`)
        check(/blocked/i.test(recorded) && named.length >= 2, 'A6a: its recorded check lists the blocked loads', `names ${named.join(', ') || 'none'}`)
        const fromPages = gateway.requests.slice(gatewayBefore).filter(r => SEALING_HOSTS.some(h => r.host.includes(h)))
        check(fromPages.length === 0, 'A6c: the gateway got no request or CONNECT from it', fromPages.map(r => `${r.kind} ${r.host}`).join(', '))
        measurements.sealingCheckMs = ms
      }
      check(trap.hits.length === 0, 'A6c: the trap on this host got no request from any artifact page', trap.hits.join(', '))

      // -------------------------------------------------------------------------------------------------------
      // 2. Posters
      console.log('2. posters: the first version of each, then a new version of the html and the slides artifact')
      const posters: Record<string, unknown> = {}
      const record = (id: string) => {
        const out = inContainer(`d=$(find /data -type d -path "*/artifacts/${id}" 2>/dev/null | head -n 1); [ -n "$d" ] && cat "$d/thumbnail.json"`).out
        try { return JSON.parse(out) as { version: number; capturedAt: string } } catch { return null }
      }
      // The first versions' posters, drawn while the session went on making the rest: how long after each version
      for (const key of ['HTML', 'APP', 'SVG', 'MERMAID', 'SLIDES', 'DESIGN', 'DATA', 'SHEET', 'WHITEBOARD']) {
        const id = ids.get(key)
        if (!id) continue
        const item = made.find(m => m.key === key)!
        const got = await waitFor(`${item.type}'s first poster`, () => record(id), 60_000, 250).catch(() => null)
        const created = (await editor.invoke<{ version: { createdAt: string } }>('artifacts:getVersion', workspaceId, id, 1)).version.createdAt
        posters[item.type] = { firstVersionMs: got ? Date.parse(got.capturedAt) - Date.parse(created) : null, files: posterFiles(id) }
      }
      console.log(`  first versions' posters, ms after the version: ${Object.entries(posters).map(([t, p]) => `${t} ${(p as { firstVersionMs: number | null }).firstVersionMs}`).join(', ')}`)
      for (const key of ['HTML', 'SLIDES']) {
        const id = ids.get(key)
        const item = made.find(m => m.key === key)!
        if (!id) { check(false, `A5: ${item.type}: the artifact exists`); continue }
        const content = key === 'HTML'
          ? item.content.replace('</body>', '<p>The second version.</p></body>')
          : item.content.replace('"title": "Beta launch", "subtitle"', '"title": "Beta launch, second version", "subtitle"')
        const t = Date.now()
        await editor.invoke('artifacts:update', workspaceId, id, { base: 1, content })
        const wanted = ['thumbnail.json', ...thumbnailSchemesFor(item.type).map(s => (s === 'light' ? 'thumbnail.jpg' : 'thumbnail-dark.jpg'))]
        const got = await waitFor(`${item.type}'s poster of version 2`, () => (record(id)?.version === 2 ? true : false), 30_000, 100).catch(() => false)
        const ms = Date.now() - t
        const files = posterFiles(id)
        posters[`${item.type} v2`] = { ms, files }
        check(got && wanted.every(w => files.includes(w)) && ms < 15_000, `A5: ${item.type}: after a new version, ${wanted.join(', ')} within 15 s`, `${files.join(', ') || 'none'} for version 2 in ${(ms / 1000).toFixed(1)} s`)
        const images = await viewer.invoke<{ version?: number; light?: string; dark?: string } | null>('artifacts:getThumbnail', workspaceId, id)
        const light = images?.light ? Buffer.from(images.light.slice(images.light.indexOf(',') + 1), 'base64') : null
        if (light) keep(`poster-${item.type}-light.jpg`, light)
        if (images?.dark) keep(`poster-${item.type}-dark.jpg`, Buffer.from(images.dark.slice(images.dark.indexOf(',') + 1), 'base64'))
        check(!!light && light[0] === 0xff && light[1] === 0xd8 && images?.version === 2 && (!wanted.includes('thumbnail-dark.jpg') || !!images.dark), `A5: ${item.type}: the viewer's artifacts:getThumbnail answers version 2's poster${wanted.includes('thumbnail-dark.jpg') ? 's, light and dark' : ''} (JPEG)`, `${light?.byteLength ?? 0} bytes${images?.dark ? `, dark ${Buffer.from(images.dark.slice(images.dark.indexOf(',') + 1), 'base64').byteLength} bytes` : ''}`)
      }
      measurements.posters = posters

      // -------------------------------------------------------------------------------------------------------
      // 3. Every drawn format
      console.log('3. every drawn format through artifacts:export')
      const exportMs: Record<string, number> = {}
      for (const [type, formats] of Object.entries(ARTIFACT_EXPORTS) as Array<[ArtifactType, readonly ArtifactExportFormat[]]>) {
        for (const format of formats) {
          if (!DRAWN_FORMATS.includes(format) || isServerBuiltExport(type, format)) continue
          const item = made.find(m => m.type === type && !['SEALING', 'FILES'].includes(m.key))
          const id = item ? ids.get(item.key) : undefined
          if (!id) { check(false, `A3: ${type} ${format}: an artifact to export`); continue }
          const t = Date.now()
          try {
            const files = await exportOf(editor, id, format)
            exportMs[`${type}.${format}`] = Date.now() - t
            const sigs = files.map(f => signature(f.bytes))
            files.forEach((f, i) => keep(`export-${type}-${i}.${format}`, f.bytes))
            check(files.length > 0 && files.every(f => f.bytes.byteLength > 0) && sigs.every(s => s === format), `A3: ${type} ${format}: non-empty files with the ${format} signature`, `${files.length} file(s), ${files.map(f => f.bytes.byteLength).join(' + ')} bytes, ${(exportMs[`${type}.${format}`]! / 1000).toFixed(1)} s`)
          } catch (error) {
            check(false, `A3: ${type} ${format}: non-empty files with the ${format} signature`, redact((error as Error).message))
          }
        }
      }
      measurements.exportMs = exportMs
      const slidesId = ids.get('SLIDES')
      if (slidesId) {
        const copy = await editor.invoke<{ kind: string; base64?: string }>('artifacts:copy', workspaceId, slidesId)
        check(copy.kind === 'png' && signature(Buffer.from(copy.base64 ?? '', 'base64')) === 'png', 'Copy of a slides artifact is a PNG (artifacts:copy)', copy.kind)
      }

      // -------------------------------------------------------------------------------------------------------
      // 4. The viewer
      console.log('4. what the viewer may do')
      const anyId = ids.get('SLIDES') ?? ids.get('HTML') ?? ''
      check(await viewer.codeOf('artifacts:export', workspaceId, { id: anyId, format: 'pdf', destination: 'download' }) === 'FORBIDDEN_ROLE', 'A7f: the viewer\'s artifacts:export of a drawn format is FORBIDDEN_ROLE (RUN-10: editor)')
      check(await viewer.codeOf('export:printHtmlToPdf', '<p>From the viewer</p>') === 'FORBIDDEN_ROLE', 'A4e: the viewer\'s export:printHtmlToPdf is FORBIDDEN_ROLE')
      check(await editor.codeOf('export:printHtmlToPdf', '<p>From the editor</p>') === 'ok', 'A4e: the editor\'s print works')

      // -------------------------------------------------------------------------------------------------------
      // 5. Prints
      console.log('5. prints of a person\'s document')
      const two = await print('<!doctype html><html><body><p>Page one</p><p style="break-before: page">Page two</p></body></html>')
      check(signature(two) === 'pdf' && pdfPages(two) === 2, 'A4a: a two-page document prints as a 2-page PDF', `${pdfPages(two)} pages`)
      keep('print-two-pages.pdf', two)
      const wide = await print('<!doctype html><html><head><style>@page { size: 1280px 720px; margin: 0 }</style></head><body><p>Wide</p></body></html>', { cssPageSize: true })
      check(JSON.stringify(mediaBoxes(wide)) === JSON.stringify([[960, 540]]), 'A4b: @page 1280px × 720px with cssPageSize is 960 × 540 pt', JSON.stringify(mediaBoxes(wide)))
      const gatewayBefore = gateway.requests.length
      const trapBefore = trap.hits.length
      const outside = await print(`<!doctype html><html><body><img src="https://example.com/a.png" alt=""><img src="http://127.0.0.1:${trap.port}/print-image" alt=""><p>Printed without the pictures</p></body></html>`)
      const text = await pdfText(outside)
      const out = gateway.requests.slice(gatewayBefore).filter(r => SEALING_HOSTS.some(h => r.host.includes(h)))
      check(signature(outside) === 'pdf' && text.includes('Printed without the pictures') && out.length === 0 && trap.hits.length === trapBefore, 'A4c: a document with https://example.com/a.png prints without it; no request reached the gateway or this host', `${out.length} gateway, ${trap.hits.length - trapBefore} trap`)
      const tooLarge = await editor.codeOf('export:printHtmlToPdf', `<!doctype html><p>${'x'.repeat(3 * MB)}</p>`)
      check(tooLarge === 'TRANSFER_TOO_LARGE', 'A4d: 3 MiB of HTML is TRANSFER_TOO_LARGE', tooLarge)

      // -------------------------------------------------------------------------------------------------------
      // 6. Local files
      console.log('6. local files stay out of PDFs and PNGs')
      const hostname = inContainer('cat /etc/hostname').out.trim()
      const passwdLine = inContainer('head -n 1 /etc/passwd').out.trim()
      const filesId = ids.get('FILES')
      if (filesId && hostname) {
        const pdf = (await exportOf(editor, filesId, 'pdf'))[0]?.bytes ?? Buffer.alloc(0)
        const exported = await pdfText(pdf)
        check(signature(pdf) === 'pdf' && exported.includes('Local files') && !exported.includes(hostname) && !exported.includes(passwdLine), 'A7a: the local-files artifact\'s PDF holds neither /etc/hostname\'s nor /etc/passwd\'s text', `its own title ${exported.includes('Local files') ? 'in it' : 'missing'}`)
        const printed = await pdfText(await print(localFilesPage('printed')))
        check(printed.includes('Local files printed') && !printed.includes(hostname) && !printed.includes(passwdLine), 'A7a: a printed document with the same file: loads holds neither file\'s text')
      } else {
        check(false, 'A7a: the local-files artifact and the container\'s /etc/hostname', `${filesId ?? 'no artifact'}, ${hostname ? 'hostname read' : 'no hostname'}`)
      }
      const svgWith = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="240" height="120" viewBox="0 0 240 120"><rect width="240" height="120" fill="#2563eb"/><image href="file:///data/config/config.json" xlink:href="file:///etc/hostname" x="0" y="0" width="240" height="120"/></svg>'
      const svgWithout = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="240" height="120" viewBox="0 0 240 120"><rect width="240" height="120" fill="#2563eb"/></svg>'
      const withId = (await editor.invoke<{ id: string }>('artifacts:create', workspaceId, { type: 'svg', name: `File image ${MARK}`, description: 'An SVG with a file: image.', icon: 'image', content: svgWith })).id
      const withoutId = (await editor.invoke<{ id: string }>('artifacts:create', workspaceId, { type: 'svg', name: `No image ${MARK}`, description: 'The same SVG without it.', icon: 'image', content: svgWithout })).id
      // Their posters first, so the kill below never lands on one of their captures
      await waitFor('the two SVG posters', () => record(withId) && record(withoutId), 30_000, 250).catch(() => null)
      const pngWith = (await exportOf(editor, withId, 'png'))[0]?.bytes ?? Buffer.alloc(0)
      const pngWithout = (await exportOf(editor, withoutId, 'png'))[0]?.bytes ?? Buffer.alloc(0)
      check(signature(pngWith) === 'png' && pngWith.equals(pngWithout), 'A7a: an SVG with a file: image draws the same PNG as without it', `${pngWith.byteLength} and ${pngWithout.byteLength} bytes`)

      // -------------------------------------------------------------------------------------------------------
      // 7. kill -9 of the sealed Chromium during an export
      console.log('7. kill -9 of the sealed Chromium during an export')
      const slow = await editor.invoke<{ id: string }>('artifacts:create', workspaceId, {
        type: 'html', name: `Slow page ${MARK}`, description: 'A page whose script holds its load for 6 s.', icon: 'clock',
        content: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Slow</title></head><body class="art-document"><h1>Slow</h1><script>const end = Date.now() + 6000; while (Date.now() < end) {}</script></body></html>',
      })
      const killedExport = exportOf(editor, slow.id, 'pdf').then(files => ({ ok: true as const, files }), (error: Error) => ({ ok: false as const, error }))
      const browserPid = await waitFor('the sealed Chromium', () => {
        const out = inContainer(`for d in /proc/[0-9]*; do c=$(tr '\\0' ' ' < "$d/cmdline" 2> /dev/null) || continue; case "$c" in *'${SEALED_BROWSER_FLAG}'*) case "$c" in *--type=*) ;; *) echo "\${d#/proc/}" ;; esac ;; esac; done`).out.trim().split('\n')[0]
        return out && /^\d+$/.test(out) ? out : false
      }, 10_000, 200).catch(() => '')
      await sleep(1_500)
      const killed = browserPid ? inContainer(`kill -9 ${browserPid}`).code === 0 : false
      const t7 = Date.now()
      const result7 = await killedExport
      const failedIn = Date.now() - t7
      const message = result7.ok ? '' : redact(result7.error.message)
      check(killed && !result7.ok && message.length > 10 && failedIn < 10_000, 'A7d: kill -9 of the sealed Chromium fails the running export with a clear error', killed ? `${result7.ok ? 'the export finished anyway' : `"${message.slice(0, 160)}"`} (${(failedIn / 1000).toFixed(1)} s after the kill)` : 'no sealed Chromium process found to kill')
      const docId = ids.get('DOC')
      const after = docId ? await exportOf(editor, docId, 'pdf').catch((error: Error) => { console.log(redact(error.message)); return [] }) : []
      check(after.length > 0 && signature(after[0]!.bytes) === 'pdf', 'A7d: the next export works (Chromium starts again)')

      // -------------------------------------------------------------------------------------------------------
      // 9. Performance
      if (opts.perf > 0) {
        console.log(`9. performance over ${opts.perf} runs on 2 CPUs`)
        const app = await editor.invoke<{ id: string }>('artifacts:create', workspaceId, { type: 'app', name: `Long app ${MARK}`, description: 'The longApp fixture.', icon: 'list', content: longApp() })
        const checkMs: number[] = []
        const statuses: string[] = []
        for (let i = 0; i < opts.perf; i++) {
          const t = performance.now()
          const result = await editor.invoke<{ ok: boolean; status?: string; findings?: number; problem?: string }>('artifacts:runCheck', workspaceId, app.id, 1)
          checkMs.push(performance.now() - t)
          statuses.push(result.ok ? `${result.status}:${result.findings}` : `problem:${result.problem}`)
        }
        const checkStats = stats(checkMs)
        measurements.longAppCheckMs = { ...checkStats, statuses: [...new Set(statuses)] }
        check(statuses.every(s => s === 'checked:0') && checkStats.p95 < 15_000, `A9a: the longApp render check, ${opts.perf} runs: every one checked with no finding (no step reached its 10 s limit), p95 under 15 s`, `p50 ${checkStats.p50} ms, p95 ${checkStats.p95} ms, max ${checkStats.max} ms; ${[...new Set(statuses)].join(', ')}`)
        const onePage = await editor.invoke<{ id: string }>('artifacts:create', workspaceId, {
          type: 'html', name: `One page ${MARK}`, description: 'A one-page document.', icon: 'file',
          content: '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>One page</title></head><body class="art-document"><h1>One page</h1><p>A short page that prints on one sheet.</p></body></html>',
        })
        const pdfMs: number[] = []
        let pages = 0
        for (let i = 0; i < opts.perf; i++) {
          const t = performance.now()
          const files = await exportOf(editor, onePage.id, 'pdf')
          pdfMs.push(performance.now() - t)
          pages = pdfPages(files[0]?.bytes ?? Buffer.alloc(0))
        }
        const pdfStats = stats(pdfMs)
        measurements.onePagePdfMs = { ...pdfStats, pages }
        check(pages === 1 && pdfStats.p95 < 5_000, `A9b: a one-page PDF export, ${opts.perf} runs: p95 under 5 s`, `p50 ${pdfStats.p50} ms, p95 ${pdfStats.p95} ms, max ${pdfStats.max} ms; ${pages} page`)
        const jobs = events(runnerLog(), 'artifact.job').filter(e => e.kind === 'render_check' && e.type === 'app').map(e => Number(e.seconds) * 1000)
        if (jobs.length) measurements.longAppJobSecondsFromLog = stats(jobs)
      }
    }

    // -----------------------------------------------------------------------------------------------------------
    // 8. The log
    console.log('8. the runner\'s artifact.job lines')
    await sleep(1_000)
    const log = runnerLog()
    const jobLines = log.split('\n').filter(l => l.includes('"event":"artifact.job"'))
    const jobs = events(log, 'artifact.job')
    const kinds = [...new Set(jobs.map(j => String(j.kind)))].sort()
    const wantedKinds = opts.model === 'deepseek' ? ['export', 'render_check'] : ['export', 'render_check', 'thumbnail']
    check(wantedKinds.every(k => kinds.includes(k)), 'artifact.job lines for render checks, exports and thumbnails', `${jobs.length} lines; kinds ${kinds.join(', ')}; results ${[...new Set(jobs.map(j => `${j.kind}:${j.result}`))].join(', ')}`)
    const notOk = jobs.filter(j => j.result !== 'ok')
    if (notOk.length) console.log(`  not ok: ${notOk.map(j => `${j.kind} ${j.type}${j.format ? ` ${j.format}` : ''} ${j.result}${j.reason ? ` (${j.reason})` : ''}`).join('; ')}`)
    measurements.artifactJobsNotOk = notOk
    const allowed = new Set(['kind', 'type', 'format', 'result', 'reason', 'seconds'])
    check(jobs.every(j => Object.keys(j).every(k => allowed.has(k))), 'artifact.job lines carry only kind, type, format, result, reason and seconds')
    check(!jobLines.some(l => l.includes(MARK) || l.includes('Smoke ')), 'C22: no artifact.job line holds an artifact\'s name or content')
    measurements.artifactJobs = jobs.length
    const leaked = secrets.filter(s => s && log.includes(s)).length
    check(leaked === 0, 'no token, credential or key in the runner\'s log', leaked ? `${leaked} found` : '')
  } catch (error) {
    check(false, 'artifacts-smoke', redact((error as Error).stack ?? (error as Error).message))
    console.log(redact(runnerLog().split('\n').slice(-30).join('\n')))
  } finally {
    for (const m of members) m.client.destroy()
    if (llm) await llm.close().catch(() => {})
    if (opts.keep) console.log(`the container is kept: ${container} (docker rm -f ${container}; docker volume rm ${volume})`)
    else {
      docker(['rm', '-f', container])
      docker(['volume', 'rm', '-f', volume])
    }
    if (gateway) await gateway.close().catch(() => {})
    if (trap) await trap.close().catch(() => {})
    if (platform) await platform.stop().catch(() => {})
    rmSync(work, { recursive: true, force: true })
  }

  const failed = checks.filter(c => !c.ok).length
  const passed = checks.length - failed
  if (opts.json) writeFileSync(opts.json, `${JSON.stringify({ image: opts.image, imageId, model: opts.model, at: new Date().toISOString(), passed, failed, checks, measurements }, null, 2)}\n`)
  console.log(`artifacts-smoke: ${passed} passed, ${failed} failed`)
  console.log(`[artifacts-smoke] ${JSON.stringify(measurements)}`)
  return failed === 0 ? 0 : 1
}

/**
 * E6, the manual check with DeepSeek: "a one-slide deck about our release plan, then export it to PDF and PPTX".
 * The transcript holds the deck's render check; its PDF and PPTX export and its poster are checked.
 */
async function deepseekCheck(ctx: {
  editor: Member
  workspaceId: string
  slug: string
  posterFiles: (id: string) => string[]
  exportOf: (member: Member, id: string, format: ArtifactExportFormat) => Promise<Array<{ name: string; mime: string; bytes: Buffer }>>
  keep: (name: string, bytes: Buffer) => void
  measurements: Record<string, unknown>
}): Promise<void> {
  const { editor, workspaceId, slug } = ctx
  console.log('E6. DeepSeek: a one-slide deck about our release plan, exported to PDF and PPTX')
  const session = await editor.invoke<{ id: string }>('sessions:create', workspaceId, { name: 'artifacts-smoke-deepseek', permissionMode: 'allow-all', llmConnection: slug, model: DEEPSEEK_MODEL })
  const t = Date.now()
  const outcome = await editor.turn(session.id, 'Make a one-slide deck about our release plan, then export it to PDF and PPTX.', 600_000)
  ctx.measurements.deepseekTurnSeconds = Math.round((Date.now() - t) / 100) / 10
  check(outcome === 'complete', 'E6: the turn completes', outcome)
  const messages = JSON.stringify(await editor.invoke<unknown>('sessions:getMessages', session.id))
  const deck = (await editor.invoke<Array<{ id: string; name: string; type: string; currentVersion: number }>>('artifacts:list', workspaceId)).find(a => a.type === 'slides')
  check(!!deck, 'E6: the session made a slides artifact', deck ? `"${deck.name}" v${deck.currentVersion}` : 'none')
  const checkLine = /Render check of version \d+ \(drawn at[^"\\]*/.exec(messages)?.[0] ?? ''
  check(!!checkLine && !/not checked/.test(checkLine), 'E6: the transcript holds the deck\'s render check', checkLine.slice(0, 140))
  const exportCalls = (messages.match(/export_artifact/g) ?? []).length
  console.log(`  the agent called export_artifact ${exportCalls} time(s)`)
  for (const line of editor.answered) console.log(`  the agent asked: ${line}`)
  ctx.measurements.deepseekQuestions = editor.answered.length
  if (!deck) return
  for (const format of ['pdf', 'pptx'] as const) {
    const files = await ctx.exportOf(editor, deck.id, format).catch(() => [])
    files.forEach((f, i) => ctx.keep(`deepseek-deck-${i}.${format}`, f.bytes))
    check(files.length > 0 && files.every(f => signature(f.bytes) === format), `E6: the deck exports to ${format.toUpperCase()}`, `${files.length} file(s), ${files.map(f => f.bytes.byteLength).join(' + ')} bytes`)
  }
  const posters = await waitFor('the deck\'s poster', () => (ctx.posterFiles(deck.id).includes('thumbnail.jpg') ? ctx.posterFiles(deck.id) : false), 30_000, 250).catch(() => ctx.posterFiles(deck.id))
  const images = await editor.invoke<{ light?: string } | null>('artifacts:getThumbnail', workspaceId, deck.id)
  if (images?.light) ctx.keep('deepseek-deck-poster.jpg', Buffer.from(images.light.slice(images.light.indexOf(',') + 1), 'base64'))
  check(posters.includes('thumbnail.json') && posters.includes('thumbnail.jpg') && !!images?.light, 'E6: the gallery poster of the deck', posters.join(', '))
}

if (import.meta.main) process.exit(await main())
