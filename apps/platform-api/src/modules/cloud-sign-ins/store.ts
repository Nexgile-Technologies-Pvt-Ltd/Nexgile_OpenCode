/** The sign-ins to cloud accounts in the database (MCH-13; migration 0761_cloud_sign_ins.sql). Every function runs in the organisation's transaction. */
import type { OrgTx, SqlFragment, Tx } from '@nexgile/db'
import { audienceOf, CLOUD_SIGN_IN_LIMITS as L, CloudSettings, type CloudSignIn } from '@nexgile/platform-client'
import { uuidArray } from '../../notifications/preferences.ts'

/** Names of a cloud that a newer version wrote and this one does not know: the sign-in counts nowhere here, and the page says what it is. */
const settingsIn = (stored: unknown): CloudSettings => {
  const known = CloudSettings.safeParse(stored)
  return known.success ? known.data : { cloud: 'other' }
}

/**
 * How a repository is called in a token: `acme/shop` for github.com, and with the host in front for every other one (`gitlab.com/acme/shop`), so that nobody
 * gets the rights of a repository by making one of the same name elsewhere. No name at GitHub begins like a host.
 */
export const repositoryName = (tx: OrgTx, r: SqlFragment): SqlFragment =>
  tx.fragment`(case when ${r}.html_url ~* '^https://github[.]com/' then '' else coalesce(lower(substring(${r}.html_url from '^https?://([^/@?#]+)/')) || '/', '') end || ${r}.full_name)`

interface Row extends Omit<CloudSignIn, 'settings' | 'updatedAt' | 'updatedBy' | 'lastUsedAt'> {
  settings: unknown
  updatedAt: Date
  updatedById: string | null
  updatedByName: string | null
  lastUsedAt: Date | null
}

export async function listSignIns(tx: OrgTx, now: number, id: string | null = null): Promise<CloudSignIn[]> {
  const since = new Date(now - L.usedDays * 86_400_000)
  const rows = await tx.named('cloud_sign_ins.list')<Row>`
    select s.id::text as id, s.name, s.settings, s.audience, s.minutes, s.outside, s.version, s.updated_at as "updatedAt", s.updated_by::text as "updatedById",
      left(coalesce(nullif(trim(u.display_name), ''), u.primary_email::text, ''), 200) as "updatedByName",
      coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', left(${repositoryName(tx, tx.fragment`r`)}, 600), 'branch', left(coalesce(r.default_branch, 'main'), 255)) order by lower(r.full_name), r.id)
        from cloud_sign_in_places p join repositories r on r.org_id = p.org_id and r.id = p.repository_id where p.org_id = s.org_id and p.sign_in_id = s.id), '[]'::jsonb) as repositories,
      coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'name', left(t.name::text, 200)) order by lower(t.name::text), t.id)
        from cloud_sign_in_places p join org_rule_sets t on t.org_id = p.org_id and t.id = p.rule_set_id where p.org_id = s.org_id and p.sign_in_id = s.id), '[]'::jsonb) as "ruleSets",
      used.last as "lastUsedAt", coalesce(used.n, 0)::int as threads
    from cloud_sign_ins s left join users u on u.id = s.updated_by
      left join (select sign_in_id, max(last_at) as last, count(*) filter (where thread <> '') as n from cloud_sign_in_uses where org_id = ${tx.orgId} and last_at > ${since} group by sign_in_id) used on used.sign_in_id = s.id
    where s.org_id = ${tx.orgId} and (${id}::uuid is null or s.id = ${id}::uuid)
    order by s.name, s.id`
  return rows.map(({ updatedById, updatedByName, ...row }) => ({
    ...row,
    settings: settingsIn(row.settings),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: updatedById ? { id: updatedById, name: updatedByName ?? '' } : null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  }))
}

export interface SignInRow {
  id: string
  name: string
  settings: CloudSettings
  audience: string
  minutes: number
  outside: boolean
  version: number
}
export type SignInWords = Omit<SignInRow, 'id' | 'version'>

export async function holdSignIn(tx: OrgTx, id: string): Promise<SignInRow | null> {
  const [row] = await tx.named('cloud_sign_ins.hold')<Omit<SignInRow, 'settings'> & { settings: unknown }>`
    select id::text as id, name, settings, audience, minutes, outside, version from cloud_sign_ins where org_id = ${tx.orgId} and id = ${id} for update`
  return row ? { ...row, settings: settingsIn(row.settings) } : null
}

