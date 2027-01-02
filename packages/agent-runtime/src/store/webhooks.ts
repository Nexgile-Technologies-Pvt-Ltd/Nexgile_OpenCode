/** The addresses that are called when a run waits for a person or is over, their secrets, and the calls themselves (OPN-2). */
import type { SecretSource } from './connections.ts'
import type { Encrypted, TakeOptions } from './encrypted.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'

export type WebhookKind = 'address' | 'host'
/** `person`: somebody switched it off. `gone`: the receiver said so with 410. `failed`: for a day it took nothing. */
export type WebhookOff = 'person' | 'gone' | 'failed'

export interface WebhookRow {
  id: string
  /** `host`: the start of a run may name an address there. */
  kind: WebhookKind
  address: string
  events: string[]
  /** `refunds.refund`. Null: all of them. */
  workflows: string[] | null
  withOutput: boolean
  version: number
  createdAt: Date
  createdBy: string
  changedAt: Date
  offAt: Date | null
  offWhy: WebhookOff | null
  /** Calls that failed in a row. */
  fails: number
  failingSince: Date | null
  restUntil: Date | null
}

const columns = (tx: AreaTx) => partOf(tx)`
  w.id, w.kind, w.address, w.events, w.workflows, w.with_output as "withOutput", w.version, w.created_at as "createdAt", w.created_by as "createdBy", w.changed_at as "changedAt",
  w.off_at as "offAt", w.off_why as "offWhy", w.fails, w.failing_since as "failingSince", w.rest_until as "restUntil"`

export interface ListedWebhook extends WebhookRow {
  createdByName: string
  secretSource: WebhookSecretSource
  secretReference: string | null
  secretAt: Date
  /** The one of before holds too until then. */
  oldSecretUntil: Date | null
  /** How many calls wait. */
  waiting: number
  /** The call that was tried last. */
  lastAt: Date | null
  lastStatus: number | null
  lastCode: string | null
  lastMs: number | null
  lastNextAt: Date | null
}

export async function listWebhooks(tx: AreaTx, now: Date): Promise<ListedWebhook[]> {
  return all(await sqlOf(tx)<ListedWebhook>`
    select ${columns(tx)}, shown_name(p) as "createdByName", s.source as "secretSource", s.reference as "secretReference", s.made_at as "secretAt",
      (select max(o.good_until) from webhook_secrets o where o.area_id = w.area_id and o.webhook_id = w.id and o.good_until > ${now}) as "oldSecretUntil",
      (select count(*)::int from webhook_calls c where c.area_id = w.area_id and c.webhook_id = w.id and c.state = 'waits') as waiting,
      l.tried_at as "lastAt", l.status as "lastStatus", l.code as "lastCode", l.took_ms as "lastMs", l.next_at as "lastNextAt"
    from webhooks w join people p on p.id = w.created_by join webhook_secrets s on s.area_id = w.area_id and s.webhook_id = w.id and s.good_until is null
      left join lateral (
        select tried_at, status, code, took_ms, next_at from webhook_calls c where c.area_id = w.area_id and c.webhook_id = w.id and c.tried_at is not null order by c.tried_at desc limit 1
      ) l on true
    where w.area_id = ${tx.area} and w.removed_at is null order by w.kind, w.address`)
}

/** One that was not removed. `hold`: nobody else changes it to the end of the transaction. */
export async function getWebhook(tx: AreaTx, by: { id: string } | { kind: WebhookKind; address: string }, { hold = false }: { hold?: boolean } = {}): Promise<WebhookRow | null> {
  const part = partOf(tx)
  return one(await sqlOf(tx)<WebhookRow>`
    select ${columns(tx)} from webhooks w where w.area_id = ${tx.area} and w.removed_at is null
      and ${'id' in by ? part`w.id = ${by.id}` : part`w.kind = ${by.kind} and w.address = ${by.address}`} ${hold ? part`for no key update` : part``}`)
}

/** Those that hear of everything in the area that fits. */
export async function listWebhooksThatHear(tx: AreaTx): Promise<WebhookRow[]> {
  return all(await sqlOf(tx)<WebhookRow>`select ${columns(tx)} from webhooks w where w.area_id = ${tx.area} and w.kind = 'address' and w.removed_at is null and w.off_at is null`)
}

