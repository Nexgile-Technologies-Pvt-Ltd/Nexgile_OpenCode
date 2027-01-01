/** Programs with a model of their own that ask before and after (GRD-6): the maps of their talks, their calls without any text, and the sums of each day. */
import { type Encrypted, type TakeOptions } from './encrypted.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'

/** What the access key of such a program may do. */
export interface GuardGrant {
  /** The named policies that it may ask with. Null: each one of the area. */
  policies: string[] | null
  /** So many calls in a minute. Null: as many as the Runtime lets everybody. */
  perMinute: number | null
}

export interface GuardMapRow extends Encrypted {
  id: string
  until: Date
}
const bytes = <T extends Encrypted>(row: T | null): T | null => row && { ...row, ciphertext: new Uint8Array(row.ciphertext) }

/** A map whose time is not over, and only for the one who began it. */
export async function getGuardMap(tx: AreaTx, { id, by, at }: { id: string; by: string; at: Date }): Promise<GuardMapRow | null> {
  return bytes(one(await sqlOf(tx)<GuardMapRow>`
    select id, ciphertext, key_id as "keyId", until from guard_maps where area_id = ${tx.area} and id = ${id} and by_whom = ${by} and until > ${at}`))
}

/** By the name that the program has for the talk. `digests`: one for each key of the installation. */
export async function getGuardMapOfTalk(tx: AreaTx, { by, digests, at }: { by: string; digests: readonly string[]; at: Date }): Promise<GuardMapRow | null> {
  return bytes(one(await sqlOf(tx)<GuardMapRow>`
    select id, ciphertext, key_id as "keyId", until from guard_maps
    where area_id = ${tx.area} and by_whom = ${by} and talk in (select jsonb_array_elements_text(${JSON.stringify(digests)}::text::jsonb)) and until > ${at}
    order by made_at desc limit 1`))
}

/** The map as it is now, for a change of it in this transaction. Null: its time ended and it was deleted. */
export async function holdGuardMap(tx: AreaTx, id: string): Promise<GuardMapRow | null> {
  return bytes(one(await sqlOf(tx)<GuardMapRow>`select id, ciphertext, key_id as "keyId", until from guard_maps where area_id = ${tx.area} and id = ${id} for no key update`))
}

/** Begins a map, or gives the one that somebody else has begun for the same talk at the same moment. Held until the end of the transaction. */
export async function startGuardMap(tx: AreaTx, map: GuardMapRow & { by: string; talk: string | null; at: Date }): Promise<GuardMapRow> {
  const sql = sqlOf(tx)
  // the talk has one whose time is over, and nobody has deleted it yet: its signs mean nothing any more
  if (map.talk !== null) await sql`delete from guard_maps where area_id = ${tx.area} and by_whom = ${map.by} and talk = ${map.talk} and until <= ${map.at}`
  return bytes(one(await sql<GuardMapRow>`
    insert into guard_maps as m (area_id, id, by_whom, talk, ciphertext, key_id, made_at, until)
    values (${tx.area}, ${map.id}, ${map.by}, ${map.talk}, ${map.ciphertext}, ${map.keyId}, ${map.at}, ${map.until})
    on conflict (area_id, by_whom, talk) where talk is not null do update set until = greatest(m.until, excluded.until)
    returning id, ciphertext, key_id as "keyId", until`))!
}

/** Without the bytes only its time is another one. */
export async function putGuardMap(tx: AreaTx, { id, until, ciphertext, keyId }: { id: string; until: Date } & Partial<Encrypted>): Promise<void> {
  const part = partOf(tx)
  await sqlOf(tx)`
    update guard_maps set until = greatest(until, ${until}) ${ciphertext === undefined ? part`` : part`, ciphertext = ${ciphertext}, key_id = ${keyId!}`}
    where area_id = ${tx.area} and id = ${id}`
}

/** Deletes maps whose time is over. Returns how many. */
export async function endGuardMaps(tx: AreaTx, at: Date, limit = 1_000): Promise<number> {
  return (await sqlOf(tx)`
    delete from guard_maps where area_id = ${tx.area} and id = any(array(select id from guard_maps where area_id = ${tx.area} and until <= ${at} order by until limit ${limit} for update skip locked)) returning id`).length
}

export async function takeGuardMaps(tx: AreaTx, { keys, after, limit }: TakeOptions & { after: string | null }): Promise<Array<Encrypted & { id: string }>> {
  return all(await sqlOf(tx)<Encrypted & { id: string }>`
    select id, ciphertext, key_id as "keyId" from guard_maps
    where area_id = ${tx.area} and id > ${after ?? ''} and key_id in (select jsonb_array_elements_text(${JSON.stringify(keys)}::text::jsonb))
    order by id limit ${limit} for no key update skip locked`).map((row) => bytes(row)!)
}
export async function putGuardMapKey(tx: AreaTx, { id, ciphertext, keyId }: Encrypted & { id: string }): Promise<void> {
  await sqlOf(tx)`update guard_maps set ciphertext = ${ciphertext}, key_id = ${keyId} where area_id = ${tx.area} and id = ${id}`
}

