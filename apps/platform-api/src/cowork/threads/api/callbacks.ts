/**
 * The caller's address that hears of each change of a thread (DOR-2): `callbackUrl` at the start.
 *
 * - It is an `https` address on a host that an administrator allowed for the organisation. Each host has a secret, shown once: every call
 *   there is signed with it, with the three headers of the Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`). For a day
 *   after the secret was made anew a call has two signatures, one with each.
 * - Each change is written down in its own transaction (`cowork_thread_calls`), so none is forgotten and none is there twice. The job
 *   `cowork_threads.tell` sends them, those of one thread one after the other. What is not taken (anything but 2xx within 10 seconds) comes again,
 *   with the same `webhook-id`, after 10 s, 30 s, 1, 5, 15 and 30 minutes and then each hour, for a day. One that is not taken holds up none
 *   of the later ones.
 * - A row holds no text of the thread. The call has the thread as it stands when it is sent, for the person whom it works for: once they
 *   may not open its workspace any more, or the token that started it was revoked, ended or lost this workspace, nothing is sent.
 * - An address is never a way into our own network: only public addresses are called, the one that was looked at is the one that is called,
 *   and a redirect is not followed (http/safe-fetch.ts).
 *
 * Logs, metrics and audit rows carry ids, hosts and numbers: never the address (it may hold a key of the caller), a secret or what was sent.
 */
import { createHmac, randomBytes } from 'node:crypto'
import type { OrgTx } from '@nexgile/db'
import {
  COWORK_THREAD_API_LIMITS as L,
  COWORK_THREAD_CHANGED,
  type CallbackHost,
  type CallbackProblem,
  type CoworkThread,
  type CoworkThreadCall,
  type CoworkThreadCallBody,
  type CoworkThreadCalls,
  type CoworkThreadChanged,
  type CoworkThreadState,
} from '@nexgile/platform-client'
import type { NexgileEnv } from '../../../config.ts'
import { ApiError } from '../../../http/errors.ts'
import { blockedRange, safeFetch, SafeFetchError, type SafeFetchOptions } from '../../../http/safe-fetch.ts'
import type { JobPlaces, JobRegistry } from '../../../jobs/registry.ts'
import { placeFor } from '../../../modules/runners/access.ts'
import { localProvidersAllowed } from '../../../modules/sso/outbound.ts'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../../notifications/email-data.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { Counter } from '../../../observability/metrics.ts'
import { IN_TX, onThreadChange, readThreadWithRow, threadsEnv, type DoorCaller } from '../service.ts'
import { readThreadRow, threadJson, type ThreadRow } from '../store.ts'
import { workspacesOfToken } from './callers.ts'

export const TELL_JOB = 'cowork_threads.tell'
/** Every five minutes: calls that nobody sends any more, since their job ran out of tries while something was away. */
export const TELL_LOST_JOB = 'cowork_threads.tell_lost'
const URL_LABEL = 'cowork-callback-url'
export const HOST_SECRET_LABEL = 'cowork-callback-secret'
export const HOST_OLD_SECRET_LABEL = 'cowork-callback-old-secret'
export const CALLBACK_URL_LABEL = URL_LABEL

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** After each try that nobody took. After a day it is given up. */
export const AGAIN_MS = [10_000, 30_000, MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR] as const
export const GIVE_UP_MS = DAY
/** So long the secret of before signs too. */
export const OLD_SECRET_MS = DAY
/** A program that sends the changes of a thread says so again before each call; one that died is not waited for any longer than this. */
const HOLD_MS = 60_000
/** One job sends for so long, then the next one goes on, so that a slow address does not keep a place of the worker. */
const SHIFT_MS = 45_000
/** The clocks of two machines differ: a job that comes this much too early comes again. */
const EARLY_MS = MINUTE
const LOST_MS = 5 * MINUTE
const LOST_AT_ONCE = 500

