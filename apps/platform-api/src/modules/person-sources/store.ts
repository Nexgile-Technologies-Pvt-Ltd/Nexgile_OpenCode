/**
 * CTL-7 (#2387): the rows of the sources that people sign in to themselves (migration `person_sources`): what was chosen for which address,
 * which workspaces have it, and who is signed in. What a person sees is worked out here and nowhere else (`mySources`): sources of
 * workspaces that they may open, and those where they are signed in.
 */
import { createHash } from 'node:crypto'
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import type { PersonSourceSignIn } from '@nexgile/platform-client'
import type { SourceWay } from '@nexgile/platform-client/internal'
import { like } from '../../specs/demands/store.ts'
import { mayThereRow } from '../runners/access.ts'
import type { KeptWay } from './ways.ts'

export type SourceKind = 'mcp' | 'api'
export type KeptMode = 'own' | 'both'

export interface SourceRow {
  id: string
  kind: SourceKind
  address: string
  name: string
  mode: KeptMode
  unattended: boolean
  way: KeptWay
  client: Uint8Array | null
  version: number
}

const columns = (tx: OrgTx) => tx.fragment`s.id, s.kind, s.address, s.name, s.mode, s.unattended, s.way, s.client_encrypted as client, s.version`

export async function findSource(tx: OrgTx, id: string, lock: 'none' | 'change' = 'none'): Promise<SourceRow | null> {
  const [row] = await tx.named('person_sources.find')<SourceRow>`
    select ${columns(tx)} from person_sources s where s.org_id = ${tx.orgId} and s.id = ${id} ${lock === 'change' ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function sourceAt(tx: OrgTx, kind: SourceKind, address: string): Promise<SourceRow | null> {
  const [row] = await tx.named('person_sources.at')<SourceRow>`
    select ${columns(tx)} from person_sources s where s.org_id = ${tx.orgId} and s.kind = ${kind} and s.address = ${address} for update`
  return row ?? null
}

/** One change of the choices of an organisation after the other, so that two people who choose for the same source at once hear of each other. */
export const lockChoices = (tx: OrgTx) => tx.named('person_sources.lock')`select pg_advisory_xact_lock(hashtextextended(${`person_sources:${tx.orgId}`}, 0))`

export async function countSources(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('person_sources.count')<{ n: number }>`select count(*)::int as n from person_sources where org_id = ${tx.orgId}`
  return row?.n ?? 0
}

export interface Choice {
  mode: KeptMode
  unattended: boolean
  by: string
  at: Date
}

export async function insertSource(tx: OrgTx, source: { id: string; kind: SourceKind; address: string; name: string; way: KeptWay; client: Uint8Array | null } & Choice): Promise<void> {
  await tx.named('person_sources.insert')`
    insert into person_sources (org_id, id, kind, address, name, mode, unattended, way, client_encrypted, set_by, set_at)
    values (${tx.orgId}, ${source.id}, ${source.kind}, ${source.address}, ${source.name}, ${source.mode}, ${source.unattended}, ${JSON.stringify(source.way)}::text::jsonb, ${source.client}, ${source.by}, ${source.at})`
}

export async function changeSource(tx: OrgTx, id: string, { mode, unattended, by, at }: Choice): Promise<void> {
  await tx.named('person_sources.change')`
    update person_sources set mode = ${mode}, unattended = ${unattended}, set_by = ${by}, set_at = ${at}, version = version + 1 where org_id = ${tx.orgId} and id = ${id}`
}

/** `client` null: Nexgile makes itself known again with the next sign-in. */
export async function setClient(tx: OrgTx, id: string, client: Uint8Array | null, way?: KeptWay): Promise<void> {
  await tx.named('person_sources.client')`
    update person_sources set client_encrypted = ${client} ${way ? tx.fragment`, way = ${JSON.stringify(way)}::text::jsonb` : tx.fragment``} where org_id = ${tx.orgId} and id = ${id}`
}

export const deleteSource = (tx: OrgTx, id: string) => tx.named('person_sources.delete')`delete from person_sources where org_id = ${tx.orgId} and id = ${id}`

// ── for administrators ───────────────────────────────────────────────────────

export interface ListedSource extends Omit<SourceRow, 'client'> {
  signedIn: number
  ended: number
  workspaces: number
  by: string | null
  byName: string | null
  at: Date
  sort: string
}

/** What a name or an address has to hold. */
const matches = (tx: OrgTx, q: string | undefined): SqlFragment => (q ? tx.fragment`and (s.name ilike ${like(q)} or s.address ilike ${like(q)})` : tx.fragment``)

const listed = (tx: OrgTx) => tx.fragment`
  ${columns(tx)}, s.set_by as by, u.display_name as "byName", s.set_at as at, lower(s.name) as sort,
  (select count(*)::int from person_source_sign_ins p where p.org_id = s.org_id and p.source_id = s.id and p.ended_at is null) as "signedIn",
  (select count(*)::int from person_source_sign_ins p where p.org_id = s.org_id and p.source_id = s.id and p.ended_at is not null) as ended,
  (select count(distinct w.id)::int from person_source_places l join workspaces w on w.id = l.workspace_id and w.org_id = l.org_id and w.kind = 'interactive' and w.state not in ('deleting', 'deleted')
     where l.org_id = s.org_id and l.kind = s.kind and l.address = s.address) as workspaces`

export async function listSources(tx: OrgTx, { q, limit, after }: { q?: string | undefined; limit: number; after: readonly [string, string] | null }): Promise<{ rows: ListedSource[]; total: number }> {
  const rows = await tx.named('person_sources.list')<ListedSource>`
    select ${listed(tx)} from person_sources s left join users u on u.id = s.set_by
    where s.org_id = ${tx.orgId} ${matches(tx, q)} ${after ? tx.fragment`and (lower(s.name), s.id) > (${after[0]}, ${after[1]}::uuid)` : tx.fragment``}
    order by lower(s.name), s.id limit ${limit}`
  const [count] = await tx.named('person_sources.total')<{ n: number }>`select count(*)::int as n from person_sources s where s.org_id = ${tx.orgId} ${matches(tx, q)}`
  return { rows: [...rows], total: count?.n ?? 0 }
}

export async function listedSource(tx: OrgTx, id: string): Promise<ListedSource | null> {
  const [row] = await tx.named('person_sources.listed')<ListedSource>`
    select ${listed(tx)} from person_sources s left join users u on u.id = s.set_by where s.org_id = ${tx.orgId} and s.id = ${id}`
  return row ?? null
}

// ── who is signed in ─────────────────────────────────────────────────────────

export interface SignInShown {
  account: string | null
  signedInAt: Date
  expiresAt: Date | null
  renews: boolean
  endedAt: Date | null
  usedAt: Date | null
}
const signInColumns = (tx: OrgTx) => tx.fragment`p.account, p.signed_in_at as "signedInAt", p.expires_at as "expiresAt", p.renews, p.ended_at as "endedAt", p.used_at as "usedAt"`

export type PersonShown = SignInShown & { userId: string; name: string; email: string; sort: string }

export async function peopleAt(tx: OrgTx, sourceId: string, { q, limit, after }: { q?: string | undefined; limit: number; after: readonly [string, string] | null }): Promise<{ rows: PersonShown[]; total: number }> {
  const found = q ? tx.fragment`and (u.display_name ilike ${like(q)} or u.primary_email::text ilike ${like(q)} or p.account ilike ${like(q)})` : tx.fragment``
  const from = tx.fragment`from person_source_sign_ins p join users u on u.id = p.user_id where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} ${found}`
  const rows = await tx.named('person_sources.people')<PersonShown>`
    select p.user_id as "userId", coalesce(u.display_name, '') as name, coalesce(u.primary_email::text, '') as email, lower(coalesce(u.display_name, '')) as sort, ${signInColumns(tx)} ${from}
      ${after ? tx.fragment`and (lower(coalesce(u.display_name, '')), p.user_id) > (${after[0]}, ${after[1]}::uuid)` : tx.fragment``}
    order by lower(coalesce(u.display_name, '')), p.user_id limit ${limit}`
  const [count] = await tx.named('person_sources.people_total')<{ n: number }>`select count(*)::int as n ${from}`
  return { rows: [...rows], total: count?.n ?? 0 }
}

export interface TakenRow {
  id: string
  sourceId: string
  userId: string
  sealed: Uint8Array | null
}

/** One pass over every organisation: sign-ins that nobody came back from, `batch` at most. */
export async function sweepTries(tx: Tx, now: Date, batch = 1000): Promise<number> {
  const gone = await tx.named('person_sources.tries_sweep')`
    delete from person_source_tries where (org_id, id) in (select org_id, id from person_source_tries where expires_at < ${now} limit ${batch}) returning 1 as ok`
  return gone.length
}

/** Deletes sign-ins, and those that are under way: of a source or of all, of a person or of everybody. */
export async function takeSignIns(tx: OrgTx, { sourceId, userId }: { sourceId: string | null; userId: string | null }): Promise<TakenRow[]> {
  await tx.named('person_sources.take_tries')`
    delete from person_source_tries where org_id = ${tx.orgId} and (${sourceId}::uuid is null or source_id = ${sourceId}::uuid) and (${userId}::uuid is null or user_id = ${userId}::uuid)`
  const rows = await tx.named('person_sources.take')<TakenRow>`
    delete from person_source_sign_ins where org_id = ${tx.orgId} and (${sourceId}::uuid is null or source_id = ${sourceId}::uuid) and (${userId}::uuid is null or user_id = ${userId}::uuid)
    returning id, source_id as "sourceId", user_id as "userId", tokens_encrypted as sealed`
  return [...rows]
}

/** Where a person is signed in, or was. */
export async function signInsOf(tx: OrgTx, userId: string): Promise<Array<{ id: string; sourceId: string; ended: boolean }>> {
  const rows = await tx.named('person_sources.sign_ins_of')<{ id: string; sourceId: string; ended: boolean }>`
    select id, source_id as "sourceId", ended_at is not null as ended from person_source_sign_ins where org_id = ${tx.orgId} and user_id = ${userId}`
  return [...rows]
}

// ── what a person sees ───────────────────────────────────────────────────────

export interface MineRow extends Pick<SourceRow, 'id' | 'kind' | 'address' | 'name' | 'mode' | 'way'> {
  signIn: SignInShown | null
  orgId: string
  orgName: string
  orgSlug: string
}

/** `id`: only this one. A source is a person's when a workspace has it where they may write, or while they are signed in there. */
export async function mySources(tx: OrgTx, userId: string, { q, id }: { q?: string | undefined; id?: string | undefined } = {}): Promise<MineRow[]> {
  const rows = await tx.named('person_sources.mine')<Omit<MineRow, 'signIn'> & Omit<SignInShown, 'signedInAt'> & { signedInAt: Date | null }>`
    select s.id, s.kind, s.address, s.name, s.mode, s.way, o.id as "orgId", o.name as "orgName", o.slug as "orgSlug", ${signInColumns(tx)}
    from person_sources s
      join organizations o on o.id = s.org_id and o.deleted_at is null
      join memberships m on m.org_id = s.org_id and m.user_id = ${userId}
      left join person_source_sign_ins p on p.org_id = s.org_id and p.source_id = s.id and p.user_id = ${userId}
    where s.org_id = ${tx.orgId} ${matches(tx, q)} ${id ? tx.fragment`and s.id = ${id}` : tx.fragment``}
      and (p.id is not null or exists (
        select 1 from person_source_places l join workspaces w on w.org_id = l.org_id and w.id = l.workspace_id and w.kind = 'interactive' and w.state not in ('deleting', 'deleted')
          join workspace_access a on a.workspace_id = w.id and a.user_id = ${userId}
        where l.org_id = s.org_id and l.kind = s.kind and l.address = s.address and ${mayThereRow(tx, 'cowork.sources.use')}))
    order by lower(s.name), s.id`
  return rows.map(({ account, signedInAt, expiresAt, renews, endedAt, usedAt, ...row }) => ({ ...row, signIn: signedInAt ? { account, signedInAt, expiresAt, renews, endedAt, usedAt } : null }))
}

// ── which workspaces have it ─────────────────────────────────────────────────

export interface PlaceRow {
  slug: string
  kind: SourceKind
  address: string
  name: string
  way: { way: SourceWay; test?: string; shown: PersonSourceSignIn }
}

/** All sources of a workspace each time. Whether one came, went or is another one now. */
export async function storePlaces(tx: OrgTx, workspaceId: string, places: readonly PlaceRow[]): Promise<boolean> {
  const given = JSON.stringify([...new Map(places.map((p) => [p.slug, p])).values()])
  const changed = await tx.named('person_sources.places_store')`
    with given as (select * from jsonb_to_recordset(${given}::text::jsonb) as g(slug text, kind text, address text, name text, way jsonb))
    insert into person_source_places as l (org_id, workspace_id, slug, kind, address, name, way)
    select ${tx.orgId}, ${workspaceId}, g.slug, g.kind, g.address, g.name, g.way from given g
    on conflict (org_id, workspace_id, slug) do update set kind = excluded.kind, address = excluded.address, name = excluded.name, way = excluded.way
    where (l.kind, l.address, l.name, l.way) is distinct from (excluded.kind, excluded.address, excluded.name, excluded.way)
    returning 1`
  const gone = await tx.named('person_sources.places_gone')`
    delete from person_source_places l where l.org_id = ${tx.orgId} and l.workspace_id = ${workspaceId}
      and not exists (select 1 from jsonb_to_recordset(${given}::text::jsonb) as g(slug text) where g.slug = l.slug) returning 1`
  return changed.length + gone.length > 0
}

export async function placeOf(tx: OrgTx, workspaceId: string, slug: string): Promise<PlaceRow | null> {
  const [row] = await tx.named('person_sources.place')<PlaceRow>`
    select slug, kind, address, name, way from person_source_places where org_id = ${tx.orgId} and workspace_id = ${workspaceId} and slug = ${slug}`
  return row ?? null
}

/** What a workspace says of the source at this address, for a choice from the list of all. */
export async function placeAt(tx: OrgTx, kind: SourceKind, address: string): Promise<PlaceRow | null> {
  const [row] = await tx.named('person_sources.place_at')<PlaceRow>`
    select slug, kind, address, name, way from person_source_places where org_id = ${tx.orgId} and kind = ${kind} and address = ${address} order by workspace_id, slug limit 1`
  return row ?? null
}

export type SourceHere = Pick<SourceRow, 'id' | 'kind' | 'address' | 'name' | 'mode' | 'unattended' | 'version'> & { slug: string; isKey: boolean }

/** What holds for the sources of a workspace. */
export async function sourcesHere(tx: OrgTx, workspaceId: string): Promise<SourceHere[]> {
  const rows = await tx.named('person_sources.here')<SourceHere>`
    select l.slug, s.id, s.kind, s.address, s.name, s.mode, s.unattended, s.version, s.way->>'by' = 'key' as "isKey"
    from person_source_places l join person_sources s on s.org_id = l.org_id and s.kind = l.kind and s.address = l.address
    where l.org_id = ${tx.orgId} and l.workspace_id = ${workspaceId} order by l.slug`
  return [...rows]
}

/** Another one whenever a runner has to look again. Of who is signed in it says nothing: that is asked for each turn. */
export function versionOf(sources: readonly SourceHere[]): string {
  return `ps_${createHash('sha256').update(JSON.stringify(sources.map((s) => [s.slug, s.id, s.version, s.address, s.name]))).digest('base64url').slice(0, 24)}`
}

export async function nameOf(tx: OrgTx, userId: string): Promise<string | null> {
  const [user] = await tx.named('person_sources.name')<{ name: string | null }>`select display_name as name from users where id = ${userId}`
  return user?.name?.trim().slice(0, 320) || null
}
