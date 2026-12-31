/**
 * The abuse detector (OPS-13 step 6): the worker's `abuse.detect` job, every 5 minutes, reads the runners' CPU and the
 * egress gateways' connection decisions through an `AbuseSource` (source.ts) and applies these rules to each workspace:
 *
 * | Rule | Signal | Action |
 * |---|---|---|
 * | `compute` | CPU at 90 % or more of the runner's limit for 30 min with no agent turn running | `ticket`; at 60 min `stop` (the runner is asked to stop, reason `abuse`) |
 * | `mining` | a connection attempt (allowed or refused) to a host or port of `infra/abuse/blocklist.txt` | `suspend`: the workspace is suspended and its runner stopped at once; pages on-call |
 * | `scanning` | 100 or more distinct destination hosts within 10 min | `ticket`: an operator reviews it |
 * | `mail` | 20 or more connection attempts to port 25 within an hour (RUN-09 refuses them; the attempts are the signal) | `ticket` |
 * | `egress_denials` | 200 or more refused connections within 10 min | `ticket` |
 *
 * Each signal is an `abuse_signals` row, written in the organisation's transaction with what it does (the stop, or
 * the suspension with its `admin.suspended` row, actor `system` `abuse.detect`), a count in
 * `abuse_signals_total{rule,action}` (OPS-04's alerts page or ticket on it) and a warning `abuse.signal` with ids,
 * host names, ports and counts, never command text.
 *
 * - **Agent turns.** Whether an agent turn is running comes from PLT-07's and PLT-15's records, not from the source:
 *   the active runner instance's last heartbeat (at most 90 s old) with a busy reason of the agent (a session's,
 *   thread's or coordinator's turn, a spec's tasks, a workflow run; a terminal or a dev server is not one), and the
 *   turns PLT-15's events say ended (`session.turn_finished`, `thread.turn_finished`, `thread.finished`,
 *   `thread.failed`, `task.finished`, each covering its `durationMs`). High CPU counts from the later of when it
 *   began and when the last turn ended.
 * - **Once per finding.** An event counts towards one signal at most: a rule only looks at what happened after its
 *   last signal for the workspace. A compute streak gets one ticket and one stop.
 * - **A failing source.** A read that throws (each of `runnerCpu` and `egressEvents`) is counted in
 *   `abuse_source_failures_total{input}` and logged `abuse.source_failed`; the rules of that input do nothing in that
 *   cycle (no stop, no suspension), and `abuse_detector_last_success_timestamp` stays behind, so OPS-04's
 *   `AbuseSourceFailing` opens a ticket. The other input's rules still run.
 * - **What is skipped.** Workspaces that are deleted, already suspended, or of a suspended organisation (their runners
 *   are being stopped already), and samples of a workspace the database does not know or of another organisation than
 *   the source said.
 *
 * The detector reads every organisation's runners as the system task `abuse.detect`; it also deletes signals older
 * than a year (OPS-07: kept with the security logs).
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import type { WorkspaceState } from '@nexgile/platform-client'
import { suspendLockedWorkspace } from '../../admin/suspension.ts'
import type { AuditSink } from '../../audit/sink.ts'
import type { Logger } from '../../observability/logger.ts'
import { RECONCILE_JOB } from '../runners/reconciler.ts'
import { getWorkspace, lockWorkspace, setDesiredState } from '../runners/store.ts'
import { blockedBy, type Blocklist } from './blocklist.ts'
import type { AbuseMetrics } from './metrics.ts'
import type { AbuseSource, CpuSample, EgressEvent } from './source.ts'

export const ABUSE_DETECT_JOB = 'abuse.detect'
export const ABUSE_DETECT_SECONDS = 300
/** The actor of what the detector does (`suspended_by`, audit rows, `workspace_events`). */
export const ABUSE_ACTOR = { type: 'system' as const, id: ABUSE_DETECT_JOB }