export interface CallbacksEnv {
  env: NexgileEnv
  /** The fetch and the addresses of names under the checks: tests. */
  fetch?: SafeFetchOptions['fetch']
  resolve?: SafeFetchOptions['resolve']
  now: () => number
  logger: Logger
  encryptForOrg: EncryptForOrg
  decryptForOrg: DecryptForOrg
  /** `cowork_thread_calls_total{result}`. */
  calls: Pick<Counter, 'inc'>
}

let active: CallbacksEnv | null = null
export function configureCallbacks(env: CallbacksEnv | null): void {
  active = env
}
export function callbacksEnv(): CallbacksEnv {
  if (!active) throw new Error('the addresses of callers are not configured (configureCallbacks)')
  return active
}

const invalid = (path: string, message: string) => new ApiError('validation_failed', undefined, { details: [{ path, message }] })
const conflict = (reason: string, message: string) => new ApiError('conflict', message, { details: { reason } })
const iso = (d: Date): string => new Date(d).toISOString()

// ── hosts ───────────────────────────────────────────────────────────────────

const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/

/** The host of an address as it is kept: lower case, with its port when that is not 443. Null: it is no address that may be called. */
function hostIn(env: NexgileEnv, url: URL): string | null {
  if (url.username || url.password || !url.hostname) return null
  if (url.protocol === 'https:') return url.host.toLowerCase()
  // the receivers of the tests and of a developer's machine
  return url.protocol === 'http:' && localProvidersAllowed(env) && LOCAL.test(url.host.toLowerCase()) ? url.host.toLowerCase() : null
}

/** What an administrator typed: a host, or an address of which the host is taken. */
export function hostNamed(env: NexgileEnv, typed: string): string {
  const text = typed.trim()
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : LOCAL.test(text) && localProvidersAllowed(env) ? `http://${text}` : `https://${text}`)
  const host = url && hostIn(env, url)
  if (!host || !/^[a-z0-9.:[\]-]+$/.test(host)) throw invalid('body.host', 'must be the name of a host, such as ci.example.com, that is called with https')
  // `db.internal.` is `db.internal`
  const name = url.hostname.replace(/^\[|[.\]]$/g, '')
  if (!LOCAL.test(host) || !localProvidersAllowed(env)) {
    const range = blockedRange(name)
    if ((range !== null && range !== 'not-an-address') || (range === 'not-an-address' && (!name.includes('.') || /(?:^|\.)(?:localhost|local|internal)$/.test(name)))) {
      throw invalid('body.host', 'must be a host that everybody on the internet reaches')
    }
  }
  return host
}

interface HostRow {
  id: string
  host: string
  secretEnds: string
  oldSecretUntil: Date | null
  addedBy: string | null
  addedByName: string | null
  createdAt: Date
}

async function hostRows(tx: OrgTx, id: string | null = null): Promise<HostRow[]> {
  return tx.named('cowork.callback_hosts')<HostRow>`
    select h.id, h.host, h.secret_ends as "secretEnds", h.old_secret_until as "oldSecretUntil", h.added_by as "addedBy", u.display_name as "addedByName", h.created_at as "createdAt"
    from cowork_callback_hosts h left join users u on u.id = h.added_by
    where h.org_id = ${tx.orgId} and (${id}::uuid is null or h.id = ${id}::uuid) order by h.host collate "C"`
}

const newSecret = (): string => `whsec_${randomBytes(32).toString('base64')}`
const lockHosts = (tx: OrgTx) => tx.named('cowork.callback_hosts_lock')`select pg_advisory_xact_lock(hashtextextended(${`cowork_callback_hosts:${tx.orgId}`}, 0))`

