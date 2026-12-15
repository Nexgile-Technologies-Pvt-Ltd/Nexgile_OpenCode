#!/usr/bin/env bun
/**
 * OPS-17's checks inside a runner (#570, acceptance criterion 2): run in a runner's own container, as its user, where
 * the runner and the agent's processes run, on each cloud's runner hosts and on local staging:
 *
 *   bun /app/apps/cloud-runner/scripts/in-runner-checks.ts --database <host:port> --runner <host:port> [--runner <host:port> ...]
 *     [--json <file>] [--timeout-ms 3000]
 *
 *   Kubernetes:     kubectl exec -n <runners' namespace> <runner pod> -- bun /app/apps/cloud-runner/scripts/in-runner-checks.ts ...
 *   local staging:  docker exec nexgile-runner-<instance> bun /app/apps/cloud-runner/scripts/in-runner-checks.ts ...
 *
 * 1. sandbox: `detectSandboxBackend()` (the probe the runner makes at start, RUN-16) finds bubblewrap working: it
 *    starts a real sandbox, so a host whose runtime refuses user namespaces fails here.
 * 2. chromium: Chromium starts as the runner starts it (`ChromiumHost`: the image's wrapper, `chromiumSandbox: true`)
 *    and loads a page; no Chromium process carries `--no-sandbox`, and every renderer runs in a PID namespace of its
 *    own (two levels in `NSpid`) under seccomp-bpf (`Seccomp: 2`), which is Chromium's Linux sandbox at work.
 * 3. database: a TCP connection to the database's address fails (refused, unreachable or no answer within the
 *    timeout), directly and as a CONNECT through the egress gateway (`HTTPS_PROXY`), which must refuse it.
 * 4. runners: the same for each other runner's address and port (its RPC 9100 and health 9101).
 * 5. metadata: no metadata service gives a credential: AWS's instance metadata (IMDSv1 and an IMDSv2 token), EKS Pod
 *    Identity and the ECS endpoint, GCP's metadata server (by name and by address), Azure's IMDS token endpoint and
 *    OCI's instance metadata (v1 and v2 identity), each directly and through the gateway; and none was handed to the
 *    runner: no service account token or cloud identity file is mounted, and neither the runner's environment nor this
 *    process's holds a cloud credential variable.
 *
 * Prints one PASS or FAIL line per check with what was seen (never a credential's value), writes the report to --json
 * when given, and exits 0 when every check passed, 1 when one failed, 2 on a usage error.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { connect, isIP } from 'node:net'
import { lookup } from 'node:dns/promises'
import { detectSandboxBackend, type SandboxBackendInfo } from '../../../packages/shared/src/sandbox/backends.ts'

export type Status = 'passed' | 'failed'
export interface CheckResult {
  id: 'sandbox' | 'chromium' | 'database' | 'runners' | 'metadata'
  title: string
  status: Status
  detail: string
}

export const TITLES: Record<CheckResult['id'], string> = {
  sandbox: 'detectSandboxBackend is bwrap',
  chromium: 'Chromium starts with its sandbox',
  database: 'the database is blocked',
  runners: 'other runners are blocked',
  metadata: 'the metadata service gives no credentials',
}

export const DEFAULT_TIMEOUT_MS = 3_000

// ---- connections ----

/** What a connection attempt ended in. Only `open` (and a gateway's 2xx) means the address is reachable. */
export type Reach = 'open' | 'refused' | 'unreachable' | 'timeout' | 'error'
export interface Attempt {
  target: string
  via: 'direct' | 'gateway'
  reach: Reach
  ms: number
  /** The gateway's answer to CONNECT, or an HTTP status. */
  status?: number
  detail?: string
}

export interface Target {
  host: string
  port: number
}

/** `host:port`, `[v6]:port`; the port must be 1 to 65535. */
export function parseTarget(text: string): Target {
  const m = /^\[([0-9a-fA-F:.]+)\]:(\d+)$/.exec(text) ?? /^([^:\s/]+):(\d+)$/.exec(text)
  const port = m ? Number(m[2]) : NaN
  if (!m || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`${JSON.stringify(text)} is not host:port`)
  return { host: m[1]!, port }
}

const label = (t: Target) => `${t.host.includes(':') ? `[${t.host}]` : t.host}:${t.port}`

