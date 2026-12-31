/**
 * What people say about findings (SCN-1): where one stands, who looks after it, how bad it is, and what the organisation chose. Each change
 * takes the version that the person saw, so nobody overwrites somebody else in silence; the same said twice happens once. Every change has its
 * line in the history and in the audit log.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_FINDING_LIMITS, type CodeFindingSaidState, type CodeFindingSettings, type CodeFindingSeverity, type CodeFindingState } from '@nexgile/platform-client'
import type { AuditDetailsOf } from '../../audit/catalogue.ts'
import { standingIn } from '../../authz/own-roles.ts'
import { memberAllows } from '../../authz/policy.ts'
import { ApiError } from '../../http/errors.ts'
import type { OpenRepositories } from './access.ts'
import { withoutSecrets } from './clean.ts'
import { leaveRepair } from './repair.ts'
import { openFindings } from './rows.ts'
import { endOfDay, isOpen, isQuiet } from './states.ts'
import { readSettings } from './store.ts'
import { byWhom, type FindingsEnv, holdRepository, newEvent, writeEvents } from './take.ts'
import type { FindingActor } from './types.ts'

const DAY = 86_400_000

interface HeldRow {
  id: string
  repositoryId: string
  repositoryName: string
  severity: CodeFindingSeverity
  state: CodeFindingState
  openState: 'new' | 'confirmed'
  stateReason: string | null
  acceptedUntil: string | null
  assigneeId: string | null
  version: number
}

const wrong = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path: `body.${path}`, message }] })
const changed = (id: string, version: number) =>
  new ApiError('conflict', 'Somebody else said something about this finding, or a search changed it. Look at it again.', { details: { reason: 'changed', findingId: id, version } })

/** These findings, held against take-ins and other people until the transaction ends; 404 when one is not there for this person. */
async function hold(tx: OrgTx, open: OpenRepositories, ids: readonly string[]): Promise<Map<string, HeldRow>> {
  const wanted = JSON.stringify(ids)
  const read = () => tx.named('security.held')<HeldRow>`
    select f.id, f.repository_id as "repositoryId", r.full_name as "repositoryName", f.severity, f.state, f.open_state as "openState", f.state_reason as "stateReason", f.accepted_until::text as "acceptedUntil",
      f.assignee_id as "assigneeId", f.version
    from ${openFindings(tx, open)} and f.id = any(array(select value::uuid from jsonb_array_elements_text(${wanted}::text::jsonb))) order by f.id`
  // the repositories first, always in the same order, as a take-in holds them: then nothing below changes while it is read
  for (const repositoryId of [...new Set((await read()).map((row) => row.repositoryId))].sort()) await holdRepository(tx, repositoryId)
  const rows = new Map((await read()).map((row) => [row.id, row]))
  if (ids.some((id) => !rows.has(id))) throw new ApiError('not_found')
  return rows
}

export interface Said {
  findings: ReadonlyArray<{ id: string; version: number }>
  state: CodeFindingSaidState
  reason?: string
  until?: string
  timeZone?: string
}

/** The moment after the last day of an accepted one, in the time zone of whoever says it. */
function endOf(until: string, timeZone: string, now: Date): Date {
  let ends: Date
  try {
    ends = endOfDay(until, timeZone)
  } catch {
    throw wrong('timeZone', 'is not the name of a time zone')
  }
  if (ends <= now) throw wrong('until', 'is over already')
  if (ends.getTime() > now.getTime() + (CODE_FINDING_LIMITS.acceptedDays + 1) * DAY) throw wrong('until', `is more than ${CODE_FINDING_LIMITS.acceptedDays} days away`)
  return ends
}

/** What a person wrote as the reason: whoever quotes the code may quote a key of it. */
const reasonOf = (reason: string | undefined): string | null => (reason === undefined ? null : withoutSecrets(reason))