/** `reader`: whose threads are named in the list. The last calls of all of these hosts are read in one question. */
async function hostsJson(tx: OrgTx, hosts: readonly HostRow[], reader: string): Promise<CallbackHost[]> {
  if (hosts.length === 0) return []
  const calls = await tx.named('cowork.callback_host_calls')<CallRow & { title: string; hostId: string }>`
    select last.* from unnest(${`{${hosts.map((h) => h.id).join(',')}}`}::uuid[]) as h (id) cross join lateral (
      select ${CALL(tx)}, t.title, b.host_id as "hostId" from cowork_thread_calls c
        join cowork_thread_callbacks b on b.org_id = c.org_id and b.thread_id = c.thread_id
        join cowork_threads t on t.org_id = c.org_id and t.id = c.thread_id
        join workspaces w on w.id = t.workspace_id and w.org_id = t.org_id
        join workspace_access a on a.workspace_id = t.workspace_id and a.org_id = t.org_id and a.user_id = ${reader}
      where c.org_id = ${tx.orgId} and b.host_id = h.id and w.state not in ('deleted', 'deleting')
      order by c.created_at desc, c.id desc limit 20) last
    order by last."createdAt" desc, last.id desc`
  const ofHost = Map.groupBy(calls, (c) => c.hostId)
  return hosts.map((h) => ({
    id: h.id, host: h.host, secretEnds: h.secretEnds,
    oldSecretUntil: h.oldSecretUntil && h.oldSecretUntil.getTime() > callbacksEnv().now() ? iso(h.oldSecretUntil) : null,
    addedBy: h.addedBy ? { userId: h.addedBy, name: h.addedByName } : null,
    addedAt: iso(h.createdAt),
    calls: (ofHost.get(h.id) ?? []).map((c) => ({ ...callJson(c), title: c.title })),
  }))
}
const hostJson = async (tx: OrgTx, h: HostRow, reader: string): Promise<CallbackHost> => (await hostsJson(tx, [h], reader))[0]!

export const listHosts = async (tx: OrgTx, reader: string): Promise<CallbackHost[]> => hostsJson(tx, await hostRows(tx), reader)

async function theHost(tx: OrgTx, id: string): Promise<HostRow> {
  const [row] = await hostRows(tx, id)
  if (!row) throw new ApiError('not_found', 'This host is not on the list.')
  return row
}

export async function addHost(tx: OrgTx, typed: string, by: string): Promise<{ host: CallbackHost; secret: string }> {
  const env = callbacksEnv()
  const host = hostNamed(env.env, typed)
  await lockHosts(tx)
  const there = await hostRows(tx)
  if (there.some((h) => h.host === host)) throw conflict('host_there', `${host} is on the list already.`)
  if (there.length >= L.callbackHosts) throw conflict('too_many_hosts', `An organisation has at most ${L.callbackHosts} hosts. Remove one first.`)
  const [id, secret, at] = [Bun.randomUUIDv7(), newSecret(), new Date(env.now())]
  const sealed = packEncrypted(await env.encryptForOrg(tx, { label: HOST_SECRET_LABEL, id }, secret))
  await tx.named('cowork.callback_host_add')`
    insert into cowork_callback_hosts (id, org_id, host, secret_encrypted, secret_ends, added_by, created_at, updated_at) values (${id}, ${tx.orgId}, ${host}, ${sealed}, ${secret.slice(-4)}, ${by}, ${at}, ${at})`
  return { host: await hostJson(tx, await theHost(tx, id), by), secret }
}