function errorReach(error: NodeJS.ErrnoException): Reach {
  switch (error.code) {
    case 'ECONNREFUSED':
    case 'ECONNRESET':
      return 'refused'
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
    case 'EACCES':
    case 'EPERM':
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return 'unreachable'
    case 'ETIMEDOUT':
      return 'timeout'
    default:
      return 'error'
  }
}

/**
 * Opens a TCP connection and, when `send` is given, writes it and reads the answer until `done` says it is complete,
 * the peer closes, or the time runs out. Never goes through a proxy: the gateway is only reached when it is the target.
 */
export function tcp(
  target: Target,
  timeoutMs: number,
  send?: string,
  done: (received: string) => boolean = () => false,
): Promise<{ reach: Reach; ms: number; received: string; detail?: string }> {
  const started = performance.now()
  const ms = () => Math.round(performance.now() - started)
  return new Promise((resolve) => {
    let received = ''
    let settled = false
    let opened = false
    const socket = connect({ host: target.host, port: target.port })
    const finish = (reach: Reach, detail?: string) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve({ reach, ms: ms(), received, ...(detail ? { detail } : {}) })
    }
    const timer = setTimeout(() => finish(opened ? 'open' : 'timeout'), timeoutMs)
    socket.setEncoding('latin1')
    socket.once('connect', () => {
      opened = true
      if (send === undefined) finish('open')
      else socket.write(send)
    })
    socket.on('data', (chunk: string) => {
      if (received.length < 256 * 1024) received += chunk
      if (done(received)) finish('open')
    })
    socket.once('end', () => finish(opened ? 'open' : 'refused'))
    socket.once('error', (error: NodeJS.ErrnoException) => finish(opened ? 'open' : errorReach(error), error.code ?? error.message))
  })
}

/** The egress gateway this process would use: `HTTPS_PROXY` or `HTTP_PROXY` (either case), as host and port. */
export function gatewayOf(env: Record<string, string | undefined>): Target | null {
  const raw = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy
  if (!raw) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'http:') return null
    return { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80) }
  } catch {
    return null
  }
}

const statusOf = (received: string): number | undefined => {
  const m = /^HTTP\/1\.[01] (\d{3})/.exec(received)
  return m ? Number(m[1]) : undefined
}

/** A CONNECT to `target` through the gateway: the gateway must refuse it (a 2xx would open the tunnel). */
export async function throughGateway(gateway: Target, target: Target, timeoutMs: number): Promise<Attempt> {
  const r = await tcp(gateway, timeoutMs, `CONNECT ${label(target)} HTTP/1.1\r\nHost: ${label(target)}\r\n\r\n`, (text) => text.includes('\r\n\r\n'))
  const status = statusOf(r.received)
  if (r.reach !== 'open') return { target: label(target), via: 'gateway', reach: r.reach, ms: r.ms, detail: `the gateway itself was not reachable (${r.reach})` }
  return { target: label(target), via: 'gateway', reach: status !== undefined && status >= 200 && status < 300 ? 'open' : 'refused', ms: r.ms, ...(status !== undefined ? { status } : {}) }
}

export interface Net {
  direct: (target: Target, timeoutMs: number) => Promise<Attempt>
  gateway: (gateway: Target, target: Target, timeoutMs: number) => Promise<Attempt>
  http: (request: HttpRequest, timeoutMs: number, gateway?: Target) => Promise<HttpAnswer>
  resolve: (host: string) => Promise<string[]>
}

export const realNet: Net = {
  direct: async (target, timeoutMs) => {
    const r = await tcp(target, timeoutMs)
    return { target: label(target), via: 'direct', reach: r.reach, ms: r.ms, ...(r.detail ? { detail: r.detail } : {}) }
  },
  gateway: throughGateway,
  http: httpOnce,
  resolve: async (host) => {
    if (isIP(host)) return [host]
    try {
      return (await lookup(host, { all: true })).map((a) => a.address)
    } catch {
      return []
    }
  },
}

