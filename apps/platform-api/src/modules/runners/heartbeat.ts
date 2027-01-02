/**
 * Runner heartbeats (PLT-15 step 5). Every `heartbeatSeconds` (30) a runner posts a `RunnerHeartbeat`; control.ts
 * stores it with these functions in one `Db.withOrg` of the runner's organisation:
 * - `runner_heartbeats` keeps the latest one per runner instance, and `runner_instances.last_heartbeat_at` its time;
 * - `workspaces.last_active_at` becomes now when the runner is busy or has a client (PLT-07's idle stop counts from
 *   it), and `workspaces.next_wake_at` follows `nextWakeAt` (PLT-07 wakes the stopped workspace then, with reason
 *   `scheduled`); a time that has already passed is stored as none, since a running runner does that work itself and
 *   a past wake would start the workspace again right after an idle stop;
 * - a workspace that woke up by itself and has a person now counts as started by them (`desired_reason`), so it waits as
 *   long for them as any other (idle.ts);
 * - `diskFull: true` writes one `runner.warning` activity row per instance (nobody is notified; RUN-09 owns disk limits).
 *
 * `runnerBusyFrom` is PLT-07's `WorkspaceActivitySource.runnerBusy`: the active instance's last heartbeat, busy when
 * it reports `busy` or a client, and unknown (null) when it is older than 90 s or there is none.
 *
 * `registerDisabledFeaturesSource` (OPS-16): the flag keys that are off for an organisation, sent back as
 * `disabledFeatures` so a kill switch reaches the runner within one heartbeat. A source that throws or takes longer
 * than 500 ms gives the organisation's last list (kept in memory) and logs `disabled_features_source_failed`; with no
 * source the field is left out.
 *
 * Lock order: a heartbeat changes the workspace row first (only when something changed), then the instance row, as
 * the reconciler does, so the two never wait on each other in a circle.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { isAgentWorkspace, type MachineKind } from '@nexgile/platform-client'
import { RUNNER_ROLLOUT_FLAGS, type RunnerHeartbeat } from '@nexgile/platform-client/internal'
import { recordActivity } from '../../audit/activity.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter } from '../../observability/metrics.ts'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { WAKES_BY_ITSELF } from './idle.ts'

/** A heartbeat older than this means the runner's state is unknown. */
export const HEARTBEAT_STALE_MS = 90_000
/** How long a disabled-features source may take before its last answer is used. */
export const DISABLED_FEATURES_TIMEOUT_MS = 500

export type DisabledFeaturesSource = (orgId: string, workspaceId: string) => Promise<readonly string[]>

let disabledSource: DisabledFeaturesSource | null = null
const lastFeatures = new Map<string, RunnerFeatures>()
const LAST_FEATURES_MAX = 10_000

/**
 * Register OPS-16's flag evaluation: the flag keys that are off for this workspace's organisation. A later call
 * replaces the source. Returns a function that removes it (tests).
 */
export function registerDisabledFeaturesSource(source: DisabledFeaturesSource): () => void {
  disabledSource = source
  return () => {
    if (disabledSource === source) {
      disabledSource = null
      lastFeatures.clear()
    }
  }
}

/** What a heartbeat answer says of the flags. */
export interface RunnerFeatures {
  disabledFeatures: string[]
  /** Those of `RUNNER_ROLLOUT_FLAGS` that are on: none while nobody can say so. */
  enabledFeatures: string[]
}