export interface GuardCallRow {
  id: string
  at: Date
  byKind: 'access_key' | 'person'
  byId: string
  kind: 'prompt' | 'tool_call' | 'tool_answer' | 'reply' | 'restore'
  isPiece: boolean
  policies: string[]
  result: 'go_on' | 'changed' | 'ask_a_person' | 'blocked'
  /** By kind, rule and number, and never a word of a text. */
  found: Array<{ what: string; kind: string; name: string | null; rule: string; severity: string; count: number }>
  gaps: string[]
  chars: number
  tookMs: number
  yesBy: string | null
  costUsd: string
}

/** Adds calls, all of them or none, with the sums of their day. `day`: of the calendar of the area. `took`: the step of the scale of times. */
export async function addGuardCalls(tx: AreaTx, calls: ReadonlyArray<GuardCallRow & { day: string; took: number }>): Promise<void> {
  if (calls.length === 0) return
  const sql = sqlOf(tx)
  await sql`
    insert into guard_calls (area_id, id, at, by_kind, by_id, kind, is_piece, policies, result, found, gaps, chars, took_ms, yes_by, cost_usd)
    select ${tx.area}, c.id, c.at, c."byKind", c."byId", c.kind, c."isPiece", c.policies, c.result, c.found, c.gaps, c.chars, c."tookMs", c."yesBy", c."costUsd"
    from jsonb_to_recordset(${JSON.stringify(calls)}::text::jsonb) as c (id uuid, at timestamptz, "byKind" text, "byId" text, kind text, "isPiece" boolean, policies text[], result text, found jsonb, gaps text[], chars int, "tookMs" int, "yesBy" text, "costUsd" numeric)`
  // in one order everywhere, so that two programs that write the same sums do not wait for each other in a circle
  await sql`
    insert into guard_days as d (area_id, day, by_kind, by_id, policies, kind, result, took, calls, found, cost_usd)
    select ${tx.area}, c.day, min(c."byKind"), c."byId", array_to_string(c.policies, ','), c.kind, c.result, c.took, count(*), count(*) filter (where jsonb_array_length(c.found) > 0), sum(c."costUsd")
    from jsonb_to_recordset(${JSON.stringify(calls)}::text::jsonb) as c (day date, "byKind" text, "byId" text, kind text, policies text[], result text, found jsonb, took smallint, "costUsd" numeric)
    group by 2, 4, 5, 6, 7, 8 order by 2, 4, 5, 6, 7, 8
    on conflict (area_id, day, by_id, policies, kind, result, took) do update set calls = d.calls + excluded.calls, found = d.found + excluded.found, cost_usd = d.cost_usd + excluded.cost_usd`
  if (calls.every(({ found }) => found.length === 0)) return
  await sql`
    insert into guard_day_finds as d (area_id, day, by_id, policies, what, kind, name, rule, severity, calls, times)
    select ${tx.area}, c.day, c."byId", array_to_string(c.policies, ','), f.what, f.kind, coalesce(f.name, ''), f.rule, f.severity, count(*), sum(greatest(f.count, 1))
    from jsonb_to_recordset(${JSON.stringify(calls)}::text::jsonb) as c (day date, "byId" text, policies text[], found jsonb),
      jsonb_to_recordset(c.found) as f (what text, kind text, name text, rule text, severity text, count int)
    group by 2, 3, 4, 5, 6, 7, 8, 9 order by 2, 3, 4, 5, 6, 7, 8, 9
    on conflict (area_id, day, by_id, policies, what, kind, name, rule, severity) do update set calls = d.calls + excluded.calls, times = d.times + excluded.times`
}

export interface GuardCallsQuestion {
  byId?: string | undefined
  result?: string | undefined
  kind?: string | undefined
  /** With or without a version: `shop`, `shop@4`. */
  policy?: string | undefined
  /** Only those in which something was found. */
  isFound?: boolean | undefined
  before?: string | undefined
  limit?: number | undefined
}

