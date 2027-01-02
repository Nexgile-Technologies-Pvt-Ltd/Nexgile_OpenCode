/** People's own secrets in the database (CTL-8; migration personal_secrets.sql). Every function runs in the organisation's transaction. */
import type { OrgTx, SqlFragment } from '@nexgile/db'
import { DEFAULT_PERSONAL_SECRET_RULES, type PersonalSecretRules, type WorkspaceRole, worksThere, placeIn } from '@nexgile/platform-client'
import { standingOfRow } from '../../authz/own-roles.ts'
import type { Standing } from '../../authz/policy.ts'
import { uuidArray } from '../../notifications/preferences.ts'
import { repositoryName } from '../cloud-sign-ins/store.ts'
import type { InWorkspace } from '../runners/access.ts'
import { holdsWords } from '../../text-search/looked-for.ts'

// ── what the organisation chose ──────────────────────────────────────────────

interface RulesRow {
  allowed: boolean
  names: string[]
  wins: PersonalSecretRules['wins']
  version: number
  updatedAt: Date
  byId: string | null
  byName: string | null
}

export async function rulesOf(tx: OrgTx): Promise<PersonalSecretRules> {
  const [row] = await tx.named('personal_secrets.rules')<RulesRow>`
    select r.allowed, r.names, r.wins, r.version, r.updated_at as "updatedAt", r.updated_by as "byId", left(coalesce(nullif(trim(u.display_name), ''), u.primary_email::text, ''), 200) as "byName"
    from personal_secret_rules r left join users u on u.id = r.updated_by where r.org_id = ${tx.orgId}`
  if (!row) return DEFAULT_PERSONAL_SECRET_RULES
  const { byId, byName, updatedAt, ...rules } = row
  return { ...rules, updatedAt: updatedAt.toISOString(), updatedBy: byId ? { id: byId, name: byName ?? '' } : null }
}

/** False: somebody else changed them meanwhile. */
export async function putRules(tx: OrgTx, to: Pick<PersonalSecretRules, 'allowed' | 'names' | 'wins'>, expected: number, by: string | null, at: Date): Promise<boolean> {
  const names = JSON.stringify(to.names)
  const rows = expected === 0
    ? await tx.named('personal_secrets.rules_first')`
        insert into personal_secret_rules (org_id, allowed, names, wins, updated_by, updated_at) values (${tx.orgId}, ${to.allowed}, ${names}::text::jsonb, ${to.wins}, ${by}, ${at})
        on conflict (org_id) do nothing returning version`
    : await tx.named('personal_secrets.rules_change')`
        update personal_secret_rules set allowed = ${to.allowed}, names = ${names}::text::jsonb, wins = ${to.wins}, version = version + 1, updated_by = ${by}, updated_at = ${at}
        where org_id = ${tx.orgId} and version = ${expected} returning version`
  return rows.length > 0
}

// ── a person's own ───────────────────────────────────────────────────────────

/** A workspace that somebody can have a secret for. */
const isLive = (tx: OrgTx, w: SqlFragment) => tx.fragment`(${w}.kind = 'interactive' and ${w}.desired_state <> 'deleted' and ${w}.state not in ('deleting', 'deleted'))`

/** The names that commands get from the organisation, whoever runs them. */
const sharedName = (tx: OrgTx, name: SqlFragment, now: Date) =>
  tx.fragment`exists (select 1 from secrets o where o.org_id = ${tx.orgId} and o.scope = 'org' and o.share_with_workspaces and o.name = ${name} and (o.expires_at is null or o.expires_at > ${now}))`

export interface OwnRow {
  id: string
  name: string
  everywhere: boolean
  workspaces: Array<{ id: string; name: string }>
  repositories: Array<{ id: string; name: string }>
  endsAt: Date | null
  isShared: boolean
  version: number
  createdAt: Date
  updatedAt: Date
  usedAt: Date | null
}

