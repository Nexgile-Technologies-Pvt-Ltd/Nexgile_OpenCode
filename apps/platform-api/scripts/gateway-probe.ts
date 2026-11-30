/**
 * The runner gateway probe (PLT-08 step 13): connects to a workspace through the gateway as the person of a curl
 * cookie jar, handshakes, calls one channel `--count` times, and prints what happened. It reads no platform-api
 * settings, so it runs from any folder:
 *
 *   bun apps/platform-api/scripts/gateway-probe.ts --base <url> --org <orgId> --workspace <workspaceId> \
 *     --cookie-jar <curl cookie jar> [--channel <name>] [--count <n>] [--rate <calls per second>] [--timeout-seconds <s>]
 *
 * - The session cookie (`__Host-nexgile_session`, or `nexgile_session` in development) comes from the jar that
 *   PLT-03's terminal recipe writes (docs/cloud/sign-in.md); the upgrade carries `Origin: <base>`.
 * - The channel defaults to `server:getStatus` when the `handshake_ack` registers it, else to the first
 *   `registeredChannels` entry whose RUN-10 entry (`CLOUD_CHANNELS`) is an `invoke` with `minRole: 'viewer'`; it is
 *   called with no arguments. An `error` answer (for example `NOT_OFFERED_IN_CLOUD`) still counts as a round trip.
 * - Calls one at a time, at most `--rate` per second (default 40, under the gateway's GATEWAY_MESSAGES_PER_SECOND of
 *   50, so `--count 1000` is not closed 4105); each latency is one call's round trip.
 * - Prints the `handshake_ack` channel count, each result's status (a tally when `--count` is over 20), and the
 *   p50 and p95 round-trip latency.
 *
 * Exit codes: 0 every call answered; 1 the upgrade was refused (its HTTP status and error code are printed) or the
 * gateway could not be reached; 2 the connection was closed (the code and its `GATEWAY_CLOSE_CODES` key are
 * printed), for example `4101 workspace_starting` while a stopped workspace wakes; 64 usage.
 * Nothing it prints holds the cookie or an argument value.
 */
import { readFileSync } from 'node:fs'
import { gatewayCloseInfo, workspaceRpcUrl } from '@nexgile/platform-client'
import { cloudChannel } from '@nexgile/shared/protocol/cloud-availability'
import { PROTOCOL_VERSION } from '@nexgile/shared/protocol'
import { isRefused, RawWs, type WsClose } from './lib/raw-ws.ts'

export const PROBE_USAGE = `Usage:
  bun apps/platform-api/scripts/gateway-probe.ts --base <url> --org <orgId> --workspace <workspaceId> --cookie-jar <file>
    [--channel <name>] [--count <n, 1..100000>] [--rate <calls per second, 1..10000>] [--timeout-seconds <s, 1..300>]`

export const SESSION_COOKIE_NAMES = ['__Host-nexgile_session', 'nexgile_session'] as const

export interface ProbeOptions {
  base: string
  org: string
  workspace: string
  cookieJar: string
  channel: string | null
  count: number
  /** Most calls per second. */
  rate: number
  timeoutMs: number
}

export class UsageError extends Error {}