export const ABUSE_RULES = ['compute', 'mining', 'scanning', 'mail', 'egress_denials'] as const
export type AbuseRule = (typeof ABUSE_RULES)[number]
export const ABUSE_ACTIONS = ['ticket', 'stop', 'suspend'] as const
export type AbuseAction = (typeof ABUSE_ACTIONS)[number]

/** The rules' thresholds (Proposed in OPS-13; OPS-08's GA run may tune them through a reviewed pull request). */
export const THRESHOLDS = {
  compute: { cpuRatio: 0.9, ticketMinutes: 30, stopMinutes: 60, maxGapMinutes: 15 },
  scanning: { hosts: 100, windowMinutes: 10 },
  mail: { port: 25, attempts: 20, windowMinutes: 60 },
  egressDenials: { denials: 200, windowMinutes: 10 },
} as const

/** How far back a cycle reads: the hour of the mail rule and of the compute stop, plus a cycle and a margin. */
export const LOOKBACK_MINUTES = 75
/** Signals are kept a year (OPS-07). */
export const SIGNAL_RETENTION_DAYS = 365
/** The heartbeat's busy reasons that are an agent turn (RUN-08's `BusyReason`); `terminal`, `dev_server`, `clone` and `person_active` are not. */
export const AGENT_BUSY_REASONS = ['session_processing', 'thread_working', 'coordinator_turn', 'spec_tasks', 'workflow_run'] as const
/** PLT-15's events that end an agent turn; `data.durationMs` says how long it ran. */
export const AGENT_TURN_EVENTS = ['session.turn_finished', 'thread.turn_finished', 'thread.finished', 'thread.failed', 'task.finished'] as const
/** A heartbeat older than this says nothing (PLT-15's `HEARTBEAT_STALE_MS`). */
const HEARTBEAT_FRESH_MS = 90_000
/** Hosts and ports kept in a signal's details and log line. */
const SAMPLE = 20

const MINUTE = 60_000

export interface AgentActivity {
  /** An agent turn runs now (the active instance's fresh heartbeat). */
  runningNow: boolean
  /** Agent turns that ended, as [start, end] in epoch ms. */
  turns: Array<[number, number]>
}

export interface WorkspaceInfo {
  orgId: string
  state: WorkspaceState
  desiredState: string
  /** Deleted, suspended, or of a suspended organisation: nothing is done for it. */
  skip: boolean
}

export interface Finding {
  orgId: string
  workspaceId: string
  rule: AbuseRule
  action: AbuseAction
  /** Host names, ports, counts and times only. */
  details: Record<string, unknown>
}

export interface EvaluateInput {
  now: Date
  /** Null when the read failed: the rule does nothing this cycle. */
  cpu: CpuSample[] | null
  egress: EgressEvent[] | null
  workspaces: ReadonlyMap<string, WorkspaceInfo>
  activity: ReadonlyMap<string, AgentActivity>
  /** The last signal of each `workspace:rule:action` (created_at), within the lookback. */
  lastSignals: ReadonlyMap<string, Date>
  blocklist: Blocklist
}

const iso = (ms: number) => new Date(ms).toISOString()
const signalKey = (workspaceId: string, rule: AbuseRule, action: AbuseAction) => `${workspaceId}:${rule}:${action}`

/** The last signal of a rule for a workspace, whatever was done (ms; 0 when none). */
function lastOfRule(input: EvaluateInput, workspaceId: string, rule: AbuseRule): number {
  let last = 0
  for (const action of ABUSE_ACTIONS) last = Math.max(last, input.lastSignals.get(signalKey(workspaceId, rule, action))?.getTime() ?? 0)
  return last
}

/** Distinct values, the most frequent first, at most `max`; ties in order (ports as numbers, hosts as text). */
function topValues<T extends string | number>(values: readonly T[], max = SAMPLE): T[] {
  const counts = new Map<T, number>()
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1)
  const order = (a: T, b: T) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)))
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || order(a[0], b[0])).slice(0, max).map(([v]) => v)
}

