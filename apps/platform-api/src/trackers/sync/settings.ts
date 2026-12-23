/**
 * JSY-2.1 (#1090): the settings by which a copied Jira project and its work items are kept in step. Who sees the Specs
 * project sees them; Owners and Admins of the organisation change them (`knowledge.connect`; the routes check it).
 *
 * - **Turning it on** makes the pairs from the links that are there and applies every ticket once; from then on the project
 *   is asked every five minutes what changed. A copy from before this needs every ticket again, for the accounts and
 *   sprints that it does not have.
 * - **Turning it off** gives the fields back at once. The pairs stay, so turning it on again goes on with them.
 * - **Any change** has every pair looked at again. Who an account is counts for each project of the same Jira.
 *
 * Names of people and priorities are Jira's: no audit entry and no log line holds one.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_SYNC_LIMITS, WORK_ITEM_TICKET_FIELDS, type TrackerSync, type TrackerSyncBody } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { nameKey } from '../mapping.ts'
import { findTracker, lockTracker, readAllAgain, setNextRead, startRun, stopRuns, type TrackerRow } from '../store.ts'
import { applySoon } from './queue.ts'
import { lookAgain, onAt, pairCounts, savePeople, saveSync, stopHearing, syncOf, wordsOf, type SyncRow } from './store.ts'

export interface SyncViewer {
  canManage: boolean
  /** The kill switches of the organisation. */
  enabled: boolean
  publicUrl: string
}

export const hookUrl = (publicUrl: string, hookId: string): string => `${publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/jira/${hookId}`

export async function requireTracker(tx: OrgTx, trackerId: string, opts: { lock?: boolean } = {}): Promise<TrackerRow> {
  const tracker = await (opts.lock ? lockTracker : findTracker)(tx, trackerId)
  if (!tracker) throw new ApiError('not_found')
  return tracker
}

export async function syncView(tx: OrgTx, trackerId: string, viewer: SyncViewer): Promise<TrackerSync> {
  const tracker = await requireTracker(tx, trackerId)
  const sync = await syncOf(tx, trackerId)
  const { hook } = sync
  return {
    tracker: { id: tracker.id, projectId: tracker.projectId, kind: tracker.kind, key: tracker.key, name: tracker.name, state: tracker.state as TrackerSync['tracker']['state'] },
    on: sync.on,
    owners: sync.owners,
    ...(await wordsOf(tx, tracker, sync.priorities)),
    pairs: await pairCounts(tx, trackerId),
    changedAt: sync.changedAt?.toISOString() ?? null,
    webhook: hook && {
      // only who can use it is told the address
      url: viewer.canManage ? hookUrl(viewer.publicUrl, hook.id) : null,
      madeBy: hook.externalId === null ? 'person' : 'nexgile',
      madeAt: hook.madeAt.toISOString(),
      heardAt: hook.heardAt?.toISOString() ?? null,
      problem: hook.problem,
    },
    canMakeWebhook: tracker.kind === 'jira_cloud',
    canManage: viewer.canManage,
    enabled: viewer.enabled,
  }
}

type Verb = 'specs.tracker.sync_changed' | 'specs.tracker.webhook_made' | 'specs.tracker.webhook_removed'

export async function recordSync<V extends Verb>(tx: OrgTx, deps: { auditSink: AuditSink }, caller: ConnectionCaller, action: V, trackerId: string, details: AuditDetailsOf<V>): Promise<void> {
  await deps.auditSink.record(
    { action, orgId: caller.orgId, actor: { type: 'user', id: caller.userId }, target: { type: 'tracker_project', id: trackerId }, outcome: 'success', details: details as never, requestId: caller.meta?.requestId ?? null, ip: caller.meta?.ip ?? null, userAgent: caller.meta?.userAgent ?? null },
    tx,
  )
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })

