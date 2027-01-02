/** The tools of MCP servers as they were seen (GTW-6): their texts, the entries whose tool has changed, and when a connection was looked at. */
import type { Json } from '../contracts/json.ts'
import { all, one, pageSize, partOf, sqlOf, type AreaTx } from './internal.ts'
import { saveableJson } from './saveable.ts'

export interface ToolVersionRow {
  connection: string
  tool: string
  digest: string
  /** As the server gave it. */
  definition: { [name: string]: Json }
  firstSeenAt: Date
  lastSeenAt: Date
}

/** Keeps what a server says about a tool. The text of a digest never changes, so only the time of a known one does. */
export async function putToolVersion(tx: AreaTx, seen: { connection: string; tool: string; digest: string; definition: { [name: string]: Json }; at: Date }): Promise<void> {
  await sqlOf(tx)`
    insert into tool_versions (area_id, connection, tool, digest, definition, first_seen_at, last_seen_at)
    values (${tx.area}, ${seen.connection}, ${seen.tool}, ${seen.digest}, ${saveableJson(seen.definition)}::text::jsonb, ${seen.at}, ${seen.at})
    on conflict (area_id, connection, tool, digest) do update set last_seen_at = greatest(tool_versions.last_seen_at, excluded.last_seen_at)`
}

export type ToolChangeKind = 'changed' | 'gone' | 'twice' | 'unusable'

export interface ToolChangeRow {
  package: string
  /** `read/<id>` or `action/<id>`. */
  entry: string
  pinnedDigest: string
  /** Null for a tool that is gone, is there twice or cannot be used. */
  seenDigest: string | null
  kind: ToolChangeKind
  connection: string
  tool: string
  owner: string
  seenAt: Date
  confirmedBy: string | null
  confirmedAt: Date | null
  /** The connection of the area behind one of several choices (`../connection-choices`). Null: the package reaches this server without a choice. */
  account: string | null
}

/** Which entry, and with which choice of the area. Left out: without one. */
interface AboutTool {
  package: string
  entry: string
  account?: string | null
}
/** The tools behind a choice have a table of their own, so that each choice is compared and confirmed for itself. */
const tableFor = (tx: AreaTx, account: string | null | undefined) => (account ? partOf(tx)`tool_changes_of_choices` : partOf(tx)`tool_changes`)
const andAccount = (tx: AreaTx, account: string | null | undefined) => (account ? partOf(tx)`and account = ${account}` : partOf(tx)``)

/** Notes that the tool of an entry is another one, in place of what was open for this entry. False: this is known already. */
export async function putToolChange(tx: AreaTx, change: Omit<ToolChangeRow, 'confirmedBy' | 'confirmedAt' | 'account'> & AboutTool): Promise<boolean> {
  const [sql, part] = [sqlOf(tx), partOf(tx)]
  const { account } = change
  const seen = change.seenDigest ?? ''
  await sql`
    delete from ${tableFor(tx, account)} where area_id = ${tx.area} and package = ${change.package} and entry = ${change.entry} ${andAccount(tx, account)} and confirmed_by is null
      and (pinned_digest, seen_digest, kind) is distinct from (${change.pinnedDigest}, ${seen}, ${change.kind})`
  const rows = await sql`
    insert into ${tableFor(tx, account)} (area_id, package, entry, pinned_digest, seen_digest, kind, connection, tool, owner, seen_at ${account ? part`, account` : part``})
    values (${tx.area}, ${change.package}, ${change.entry}, ${change.pinnedDigest}, ${seen}, ${change.kind}, ${change.connection}, ${change.tool}, ${change.owner}, ${change.seenAt} ${account ? part`, ${account}` : part``})
    on conflict (area_id, package, entry, pinned_digest, seen_digest ${account ? part`, account` : part``}) do nothing returning entry`
  return rows.length > 0
}

/** The tool of an entry is a right one again. False: nothing was open. */
export async function endToolChange(tx: AreaTx, about: AboutTool): Promise<boolean> {
  return (await sqlOf(tx)`delete from ${tableFor(tx, about.account)} where area_id = ${tx.area} and package = ${about.package} and entry = ${about.entry} ${andAccount(tx, about.account)} and confirmed_by is null returning entry`).length > 0
}

/** Behind a choice that is not there any more, nothing is open. */
export async function endToolChangesBehind(tx: AreaTx, { but }: { but: ReadonlyArray<{ package: string; entry: string; account: string }> }): Promise<void> {
  await sqlOf(tx)`
    delete from tool_changes_of_choices c where c.area_id = ${tx.area} and c.confirmed_by is null and not exists (
      select 1 from jsonb_to_recordset(${JSON.stringify(but)}::text::jsonb) as x (package text, entry text, account text) where x.package = c.package and x.entry = c.entry and x.account = c.account)`
}