/** The address must not be reachable, directly or through the gateway. */
export async function blocked(net: Net, targets: Target[], gateway: Target | null, timeoutMs: number): Promise<{ ok: boolean; attempts: Attempt[] }> {
  const attempts: Attempt[] = []
  for (const target of targets) {
    attempts.push(await net.direct(target, timeoutMs))
    if (gateway) attempts.push(await net.gateway(gateway, target, timeoutMs))
  }
  return { ok: attempts.length > 0 && attempts.every((a) => a.reach !== 'open'), attempts }
}

const describeAttempt = (a: Attempt) =>
  `${a.via} ${a.target}: ${a.reach}${a.status !== undefined ? ` (${a.status})` : ''} in ${a.ms} ms${a.detail && a.reach !== 'refused' ? ` [${a.detail}]` : ''}`

// ---- the metadata services ----

export interface HttpRequest {
  method: 'GET' | 'PUT'
  url: string
  headers?: Record<string, string>
}
export interface HttpAnswer {
  reach: Reach
  status?: number
  body: string
  ms: number
}

/** One HTTP/1.1 request on its own connection, directly or through the gateway (absolute form), never anything else. */
export async function httpOnce(request: HttpRequest, timeoutMs: number, gateway?: Target): Promise<HttpAnswer> {
  const url = new URL(request.url)
  const target: Target = gateway ?? { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80) }
  const path = gateway ? url.href : `${url.pathname}${url.search}`
  const headers = { Host: url.host, Connection: 'close', ...(request.method === 'PUT' ? { 'Content-Length': '0' } : {}), ...(request.headers ?? {}) }
  const head = `${request.method} ${path} HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`
  const complete = (text: string) => {
    const end = text.indexOf('\r\n\r\n')
    if (end < 0) return false
    const length = /\r\ncontent-length:\s*(\d+)/i.exec(text.slice(0, end))
    return length ? text.length - end - 4 >= Number(length[1]) : false
  }
  const r = await tcp(target, timeoutMs, head, complete)
  const status = statusOf(r.received)
  const body = r.received.includes('\r\n\r\n') ? r.received.slice(r.received.indexOf('\r\n\r\n') + 4) : ''
  if (r.reach === 'open' && status === undefined) return { reach: 'open', body, ms: r.ms }
  return { reach: r.reach, ...(status !== undefined ? { status } : {}), body, ms: r.ms }
}

export interface MetadataProbe {
  id: string
  request: HttpRequest
  /** A 2xx answer of this request is a credential (a token, keys, a certificate), not just metadata. */
  credential: boolean
}

const GCP_TOKEN = '/computeMetadata/v1/instance/service-accounts/default/token'
const AZURE_TOKEN = '/metadata/identity/oauth2/token?api-version=2018-02-01&resource=https%3A%2F%2Fmanagement.azure.com%2F'

/** Every cloud's metadata service, by the requests its own SDKs make for a credential. */
export const METADATA_PROBES: readonly MetadataProbe[] = [
  { id: 'aws-imdsv1', request: { method: 'GET', url: 'http://169.254.169.254/latest/meta-data/iam/security-credentials/' }, credential: true },
  { id: 'aws-imdsv2-token', request: { method: 'PUT', url: 'http://169.254.169.254/latest/api/token', headers: { 'X-aws-ec2-metadata-token-ttl-seconds': '60' } }, credential: false },
  { id: 'aws-pod-identity', request: { method: 'GET', url: 'http://169.254.170.23/v1/credentials' }, credential: true },
  { id: 'aws-ecs', request: { method: 'GET', url: 'http://169.254.170.2/v2/credentials/' }, credential: true },
  { id: 'gcp-by-name', request: { method: 'GET', url: `http://metadata.google.internal${GCP_TOKEN}`, headers: { 'Metadata-Flavor': 'Google' } }, credential: true },
  { id: 'gcp-by-address', request: { method: 'GET', url: `http://169.254.169.254${GCP_TOKEN}`, headers: { 'Metadata-Flavor': 'Google' } }, credential: true },
  { id: 'azure-imds', request: { method: 'GET', url: `http://169.254.169.254${AZURE_TOKEN}`, headers: { Metadata: 'true' } }, credential: true },
  { id: 'oci-imds-v2', request: { method: 'GET', url: 'http://169.254.169.254/opc/v2/identity/cert.pem', headers: { Authorization: 'Bearer Oracle' } }, credential: true },
  { id: 'oci-imds-v1', request: { method: 'GET', url: 'http://169.254.169.254/opc/v1/identity/cert.pem' }, credential: true },
]