/** The newest first. */
export async function listGuardCalls(tx: AreaTx, { byId, result, kind, policy, isFound, before, limit }: GuardCallsQuestion): Promise<Array<GuardCallRow & { byName: string | null }>> {
  const part = partOf(tx)
  const rows = await sqlOf(tx)<Omit<GuardCallRow, 'found'> & { found: string; byName: string | null }>`
    select c.id, c.at, c.by_kind as "byKind", c.by_id as "byId", coalesce(k.name, shown_name(p)) as "byName", c.kind, c.is_piece as "isPiece", c.policies, c.result, c.found::text as found, c.gaps, c.chars, c.took_ms as "tookMs",
      c.yes_by as "yesBy", c.cost_usd::text as "costUsd"
    from guard_calls c left join access_keys k on c.by_kind = 'access_key' and k.area_id = c.area_id and k.id = c.by_id left join people p on c.by_kind = 'person' and p.id = c.by_id
    where c.area_id = ${tx.area} ${byId === undefined ? part`` : part`and c.by_id = ${byId}`} ${result === undefined ? part`` : part`and c.result = ${result}`} ${kind === undefined ? part`` : part`and c.kind = ${kind}`}
      ${policy === undefined ? part`` : part`and exists (select from unnest(c.policies) n where n = ${policy} or split_part(n, '@', 1) = ${policy})`}
      ${isFound === true ? part`and jsonb_array_length(c.found) > 0` : part``} ${before === undefined ? part`` : part`and c.id < ${before}::text::uuid`}
    order by c.id desc limit ${pageSize(limit, 501)}`
  return all(rows).map(({ found, ...row }) => ({ ...row, found: JSON.parse(found) as GuardCallRow['found'] }))
}

export interface GuardDaySum {
  day: string
  byKind: GuardCallRow['byKind']
  byId: string
  byName: string | null
  policies: string
  kind: string
  result: string
  took: number
  calls: number
  found: number
  costUsd: string
}

export async function listGuardDays(tx: AreaTx, { from, to, byId }: { from: string; to: string; byId?: string | undefined }): Promise<GuardDaySum[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<GuardDaySum>`
    select d.day::text as day, d.by_kind as "byKind", d.by_id as "byId", coalesce(k.name, shown_name(p)) as "byName", d.policies, d.kind, d.result, d.took::int as took, d.calls::float8 as calls, d.found::float8 as found, d.cost_usd::text as "costUsd"
    from guard_days d left join access_keys k on d.by_kind = 'access_key' and k.area_id = d.area_id and k.id = d.by_id left join people p on d.by_kind = 'person' and p.id = d.by_id
    where d.area_id = ${tx.area} and d.day between ${from}::text::date and ${to}::text::date ${byId === undefined ? part`` : part`and d.by_id = ${byId}`}
    order by d.day, d.by_id, d.policies, d.kind, d.result, d.took`)
}

export interface GuardFindSum {
  what: string
  kind: string
  /** Empty: it has none. */
  name: string
  rule: string
  severity: string
  /** In so many calls. */
  calls: number
  times: number
}

/** What was found on these days, the most frequent first. */
export async function sumGuardFinds(tx: AreaTx, { from, to, byId, limit }: { from: string; to: string; byId?: string | undefined; limit?: number | undefined }): Promise<GuardFindSum[]> {
  const part = partOf(tx)
  return all(await sqlOf(tx)<GuardFindSum>`
    select what, kind, name, rule, severity, sum(calls)::float8 as calls, sum(times)::float8 as times from guard_day_finds
    where area_id = ${tx.area} and day between ${from}::text::date and ${to}::text::date ${byId === undefined ? part`` : part`and by_id = ${byId}`}
    group by 1, 2, 3, 4, 5 order by 6 desc, 1, 2, 3, 4, 5 limit ${pageSize(limit, 100)}`)
}

/** What the models have cost on a day in all calls that named this policy, in any version. */
export async function sumGuardCosts(tx: AreaTx, { day, policy }: { day: string; policy: string }): Promise<string> {
  return one(await sqlOf(tx)<{ usd: string }>`
    select coalesce(sum(cost_usd), 0)::text as usd from guard_days
    where area_id = ${tx.area} and day = ${day}::text::date and exists (select from unnest(string_to_array(policies, ',')) n where split_part(n, '@', 1) = ${policy})`)!.usd
}

/** Deletes the rows of calls before a moment. The sums of their days stay. Returns how many. */
export async function endGuardCalls(tx: AreaTx, before: Date, limit = 5_000): Promise<number> {
  return (await sqlOf(tx)`delete from guard_calls where area_id = ${tx.area} and id in (select id from guard_calls where area_id = ${tx.area} and at < ${before} order by id limit ${limit}) returning id`).length
}

export async function endGuardDays(tx: AreaTx, before: string): Promise<number> {
  await sqlOf(tx)`delete from guard_day_finds where area_id = ${tx.area} and day < ${before}::text::date`
  return (await sqlOf(tx)`delete from guard_days where area_id = ${tx.area} and day < ${before}::text::date returning took`).length
}