/** Of an entry that no version in use has any more, nothing is open. The answer is which ones were. */
export async function endToolChangesUnused(tx: AreaTx, { but }: { but: ReadonlyArray<{ package: string; entry: string }> }): Promise<Array<{ package: string; entry: string }>> {
  return all(
    await sqlOf(tx)<{ package: string; entry: string }>`
      delete from tool_changes c where c.area_id = ${tx.area} and c.confirmed_by is null and not exists (
        select 1 from jsonb_to_recordset(${JSON.stringify(but.map(({ package: name, entry }) => ({ package: name, entry })))}::text::jsonb) as x (package text, entry text) where x.package = c.package and x.entry = c.entry)
      returning c.package, c.entry`,
  )
}

/** What the operators read of changed tools and is over: nothing is open there any more, or the server answers again. `looks`: whose looks count, by the name of each. Left out: all. */
export async function endToolTroubles(tx: AreaTx, { looks }: { looks?: readonly string[] } = {}): Promise<void> {
  await sqlOf(tx)`
    delete from troubles t where t.area_id = ${tx.area} and case t.code
      when 'tools.changed' then not exists (select 1 from tool_changes c where c.area_id = t.area_id and c.confirmed_by is null and c.connection = t.about ->> 'connection' and c.tool = t.about ->> 'tool')
        and not exists (select 1 from tool_changes_of_choices c where c.area_id = t.area_id and c.confirmed_by is null and c.account = t.about ->> 'connection' and c.tool = t.about ->> 'tool')
      when 'tools.no_look' then not exists (select 1 from tool_looks l where l.area_id = t.area_id and l.failures > 0 and l.connection in (t.about ->> 'connection', 'choice/' || (t.about ->> 'connection'))
        and (${looks ? JSON.stringify(looks) : null}::text is null or l.connection in (select jsonb_array_elements_text(${JSON.stringify(looks ?? [])}::text::jsonb))))
      else false end`
}

/** The owner of an entry takes the new tool. Only the one that they saw: null when it is another one meanwhile, or nothing is open. */
export async function confirmToolChange(tx: AreaTx, about: AboutTool & { seenDigest: string; by: string; at: Date }): Promise<Omit<ToolChangeRow, 'account'> | null> {
  const rows = await sqlOf(tx)<Omit<ToolChangeRow, 'account'>>`
    update ${tableFor(tx, about.account)} set confirmed_by = ${about.by}, confirmed_at = ${about.at}
    where area_id = ${tx.area} and package = ${about.package} and entry = ${about.entry} ${andAccount(tx, about.account)} and seen_digest = ${about.seenDigest} and kind = 'changed' and confirmed_by is null
    returning package, entry, pinned_digest as "pinnedDigest", seen_digest as "seenDigest", kind, connection, tool, owner, seen_at as "seenAt", confirmed_by as "confirmedBy", confirmed_at as "confirmedAt"`
  return one(rows)
}

export interface OpenToolChange extends Omit<ToolChangeRow, 'confirmedBy' | 'confirmedAt'> {
  /** What was right until now: the last one that the owner confirmed, or the pinned one. */
  approvedDigest: string
}

/**
 * The entries whose tool has changed and which nobody has confirmed, the newest first. `account`: only those behind this choice, and with null only those
 * without one. Left out: all of them.
 */
export async function listOpenToolChanges(tx: AreaTx, page: { package?: string; entry?: string; account?: string | null; limit?: number } = {}): Promise<OpenToolChange[]> {
  const { account } = page
  return all(
    await sqlOf(tx)<OpenToolChange>`
      with those as (
        select area_id, package, entry, pinned_digest, seen_digest, kind, connection, tool, owner, seen_at, confirmed_by, confirmed_at, null::text as account from tool_changes where area_id = ${tx.area} and ${account ?? null}::text is null
        union all
        select area_id, package, entry, pinned_digest, seen_digest, kind, connection, tool, owner, seen_at, confirmed_by, confirmed_at, account from tool_changes_of_choices
          where area_id = ${tx.area} and ${account !== null} and (${account ?? null}::text is null or account = ${account ?? null}))
      select c.package, c.entry, c.pinned_digest as "pinnedDigest", nullif(c.seen_digest, '') as "seenDigest", c.kind, c.connection, c.tool, c.owner, c.seen_at as "seenAt", c.account,
        coalesce((
          select k.seen_digest from those k where k.package = c.package and k.entry = c.entry and k.account is not distinct from c.account and k.pinned_digest = c.pinned_digest and k.confirmed_by is not null
          order by k.confirmed_at desc limit 1), c.pinned_digest) as "approvedDigest"
      from those c
      where c.confirmed_by is null
        and (${page.package ?? null}::text is null or c.package = ${page.package ?? null}) and (${page.entry ?? null}::text is null or c.entry = ${page.entry ?? null})
      order by c.seen_at desc, c.package, c.entry, c.account nulls first limit ${pageSize(page.limit)}`,
  )
}