/** The names of priorities that a person said something of: new ones, and those from before that are not named again. */
function mergedPriorities(before: SyncRow['priorities'], said: SyncRow['priorities']): SyncRow['priorities'] {
  const byName = new Map([...before, ...said].map((p) => [nameKey(p.name), p]))
  if (byName.size > TRACKER_SYNC_LIMITS.priorities * 2) throw invalid('priorities', 'are more names than a project can have')
  return [...byName.values()]
}

/** The accounts with the names that their tickets have. An account that no ticket is assigned to can only be taken away. */
async function peopleOf(tx: OrgTx, tracker: TrackerRow, people: NonNullable<TrackerSyncBody['people']>): Promise<Array<{ accountId: string; name: string; userId: string | null }>> {
  const twice = people.findIndex((p, i) => people.findIndex((q) => q.accountId === p.accountId) !== i)
  if (twice !== -1) throw invalid(`people.${twice}.accountId`, 'is named twice')
  const project = await findLiveProject(tx, tracker.projectId)
  if (!project) throw new ApiError('not_found')
  const known = new Map(
    (
      await tx.named('trackers.people.known')<{ accountId: string; name: string }>`
        select facts->>'assigneeId' as "accountId", max(facts->>'assignee') as name from tracker_items
        where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and facts->>'assigneeId' in (select value from jsonb_array_elements_text(${JSON.stringify(people.map((p) => p.accountId))}::text::jsonb)) group by 1`
    ).map((p) => [p.accountId, p.name]),
  )
  const out = []
  for (const [i, { accountId, userId }] of people.entries()) {
    const name = known.get(accountId)
    if (userId !== null) {
      if (name === undefined) throw invalid(`people.${i}.accountId`, 'is assigned to no ticket of this project')
      if (!(await allowedSpecsActions(tx, { userId }, project)).allowed.includes('workItem.write')) throw invalid(`people.${i}.userId`, 'must be a member of the project who may edit work items')
    }
    out.push({ accountId, name: name ?? accountId, userId })
  }
  return out
}

export async function updateSync(tx: OrgTx, deps: { auditSink: AuditSink; now(): number }, caller: ConnectionCaller, trackerId: string, body: TrackerSyncBody): Promise<void> {
  const tracker = await requireTracker(tx, trackerId, { lock: true })
  if (tracker.state === 'disconnected' && body.on !== false) throw new ApiError('conflict', 'This project is not connected any more.', { details: { reason: 'disconnected' } })
  const before = await syncOf(tx, trackerId, { lock: true })
  const now = new Date(deps.now())
  const after = {
    on: body.on ?? before.on,
    owners: { ...before.owners, ...body.owners },
    priorities: body.priorities ? mergedPriorities(before.priorities, body.priorities) : before.priorities,
  }
  await saveSync(tx, trackerId, after, caller.userId, now)
  const people = body.people ? await savePeople(tx, tracker.address, await peopleOf(tx, tracker, body.people), caller.userId, now) : 0
  await recordSync(tx, deps, caller, 'specs.tracker.sync_changed', trackerId, {
    project_id: tracker.projectId,
    on: after.on,
    set_by_jira: WORK_ITEM_TICKET_FIELDS.filter((f) => after.owners[f] === 'jira'),
    priorities: body.priorities?.length ?? 0,
    people,
  })
  await lookAgain(tx, trackerId)
  if (!after.on) await stopHearing(tx, trackerId)
  await applySoon(tx, trackerId)
  if (people > 0) {
    for (const other of await onAt(tx, tracker.address)) {
      if (other === trackerId) continue
      await lookAgain(tx, other)
      await applySoon(tx, other)
    }
  }
  if (after.on === before.on || tracker.state !== 'active') return
  await setNextRead(tx, trackerId, now)
  if (!after.on) return
  if (tracker.shape.sprintField === undefined) {
    await stopRuns(tx, [trackerId], now)
    await readAllAgain(tx, trackerId, now)
  }
  await startRun(tx, trackerId, { now, askedBy: caller.userId })
}