/** All of a person, or the one of this name. */
export async function ownSecrets(tx: OrgTx, userId: string, now: Date, name: string | null = null): Promise<OwnRow[]> {
  return [...await tx.named('personal_secrets.own')<OwnRow>`
    select s.id, s.name, s.everywhere, s.ends_at as "endsAt", s.version, s.created_at as "createdAt", s.updated_at as "updatedAt", s.used_at as "usedAt", ${sharedName(tx, tx.fragment`s.name`, now)} as "isShared",
      coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'name', left(w.name, 600)) order by lower(w.name), w.id)
        from personal_secret_places p join workspaces w on w.org_id = p.org_id and w.id = p.workspace_id and ${isLive(tx, tx.fragment`w`)} where p.org_id = s.org_id and p.secret_id = s.id), '[]'::jsonb) as workspaces,
      coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', left(${repositoryName(tx, tx.fragment`r`)}, 600)) order by lower(r.full_name), r.id)
        from personal_secret_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null where p.org_id = s.org_id and p.secret_id = s.id), '[]'::jsonb) as repositories
    from personal_secrets s where s.org_id = ${tx.orgId} and s.user_id = ${userId} and (${name}::text is null or s.name = ${name}) order by s.name`]
}

/** One writer at a time for one person: they are counted, and their values together have a limit. */
export const lockOwn = (tx: OrgTx, userId: string) => tx.named('personal_secrets.lock')`select pg_advisory_xact_lock(hashtextextended(${`personal-secrets:${tx.orgId}:${userId}`}, 0))`

export async function findOwn(tx: OrgTx, userId: string, name: string): Promise<{ id: string; version: number; bytes: number } | null> {
  const [row] = await tx.named('personal_secrets.find')<{ id: string; version: number; bytes: number }>`
    select id, version, value_bytes as bytes from personal_secrets where org_id = ${tx.orgId} and user_id = ${userId} and name = ${name} for update`
  return row ?? null
}

export async function amountOf(tx: OrgTx, userId: string): Promise<{ n: number; bytes: number }> {
  const [row] = await tx.named('personal_secrets.amount')<{ n: number; bytes: number }>`
    select count(*)::int as n, coalesce(sum(value_bytes), 0)::int as bytes from personal_secrets where org_id = ${tx.orgId} and user_id = ${userId}`
  return row!
}

export interface NewValue {
  sealed: Uint8Array
  bytes: number
}

export async function insertOwn(tx: OrgTx, o: { id: string; userId: string; name: string; value: NewValue; everywhere: boolean; endsAt: Date | null; at: Date }): Promise<void> {
  await tx.named('personal_secrets.insert')`
    insert into personal_secrets (org_id, id, user_id, name, value_encrypted, value_bytes, everywhere, ends_at, created_at, updated_at)
    values (${tx.orgId}, ${o.id}, ${o.userId}, ${o.name}, ${o.value.sealed}, ${o.value.bytes}, ${o.everywhere}, ${o.endsAt}, ${o.at}, ${o.at})`
}

/** Without a value the one that is there stays. */
export async function changeOwn(tx: OrgTx, id: string, o: { value: NewValue | null; everywhere: boolean; endsAt: Date | null; at: Date }): Promise<void> {
  await tx.named('personal_secrets.change')`
    update personal_secrets set everywhere = ${o.everywhere}, ends_at = ${o.endsAt}, updated_at = ${o.at}, version = version + 1
      ${o.value ? tx.fragment`, value_encrypted = ${o.value.sealed}, value_bytes = ${o.value.bytes}` : tx.fragment``}
    where org_id = ${tx.orgId} and id = ${id}`
}

/** The first workspace or repository that the person cannot have it for: one that is not there, or a workspace that they do not work in. */
export async function wrongPlace(tx: OrgTx, userId: string, workspaceIds: readonly string[], repositoryIds: readonly string[]): Promise<'workspaceIds' | 'repositoryIds' | null> {
  const workspaces = workspaceIds.length === 0 ? [] : await tx.named('personal_secrets.workspaces')<{ role: WorkspaceRole; who: Standing }>`
    select a.role, ${standingOfRow(tx)} as who from workspace_access a join memberships m on m.org_id = a.org_id and m.user_id = a.user_id join workspaces w on w.org_id = a.org_id and w.id = a.workspace_id
    where a.org_id = ${tx.orgId} and a.user_id = ${userId} and a.workspace_id = any(${uuidArray(workspaceIds)}::uuid[]) and ${isLive(tx, tx.fragment`w`)}`
  if (workspaces.filter((w) => worksThere(placeIn(w.role, w.who))).length < workspaceIds.length) return 'workspaceIds'
  const [repositories] = await tx.named('personal_secrets.repositories')<{ n: number }>`
    select count(*)::int as n from repositories r where r.org_id = ${tx.orgId} and r.id = any(${uuidArray(repositoryIds)}::uuid[]) and r.removed_at is null`
  return repositories!.n < repositoryIds.length ? 'repositoryIds' : null
}

