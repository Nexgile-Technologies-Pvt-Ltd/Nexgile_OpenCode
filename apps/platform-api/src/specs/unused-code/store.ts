/**
 * DBR-8 (#1019): lists of what production called, the last look at each repository and what people put back (`usage_lists`,
 * `unused_code_looks`, `unused_code_kept`; migration unused_code).
 *
 * What a list says of the code is worked out when either of the two is new, and kept with the look (`said`): a page then reads one
 * row, not 50,000 names of a hundred lists. Both writers hold the project's row, so that none misses the other's.
 */
import type { OrgTx } from '@nexgile/db'
import { UNUSED_CODE_LIMITS, type UsageList, type UsageListFormat, type UsageListKind } from '@nexgile/platform-client'
import type { LookAnswer, LookFound, LookNamed, LookStartable } from './ask.ts'
import { isShort, type FoundThing } from './classify.ts'
import type { UsageEntry } from './list-file.ts'
import { saidOf, type Said } from './said.ts'

/** One writer of lists and looks at a time in a project. */
export async function lockProject(tx: OrgTx, projectId: string): Promise<void> {
  await tx.named('specs.unused_code.lock')`select 1 from spec_projects where id = ${projectId} and org_id = ${tx.orgId} for no key update`
}

const personOf = (id: string | null, name: string | null) => (id ? { id, name: name?.slice(0, 200) ?? null } : null)

// ── lists ────────────────────────────────────────────────────────────────────

export interface ListRow {
  id: string
  name: string
  kind: UsageListKind
  format: UsageListFormat
  from: string
  to: string
  entries: number
  seen: number
  importedAt: Date
  importedBy: string | null
  importedByName: string | null
}

/** The lists of a project, the newest first. */
export function listsOf(tx: OrgTx, projectId: string): Promise<ListRow[]> {
  return tx.named('specs.unused_code.lists')<ListRow>`
    select l.id, l.name, l.kind, l.format, l.first_day::text as "from", l.last_day::text as "to", l.entry_count as entries, l.seen_count as seen, l.imported_at as "importedAt", l.imported_by as "importedBy", u.display_name as "importedByName"
    from usage_lists l left join users u on u.id = l.imported_by where l.org_id = ${tx.orgId} and l.project_id = ${projectId} order by l.imported_at desc, l.id limit ${UNUSED_CODE_LIMITS.lists}`
}

/** `said`: of the repository that is shown; null without a look at one. */
export const listJson = (l: ListRow, said: Pick<SaidOfList, 'matched' | 'services'> | null): UsageList => ({
  id: l.id,
  name: l.name,
  kind: l.kind,
  format: l.format,
  from: l.from,
  to: l.to,
  short: isShort(l),
  entries: l.entries,
  seen: l.seen,
  matched: said?.matched ?? null,
  services: said?.services && said.services.others > 0 ? { known: said.services.known.slice(0, UNUSED_CODE_LIMITS.listServices), knownTotal: said.services.known.length, others: said.services.others } : null,
  importedAt: l.importedAt.toISOString(),
  importedBy: personOf(l.importedBy, l.importedByName),
})

type StoredEntry = [name: string, file: string | null, calls: number]

export async function insertList(tx: OrgTx, projectId: string, list: Omit<ListRow, 'entries' | 'seen' | 'importedByName'> & { entries: readonly UsageEntry[] }): Promise<void> {
  const stored: StoredEntry[] = list.entries.map((e) => [e.name, e.file, e.calls])
  await tx.named('specs.unused_code.list_new')`
    insert into usage_lists (id, org_id, project_id, name, kind, format, first_day, last_day, entries, entry_count, seen_count, imported_by, imported_at)
    values (${list.id}, ${tx.orgId}, ${projectId}, ${list.name}, ${list.kind}, ${list.format}, ${list.from}::date, ${list.to}::date, ${JSON.stringify(stored)}::text::jsonb, ${stored.length}, ${stored.filter((e) => e[2] > 0).length}, ${list.importedBy}, ${list.importedAt})`
}

async function entriesOfList(tx: OrgTx, id: string): Promise<UsageEntry[]> {
  const [row] = await tx.named('specs.unused_code.entries')<{ entries: StoredEntry[] }>`select entries from usage_lists where org_id = ${tx.orgId} and id = ${id}`
  return (row?.entries ?? []).map(([name, file, calls]) => ({ name, file, calls }))
}

/** Whether the project had the list. */
/** Deletes a list and answers its name; null when it is gone already. */
export async function deleteList(tx: OrgTx, projectId: string, id: string): Promise<string | null> {
  const [gone] = await tx.named('specs.unused_code.list_delete')<{ name: string }>`delete from usage_lists where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} returning name`
  if (!gone) return null
  await tx.named('specs.unused_code.unsay')`update unused_code_looks set said = said - ${id}::text where org_id = ${tx.orgId} and project_id = ${projectId}`
  return gone.name
}

// ── looks ────────────────────────────────────────────────────────────────────

/** `calls`: by the position of a piece of code: what was found, then what can be started. */
export type SaidOfList = Said
export interface LookRow {
  connectionId: string
  commit: string | null
  files: number
  cut: boolean
  found: LookFound[]
  foundTotal: number
  startable: LookStartable[]
  startableTotal: number
  named: LookNamed[]
  namedTotal: number
  said: Record<string, SaidOfList>
  lookedAt: Date
  lookedBy: string | null
  lookedByName: string | null
}