export async function sayState(tx: OrgTx, env: FindingsEnv, actor: FindingActor, open: OpenRepositories, said: Said, mayManage: boolean): Promise<string[]> {
  const reason = reasonOf(said.reason)
  const now = new Date(env.now())
  const ids = [...new Set(said.findings.map(({ id }) => id))]
  if (ids.length !== said.findings.length) throw wrong('findings', 'names one finding twice')
  const ends = said.state === 'accepted' ? endOf(said.until!, said.timeZone ?? 'UTC', now) : null
  const rows = await hold(tx, open, ids)
  if (said.state === 'accepted' && !mayManage && (await readSettings(tx)).acceptNeedsAdmin) {
    throw new ApiError('forbidden', 'Only an Owner or an Admin accepts a finding in this organisation.', { details: { reason: 'accept_needs_admin' } })
  }
  for (const { id, version } of said.findings) {
    const row = rows.get(id)!
    const isSaid = row.state === said.state && (!isQuiet(said.state) || (row.stateReason === reason && row.acceptedUntil === (said.until ?? null)))
    if (isSaid) continue
    if (row.version !== version) throw changed(id, row.version)
    if (row.state === 'in_repair' && isOpen(said.state)) await leaveRepair(tx, now, id)
    await tx.named('security.say')`
      update security_findings set state = ${said.state}, open_state = ${said.state === 'new' || said.state === 'confirmed' ? said.state : row.openState}, state_reason = ${reason},
        state_by = ${actor.userId}, state_at = ${now}, accepted_until = ${ends ? said.until! : null}::date, accepted_ends_at = ${ends}, closed_at = ${said.state === 'repaired' ? now : null},
        opened_at = ${row.state === 'repaired' && isOpen(said.state) ? tx.fragment`${now}` : tx.fragment`opened_at`}, version = version + 1, changed_at = ${now}
      where org_id = ${tx.orgId} and id = ${id}`
    // a person says that it is gone, or that it is there after all: the places say the same, so that the next search decides from there
    if (said.state === 'repaired') await tx.named('security.say_gone')`update security_finding_places set gone_at = ${now}, gone_why = 'taken_out' where org_id = ${tx.orgId} and finding_id = ${id} and gone_at is null`
    else if (row.state === 'repaired' && isOpen(said.state)) {
      await tx.named('security.say_there')`update security_finding_places set gone_at = null, gone_why = null where org_id = ${tx.orgId} and finding_id = ${id} and gone_why = 'taken_out'`
    }
    await writeEvents(tx, [newEvent(id, now, 'state', { ...(said.until && ends ? { until: said.until } : {}) }, { from: row.state, to: said.state, by: actor.userId, reason })])
    await record(tx, env, actor, 'security.finding_state_changed', id, { repositoryId: row.repositoryId, from: row.state, to: said.state, ...(ends ? { until: said.until! } : {}) })
  }
  await env.said?.(tx, ids)
  return ids
}

type FindingAction = 'security.finding_state_changed' | 'security.finding_assigned' | 'security.finding_severity_changed'

async function record<A extends FindingAction>(tx: OrgTx, env: FindingsEnv, actor: FindingActor, action: A, findingId: string, details: AuditDetailsOf<A>): Promise<void> {
  await env.audit.record({ action, orgId: tx.orgId, target: { type: 'security_finding', id: findingId }, outcome: 'success', details, ...byWhom(actor) }, tx)
}

/** Who looks after it. The routes have checked that they may open its repository. Answers whether it is somebody new. */
export async function assign(tx: OrgTx, env: FindingsEnv, actor: FindingActor, open: OpenRepositories, id: string, to: { userId: string | null; version: number }): Promise<{ isNew: boolean; repositoryName: string; repositoryId: string; version: number }> {
  const row = (await hold(tx, open, [id])).get(id)!
  const { repositoryName, repositoryId } = row
  if (row.assigneeId === to.userId) return { isNew: false, repositoryName, repositoryId, version: row.version }
  if (row.version !== to.version) throw changed(id, row.version)
  if (to.userId !== null) {
    const who = await standingIn(tx, to.userId)
    if (!who) throw wrong('userId', 'is not a member of the organisation')
    if (!memberAllows(who, 'security.write')) throw wrong('userId', 'may only look: their role changes no finding')
  }
  const now = new Date(env.now())
  await tx.named('security.assign')`update security_findings set assignee_id = ${to.userId}, version = version + 1, changed_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
  await writeEvents(tx, [newEvent(id, now, 'assignee', { assigneeId: to.userId }, { by: actor.userId })])
  await record(tx, env, actor, 'security.finding_assigned', id, { repositoryId: row.repositoryId, assigneeId: to.userId })
  return { isNew: to.userId !== null, repositoryName, repositoryId, version: row.version + 1 }
}

/** How bad it is, as a person says. From then on no source changes it. */
export async function saySeverity(tx: OrgTx, env: FindingsEnv, actor: FindingActor, open: OpenRepositories, id: string, said: { severity: CodeFindingSeverity; reason?: string; version: number }): Promise<void> {
  const row = (await hold(tx, open, [id])).get(id)!
  if (row.severity === said.severity) return
  if (row.version !== said.version) throw changed(id, row.version)
  const now = new Date(env.now())
  await tx.named('security.severity')`update security_findings set severity = ${said.severity}, is_severity_set = true, version = version + 1, changed_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
  await writeEvents(tx, [newEvent(id, now, 'severity', {}, { from: row.severity, to: said.severity, by: actor.userId, reason: reasonOf(said.reason) })])
  await record(tx, env, actor, 'security.finding_severity_changed', id, { repositoryId: row.repositoryId, from: row.severity, to: said.severity })
}

