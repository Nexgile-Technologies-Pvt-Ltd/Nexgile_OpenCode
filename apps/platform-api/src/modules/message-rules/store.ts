/**
 * The rules for messages in the database (CTL-13; migration 0738_message_rules.sql, docs/cloud/message-rules.md), and the record of what they found. What may be
 * done with them is in service.ts. Every function runs in the organisation's transaction.
 */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import {
  MESSAGE_FOUND_KINDS, MESSAGE_PLACES, MESSAGE_RULE_LIMITS as L, type MessageFoundKind, type MessageOutcome, type MessagePlace, type MessageRule, type MessageRuleAction, type MessageRuleHit, type MessageRulesForAll, MessageRuleWhat,
} from '@nexgile/platform-client'
import { holdsWords } from '../../text-search/looked-for.ts'
import { ranSince } from '../rule-sets/older.ts'

const PERSON = (tx: OrgTx, u: SqlFragment) => tx.fragment`coalesce(nullif(trim(${u}.display_name), ''), ${u}.primary_email::text, '')`
const person = (id: string | null, name: string | null): { id: string; name: string } | null => (id ? { id, name: (name ?? '').slice(0, 200) } : null)
const WEEK_DAYS = 7

export interface RuleRow {
  id: string
  name: string
  what: MessageRuleWhat
  then: MessageRuleAction | null
  on: boolean
  setId: string | null
  version: number
}

/** What a rule looks for, as this version knows it. Null: a newer version wrote it, and nothing here could look for it. */
export const whatIn = (stored: unknown): MessageRuleWhat | null => MessageRuleWhat.safeParse(stored).data ?? null

interface ListRow {
  id: string
  name: string
  what: unknown
  then: MessageRuleAction | null
  on: boolean
  setId: string | null
  setName: string | null
  secretEnds: string | null
  version: number
  createdBy: string | null
  createdByName: string | null
  createdAt: Date
  updatedBy: string | null
  updatedByName: string | null
  updatedAt: Date
  hits: number
  calls: number
  failed: number
  tookMs: number
}

/** `now`: the last seven days end with this one. */
const rulesOf = (tx: OrgTx, id: string | null, now: Date) => tx.named('message_rules.list')<ListRow>`
  select r.id::text as id, r.name::text as name, r.what, r.action as "then", r.is_on as "on", r.set_id::text as "setId", s.name::text as "setName", r.secret_ends as "secretEnds", r.version,
    r.created_by::text as "createdBy", ${PERSON(tx, tx.fragment`c`)} as "createdByName", r.created_at as "createdAt",
    r.updated_by::text as "updatedBy", ${PERSON(tx, tx.fragment`e`)} as "updatedByName", r.updated_at as "updatedAt",
    coalesce(d.hits, 0)::int as hits, coalesce(d.calls, 0)::int as calls, coalesce(d.failed, 0)::int as failed, coalesce(d.took_ms, 0)::float8 as "tookMs"
  from org_message_rules r
    left join org_rule_sets s on s.org_id = r.org_id and s.id = r.set_id
    left join users c on c.id = r.created_by
    left join users e on e.id = r.updated_by
    left join (
      select rule_id, sum(hits) as hits, sum(calls) as calls, sum(failed) as failed, sum(took_ms) as took_ms from message_rule_days
      where org_id = ${tx.orgId} and day > (${now}::timestamptz at time zone 'utc')::date - ${WEEK_DAYS}::int group by rule_id) d on d.rule_id = r.id
  where r.org_id = ${tx.orgId} and (${id}::uuid is null or r.id = ${id}::uuid)
  order by r.created_at, r.id limit ${L.rules}`

function ruleJson(r: ListRow): MessageRule | null {
  const what = whatIn(r.what)
  if (!what) return null
  const answered = r.calls - r.failed
  return {
    id: r.id,
    name: r.name,
    what,
    then: r.then,
    on: r.on,
    set: r.setId ? { id: r.setId, name: r.setName ?? '' } : null,
    week: r.hits,
    service: what.kind === 'service' ? { calls: r.calls, failed: r.failed, averageMs: answered > 0 ? Math.round(r.tookMs / answered) : null, secretEnds: r.secretEnds ?? '' } : null,
    version: r.version,
    createdBy: person(r.createdBy, r.createdByName),
    createdAt: r.createdAt.toISOString(),
    updatedBy: person(r.updatedBy, r.updatedByName),
    updatedAt: r.updatedAt.toISOString(),
  }
}