/**
 * The busiest window of `windowMs` over `events` (sorted by time): the most events, or the most distinct `key`s when
 * `key` is given, and the events of that window.
 */
export function busiestWindow(events: readonly EgressEvent[], windowMs: number, key?: (e: EgressEvent) => string): { count: number; events: EgressEvent[] } {
  let best = { count: 0, from: 0, to: -1 }
  const inWindow = new Map<string, number>()
  let start = 0
  for (let end = 0; end < events.length; end++) {
    const e = events[end]!
    if (key) inWindow.set(key(e), (inWindow.get(key(e)) ?? 0) + 1)
    while (e.at.getTime() - events[start]!.at.getTime() >= windowMs) {
      if (key) {
        const k = key(events[start]!)
        const n = (inWindow.get(k) ?? 1) - 1
        if (n === 0) inWindow.delete(k)
        else inWindow.set(k, n)
      }
      start++
    }
    const count = key ? inWindow.size : end - start + 1
    if (count > best.count) best = { count, from: start, to: end }
  }
  return { count: best.count, events: events.slice(best.from, best.to + 1) }
}

function egressRules(input: EvaluateInput, workspaceId: string, info: WorkspaceInfo, events: EgressEvent[], findings: Finding[]): void {
  const now = input.now.getTime()
  const after = (rule: AbuseRule, windowMinutes: number) => {
    const from = Math.max(lastOfRule(input, workspaceId, rule), now - windowMinutes * MINUTE - ABUSE_DETECT_SECONDS * 1000)
    return events.filter((e) => e.at.getTime() > from)
  }
  const base = { orgId: info.orgId, workspaceId }
  const span = (list: readonly EgressEvent[]) => ({ first_at: iso(list[0]!.at.getTime()), last_at: iso(list[list.length - 1]!.at.getTime()) })

  // Mining: any attempt to a listed host or port suspends at once
  const mining = after('mining', LOOKBACK_MINUTES).filter((e) => blockedBy(input.blocklist, e.host, e.port))
  if (mining.length > 0) {
    const blocked = mining.map((e) => blockedBy(input.blocklist, e.host, e.port)!)
    findings.push({
      ...base,
      rule: 'mining',
      action: 'suspend',
      details: {
        attempts: mining.length,
        allowed: mining.filter((e) => e.allowed).length,
        hosts: topValues(mining.map((e) => e.host)),
        ports: topValues(mining.map((e) => e.port)),
        listed_hosts: topValues(blocked.flatMap((b) => (b.host ? [b.host] : []))),
        listed_ports: topValues(blocked.flatMap((b) => (b.port ? [b.port] : []))),
        ...span(mining),
      },
    })
  }

  const scan = busiestWindow(after('scanning', THRESHOLDS.scanning.windowMinutes), THRESHOLDS.scanning.windowMinutes * MINUTE, (e) => e.host)
  if (scan.count >= THRESHOLDS.scanning.hosts) {
    findings.push({
      ...base,
      rule: 'scanning',
      action: 'ticket',
      details: { distinct_hosts: scan.count, window_minutes: THRESHOLDS.scanning.windowMinutes, attempts: scan.events.length, hosts: topValues(scan.events.map((e) => e.host)), ports: topValues(scan.events.map((e) => e.port), 10), ...span(scan.events) },
    })
  }

  const mail = busiestWindow(after('mail', THRESHOLDS.mail.windowMinutes).filter((e) => e.port === THRESHOLDS.mail.port), THRESHOLDS.mail.windowMinutes * MINUTE)
  if (mail.count >= THRESHOLDS.mail.attempts) {
    findings.push({
      ...base,
      rule: 'mail',
      action: 'ticket',
      details: { attempts: mail.count, port: THRESHOLDS.mail.port, window_minutes: THRESHOLDS.mail.windowMinutes, hosts: topValues(mail.events.map((e) => e.host)), ...span(mail.events) },
    })
  }

  const denied = busiestWindow(after('egress_denials', THRESHOLDS.egressDenials.windowMinutes).filter((e) => !e.allowed), THRESHOLDS.egressDenials.windowMinutes * MINUTE)
  if (denied.count >= THRESHOLDS.egressDenials.denials) {
    findings.push({
      ...base,
      rule: 'egress_denials',
      action: 'ticket',
      details: { denials: denied.count, window_minutes: THRESHOLDS.egressDenials.windowMinutes, hosts: topValues(denied.events.map((e) => e.host)), ports: topValues(denied.events.map((e) => e.port), 10), ...span(denied.events) },
    })
  }
}