/** All pieces of code of a look, in the order that `said` counts them. */
export function thingsOf(look: Pick<LookRow, 'found' | 'foundTotal' | 'startable'>): FoundThing[] {
  // the last file of a list that was cut may have more on it
  const last = look.foundTotal > look.found.length ? look.found.at(-1)?.file : undefined
  return [
    ...look.found.map((f): FoundThing => ({ ...f, whole: f.whole && f.file !== last, used: false, runs: null })),
    ...look.startable.map((s): FoundThing => ({ ...s, lines: null, why: null, by: null, whole: false })),
  ]
}

export async function lookOf(tx: OrgTx, projectId: string, connectionId: string): Promise<LookRow | null> {
  const [row] = await tx.named('specs.unused_code.look')<LookRow>`
    select k.connection_id as "connectionId", k.commit_sha as commit, k.files, k.cut, k.found, k.found_total as "foundTotal", k.startable, k.startable_total as "startableTotal", k.named, k.named_total as "namedTotal", k.said,
      k.looked_at as "lookedAt", k.looked_by as "lookedBy", u.display_name as "lookedByName"
    from unused_code_looks k left join users u on u.id = k.looked_by where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.connection_id = ${connectionId}`
  return row ?? null
}

/** The connections of a project that somebody looked at. */
export async function looked(tx: OrgTx, projectId: string): Promise<string[]> {
  const rows = await tx.named('specs.unused_code.looked')<{ id: string }>`select connection_id as id from unused_code_looks where org_id = ${tx.orgId} and project_id = ${projectId} order by connection_id`
  return rows.map((r) => r.id)
}

/** Writes a look in the place of the last one, with what each list says of it. The caller holds `lockProject`. */
export async function writeLook(tx: OrgTx, projectId: string, connectionId: string, answer: LookAnswer, by: { userId: string; at: Date }): Promise<void> {
  const things = thingsOf(answer)
  const said: Record<string, SaidOfList> = {}
  // one after another: the names of a hundred lists are not in memory together
  for (const list of await listsOf(tx, projectId)) said[list.id] = saidOf(things, list.kind, await entriesOfList(tx, list.id))
  await tx.named('specs.unused_code.look_write')`
    insert into unused_code_looks (connection_id, org_id, project_id, commit_sha, files, cut, found, found_total, startable, startable_total, named, named_total, said, looked_by, looked_at)
    values (${connectionId}, ${tx.orgId}, ${projectId}, ${answer.commit}, ${answer.files}, ${answer.cut}, ${JSON.stringify(answer.found)}::text::jsonb, ${answer.foundTotal}, ${JSON.stringify(answer.startable)}::text::jsonb, ${answer.startableTotal},
      ${JSON.stringify(answer.named)}::text::jsonb, ${answer.namedTotal}, ${JSON.stringify(said)}::text::jsonb, ${by.userId}, ${by.at})
    on conflict (connection_id) do update set commit_sha = excluded.commit_sha, files = excluded.files, cut = excluded.cut, found = excluded.found, found_total = excluded.found_total, startable = excluded.startable,
      startable_total = excluded.startable_total, named = excluded.named, named_total = excluded.named_total, said = excluded.said, looked_by = excluded.looked_by, looked_at = excluded.looked_at`
}

/** What a new list says of each repository that was looked at. The caller holds `lockProject`. */
export async function sayOfLooks(tx: OrgTx, projectId: string, list: { id: string; kind: UsageListKind; entries: readonly UsageEntry[] }): Promise<void> {
  for (const connectionId of await looked(tx, projectId)) {
    const look = (await lookOf(tx, projectId, connectionId))!
    await tx.named('specs.unused_code.say')`
      update unused_code_looks set said = said || jsonb_build_object(${list.id}::text, ${JSON.stringify(saidOf(thingsOf(look), list.kind, list.entries))}::text::jsonb) where org_id = ${tx.orgId} and connection_id = ${connectionId}`
  }
}

// ── what people put back ─────────────────────────────────────────────────────

export interface KeptRow {
  file: string
  in: string | null
  name: string
  at: Date
  by: { id: string; name: string | null } | null
}

export async function keptOf(tx: OrgTx, projectId: string, connectionId: string): Promise<KeptRow[]> {
  const rows = await tx.named('specs.unused_code.kept')<{ file: string; container: string; name: string; at: Date; byId: string | null; byName: string | null }>`
    select k.file, k.container, k.name, k.kept_at as at, k.kept_by as "byId", u.display_name as "byName" from unused_code_kept k left join users u on u.id = k.kept_by
    where k.org_id = ${tx.orgId} and k.project_id = ${projectId} and k.connection_id = ${connectionId} limit ${UNUSED_CODE_LIMITS.kept}`
  return rows.map(({ container, byId, byName, ...r }) => ({ ...r, in: container === '' ? null : container, by: personOf(byId, byName) }))
}

interface KeptThing {
  file: string
  in: string | null
  name: string
}

/** Whether something changed. */
export async function putBack(tx: OrgTx, projectId: string, connectionId: string, of: KeptThing, by: { userId: string; at: Date }): Promise<boolean> {
  const made = await tx.named('specs.unused_code.keep')`
    insert into unused_code_kept (id, org_id, project_id, connection_id, file, container, name, kept_by, kept_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${projectId}, ${connectionId}, ${of.file}, ${of.in ?? ''}, ${of.name}, ${by.userId}, ${by.at}) on conflict do nothing returning id`
  return made.length > 0
}

export async function takeBack(tx: OrgTx, connectionId: string, of: KeptThing): Promise<boolean> {
  const gone = await tx.named('specs.unused_code.unkeep')`
    delete from unused_code_kept where org_id = ${tx.orgId} and connection_id = ${connectionId} and md5(file) = md5(${of.file}) and md5(container) = md5(${of.in ?? ''}) and md5(name) = md5(${of.name}) returning id`
  return gone.length > 0
}