export const countSignIns = async (tx: OrgTx): Promise<number> => (await tx.named('cloud_sign_ins.count')<{ n: number }>`select count(*)::int as n from cloud_sign_ins where org_id = ${tx.orgId}`)[0]!.n

export async function insertSignIn(tx: OrgTx, id: string, to: SignInWords, by: string | null, at: Date): Promise<void> {
  await tx.named('cloud_sign_ins.insert')`
    insert into cloud_sign_ins (org_id, id, name, settings, audience, minutes, outside, created_by, created_at, updated_by, updated_at)
    values (${tx.orgId}, ${id}, ${to.name}, ${to.settings}::jsonb, ${to.audience}, ${to.minutes}, ${to.outside}, ${by}, ${at}, ${by}, ${at})`
}

export async function saveSignIn(tx: OrgTx, id: string, to: SignInWords, by: string | null, at: Date): Promise<void> {
  await tx.named('cloud_sign_ins.save')`
    update cloud_sign_ins set name = ${to.name}, settings = ${to.settings}::jsonb, audience = ${to.audience}, minutes = ${to.minutes}, outside = ${to.outside}, version = version + 1, updated_by = ${by}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${id}`
}

export async function deleteSignIn(tx: OrgTx, id: string): Promise<void> {
  await tx.named('cloud_sign_ins.delete')`delete from cloud_sign_ins where org_id = ${tx.orgId} and id = ${id}`
}

export interface Places {
  repositoryIds: readonly string[]
  ruleSetIds: readonly string[]
}

export async function placesOf(tx: OrgTx, id: string): Promise<Places> {
  const rows = await tx.named('cloud_sign_ins.places')<{ repository: string | null; ruleSet: string | null }>`
    select repository_id::text as repository, rule_set_id::text as "ruleSet" from cloud_sign_in_places where org_id = ${tx.orgId} and sign_in_id = ${id} order by 1, 2`
  return { repositoryIds: rows.flatMap((row) => row.repository ?? []), ruleSetIds: rows.flatMap((row) => row.ruleSet ?? []) }
}

/** For whom the tokens of the other sign-ins are, and whether sets of rules open them. */
export async function otherAudiences(tx: OrgTx, id: string): Promise<Array<{ name: string; audience: string | null; cloud: CloudSettings['cloud']; forRules: boolean }>> {
  const rows = await tx.named('cloud_sign_ins.audiences')<{ name: string; settings: unknown; audience: string; forRules: boolean }>`
    select s.name, s.settings, s.audience, exists (select 1 from cloud_sign_in_places p where p.org_id = s.org_id and p.sign_in_id = s.id and p.rule_set_id is not null) as "forRules"
    from cloud_sign_ins s where s.org_id = ${tx.orgId} and s.id <> ${id} order by s.name, s.id`
  return rows.map(({ name, forRules, ...row }) => ({ name, forRules, audience: audienceOf({ audience: row.audience, settings: settingsIn(row.settings) }), cloud: settingsIn(row.settings).cloud }))
}

/** The first of them that the organisation does not have (any more). */
export async function missingPlace(tx: OrgTx, { repositoryIds, ruleSetIds }: Places): Promise<{ kind: 'repository' | 'rule_set'; id: string } | null> {
  const rows = await tx.named('cloud_sign_ins.missing')<{ kind: 'repository' | 'rule_set'; id: string }>`
    select 'repository' as kind, x::text as id from unnest(${uuidArray(repositoryIds)}::uuid[]) x where not exists (select 1 from repositories r where r.org_id = ${tx.orgId} and r.id = x and r.removed_at is null)
    union all
    select 'rule_set', x::text from unnest(${uuidArray(ruleSetIds)}::uuid[]) x where not exists (select 1 from org_rule_sets t where t.org_id = ${tx.orgId} and t.id = x)
    limit 1`
  return rows[0] ?? null
}