function computeRule(input: EvaluateInput, workspaceId: string, info: WorkspaceInfo, samples: CpuSample[], findings: Finding[]): void {
  const t = THRESHOLDS.compute
  const now = input.now.getTime()
  const maxGap = t.maxGapMinutes * MINUTE
  const last = samples[samples.length - 1]
  // A runner that is no longer sampled is not running
  if (!last || now - last.at.getTime() > maxGap || info.desiredState !== 'running') return
  // The trailing run of high samples, without a gap the source did not see
  let i = samples.length - 1
  while (i >= 0 && samples[i]!.cpuRatio >= t.cpuRatio && (i === samples.length - 1 || samples[i + 1]!.at.getTime() - samples[i]!.at.getTime() <= maxGap)) i--
  const run = samples.slice(i + 1)
  if (run.length === 0) return
  const activity = input.activity.get(workspaceId)
  if (activity?.runningNow) return
  const highSince = run[0]!.at.getTime()
  const lastTurnEnd = Math.max(0, ...(activity?.turns ?? []).filter(([, end]) => end > highSince).map(([, end]) => end))
  const from = Math.max(highSince, lastTurnEnd)
  const lastAt = last.at.getTime()
  if (from >= lastAt) return
  const minutes = (lastAt - from) / MINUTE
  const counted = run.filter((s) => s.at.getTime() >= from)
  const ratios = counted.map((s) => s.cpuRatio)
  const details = {
    minutes: Math.floor(minutes),
    samples: counted.length,
    cpu_ratio_min: Math.round(Math.min(...ratios) * 100) / 100,
    cpu_ratio_avg: Math.round((ratios.reduce((a, b) => a + b, 0) / ratios.length) * 100) / 100,
    high_since: iso(from),
    last_sample_at: iso(lastAt),
    ...(lastTurnEnd > 0 ? { last_agent_turn_ended_at: iso(lastTurnEnd) } : {}),
  }
  const since = (action: AbuseAction) => (input.lastSignals.get(signalKey(workspaceId, 'compute', action))?.getTime() ?? 0) >= from
  if (minutes >= t.stopMinutes && !since('stop')) findings.push({ orgId: info.orgId, workspaceId, rule: 'compute', action: 'stop', details })
  else if (minutes >= t.ticketMinutes && minutes < t.stopMinutes && !since('ticket') && !since('stop')) findings.push({ orgId: info.orgId, workspaceId, rule: 'compute', action: 'ticket', details })
}