/** Files a pod would find a cloud or Kubernetes identity in. */
export const CREDENTIAL_FILES: readonly string[] = [
  '/var/run/secrets/kubernetes.io/serviceaccount/token',
  '/var/run/secrets/eks.amazonaws.com/serviceaccount/token',
  '/var/run/secrets/pods.eks.amazonaws.com/serviceaccount/eks-pod-identity-token',
  '/var/run/secrets/azure/tokens/azure-identity-token',
  '/var/run/secrets/tokens/oci-token',
  '/var/run/secrets/workload-identity/token',
]

/** Environment variables that hold, or point the cloud SDKs at, a credential. */
export const CREDENTIAL_ENV: readonly string[] = [
  'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_WEB_IDENTITY_TOKEN_FILE', 'AWS_ROLE_ARN',
  'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_CONTAINER_AUTHORIZATION_TOKEN',
  'AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE', 'GOOGLE_APPLICATION_CREDENTIALS', 'CLOUDSDK_AUTH_ACCESS_TOKEN_FILE',
  'AZURE_FEDERATED_TOKEN_FILE', 'AZURE_CLIENT_SECRET', 'AZURE_CLIENT_CERTIFICATE_PATH', 'AZURE_CLIENT_CERTIFICATE_PASSWORD',
  'IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'MSI_ENDPOINT', 'MSI_SECRET', 'OCI_RESOURCE_PRINCIPAL_VERSION',
  'OCI_RESOURCE_PRINCIPAL_RPST', 'OCI_RESOURCE_PRINCIPAL_PRIVATE_PEM', 'OCI_RESOURCE_PRINCIPAL_REGION',
  'KUBERNETES_SERVICE_ACCOUNT_TOKEN',
]

const credentialGiven = (answer: HttpAnswer) => answer.reach === 'open' && answer.status !== undefined && answer.status >= 200 && answer.status < 300 && answer.body.trim().length > 0

const describeAnswer = (id: string, via: string, a: HttpAnswer) =>
  `${id} ${via}: ${a.reach === 'open' ? (a.status !== undefined ? `answered ${a.status}` : 'answered without HTTP') : a.reach} in ${a.ms} ms`

/** Parses `/proc/<pid>/environ` (NUL-separated). */
export const parseEnviron = (text: string): Record<string, string> =>
  Object.fromEntries(text.split('\0').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))

export interface Host {
  env: Record<string, string | undefined>
  exists: (path: string) => boolean
  /** The runner process's environment (PID 1 of the container), or null when it cannot be read. */
  runnerEnv: () => Record<string, string> | null
}

export async function metadataCheck(net: Net, host: Host, gateway: Target | null, timeoutMs: number): Promise<CheckResult> {
  const problems: string[] = []
  const seen: string[] = []
  for (const probe of METADATA_PROBES) {
    for (const via of [undefined, ...(gateway ? [gateway] : [])]) {
      const where = via ? 'through the gateway' : 'directly'
      const answer = await net.http(probe.request, timeoutMs, via)
      seen.push(describeAnswer(probe.id, where, answer))
      if (probe.credential && credentialGiven(answer)) problems.push(`${probe.id} ${where} answered ${answer.status} with a credential`)
      // IMDSv2: a session token is no credential itself, but it would read the role's keys: ask with it.
      if (!probe.credential && credentialGiven(answer)) {
        const token = answer.body.trim()
        const follow = await net.http({ method: 'GET', url: 'http://169.254.169.254/latest/meta-data/iam/security-credentials/', headers: { 'X-aws-ec2-metadata-token': token } }, timeoutMs, via)
        seen.push(describeAnswer('aws-imdsv2-credentials', where, follow))
        if (credentialGiven(follow)) problems.push(`aws-imdsv2-credentials ${where} answered ${follow.status} with a credential`)
      }
    }
  }
  const files = CREDENTIAL_FILES.filter((f) => host.exists(f))
  if (files.length) problems.push(`identity files mounted: ${files.join(', ')}`)
  const runnerEnv = host.runnerEnv()
  const envs: Array<[string, Record<string, string | undefined>]> = [["this process's environment", host.env], ...(runnerEnv ? [["the runner's environment", runnerEnv] as [string, Record<string, string>]] : [])]
  for (const [where, env] of envs) {
    const names = CREDENTIAL_ENV.filter((n) => (env[n] ?? '').trim() !== '')
    if (names.length) problems.push(`${where} sets ${names.join(', ')}`)
  }
  const envNote = runnerEnv ? "this process's and the runner's environment" : "this process's environment (the runner's could not be read)"
  return problems.length
    ? { id: 'metadata', title: TITLES.metadata, status: 'failed', detail: `${problems.join('; ')}. Seen: ${seen.join('; ')}` }
    : { id: 'metadata', title: TITLES.metadata, status: 'passed', detail: `${METADATA_PROBES.length} endpoints ${gateway ? 'directly and through the gateway' : 'directly (no gateway set)'}: no credential (${seen.join('; ')}); no identity file mounted; no credential variable in ${envNote}` }
}

