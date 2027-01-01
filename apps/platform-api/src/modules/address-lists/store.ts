/**
 * CTL-4 (#2384): what the page of the allowed addresses reads and saves, and the way back of an Owner (docs/cloud/allowed-addresses.md). Who is let in
 * with each request is decided in address-lists.ts.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import {
  ADDRESS_LIST_LIMITS, type Address, type AddressList, type AddressListConflict, type AddressListMode, type AddressRefusal, AddressSet, CALLER_GROUPS, type CallerGroup, isOwner, type OrgRole, type Range, readRange,
  type AppLanguageCode, type SetAddressListBody, writeAddress,
} from '@nexgile/platform-client'
import type { z } from 'zod'
import type { AuditSink } from '../../audit/sink.ts'
import { ApiError } from '../../http/errors.ts'
import { knownLanguage, type StoredLanguages } from '../../languages/index.ts'
import { sha256 } from '../identity/tokens.ts'
import { isClosed } from '../installation/gate.ts'
import { ADDRESS_LISTS_CHANNEL } from './address-lists.ts'

/** Who changes the list, or comes back, for the audit log. */
export interface Actor {
  userId: string
  requestId: string
  ip: string
  userAgent: string | null
}
/** Whoever comes back does it in the browser in which they are signed in. */
export interface SignedInActor extends Actor {
  sessionId: string
}

interface ListRow {
  mode: AddressListMode
  anywhere: CallerGroup[]
  ask: string
  version: number
  since: Date | null
  changed_at: Date
  changed_by: string | null
  changed_name: string | null
  entries: AddressList['entries']
}

/** In the order of `CALLER_GROUPS`, however they were stored. */
const inOrder = (groups: readonly CallerGroup[]): CallerGroup[] => CALLER_GROUPS.filter((group) => groups.includes(group))
const iso = (at: Date): string => new Date(at).toISOString()

/** `you`: from where the question came. */
export async function readList(tx: OrgTx, you: Address | null): Promise<AddressList> {
  const [row] = await tx.named('address_lists.page')<ListRow>`
    select l.mode, l.anywhere, l.ask, l.version, l.since, l.changed_at, l.changed_by, u.display_name as changed_name,
      coalesce((select jsonb_agg(jsonb_build_object('range', r.range::text, 'name', r.name, 'for', r.groups) order by lower(r.name), r.range) from org_address_ranges r where r.org_id = l.org_id), '[]') as entries
    from org_address_lists l left join users u on u.id = l.changed_by where l.org_id = ${tx.orgId}`
  const at = you && writeAddress(you)
  if (!row) return { version: 0, mode: 'off', entries: [], anywhere: [], ask: '', since: null, changed: null, you: at }
  return {
    version: row.version,
    mode: row.mode,
    entries: row.entries.map((one) => ({ ...one, for: inOrder(one.for) })),
    anywhere: inOrder(row.anywhere),
    ask: row.ask,
    since: row.since && iso(row.since),
    changed: { at: iso(row.changed_at), by: row.changed_by === null ? null : { id: row.changed_by, name: row.changed_name ?? '' } },
    you: at,
  }
}

const tellAll = (tx: Tx, orgId: string) => tx.named('address_lists.tell')`select pg_notify(${ADDRESS_LISTS_CHANNEL}, ${orgId})`

const conflict = (reason: AddressListConflict, message: string, details: Record<string, unknown> = {}): ApiError => new ApiError('conflict', message, { details: { reason, ...details } })

