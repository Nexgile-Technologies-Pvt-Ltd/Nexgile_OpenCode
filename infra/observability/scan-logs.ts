#!/usr/bin/env bun
/**
 * Looks for personal data, secrets and customer content in log lines and spans (OPS-04 step 1, extended by OPS-07
 * step 6). The shapes:
 *
 * - OPS-04's `LOG_LEAK_RULES` (`@nexgile/shared/telemetry/log-schema`): email addresses, GitHub tokens (`ghs_`, `ghp_`,
 *   `gho_`, `github_pat_`, …), `sk-ant-` and `sk-` keys, a value after `Bearer ` and JWT-shaped strings;
 * - the other secret shapes of `redaction.ts`'s `redactSecretsInText`: a secret after its name (`password=…`,
 *   `"token": "…"`, `api_key: …`; a value of 8 characters or more with a letter and a digit), `Authorization: Basic …`,
 *   AWS access key ids (`AKIA…`), Slack tokens (`xoxb-…`) and a password in a URL (`scheme://user:password@host`);
 * - the chat content the local stack and its suites use (`infra/dev/seed/seed-content.ts`: the tests' prompts and the
 *   fake model's reply);
 * - OPS-12's canary value (`infra/.data/isolation/canary.json`, when the `isolation-fixtures` seed made one).
 *
 * The services' redaction markers (`[REDACTED]`, `[REDACTED_EMAIL]`, `[redacted:<rule>]`) are not findings.
 *
 *   bun run infra/observability/scan-logs.ts [files or folders...] [--source local] [--since 24h] [--json]
 *   bun run infra/observability/scan-logs.ts --source staging --since 24h
 *
 * `--source local` (the default) reads, without paths, the local stack's logs: `infra/.data/logs/`, where `cloud:dev`
 * writes each host service's output and Compose's, and `bun run test:platform` keeps platform-api's log lines and
 * spans of its run (`test-platform/`). There, and only there, the seeded people's addresses (`…@acme.test`) are allowed
 * in the output of the tools around the services (Compose's database and mail server, the fake GitHub, the seeds); in
 * a Nexgile service's own output (`platform-api.log`, `runner.log`, `web.log`, `test-platform/`) and in any service's
 * JSON line or span, one is a finding. `--env` is the older name of `--source`.
 *
 * Folders are read recursively; `.gz` files are unpacked; bytes that are not UTF-8 are read as replacement characters,
 * so a binary file never stops the scan. With `--since`, a JSON line whose `ts` is older is skipped (other lines are
 * always read). A finding prints the file, the line number, the rule and the first 4 characters and length of the
 * match, never the match itself. Exit 0 with no finding, 1 with findings, 2 on a usage error.
 *
 * `--loki <url>` reads a Loki log store instead of files (OPS-04 M2): every stream with a `service_name`, from
 * `--since` (default 24 h) to now, each entry scanned as its service's JSON line (the line's message with the fields
 * the collector keeps as labels and structured metadata). A service's entries are its own output, so the seeded
 * addresses are findings there too. `--source staging|production` reads that environment's Grafana Cloud Loki
 * (D10) from `NEXGILE_LOKI_URL`, with `NEXGILE_LOKI_USER` and `NEXGILE_LOKI_TOKEN` when it needs basic auth (owner-only
 * accounts, #580); without them it says so and exits 2. Locally, with the `otel` profile:
 *
 *   bun run infra/observability/scan-logs.ts --loki http://127.0.0.1:3300/api/datasources/proxy/uid/loki --since 24h
 *
 * OPS-03's `stack` job runs `--source local` after the platform and isolation suites (`.github/workflows/cloud-ci.yml`).
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { findLeaks, maskMatch, SERVICE_NAMES, type Leak } from '@nexgile/shared/telemetry/log-schema'
import { SEED_CONTENT } from '../dev/seed/seed-content.ts'
import { readCanary } from '../dev/seed/isolation-fixtures.ts'

export const SCAN_SOURCES = ['local', 'staging', 'production'] as const
export type ScanSource = (typeof SCAN_SOURCES)[number]

export interface Finding {
  file: string
  line: number
  rule: string
  masked: string
}

export interface ScanResult {
  files: number
  lines: number
  skipped: number
  findings: Finding[]
}

export interface ScanOptions {
  /** Skip JSON lines whose `ts` is before this time (ms since the epoch). */
  since?: number
  /** Shown paths are relative to this folder. */
  base?: string
  /** `local` allows the seeded `@….test` addresses outside a service's own lines; any other value (or none) allows none. */
  source?: ScanSource
  /** OPS-12's canary value: any line holding it is a finding. */
  canary?: string | null
  /** Texts no line may hold (default: SEED_CONTENT). */
  content?: readonly string[]
}