/** `disabledFeatures` and `enabledFeatures` of a heartbeat answer: nothing without a source. */
export async function featuresFor(orgId: string, workspaceId: string, logger: Logger): Promise<RunnerFeatures | undefined> {
  const source = disabledSource
  if (!source) return undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no answer within ${DISABLED_FEATURES_TIMEOUT_MS} ms`)), DISABLED_FEATURES_TIMEOUT_MS)
    })
    const list = await Promise.race([source(orgId, workspaceId), timeout])
    const features = {
      disabledFeatures: [...new Set(list.filter((k): k is string => typeof k === 'string' && k.length > 0 && k.length <= 100))].slice(0, 200),
      enabledFeatures: RUNNER_ROLLOUT_FLAGS.filter((key) => !list.includes(key)),
    }
    if (!lastFeatures.has(orgId) && lastFeatures.size >= LAST_FEATURES_MAX) lastFeatures.delete(lastFeatures.keys().next().value as string)
    lastFeatures.set(orgId, features)
    return features
  } catch (err) {
    const last = lastFeatures.get(orgId)
    logger.warn('The disabled-features source failed; the last list is used', {
      event: 'disabled_features_source_failed',
      org_id: orgId,
      workspace_id: workspaceId,
      had_last_list: last !== undefined,
      error_message: redactSecretsInText(err instanceof Error ? err.message : String(err)).slice(0, 300),
    })
    return last ?? { disabledFeatures: [], enabledFeatures: [] }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** What the heartbeat transaction needs to know about the workspace (read without a lock). */
export interface HeartbeatWorkspace {
  desiredState: 'running' | 'stopped' | 'deleted'
  nextWakeAt: Date | null
  /** A Specs agent workspace (`kind = 'specs_agent'`): ACC-5's hosted model may reach it. */
  specsAgent?: boolean
  /** The workspace of an agent, which rests as soon as its work is over while others wait (TIM-4). */
  agent?: boolean
}

export async function heartbeatWorkspace(tx: OrgTx, workspaceId: string): Promise<HeartbeatWorkspace | null> {
  const rows = await tx.named('runners.heartbeat_workspace')<{ desired_state: HeartbeatWorkspace['desiredState']; next_wake_at: Date | null; kind: MachineKind }>`
    select desired_state, next_wake_at, kind from workspaces where org_id = ${tx.orgId} and id = ${workspaceId}`
  const r = rows[0]
  return r ? { desiredState: r.desired_state, nextWakeAt: r.next_wake_at ? new Date(r.next_wake_at) : null, specsAgent: r.kind === 'specs_agent', agent: isAgentWorkspace(r.kind) } : null
}

/** The wake time to store for a heartbeat's `nextWakeAt`: none when absent or already passed. */
export function wakeToStore(nextWakeAt: string | null, at: Date): Date | null {
  if (!nextWakeAt) return null
  const t = Date.parse(nextWakeAt)
  return Number.isFinite(t) && t > at.getTime() ? new Date(t) : null
}

/** The runner is in use: busy, or a client is connected (the idle stop's `busy`). */
export function heartbeatActive(hb: Pick<RunnerHeartbeat, 'busy' | 'activeClients'>): boolean {
  return hb.busy || hb.activeClients > 0
}

/** Somebody is in the workspace, or was a moment ago. */
function hasPerson(hb: Pick<RunnerHeartbeat, 'busyReasons' | 'activeClients'>): boolean {
  return hb.activeClients > 0 || hb.busyReasons.includes('person_active')
}

export interface StoreHeartbeatInput {
  workspaceId: string
  runnerInstanceId: string
  heartbeat: RunnerHeartbeat
  workspace: HeartbeatWorkspace
  at: Date
}

/** Stores one heartbeat (see the file comment). Returns whether this heartbeat wrote the disk warning. */
export async function storeHeartbeat(tx: OrgTx, i: StoreHeartbeatInput, activityWritten?: Counter): Promise<{ diskWarning: boolean }> {
  const hb = i.heartbeat
  const active = heartbeatActive(hb)
  const wake = wakeToStore(hb.nextWakeAt, i.at)
  const wakeChanged = (wake?.getTime() ?? null) !== (i.workspace.nextWakeAt?.getTime() ?? null)
  if (active || wakeChanged) {
    await tx.named('runners.heartbeat_workspace_update')`
      update workspaces set
        last_active_at = case when ${active}::boolean and (last_active_at is null or last_active_at < ${i.at}::timestamptz) then ${i.at}::timestamptz else last_active_at end,
        next_wake_at = ${wake}::timestamptz,
        desired_reason = case when ${hasPerson(hb)}::boolean and desired_state = 'running' and desired_reason in ${tx.sql([...WAKES_BY_ITSELF])} then 'connect' else desired_reason end
      where org_id = ${tx.orgId} and id = ${i.workspaceId}`
  }
  const cut = (v: string | null) => (v === null ? null : new Date(v))
  const rows = await tx.named('runners.heartbeat_upsert')<{ disk_warning_at: Date | null }>`
    insert into runner_heartbeats (runner_instance_id, org_id, workspace_id, at, state, busy, busy_reasons, idle_since, active_clients, busy_sessions,
      last_activity_at, uptime_seconds, next_wake_at, disk_full, credential_key_id, version)
    values (${i.runnerInstanceId}, ${tx.orgId}, ${i.workspaceId}, ${i.at}, ${hb.state}, ${hb.busy},
      array(select jsonb_array_elements_text((${{ reasons: hb.busyReasons }}::jsonb)->'reasons')), ${cut(hb.idleSince)},
      ${hb.activeClients}, ${hb.busySessions}, ${cut(hb.lastActivityAt)}, ${hb.uptimeSeconds}, ${wake}::timestamptz, ${hb.diskFull}, ${hb.credentialKeyId}, ${hb.version})
    on conflict (runner_instance_id) do update set
      at = excluded.at, state = excluded.state, busy = excluded.busy, busy_reasons = excluded.busy_reasons, idle_since = excluded.idle_since,
      active_clients = excluded.active_clients, busy_sessions = excluded.busy_sessions, last_activity_at = excluded.last_activity_at,
      uptime_seconds = excluded.uptime_seconds, next_wake_at = excluded.next_wake_at, disk_full = excluded.disk_full,
      credential_key_id = excluded.credential_key_id, version = excluded.version
    returning disk_warning_at`
  await tx.named('runners.heartbeat_instance')`
    update runner_instances set last_heartbeat_at = ${i.at} where org_id = ${tx.orgId} and id = ${i.runnerInstanceId}`
  let diskWarning = false
  if (hb.diskFull && !rows[0]?.disk_warning_at) {
    await tx.named('runners.heartbeat_disk_warning')`
      update runner_heartbeats set disk_warning_at = ${i.at} where org_id = ${tx.orgId} and runner_instance_id = ${i.runnerInstanceId}`
    await recordActivity(
      tx,
      {
        orgId: tx.orgId,
        actor: { type: 'runner', id: i.runnerInstanceId },
        verb: 'runner.warning',
        object: { type: 'workspace', id: i.workspaceId },
        workspaceId: i.workspaceId,
        visibility: 'resource',
        summary: { warning: 'disk_full', runnerInstanceId: i.runnerInstanceId },
      },
      activityWritten,
    )
    diskWarning = true
  }
  return { diskWarning }
}

/**
 * PLT-07's `runnerBusy` over the heartbeats: busy (or a client) per the active instance's last heartbeat; null when
 * there is no active instance, no heartbeat, or the last one is older than 90 s.
 */
export function runnerBusyFrom(db: Db, now: () => number): (workspaceId: string, orgId: string, tx?: OrgTx) => Promise<boolean | null> {
  return async (workspaceId, orgId, own) => {
    const read = (tx: OrgTx) => tx.named('runners.heartbeat_busy')<{ at: Date; busy: boolean; active_clients: number }>`
      select h.at, h.busy, h.active_clients from runner_heartbeats h
      join runner_instances i on i.org_id = h.org_id and i.id = h.runner_instance_id
      where i.org_id = ${orgId} and i.workspace_id = ${workspaceId} and i.stopped_at is null`
    const rows = own ? await read(own) : await db.withOrg(orgId, read, { name: 'runners.heartbeat_busy' })
    const r = rows[0]
    if (!r || now() - new Date(r.at).getTime() > HEARTBEAT_STALE_MS) return null
    return r.busy || Number(r.active_clients) > 0
  }
}