export async function saveList(tx: OrgTx, audit: AuditSink, now: Date, actor: Actor, you: Address | null, body: z.output<typeof SetAddressListBody>): Promise<AddressList> {
  const entries = body.entries.map((one) => ({ ...one, range: readRange(one.range) as Range }))
  const twice = entries.findIndex((one, i) => entries.findIndex((other) => other.range.text === one.range.text) !== i)
  if (twice >= 0) throw new ApiError('validation_failed', undefined, { details: [{ path: `body.entries.${twice}.range`, message: `${entries[twice]!.range.text} is in the list already.` }] })
  if (body.mode === 'on') {
    const without = CALLER_GROUPS.filter((group) => !body.anywhere.includes(group) && !entries.some((one) => one.for.includes(group)))
    if (without.length > 0) throw conflict('group_without_range', 'The list would refuse all of a group. Give each group an address, or say that it may come from anywhere.', { groups: without })
    const forPeople = new AddressSet(entries.filter((one) => one.for.includes('people')).map((one) => one.range))
    if (!body.anywhere.includes('people') && !(you && forPeople.has(you))) {
      throw conflict('locks_you_out', 'The list would lock you out: the address from which you are here now is not in it.', { address: you && writeAddress(you) })
    }
  }

  // whoever saves second waits here for the first, and then finds another version than the one they changed
  const [before] = await tx.named('address_lists.before')<{ version: number; mode: AddressListMode }>`select version, mode from org_address_lists where org_id = ${tx.orgId} for update`
  const old = await tx.named('address_lists.old_ranges')<{ range: string }>`select range::text as range from org_address_ranges where org_id = ${tx.orgId}`
  const since = body.mode === 'off' ? null : now
  const saved = await tx.named('address_lists.save')<{ version: number }>`
    insert into org_address_lists as l (org_id, mode, anywhere, ask, version, since, changed_by, changed_at)
    values (${tx.orgId}, ${body.mode}, ${body.anywhere}, ${body.ask}, 1, ${since}, ${actor.userId}, ${now})
    on conflict (org_id) do update set mode = excluded.mode, anywhere = excluded.anywhere, ask = excluded.ask, version = l.version + 1,
      since = case when l.mode = excluded.mode then l.since else excluded.since end, changed_by = excluded.changed_by, changed_at = excluded.changed_at
    where l.version = ${body.version}
    returning version`
  if (saved.length === 0 || (body.version > 0 && !before)) throw conflict('changed_meanwhile', 'Somebody else changed the list in the meantime. Look at it again before you save.')
  await tx.named('address_lists.clear')`delete from org_address_ranges where org_id = ${tx.orgId}`
  await tx.named('address_lists.fill')`
    insert into org_address_ranges (org_id, range, name, groups)
    select ${tx.orgId}, (one ->> 'range')::cidr, one ->> 'name', array(select jsonb_array_elements_text(one -> 'for'))
    from jsonb_array_elements(${JSON.stringify(entries.map(({ range, name, for: groups }) => ({ range: range.text, name, for: groups })))}::text::jsonb) one`

  const [had, has] = [new Set(old.map((one) => one.range)), new Set(entries.map((one) => one.range.text))]
  await audit.record(
    {
      action: 'address_list.updated',
      orgId: tx.orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'organization', id: tx.orgId },
      outcome: 'success',
      details: {
        mode: body.mode,
        mode_before: before?.mode ?? 'off',
        ranges: entries.length,
        anywhere: inOrder(body.anywhere),
        added: [...has].filter((one) => !had.has(one)).slice(0, 50),
        removed: [...had].filter((one) => !has.has(one)).slice(0, 50),
      },
      requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent,
    },
    tx,
  )
  // each copy of the platform hears of it with the commit
  await tellAll(tx, tx.orgId)
  return readList(tx, you)
}

interface RefusalRow {
  id: string
  refused: boolean
  caller: CallerGroup
  user_id: string | null
  name: string | null
  token: string | null
  address: string | null
  user_agent: string | null
  times: number
  first_at: Date
  last_at: Date
  total: number
}

const CURSOR = /^(\d{1,15})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

