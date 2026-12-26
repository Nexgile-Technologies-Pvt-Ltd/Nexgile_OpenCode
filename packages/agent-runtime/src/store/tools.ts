/** The tools of MCP servers as they were seen (GTW-6): their texts, the entries whose tool has changed, and when a connection was looked at. */
import type { Json } from '../contracts/json.ts'
import { all, one, pageSize, sqlOf, type AreaTx } from './internal.ts'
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
}

/** Notes that the tool of an entry is another one, in place of what was open for this entry. False: this is known already. */
export async function putToolChange(tx: AreaTx, change: Omit<ToolChangeRow, 'confirmedBy' | 'confirmedAt'>): Promise<boolean> {
  const sql = sqlOf(tx)
  const seen = change.seenDigest ?? ''
  await sql`
    delete from tool_changes where area_id = ${tx.area} and package = ${change.package} and entry = ${change.entry} and confirmed_by is null
      and (pinned_digest, seen_digest, kind) is distinct from (${change.pinnedDigest}, ${seen}, ${change.kind})`
  const rows = await sql`
    insert into tool_changes (area_id, package, entry, pinned_digest, seen_digest, kind, connection, tool, owner, seen_at)
    values (${tx.area}, ${change.package}, ${change.entry}, ${change.pinnedDigest}, ${seen}, ${change.kind}, ${change.connection}, ${change.tool}, ${change.owner}, ${change.seenAt})
    on conflict (area_id, package, entry, pinned_digest, seen_digest) do nothing returning entry`
  return rows.length > 0
}

/** The tool of an entry is a right one again. False: nothing was open. */
export async function endToolChange(tx: AreaTx, about: { package: string; entry: string }): Promise<boolean> {
  return (await sqlOf(tx)`delete from tool_changes where area_id = ${tx.area} and package = ${about.package} and entry = ${about.entry} and confirmed_by is null returning entry`).length > 0
}

/** The owner of an entry takes the new tool. Only the one that they saw: null when it is another one meanwhile, or nothing is open. */
export async function confirmToolChange(tx: AreaTx, about: { package: string; entry: string; seenDigest: string; by: string; at: Date }): Promise<ToolChangeRow | null> {
  const rows = await sqlOf(tx)<ToolChangeRow>`
    update tool_changes set confirmed_by = ${about.by}, confirmed_at = ${about.at}
    where area_id = ${tx.area} and package = ${about.package} and entry = ${about.entry} and seen_digest = ${about.seenDigest} and kind = 'changed' and confirmed_by is null
    returning package, entry, pinned_digest as "pinnedDigest", seen_digest as "seenDigest", kind, connection, tool, owner, seen_at as "seenAt", confirmed_by as "confirmedBy", confirmed_at as "confirmedAt"`
  return one(rows)
}

export interface OpenToolChange extends Omit<ToolChangeRow, 'confirmedBy' | 'confirmedAt'> {
  /** What was right until now: the last one that the owner confirmed, or the pinned one. */
  approvedDigest: string
}

/** The entries whose tool has changed and which nobody has confirmed, the newest first. */
export async function listOpenToolChanges(tx: AreaTx, page: { package?: string; entry?: string; limit?: number } = {}): Promise<OpenToolChange[]> {
  return all(
    await sqlOf(tx)<OpenToolChange>`
      select c.package, c.entry, c.pinned_digest as "pinnedDigest", nullif(c.seen_digest, '') as "seenDigest", c.kind, c.connection, c.tool, c.owner, c.seen_at as "seenAt",
        coalesce((
          select k.seen_digest from tool_changes k where k.area_id = c.area_id and k.package = c.package and k.entry = c.entry and k.pinned_digest = c.pinned_digest and k.confirmed_by is not null
          order by k.confirmed_at desc limit 1), c.pinned_digest) as "approvedDigest"
      from tool_changes c
      where c.area_id = ${tx.area} and c.confirmed_by is null
        and (${page.package ?? null}::text is null or c.package = ${page.package ?? null}) and (${page.entry ?? null}::text is null or c.entry = ${page.entry ?? null})
      order by c.seen_at desc, c.package, c.entry limit ${pageSize(page.limit)}`,
  )
}

/** One of them with what the server said about the approved tool and what it says about the new one. Null in it: that was never seen. */
export async function getOpenToolChange(tx: AreaTx, about: { package: string; entry: string }): Promise<(OpenToolChange & { before: ToolVersionRow['definition'] | null; after: ToolVersionRow['definition'] | null }) | null> {
  const [change] = await listOpenToolChanges(tx, { ...about, limit: 1 })
  if (!change) return null
  const rows = await sqlOf(tx)<{ digest: string; definition: string }>`
    select digest, definition::text as definition from tool_versions
    where area_id = ${tx.area} and connection = ${change.connection} and tool = ${change.tool} and digest in (${change.approvedDigest}, ${change.seenDigest ?? ''})`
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
    where area_id = ${tx.area} and connection in (select ${about.connection}::text union select connection from identity_connections where area_id = ${tx.area} and account = ${about.connection}) and tool = ${about.tool} and pinned_digest = ${about.pinnedDigest} and confirmed_by is not null`
  return rows.map(({ digest }) => digest)
}

/** The confirmations of entries, for a look at all of them at once. */
export async function listConfirmedTools(tx: AreaTx, connection: string): Promise<Array<{ package: string; entry: string; pinnedDigest: string; digest: string }>> {
  return all(
    await sqlOf(tx)<{ package: string; entry: string; pinnedDigest: string; digest: string }>`
      select package, entry, pinned_digest as "pinnedDigest", seen_digest as digest from tool_changes where area_id = ${tx.area} and connection = ${connection} and confirmed_by is not null`,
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