/** `--name value` pairs; throws `UsageError` for an unknown flag, a missing value or a value out of range. */
export function parseProbeArgs(argv: readonly string[]): ProbeOptions {
  const known = new Set(['--base', '--org', '--workspace', '--cookie-jar', '--channel', '--count', '--rate', '--timeout-seconds'])
  const values = new Map<string, string>()
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!
    if (!known.has(flag)) throw new UsageError(`unknown argument ${flag}`)
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${flag} needs a value`)
    values.set(flag, value)
    i++
  }
  for (const required of ['--base', '--org', '--workspace', '--cookie-jar']) if (!values.has(required)) throw new UsageError(`${required} is required`)
  const int = (flag: string, fallback: number, min: number, max: number) => {
    const raw = values.get(flag)
    if (raw === undefined) return fallback
    const n = Number(raw)
    if (!Number.isInteger(n) || n < min || n > max) throw new UsageError(`${flag} must be a whole number from ${min} to ${max}`)
    return n
  }
  return {
    base: values.get('--base')!,
    org: values.get('--org')!,
    workspace: values.get('--workspace')!,
    cookieJar: values.get('--cookie-jar')!,
    channel: values.get('--channel') ?? null,
    count: int('--count', 1, 1, 100_000),
    rate: int('--rate', 40, 1, 10_000),
    timeoutMs: int('--timeout-seconds', 30, 1, 300) * 1000,
  }
}

/**
 * The session cookie of a curl (Netscape format) cookie jar for `host`: `#HttpOnly_` lines included, expired cookies
 * skipped; `__Host-nexgile_session` before `nexgile_session`. Null when the jar has none.
 */
export function sessionCookieFromJar(jar: string, host: string, nowSeconds = Math.floor(Date.now() / 1000)): { name: string; value: string } | null {
  const found = new Map<string, string>()
  for (const raw of jar.split(/\r?\n/)) {
    let line = raw.trim()
    if (line.startsWith('#HttpOnly_')) line = line.slice('#HttpOnly_'.length)
    else if (line === '' || line.startsWith('#')) continue
    const fields = line.split('\t')
    if (fields.length < 7) continue
    const [domain, , , , expires, name, value] = fields as [string, string, string, string, string, string, string]
    if (!(SESSION_COOKIE_NAMES as readonly string[]).includes(name)) continue
    const d = domain.replace(/^\./, '').toLowerCase()
    const h = host.toLowerCase()
    if (d !== h && !h.endsWith(`.${d}`)) continue
    const exp = Number(expires)
    if (exp > 0 && exp < nowSeconds) continue
    found.set(name, value)
  }
  for (const name of SESSION_COOKIE_NAMES) {
    const value = found.get(name)
    if (value) return { name, value }
  }
  return null
}

/** The p-th percentile of sorted values (nearest rank). */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return Number.NaN
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]!
}

/** `4106 session_ended (role_changed)`: the code, its key and the reason when it says more; a code that is not the gateway's alone. */
export function describeClose(close: WsClose): string {
  const info = gatewayCloseInfo(close.code)
  const reason = close.reason && close.reason !== info?.key ? ` (${close.reason})` : ''
  return info ? `${close.code} ${info.key}${reason}` : `${close.code}${reason}`
}

/** The channel the probe prefers: a read every runner answers without asking the browser anything. */
export const PREFERRED_CHANNEL = 'server:getStatus'

/**
 * The default channel: `server:getStatus` when registered, else the first registered one that RUN-10 lists as an
 * `invoke` a viewer may call (the runner's first such entry can be one that asks the browser for a dialog, which the
 * probe does not offer).
 */
export function defaultChannel(registered: readonly string[]): string | null {
  if (registered.includes(PREFERRED_CHANNEL) && cloudChannel(PREFERRED_CHANNEL)?.minRole === 'viewer') return PREFERRED_CHANNEL
  for (const channel of registered) {
    const entry = cloudChannel(channel)
    if (entry?.kind === 'invoke' && entry.minRole === 'viewer') return channel
  }
  return null
}

class Closed extends Error {
  constructor(readonly close: WsClose) {
    super(`closed ${close.code}`)
  }
}

async function nextOrClose(ws: RawWs, pred: (m: any) => boolean, timeoutMs: number): Promise<any> {
  try {
    return await ws.until(pred, timeoutMs)
  } catch (err) {
    if (ws.closed) throw new Closed(ws.closed)
    throw err
  }
}

