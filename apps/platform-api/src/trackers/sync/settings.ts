/**
 * JSY-2.1 (#1090): the settings by which a copied project and its work items are kept in step. Who sees the Specs
 * project sees them; Owners and Admins of the organisation change them (`knowledge.connect`; the routes check it).
 *
 * - **Turning it on** makes the pairs from the links that are there and applies every ticket once; from then on the project
 *   is asked every five minutes what changed. A copy from before this needs every ticket again, for the accounts and
 *   sprints that it does not have.
 * - **Turning it off** gives the fields back at once. The pairs stay, so turning it on again goes on with them.
 * - **Any change** has every pair looked at again. Who an account is counts for each project of the same tracker.
 *
 * Names of people and priorities are the tracker's: no audit entry and no log line holds one.
 */
import type { OrgTx } from '@nexgile/db'
import { TRACKER_SYNC_LIMITS, type TrackerConnectionKind, type TrackerNewTickets, type TrackerSync, type TrackerSyncBody } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { agentAccounts } from '../../automations/ticket-starts/store.ts'
import type { ConnectionCaller } from '../../knowledge/connections/service.ts'
import { allowedSpecsActions, findLiveProject } from '../../specs/authz.ts'
import { nameKey } from '../mapping.ts'
import { mappingOf } from '../mappings.ts'
import { productOf } from '../products.ts'
import { sendSoon } from '../send/queue.ts'
import { changedOwners, sendingView } from '../send/settings.ts'
import { setSending } from '../send/store.ts'
import { findTracker, lockTracker, readAllAgain, setNextRead, startRun, stopRuns, type TrackerRow } from '../store.ts'
import { applySoon } from './queue.ts'
import { sendsOf, setsOf } from './rules.ts'
import { lookAgain, onAt, pairCounts, savePeople, saveSync, stopHearing, syncOf, wordsOf, type SyncRow } from './store.ts'

export interface SyncViewer {
  canManage: boolean
  /** The kill switches of the organisation, and those of the sending (JSY-2.2). */
  enabled: boolean
  sendingEnabled: boolean
  publicUrl: string
}

/** The path says which tracker calls: each proves in its own way that it is the one. */
const HOOK_PATHS: Readonly<Record<TrackerConnectionKind, string>> = { jira_cloud: 'jira', jira_datacenter: 'jira', azure_devops: 'azure-boards', github_issues: 'github-issues', gitlab_issues: 'gitlab-issues', linear: 'linear' }
export const hookUrl = (publicUrl: string, kind: TrackerConnectionKind, hookId: string): string => `${publicUrl.replace(/\/+$/, '')}/api/v1/webhooks/${HOOK_PATHS[kind]}/${hookId}`

export async function requireTracker(tx: OrgTx, trackerId: string, opts: { lock?: boolean; beside?: boolean } = {}): Promise<TrackerRow> {
  const tracker = await (opts.lock ? lockTracker(tx, trackerId, { beside: opts.beside ?? false }) : findTracker(tx, trackerId))
  if (!tracker) throw new ApiError('not_found')
  return tracker
}

/** Whether the connection may ask for a webhook: not where the tracker has none, and not as an app where only people may. */
async function canMake(tx: OrgTx, { kind, connectionId }: TrackerRow): Promise<boolean> {
  const { webhooks } = productOf(kind)
  if (!webhooks?.notByApps) return webhooks !== null
  return (await tx.named('trackers.sync.person')`select 1 from knowledge_connections where org_id = ${tx.orgId} and id = ${connectionId}::uuid and not config ? 'clientId'`).length > 0
}

