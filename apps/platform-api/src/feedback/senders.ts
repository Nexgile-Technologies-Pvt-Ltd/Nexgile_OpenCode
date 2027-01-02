/**
 * The senders of a project (BTN-1): the places its feedback button stands in, each with a key that anybody may read in the
 * page's source and that can do nothing but send. This file has their rows, their changes (each with its audit row) and
 * the routes of the people who set them up; a message itself is in send.ts, CORS in sender-gate.ts.
 *
 * The key is `nfb_`, then the organisation's id (16 bytes) and 24 random bytes in base64url. So a key is looked up inside its
 * own organisation (`withOrg`), never across all of them, and one with another organisation's id in front finds nothing.
 * Changing the key replaces it: the old one ends with the transaction. Nothing keeps a sender between two requests.
 *
 * The secret key (`nfs_…`, 32 random bytes) signs messages of applications that are no web pages, on the customer's own
 * server. It is stored encrypted with the organisation's key and shown once, when it is made.
 *
 * What was chosen for the button (`look`, BTN-3) stands in the sender's two lines, which the page Connect and the work item for an
 * agent write out; a button that is in a page already changes only when its lines are copied again.
 *
 * Who: `feedback.read` sees the senders without their keys, `feedback.triage` (Editors and above) sees the keys and changes
 * them, as it does the public form.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { sqlState, type OrgTx } from '@nexgile/db'
import {
  FEEDBACK_KEY_OF_SENDER,
  FEEDBACK_SENDER_LIMITS,
  FEEDBACK_SENDER_SECRET,
  isDevelopmentAddress,
  matchingAddress,
  PLAIN_LOOK,
  senderAddress,
  SENT_FEEDBACK_LIMITS,
  workItemKey,
  type CreateFeedbackSenderBody,
  type FeedbackSender,
  type FeedbackSenderWorkItem,
  type SenderLook,
  type SPECS_FEEDBACK_SENDER_ROUTES,
  type UpdateFeedbackSenderBody,
} from '@nexgile/platform-client'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { RequestContext } from '../http/context.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { packEncrypted, unpackEncrypted, type DecryptForOrg, type EncryptForOrg } from '../notifications/email-data.ts'
import { readOnlyRow } from '../specs/authz.ts'
import { traceProject } from '../specs/http.ts'
import { textArray } from '../specs/requirement-sources.ts'
import { OPEN_STATUSES } from '../specs/work-items/rules.ts'
import { withBoth } from '../specs/with-both.ts'
import { refuseOverwriting } from '../http/meanwhile.ts'
import { feedbackActionsOn, feedbackProjectResource, feedbackSenderResource } from './authz.ts'
import { FEEDBACK_READS, TRIAGE_WRITES } from './limits.ts'
import { FEEDBACK_OWN_AUDIT } from './public-form.ts'
import type { FeedbackActor, FeedbackEnv } from './service.ts'

export const SENDER_SECRET_LABEL = 'feedback-sender'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// ---- keys ----

export function newSenderKey(orgId: string): string {
  if (!UUID.test(orgId)) throw new TypeError('feedback sender: not an organisation id')
  return `nfb_${Buffer.concat([Buffer.from(orgId.replaceAll('-', ''), 'hex'), randomBytes(24)]).toString('base64url')}`
}

/** The organisation a key says it is of; null for anything that is no key. */
export function orgOfSenderKey(key: string): string | null {
  if (!FEEDBACK_KEY_OF_SENDER.test(key)) return null
  const hex = Buffer.from(key.slice(4), 'base64url').toString('hex').slice(0, 32)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function newSenderSecret(): string {
  const secret = `nfs_${randomBytes(32).toString('base64url')}`
  if (!FEEDBACK_SENDER_SECRET.test(secret)) throw new Error('feedback sender: the secret key has the wrong shape')
  return secret
}

export const signMessage = (secret: string, seconds: number, body: Uint8Array | string): string =>
  createHmac('sha256', secret).update(`${seconds}.`).update(body).digest('hex')

/** Whether `header` is a signature of `body` with `secret`, made within the last five minutes. */
export function validSignature(secret: string, header: string, body: Uint8Array, nowMs: number): boolean {
  const m = /^t=([1-9][0-9]{0,11}),\s*v1=([0-9a-f]{64})$/i.exec(header.trim())
  if (!m) return false
  const seconds = Number(m[1])
  if (Math.abs(nowMs / 1000 - seconds) > SENT_FEEDBACK_LIMITS.signatureSeconds) return false
  return timingSafeEqual(Buffer.from(signMessage(secret, seconds, body), 'hex'), Buffer.from(m[2]!, 'hex'))
}

// ---- rows ----

export interface SenderRow {
  id: string
  orgId: string
  projectId: string
  name: string
  publicKey: string
  keyMadeAt: Date
  addresses: string[]
  enabled: boolean
  secretEncrypted: Uint8Array | null
  secretMadeAt: Date | null
  look: Partial<SenderLook> | null
  firstHeardAt: Date | null
  lastHeardAt: Date | null
  lastHeardFrom: string | null
  refusedFrom: string | null
  refusedAt: Date | null
  workItem: { id: string; projectKey: string; number: number; title: string; status: string } | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
}

const COLUMNS = (tx: OrgTx) => tx.fragment`
  s.id, s.org_id as "orgId", s.project_id as "projectId", s.name, s.public_key as "publicKey", s.key_made_at as "keyMadeAt", s.addresses,
  s.enabled, s.secret_encrypted as "secretEncrypted", s.secret_made_at as "secretMadeAt", s.look, s.first_heard_at as "firstHeardAt",
  s.last_heard_at as "lastHeardAt", s.last_heard_from as "lastHeardFrom", s.refused_from as "refusedFrom", s.refused_at as "refusedAt",
  (select jsonb_build_object('id', w.id, 'projectKey', wp.key, 'number', w.number, 'title', w.title, 'status', w.status)
    from work_items w join spec_projects wp on wp.org_id = w.org_id and wp.id = w.project_id where w.org_id = s.org_id and w.id = s.work_item_id) as "workItem", s.created_by as "createdBy", s.created_at as "createdAt", s.updated_at as "updatedAt"`

export async function sendersOfProject(tx: OrgTx, projectId: string): Promise<SenderRow[]> {
  return await tx.named('feedback.senders')<SenderRow>`
    select ${COLUMNS(tx)} from feedback_senders s where s.org_id = ${tx.orgId} and s.project_id = ${projectId} order by s.created_at, s.id`
}

/** The sender, held. Messages that name it go on being written meanwhile, unless it `goes`. */
export async function lockSender(tx: OrgTx, id: string, opts: { goes?: boolean } = {}): Promise<SenderRow> {
  // locked first and read then: one statement for both would see the work items as they were before the wait
  await tx.named('feedback.sender_lock')`select 1 from feedback_senders s where s.org_id = ${tx.orgId} and s.id = ${id} ${opts.goes ? tx.fragment`for update` : tx.fragment`for no key update`}`
  const rows = await tx.named('feedback.sender_read')<SenderRow>`select ${COLUMNS(tx)} from feedback_senders s where s.org_id = ${tx.orgId} and s.id = ${id}`
  if (!rows[0]) throw new ApiError('not_found')
  return rows[0]
}

/** The sender of a key while it may send: switched on, of a live project of a live organisation whose system was not switched off. */
export type OpenSender = SenderRow
export async function openSender(tx: OrgTx, key: string, opts: { forUpdate?: boolean } = {}): Promise<OpenSender | null> {
  if (orgOfSenderKey(key) !== tx.orgId) return null
  const rows = await tx.named('feedback.sender_by_key')<SenderRow>`
    select ${COLUMNS(tx)} from feedback_senders s
      join spec_projects p on p.org_id = s.org_id and p.id = s.project_id
      join organizations o on o.id = s.org_id
    where s.org_id = ${tx.orgId} and s.public_key = ${key} and s.enabled and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null and p.archived_at is null and not ${readOnlyRow(tx)}
    ${opts.forUpdate ? tx.fragment`for no key update of s` : tx.fragment``}`
  return rows[0] ?? null
}

/** A message came, or a test: when, and from where (the allowed address, or `signed`). */
export async function senderHeard(tx: OrgTx, id: string, from: string, now: Date): Promise<void> {
  await tx.named('feedback.sender_heard')`
    update feedback_senders set first_heard_at = coalesce(first_heard_at, last_heard_at, ${now}), last_heard_at = ${now}, last_heard_from = ${from}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** An address on the developer's own machine, as `isDevelopmentAddress` reads it. */
const LOCAL_ADDRESS = '^https?://(localhost|127[.]0[.]0[.]1|\\[::1\\])(:|$)'
const REFUSED_MS = FEEDBACK_SENDER_LIMITS.refusedDays * 86_400_000
/** So that a page with many visitors writes one row now and then, and not one for each of them. */
const REFUSED_AGAIN_MS = 10_000

/**
 * An address that is not on the sender's list tried to send: which, and when, so that somebody hears of it. The last one stands there; but a
 * try from somebody's own machine does not take the place of a real address.
 */
export async function senderRefused(tx: OrgTx, id: string, origin: string, now: Date): Promise<void> {
  const from = origin.toLowerCase()
  if (from.length > 300) return
  await tx.named('feedback.sender_refused')`
    update feedback_senders set refused_from = ${from}, refused_at = ${now}
    where org_id = ${tx.orgId} and id = ${id} and (refused_at is null or refused_at <= ${new Date(now.getTime() - REFUSED_AGAIN_MS)})
      and (${!isDevelopmentAddress(from)}::boolean or refused_at is null or refused_from ~ ${LOCAL_ADDRESS} or refused_at <= ${new Date(now.getTime() - REFUSED_MS)})`
}

/** What `senderRefused` wrote, while it still matters: a week long, and until the address is on the list. */
export function refusedOf(s: Pick<SenderRow, 'refusedFrom' | 'refusedAt' | 'addresses'>, now: number): { from: string; at: string } | null {
  if (s.refusedFrom === null || s.refusedAt === null || new Date(s.refusedAt).getTime() <= now - REFUSED_MS) return null
  return matchingAddress(s.addresses, s.refusedFrom) === null ? { from: s.refusedFrom, at: iso(s.refusedAt) } : null
}

const iso = (d: Date): string => new Date(d).toISOString()
const isoOrNull = (d: Date | null): string | null => (d ? iso(d) : null)

export const lookOf = (s: Pick<SenderRow, 'look'>): SenderLook => ({ ...PLAIN_LOOK, ...s.look })

/** The work item that was made of the sender, as its row has it. */
export const workItemOf = (s: Pick<SenderRow, 'workItem'>): FeedbackSenderWorkItem | null =>
  s.workItem && {
    id: s.workItem.id,
    key: workItemKey(s.workItem.projectKey, s.workItem.number),
    title: s.workItem.title,
    status: s.workItem.status,
    open: (OPEN_STATUSES as readonly string[]).includes(s.workItem.status),
  }

export function senderJson(s: SenderRow, withKey: boolean, now: number): FeedbackSender {
  const refused = refusedOf(s, now)
  return {
    id: s.id,
    projectId: s.projectId,
    name: s.name,
    key: withKey ? s.publicKey : null,
    addresses: [...s.addresses],
    enabled: s.enabled,
    secretMadeAt: isoOrNull(s.secretMadeAt),
    keyMadeAt: iso(s.keyMadeAt),
    look: lookOf(s),
    firstHeardAt: isoOrNull(s.firstHeardAt ?? s.lastHeardAt),
    lastHeardAt: isoOrNull(s.lastHeardAt),
    lastHeardFrom: s.lastHeardFrom,
    refusedFrom: refused?.from ?? null,
    refusedAt: refused?.at ?? null,
    workItem: workItemOf(s),
    createdBy: s.createdBy,
    createdAt: iso(s.createdAt),
    updatedAt: iso(s.updatedAt),
  }
}

// ---- changes ----

/** The addresses as a browser says them, each once, in the order they were typed (the schema has refused what is none). */
export function addressesOf(typed: readonly string[]): string[] {
  const out: string[] = []
  for (const t of typed) {
    const read = senderAddress(t)
    if (read.ok && !out.includes(read.address)) out.push(read.address)
  }
  return out
}

const nameTaken = () => new ApiError('name_taken', 'Another sender of this project has this name.', { details: { field: 'body.name' } })
const orNameTaken = (err: unknown): never => {
  throw sqlState(err) === '23505' ? nameTaken() : err
}

/** The look with what is given changed; null when nothing is chosen any more. */
function changedLook(before: SenderLook, given: Partial<SenderLook>): SenderLook | null {
  const look = { ...before, ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)) }
  return Object.values(look).some((value) => value !== null) ? look : null
}
const sameLook = (a: SenderLook, b: SenderLook): boolean => (Object.keys(PLAIN_LOOK) as Array<keyof SenderLook>).every((key) => a[key] === b[key])

export async function auditSender(
  tx: OrgTx,
  env: FeedbackEnv,
  actor: FeedbackActor,
  action: 'feedback.sender_added' | 'feedback.sender_changed' | 'feedback.sender_key_changed' | 'feedback.sender_secret_made' | 'feedback.sender_secret_removed' | 'feedback.sender_removed',
  sender: Pick<SenderRow, 'id' | 'projectId'>,
  details: Record<string, unknown> = {},
  name?: string,
): Promise<void> {
  await env.audit.record(
    {
      action,
      ...(name ? { feed: { name } } : {}),
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'feedback_sender', id: sender.id },
      outcome: 'success',
      details: { project_id: sender.projectId, ...details },
      ip: null,
      userAgent: actor.userAgent ?? null,
      requestId: env.requestId ?? null,
    },
    tx,
  )
  env.log?.info('Feedback sender changed', { event: action, project_id: sender.projectId, sender_id: sender.id })
}

export async function createSender(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, projectId: string, input: CreateFeedbackSenderBody): Promise<SenderRow> {
  const now = new Date(env.now())
  // the project's row counts its senders one after another
  await tx.named('feedback.sender_project_lock')`select 1 from spec_projects where org_id = ${tx.orgId} and id = ${projectId} for no key update`
  const there = await sendersOfProject(tx, projectId)
  if (there.length >= FEEDBACK_SENDER_LIMITS.perProject) {
    throw new ApiError('limit_reached', `A project has at most ${FEEDBACK_SENDER_LIMITS.perProject} senders.`, { details: { limit: 'feedback_senders_per_project', max: FEEDBACK_SENDER_LIMITS.perProject } })
  }
  if (there.some((s) => s.name.toLowerCase() === input.name.toLowerCase())) throw nameTaken()
  const addresses = addressesOf(input.addresses)
  const rows = await tx.named('feedback.sender_insert')<SenderRow>`
    insert into feedback_senders as s (id, org_id, project_id, name, public_key, addresses, look, key_made_at, created_by, created_at, updated_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${input.name}, ${newSenderKey(tx.orgId)}, ${textArray(addresses)}::text[],
      ${changedLook(PLAIN_LOOK, input.look ?? {}) as never}::jsonb, ${now}, ${actor.userId}, ${now}, ${now})
    returning ${COLUMNS(tx)}`.catch(orNameTaken)
  const row = rows[0]!
  await auditSender(tx, env, actor, 'feedback.sender_added', row, { addresses: addresses.length })
  return row
}

/** Name, addresses, look, on or off: only what is given, and only when it differs. */
export async function updateSender(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, id: string, input: UpdateFeedbackSenderBody): Promise<SenderRow> {
  const row = await lockSender(tx, id)
  const name = input.name ?? row.name
  refuseOverwriting<{ name: string | undefined }>({ name: row.name }, { name: input.name }, input.was && { name: input.was.name })
  const addresses = input.addresses ? addressesOf(withBoth(row.addresses, addressesOf(input.addresses), input.was?.addresses)) : row.addresses
  const enabled = input.enabled ?? row.enabled
  const look = changedLook(lookOf(row), input.look ?? {})
  const fields = [
    ...(name !== row.name ? ['name'] : []),
    ...(addresses.join(' ') !== row.addresses.join(' ') ? ['addresses'] : []),
    ...(sameLook(look ?? PLAIN_LOOK, lookOf(row)) ? [] : ['look']),
    ...(enabled !== row.enabled ? ['enabled'] : []),
  ]
  if (fields.length === 0) return row
  const rows = await tx.named('feedback.sender_update')<SenderRow>`
    update feedback_senders s set name = ${name}, addresses = ${textArray(addresses)}::text[], look = ${look as never}::jsonb, enabled = ${enabled}, updated_at = ${new Date(env.now())}
    where s.org_id = ${tx.orgId} and s.id = ${id} returning ${COLUMNS(tx)}`.catch(orNameTaken)
  await auditSender(tx, env, actor, 'feedback.sender_changed', row, { fields, enabled })
  return rows[0]!
}

/** A new key in the place of `was`; when the sender has another one by now, the sender as it is. */
export async function changeSenderKey(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, id: string, was: string): Promise<SenderRow> {
  const row = await lockSender(tx, id)
  if (row.publicKey !== was) return row
  const now = new Date(env.now())
  const rows = await tx.named('feedback.sender_key')<SenderRow>`
    update feedback_senders s set public_key = ${newSenderKey(tx.orgId)}, key_made_at = ${now}, updated_at = ${now}
    where s.org_id = ${tx.orgId} and s.id = ${id} returning ${COLUMNS(tx)}`
  await auditSender(tx, env, actor, 'feedback.sender_key_changed', row)
  return rows[0]!
}

export async function makeSenderSecret(
  tx: OrgTx,
  env: FeedbackEnv & { encryptForOrg: EncryptForOrg },
  actor: FeedbackActor,
  id: string,
  seen: string | null,
): Promise<{ sender: SenderRow; secret: string }> {
  const row = await lockSender(tx, id)
  if (isoOrNull(row.secretMadeAt) !== (seen === null ? null : iso(new Date(seen)))) {
    throw new ApiError('stale', 'Another secret key was made since you opened this page. Nothing was changed.', { details: { field: 'secretMadeAt' } })
  }
  const secret = newSenderSecret()
  const sealed = packEncrypted(await env.encryptForOrg(tx, { label: SENDER_SECRET_LABEL, id }, secret))
  // whole milliseconds, and another one than before: `secretMadeAt` names the key
  const now = new Date(Math.max(Math.floor(env.now()), row.secretMadeAt ? new Date(row.secretMadeAt).getTime() + 1 : 0))
  const rows = await tx.named('feedback.sender_secret')<SenderRow>`
    update feedback_senders s set secret_encrypted = ${sealed}, secret_made_at = ${now}, updated_at = ${now}
    where s.org_id = ${tx.orgId} and s.id = ${id} returning ${COLUMNS(tx)}`
  await auditSender(tx, env, actor, 'feedback.sender_secret_made', row, { replaced: row.secretMadeAt !== null })
  return { sender: rows[0]!, secret }
}

export async function removeSenderSecret(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, id: string): Promise<SenderRow> {
  const row = await lockSender(tx, id)
  if (!row.secretMadeAt) return row
  const rows = await tx.named('feedback.sender_secret_remove')<SenderRow>`
    update feedback_senders s set secret_encrypted = null, secret_made_at = null, updated_at = ${new Date(env.now())}
    where s.org_id = ${tx.orgId} and s.id = ${id} returning ${COLUMNS(tx)}`
  await auditSender(tx, env, actor, 'feedback.sender_secret_removed', row)
  return rows[0]!
}

/** The sender's secret key, or null without one. */
export async function secretOfSender(tx: OrgTx, sender: SenderRow, decryptForOrg: DecryptForOrg): Promise<string | null> {
  if (!sender.secretEncrypted) return null
  return new TextDecoder().decode(await decryptForOrg(tx, { label: SENDER_SECRET_LABEL, id: sender.id }, unpackEncrypted(new Uint8Array(sender.secretEncrypted))))
}

/** Its messages stay; they no longer say through which sender they came. */
export async function deleteSender(tx: OrgTx, env: FeedbackEnv, actor: FeedbackActor, id: string): Promise<void> {
  const row = await lockSender(tx, id, { goes: true })
  await tx.named('feedback.sender_delete')`delete from feedback_senders where org_id = ${tx.orgId} and id = ${id}`
  await auditSender(tx, env, actor, 'feedback.sender_removed', row, {}, row.name)
}

// ---- the routes ----

type R = typeof SPECS_FEEDBACK_SENDER_ROUTES
type SenderRoutes = Exclude<keyof R, 'specs.feedback.send' | 'specs.feedback.sendFile' | 'specs.feedbackSenders.workItem' | 'specs.feedbackSenders.tests'>

export function feedbackSenderHandlers(deps: AppDeps, envOf: (ctx: RequestContext) => FeedbackEnv, personOf: (ctx: RequestContext) => FeedbackActor): Pick<Handlers<R>, SenderRoutes> {
  const change = { rateLimit: TRIAGE_WRITES, audit: { none: FEEDBACK_OWN_AUDIT } } as const
  const ofSender = { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackSenderResource } as const
  const answer = (ctx: RequestContext, s: SenderRow) => {
    traceProject(ctx, s.projectId)
    return { sender: senderJson(s, true, deps.now()) }
  }
  return {
    'specs.feedbackSenders.list': {
      authz: { action: 'feedback.read', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      rateLimit: FEEDBACK_READS,
      audit: null,
      async handle(ctx, { params }) {
        const { tx } = orgScope(ctx)
        traceProject(ctx, params.projectId)
        const mayChange = ctx.principal.kind === 'user' && Boolean((await feedbackActionsOn(tx, ctx.principal.userId, params.projectId))?.has('feedback.triage'))
        return { senders: (await sendersOfProject(tx, params.projectId)).map((s) => senderJson(s, mayChange, deps.now())) }
      },
    },
    'specs.feedbackSenders.create': {
      authz: { action: 'feedback.triage', orgFrom: 'params.orgId', resource: feedbackProjectResource },
      ...change,
      async handle(ctx, { params, body }) {
        return answer(ctx, await createSender(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.projectId, body))
      },
    },
    'specs.feedbackSenders.update': {
      authz: ofSender,
      ...change,
      async handle(ctx, { params, body }) {
        return answer(ctx, await updateSender(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.senderId, body))
      },
    },
    'specs.feedbackSenders.delete': {
      authz: ofSender,
      ...change,
      async handle(ctx, { params }) {
        await deleteSender(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.senderId)
        return { deleted: true as const }
      },
    },
    'specs.feedbackSenders.changeKey': {
      authz: ofSender,
      ...change,
      async handle(ctx, { params, body }) {
        return answer(ctx, await changeSenderKey(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.senderId, body.key))
      },
    },
    'specs.feedbackSenders.makeSecret': {
      authz: ofSender,
      ...change,
      async handle(ctx, { params, body }) {
        const made = await makeSenderSecret(
          orgScope(ctx).tx,
          { ...envOf(ctx), encryptForOrg: (tx, c, plaintext) => deps.keys.encryptForOrg(tx, c, plaintext) },
          personOf(ctx),
          params.senderId,
          body.secretMadeAt,
        )
        return { ...answer(ctx, made.sender), secret: made.secret }
      },
    },
    'specs.feedbackSenders.removeSecret': {
      authz: ofSender,
      ...change,
      async handle(ctx, { params }) {
        return answer(ctx, await removeSenderSecret(orgScope(ctx).tx, envOf(ctx), personOf(ctx), params.senderId))
      },
    },
  }
}