/** One after the other adds, so that nobody passes the most that an area may have. */
export async function lockWebhooks(tx: AreaTx): Promise<void> {
  await sqlOf(tx)`select pg_advisory_xact_lock(hashtextextended(${`webhooks:${tx.area}`}, 0))`
}

/** False: this address is there already. */
export async function addWebhook(tx: AreaTx, row: Pick<WebhookRow, 'id' | 'kind' | 'address' | 'events' | 'workflows' | 'withOutput'> & { by: string; at: Date }): Promise<boolean> {
  return (await sqlOf(tx)`
    insert into webhooks (area_id, id, kind, address, events, workflows, with_output, created_at, created_by, changed_at)
    values (${tx.area}, ${row.id}, ${row.kind}, ${row.address}, ${JSON.stringify(row.events)}::text::jsonb, ${row.workflows && JSON.stringify(row.workflows)}::text::jsonb, ${row.withOutput}, ${row.at}, ${row.by}, ${row.at})
    on conflict do nothing returning id`).length > 0
}

export async function changeWebhook(tx: AreaTx, id: string, to: Pick<WebhookRow, 'events' | 'workflows' | 'withOutput'>, at: Date): Promise<void> {
  await sqlOf(tx)`
    update webhooks set events = ${JSON.stringify(to.events)}::text::jsonb, workflows = ${to.workflows && JSON.stringify(to.workflows)}::text::jsonb, with_output = ${to.withOutput}, version = version + 1, changed_at = ${at}
    where area_id = ${tx.area} and id = ${id}`
}

/** On again, it begins with a clean sheet: what failed before counts no more. */
export async function switchWebhook(tx: AreaTx, id: string, off: { at: Date; why: WebhookOff } | null): Promise<void> {
  await sqlOf(tx)`
    update webhooks set off_at = ${off?.at ?? null}, off_why = ${off?.why ?? null}, version = version + 1, fails = 0, failing_since = null, rest_until = null where area_id = ${tx.area} and id = ${id}`
  if (off === null) await endWebhookTrouble(tx, id)
}

/** It is called again, or it is gone: that it was switched off is over. */
async function endWebhookTrouble(tx: AreaTx, id: string): Promise<void> {
  await sqlOf(tx)`delete from troubles where area_id = ${tx.area} and code = 'webhook.off' and about ->> 'webhook' = ${id}`
}