/** A rule of OPS-07's own: a pattern, and a check of each match (the default keeps every match). */
interface ScanRule {
  id: string
  pattern: RegExp
  /** Lower-case texts one of which every match holds (the rule is skipped when a line has none). */
  hints: readonly string[]
  keep?: (match: RegExpMatchArray) => boolean
}

/** A value that is a redaction marker, not a secret. */
const MARKER = /^(?:\[(?:REDACTED|redacted)[^\]]*\]|<redacted>|\*{3,}|REDACTED|%5BREDACTED%5D|x{3,})$/i
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A secret after its name: long enough and with both a letter and a digit, so prose (`password: required`) is not one. */
function secretLike(value: string | undefined): boolean {
  if (!value || value.length < 8 || MARKER.test(value) || UUID.test(value)) return false
  return /[A-Za-z]/.test(value) && /\d/.test(value)
}

/** The secret shapes of redaction.ts's `TEXT_SECRET_PATTERNS` that `LOG_LEAK_RULES` does not already cover. */
export const SECRET_RULES: readonly ScanRule[] = [
  {
    id: 'secret-assignment',
    pattern: /(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|token)["']?\s*[:=]\s*["']?([^\s"',;&]+)/gi,
    hints: ['key', 'token', 'secret', 'passw'],
    keep: (m) => secretLike(m[1]),
  },
  {
    id: 'authorization',
    pattern: /\bauthorization["']?\s*[:=]\s*["']?(?:basic|token)\s+([^\s,;"']+)/gi,
    hints: ['authorization'],
    keep: (m) => !!m[1] && m[1].length >= 8 && !MARKER.test(m[1]),
  },
  { id: 'aws-key', pattern: /\bAKIA[A-Z0-9]{16}\b/g, hints: ['akia'] },
  { id: 'slack-token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, hints: ['xox'] },
  {
    id: 'url-password',
    pattern: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:([^\s@/]+)@/gi,
    hints: ['://'],
    keep: (m) => !!m[1] && !MARKER.test(m[1]),
  },
]

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** One rule per text: `seed-content` for the chat content, `canary` for OPS-12's value. */
function textRules(content: readonly string[], canary: string | null | undefined): ScanRule[] {
  const rules: ScanRule[] = content
    .filter((t) => t.length > 0)
    .map((t) => ({ id: 'seed-content', pattern: new RegExp(escapeRegExp(t), 'g'), hints: [t.toLowerCase()] }))
  if (canary) rules.push({ id: 'canary', pattern: new RegExp(escapeRegExp(canary), 'g'), hints: [canary.toLowerCase()] })
  return rules
}

const SERVICES: ReadonlySet<string> = new Set(Object.values(SERVICE_NAMES))

/** A JSON line written by a Nexgile service (its log line or, from platform-api's test tracer, a span). */
export function isServiceLine(line: string): boolean {
  if (!line.startsWith('{')) return false
  try {
    const value = JSON.parse(line) as { service?: unknown }
    return typeof value?.service === 'string' && SERVICES.has(value.service)
  } catch {
    return false
  }
}