export async function putPlaces(tx: OrgTx, secretId: string, workspaceIds: readonly string[], repositoryIds: readonly string[]): Promise<void> {
  await tx.named('personal_secrets.places_clear')`delete from personal_secret_places where org_id = ${tx.orgId} and secret_id = ${secretId}`
  await tx.named('personal_secrets.places_put')`
    insert into personal_secret_places (org_id, secret_id, workspace_id, repository_id)
      select ${tx.orgId}::uuid, ${secretId}::uuid, x, null::uuid from unnest(${uuidArray(workspaceIds)}::uuid[]) x
      union all select ${tx.orgId}::uuid, ${secretId}::uuid, null::uuid, x from unnest(${uuidArray(repositoryIds)}::uuid[]) x`
}

/** The person is not in the workspace any more: nothing of theirs is for it, also when they come back. A place that is only closed (CTL-5) comes back as it was. */
export async function forgetPlaces(tx: OrgTx, places: readonly InWorkspace[]): Promise<void> {
  if (places.length === 0) return
  const list = (of: keyof InWorkspace) => `{${places.map((p) => p[of]).join(',')}}`
  await tx.named('personal_secrets.place_forget')`
    delete from personal_secret_places p using personal_secrets s, unnest(${list('workspaceId')}::uuid[], ${list('userId')}::uuid[]) l(workspace_id, user_id)
    where p.org_id = ${tx.orgId} and p.workspace_id = l.workspace_id and s.org_id = p.org_id and s.id = p.secret_id and s.user_id = l.user_id
      and not exists (select 1 from workspace_access_held h where h.org_id = p.org_id and h.workspace_id = p.workspace_id and h.user_id = s.user_id)`
}

/** What a workspace was for a person's secrets, another one is too from now on (MCH-4, "Start fresh"). */
export async function copyPlaces(tx: OrgTx, fromId: string, toId: string): Promise<void> {
  await tx.named('personal_secrets.places_copy')`
    insert into personal_secret_places (org_id, secret_id, workspace_id)
      select p.org_id, p.secret_id, ${toId} from personal_secret_places p join personal_secrets s on s.org_id = p.org_id and s.id = p.secret_id
        join workspace_access a on a.org_id = s.org_id and a.workspace_id = ${toId} and a.user_id = s.user_id
      where p.org_id = ${tx.orgId} and p.workspace_id = ${fromId}
    on conflict do nothing`
}

export async function deleteOwn(tx: OrgTx, which: { id: string } | { userId: string; name: string }): Promise<{ id: string; name: string; userId: string } | null> {
  const is = 'id' in which ? tx.fragment`id = ${which.id}` : tx.fragment`user_id = ${which.userId} and name = ${which.name}`
  const [row] = await tx.named('personal_secrets.delete')<{ id: string; name: string; userId: string }>`
    delete from personal_secrets where org_id = ${tx.orgId} and ${is} returning id, name, user_id as "userId"`
  return row ?? null
}

// ── for administrators ───────────────────────────────────────────────────────

export interface ListedRow extends Pick<OwnRow, 'id' | 'name' | 'everywhere' | 'endsAt' | 'isShared' | 'createdAt' | 'updatedAt' | 'usedAt'> {
  userId: string
  personName: string
  email: string
  workspaces: number
  repositories: number
}