/** What waits for it is not sent any more. */
export async function removeWebhook(tx: AreaTx, id: string, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update webhooks set removed_at = ${at} where area_id = ${tx.area} and id = ${id}`
  await sql`update webhook_calls set state = 'not_needed', next_at = null, taken_until = null, ended_at = ${at} where area_id = ${tx.area} and webhook_id = ${id} and state = 'waits'`
  await sql`delete from webhook_secrets where area_id = ${tx.area} and webhook_id = ${id}`
  await endWebhookTrouble(tx, id)
}

// ── secrets ───────────────────────────────────────────────────────────────

export type WebhookSecretSource = Extract<SecretSource, 'stored' | 'vault' | 'aws' | 'azure'>
export type WebhookSecret = { number: number } & ({ source: 'stored'; ciphertext: Uint8Array; keyId: string } | { source: Exclude<WebhookSecretSource, 'stored'>; reference: string })

interface RawSecret {
  number: number
  source: WebhookSecretSource
  reference: string | null
  ciphertext: Uint8Array | null
  keyId: string | null
}

/** The next number of a secret: a sealed one opens only under its own. */
export async function nextSecretNumber(tx: AreaTx, webhookId: string): Promise<number> {
  return one(await sqlOf(tx)<{ next: number }>`select coalesce(max(number), 0) + 1 as next from webhook_secrets where area_id = ${tx.area} and webhook_id = ${webhookId}`)!.next
}

/** From now on this one holds. The one before holds too until `oldUntil`, and those from before that go. */
export async function putWebhookSecret(tx: AreaTx, webhookId: string, secret: WebhookSecret, { at, oldUntil }: { at: Date; oldUntil: Date }): Promise<void> {
  const sql = sqlOf(tx)
  await sql`delete from webhook_secrets where area_id = ${tx.area} and webhook_id = ${webhookId} and good_until is not null`
  await sql`update webhook_secrets set good_until = ${oldUntil} where area_id = ${tx.area} and webhook_id = ${webhookId}`
  await sql`
    insert into webhook_secrets (area_id, webhook_id, number, source, reference, ciphertext, key_id, made_at)
    values (${tx.area}, ${webhookId}, ${secret.number}, ${secret.source}, ${secret.source === 'stored' ? null : secret.reference}, ${secret.source === 'stored' ? secret.ciphertext : null}, ${secret.source === 'stored' ? secret.keyId : null}, ${at})`
}

/** Those with which a call is signed now, the newest first. */
export async function listWebhookSecrets(tx: AreaTx, webhookId: string, now: Date): Promise<WebhookSecret[]> {
  const rows = await sqlOf(tx)<RawSecret>`
    select number, source, reference, ciphertext, key_id as "keyId" from webhook_secrets
    where area_id = ${tx.area} and webhook_id = ${webhookId} and (good_until is null or good_until > ${now}) order by number desc`
  return rows.map(({ number, source, reference, ciphertext, keyId }) => (source === 'stored' ? { number, source, ciphertext: new Uint8Array(ciphertext!), keyId: keyId! } : { number, source, reference: reference! }))
}

export interface EncryptedWebhookSecret extends Encrypted {
  webhookId: string
  number: number
}

/** Whether a caller can name an address of its own: there is a host here that an administrator has allowed. */
export async function hasOpenHost(tx: AreaTx): Promise<boolean> {
  return (await sqlOf(tx)`select 1 from webhooks where area_id = ${tx.area} and kind = 'host' and removed_at is null and off_at is null limit 1`).length > 0
}

export async function takeWebhookSecrets(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: Pick<EncryptedWebhookSecret, 'webhookId' | 'number'> | null }): Promise<EncryptedWebhookSecret[]> {
  const rows = await sqlOf(tx)<EncryptedWebhookSecret>`
    select webhook_id as "webhookId", number, ciphertext, key_id as "keyId" from webhook_secrets
    where area_id = ${tx.area} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb)) and (webhook_id, number) > (${after?.webhookId ?? ''}, ${after?.number ?? 0})
    order by webhook_id, number limit ${limit} for no key update skip locked`
  return rows.map((row) => ({ ...row, ciphertext: new Uint8Array(row.ciphertext) }))
}

export async function putWebhookSecretKey(tx: AreaTx, { webhookId, number, ciphertext, keyId }: EncryptedWebhookSecret): Promise<void> {
  await sqlOf(tx)`update webhook_secrets set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and webhook_id = ${webhookId} and number = ${number}`
}

// ── the address of one run ──────────────────────────────────────────────────

export interface RunWebhook {
  runId: string
  webhookId: string
  address: string
  events: string[]
}

export async function addRunWebhook(tx: AreaTx, { runId, webhookId, address, events }: RunWebhook): Promise<void> {
  await sqlOf(tx)`insert into run_webhooks (area_id, run_id, webhook_id, address, events) values (${tx.area}, ${runId}, ${webhookId}, ${address}, ${JSON.stringify(events)}::text::jsonb)`
}

/** Those of these runs whose host is still allowed. */
export async function listRunWebhooks(tx: AreaTx, runIds: readonly string[]): Promise<RunWebhook[]> {
  if (runIds.length === 0) return []
  return all(await sqlOf(tx)<RunWebhook>`
    select r.run_id as "runId", r.webhook_id as "webhookId", r.address, r.events from run_webhooks r join webhooks w on w.area_id = r.area_id and w.id = r.webhook_id
    where r.area_id = ${tx.area} and r.run_id = any(array(select jsonb_array_elements_text(${JSON.stringify(runIds)}::text::jsonb))) and w.removed_at is null and w.off_at is null`)
}

/** The receiver of one run said that nobody is there any more: it hears nothing more of this run. */
export async function endRunWebhook(tx: AreaTx, { runId, webhookId }: Pick<RunWebhook, 'runId' | 'webhookId'>, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  await sql`update run_webhooks set events = '[]' where area_id = ${tx.area} and run_id = ${runId} and webhook_id = ${webhookId}`
  await sql`update webhook_calls set state = 'given_up', next_at = null, taken_until = null, ended_at = ${at} where area_id = ${tx.area} and run_id = ${runId} and webhook_id = ${webhookId} and state = 'waits'`
}

// ── calls ─────────────────────────────────────────────────────────────────

/** `not_needed`: the address was removed, or what the call is about is gone. */
export type WebhookCallState = 'waits' | 'sent' | 'given_up' | 'not_needed'

export interface NewWebhookCall {
  id: string
  webhookId: string
  runId: string
  number: number
  event: string
  at: Date
  /** For whoever asked for the run as a task (OPN-4): the task, and which of its receivers. */
  task?: { runId: string; callBack: string }
}

/** One call for each event and address, also when somebody comes with the same event again. */
export async function addWebhookCalls(tx: AreaTx, calls: readonly NewWebhookCall[]): Promise<number> {
  if (calls.length === 0) return 0
  return (await sqlOf(tx)`
    insert into webhook_calls (area_id, id, webhook_id, run_id, number, event, created_at, since, next_at, state, task_run_id, call_back)
    select ${tx.area}, one->>0, one->>1, one->>2, (one->>3)::int, one->>4, (one->>5)::timestamptz, (one->>5)::timestamptz, (one->>5)::timestamptz, 'waits', one->>6, one->>7
    from jsonb_array_elements(${JSON.stringify(calls.map(({ id, webhookId, runId, number, event, at, task }) => [id, webhookId, runId, number, event, at, task?.runId ?? null, task?.callBack ?? null]))}::text::jsonb) one
    on conflict do nothing returning id`).length
}

export interface WebhookCallRow {
  id: string
  webhookId: string
  /** Null: a test. */
  runId: string | null
  number: number | null
  event: string
  /** Of a call to whoever asked for the run as a task: that task, and which of its receivers. */
  taskRunId: string | null
  callBack: string | null
  createdAt: Date
  /** Since when it is tried. */
  since: Date
  nextAt: Date | null
  tries: number
  state: WebhookCallState
  triedAt: Date | null
  status: number | null
  code: string | null
  tookMs: number | null
  endedAt: Date | null
}

const callColumns = (tx: AreaTx) => partOf(tx)`
  c.id, c.webhook_id as "webhookId", c.run_id as "runId", c.number, c.event, c.task_run_id as "taskRunId", c.call_back as "callBack", c.created_at as "createdAt", c.since, c.next_at as "nextAt", c.tries, c.state, c.tried_at as "triedAt", c.status, c.code, c.took_ms as "tookMs", c.ended_at as "endedAt"`

export interface TakenCall extends WebhookCallRow {
  address: string
  kind: WebhookKind
  withOutput: boolean
  /** Its address took nothing for a while, and this one call asks whether it is back. */
  isProbe: boolean
}

/** Of how many failed calls in a row an address has a rest. */
export const REST_AFTER_FAILS = 3

/**
 * Takes calls that are due, at most `atOnce` for one address, and those of one run in the order of its events: the next one waits until the one before
 * is over. An address that took nothing the last times gets one call at a time. Nothing leaves while the area waits for its operators after a
 * restore, because all of it may have been sent since the backup.
 */
export async function takeWebhookCalls(tx: AreaTx, { now, until, atOnce, limit }: { now: Date; until: Date; atOnce: number; limit: number }): Promise<TakenCall[]> {
  const sql = sqlOf(tx)
  // several programs take from the same list: one after the other, and nobody waits for the one who is at it
  const free = await sql<{ ok: boolean }>`select pg_try_advisory_xact_lock(hashtextextended(${`webhook calls ${tx.area}`}, 0)) as ok`
  if (!free[0]!.ok) return []
  const rows = await sql<TakenCall>`
    with due as (
      select c.id, w.fails >= ${REST_AFTER_FAILS} as probes,
        row_number() over (partition by c.webhook_id order by c.created_at, c.id) + (select count(*) from webhook_calls b where b.area_id = c.area_id and b.webhook_id = c.webhook_id and b.state = 'waits' and b.taken_until > ${now}) as place
      from webhook_calls c join webhooks w on w.area_id = c.area_id and w.id = c.webhook_id
      where c.area_id = ${tx.area} and c.state = 'waits' and c.next_at <= ${now} and (c.taken_until is null or c.taken_until <= ${now})
        and w.off_at is null and w.removed_at is null and (w.rest_until is null or w.rest_until <= ${now})
        and not exists (select 1 from webhook_calls b where b.area_id = c.area_id and b.webhook_id = c.webhook_id and b.run_id = c.run_id and b.number < c.number and b.state = 'waits' and b.task_run_id is null and c.task_run_id is null)
        -- a task has the events of several runs: those of one receiver go in the order in which they were written
        and (c.task_run_id is null or not exists (select 1 from webhook_calls b where b.area_id = c.area_id and b.task_run_id = c.task_run_id and b.call_back = c.call_back and b.state = 'waits' and (b.created_at, b.run_id, b.number) < (c.created_at, c.run_id, c.number)))
        and not exists (select 1 from recoveries r where r.area_id = c.area_id and r.opened_at is null)
    ), taken as (
      update webhook_calls c set taken_until = ${until}, tries = c.tries + 1, tried_at = ${now} from due
      where c.area_id = ${tx.area} and c.id = due.id and c.id in (select id from due where place <= case when probes then 1 else ${atOnce} end order by place limit ${limit})
      returning ${callColumns(tx)}, due.probes as "isProbe"
    )
    select t.*, coalesce(b.address, case when t."taskRunId" is null then r.address end, w.address) as address, w.kind, w.with_output as "withOutput"
    from taken t join webhooks w on w.area_id = ${tx.area} and w.id = t."webhookId" left join run_webhooks r on r.area_id = ${tx.area} and r.run_id = t."runId" and r.webhook_id = t."webhookId"
      left join a2a_call_backs b on b.area_id = ${tx.area} and b.run_id = t."taskRunId" and b.id = t."callBack"
    order by t."createdAt", t.id`
  return all(rows)
}

export interface CallOutcome {
  status: number | null
  code: string | null
  tookMs: number
}

/** The receiver has it. What waits for an address that had a rest goes out at once. */
export async function endWebhookCall(tx: AreaTx, call: Pick<WebhookCallRow, 'id' | 'webhookId'>, { status, code, tookMs }: CallOutcome, at: Date): Promise<void> {
  const sql = sqlOf(tx)
  // an address that has failed comes before its call, as with whoever changes it, or notes that another call of it failed: then none of them waits for the other
  const before = one(await sql<{ fails: number }>`select fails from webhooks where area_id = ${tx.area} and id = ${call.webhookId} and fails > 0 for no key update`)?.fails ?? 0
  await sql`update webhook_calls set state = 'sent', next_at = null, taken_until = null, status = ${status}, code = ${code}, took_ms = ${tookMs}, ended_at = ${at} where area_id = ${tx.area} and id = ${call.id} and state = 'waits'`
  if (before > 0) await sql`update webhooks set fails = 0, failing_since = null, rest_until = null where area_id = ${tx.area} and id = ${call.webhookId}`
  if (before >= REST_AFTER_FAILS) await sql`update webhook_calls set next_at = ${at} where area_id = ${tx.area} and webhook_id = ${call.webhookId} and state = 'waits' and next_at > ${at}`
}

/** It failed. `nextAt` null: it is given up. Answers how often the address has failed in a row now, and since when. */
export async function failWebhookCall(tx: AreaTx, call: Pick<WebhookCallRow, 'id' | 'webhookId'>, { status, code, tookMs }: CallOutcome, { at, nextAt }: { at: Date; nextAt: Date | null }): Promise<{ fails: number; since: Date } | null> {
  const sql = sqlOf(tx)
  await sql`
    update webhook_calls set state = ${nextAt === null ? 'given_up' : 'waits'}, next_at = ${nextAt}, taken_until = null, status = ${status}, code = ${code}, took_ms = ${tookMs}, ended_at = ${nextAt === null ? at : null}
    where area_id = ${tx.area} and id = ${call.id} and state = 'waits'`
  return one(await sql<{ fails: number; since: Date }>`
    update webhooks set fails = fails + 1, failing_since = coalesce(failing_since, ${at}) where area_id = ${tx.area} and id = ${call.webhookId} and removed_at is null returning fails, failing_since as since`)
}

export async function restWebhook(tx: AreaTx, id: string, until: Date): Promise<void> {
  await sqlOf(tx)`update webhooks set rest_until = ${until} where area_id = ${tx.area} and id = ${id}`
}

/** What the call is about is not there any more. */
export async function dropWebhookCall(tx: AreaTx, id: string, at: Date): Promise<void> {
  await sqlOf(tx)`update webhook_calls set state = 'not_needed', next_at = null, taken_until = null, ended_at = ${at} where area_id = ${tx.area} and id = ${id} and state = 'waits'`
}

/** A test that somebody has sent: it stands in the list, and is never tried again. */
export async function noteTestCall(tx: AreaTx, { id, webhookId, event, isTaken, at, status, code, tookMs }: { id: string; webhookId: string; event: string; isTaken: boolean; at: Date } & CallOutcome): Promise<void> {
  await sqlOf(tx)`
    insert into webhook_calls (area_id, id, webhook_id, event, created_at, since, tries, state, tried_at, status, code, took_ms, ended_at)
    values (${tx.area}, ${id}, ${webhookId}, ${event}, ${at}, ${at}, 1, ${isTaken ? 'sent' : 'given_up'}, ${at}, ${status}, ${code}, ${tookMs}, ${at})`
}

export async function getWebhookCall(tx: AreaTx, id: string): Promise<WebhookCallRow | null> {
  return one(await sqlOf(tx)<WebhookCallRow>`select ${callColumns(tx)} from webhook_calls c where c.area_id = ${tx.area} and c.id = ${id}`)
}

/** Once more, now. False: it waits already, it is a test, or its address was removed. */
export async function sendCallAgain(tx: AreaTx, id: string, at: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`
    update webhook_calls c set state = 'waits', since = ${at}, next_at = ${at}, ended_at = null, tries = 0 from webhooks w
    where c.area_id = ${tx.area} and c.id = ${id} and c.state in ('sent', 'given_up') and c.run_id is not null and w.area_id = c.area_id and w.id = c.webhook_id and w.removed_at is null and w.off_at is null returning c.id`
  return rows.length > 0
}

export interface ListedCall extends WebhookCallRow {
  address: string
  /** Nothing goes to its address now: that was removed, or is switched off. */
  isOff: boolean
}

/** The newest first. */
export async function listWebhookCalls(tx: AreaTx, by: { webhookId?: string; runId?: string; state?: WebhookCallState; before?: { at: Date; id: string }; limit?: number }): Promise<ListedCall[]> {
  const part = partOf(tx)
  const nothing = part``
  return all(await sqlOf(tx)<ListedCall>`
    select ${callColumns(tx)}, coalesce(t.address, case when c.task_run_id is null then r.address end, w.address) as address, w.removed_at is not null or w.off_at is not null as "isOff"
    from webhook_calls c join webhooks w on w.area_id = c.area_id and w.id = c.webhook_id left join run_webhooks r on r.area_id = c.area_id and r.run_id = c.run_id and r.webhook_id = c.webhook_id
      left join a2a_call_backs t on t.area_id = c.area_id and t.run_id = c.task_run_id and t.id = c.call_back
    where c.area_id = ${tx.area}
      ${by.webhookId === undefined ? nothing : part`and c.webhook_id = ${by.webhookId}`}
      ${by.runId === undefined ? nothing : part`and (c.run_id = ${by.runId} or c.task_run_id = ${by.runId})`}
      ${by.state === undefined ? nothing : part`and c.state = ${by.state}`}
      ${by.before === undefined ? nothing : part`and (c.created_at, c.id) < (${by.before.at}::timestamptz, ${by.before.id})`}
    order by c.created_at desc, c.id desc limit ${pageSize(by.limit)}`)
}

/** Calls that are over since a while, or that wait for an address which is off since a while, the secrets of before whose day is over, and the addresses of runs that are over since a while. */
export async function deleteOldWebhookCalls(tx: AreaTx, { before, now }: { before: Date; now: Date }): Promise<number> {
  const sql = sqlOf(tx)
  await sql`delete from webhook_secrets where area_id = ${tx.area} and good_until <= ${now}`
  const calls = (await sql`delete from webhook_calls where area_id = ${tx.area} and (ended_at < ${before} or (state = 'waits' and since < ${before})) returning 1 as ok`).length
  // the address of one run can hold the number of a case, and nobody needs it any more
  await sql`
    delete from run_webhooks o using runs r where o.area_id = ${tx.area} and r.area_id = o.area_id and r.id = o.run_id and r.ended_at < ${before}
      and not exists (select 1 from webhook_calls c where c.area_id = o.area_id and c.run_id = o.run_id and c.webhook_id = o.webhook_id)`
  await sql`
    delete from a2a_call_backs o using runs r where o.area_id = ${tx.area} and r.area_id = o.area_id and r.id = o.run_id and r.ended_at < ${before}
      and not exists (select 1 from webhook_calls c where c.area_id = o.area_id and c.task_run_id = o.run_id and c.call_back = o.id)`
  return calls
}
