/**
 * The test Runtime of ours (STU-10; migration 0368_studio_test_runtime.sql): an ordinary Runtime that is paired with an organisation of ours,
 * and in which every organisation may try its drafts. It has an area for tests with made-up business systems, so somebody without a Runtime
 * sees a draft at work on the first day.
 *
 * An order and what comes of it stay in the organisation of the person: encrypted with its key, and with a row there that stands for our
 * Runtime (`standIn` in store.ts). Only here, and only for the Runtime that an operator has marked, a request reaches orders of other
 * organisations. The mark, the key and the order are looked at in one statement each time.
 */
import type { Db, Tx } from '@nexgile/db'
import type { StudioLinkAsk } from '@nexgile/agent-spec/studio-link'
import { STUDIO_TEST_RUNTIME_LIMITS as L } from '@nexgile/platform-client'
import type { AuditSink } from '../../audit/sink.ts'
import { textArray } from '../../modules/oauth/clients.ts'
import { LEASE_MS, STUDIO_ORDERS_CHANNEL, TRIES } from './orders.ts'

/** The Runtime that sends the request, when it is ours. */
export interface Ours {
  runtimeId: string
  publicKey: string
}

/** An order of another organisation that our Runtime works on. */
export interface LentOrder {
  id: string
  orgId: string
  /** The row there that stands for our Runtime. */
  runtimeId: string
  /** Somebody said something to the try that the Runtime has not heard. */
  hasNews: boolean
}

/** Holds as long as the operator's mark and the key do. `r` is the row that stands for our Runtime in the other organisation. */
const lentBy = (tx: Tx, { runtimeId, publicKey }: Ours) => tx.fragment`
  studio_runtimes r join organizations g on g.id = r.org_id and g.deleted_at is null and g.suspended_at is null and g.key_locked_at is null
  join studio_runtimes ours on ours.id = r.stands_for and ours.id = ${runtimeId} and ours.is_ours and ours.public_key = ${publicKey}`

/** Those of these orders that belong to other organisations and that somebody still waits for. */
export function lentOrders(db: Db, me: Ours, ids: readonly string[], heard: StudioLinkAsk['heard'] = []): Promise<LentOrder[]> {
  if (ids.length === 0) return Promise.resolve([])
  const last = new Map(heard.map(({ order, number }) => [order, number]))
  return db.system(
    'studio.runtimes',
    (tx) => tx.named('studio.ours.lent')<LentOrder>`
      select o.id, o.org_id as "orgId", o.runtime_id as "runtimeId", exists (select 1 from studio_try_said s where s.org_id = o.org_id and s.try_id = o.id and s.number > b.heard) as "hasNews"
      from unnest(${textArray(ids)}::uuid[], ${textArray(ids.map((id) => String(last.get(id) ?? 0)))}::int[]) as b (id, heard)
      join studio_runtime_orders o on o.id = b.id and o.state = 'taken' join ${lentBy(tx, me)} on r.org_id = o.org_id and r.id = o.runtime_id`,
    { name: 'studio.ours.lent' },
  )
}

/** Where one order of another organisation is, also when nobody waits for it any more. Null: it is not for our Runtime. */
export async function homeOf(db: Db, me: Ours, orderId: string): Promise<Pick<LentOrder, 'orgId' | 'runtimeId'> | null> {
  const [row] = await db.system(
    'studio.runtimes',
    (tx) => tx.named('studio.ours.home')<Pick<LentOrder, 'orgId' | 'runtimeId'>>`
      select o.org_id as "orgId", o.runtime_id as "runtimeId" from studio_runtime_orders o join ${lentBy(tx, me)} on r.org_id = o.org_id and r.id = o.runtime_id where o.id = ${orderId}`,
    { name: 'studio.ours.home' },
  )
  return row ?? null
}

/** It works on them, so nobody else gets them. */
export async function keepLent(db: Db, me: Ours, ids: readonly string[], at: Date): Promise<void> {
  if (ids.length === 0) return
  await db.system(
    'studio.runtimes',
    (tx) => tx.named('studio.ours.keep')`
      update studio_runtime_orders o set taken_until = ${new Date(at.getTime() + LEASE_MS)}
      from ${lentBy(tx, me)} where r.org_id = o.org_id and r.id = o.runtime_id and o.id = any(${textArray(ids)}::uuid[]) and o.state = 'taken'`,
    { name: 'studio.ours.keep' },
  )
}

/** The next orders of other organisations, the oldest first. They are still encrypted. */
export function takeLent(db: Db, me: Ours, ask: Pick<StudioLinkAsk, 'link' | 'busy'>, kinds: readonly string[], most: number, at: Date): Promise<Array<{ id: string; orgId: string; order: Uint8Array }>> {
  return db.system(
    'studio.runtimes',
    async (tx) => {
      const rows = await tx.named('studio.ours.take')<{ id: string; orgId: string; order: Uint8Array }>`
        with next as materialized (
          select o.org_id, o.id from studio_runtime_orders o join ${lentBy(tx, me)} on r.org_id = o.org_id and r.id = o.runtime_id
          where o.kind = any(${textArray(kinds)}::text[]) and o.link <= ${ask.link} and o.tries < ${TRIES} and o.id <> all(${textArray(ask.busy)}::uuid[])
            and ((o.state = 'waiting' and o.expires_at > ${at}) or (o.state = 'taken' and o.taken_until < ${at}))
          order by o.created_at, o.id limit ${most} for update of o skip locked)
        update studio_runtime_orders o set state = 'taken', tries = o.tries + 1, taken_until = ${new Date(at.getTime() + LEASE_MS)}, taken_at = coalesce(o.taken_at, ${at})
        from next where o.org_id = next.org_id and o.id = next.id returning o.id, o.org_id as "orgId", o.order_encrypted as "order"`
      return rows.sort((a, b) => (a.id < b.id ? -1 : 1))
    },
    { name: 'studio.ours.take' },
  )
}