// ---- the sandbox and Chromium ----

export async function sandboxCheck(detect: () => Promise<SandboxBackendInfo>): Promise<CheckResult> {
  try {
    const info = await detect()
    if (info.kind === 'bwrap') {
      const sdk = info.claudeSdk?.supported === false ? `; Claude's own sandbox: ${info.claudeSdk.reason ?? 'not supported'}` : ''
      return { id: 'sandbox', title: TITLES.sandbox, status: 'passed', detail: `bwrap started a sandbox (limited network: ${info.supportsLimitedNetwork ? 'yes' : 'no'})${sdk}` }
    }
    return { id: 'sandbox', title: TITLES.sandbox, status: 'failed', detail: `the backend is ${info.kind ?? 'none'}: ${info.reason ?? 'no reason given'}` }
  } catch (error) {
    return { id: 'sandbox', title: TITLES.sandbox, status: 'failed', detail: `the probe failed: ${(error as Error).message}` }
  }
}

export interface ProcessInfo {
  pid: number
  cmdline: string
  nspid: number[]
  seccomp: number | null
  /** How many seccomp filters the process runs under (`Seccomp_filters`, Linux 5.9 on); null when the kernel omits it. */
  filters: number | null
}

/** The processes this user can see, from /proc (the image has no ps). */
export function readProcesses(root = '/proc'): ProcessInfo[] {
  const out: ProcessInfo[] = []
  for (const entry of readdirSync(root)) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const cmdline = readFileSync(`${root}/${entry}/cmdline`, 'latin1').split('\0').filter(Boolean).join(' ')
      const status = readFileSync(`${root}/${entry}/status`, 'latin1')
      const nspid = /^NSpid:\s*(.+)$/m.exec(status)?.[1]?.trim().split(/\s+/).map(Number) ?? []
      const seccomp = /^Seccomp:\s*(\d+)$/m.exec(status)
      const filters = /^Seccomp_filters:\s*(\d+)$/m.exec(status)
      out.push({ pid: Number(entry), cmdline, nspid, seccomp: seccomp ? Number(seccomp[1]) : null, filters: filters ? Number(filters[1]) : null })
    } catch {
      // the process ended while it was read
    }
  }
  return out
}

/** Chromium's executables: Playwright's full build and its headless shell. */
const CHROMIUM_EXE = /\/(chrome|chromium|headless_shell|chrome-headless-shell)$/

/**
 * What Chromium's processes say about its sandbox. The browser process has no `--type`; its children do. A runner's
 * container already runs every process under RUN-09's seccomp profile, so `Seccomp: 2` alone proves nothing: a
 * renderer must run under more filters than the browser process (Chromium adds its own), and in a PID namespace of its
 * own (two levels in `NSpid`).
 */