export async function readRefusals(tx: OrgTx, now: Date, { days, q, cursor, limit }: { days: number; q?: string | undefined; cursor?: string | undefined; limit: number }): Promise<{ items: AddressRefusal[]; nextCursor: string | null; total: number }> {
  const after = cursor === undefined ? null : CURSOR.exec(cursor)
  if (cursor !== undefined && !after) throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
  const like = q ? `%${q.replace(/[\\%_]/g, '\\$&')}%` : null
  const rows = await tx.named('address_lists.refusals')<RefusalRow>`
    with found as (
      select r.id, r.refused, r.caller, r.user_id, u.display_name as name, coalesce(r.app, t.name) as token, host(r.address) as address, r.user_agent, r.times, r.first_at, r.last_at
      from org_address_refusals r left join users u on u.id = r.user_id left join api_tokens t on t.org_id = r.org_id and t.id = r.who
      where r.org_id = ${tx.orgId} and r.last_at > ${new Date(now.getTime() - days * 86_400_000)})
    , asked as (select * from found where ${like}::text is null or name ilike ${like} or token ilike ${like} or address ilike ${like} or user_agent ilike ${like})
    select asked.*, (select count(*)::int from asked) as total from asked
    where ${after ? new Date(Number(after[1])) : null}::timestamptz is null or (last_at, id) < (${after ? new Date(Number(after[1])) : null}::timestamptz, ${after?.[2] ?? null}::uuid)
    order by last_at desc, id desc limit ${limit + 1}`
  const items = rows.slice(0, limit)
  const last = rows.length > limit ? items.at(-1) : undefined
  return {
    items: items.map((r) => ({
      id: r.id, refused: r.refused, group: r.caller, person: r.user_id === null ? null : { id: r.user_id, name: r.name ?? '' }, token: r.token, address: r.address, userAgent: r.user_agent, times: r.times,
      firstAt: iso(r.first_at), lastAt: iso(r.last_at),
    })),
    nextCursor: last ? `${new Date(last.last_at).getTime()}.${last.id}` : null,
    total: rows[0]?.total ?? 0,
  }
}

export const hashOfToken = (token: string): Uint8Array => Buffer.from(sha256(token))

/** A link that was sent less than so long ago is not sent again: pressed twice, it is one email. */
const SAME_LINK_MS = 60_000

/**
 * A new way back for this Owner; those before it are over. `sent`: one went out a moment ago, and counts. Who is no Owner is told so, and who is
 * not in the organisation hears that there is none.
 */
export async function beginWayBack(tx: OrgTx, audit: AuditSink, now: Date, actor: Actor, hash: Uint8Array): Promise<{ id: string; to: string; organisation: string; isPersonal: boolean; languages: StoredLanguages; standard: AppLanguageCode | null; expiresAt: Date; isSent: boolean }> {
  // the row of the membership is held: the same request a second time waits for the first
  const [me] = await tx.named('address_lists.owner')<{ role: OrgRole; email: string | null; name: string; personal: boolean; suspended: boolean; standard: string | null } & StoredLanguages>`
    select m.role, u.primary_email::text as email, u.language, u.browser_language, o.settings->>'language' as standard, o.name, o.personal, o.suspended_at is not null as suspended from memberships m join users u on u.id = m.user_id join organizations o on o.id = m.org_id
    where m.org_id = ${tx.orgId} and m.user_id = ${actor.userId} and (m.ends_at is null or m.ends_at > now()) and o.deleted_at is null for update of m`
  if (!me) throw new ApiError('not_found')
  if (me.suspended) throw new ApiError('org_suspended')
  if (!isOwner(me.role)) throw new ApiError('forbidden', 'Only an owner of the organisation has a way back by email. Ask one of them.')
  if (!me.email) throw new ApiError('conflict', 'Your account has no email address to which the link could go.', { details: { reason: 'no_email' } })
  if (isClosed('mail')) throw new ApiError('conflict', 'This installation sends no email, so there is no way back by email. Ask another owner to add your address to the list.', { details: { reason: 'no_email' } })
  const [sent] = await tx.named('address_lists.way_sent')<{ id: string; expires_at: Date }>`
    select id, expires_at from org_address_ways_back
    where org_id = ${tx.orgId} and user_id = ${actor.userId} and used_at is null and sent_at > ${new Date(now.getTime() - SAME_LINK_MS)} and expires_at > ${now}`
  const of = { to: me.email, organisation: me.name, isPersonal: me.personal, languages: { language: me.language, browser_language: me.browser_language }, standard: knownLanguage(me.standard) }
  if (sent) return { ...of, id: sent.id, expiresAt: new Date(sent.expires_at), isSent: true }
  await tx.named('address_lists.way_over')`delete from org_address_ways_back where org_id = ${tx.orgId} and user_id = ${actor.userId} and used_at is null`
  const id = Bun.randomUUIDv7()
  const expiresAt = new Date(now.getTime() + ADDRESS_LIST_LIMITS.wayBackMinutes * 60_000)
  await tx.named('address_lists.way_add')`
    insert into org_address_ways_back (org_id, id, user_id, token_hash, sent_at, expires_at) values (${tx.orgId}, ${id}, ${actor.userId}, ${hash}, ${now}, ${expiresAt})`
  await audit.record({ ...wayBack(tx, id, actor), action: 'address_list.way_back_sent', details: {} }, tx)
  return { ...of, id, expiresAt, isSent: false }
}