/** Another program took the place of our Runtime: it knows nothing of what the one before worked on. */
export async function failLent(tx: Tx, runtimeId: string, at: Date): Promise<void> {
  await tx.named('studio.ours.lost')`
    with gone as (
      update studio_runtime_orders o set state = 'failed', failed = 'lost', taken_until = null, ended_at = ${at}
      from studio_runtimes r where r.stands_for = ${runtimeId} and o.org_id = r.org_id and o.runtime_id = r.id and o.state in ('waiting', 'taken') returning o.id)
    select pg_notify(${STUDIO_ORDERS_CHANNEL}, id::text) from gone`
}

/** Looked after with the other orders (jobs.ts): a try in our Runtime ends after an hour, and none waits for a Runtime that is not lent any more. */
export async function endLent(tx: Tx, at: Date): Promise<number> {
  const ended = await tx.named('studio.ours.end')`
    with over as (
      update studio_runtime_orders o set state = case when ours.id is null then 'failed' else 'stopped' end, failed = case when ours.id is null then 'key_taken_back' end, taken_until = null, ended_at = ${at}
      from studio_runtimes r left join studio_runtimes ours on ours.id = r.stands_for and ours.is_ours and ours.public_key is not null
      where r.stands_for is not null and o.org_id = r.org_id and o.runtime_id = r.id and o.state in ('waiting', 'taken') and (ours.id is null or o.created_at < ${new Date(at.getTime() - L.minutes * 60_000)}) returning o.id)
    select pg_notify(${STUDIO_ORDERS_CHANNEL}, id::text) from over`
  return ended.length
}

export class TestRuntimeError extends Error {
  override readonly name = 'TestRuntimeError'
}

export interface MarkedRuntime {
  id: string
  name: string
  organization: string
  isOurs: boolean
  isPaired: boolean
  lastSeenAt: Date | null
}

/** The one that is marked, and the Runtimes of this organisation, by its slug. */
export function markedRuntimes(db: Db, organization: string | null): Promise<MarkedRuntime[]> {
  return db.system(
    'studio.runtimes',
    async (tx) => [
      ...(await tx.named('studio.ours.which')<MarkedRuntime>`
        select r.id, r.name, g.slug as organization, r.is_ours as "isOurs", r.public_key is not null as "isPaired", r.last_seen_at as "lastSeenAt"
        from studio_runtimes r join organizations g on g.id = r.org_id where r.stands_for is null and (r.is_ours or g.slug = ${organization}) order by not r.is_ours, r.name, r.id`),
    ],
    { name: 'studio.ours.which' },
  )
}

/** `bun run admin studio test-runtime`: every organisation may try its drafts in this Runtime, or, with null, in none of ours. False: it was so already. */
export async function setTestRuntime(db: Db, runtimeId: string | null, o: { audit: AuditSink; operator: string; reason: string }): Promise<{ isChanged: boolean; name: string | null; organization: string | null }> {
  return db.system(
    'studio.runtimes',
    async (tx) => {
      const [before] = await tx.named('studio.ours.before')<{ id: string }>`select id from studio_runtimes where is_ours for update`
      const [next] = runtimeId === null ? [] : await tx.named('studio.ours.next')<{ id: string; name: string; organization: string; isTest: boolean }>`
        select r.id, r.name, g.slug as organization, jsonb_path_exists(r.said, '$.areas[*] ? (@.isTest == true)') and not jsonb_path_exists(r.said, '$.areas[*] ? (@.isTest == false)') as "isTest"
        from studio_runtimes r join organizations g on g.id = r.org_id where r.id = ${runtimeId} and r.public_key is not null and g.deleted_at is null and g.suspended_at is null and g.key_locked_at is null for update of r`
      if (runtimeId !== null && !next) throw new TestRuntimeError('no Runtime with this id is paired')
      if (next && !next.isTest) throw new TestRuntimeError('this Runtime has an area for real work, or it has not said yet that all of its areas are for tests')
      const answer = { name: next?.name ?? null, organization: next?.organization ?? null }
      if ((before?.id ?? null) === runtimeId) return { isChanged: false, ...answer }
      await tx.named('studio.ours.unmark')`update studio_runtimes set is_ours = false where is_ours`
      if (next) await tx.named('studio.ours.mark')`update studio_runtimes set is_ours = true where id = ${next.id}`
      await o.audit.record(
        { action: 'admin.studio_test_runtime_changed', orgId: null, actor: { type: 'operator', id: o.operator }, target: { type: 'studio_runtime', id: (next?.id ?? before?.id)! }, outcome: 'success', details: { lent: next !== undefined, before: before?.id ?? null, reason: o.reason.slice(0, 200) } },
        tx,
      )
      return { isChanged: true, ...answer }
    },
    { name: 'studio.ours.set' },
  )
}