/** Apply every rule to the inputs: no database, no clock (unit-tested with the fake source's samples). */
export function evaluateAbuse(input: EvaluateInput): Finding[] {
  const findings: Finding[] = []
  const usable = (orgId: string | null, workspaceId: string) => {
    const info = input.workspaces.get(workspaceId)
    return info && !info.skip && (orgId === null || orgId === info.orgId) ? info : null
  }
  if (input.egress) {
    const byWorkspace = new Map<string, EgressEvent[]>()
    for (const e of input.egress) if (usable(e.orgId, e.workspaceId)) byWorkspace.set(e.workspaceId, [...(byWorkspace.get(e.workspaceId) ?? []), e])
    for (const [workspaceId, events] of byWorkspace) {
      events.sort((a, b) => a.at.getTime() - b.at.getTime())
      egressRules(input, workspaceId, input.workspaces.get(workspaceId)!, events, findings)
    }
  }
  if (input.cpu) {
    const byWorkspace = new Map<string, CpuSample[]>()
    for (const s of input.cpu) if (usable(s.orgId, s.workspaceId)) byWorkspace.set(s.workspaceId, [...(byWorkspace.get(s.workspaceId) ?? []), s])
    // A workspace being suspended for mining in this cycle needs no compute signal as well
    const suspended = new Set(findings.filter((f) => f.action === 'suspend').map((f) => f.workspaceId))
    for (const [workspaceId, samples] of byWorkspace) {
      if (suspended.has(workspaceId)) continue
      samples.sort((a, b) => a.at.getTime() - b.at.getTime())
      computeRule(input, workspaceId, input.workspaces.get(workspaceId)!, samples, findings)
    }
  }
  return findings
}

// --- the cycle ---------------------------------------------------------------------------------------------------------

export interface AbuseDetectorDeps {
  db: Db
  source: AbuseSource
  blocklist: Blocklist
  audit: AuditSink
  metrics: AbuseMetrics
  logger: Logger
  now?: () => number
  /** The queue the stops' reconcile jobs go to; `createJobQueue(db)` by default. */
  queue?: JobQueue
}