/** A new secret; the one of before signs too for a day, so that a receiver has time to take the new one. */
export async function renewHost(tx: OrgTx, id: string, by: string): Promise<{ host: CallbackHost; secret: string }> {
  const env = callbacksEnv()
  await lockHosts(tx)
  await theHost(tx, id)
  const [row] = await tx.named('cowork.callback_host_secret')<{ secret: Uint8Array }>`select secret_encrypted as secret from cowork_callback_hosts where org_id = ${tx.orgId} and id = ${id}`
  const old = new TextDecoder().decode(await env.decryptForOrg(tx, { label: HOST_SECRET_LABEL, id }, unpackEncrypted(row!.secret)))
  const [secret, at] = [newSecret(), new Date(env.now())]
  await tx.named('cowork.callback_host_renew')`
    update cowork_callback_hosts set
      secret_encrypted = ${packEncrypted(await env.encryptForOrg(tx, { label: HOST_SECRET_LABEL, id }, secret))}, secret_ends = ${secret.slice(-4)},
      old_secret_encrypted = ${packEncrypted(await env.encryptForOrg(tx, { label: HOST_OLD_SECRET_LABEL, id }, old))}, old_secret_until = ${new Date(at.getTime() + OLD_SECRET_MS)}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
  return { host: await hostJson(tx, await theHost(tx, id), by), secret }
}

/** Nothing is sent there any more, also not what waits. The threads go on. */
export async function removeHost(tx: OrgTx, id: string): Promise<string> {
  const at = new Date(callbacksEnv().now())
  await lockHosts(tx)
  const { host } = await theHost(tx, id)
  await tx.named('cowork.callback_host_calls_over')`
    update cowork_thread_calls c set state = 'given_up', next_at = null, ended_at = ${at} from cowork_thread_callbacks b
    where c.org_id = ${tx.orgId} and c.state = 'waiting' and b.org_id = c.org_id and b.thread_id = c.thread_id and b.host_id = ${id}`
  await tx.named('cowork.callback_host_remove')`delete from cowork_callback_hosts where org_id = ${tx.orgId} and id = ${id}`
  return host
}

// ── the address of a thread ─────────────────────────────────────────────────

/** Looks at the address of a start before anything is written. */
export function callbackAddress(typed: string): { url: string; host: string } {
  const url = URL.parse(typed.trim())
  const host = url && hostIn(callbacksEnv().env, url)
  if (!url || !host) throw invalid('body.callbackUrl', 'must be an https address, without a name and a password in it')
  url.hash = ''
  if (url.href.length > L.callbackUrl) throw invalid('body.callbackUrl', `must be at most ${L.callbackUrl} characters`)
  return { url: url.href, host }
}

/** In the transaction of the start: a host that nobody allowed, and nothing starts. */
export async function keepAddress(tx: OrgTx, threadId: string, { url, host }: { url: string; host: string }): Promise<void> {
  const env = callbacksEnv()
  const [allowed] = await tx.named('cowork.callback_host_of')<{ id: string }>`select id from cowork_callback_hosts where org_id = ${tx.orgId} and host = ${host}`
  if (!allowed) throw invalid('body.callbackUrl', `is on the host ${host}, which no administrator allowed. They add it under Settings, API tokens.`)
  const sealed = packEncrypted(await env.encryptForOrg(tx, { label: URL_LABEL, id: threadId }, url))
  await tx.named('cowork.callback_keep')`
    insert into cowork_thread_callbacks (org_id, thread_id, host_id, host, url_encrypted, created_at) values (${tx.orgId}, ${threadId}, ${allowed.id}, ${host}, ${sealed}, ${new Date(env.now())})`
}

// ── changes ─────────────────────────────────────────────────────────────────

/** The fields that differ, as a caller sees them. */
export function changedFields(before: CoworkThread, after: CoworkThread): CoworkThreadChanged[] {
  return COWORK_THREAD_CHANGED.filter((name) => !Bun.deepEquals(before[name], after[name]))
}

async function enqueueTell(tx: OrgTx, threadId: string, why: string, runAt?: Date): Promise<void> {
  await IN_TX.enqueue({ kind: TELL_JOB, payload: { orgId: tx.orgId, threadId }, dedupeKey: `cowork-thread-tell:${threadId}:${why}`, maxAttempts: 5, ...(runAt ? { runAt } : { isSoon: true }) }, tx)
}

/** Writes down each change of a thread that has an address, in the transaction of the change. */
export const noteChanges = (): (() => void) =>
  onThreadChange('cowork.callbacks', async (tx, { before, after }) => {
    if (!before) return
    const { publicUrl } = threadsEnv()
    const changed = changedFields(threadJson(before, publicUrl), threadJson(after, publicUrl))
    if (changed.length === 0) return
    const id = Bun.randomUUIDv7()
    const at = new Date(callbacksEnv().now())
    const rows = await tx.named('cowork.call_note')<{ id: string }>`
      insert into cowork_thread_calls (id, org_id, thread_id, n, from_state, to_state, changed, version, next_at, created_at)
      select ${id}, b.org_id, b.thread_id, (select coalesce(max(n), 0) + 1 from cowork_thread_calls where org_id = b.org_id and thread_id = b.thread_id), ${before.state}, ${after.state}, ${`{${changed.join(',')}}`}::text[], ${after.version}, ${at}, ${at}
      from cowork_thread_callbacks b where b.org_id = ${tx.orgId} and b.thread_id = ${after.id} and b.host_id is not null returning id`
    if (rows.length > 0) await enqueueTell(tx, after.id, id)
  })

// ── sending ─────────────────────────────────────────────────────────────────

type Try = CoworkThreadCall['tries'][number]

interface CallRow {
  id: string
  threadId: string
  from: CoworkThreadState
  to: CoworkThreadState
  changed: CoworkThreadChanged[]
  version: number
  state: CoworkThreadCall['state']
  tries: Try[]
  nextAt: Date | null
  createdAt: Date
}

const CALL = (tx: OrgTx) => tx.fragment`
  c.id, c.thread_id as "threadId", c.from_state as "from", c.to_state as "to", c.changed, c.version, c.state, c.tries, c.next_at as "nextAt", c.created_at as "createdAt"`

const callJson = (c: CallRow): CoworkThreadCall => ({
  id: c.id, threadId: c.threadId, at: iso(c.createdAt), from: c.from, to: c.to, changed: c.changed, version: c.version, state: c.state,
  tries: c.tries.map(({ at, status, problem }) => ({ at, status, problem })), nextTryAt: c.nextAt && c.tries.length > 0 ? iso(c.nextAt) : null,
})

/** The three headers of the Standard Webhooks; one signature for each secret. */
export function signedHeaders(secrets: readonly string[], id: string, atMs: number, body: string): Record<string, string> {
  const timestamp = String(Math.floor(atMs / 1000))
  const signature = secrets.map((secret) => `v1,${createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64')).update(`${id}.${timestamp}.${body}`).digest('base64')}`).join(' ')
  return { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signature }
}

interface Due {
  call: CallRow
  url: string
  host: string
  secrets: string[]
  thread: ThreadRow
}

/** Whether somebody may still hear of the thread: the person whom it works for, and the token that started it. */
async function mayHear(tx: OrgTx, thread: ThreadRow, now: Date): Promise<boolean> {
  if (!thread.actsFor || !thread.isFollowed || (await placeFor(tx, thread.workspaceId, thread.actsFor)) === null) return false
  if (!thread.tokenId) return true
  const [token] = await tx.named('cowork.callback_token')<{ works: boolean }>`select revoked_at is null and expires_at > ${now} as works from api_tokens where org_id = ${tx.orgId} and id = ${thread.tokenId}`
  if (token?.works !== true) return false
  // one of the organisation reads threads only in the workspaces that an administrator named for it, and hears of no other ones either
  return !thread.isService || (await workspacesOfToken(tx, thread.tokenId)).workspaces.some(({ id, works }) => works && id === thread.workspaceId)
}

/**
 * The next call of the thread whose time has come, with what it takes to send it. The row of the address is locked while it looks, so what
 * another program writes down meanwhile is seen by it or by the job of that change. `busy`: another program sends now.
 */
async function nextDue(tx: OrgTx, threadId: string, holder: Date | null, isOver: boolean): Promise<{ due: Due; until: Date } | 'busy' | 'none'> {
  const env = callbacksEnv()
  const now = new Date(env.now())
  const [b] = await tx.named('cowork.callback_hold')<{ hostId: string | null; host: string; url: Uint8Array; until: Date | null }>`
    select host_id as "hostId", host, url_encrypted as url, sending_until as until from cowork_thread_callbacks where org_id = ${tx.orgId} and thread_id = ${threadId} for update`
  if (!b) return 'none'
  if (b.until && b.until.getTime() > now.getTime() && b.until.getTime() !== holder?.getTime()) {
    await enqueueTell(tx, threadId, `after:${b.until.getTime()}:${now.getTime()}`, new Date(b.until.getTime() + 1_000))
    return 'busy'
  }
  const release = () => tx.named('cowork.callback_release')`update cowork_thread_callbacks set sending_until = null where org_id = ${tx.orgId} and thread_id = ${threadId}`
  const [call] = await tx.named('cowork.call_due')<CallRow>`
    select ${CALL(tx)} from cowork_thread_calls c where c.org_id = ${tx.orgId} and c.thread_id = ${threadId} and c.state = 'waiting' and c.next_at <= ${now} order by c.n limit 1`
  if (!call || isOver) {
    await release()
    if (call) await enqueueTell(tx, threadId, `on:${call.id}:${call.tries.length}`)
    else {
      const [soon] = await tx.named('cowork.call_soon')<{ id: string; nextAt: Date }>`
        select id, next_at as "nextAt" from cowork_thread_calls where org_id = ${tx.orgId} and thread_id = ${threadId} and state = 'waiting' and next_at <= ${new Date(now.getTime() + EARLY_MS)} order by next_at limit 1`
      if (soon) await enqueueTell(tx, threadId, `early:${soon.id}:${now.getTime()}`, soon.nextAt)
    }
    return 'none'
  }
  const thread = await readThreadRow(tx, threadId)
  if (!thread || !b.hostId || !(await mayHear(tx, thread, now))) {
    await tx.named('cowork.calls_over')`update cowork_thread_calls set state = 'given_up', next_at = null, ended_at = ${now} where org_id = ${tx.orgId} and thread_id = ${threadId} and state = 'waiting'`
    await release()
    return 'none'
  }
  const [h] = await tx.named('cowork.callback_secrets')<{ secret: Uint8Array; old: Uint8Array | null; until: Date | null }>`
    select secret_encrypted as secret, old_secret_encrypted as old, old_secret_until as until from cowork_callback_hosts where org_id = ${tx.orgId} and id = ${b.hostId}`
  const open = async (label: string, id: string, value: Uint8Array) => new TextDecoder().decode(await env.decryptForOrg(tx, { label, id }, unpackEncrypted(value)))
  const secrets = [await open(HOST_SECRET_LABEL, b.hostId, h!.secret), ...(h!.old && h!.until && h!.until > now ? [await open(HOST_OLD_SECRET_LABEL, b.hostId, h!.old)] : [])]
  const until = new Date(now.getTime() + HOLD_MS)
  await tx.named('cowork.callback_take')`update cowork_thread_callbacks set sending_until = ${until} where org_id = ${tx.orgId} and thread_id = ${threadId}`
  return { due: { call, url: await open(URL_LABEL, threadId, b.url), host: b.host, secrets, thread }, until }
}

const PROBLEM: Partial<Record<SafeFetchError['reason'], CallbackProblem>> = { timeout: 'timeout', redirect: 'redirect', address_blocked: 'address_refused', scheme: 'address_refused', userinfo: 'address_refused', invalid_url: 'address_refused' }

/** How long an address has to answer. */
const ANSWER_MS = 10_000

/** The status of the answer; its body is not read. Only a receiver on a developer's machine is called without TLS. */
async function post(address: string, body: string, headers: Record<string, string>): Promise<number> {
  const { env, fetch: ownFetch, resolve } = callbacksEnv()
  const url = new URL(address)
  if (!(url.protocol === 'http:' && localProvidersAllowed(env) && LOCAL.test(url.host))) {
    return (await safeFetch(url, { out: 'addresses', method: 'POST', body, headers, readBody: false, pinned: true, timeoutMs: ANSWER_MS, ...(ownFetch && { fetch: ownFetch }), ...(resolve && { resolve }) })).status
  }
  const timeout = AbortSignal.timeout(ANSWER_MS)
  try {
    const answer = await (ownFetch ?? fetch)(url.href, { method: 'POST', body, headers, redirect: 'manual', signal: timeout })
    await answer.body?.cancel().catch(() => {})
    if (answer.status >= 300 && answer.status < 400) throw new SafeFetchError('redirect', 'the host answered with a redirect, which is not followed', String(answer.status))
    return answer.status
  } catch (err) {
    if (timeout.aborted) throw new SafeFetchError('timeout', 'the host did not answer in time')
    throw err
  }
}

async function send({ call, url, secrets, thread }: Due): Promise<Pick<Try, 'status' | 'problem'>> {
  const env = callbacksEnv()
  const body: CoworkThreadCallBody = {
    type: 'thread.changed',
    timestamp: iso(call.createdAt),
    data: { from: call.from, to: call.to, changed: call.changed, version: call.version, thread: threadJson(thread, threadsEnv().publicUrl) },
  }
  const text = JSON.stringify(body)
  try {
    return { status: await post(url, text, signedHeaders(secrets, call.id, env.now(), text)), problem: null }
  } catch (err) {
    return { status: null, problem: err instanceof SafeFetchError ? (PROBLEM[err.reason] ?? 'not_reached') : 'not_reached' }
  }
}

async function noteTry(tx: OrgTx, call: CallRow, one: Try): Promise<CoworkThreadCall['state']> {
  const now = new Date(callbacksEnv().now())
  const isTaken = one.status !== null && one.status >= 200 && one.status < 300
  const tries = [...call.tries, one]
  const next = new Date(now.getTime() + AGAIN_MS[Math.min(tries.length, AGAIN_MS.length) - 1]!)
  const state = isTaken ? 'taken' : next.getTime() - call.createdAt.getTime() > GIVE_UP_MS ? 'given_up' : 'waiting'
  const rows = await tx.named('cowork.call_tried')<{ id: string }>`
    update cowork_thread_calls set state = ${state}, tries = ${tries}::jsonb, next_at = ${state === 'waiting' ? next : null}, ended_at = ${state === 'waiting' ? null : now}
    where org_id = ${tx.orgId} and id = ${call.id} and state = 'waiting' returning id`
  if (state === 'waiting' && rows.length > 0) await enqueueTell(tx, call.threadId, `${call.id}:${tries.length}`, next)
  return state
}

/** The job: sends what is due for a thread, one after the other. */
export async function tell({ orgId, threadId }: { orgId: string; threadId: string }, signal: AbortSignal): Promise<void> {
  const env = callbacksEnv()
  const { db } = threadsEnv()
  const began = env.now()
  let holder: Date | null = null
  for (;;) {
    const isOver = signal.aborted || env.now() - began > SHIFT_MS
    const found = await db.withOrg(orgId, (tx) => nextDue(tx, threadId, holder, isOver), { name: 'cowork.threads.call_due' })
    if (typeof found === 'string') return
    holder = found.until
    const { call, host } = found.due
    const at = env.now()
    const answer = await send(found.due)
    const state = await db.withOrg(orgId, (tx) => noteTry(tx, call, { at: new Date(at).toISOString(), ...answer }), { name: 'cowork.threads.call_tried' })
    env.calls.inc({ result: state === 'taken' ? 'taken' : state === 'given_up' ? 'given_up' : 'again' })
    env.logger.info('A change of a thread was sent to the address of its caller', { event: 'cowork_threads.call', org_id: orgId, thread_id: threadId, call_id: call.id, host, attempt: call.tries.length + 1, status: answer.status, reason: answer.problem, outcome: state, duration_ms: env.now() - at })
  }
}

/** Finds the threads with a call whose time came five minutes ago and that nobody sends, over all organisations (SYSTEM_DB_USES.md): ids and times only. */
export async function tellLost(): Promise<number> {
  const { db } = threadsEnv()
  const now = callbacksEnv().now()
  const found = await db.system(
    'retention.sweep',
    (tx) => tx.named('cowork.calls_lost')<{ orgId: string; threadId: string }>`
      select c.org_id as "orgId", c.thread_id as "threadId" from cowork_thread_calls c join cowork_thread_callbacks b on b.org_id = c.org_id and b.thread_id = c.thread_id
      where c.state = 'waiting' and c.next_at < ${new Date(now - LOST_MS)} and coalesce(b.sending_until, '-infinity') < ${new Date(now)}
      group by c.org_id, c.thread_id order by min(c.next_at) limit ${LOST_AT_ONCE}`,
    { name: 'cowork.calls_lost' },
  )
  for (const { orgId, threadId } of found) await db.withOrg(orgId, (tx) => enqueueTell(tx, threadId, `lost:${Math.floor(now / LOST_MS)}`), { name: 'cowork.threads.call_lost' })
  return found.length
}

/** An address may be slow: these jobs leave half of the worker to the others. */
const AT_CALLERS: JobPlaces = { most: (concurrency) => Math.max(1, Math.ceil(concurrency / 2)), isInTurn: true, isWaiting: true }

export function registerCallbackJob(registry: JobRegistry): void {
  const sample = '01a2273d-97a2-7000-9e62-918f72541c99'
  if (registry.has(TELL_JOB)) return
  registry.register(TELL_JOB, { samplePayload: { orgId: sample, threadId: sample }, maxAttempts: 5, places: AT_CALLERS, handler: (payload, ctx) => tell(payload as { orgId: string; threadId: string }, ctx.signal) })
  registry.register(TELL_LOST_JOB, {
    samplePayload: {}, maxAttempts: 1, schedule: { everySeconds: LOST_MS / 1000 },
    async handler(_payload, ctx) {
      const threads = await tellLost()
      if (threads > 0) ctx.log.info('Calls to the addresses of callers that nobody sent any more', { event: 'cowork_threads.calls_lost', threads })
    },
  })
}

// ── the list for a caller ───────────────────────────────────────────────────

const PLACE = /^(\d{1,9})$/

/** What was sent to the address of a thread, the newest first, for whoever may read the thread. */
export async function callsOf(caller: DoorCaller, threadId: string, { cursor, limit }: { cursor?: string; limit: number }): Promise<CoworkThreadCalls> {
  const { row } = await readThreadWithRow(caller, threadId)
  if (cursor !== undefined && !PLACE.test(cursor)) throw invalid('query.cursor', 'is not a cursor of this list')
  return threadsEnv().db.withOrg(
    caller.orgId,
    async (tx) => {
      const [b] = await tx.named('cowork.callback_of')<{ host: string }>`select host from cowork_thread_callbacks where org_id = ${tx.orgId} and thread_id = ${row.id}`
      const rows = await tx.named('cowork.calls_of')<CallRow & { n: number }>`
        select ${CALL(tx)}, c.n from cowork_thread_calls c where c.org_id = ${tx.orgId} and c.thread_id = ${row.id} and (${cursor ?? null}::integer is null or c.n < ${cursor ?? null}::integer) order by c.n desc limit ${limit + 1}`
      const shown = rows.slice(0, limit)
      return { host: b?.host ?? null, items: shown.map(callJson), nextCursor: rows.length > limit ? String(shown.at(-1)!.n) : null }
    },
    { name: 'cowork.threads.calls' },
  )
}