export async function listAll(tx: OrgTx, { q, limit, after, now }: { q: string | undefined; limit: number; after: readonly [string, string] | null; now: Date }): Promise<{ rows: ListedRow[]; total: number }> {
  const found = tx.fragment`and ${holdsWords(tx, tx.fragment`concat_ws(' ', s.name, u.display_name, u.primary_email)`, q)}`
  const from = tx.fragment`from personal_secrets s join users u on u.id = s.user_id where s.org_id = ${tx.orgId} ${found}`
  const rows = await tx.named('personal_secrets.list')<ListedRow>`
    select s.id, s.name, s.everywhere, s.ends_at as "endsAt", s.created_at as "createdAt", s.updated_at as "updatedAt", s.used_at as "usedAt", ${sharedName(tx, tx.fragment`s.name`, now)} as "isShared",
      s.user_id as "userId", left(coalesce(u.display_name, ''), 200) as "personName", coalesce(u.primary_email::text, '') as email,
      (select count(*)::int from personal_secret_places p join workspaces w on w.org_id = p.org_id and w.id = p.workspace_id and ${isLive(tx, tx.fragment`w`)} where p.org_id = s.org_id and p.secret_id = s.id) as workspaces,
      (select count(*)::int from personal_secret_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null where p.org_id = s.org_id and p.secret_id = s.id) as repositories
    ${from} ${after ? tx.fragment`and (s.name, s.id) > (${after[0]}, ${after[1]}::uuid)` : tx.fragment``}
    order by s.name, s.id limit ${limit}`
  const [count] = await tx.named('personal_secrets.total')<{ n: number }>`select count(*)::int as n ${from}`
  return { rows: [...rows], total: count!.n }
}

// ── for the workspaces ───────────────────────────────────────────────────────

export interface HereRow {
  id: string
  userId: string
  name: string
  version: number
  endsAt: Date | null
}

/** Every secret that counts in the workspace now, of whoever may work there: who is on its list, is a member, and can sign in. */
export async function secretsHere(tx: OrgTx, workspaceId: string, now: Date, userId: string | null = null): Promise<HereRow[]> {
  const rows = await tx.named('personal_secrets.here')<HereRow & { role: WorkspaceRole; who: Standing }>`
    select s.id, s.user_id as "userId", s.name, s.version, s.ends_at as "endsAt", a.role, ${standingOfRow(tx)} as who
    from personal_secrets s
      join workspaces w on w.org_id = s.org_id and w.id = ${workspaceId} and ${isLive(tx, tx.fragment`w`)}
      join workspace_access a on a.org_id = s.org_id and a.workspace_id = w.id and a.user_id = s.user_id
      join memberships m on m.org_id = s.org_id and m.user_id = s.user_id
      join users u on u.id = s.user_id and u.deleted_at is null and u.disabled_at is null
    where s.org_id = ${tx.orgId} and (${userId}::uuid is null or s.user_id = ${userId}::uuid) and (s.ends_at is null or s.ends_at > ${now})
      and (s.everywhere or exists (
        select 1 from personal_secret_places p where p.org_id = s.org_id and p.secret_id = s.id and (p.workspace_id = w.id or exists (
          select 1 from workspace_repositories x join repositories r on r.org_id = x.org_id and r.id = x.repository_id and r.removed_at is null
          where x.org_id = p.org_id and x.workspace_id = w.id and x.repository_id = p.repository_id))))
    order by s.user_id, s.name`
  return rows.flatMap(({ role, who, ...row }) => (worksThere(placeIn(role, who)) ? [row] : []))
}

/** The names that the commands of the workspace have whoever runs them: its own, and those of the organisation. */
export async function namesOfWorkspace(tx: OrgTx, workspaceId: string, now: Date): Promise<Set<string>> {
  const rows = await tx.named('personal_secrets.taken_names')<{ name: string }>`
    select distinct name from secrets where org_id = ${tx.orgId} and (expires_at is null or expires_at > ${now})
      and ((scope = 'org' and share_with_workspaces) or (scope = 'workspace' and workspace_id = ${workspaceId}))`
  return new Set(rows.map((row) => row.name))
}

export async function sealedValues(tx: OrgTx, ids: readonly string[], now: Date): Promise<Array<{ id: string; name: string; sealed: Uint8Array }>> {
  if (ids.length === 0) return []
  await tx.named('personal_secrets.used')`
    update personal_secrets set used_at = ${now} where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) and (used_at is null or used_at < ${new Date(now.getTime() - 60_000)})`
  return [...await tx.named('personal_secrets.values')<{ id: string; name: string; sealed: Uint8Array }>`
    select id, name, value_encrypted as sealed from personal_secrets where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[]) order by name`]
}