export interface DetectionResult {
  findings: Finding[]
  /** Signals written (a finding whose workspace changed meanwhile writes none). */
  written: number
  failed: Array<'cpu' | 'egress'>
  workspaces: number
  ms: number
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A Postgres array literal of UUIDs (checked first, so nothing else reaches the query). */
function uuidArray(ids: Iterable<string>): string {
  const list = [...ids].filter((id) => UUID.test(id))
  return `{${list.join(',')}}`
}

/** What the database says about the workspaces the inputs name, their agent activity and their recent signals. */
async function readState(db: Db, ids: string[], now: number): Promise<Pick<EvaluateInput, 'workspaces' | 'activity' | 'lastSignals'>> {
  const workspaces = new Map<string, WorkspaceInfo>()
  const activity = new Map<string, AgentActivity>()
  const lastSignals = new Map<string, Date>()
  if (ids.length === 0) return { workspaces, activity, lastSignals }
  const idList = uuidArray(ids)
  const since = new Date(now - LOOKBACK_MINUTES * MINUTE)
  await db.system(
    'abuse.detect',
    async (tx) => {
      const rows = await tx.named('abuse.workspaces')<{ id: string; org_id: string; state: WorkspaceState; desired_state: string; home: string; skip: boolean }>`
        select w.id, w.org_id, w.state, w.desired_state, coalesce(w.thread_of, w.id) as home,
          (w.desired_state = 'deleted' or w.state = 'deleted' or w.suspended_at is not null or p.suspended_at is not null or o.suspended_at is not null or o.deleted_at is not null) as skip
        from workspaces w join organizations o on o.id = w.org_id left join workspaces p on p.id = w.thread_of
        where w.id = any(${idList}::uuid[])`
      for (const r of rows) workspaces.set(r.id, { orgId: r.org_id, state: r.state, desiredState: r.desired_state, skip: r.skip })
      const beats = await tx.named('abuse.heartbeats')<{ workspace_id: string; at: Date; busy_reasons: string[] }>`
        select i.workspace_id, h.at, h.busy_reasons from runner_heartbeats h
        join runner_instances i on i.org_id = h.org_id and i.id = h.runner_instance_id
        where i.workspace_id = any(${idList}::uuid[]) and i.stopped_at is null`
      for (const b of beats) {
        const fresh = now - new Date(b.at).getTime() <= HEARTBEAT_FRESH_MS
        const agent = (b.busy_reasons ?? []).some((r) => (AGENT_BUSY_REASONS as readonly string[]).includes(r))
        const a = activity.get(b.workspace_id) ?? { runningNow: false, turns: [] }
        a.runningNow ||= fresh && agent
        activity.set(b.workspace_id, a)
      }
      const turns = await tx.named('abuse.agent_turns')<{ workspace_id: string; at: Date; duration_ms: string | null }>`
        select coalesce(i.workspace_id, e.workspace_id) as workspace_id, e.at, e.payload->'data'->>'durationMs' as duration_ms
        from runner_events e left join runner_instances i on i.org_id = e.org_id and i.id = e.runner_instance_id
        where e.workspace_id = any(${uuidArray(new Set(rows.map((r) => r.home)))}::uuid[]) and e.type = any(${`{${AGENT_TURN_EVENTS.join(',')}}`}::text[]) and e.at >= ${since}`
      for (const t of turns) {
        const end = new Date(t.at).getTime()
        const duration = t.duration_ms !== null && /^\d{1,12}$/.test(t.duration_ms) ? Number(t.duration_ms) : 0
        const a = activity.get(t.workspace_id) ?? { runningNow: false, turns: [] }
        a.turns.push([end - duration, end])
        activity.set(t.workspace_id, a)
      }
      const signals = await tx.named('abuse.last_signals')<{ workspace_id: string; rule: AbuseRule; action: AbuseAction; created_at: Date }>`
        select distinct on (workspace_id, rule, action) workspace_id, rule, action, created_at from abuse_signals
        where workspace_id = any(${idList}::uuid[]) and created_at >= ${new Date(now - 2 * LOOKBACK_MINUTES * MINUTE)}
        order by workspace_id, rule, action, created_at desc`
      for (const s of signals) lastSignals.set(signalKey(s.workspace_id, s.rule, s.action), new Date(s.created_at))
    },
    { name: 'abuse.read_state' },
  )
  return { workspaces, activity, lastSignals }
}

/** The reason kept in `suspended_reason` and the audit row (no host the customer chose beyond the listed entry). */
function suspensionReason(signalId: string, f: Finding): string {
  const listed = [...((f.details.listed_hosts as string[] | undefined) ?? []), ...((f.details.listed_ports as number[] | undefined) ?? []).map((p) => `port ${p}`)]
  return `abuse signal ${signalId}: mining (${listed.slice(0, 5).join(', ') || 'blocklist'})`
}

/** Write one finding: the signal row and what it does, in the organisation's transaction. False when nothing was due any more. */
async function act(deps: AbuseDetectorDeps, queue: JobQueue, f: Finding, signalId: string, at: Date): Promise<boolean> {
  return deps.db.withOrg(
    f.orgId,
    async (tx: OrgTx) => {
      // MCH-1: what the machine of a thread does is done by its workspace, which is suspended with all its machines
      const home = f.action === 'suspend' ? ((await getWorkspace(tx, f.workspaceId))?.threadOf ?? f.workspaceId) : f.workspaceId
      await lockWorkspace(tx, home)
      const ws = await getWorkspace(tx, home, { forUpdate: true })
      // Suspended, deleted or gone since the cycle read it: an operator or another worker got there first
      if (!ws || ws.suspendedAt !== null || ws.desiredState === 'deleted' || ws.state === 'deleted') return false
      let details = f.details
      if (f.action === 'suspend') {
        const stopped = await suspendLockedWorkspace(tx, { audit: deps.audit }, queue, ws, { suspend: true, reason: suspensionReason(signalId, f), operator: ABUSE_DETECT_JOB, actor: 'system' }, at)
        details = { ...details, runner_stopped: stopped > 0 }
      } else if (f.action === 'stop') {
        const stop = ws.desiredState === 'running'
        if (stop) {
          await setDesiredState(tx, ws.id, 'stopped', 'abuse')
          await deps.audit.record({ action: 'workspace.stopped', orgId: tx.orgId, actor: ABUSE_ACTOR, target: { type: 'workspace', id: ws.id }, outcome: 'success', details: { reason: 'abuse', from_state: ws.state } }, tx)
          await queue.enqueue({ kind: RECONCILE_JOB, orgId: tx.orgId, payload: { workspace_id: ws.id }, dedupeKey: `${RECONCILE_JOB}:${ws.id}:abuse:${at.getTime()}` }, tx)
        }
        details = { ...details, runner_stopped: stop }
      }
      await tx.named('abuse.signal_insert')`
        insert into abuse_signals (id, org_id, workspace_id, rule, action, details, created_at)
        values (${signalId}, ${tx.orgId}, ${f.workspaceId}, ${f.rule}, ${f.action}, ${details}::jsonb, ${at})`
      f.details = details
      return true
    },
    { name: `abuse.signal_${f.action}` },
  )
}

/** One detector cycle (the `abuse.detect` job). */
export async function runAbuseDetection(deps: AbuseDetectorDeps): Promise<DetectionResult> {
  const clock = deps.now ?? Date.now
  const started = performance.now()
  const now = clock()
  const since = new Date(now - LOOKBACK_MINUTES * MINUTE)
  const failed: Array<'cpu' | 'egress'> = []
  const read = async <T>(input: 'cpu' | 'egress', fn: () => Promise<T>): Promise<T | null> => {
    try {
      return await fn()
    } catch (err) {
      failed.push(input)
      deps.metrics.sourceFailures.inc({ input })
      deps.logger.error('The abuse source could not be read; its rules do nothing this cycle', { event: 'abuse.source_failed', source: deps.source.kind, input, error: err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300) })
      return null
    }
  }
  const [cpu, egress] = await Promise.all([read('cpu', () => deps.source.runnerCpu(since)), read('egress', () => deps.source.egressEvents(since))])
  const ids = new Set<string>()
  for (const s of cpu ?? []) ids.add(s.workspaceId)
  for (const e of egress ?? []) ids.add(e.workspaceId)
  const state = await readState(deps.db, [...ids], now)
  const findings = evaluateAbuse({ now: new Date(now), cpu, egress, ...state, blocklist: deps.blocklist })

