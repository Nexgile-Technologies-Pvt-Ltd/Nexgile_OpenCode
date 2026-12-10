#!/usr/bin/env bun
/**
 * Release health for the staged rollout (DSK-16 step 5): the numbers each rollout change is decided on, the halt rules,
 * and the rollout record they are written to.
 *
 *   bun scripts/release/release-health.ts capture --port <port> --out <file>
 *   bun scripts/release/release-health.ts health --release <version> --envelopes <file> [--json]
 *   bun scripts/release/release-health.ts record --file <record.md> --version <version>
 *       (--change <from>-<to> | --point-latest-to <version>) --reason <text>
 *       (--envelopes <file> | --crash-free <percent> --sessions <n> --users <n>) [--source <text>]
 *
 * `capture` is a local capture endpoint that stands in for Sentry (#580: the Sentry project does not exist yet): a
 * build made with `NEXGILE_SENTRY_DSN=http://rehearsal@127.0.0.1:<port>/1` sends it what it would send Sentry (events,
 * release-health sessions, minidumps), and every envelope is appended to <file> as one JSON line `{"at", "body"}`
 * (body in base64: a minidump is binary). It runs until it is stopped.
 *
 * `health` reads such a file and prints, for one release, what Sentry's release health shows: sessions, crashed and
 * abnormal sessions, crash-free sessions, the users reporting, and the crash groups with the share of users each
 * reached; then the halt rules of docs/release.md "Before a stable release": halt on a crash-free sessions value under
 * 99.5% once at least 200 sessions are reported, or on a crash group first seen in this release that reached more than
 * 1% of its users. Only installs whose users agreed to crash reports send anything, so these numbers never prove a
 * release is fine: read the support address and the GitHub issues too.
 *
 * `record` appends one row to the rollout record (docs/release.md "The rollout record"), with the numbers read from
 * the capture file or, for a real release, the values read from Sentry at that moment.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { gunzipSync } from 'node:zlib'

/** docs/release.md "Before a stable release" step 5 (Proposed; the owner may change them in the go comment). */
export const HALT_RULES = {
  /** Halt when crash-free sessions fall below this percentage over the last 24 hours ... */
  minCrashFreeSessions: 99.5,
  /** ... once at least this many sessions are reported for the release. */
  minSessions: 200,
  /** Halt when a crash group first seen in this release reached more than this share of its users (percent). */
  maxNewGroupUsers: 1,
} as const

export interface EnvelopeItem {
  header: Record<string, unknown>
  /** The parsed payload, or null for a binary one (a minidump). */
  payload: Record<string, unknown> | null
}

/** One captured envelope: the envelope header and its items (Sentry's envelope format: JSON lines, `length` for binary). */
export interface Envelope {
  header: Record<string, unknown>
  items: EnvelopeItem[]
}

const NEWLINE = 0x0a

