/**
 * The address a project's monitoring posts its alarms to (BTN-4): `…/api/v1/feedback/alarms/nfa_…`, one for a project. Whoever
 * knows it can send alarms and nothing else, so it is a secret: it is shown once, when it is made, only its SHA-256 is
 * kept, and a new one ends the old at once. Its first 16 bytes are the organisation's id: it is looked up inside its own
 * organisation, and one with another organisation's id in front finds nothing. What it receives is in receive.ts.
 *
 * Who: `feedback.read` sees whether there is one and when it last heard something, `feedback.triage` (Editors and above) makes,
 * switches and removes it, as the senders of the feedback button.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import { FEEDBACK_ALARM_SECRET, type AlarmTool, type FeedbackAlarmAddress, type SPECS_FEEDBACK_ALARM_ROUTES } from '@nexgile/platform-client'
import { orgScope } from '../../authz/authorize.ts'
import type { Handlers } from '../../http/bind-routes.ts'
import type { RequestContext } from '../../http/context.ts'
import type { AppDeps } from '../../http/deps.ts'
import { ApiError } from '../../http/errors.ts'
import { readOnlyRow } from '../../specs/authz.ts'
import { traceProject } from '../../specs/http.ts'
import { feedbackProjectResource } from '../authz.ts'
import { FEEDBACK_READS, TRIAGE_WRITES } from '../limits.ts'
import { FEEDBACK_OWN_AUDIT } from '../public-form.ts'
import type { FeedbackActor, FeedbackEnv } from '../service.ts'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function newAlarmSecret(orgId: string): string {
  if (!UUID.test(orgId)) throw new TypeError('feedback alarms: not an organisation id')
  return `nfa_${Buffer.concat([Buffer.from(orgId.replaceAll('-', ''), 'hex'), randomBytes(24)]).toString('base64url')}`
}

/** The organisation a secret says it is of; null for anything that is none. */
export function orgOfAlarmSecret(secret: string): string | null {
  if (!FEEDBACK_ALARM_SECRET.test(secret)) return null
  const hex = Buffer.from(secret.slice(4), 'base64url').toString('hex').slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export const alarmSecretHash = (secret: string): string => createHash('sha256').update(secret).digest('hex')

export interface AlarmAddressRow {
  projectId: string
  ends: string
  enabled: boolean
  madeBy: string | null
  madeAt: Date
  lastHeardAt: Date | null
  lastHeardFrom: AlarmTool | null
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  a.project_id as "projectId", a.ends, a.enabled, a.made_by as "madeBy", a.made_at as "madeAt", a.last_heard_at as "lastHeardAt", a.last_heard_from as "lastHeardFrom"`

async function addressOf(tx: OrgTx, projectId: string, opts: { forUpdate?: boolean } = {}): Promise<AlarmAddressRow | null> {
  const rows = await tx.named('feedback.alarm_address')<AlarmAddressRow>`
    select ${COLUMNS(tx)} from feedback_alarm_addresses a where a.org_id = ${tx.orgId} and a.project_id = ${projectId}
    ${opts.forUpdate ? tx.fragment`for update` : tx.fragment``}`
  return rows[0] ?? null
}

/**
 * The address of a secret while it takes alarms: switched on, of a live project of a live organisation whose system was not
 * switched off. Its row stays locked: the alarms of a project are counted one after another.
 */
export async function lockOpenAddress(tx: OrgTx, secret: string): Promise<AlarmAddressRow | null> {
  if (orgOfAlarmSecret(secret) !== tx.orgId) return null
  const rows = await tx.named('feedback.alarm_address_open')<AlarmAddressRow>`
    select ${COLUMNS(tx)} from feedback_alarm_addresses a
      join spec_projects p on p.org_id = a.org_id and p.id = a.project_id
      join organizations o on o.id = a.org_id
    where a.org_id = ${tx.orgId} and a.secret_hash = ${alarmSecretHash(secret)} and a.enabled and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and p.archived_at is null and not ${readOnlyRow(tx)}
    for update of a`
  return rows[0] ?? null
}

export async function addressHeard(tx: OrgTx, projectId: string, from: AlarmTool, now: Date): Promise<void> {
  await tx.named('feedback.alarm_address_heard')`
    update feedback_alarm_addresses set last_heard_at = ${now}, last_heard_from = ${from} where org_id = ${tx.orgId} and project_id = ${projectId}`
}

const iso = (d: Date): string => new Date(d).toISOString()
export const addressJson = (a: AlarmAddressRow): FeedbackAlarmAddress => ({
  enabled: a.enabled,
  ends: a.ends,
  madeAt: iso(a.madeAt),
  madeBy: a.madeBy,
  lastHeardAt: a.lastHeardAt && iso(a.lastHeardAt),
  lastHeardFrom: a.lastHeardFrom,
})

async function audited(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, action: 'feedback.alarm_address_made' | 'feedback.alarm_address_changed' | 'feedback.alarm_address_removed', details: Record<string, unknown> = {}): Promise<void> {
  await env.audit.record(
    {
      action,
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'spec_project', id: projectId },
      outcome: 'success',
      details: { project_id: projectId, ...details },
      ip: null,
      userAgent: actor.userAgent ?? null,
      requestId: env.requestId ?? null,
    },
    tx,
  )
  env.log?.info('Address for alarms changed', { event: action, project_id: projectId })
}

/** The project's address, new or in the place of the one made at `seen`. The secret is known only to this answer. */
export async function makeAlarmAddress(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, seen: string | null): Promise<{ address: AlarmAddressRow; secret: string }> {
  // the project's row, so that two who make the first one are one after the other
  await tx.named('feedback.alarm_address_project_lock')`select 1 from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  const there = await addressOf(tx, projectId, { forUpdate: true })
  if ((there ? iso(there.madeAt) : null) !== (seen === null ? null : iso(new Date(seen)))) {
    throw new ApiError('stale', 'Another address was made since you opened this page. Nothing was changed.', { details: { field: 'madeAt' } })
  }
  const secret = newAlarmSecret(tx.orgId)
  // whole milliseconds, and another one than before: `madeAt` names the address
  const now = new Date(Math.max(Math.floor(env.now()), there ? new Date(there.madeAt).getTime() + 1 : 0))
  const rows = await tx.named('feedback.alarm_address_make')<AlarmAddressRow>`
    insert into feedback_alarm_addresses as a (org_id, project_id, secret_hash, ends, made_by, made_at, created_at, updated_at)
    values (${tx.orgId}, ${projectId}, ${alarmSecretHash(secret)}, ${secret.slice(-4)}, ${actor.userId}, ${now}, ${now}, ${now})
    on conflict (org_id, project_id) do update set secret_hash = excluded.secret_hash, ends = excluded.ends, made_by = excluded.made_by, made_at = excluded.made_at,
      enabled = true, last_heard_at = null, last_heard_from = null, updated_at = excluded.updated_at
    returning ${COLUMNS(tx)}`
  await audited(tx, env, actor, projectId, 'feedback.alarm_address_made', { replaced: there !== null })
  return { address: rows[0]!, secret }
}

export async function switchAlarmAddress(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, enabled: boolean): Promise<AlarmAddressRow> {
  const there = await addressOf(tx, projectId, { forUpdate: true })
  if (!there) throw new ApiError('not_found')
  if (there.enabled === enabled) return there
  await tx.named('feedback.alarm_address_switch')`
    update feedback_alarm_addresses set enabled = ${enabled}, updated_at = ${new Date(env.now())} where org_id = ${tx.orgId} and project_id = ${projectId}`
  await audited(tx, env, actor, projectId, 'feedback.alarm_address_changed', { enabled })
  return { ...there, enabled }
}

/** Its items stay. */
export async function removeAlarmAddress(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string): Promise<void> {
  if (!(await addressOf(tx, projectId, { forUpdate: true }))) throw new ApiError('not_found')
  await tx.named('feedback.alarm_address_remove')`delete from feedback_alarm_addresses where org_id = ${tx.orgId} and project_id = ${projectId}`
  await audited(tx, env, actor, projectId, 'feedback.alarm_address_removed')
}

type R = typeof SPECS_FEEDBACK_ALARM_ROUTES

export function alarmAddressHandlers(deps: Pick<AppDeps, 'config'>, envOf: (ctx: RequestContext) => FeedbackEnv, personOf: (ctx: RequestContext) => FeedbackActor): Pick<Handlers<R>, Exclude<keyof R, 'specs.feedback.alarm'>> {
  const change = { authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource }, rateLimit: TRIAGE_WRITES, audit: { none: FEEDBACK_OWN_AUDIT } } as const
  return {
    'specs.feedbackAlarms.read': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        const row = await addressOf(orgScope(ctx).tx, params.projectId)
        return { address: row && addressJson(row) }
      },
    },
    'specs.feedbackAlarms.make': {
      ...change,
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        const { address, secret } = await makeAlarmAddress(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.projectId, body.madeAt)
        return { address: addressJson(address), url: new URL(`/api/v1/feedback/alarms/${secret}`, deps.config.publicUrl).toString() }
      },
    },
    'specs.feedbackAlarms.update': {
      ...change,
      async handle(ctx, { params, body }) {
        traceProject(ctx, params.projectId)
        return { address: addressJson(await switchAlarmAddress(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.projectId, body.enabled)) }
      },
    },
    'specs.feedbackAlarms.remove': {
      ...change,
      async handle(ctx, { params }) {
        traceProject(ctx, params.projectId)
        await removeAlarmAddress(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.projectId)
        return { deleted: true as const }
      },
    },
  }
}