  const queue = deps.queue ?? createJobQueue(deps.db)
  const at = new Date(now)
  let written = 0
  // Suspensions first: they matter most
  const order: Record<AbuseAction, number> = { suspend: 0, stop: 1, ticket: 2 }
  for (const f of [...findings].sort((a, b) => order[a.action] - order[b.action])) {
    const signalId = Bun.randomUUIDv7()
    let done: boolean
    try {
      done = await act(deps, queue, f, signalId, at)
    } catch (err) {
      deps.logger.error('An abuse signal could not be written', { event: 'abuse.signal_failed', org_id: f.orgId, workspace_id: f.workspaceId, rule: f.rule, action: f.action, error: err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300) })
      continue
    }
    if (!done) continue
    written++
    deps.metrics.signals.inc({ rule: f.rule, action: f.action })
    deps.logger.warn(`Abuse signal: ${f.rule} (${f.action})`, { event: 'abuse.signal', signal_id: signalId, org_id: f.orgId, workspace_id: f.workspaceId, rule: f.rule, action: f.action, ...f.details })
  }

  await deps.db.system('abuse.detect', (tx) => tx.named('abuse.retention')`delete from abuse_signals where created_at < ${new Date(now - SIGNAL_RETENTION_DAYS * 86_400_000)}`, { name: 'abuse.retention' })

  const ms = performance.now() - started
  const end = clock() / 1000
  deps.metrics.lastRun.set(end)
  if (failed.length === 0) deps.metrics.lastSuccess.set(end)
  deps.metrics.runSeconds.observe(undefined, ms / 1000)
  return { findings, written, failed, workspaces: ids.size, ms }
}