export async function runProbe(o: ProbeOptions, out: (line: string) => void = console.log): Promise<number> {
  let url: string
  try {
    url = workspaceRpcUrl(o.base, o.org, o.workspace)
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err))
  }
  const base = new URL(o.base)
  let jar: string
  try {
    jar = readFileSync(o.cookieJar, 'utf8')
  } catch {
    throw new UsageError(`cannot read the cookie jar ${o.cookieJar}`)
  }
  const cookie = sessionCookieFromJar(jar, base.hostname)
  if (!cookie) {
    out(`no session cookie (${SESSION_COOKIE_NAMES.join(' or ')}) for ${base.hostname} in ${o.cookieJar}; sign in first (docs/cloud/sign-in.md)`)
    return 1
  }

  const started = performance.now()
  let opened: Awaited<ReturnType<typeof RawWs.open>>
  try {
    opened = await RawWs.open(url, { headers: { Origin: base.origin, Cookie: `${cookie.name}=${cookie.value}`, 'User-Agent': 'nexgile-gateway-probe' }, timeoutMs: o.timeoutMs })
  } catch (err) {
    out(`cannot reach ${url}: ${err instanceof Error ? err.message : String(err)}`)
    return 1
  }
  if (isRefused(opened)) {
    let code = ''
    let message = ''
    try {
      const body = JSON.parse(opened.body) as { error?: { code?: string; message?: string; details?: { reason?: string } } }
      code = body.error?.code ?? ''
      message = body.error?.message ?? ''
      if (body.error?.details?.reason) code += ` ${body.error.details.reason}`
    } catch {
      // not JSON
    }
    const retry = opened.headers['retry-after'] ? ` (Retry-After ${opened.headers['retry-after']} s)` : ''
    out(`upgrade refused: HTTP ${opened.status} ${code}${retry}${message ? ` - ${message}` : ''}`)
    return 1
  }
  const ws = opened
  try {
    const hid = `probe-handshake-${crypto.randomUUID()}`
    ws.sendJson({ id: hid, type: 'handshake', protocolVersion: PROTOCOL_VERSION, clientCapabilities: [] })
    const ack = await nextOrClose(ws, (m) => m?.type === 'handshake_ack' || m?.type === 'error', o.timeoutMs)
    if (ack.type !== 'handshake_ack') {
      out(`handshake refused: ${ack.error?.code ?? 'error'}`)
      return 1
    }
    const registered: string[] = Array.isArray(ack.registeredChannels) ? ack.registeredChannels : []
    out(`handshake_ack: ${registered.length} channels, protocol ${ack.protocolVersion ?? '?'}, maxMessageBytes ${ack.maxMessageBytes ?? '?'}, connected in ${(performance.now() - started).toFixed(1)} ms`)
    const channel = o.channel ?? defaultChannel(registered)
    if (!channel) {
      out('no channel to call: none of registeredChannels is an invoke a viewer may call (pass --channel)')
      return 1
    }
    out(`calling ${channel} ${o.count} time${o.count === 1 ? '' : 's'}`)
    const latencies: number[] = []
    const tally = new Map<string, number>()
    const paceStart = performance.now()
    for (let i = 0; i < o.count; i++) {
      const due = paceStart + (i * 1000) / o.rate
      const wait = due - performance.now()
      if (wait > 0) await Bun.sleep(wait)
      const id = `probe-${i}-${crypto.randomUUID()}`
      const t0 = performance.now()
      ws.sendJson({ id, type: 'request', channel, args: [] })
      const answer = await nextOrClose(ws, (m) => m?.id === id && (m.type === 'response' || m.type === 'error'), o.timeoutMs)
      const ms = performance.now() - t0
      latencies.push(ms)
      const status = answer.error ? `error ${answer.error.code ?? 'unknown'}` : 'ok'
      tally.set(status, (tally.get(status) ?? 0) + 1)
      if (o.count <= 20) out(`  #${i + 1} ${status} ${ms.toFixed(2)} ms`)
    }
    if (o.count > 20) for (const [status, n] of tally) out(`  ${status}: ${n}`)
    const sorted = [...latencies].sort((a, b) => a - b)
    out(`latency: p50 ${percentile(sorted, 50).toFixed(2)} ms, p95 ${percentile(sorted, 95).toFixed(2)} ms, max ${sorted.at(-1)!.toFixed(2)} ms over ${sorted.length} calls`)
    ws.close(1000)
    await ws.waitClose(2_000)
    return 0
  } catch (err) {
    if (err instanceof Closed) {
      out(`closed: ${describeClose(err.close)}`)
      return 2
    }
    out(`probe failed: ${err instanceof Error ? err.message : String(err)}`)
    ws.destroy()
    return 1
  }
}

if (import.meta.main) {
  let code: number
  try {
    code = await runProbe(parseProbeArgs(process.argv.slice(2)))
  } catch (err) {
    if (!(err instanceof UsageError)) throw err
    console.error(`${err.message}\n${PROBE_USAGE}`)
    code = 64
  }
  process.exit(code)
}