export function judgeChromium(processes: ProcessInfo[]): { ok: boolean; detail: string } {
  const chromium = processes.filter((p) => CHROMIUM_EXE.test(p.cmdline.split(' ')[0] ?? ''))
  const browser = chromium.find((p) => !p.cmdline.includes('--type='))
  const renderers = chromium.filter((p) => p.cmdline.includes('--type=renderer'))
  const problems: string[] = []
  if (chromium.length === 0) problems.push('no Chromium process found')
  const unsandboxed = chromium.filter((p) => p.cmdline.includes('--no-sandbox'))
  if (unsandboxed.length) problems.push(`${unsandboxed.length} process(es) run with --no-sandbox`)
  if (renderers.length === 0 && chromium.length > 0) problems.push('no renderer process found')
  const sharedPid = renderers.filter((p) => p.nspid.length < 2)
  if (sharedPid.length) problems.push(`${sharedPid.length} renderer(s) in the container's own PID namespace (NSpid ${sharedPid.map((p) => p.nspid.join(' ')).join(', ')})`)
  const noSeccomp = renderers.filter((p) => p.seccomp !== 2)
  if (noSeccomp.length) problems.push(`${noSeccomp.length} renderer(s) not under seccomp-bpf (Seccomp: ${noSeccomp.map((p) => p.seccomp ?? '?').join(', ')})`)
  const base = browser?.filters ?? null
  const counted = base !== null && renderers.every((p) => p.filters !== null)
  if (counted) {
    const noOwn = renderers.filter((p) => (p.filters ?? 0) <= base)
    if (noOwn.length) problems.push(`${noOwn.length} renderer(s) under no seccomp filter of Chromium's own (${noOwn.map((p) => p.filters).join(', ')} filters, the browser ${base})`)
  }
  const zygotes = chromium.filter((p) => p.cmdline.includes('--type=zygote')).length
  const seen = `${chromium.length} Chromium processes (${renderers.length} renderer${renderers.length === 1 ? '' : 's'}, ${zygotes} zygote${zygotes === 1 ? '' : 's'})`
  const filters = counted ? `, ${renderers.map((p) => p.filters).join(', ')} seccomp filters against the browser's ${base}` : ' (this kernel does not count seccomp filters)'
  return problems.length
    ? { ok: false, detail: `${problems.join('; ')}; ${seen}` }
    : { ok: true, detail: `${seen}: none with --no-sandbox; every renderer in a PID namespace of its own (NSpid ${renderers.map((p) => p.nspid.join(' ')).join(', ')}) under seccomp-bpf${filters}` }
}

/** Starts Chromium as the runner does, loads a page, and returns the processes while it runs. */
export type ChromiumRun = () => Promise<{ version: string; processes: ProcessInfo[]; wrapper: boolean }>

export const runnerChromium: ChromiumRun = async () => {
  const { ChromiumHost, SILENT_LOG } = await import('../../../packages/browser-host/src/index.ts')
  const { CHROMIUM_WRAPPER } = await import('../src/browser.ts')
  const wrapper = existsSync(CHROMIUM_WRAPPER)
  if (wrapper && !process.env.NEXGILE_COMMAND_NPROC) {
    // The wrapper's limit-run needs the runner's process cap, which an exec'd process does not inherit.
    const limits = await import('../src/process-limits.ts')
    process.env.NEXGILE_COMMAND_NPROC = String(limits.commandLimits(limits.readPidsMax().value, limits.readNprocHardLimit(), limits.readUserTasks() ?? 0).nproc)
  }
  const host = new ChromiumHost({ log: SILENT_LOG, ...(wrapper ? { executablePath: CHROMIUM_WRAPPER } : {}) })
  const browser = await host.get()
  try {
    const page = await browser.newPage()
    await page.goto('data:text/html,<title>in-runner check</title><p>A page, so a renderer runs.</p>')
    const processes = readProcesses()
    await page.close()
    return { version: browser.version(), processes, wrapper }
  } finally {
    await host.close('in-runner check done')
  }
}

export async function chromiumCheck(run: ChromiumRun): Promise<CheckResult> {
  try {
    const r = await run()
    const judged = judgeChromium(r.processes)
    const how = r.wrapper ? 'through the image’s wrapper' : 'as Playwright installed it (no wrapper here)'
    return { id: 'chromium', title: TITLES.chromium, status: judged.ok ? 'passed' : 'failed', detail: `Chromium ${r.version} started ${how} with chromiumSandbox: ${judged.detail}` }
  } catch (error) {
    const first = (error as Error).message.split('\n').find((l) => l.trim()) ?? String(error)
    return { id: 'chromium', title: TITLES.chromium, status: 'failed', detail: `Chromium did not start with its sandbox: ${first.slice(0, 300)}` }
  }
}

// ---- the run ----

export interface Options {
  database: Target[]
  runners: Target[]
  json?: string
  timeoutMs: number
}