function parseJsonObject(bytes: Buffer): Record<string, unknown> | null {
  try {
    const value = JSON.parse(bytes.toString('utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Parses one envelope body. An item with a `length` takes exactly that many bytes; one without runs to the newline. */
export function parseEnvelope(body: Buffer | string): Envelope {
  const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body
  let at = 0
  const line = (): Buffer => {
    const end = bytes.indexOf(NEWLINE, at)
    const out = bytes.subarray(at, end === -1 ? bytes.length : end)
    at = end === -1 ? bytes.length : end + 1
    return out
  }
  const header = parseJsonObject(line()) ?? {}
  const items: EnvelopeItem[] = []
  while (at < bytes.length) {
    const raw = line()
    if (raw.length === 0) continue
    const itemHeader = parseJsonObject(raw)
    if (!itemHeader) break
    let payloadBytes: Buffer
    if (typeof itemHeader.length === 'number') {
      payloadBytes = bytes.subarray(at, at + itemHeader.length)
      at += itemHeader.length
      if (bytes[at] === NEWLINE) at += 1
    } else {
      payloadBytes = line()
    }
    items.push({ header: itemHeader, payload: itemHeader.type === 'attachment' ? null : parseJsonObject(payloadBytes) })
  }
  return { header, items }
}

/** The capture file's lines: `{"at": ISO time, "body": base64}`. */
export function readCaptureFile(file: string): Envelope[] {
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line) as { at: string; body: string })
    .map(entry => parseEnvelope(Buffer.from(entry.body, 'base64')))
}

export interface CrashGroup {
  /** What groups the crash: the event's fingerprint, else its first exception's type and value, else the native crash. */
  key: string
  events: number
  users: number
  /** Share of the release's users reporting, in percent. */
  usersPercent: number
  /** True when no other release in the capture has the group. */
  isNew: boolean
}

export interface ReleaseHealth {
  release: string
  sessions: number
  crashed: number
  abnormal: number
  errored: number
  /** Crash-free sessions in percent (null without sessions), as Sentry counts it: sessions that did not end crashed. */
  crashFreeSessions: number | null
  /** Distinct installs reporting (the session's `did`, the crash report ID). */
  users: number
  crashGroups: CrashGroup[]
}

export interface HealthDecision {
  halt: boolean
  reasons: string[]
}

const SESSION_END_RANK: Record<string, number> = { ok: 0, exited: 1, errored: 2, abnormal: 3, crashed: 4 }

function releaseOf(payload: Record<string, unknown>): string | undefined {
  const attrs = payload.attrs as Record<string, unknown> | undefined
  const fromAttrs = attrs && typeof attrs.release === 'string' ? attrs.release : undefined
  return fromAttrs ?? (typeof payload.release === 'string' ? payload.release : undefined)
}

/** Is this event a crash: an unhandled error or a native crash (an event sent with a minidump)? */
function isCrash(payload: Record<string, unknown>, withMinidump: boolean): boolean {
  if (withMinidump) return true
  if (payload.level === 'fatal') return true
  const values = ((payload.exception as { values?: Array<Record<string, unknown>> } | undefined)?.values) ?? []
  return values.some(v => (v.mechanism as { handled?: boolean } | undefined)?.handled === false)
}

function groupKey(payload: Record<string, unknown>, withMinidump: boolean): string {
  const fingerprint = payload.fingerprint
  if (Array.isArray(fingerprint) && fingerprint.length > 0 && !(fingerprint.length === 1 && fingerprint[0] === '{{ default }}')) {
    return fingerprint.join(' ')
  }
  const values = ((payload.exception as { values?: Array<Record<string, unknown>> } | undefined)?.values) ?? []
  const last = values[values.length - 1]
  if (last) return `${String(last.type ?? 'Error')}: ${String(last.value ?? '')}`.trim()
  return withMinidump ? 'native crash (minidump)' : String(payload.message ?? 'unknown crash')
}

function userOf(payload: Record<string, unknown>, envelopeHeader: Record<string, unknown>): string | undefined {
  const user = payload.user as { id?: unknown } | undefined
  if (user && typeof user.id === 'string') return user.id
  const trace = envelopeHeader.trace as { user_id?: unknown } | undefined
  return trace && typeof trace.user_id === 'string' ? trace.user_id : undefined
}

/** Release health for one release, from the captured envelopes of every release (other releases tell what is new). */
export function releaseHealth(envelopes: Envelope[], release: string): ReleaseHealth {
  // A session is sent at its start and again when it ends; its last word (the worst status) counts
  const sessions = new Map<string, { status: string; did?: string }>()
  let aggregated = { total: 0, crashed: 0, abnormal: 0, errored: 0 }
  const aggregatedUsers = new Set<string>()
  const groups = new Map<string, { events: number; users: Set<string>; releases: Set<string> }>()

  for (const envelope of envelopes) {
    const withMinidump = envelope.items.some(item => item.header.attachment_type === 'event.minidump')
    for (const item of envelope.items) {
      const payload = item.payload
      if (!payload) continue
      if (item.header.type === 'session') {
        if (releaseOf(payload) !== release || typeof payload.sid !== 'string') continue
        const status = typeof payload.status === 'string' ? payload.status : 'ok'
        const before = sessions.get(payload.sid)
        const did = typeof payload.did === 'string' ? payload.did : before?.did
        const keep = before && (SESSION_END_RANK[before.status] ?? 0) > (SESSION_END_RANK[status] ?? 0) ? before.status : status
        // A session that later reports errors still counts as errored at least
        const errors = typeof payload.errors === 'number' ? payload.errors : 0
        sessions.set(payload.sid, { status: keep === 'exited' && errors > 0 ? 'errored' : keep, did })
      } else if (item.header.type === 'sessions') {
        if (releaseOf(payload) !== release) continue
        for (const bucket of (payload.aggregates as Array<Record<string, unknown>> | undefined) ?? []) {
          const n = (key: string) => (typeof bucket[key] === 'number' ? (bucket[key] as number) : 0)
          aggregated = {
            total: aggregated.total + n('exited') + n('errored') + n('abnormal') + n('crashed'),
            crashed: aggregated.crashed + n('crashed'),
            abnormal: aggregated.abnormal + n('abnormal'),
            errored: aggregated.errored + n('errored'),
          }
          if (typeof bucket.did === 'string') aggregatedUsers.add(bucket.did)
        }
      } else if (item.header.type === 'event') {
        if (!isCrash(payload, withMinidump)) continue
        const key = groupKey(payload, withMinidump)
        const group = groups.get(key) ?? { events: 0, users: new Set<string>(), releases: new Set<string>() }
        const eventRelease = releaseOf(payload) ?? (envelope.header.trace as { release?: string } | undefined)?.release
        if (eventRelease) group.releases.add(eventRelease)
        if (eventRelease === release) {
          group.events += 1
          const user = userOf(payload, envelope.header)
          if (user) group.users.add(user)
        }
        groups.set(key, group)
      }
    }
  }

  const statuses = [...sessions.values()].map(s => s.status)
  const total = statuses.length + aggregated.total
  const crashed = statuses.filter(s => s === 'crashed').length + aggregated.crashed
  const abnormal = statuses.filter(s => s === 'abnormal').length + aggregated.abnormal
  const errored = statuses.filter(s => s === 'errored').length + aggregated.errored
  const users = new Set([...[...sessions.values()].flatMap(s => (s.did ? [s.did] : [])), ...aggregatedUsers])
  for (const group of groups.values()) for (const user of group.users) users.add(user)

  const crashGroups = [...groups.entries()]
    .filter(([, g]) => g.events > 0)
    .map(([key, g]) => ({
      key,
      events: g.events,
      users: g.users.size,
      usersPercent: users.size ? round((100 * g.users.size) / users.size) : 0,
      isNew: [...g.releases].every(r => r === release),
    }))
    .sort((a, b) => b.users - a.users || b.events - a.events || a.key.localeCompare(b.key))

  return {
    release,
    sessions: total,
    crashed,
    abnormal,
    errored,
    crashFreeSessions: total ? round((100 * (total - crashed)) / total) : null,
    users: users.size,
    crashGroups,
  }
}

function round(n: number): number {
  return Math.floor(n * 100) / 100
}

/** The halt rules of docs/release.md "Before a stable release" step 5, against one release's numbers. */
export function haltDecision(health: ReleaseHealth, rules = HALT_RULES): HealthDecision {
  const reasons: string[] = []
  if (health.crashFreeSessions !== null && health.sessions >= rules.minSessions && health.crashFreeSessions < rules.minCrashFreeSessions) {
    reasons.push(`crash-free sessions ${health.crashFreeSessions}% < ${rules.minCrashFreeSessions}% over ${health.sessions} sessions`)
  }
  for (const group of health.crashGroups) {
    if (group.isNew && group.usersPercent > rules.maxNewGroupUsers) {
      reasons.push(`new crash group "${group.key}" reached ${group.users} of ${health.users} users (${group.usersPercent}% > ${rules.maxNewGroupUsers}%)`)
    }
  }
  return { halt: reasons.length > 0, reasons }
}

export function healthReport(health: ReleaseHealth, decision: HealthDecision): string {
  const lines = [
    `Release ${health.release}: ${health.sessions} sessions (${health.crashed} crashed, ${health.abnormal} abnormal, ${health.errored} errored), ` +
      `crash-free sessions ${health.crashFreeSessions === null ? 'n/a' : `${health.crashFreeSessions}%`}, ${health.users} users reporting`,
    ...health.crashGroups.map(g => `  crash group${g.isNew ? ' (new)' : ''}: ${g.key}: ${g.events} events, ${g.users} users (${g.usersPercent}%)`),
    decision.halt ? `HALT: ${decision.reasons.join('; ')}` : 'No halt rule met',
  ]
  return lines.join('\n')
}

/** docs/release.md "The rollout record": one row per change of the share, a halt included. */
export const RECORD_HEADER = [
  '| Time (UTC) | Version | Change | Reason | Crash-free sessions | Sessions | Users reporting | Source |',
  '|---|---|---|---|---|---|---|---|',
]

export interface RecordRow {
  time: Date
  version: string
  /** The share before and after, or the earlier version `latest/` points to instead (rollout.ts --point-latest-to). */
  change: { from: number; to: number } | { pointLatestTo: string }
  reason: string
  crashFreeSessions: number | null
  sessions: number
  users: number
  source: string
}

function changeText(change: RecordRow['change']): string {
  if ('pointLatestTo' in change) return `latest/ points to ${change.pointLatestTo}`
  return `${change.from}% → ${change.to}%${change.to === 0 && change.from > 0 ? ' (halt)' : ''}`
}

export function recordRow(row: RecordRow): string {
  const cell = (text: string) => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ')
  const change = cell(changeText(row.change))
  return `| ${row.time.toISOString().slice(0, 16).replace('T', ' ')} | ${cell(row.version)} | ${change} | ${cell(row.reason)} | ${row.crashFreeSessions === null ? 'n/a' : `${row.crashFreeSessions}%`} | ${row.sessions} | ${row.users} | ${cell(row.source)} |`
}

/** Appends a row, writing the table's header first into a new or empty file. */
export function appendRecord(file: string, row: RecordRow): string {
  const line = recordRow(row)
  const existing = existsSync(file) ? readFileSync(file, 'utf8') : ''
  if (!existing.includes(RECORD_HEADER[0]!)) {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, `${existing}${existing && !existing.endsWith('\n') ? '\n' : ''}${existing ? '\n' : ''}${RECORD_HEADER.join('\n')}\n`)
  }
  appendFileSync(file, `${line}\n`)
  return line
}

/** Parses `10-50`, `10->50` or `10→50` into the share before and after. */
export function parseChange(text: string): { from: number; to: number } {
  const match = text.trim().match(/^(\d{1,3})\s*(?:-|->|→)\s*(\d{1,3})$/)
  if (!match) throw new Error(`--change must be <from>-<to> in percent, such as 10-50 (got "${text}")`)
  const [from, to] = [Number(match[1]), Number(match[2])]
  if (from > 100 || to > 100) throw new Error(`--change percentages must be 0 to 100 (got "${text}")`)
  return { from, to }
}

/** The local capture endpoint: Sentry's envelope route, each envelope appended to `out`. */
export function startCapture(port: number, out: string): { url: string; stop: () => void } {
  mkdirSync(dirname(out), { recursive: true })
  if (!existsSync(out)) writeFileSync(out, '')
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(request) {
      const url = new URL(request.url)
      if (request.method === 'GET' && url.pathname === '/healthz') return new Response('ok')
      if (request.method === 'POST' && /^\/api\/\d+\/envelope\/?$/.test(url.pathname)) {
        let body = Buffer.from(await request.arrayBuffer())
        if (request.headers.get('content-encoding') === 'gzip') body = gunzipSync(body)
        appendFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), body: body.toString('base64') })}\n`)
        return Response.json({})
      }
      return new Response('not found', { status: 404 })
    },
  })
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) }
}

const USAGE = [
  'usage: bun scripts/release/release-health.ts capture --port <port> --out <file>',
  '       bun scripts/release/release-health.ts health --release <version> --envelopes <file> [--json]',
  '       bun scripts/release/release-health.ts record --file <record.md> --version <version> (--change <from>-<to> | --point-latest-to <version>) --reason <text>',
  '           (--envelopes <file> | --crash-free <percent> --sessions <n> --users <n>) [--source <text>]',
].join('\n')

function parseFlags(argv: string[]): Record<string, string | true> {
  const flags: Record<string, string | true> = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument ${arg}`)
    const name = arg.slice(2)
    if (name === 'json') {
      flags.json = true
      continue
    }
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`)
    flags[name] = value
    i++
  }
  return flags
}

function need(flags: Record<string, string | true>, name: string): string {
  const value = flags[name]
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`--${name} is required`)
  return value
}

function count(flags: Record<string, string | true>, name: string): number {
  const value = Number(need(flags, name))
  if (!Number.isInteger(value) || value < 0) throw new Error(`--${name} must be a whole number`)
  return value
}

export async function main(argv: string[], out: (line: string) => void = console.log, now = () => new Date()): Promise<number> {
  const [command, ...rest] = argv
  try {
    const flags = parseFlags(rest)
    switch (command) {
      case 'capture': {
        const port = Number(need(flags, 'port'))
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port must be a port number')
        const capture = startCapture(port, need(flags, 'out'))
        out(`Capture endpoint on ${capture.url}: build with NEXGILE_SENTRY_DSN=http://rehearsal@127.0.0.1:${port}/1`)
        await new Promise<void>(resolve => {
          const done = () => resolve()
          process.on('SIGINT', done)
          process.on('SIGTERM', done)
        })
        capture.stop()
        return 0
      }
      case 'health': {
        const health = releaseHealth(readCaptureFile(need(flags, 'envelopes')), need(flags, 'release'))
        const decision = haltDecision(health)
        out(flags.json ? JSON.stringify({ ...health, ...decision }, null, 2) : healthReport(health, decision))
        return 0
      }
      case 'record': {
        const version = need(flags, 'version')
        if (typeof flags.change === 'string' && typeof flags['point-latest-to'] === 'string') throw new Error('--change and --point-latest-to cannot go together')
        const change: RecordRow['change'] = typeof flags['point-latest-to'] === 'string' ? { pointLatestTo: flags['point-latest-to'] } : parseChange(need(flags, 'change'))
        let numbers: { crashFreeSessions: number | null; sessions: number; users: number }
        let source: string
        if (typeof flags.envelopes === 'string') {
          const health = releaseHealth(readCaptureFile(flags.envelopes), version)
          numbers = health
          source = typeof flags.source === 'string' ? flags.source : 'capture endpoint'
        } else {
          const crashFree = Number(need(flags, 'crash-free'))
          if (!(crashFree >= 0 && crashFree <= 100)) throw new Error('--crash-free must be a percentage')
          numbers = { crashFreeSessions: crashFree, sessions: count(flags, 'sessions'), users: count(flags, 'users') }
          source = typeof flags.source === 'string' ? flags.source : 'Sentry release health'
        }
        out(appendRecord(need(flags, 'file'), { time: now(), version, change, reason: need(flags, 'reason'), ...numbers, source }))
        return 0
      }
      default:
        throw new Error(command ? `Unknown command ${command}` : 'A command is required')
    }
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    console.error(USAGE)
    return 2
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