export async function syncView(tx: OrgTx, trackerId: string, viewer: SyncViewer): Promise<TrackerSync> {
  const tracker = await requireTracker(tx, trackerId)
  const sync = await syncOf(tx, trackerId)
  const { hook } = sync
  const { types, statuses } = (await mappingOf(tx, tracker)).mapping
  const [{ priorities, people }, agents] = [await wordsOf(tx, tracker, sync.priorities), await agentAccounts(tx, trackerId)]
  return {
    tracker: { id: tracker.id, projectId: tracker.projectId, kind: tracker.kind, key: tracker.key, name: tracker.name, state: tracker.state as TrackerSync['tracker']['state'] },
    on: sync.on,
    owners: sync.owners,
    priorities,
    // the account of an agent is nobody to be found here
    people: people.filter((p) => p.user !== null || !agents.has(p.accountId)),
    pairs: await pairCounts(tx, trackerId),
    changedAt: sync.changedAt?.toISOString() ?? null,
    webhook: hook && {
      // only who can use it is told the address
      url: viewer.canManage ? hookUrl(viewer.publicUrl, tracker.kind, hook.id) : null,
      madeBy: hook.externalId === null ? 'person' : 'nexgile',
      madeAt: hook.madeAt.toISOString(),
      heardAt: hook.heardAt?.toISOString() ?? null,
      problem: hook.problem,
    },
    sending: await sendingView(tx, tracker, sync, viewer.sendingEnabled),
    newTickets: { ...sync.newTickets, since: sync.newSince?.toISOString() ?? null },
    types: types.map(({ id, name, level }) => ({ id, name, level })),
    // the ones a person can choose for the ticket of a work item
    statuses: statuses.filter((s) => !tracker.shape.notFromHere?.includes(s.id)).map(({ id, name }) => ({ id, name })),
    canMakeWebhook: await canMake(tx, tracker),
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
        where org_id = ${tx.orgId} and tracker_id = ${tracker.id} and facts->>'assigneeId' = any(array(select value from jsonb_array_elements_text(${JSON.stringify(people.map((p) => p.accountId))}::text::jsonb))) group by 1`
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

/** The rule for new tickets, with the types the project has and each label once. */
async function ruleOf(tx: OrgTx, tracker: TrackerRow, { on, types, labels }: TrackerNewTickets): Promise<TrackerNewTickets> {
  const known = new Set((await mappingOf(tx, tracker)).mapping.types.map((t) => t.id))
  const strange = types.findIndex((id) => !known.has(id))
  if (strange !== -1) throw invalid(`newTickets.types.${strange}`, 'is no type of this project')
  return { on, types: [...new Set(types)], labels: [...new Map(labels.map((l) => [l.toLowerCase(), l])).values()] }
}

async function chosenStatuses(tx: OrgTx, tracker: TrackerRow, before: SyncRow['statuses'], said: NonNullable<TrackerSyncBody['statuses']>): Promise<SyncRow['statuses']> {
  const known = new Set((await mappingOf(tx, tracker)).mapping.statuses.map((s) => s.id))
  const out = { ...before }
  for (const [i, { from, to }] of said.entries()) {
    if (to === null) delete out[from]
    else if (!known.has(to)) throw invalid(`statuses.${i}.to`, 'is no status of this project')
    else if (tracker.shape.notFromHere?.includes(to)) throw invalid(`statuses.${i}.to`, 'is a status that a ticket cannot be given from here')
    else out[from] = to
  }
  return out
}

export async function updateSync(tx: OrgTx, deps: { auditSink: AuditSink; comments(orgId: string): boolean; now(): number }, caller: ConnectionCaller, trackerId: string, body: TrackerSyncBody): Promise<void> {
  const tracker = await requireTracker(tx, trackerId, { lock: true, beside: (body.people?.length ?? 0) > 0 })
  if (tracker.state === 'disconnected' && body.on !== false) throw new ApiError('conflict', 'This project is not connected any more.', { details: { reason: 'disconnected' } })
  const before = await syncOf(tx, trackerId, { lock: true })
  const now = new Date(deps.now())
  const newTickets = body.newTickets ? await ruleOf(tx, tracker, body.newTickets) : before.newTickets
  const after = {
    on: body.on ?? before.on,
    owners: { ...before.owners, ...body.owners },
    priorities: body.priorities ? mergedPriorities(before.priorities, body.priorities) : before.priorities,
    statuses: body.statuses ? await chosenStatuses(tx, tracker, before.statuses, body.statuses) : before.statuses,
    newTickets,
    // tickets that were made while the rule was off are left alone
    newSince: !newTickets.on ? null : before.newTickets.on ? before.newSince : now,
  }
  await saveSync(tx, trackerId, after, caller.userId, now)
  const people = body.people ? await savePeople(tx, tracker.address, await peopleOf(tx, tracker, body.people), caller.userId, now) : 0
  await recordSync(tx, deps, caller, 'specs.tracker.sync_changed', trackerId, {
    project_id: tracker.projectId,
    on: after.on,
    set_by_jira: setsOf(after.owners),
    set_here: sendsOf(after.owners),
    statuses: body.statuses?.length ?? 0,
    new_tickets: newTickets.on,
    priorities: body.priorities?.length ?? 0,
    people,
  })
  // what was sent by what the words meant before is sent again
  const retold = ([body.statuses && 'status', body.priorities && 'priority', body.people && 'assignee'] as const).filter((f) => f !== undefined).filter((f) => after.owners[f] === 'nexgile')
  await lookAgain(tx, trackerId, 'all', [...changedOwners(before.owners, after.owners), ...retold])
  if (!after.on) {
    await stopHearing(tx, trackerId)
    // to follow the tickets again is not to send again: that needs a Start of its own
    if (before.sending) await setSending(tx, trackerId, false)
  }
  await applySoon(tx, trackerId)
  await sendSoon(tx, trackerId)
  if (people > 0) {
    for (const other of await onAt(tx, tracker.address)) {
      if (other === trackerId) continue
      await lookAgain(tx, other)
      await applySoon(tx, other)
      await sendSoon(tx, other)
    }
  }
  if (after.on === before.on || tracker.state !== 'active') return
  await setNextRead(tx, trackerId, now)
  if (!after.on) return
  if (tracker.shape.sprintField === undefined) {
    await stopRuns(tx, [trackerId], now)
    await readAllAgain(tx, trackerId, now)
  }
  await startRun(tx, trackerId, { now, askedBy: caller.userId, comments: deps.comments(tx.orgId) })
}