/**
 * A Nexgile service's own output: cloud:dev's `<service id>.log` of platform-api, the host runner and the web app, and
 * what `test:platform` keeps of platform-api in `test-platform/`. Every line in it is the service's, JSON or not.
 */
export const SERVICE_OUTPUT = /(?:^|[\\/])(?:platform-api|runner|web|coediting)(?:\.[^\\/]*)?\.(?:log|jsonl)(?:\.gz)?$|(?:^|[\\/])test-platform[\\/]/

/** A seeded person's address: its domain ends with `.test`, which no real address has (RFC 2606). */
export function isSeedAddress(address: string): boolean {
  return /\.test$/i.test(address)
}

function intersects(a: { index: number; length: number }, b: { index: number; length: number }): boolean {
  return a.index < b.index + b.length && b.index < a.index + a.length
}

/** Every finding in one line, in order of position. */
export function lineFindings(line: string, options: Pick<ScanOptions, 'source'> & { rules: readonly ScanRule[]; serviceOutput?: boolean }): Leak[] {
  let leaks = findLeaks(line) as Leak[]
  if (options.source === 'local' && !options.serviceOutput && leaks.some((l) => l.rule === 'email')) {
    let service: boolean | undefined
    leaks = leaks.filter((l) => {
      if (l.rule !== 'email' || !isSeedAddress(line.slice(l.index, l.index + l.length))) return true
      service ??= isServiceLine(line)
      return service
    })
  }
  // OPS-04's rules first; a match of another rule over the same characters is the same leak, counted once
  const found: Leak[] = [...leaks]
  let lower: string | undefined
  for (const rule of options.rules) {
    lower ??= line.toLowerCase()
    if (!rule.hints.some((hint) => lower!.includes(hint))) continue
    rule.pattern.lastIndex = 0
    for (const m of line.matchAll(rule.pattern)) {
      if (rule.keep && !rule.keep(m)) continue
      const leak: Leak = { rule: rule.id, index: m.index ?? 0, length: m[0].length, masked: maskMatch(m[0]) }
      if (found.some((f) => intersects(f, leak))) continue
      found.push(leak)
    }
  }
  return found.sort((a, b) => a.index - b.index)
}

const DURATION = /^(\d+)(m|h|d)$/

/** `30m`, `24h`, `7d` in milliseconds; null when it is none of those. */
export function parseDuration(text: string): number | null {
  const m = DURATION.exec(text.trim())
  if (!m) return null
  return Number(m[1]) * { m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as 'm' | 'h' | 'd']
}

function filesUnder(path: string): string[] {
  const stat = statSync(path)
  if (!stat.isDirectory()) return [path]
  return readdirSync(path)
    .sort()
    .flatMap((name) => filesUnder(join(path, name)))
}

function textOf(path: string): string {
  let bytes: Uint8Array = readFileSync(path)
  if (path.endsWith('.gz')) bytes = gunzipSync(bytes)
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

/** The `ts` of a JSON line in ms, or null when the line is not JSON or has none. */
function lineTime(line: string): number | null {
  if (!line.startsWith('{')) return null
  const m = /"ts"\s*:\s*"([^"]+)"/.exec(line)
  if (!m) return null
  const t = Date.parse(m[1]!)
  return Number.isNaN(t) ? null : t
}

export function scanPaths(paths: string[], options: ScanOptions = {}): ScanResult {
  const result: ScanResult = { files: 0, lines: 0, skipped: 0, findings: [] }
  const rules = [...SECRET_RULES, ...textRules(options.content ?? SEED_CONTENT, options.canary)]
  for (const file of paths.flatMap(filesUnder)) {
    result.files++
    // Shown with `/`, on Windows too (DSK-06)
    const shown = options.base ? relative(options.base, file).split(sep).join('/') : file
    const serviceOutput = SERVICE_OUTPUT.test(file)
    const lines = textOf(file).split('\n')
    lines.forEach((line, index) => {
      if (line.length === 0) return
      if (options.since !== undefined) {
        const t = lineTime(line)
        if (t !== null && t < options.since) {
          result.skipped++
          return
        }
      }
      result.lines++
      for (const leak of lineFindings(line, { source: options.source, rules, serviceOutput })) {
        result.findings.push({ file: shown, line: index + 1, rule: leak.rule, masked: leak.masked })
      }
    })
  }
  return result
}