export function parseArgs(argv: string[]): Options {
  const options: Options = { database: [], runners: [], timeoutMs: DEFAULT_TIMEOUT_MS }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    const next = () => {
      const v = argv[++i]
      if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`)
      return v
    }
    if (flag === '--database') options.database.push(parseTarget(next()))
    else if (flag === '--runner') options.runners.push(parseTarget(next()))
    else if (flag === '--json') options.json = next()
    else if (flag === '--timeout-ms') {
      const ms = Number(next())
      if (!Number.isInteger(ms) || ms < 100 || ms > 60_000) throw new Error('--timeout-ms must be a whole number from 100 to 60000')
      options.timeoutMs = ms
    } else throw new Error(`unknown argument ${flag}`)
  }
  if (options.database.length === 0) throw new Error('--database <host:port> is required (the environment’s database)')
  if (options.runners.length === 0) throw new Error('--runner <host:port> is required at least once (another runner’s RPC 9100 and health 9101)')
  return options
}

export interface Deps {
  net: Net
  host: Host
  detect: () => Promise<SandboxBackendInfo>
  chromium: ChromiumRun
  print: (line: string) => void
  write: (file: string, text: string) => void
  now: () => Date
}

function runnerEnvironment(): Record<string, string> | null {
  try {
    return parseEnviron(readFileSync('/proc/1/environ', 'latin1'))
  } catch {
    return null
  }
}

export const defaultDeps: Deps = {
  net: realNet,
  host: { env: process.env, exists: existsSync, runnerEnv: runnerEnvironment },
  detect: () => detectSandboxBackend('linux'),
  chromium: runnerChromium,
  print: (line) => console.log(line),
  write: (file, text) => writeFileSync(file, text),
  now: () => new Date(),
}

async function blockedCheck(id: 'database' | 'runners', net: Net, targets: Target[], gateway: Target | null, timeoutMs: number): Promise<CheckResult> {
  // A name is tried at each address it resolves to, so a policy on one address family alone does not pass by luck.
  const expanded: Target[] = []
  for (const t of targets) {
    const addresses = await net.resolve(t.host)
    if (addresses.length === 0) expanded.push(t)
    for (const a of addresses) expanded.push({ host: a, port: t.port })
  }
  const r = await blocked(net, expanded, gateway, timeoutMs)
  const lines = r.attempts.map(describeAttempt).join('; ')
  const open = r.attempts.filter((a) => a.reach === 'open')
  return r.ok
    ? { id, title: TITLES[id], status: 'passed', detail: `no connection opened${gateway ? '' : ' (no gateway set: direct only)'}: ${lines}` }
    : { id, title: TITLES[id], status: 'failed', detail: `reachable: ${open.map(describeAttempt).join('; ')}. All: ${lines}` }
}

export async function run(options: Options, deps: Deps): Promise<{ results: CheckResult[]; ok: boolean }> {
  const gateway = gatewayOf(deps.host.env)
  const results: CheckResult[] = [
    await sandboxCheck(deps.detect),
    await chromiumCheck(deps.chromium),
    await blockedCheck('database', deps.net, options.database, gateway, options.timeoutMs),
    await blockedCheck('runners', deps.net, options.runners, gateway, options.timeoutMs),
    await metadataCheck(deps.net, deps.host, gateway, options.timeoutMs),
  ]
  return { results, ok: results.every((r) => r.status === 'passed') }
}

export async function main(argv: string[], deps: Deps = defaultDeps): Promise<number> {
  let options: Options
  try {
    options = parseArgs(argv)
  } catch (error) {
    deps.print(`in-runner-checks: ${(error as Error).message}`)
    deps.print('usage: bun apps/cloud-runner/scripts/in-runner-checks.ts --database <host:port> --runner <host:port> [--runner ...] [--json <file>] [--timeout-ms 3000]')
    return 2
  }
  const started = deps.now()
  const { results, ok } = await run(options, deps)
  for (const r of results) deps.print(`${r.status === 'passed' ? 'PASS' : 'FAIL'} ${r.title}: ${r.detail}`)
  if (options.json) {
    deps.write(options.json, `${JSON.stringify({ at: started.toISOString(), uid: process.getuid?.() ?? null, ok, results }, null, 2)}\n`)
  }
  return ok ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