export const listRules = async (tx: OrgTx, now: Date): Promise<MessageRule[]> => (await rulesOf(tx, null, now)).flatMap((row) => ruleJson(row) ?? [])

export async function getRule(tx: OrgTx, id: string, now: Date): Promise<MessageRule | null> {
  const [row] = await rulesOf(tx, id, now)
  return row ? ruleJson(row) : null
}

/** Those that count now, in the order in which they were made: what a runner gets, and what the platform looks for itself. */
export async function rulesInForce(tx: OrgTx): Promise<RuleRow[]> {
  const rows = await tx.named('message_rules.in_force')<Omit<RuleRow, 'what'> & { what: unknown }>`
    select id::text as id, name::text as name, what, action as "then", is_on as "on", set_id::text as "setId", version from org_message_rules where org_id = ${tx.orgId} and is_on order by created_at, id limit ${L.rules}`
  return rows.flatMap((row) => {
    const what = whatIn(row.what)
    return what ? [{ ...row, what }] : []
  })
}

export async function countRules(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('message_rules.count')<{ n: number }>`select count(*)::int as n from org_message_rules where org_id = ${tx.orgId}`
  return row!.n
}

/** How much text all of them look for. */
export async function bytesOfRules(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('message_rules.bytes')<{ n: number }>`select coalesce(sum(octet_length(what::text)), 0)::float8 as n from org_message_rules where org_id = ${tx.orgId}`
  return row!.n
}

/** The row, held until the change is through. */
export async function holdRule(tx: OrgTx, id: string): Promise<(Omit<RuleRow, 'what'> & { what: unknown }) | null> {
  const [row] = await tx.named('message_rules.hold')<Omit<RuleRow, 'what'> & { what: unknown }>`
    select id::text as id, name::text as name, what, action as "then", is_on as "on", set_id::text as "setId", version from org_message_rules where org_id = ${tx.orgId} and id = ${id} for update`
  return row ?? null
}

export interface SealedSecret {
  sealed: Uint8Array
  ends: string
}

export async function insertRule(tx: OrgTx, r: Omit<RuleRow, 'version'>, secret: SealedSecret | null, by: string | null, at: Date): Promise<void> {
  await tx.named('message_rules.insert')`
    insert into org_message_rules (org_id, id, name, what, action, is_on, set_id, secret_encrypted, secret_ends, created_by, created_at, updated_by, updated_at)
    values (${tx.orgId}, ${r.id}, ${r.name}, ${r.what}::jsonb, ${r.then}, ${r.on}, ${r.setId}::uuid, ${secret?.sealed ?? null}, ${secret?.ends ?? null}, ${by}::uuid, ${at}, ${by}::uuid, ${at})`
}

/** `secret`: another one, or none any more; undefined: it stays as it is. */
export async function saveRule(tx: OrgTx, r: Omit<RuleRow, 'version'>, secret: SealedSecret | null | undefined, by: string | null, at: Date): Promise<void> {
  const keeps = secret === undefined
  await tx.named('message_rules.save')`
    update org_message_rules set name = ${r.name}, what = ${r.what}::jsonb, action = ${r.then}, is_on = ${r.on}, set_id = ${r.setId}::uuid,
      secret_encrypted = case when ${keeps} then secret_encrypted else ${secret?.sealed ?? null}::bytea end, secret_ends = case when ${keeps} then secret_ends else ${secret?.ends ?? null}::text end,
      old_secret_encrypted = case when ${keeps} then old_secret_encrypted end, old_secret_until = case when ${keeps} then old_secret_until end,
      version = version + 1, updated_by = ${by}::uuid, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${r.id}`
}