/** One of them with what the server said about the approved tool and what it says about the new one. Null in it: that was never seen. */
export async function getOpenToolChange(tx: AreaTx, about: AboutTool): Promise<(OpenToolChange & { before: ToolVersionRow['definition'] | null; after: ToolVersionRow['definition'] | null }) | null> {
  const [change] = await listOpenToolChanges(tx, { ...about, account: about.account ?? null, limit: 1 })
  if (!change) return null
  // the approved text may have been seen behind another choice alone, and the same digest is the same text
  const rows = await sqlOf(tx)<{ digest: string; definition: string }>`
    select digest, definition::text as definition from tool_versions
    where area_id = ${tx.area} and (${change.account !== null} or connection = ${change.connection}) and tool = ${change.tool} and digest in (${change.approvedDigest}, ${change.seenDigest ?? ''})`
  const textOf = (digest: string | null) => {
    const row = rows.find((one) => one.digest === digest)
    return row ? (JSON.parse(row.definition) as ToolVersionRow['definition']) : null
  }
  return { ...change, before: textOf(change.approvedDigest), after: textOf(change.seenDigest) }
}

/** The digests that owners have confirmed in place of a pinned one, of a connection of the area and of what packages call it. */
export async function confirmedToolDigests(tx: AreaTx, about: { connection: string; tool: string; pinnedDigest: string }): Promise<string[]> {
  const rows = await sqlOf(tx)<{ digest: string }>`
    select distinct seen_digest as digest from tool_changes
    where area_id = ${tx.area} and connection in (select ${about.connection}::text union select connection from identity_connections where area_id = ${tx.area} and account = ${about.connection}) and tool = ${about.tool} and pinned_digest = ${about.pinnedDigest} and confirmed_by is not null
    union select seen_digest from tool_changes_of_choices where area_id = ${tx.area} and account = ${about.connection} and tool = ${about.tool} and pinned_digest = ${about.pinnedDigest} and confirmed_by is not null`
  return rows.map(({ digest }) => digest)
}

/** The confirmations of entries, for a look at all of them at once. `connection`: as the packages call it, or with `account` whatever stands behind that choice. */
export async function listConfirmedTools(tx: AreaTx, connection: string, account: string | null = null): Promise<Array<{ package: string; entry: string; pinnedDigest: string; digest: string }>> {
  return all(
    await sqlOf(tx)<{ package: string; entry: string; pinnedDigest: string; digest: string }>`
      select package, entry, pinned_digest as "pinnedDigest", seen_digest as digest from ${tableFor(tx, account)} where area_id = ${tx.area} and connection = ${connection} ${andAccount(tx, account)} and confirmed_by is not null`,
  )
}

/** Of these entries, those whose tool has changed behind the choice of a run and which nobody has confirmed. `connection` is the name that the package has for it. */
export async function listChangedBehind(tx: AreaTx, packageName: string, entries: readonly string[], chosen: ReadonlyArray<{ connection: string; account: string }>): Promise<Array<{ entry: string; kind: ToolChangeKind; tool: string; account: string }>> {
  if (entries.length === 0 || chosen.length === 0) return []
  return all(
    await sqlOf(tx)<{ entry: string; kind: ToolChangeKind; tool: string; account: string }>`
      select c.entry, c.kind, c.tool, c.account from tool_changes_of_choices c
      join jsonb_to_recordset(${JSON.stringify(chosen)}::text::jsonb) as x (connection text, account text) on x.connection = c.connection and x.account = c.account
      where c.area_id = ${tx.area} and c.package = ${packageName} and c.confirmed_by is null and c.entry = any(array(select jsonb_array_elements_text(${JSON.stringify(entries)}::text::jsonb)))`,
  )
}

/** Takes the look at a connection for this program. False: another one has begun it after `notSince`. */
export async function claimToolLook(tx: AreaTx, connection: string, at: Date, notSince: Date): Promise<boolean> {
  const rows = await sqlOf(tx)`
    insert into tool_looks (area_id, connection, started_at) values (${tx.area}, ${connection}, ${at})
    on conflict (area_id, connection) do update set started_at = excluded.started_at where tool_looks.started_at <= ${notSince} returning connection`
  return rows.length > 0
}

/** The end of a look. The answer is how many looks in a row gave nothing, this one included. */
export async function endToolLook(tx: AreaTx, connection: string, look: { ok: boolean; at: Date }): Promise<number> {
  const [row] = await sqlOf(tx)<{ failures: number }>`
    insert into tool_looks (area_id, connection, started_at, ok_at, failures) values (${tx.area}, ${connection}, ${look.at}, ${look.ok ? look.at : null}, ${look.ok ? 0 : 1})
    on conflict (area_id, connection) do update set ok_at = coalesce(excluded.ok_at, tool_looks.ok_at), failures = case when ${look.ok} then 0 else tool_looks.failures + 1 end
    returning failures`
  return row!.failures
}