/** What reads a Loki log store: its base URL (the part before `/loki/api/v1/…`) and, for Grafana Cloud, basic auth. */
export interface LokiSource {
  url: string
  user?: string
  token?: string
  fetch?: typeof fetch
  /** Entries per request (Loki's own limit is 5,000 by default). */
  pageSize?: number
}

interface LokiStream {
  stream: Record<string, string>
  values: Array<[string, string, Record<string, string>?]>
}

/**
 * Every entry of every stream with a `service_name` from `since` to `until` (ms), page by page in time order, as the
 * JSON line its service wrote: the entry's message as `msg`, with the stream's labels and the entry's structured
 * metadata (the fields the collector parsed out of the line) around it.
 */
export async function* lokiLines(source: LokiSource, since: number, until: number): AsyncGenerator<{ service: string; line: string }> {
  const doFetch = source.fetch ?? fetch
  const pageSize = source.pageSize ?? 5000
  const base = source.url.replace(/\/+$/, '')
  const headers: Record<string, string> = {}
  if (source.token) headers.authorization = `Basic ${Buffer.from(`${source.user ?? ''}:${source.token}`).toString('base64')}`
  let start = BigInt(since) * 1_000_000n
  const end = BigInt(until) * 1_000_000n
  for (let page = 0; start <= end; page++) {
    if (page > 100_000) throw new Error('Loki keeps answering full pages: stopped after 100,000')
    const params = new URLSearchParams({ query: '{service_name=~".+"}', start: String(start), end: String(end), limit: String(pageSize), direction: 'forward' })
    const res = await doFetch(`${base}/loki/api/v1/query_range?${params}`, { headers, signal: AbortSignal.timeout(60_000) })
    if (!res.ok) throw new Error(`Loki answered ${res.status} to query_range`)
    const body = (await res.json()) as { data?: { resultType?: string; result?: LokiStream[] } }
    const entries: Array<{ ts: bigint; service: string; line: string }> = []
    for (const stream of body.data?.result ?? []) {
      for (const [ts, message, metadata] of stream.values) {
        const fields: Record<string, unknown> = { ...stream.stream, ...metadata }
        const service = String(fields.service_name ?? 'unknown')
        entries.push({ ts: BigInt(ts), service, line: JSON.stringify({ ...fields, service, msg: message }) })
      }
    }
    entries.sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0))
    for (const e of entries) yield { service: e.service, line: e.line }
    if (entries.length < pageSize) return
    // The next page starts after the last entry of this one
    start = entries[entries.length - 1]!.ts + 1n
  }
}

/** The findings in a Loki log store (`file` is `loki:<service_name>`, `line` the entry's position in the scan). */
export async function scanLoki(source: LokiSource, options: ScanOptions & { since: number; until?: number }): Promise<ScanResult> {
  const result: ScanResult = { files: 0, lines: 0, skipped: 0, findings: [] }
  const rules = [...SECRET_RULES, ...textRules(options.content ?? SEED_CONTENT, options.canary)]
  const services = new Set<string>()
  for await (const { service, line } of lokiLines(source, options.since, options.until ?? Date.now())) {
    services.add(service)
    result.lines++
    // An entry is its service's own output: the seeded addresses are findings there too
    for (const leak of lineFindings(line, { source: options.source, rules, serviceOutput: true })) {
      result.findings.push({ file: `loki:${service}`, line: result.lines, rule: leak.rule, masked: leak.masked })
    }
  }
  result.files = services.size
  return result
}

function usage(message: string): never {
  console.error(`scan-logs: ${message}\nusage: bun run infra/observability/scan-logs.ts [files or folders... | --loki <url>] [--source local|staging|production] [--since 24h] [--json]`)
  process.exit(2)
}

