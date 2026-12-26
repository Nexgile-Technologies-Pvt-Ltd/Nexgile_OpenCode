/**
 * What a test run has really called, counted from the stack's own logs: platform-api writes a line for each request
 * with its route's id, and a runner container one for the first use of each channel (`runner.channel_used`). The
 * recorder (`recorder.ts`) adds them to one file, because a container's log goes with the container.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { ROUTES } from '../../packages/platform-client/src/routes.ts'
import { CLOUD_CHANNELS } from '../../packages/protocol/src/cloud-availability.ts'
import { FEATURE_GROUPS, groupOfChannel, groupOfRoute, isOfOtherPlan, type GroupId } from './features.ts'

export interface Used {
  /** Answers below 400 */
  ok: number
  /** Answers from 400 to 499: refusals are tested too */
  refused: number
  /** Answers of 500 and above: each one is a defect until somebody has said why not */
  failed: number
  /** The longest answer, in milliseconds (0 for a channel, whose log line has no time) */
  maxMs: number
}

export interface Coverage {
  routes: Record<string, Used>
  channels: Record<string, Used>
}

export const emptyCoverage = (): Coverage => ({ routes: {}, channels: {} })

const PERSON_AUTH: ReadonlySet<string> = new Set(['session', 'session_or_token', 'public', 'oauth'])

/** The routes a person or a program of theirs calls. Runner, webhook and operator routes run by themselves, and another plan tests its own. */
export const personRoutes = (): string[] => Object.entries(ROUTES).filter(([id, route]) => PERSON_AUTH.has(String(route.auth)) && !isOfOtherPlan(id)).map(([id]) => id)

/** The channels a person's web app calls on a cloud runner. */
export const personChannels = (): string[] =>
  Object.entries(CLOUD_CHANNELS).filter(([, c]) => c.host === 'runner' && c.status === 'available' && c.kind === 'invoke' && c.callers !== 'platform').map(([name]) => name)

const add = (into: Record<string, Used>, key: string, result: 'ok' | 'refused' | 'failed', ms = 0): void => {
  const used = (into[key] ??= { ok: 0, refused: 0, failed: 0, maxMs: 0 })
  used[result]++
  used.maxMs = Math.max(used.maxMs, Math.round(ms))
}

/** A channel's answer when its handler threw something that names no reason; every other code says no for a reason. */
const FAILED_CODE = 'HANDLER_ERROR'

/** A connection writes no request line: platform-api says that it was made, with the kind of the connection. */
const SOCKET_ROUTES: Readonly<Record<string, string>> = { 'specs-collab': 'specs.collab.socket' }

/** Adds one log line; false when it is about something else. */
export function countLine(coverage: Coverage, line: string): boolean {
  const start = line.indexOf('{')
  if (start < 0 || !/"event":"(?:request|websocket_upgraded|runner\.channel_used)"/.test(line)) return false
  let entry: { event?: string; route?: string; kind?: string; status?: number; duration_ms?: number; fields?: { channel?: string; code?: string } }
  try {
    entry = JSON.parse(line.slice(start)) as typeof entry
  } catch {
    return false
  }
  if (entry.event === 'request' && entry.route && typeof entry.status === 'number') add(coverage.routes, entry.route, entry.status < 400 ? 'ok' : entry.status < 500 ? 'refused' : 'failed', entry.duration_ms)
  else if (entry.event === 'websocket_upgraded' && SOCKET_ROUTES[entry.kind ?? '']) add(coverage.routes, SOCKET_ROUTES[entry.kind!]!, 'ok')
  else if (entry.event === 'runner.channel_used' && entry.fields?.channel) {
    const { channel, code = '' } = entry.fields
    add(coverage.channels, channel, code === 'OK' ? 'ok' : code === FAILED_CODE ? 'failed' : 'refused')
  }
  else return false
  return true
}

export interface GroupCoverage {
  id: GroupId
  title: string
  routes: { all: number; used: number; missing: string[] }
  channels: { all: number; used: number; missing: string[] }
}

/** Used means: answered well at least once. A route that only ever refused is still missing. */
export function coverageByGroup(coverage: Coverage, unreachable: ReadonlySet<string> = new Set()): GroupCoverage[] {
  const part = (all: string[], used: Record<string, Used>) => {
    const missing = all.filter(id => !(used[id]?.ok) && !unreachable.has(id)).sort()
    return { all: all.length, used: all.filter(id => used[id]?.ok).length, missing }
  }
  const routes = personRoutes()
  const channels = personChannels()
  return FEATURE_GROUPS.map(group => ({
    id: group.id,
    title: group.title,
    routes: part(routes.filter(id => groupOfRoute(id)?.id === group.id), coverage.routes),
    channels: part(channels.filter(name => groupOfChannel(name)?.id === group.id), coverage.channels),
  }))
}

export interface Trouble {
  /** Routes and channels that answered with an error of the product's own, and how often */
  failed: Array<{ id: string; times: number }>
  /** The routes with an answer that took longer than `slowMs`, slowest first */
  slow: Array<{ id: string; ms: number }>
}

export function troubleIn(coverage: Coverage, slowMs = 2_000): Trouble {
  const failed = Object.entries({ ...coverage.routes, ...coverage.channels }).filter(([, u]) => u.failed > 0).map(([id, u]) => ({ id, times: u.failed }))
  const slow = Object.entries(coverage.routes).filter(([, u]) => u.maxMs > slowMs).map(([id, u]) => ({ id, ms: u.maxMs }))
  return { failed: failed.sort((a, b) => b.times - a.times), slow: slow.sort((a, b) => b.ms - a.ms) }
}

export function readJson<T>(file: string, otherwise: T): T {
  if (!existsSync(file)) return otherwise
  return JSON.parse(readFileSync(file, 'utf8')) as T
}

/** Written beside and renamed, so that a reader never sees half a file. */
export function writeJson(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.new`, `${JSON.stringify(value, null, 2)}\n`)
  renameSync(`${file}.new`, file)
}