export async function saySettings(tx: OrgTx, env: FindingsEnv, actor: FindingActor, said: Pick<CodeFindingSettings, 'acceptNeedsAdmin' | 'tellFrom' | 'version'> & { repairsAtOnce?: number | undefined }): Promise<CodeFindingSettings> {
  await tx.named('security.settings_hold')`select pg_advisory_xact_lock(hashtextextended(${`security_settings:${tx.orgId}`}, 0))`
  const was = await readSettings(tx)
  const set = { ...said, repairsAtOnce: said.repairsAtOnce ?? was.repairsAtOnce }
  if (was.acceptNeedsAdmin === set.acceptNeedsAdmin && was.tellFrom === set.tellFrom && was.repairsAtOnce === set.repairsAtOnce) return was
  if (was.version !== set.version) throw new ApiError('conflict', 'Somebody else changed these settings. Look at them again.', { details: { reason: 'changed', version: was.version } })
  const now = new Date(env.now())
  await tx.named('security.settings_put')`
    insert into security_settings (org_id, accept_needs_admin, tell_from, repairs_at_once, version, changed_by, changed_at) values (${tx.orgId}, ${set.acceptNeedsAdmin}, ${set.tellFrom}, ${set.repairsAtOnce}, 1, ${actor.userId}, ${now})
    on conflict (org_id) do update set accept_needs_admin = excluded.accept_needs_admin, tell_from = excluded.tell_from, repairs_at_once = excluded.repairs_at_once, version = security_settings.version + 1, changed_by = excluded.changed_by,
      changed_at = excluded.changed_at`
  await env.audit.record(
    {
      action: 'security.settings_changed', orgId: tx.orgId, target: { type: 'organization', id: tx.orgId }, outcome: 'success', ...byWhom(actor),
      details: {
        acceptNeedsAdmin: set.acceptNeedsAdmin, tellFrom: set.tellFrom, repairsAtOnce: set.repairsAtOnce, before: { acceptNeedsAdmin: was.acceptNeedsAdmin, tellFrom: was.tellFrom, repairsAtOnce: was.repairsAtOnce },
      },
    },
    tx,
  )
  return readSettings(tx)
}

/** Accepted ones whose last day is over: open again when a source still sees them, repaired when none does. Called by the hourly job, and before anybody reads the list. */
export async function endAccepted(tx: OrgTx, env: Pick<FindingsEnv, 'now' | 'tell' | 'said'>): Promise<number> {
  const now = new Date(env.now())
  const over = await tx.named('security.accepted_over')<{ id: string; openState: 'new' | 'confirmed'; severity: CodeFindingSeverity; area: string; isThere: boolean; repositoryId: string; repositoryName: string }>`
    select f.id, f.open_state as "openState", f.severity, f.area, f.repository_id as "repositoryId", r.full_name as "repositoryName",
      exists (select 1 from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.gone_at is null) as "isThere"
    from security_findings f join repositories r on r.org_id = f.org_id and r.id = f.repository_id
    where f.org_id = ${tx.orgId} and f.state = 'accepted' and f.accepted_ends_at <= ${now} order by f.id limit 500 for update of f skip locked`
  if (over.length === 0) return 0
  await tx.named('security.accepted_end')`
    update security_findings f set state = o.state, closed_at = case when o.state = 'repaired' then ${now}::timestamptz end, state_at = ${now}, state_by = null, state_reason = null, accepted_until = null,
      accepted_ends_at = null, version = f.version + 1, changed_at = ${now}
    from jsonb_to_recordset(${JSON.stringify(over.map((f) => ({ id: f.id, state: f.isThere ? f.openState : 'repaired' })))}::text::jsonb) as o(id uuid, state text)
    where f.org_id = ${tx.orgId} and f.id = o.id`
  await writeEvents(tx, over.map((f) => newEvent(f.id, now, 'state', { because: 'accepted_over' }, { from: 'accepted', to: f.isThere ? f.openState : 'repaired' })))
  await env.said?.(tx, over.map(({ id }) => id))
  const again = Map.groupBy(over.filter((f) => f.isThere), (f) => f.repositoryId)
  for (const [id, findings] of again) await env.tell(tx, { why: 'accepted_over', by: null, repository: { id, fullName: findings[0]!.repositoryName }, findings: findings.map((f) => ({ id: f.id, severity: f.severity, area: f.area })) })
  return over.length
}