/** The email did not go out: its link is good for nothing. */
export async function dropWayBack(tx: OrgTx, id: string): Promise<void> {
  await tx.named('address_lists.way_drop')`delete from org_address_ways_back where org_id = ${tx.orgId} and id = ${id} and used_at is null`
}

/** Whose link this is, before the organisation is known. */
export async function findWayBack(tx: Tx, hash: Uint8Array, userId: string): Promise<{ orgId: string; id: string } | null> {
  const [row] = await tx.named('address_lists.way_find')<{ orgId: string; id: string }>`select org_id as "orgId", id from org_address_ways_back where token_hash = ${hash} and user_id = ${userId}`
  return row ?? null
}

/** Lets the session in from anywhere for an hour; once, and only an Owner. */
export async function useWayBack(tx: OrgTx, audit: AuditSink, now: Date, actor: SignedInActor, id: string): Promise<{ org: { id: string; slug: string; name: string }; until: Date }> {
  const [org] = await tx.named('address_lists.way_org')<{ id: string; slug: string; name: string; role: OrgRole }>`
    select o.id, o.slug, o.name, m.role from memberships m join organizations o on o.id = m.org_id
    where m.org_id = ${tx.orgId} and m.user_id = ${actor.userId} and (m.ends_at is null or m.ends_at > now()) and o.deleted_at is null`
  if (!org || !isOwner(org.role)) throw new ApiError('not_found')
  const until = new Date(now.getTime() + ADDRESS_LIST_LIMITS.letInMinutes * 60_000)
  const used = await tx.named('address_lists.way_use')`
    update org_address_ways_back set used_at = ${now}, session_id = ${actor.sessionId}, let_in_until = ${until} where org_id = ${tx.orgId} and id = ${id} and used_at is null and expires_at > ${now} returning id`
  if (used.length === 0) throw wayBackIsOver()
  await audit.record({ ...wayBack(tx, id, actor), action: 'address_list.way_back_used', details: { until: until.toISOString() } }, tx)
  await tellAll(tx, tx.orgId)
  return { org: { id: org.id, slug: org.slug, name: org.name }, until }
}

export const wayBackIsOver = (): ApiError => new ApiError('conflict', 'This link was used already, or its time is over. Ask for a new one.', { details: { reason: 'way_back_over' } })

const wayBack = (tx: OrgTx, id: string, actor: Actor) =>
  ({ orgId: tx.orgId, actor: { type: 'user', id: actor.userId }, target: { type: 'address_way_back', id }, outcome: 'success', requestId: actor.requestId, ip: actor.ip, userAgent: actor.userAgent }) as const

/** Who came back and signed in again meanwhile stays let in, with the session that took the place of the first (identity/store.ts). */
export async function wayBackGoesOn(tx: Tx, before: string, after: string, now: Date): Promise<void> {
  for (const { org_id } of await tx.named('address_lists.way_goes_on')<{ org_id: string }>`update org_address_ways_back set session_id = ${after} where session_id = ${before} and let_in_until > ${now} returning org_id`) await tellAll(tx, org_id)
}

/** One pass of the daily `address_lists.sweep`: who was refused a month ago, and ways back that are over for a day (the audit log keeps them). */
export async function sweepAddressLists(tx: Tx, now: Date, batch: number): Promise<number> {
  const old = await tx.named('address_lists.refusals_sweep')`
    delete from org_address_refusals where (org_id, id) in (select org_id, id from org_address_refusals where last_at < ${new Date(now.getTime() - ADDRESS_LIST_LIMITS.refusalDays * 86_400_000)} limit ${batch}) returning id`
  const over = await tx.named('address_lists.ways_sweep')`
    delete from org_address_ways_back where (org_id, id) in (select org_id, id from org_address_ways_back where coalesce(let_in_until, expires_at) < ${new Date(now.getTime() - 86_400_000)} limit ${batch}) returning id`
  return Math.max(old.length, over.length)
}