/** The one of before is good until `oldUntil`. */
export async function renewSecret(tx: OrgTx, id: string, secret: SealedSecret, old: Uint8Array, oldUntil: Date, by: string | null, at: Date): Promise<void> {
  await tx.named('message_rules.renew_secret')`
    update org_message_rules set secret_encrypted = ${secret.sealed}, secret_ends = ${secret.ends}, old_secret_encrypted = ${old}, old_secret_until = ${oldUntil}, version = version + 1, updated_by = ${by}::uuid, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export interface ServiceRow extends RuleRow {
  secret: Uint8Array
  oldSecret: Uint8Array | null
  oldUntil: Date | null
}
/** A rule that a service decides, while it counts. */
export async function serviceRule(tx: OrgTx, id: string): Promise<ServiceRow | null> {
  const [row] = await tx.named('message_rules.service')<Omit<ServiceRow, 'what'> & { what: unknown }>`
    select id::text as id, name::text as name, what, action as "then", is_on as "on", set_id::text as "setId", version, secret_encrypted as secret, old_secret_encrypted as "oldSecret", old_secret_until as "oldUntil"
    from org_message_rules where org_id = ${tx.orgId} and id = ${id} and is_on and secret_encrypted is not null`
  const what = whatIn(row?.what)
  return row && what ? { ...row, what } : null
}

/** For whom a runner says it asks; null: nobody in this organisation. */
export async function memberNamed(tx: OrgTx, userId: string): Promise<{ id: string; email: string } | null> {
  const [row] = await tx.named('message_rules.person')<{ id: string; email: string }>`
    select u.id::text as id, u.primary_email::text as email from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and m.user_id = ${userId}`
  return row ?? null
}

export async function deleteRuleRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('message_rules.delete')`delete from org_message_rules where org_id = ${tx.orgId} and id = ${id}`
}

/** The rules that hold only with this set. */
export const deleteRuleRowsOfSet = (tx: OrgTx, setId: string): Promise<Array<{ id: string; name: string }>> =>
  tx.named('message_rules.delete_of_set')<{ id: string; name: string }>`delete from org_message_rules where org_id = ${tx.orgId} and set_id = ${setId} returning id::text as id, name::text as name`

export async function setsByName(tx: OrgTx): Promise<Array<{ id: string; name: string }>> {
  return tx.named('message_rules.sets')<{ id: string; name: string }>`select id::text as id, name::text as name from org_rule_sets where org_id = ${tx.orgId} order by lower(name::text), id limit 200`
}
export async function setIsThere(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('message_rules.set_there')`select 1 from org_rule_sets where org_id = ${tx.orgId} and id = ${id} for key share`
  return rows.length > 0
}

export async function ruleIsThere(tx: OrgTx, id: string): Promise<boolean> {
  const rows = await tx.named('message_rules.there')`select 1 from org_message_rules where org_id = ${tx.orgId} and id = ${id}`
  return rows.length > 0
}

const NOTHING_SET: MessageRulesForAll = { contact: '', exceptions: [], excerpts: false, version: 0 }

export async function readForAll(tx: OrgTx, hold = false): Promise<MessageRulesForAll> {
  const [row] = await tx.named('message_rules.for_all')<{ contact: string; exceptions: unknown; excerpts: boolean; version: number }>`
    select contact, exceptions, excerpts, version from org_message_rules_for_all where org_id = ${tx.orgId} ${hold ? tx.fragment`for update` : tx.fragment``}`
  return row ? { ...row, exceptions: Array.isArray(row.exceptions) ? row.exceptions.filter((one): one is string => typeof one === 'string') : [] } : NOTHING_SET
}

/** False: somebody else was first. */
export async function saveForAll(tx: OrgTx, to: MessageRulesForAll, by: string | null, at: Date): Promise<boolean> {
  const rows = await tx.named('message_rules.save_for_all')`
    insert into org_message_rules_for_all (org_id, contact, exceptions, excerpts, version, updated_by, updated_at) values (${tx.orgId}, ${to.contact}, ${to.exceptions}::jsonb, ${to.excerpts}, 1, ${by}::uuid, ${at})
    on conflict (org_id) do update set contact = excluded.contact, exceptions = excluded.exceptions, excerpts = excluded.excerpts, version = org_message_rules_for_all.version + 1, updated_by = excluded.updated_by, updated_at = excluded.updated_at
    where org_message_rules_for_all.version = ${to.version} returning 1`
  return rows.length > 0
}

/** The workspaces that run and whose machine did not say that it holds these rules, although it had the time to. */
export async function notHeld(tx: OrgTx, at: Date): Promise<{ count: number; first: Array<{ id: string; name: string }> }> {
  const rows = await tx.named('message_rules.not_held')<{ id: string; name: string; n: number }>`
    select w.id::text as id, w.name, count(*) over ()::int as n from workspaces w left join workspace_rules_held h on h.org_id = w.org_id and h.workspace_id = w.id
    where w.org_id = ${tx.orgId} and w.state = 'running' and w.state_changed_at < ${ranSince(at)} and h.messages is not true order by lower(w.name), w.id limit 5`
  return { count: rows[0]?.n ?? 0, first: rows.map(({ id, name }) => ({ id, name: name.slice(0, 200) })) }
}

// ── the record ──────────────────────────────────────────────────────────────

export interface NewHit {
  id: string
  at: Date
  ruleId: string
  ruleName: string
  kind: MessageFoundKind
  count: number
  outcome: MessageOutcome
  place: MessagePlace
  userId: string | null
  workspaceId: string | null
  excerpt: Uint8Array | null
}

/** Writes them down, each once, and counts them for the page. One that somebody was asked about becomes one that they let through. */
export async function insertHits(tx: OrgTx, hits: readonly NewHit[]): Promise<void> {
  // always in the same order, so that two that count for the same rules wait for each other once
  for (const h of hits.toSorted((a, b) => (a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0))) {
    const rows = await tx.named('message_rules.hit')<{ ruleId: string | null; isNew: boolean }>`
      insert into message_rule_hits as was (org_id, id, at, rule_id, rule_name, kind, count, outcome, place, user_id, workspace_id, excerpt_encrypted)
      values (${tx.orgId}, ${h.id}, ${h.at}, (select id from org_message_rules where org_id = ${tx.orgId} and id = ${h.ruleId}), ${h.ruleName}, ${h.kind}, ${h.count}, ${h.outcome}, ${h.place},
        (select id from users where id = ${h.userId}::uuid), (select id from workspaces where org_id = ${tx.orgId} and id = ${h.workspaceId}::uuid), ${h.excerpt})
      on conflict (org_id, id) do update set outcome = excluded.outcome
        where was.outcome = 'hidden_asked' and excluded.outcome = 'let_through' and (was.workspace_id = excluded.workspace_id or (was.workspace_id is null and excluded.workspace_id is null and was.user_id = excluded.user_id))
      returning rule_id::text as "ruleId", xmax = 0 as "isNew"`
    if (rows[0]?.isNew && rows[0].ruleId) await count(tx, h.ruleId, h.at, { hits: 1 })
  }
}

async function count(tx: OrgTx, ruleId: string, at: Date, { hits = 0, calls = 0, failed = 0, tookMs = 0 }: { hits?: number; calls?: number; failed?: number; tookMs?: number }): Promise<void> {
  await tx.named('message_rules.day')`
    insert into message_rule_days as d (org_id, rule_id, day, hits, calls, failed, took_ms)
    select ${tx.orgId}, r.id, (${at}::timestamptz at time zone 'utc')::date, ${hits}, ${calls}, ${failed}, ${Math.round(tookMs)} from org_message_rules r where r.org_id = ${tx.orgId} and r.id = ${ruleId}
    on conflict (org_id, rule_id, day) do update set hits = d.hits + excluded.hits, calls = d.calls + excluded.calls, failed = d.failed + excluded.failed, took_ms = d.took_ms + excluded.took_ms`
}
/** One text that a service was asked about. `tookMs` null: it did not answer. */
export const countCall = (tx: OrgTx, ruleId: string, at: Date, tookMs: number | null): Promise<void> => count(tx, ruleId, at, tookMs === null ? { calls: 1, failed: 1 } : { calls: 1, tookMs })

interface HitRow {
  id: string
  at: Date
  ruleId: string | null
  ruleName: string
  kind: string
  count: number
  outcome: MessageOutcome
  place: string
  userId: string | null
  userName: string | null
  workspaceId: string | null
  workspaceName: string | null
  excerpt: Uint8Array | null
}
/** The page says "10,000 or more" there: an exact number would take longer than the page itself. */
export const MOST_COUNTED = 10_000
const PLACE = /^(\d{1,15})_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/

export interface HitsAsked {
  ruleId?: string | undefined
  q?: string | undefined
  since: Date
  cursor?: string | undefined
  limit: number
}
/** Null: that is no cursor of this list. */
export async function listHits(tx: OrgTx, { ruleId, q, since, cursor, limit }: HitsAsked, open: (sealed: Uint8Array, id: string) => Promise<string>): Promise<{ items: MessageRuleHit[]; nextCursor: string | null; total: number } | null> {
  const place = cursor === undefined ? null : PLACE.exec(cursor)
  if (cursor !== undefined && !place) return null
  const from = tx.fragment`
    from message_rule_hits h left join org_message_rules r on r.org_id = h.org_id and r.id = h.rule_id left join users u on u.id = h.user_id left join workspaces w on w.org_id = h.org_id and w.id = h.workspace_id
    where h.org_id = ${tx.orgId} and h.at >= ${since} and (${ruleId ?? null}::uuid is null or h.rule_id = ${ruleId ?? null}::uuid)
      and ${holdsWords(tx, tx.fragment`concat_ws(' ', coalesce(r.name::text, h.rule_name), ${PERSON(tx, tx.fragment`u`)}, w.name)`, q)}`
  const rows = await tx.named('message_rules.hits')<HitRow>`
    select h.id::text as id, h.at, h.rule_id::text as "ruleId", coalesce(r.name::text, h.rule_name) as "ruleName", h.kind, h.count, h.outcome, h.place, h.user_id::text as "userId", ${PERSON(tx, tx.fragment`u`)} as "userName",
      h.workspace_id::text as "workspaceId", w.name as "workspaceName", h.excerpt_encrypted as excerpt
    ${from} and (${place ? new Date(Number(place[1])) : null}::timestamptz is null or (date_trunc('milliseconds', h.at), h.id) < (${place ? new Date(Number(place[1])) : null}::timestamptz, ${place?.[2] ?? null}::uuid))
    order by date_trunc('milliseconds', h.at) desc, h.id desc limit ${limit + 1}`
  const [all] = await tx.named('message_rules.hits_count')<{ n: number }>`select count(*)::int as n from (select 1 ${from} limit ${MOST_COUNTED}) as found`
  const items: MessageRuleHit[] = []
  for (const row of rows.slice(0, limit)) {
    items.push({
      id: row.id,
      at: row.at.toISOString(),
      rule: { id: row.ruleId, name: row.ruleName },
      kind: MESSAGE_FOUND_KINDS.find((one) => one === row.kind) ?? 'own',
      count: row.count,
      outcome: row.outcome,
      place: MESSAGE_PLACES.find((one) => one === row.place) ?? 'other',
      person: person(row.userId, row.userName),
      workspace: row.workspaceId ? { id: row.workspaceId, name: (row.workspaceName ?? '').slice(0, 200) } : null,
      excerpt: row.excerpt ? await open(row.excerpt, row.id) : null,
    })
  }
  const last = items.at(-1)
  return { items, nextCursor: rows.length > limit && last ? `${Date.parse(last.at)}_${last.id}` : null, total: all!.n }
}

/** Deletes what is older than the record is kept, and excerpts before that, over all organisations (jobs.ts). Answers how many rows it touched. */
export async function sweepHits(tx: Tx, now: number, batch: number): Promise<number> {
  const day = 86_400_000
  const old = await tx.named('message_rules.sweep')`
    delete from message_rule_hits where (org_id, id) in (select org_id, id from message_rule_hits where at < ${new Date(now - L.hitDays * day)} order by at limit ${batch}) returning 1`
  const words = await tx.named('message_rules.sweep_excerpts')`
    update message_rule_hits set excerpt_encrypted = null where (org_id, id) in (
      select org_id, id from message_rule_hits where excerpt_encrypted is not null and at < ${new Date(now - L.excerptDays * day)} order by at limit ${batch}) returning 1`
  const days = await tx.named('message_rules.sweep_days')`
    delete from message_rule_days where (org_id, rule_id, day) in (select org_id, rule_id, day from message_rule_days where day < ${new Date(now - L.hitDays * day)}::date limit ${batch}) returning 1`
  return Math.max(old.length, words.length, days.length)
}