export async function putPlaces(tx: OrgTx, id: string, { repositoryIds, ruleSetIds }: Places): Promise<void> {
  await tx.named('cloud_sign_ins.places_clear')`
    delete from cloud_sign_in_places where org_id = ${tx.orgId} and sign_in_id = ${id}
      and not coalesce(repository_id = any(${uuidArray(repositoryIds)}::uuid[]), false) and not coalesce(rule_set_id = any(${uuidArray(ruleSetIds)}::uuid[]), false)`
  await tx.named('cloud_sign_ins.places_put')`
    insert into cloud_sign_in_places (org_id, sign_in_id, repository_id, rule_set_id)
      select ${tx.orgId}::uuid, ${id}::uuid, x, null::uuid from unnest(${uuidArray(repositoryIds)}::uuid[]) x
      union all select ${tx.orgId}::uuid, ${id}::uuid, null, x from unnest(${uuidArray(ruleSetIds)}::uuid[]) x
    on conflict do nothing`
}

/** What counts for the work in one repository under these sets of rules, by name. */
export async function signInsFor(tx: OrgTx, { repositoryId, ruleSetIds }: { repositoryId: string | null; ruleSetIds: readonly string[] }): Promise<SignInRow[]> {
  const rows = await tx.named('cloud_sign_ins.for')<Omit<SignInRow, 'settings'> & { settings: unknown }>`
    select s.id::text as id, s.name, s.settings, s.audience, s.minutes, s.outside, s.version from cloud_sign_ins s
    where s.org_id = ${tx.orgId} and exists (select 1 from cloud_sign_in_places p where p.org_id = s.org_id and p.sign_in_id = s.id
      and (p.repository_id = ${repositoryId}::uuid or p.rule_set_id = any(${uuidArray(ruleSetIds)}::uuid[])))
    order by s.name, s.id`
  return rows.map((row) => ({ ...row, settings: settingsIn(row.settings) }))
}

/** Which sign-ins can count for some work of a workspace, with their versions, as one text. */
export async function signInsOfWorkspace(tx: OrgTx, workspaceId: string): Promise<string> {
  const rows = await tx.named('cloud_sign_ins.workspace')<{ said: string }>`
    select coalesce(string_agg(s.id::text || ':' || s.version, ',' order by s.id), '') as said from cloud_sign_ins s
    where s.org_id = ${tx.orgId} and exists (select 1 from cloud_sign_in_places p where p.org_id = s.org_id and p.sign_in_id = s.id
      and (p.rule_set_id is not null or exists (select 1 from workspace_repositories w where w.org_id = p.org_id and w.workspace_id = ${workspaceId} and w.repository_id = p.repository_id)))`
  return rows[0]!.said
}

/** Notes a token. True: the chat or thread had none of this sign-in, or one with another subject. Null: the sign-in is gone. */
export async function noteUse(tx: OrgTx, use: { signInId: string; workspaceId: string; thread: string; subject: string; at: Date }): Promise<boolean | null> {
  const [row] = await tx.named('cloud_sign_ins.use')<{ isNew: boolean }>`
    with was as (select subject from cloud_sign_in_uses where org_id = ${tx.orgId} and sign_in_id = ${use.signInId} and workspace_id = ${use.workspaceId} and thread = ${use.thread})
    insert into cloud_sign_in_uses (org_id, sign_in_id, workspace_id, thread, subject, first_at, last_at)
      select s.org_id, s.id, ${use.workspaceId}::uuid, ${use.thread}::text, ${use.subject}::text, ${use.at}::timestamptz, ${use.at}::timestamptz from cloud_sign_ins s where s.org_id = ${tx.orgId} and s.id = ${use.signInId} for key share of s
    on conflict (org_id, sign_in_id, workspace_id, thread) do update set subject = excluded.subject, last_at = greatest(cloud_sign_in_uses.last_at, excluded.last_at)
    returning (select subject from was) is distinct from ${use.subject} as "isNew"`
  return row ? row.isNew : null
}

export const nameOf = async (tx: OrgTx, userId: string): Promise<string> =>
  (await tx.named('cloud_sign_ins.person')<{ name: string }>`select left(coalesce(nullif(trim(display_name), ''), primary_email::text, ''), 200) as name from users where id = ${userId}`)[0]?.name ?? ''

/** What nobody asks for any more: the page counts the last 30 days. */
export async function forgetUses(tx: Tx, now: number, batch: number): Promise<number> {
  const gone = await tx.named('cloud_sign_ins.forget')`
    delete from cloud_sign_in_uses where ctid = any(array(select ctid from cloud_sign_in_uses where last_at < ${new Date(now - L.usedDays * 86_400_000)} limit ${batch} for update skip locked)) returning 1`
  return gone.length
}