if (import.meta.main) {
  const root = resolve(import.meta.dir, '..', '..')
  const args = process.argv.slice(2)
  const paths: string[] = []
  let since: number | undefined
  let json = false
  let source = 'local'
  let loki: string | undefined
  for (let i = 0; i < args.length; i++) {
    const [name, inline] = args[i]!.startsWith('--') && args[i]!.includes('=') ? args[i]!.split(/=(.*)/s) : [args[i]!, undefined]
    const value = () => inline ?? args[++i]
    if (name === '--since') {
      const ms = parseDuration(value() ?? '')
      if (ms === null) usage('--since takes a duration such as 30m, 24h or 7d')
      since = Date.now() - ms
    } else if (name === '--json') json = true
    else if (name === '--source' || name === '--env') source = value() ?? ''
    else if (name === '--loki') loki = value() ?? ''
    else if (name.startsWith('--')) usage(`unknown option ${name}`)
    else paths.push(resolve(name))
  }
  if (!(SCAN_SOURCES as readonly string[]).includes(source)) usage(`--source takes local, staging or production (got ${JSON.stringify(source)})`)
  if (source !== 'local' && loki === undefined) {
    loki = process.env.NEXGILE_LOKI_URL?.trim()
    if (!loki) {
      console.error(`scan-logs: reading ${source}'s log store needs NEXGILE_LOKI_URL (and NEXGILE_LOKI_USER and NEXGILE_LOKI_TOKEN for Grafana Cloud's Loki, #580). Scan exported files by passing their paths.`)
      process.exit(2)
    }
  }
  if (loki !== undefined) {
    if (paths.length > 0) usage('--loki reads the log store; give no paths with it')
    try {
      new URL(loki)
    } catch {
      usage(`--loki takes Loki's base URL (got ${JSON.stringify(loki)})`)
    }
    const canary = readCanary(join(root, 'infra', '.data'))?.value ?? null
    const from = since ?? Date.now() - 86_400_000
    let result: ScanResult
    try {
      result = await scanLoki({ url: loki, user: process.env.NEXGILE_LOKI_USER, token: process.env.NEXGILE_LOKI_TOKEN }, { since: from, source: source as ScanSource, canary })
    } catch (error) {
      console.error(`scan-logs: ${(error as Error).message}`)
      process.exit(2)
    }
    if (json) console.log(JSON.stringify(result, null, 2))
    else {
      for (const f of result.findings) console.log(`${f.file}:${f.line}: ${f.rule} ${f.masked}`)
      console.log(`${result.files} services, ${result.lines} entries since ${new Date(from).toISOString()}, ${result.findings.length} findings`)
    }
    process.exit(result.findings.length > 0 ? 1 : 0)
  }
  const stackLogs = paths.length === 0
  if (stackLogs) paths.push(join(root, 'infra', '.data', 'logs'))
  for (const p of paths) if (!existsSync(p)) usage(`${p} does not exist`)
  const canary = readCanary(join(root, 'infra', '.data'))?.value ?? null
  const result = scanPaths(paths, { since, base: process.cwd(), source: source as ScanSource, canary })
  if (json) console.log(JSON.stringify(result, null, 2))
  else {
    for (const f of result.findings) console.log(`${f.file}:${f.line}: ${f.rule} ${f.masked}`)
    const byRule = Object.entries(result.findings.reduce<Record<string, number>>((acc, f) => ({ ...acc, [f.rule]: (acc[f.rule] ?? 0) + 1 }), {}))
    console.log(`${result.files} files, ${result.lines} lines${result.skipped ? ` (${result.skipped} older lines skipped)` : ''}, ${result.findings.length} findings${byRule.length ? `: ${byRule.map(([r, n]) => `${r} ${n}`).join(', ')}` : ''}${stackLogs && !canary ? ' (no canary: the isolation-fixtures seed has not run)' : ''}`)
  }
  process.exit(result.findings.length > 0 ? 1 : 0)
}
