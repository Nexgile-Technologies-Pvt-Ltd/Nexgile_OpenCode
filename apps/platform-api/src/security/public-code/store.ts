/** The rows of the check of public code (SCN-7), in the organisation's transaction. The key of the outside service is read by `keyOf` alone, to ask it. */
import type { Db, OrgTx } from '@nexgile/db'
import { PUBLIC_CODE_RULES, type PublicCodeCheck, type PublicCodeHit, type PublicCodeRules, type PublicCodeState, type PublicCodeWhy } from '@nexgile/platform-client'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { ServiceProblem } from './outside.ts'

const LABEL = 'public-code-service'

export interface SettingsRow {
  isOn: boolean
  rules: PublicCodeRules
  waitsForCheck: boolean
  allowed: string[]
  serviceAddress: string | null
  hasKey: boolean
  serviceAgreedBy: string | null
  serviceAgreedByName: string | null
  serviceAgreedAt: Date | null
  serviceProblem: ServiceProblem | null
  version: number
  changedAt: Date | null
}

const NOTHING_CHOSEN: SettingsRow = {
  isOn: false, rules: PUBLIC_CODE_RULES, waitsForCheck: false, allowed: [], serviceAddress: null, hasKey: false, serviceAgreedBy: null, serviceAgreedByName: null, serviceAgreedAt: null, serviceProblem: null, version: 0, changedAt: null,
}

export async function readSettings(tx: OrgTx, { lock = false } = {}): Promise<SettingsRow> {
  // the row of the organisation is held, so that two people who both write the first settings do so one after the other
  if (lock) await tx.named('public_code.settings_lock')`select 1 from organizations where id = ${tx.orgId} for no key update`
  const [row] = await tx.named('public_code.settings')<SettingsRow>`
    select s.is_on as "isOn", s.rules, s.waits_for_check as "waitsForCheck", s.allowed, s.service_address as "serviceAddress", s.service_key is not null as "hasKey", s.service_agreed_by as "serviceAgreedBy",
      u.display_name as "serviceAgreedByName", s.service_agreed_at as "serviceAgreedAt", s.service_problem as "serviceProblem", s.version, s.changed_at as "changedAt"
    from public_code_settings s left join users u on u.id = s.service_agreed_by where s.org_id = ${tx.orgId}`
  return row ?? NOTHING_CHOSEN
}

export type SettingsToKeep = Pick<SettingsRow, 'isOn' | 'rules' | 'waitsForCheck' | 'allowed'>

export async function putSettings(tx: OrgTx, s: SettingsToKeep, by: { userId: string | null; at: Date }): Promise<void> {
  await tx.named('public_code.put_settings')`
    insert into public_code_settings (org_id, is_on, rules, waits_for_check, allowed, changed_by, changed_at)
    values (${tx.orgId}, ${s.isOn}, ${JSON.stringify(s.rules)}::text::jsonb, ${s.waitsForCheck}, ${JSON.stringify(s.allowed)}::text::jsonb, ${by.userId}, ${by.at})
    on conflict (org_id) do update set is_on = excluded.is_on, rules = excluded.rules, waits_for_check = excluded.waits_for_check, allowed = excluded.allowed,
      changed_by = excluded.changed_by, changed_at = excluded.changed_at, version = public_code_settings.version + 1`
}

/** `key` undefined: the one that is kept stays. */
export async function putService(tx: OrgTx, encrypt: EncryptForOrg, service: { address: string; key: string | null | undefined }, by: { userId: string; at: Date }): Promise<void> {
  const key = service.key ? packEncrypted(await encrypt(tx, { label: LABEL, id: tx.orgId }, service.key)) : null
  await tx.named('public_code.put_service')`
    insert into public_code_settings (org_id, rules, service_address, service_key, service_agreed_by, service_agreed_at, changed_by, changed_at)
    values (${tx.orgId}, ${JSON.stringify(PUBLIC_CODE_RULES)}::text::jsonb, ${service.address}, ${key}, ${by.userId}, ${by.at}, ${by.userId}, ${by.at})
    on conflict (org_id) do update set service_address = excluded.service_address, service_key = case when ${service.key === undefined} then public_code_settings.service_key else excluded.service_key end,
      service_agreed_by = excluded.service_agreed_by, service_agreed_at = excluded.service_agreed_at, service_problem = null,
      changed_by = excluded.changed_by, changed_at = excluded.changed_at, version = public_code_settings.version + 1`
}

export async function removeService(tx: OrgTx, by: { userId: string; at: Date }): Promise<void> {
  await tx.named('public_code.remove_service')`
    update public_code_settings set service_address = null, service_key = null, service_agreed_by = null, service_agreed_at = null, service_problem = null, changed_by = ${by.userId}, changed_at = ${by.at}, version = version + 1
    where org_id = ${tx.orgId}`
}

/** What the service answered last, for the page. An answer for an address that is not the one any more says nothing. */
export async function putServiceProblem(tx: OrgTx, address: string, problem: ServiceProblem | null): Promise<void> {
  await tx.named('public_code.service_problem')`
    update public_code_settings set service_problem = ${problem} where org_id = ${tx.orgId} and service_address = ${address} and service_problem is distinct from ${problem}`
}

export async function keyOf(tx: OrgTx, decrypt: DecryptForOrg): Promise<string | null> {
  const [row] = await tx.named('public_code.service_key')<{ encrypted: Uint8Array | null }>`select service_key as encrypted from public_code_settings where org_id = ${tx.orgId}`
  return row?.encrypted ? new TextDecoder().decode(await decrypt(tx, { label: LABEL, id: tx.orgId }, unpackEncrypted(new Uint8Array(row.encrypted)))) : null
}

/** A repository that is checked out in this workspace. */
export async function repositoryIn(tx: OrgTx, workspaceId: string, repositoryId: string): Promise<{ id: string } | null> {
  const [row] = await tx.named('public_code.workspace_repository')<{ id: string }>`
    select r.id from workspace_repositories wr join workspaces w on w.org_id = wr.org_id and w.id = wr.workspace_id and w.state not in ('deleting', 'deleted')
    join repositories r on r.org_id = wr.org_id and r.id = wr.repository_id and r.removed_at is null
    where wr.org_id = ${tx.orgId} and wr.workspace_id = ${workspaceId} and wr.repository_id = ${repositoryId}`
  return row ?? null
}

export interface CheckToKeep {
  id: string
  repositoryId: string
  workspaceId: string | null
  branch: string
  commit: string | null
  pullRequest: { number: number; url: string } | null
  contentKey: string
  state: PublicCodeState
  whys: PublicCodeWhy[]
  outcome: PublicCodeCheck['outcome']
  hits: PublicCodeHit[]
  lines: number
  files: number
  setMade: string | null
  service: string | null
}

/** One row for one question: the same new lines of a branch with the same rules, set and service. Asked again, the newest answer stands. Returns its id. */
export async function putCheck(tx: OrgTx, c: CheckToKeep, at: Date): Promise<string> {
  const [row] = await tx.named('public_code.put_check')<{ id: string }>`
    insert into public_code_checks (org_id, id, repository_id, workspace_id, branch, commit_sha, pr_number, pr_url, content_key, state, whys, outcome, hits, lines, files, set_made, service, created_at, updated_at)
    values (${tx.orgId}, ${c.id}, ${c.repositoryId}, ${c.workspaceId}, ${c.branch}, ${c.commit}, ${c.pullRequest?.number ?? null}, ${c.pullRequest?.url ?? null}, ${c.contentKey}, ${c.state}, ${JSON.stringify(c.whys)}::text::jsonb, ${c.outcome},
      ${JSON.stringify(c.hits)}::text::jsonb, ${c.lines}, ${c.files}, ${c.setMade}, ${c.service}, ${at}, ${at})
    on conflict (org_id, repository_id, branch, content_key) do update set
      workspace_id = excluded.workspace_id, state = excluded.state, whys = excluded.whys, outcome = excluded.outcome, hits = excluded.hits, set_made = excluded.set_made, service = excluded.service, updated_at = excluded.updated_at,
      commit_sha = coalesce(excluded.commit_sha, public_code_checks.commit_sha), pr_number = coalesce(excluded.pr_number, public_code_checks.pr_number), pr_url = coalesce(excluded.pr_url, public_code_checks.pr_url)
    returning id`
  return row!.id
}

export interface CheckRow extends Omit<CheckToKeep, 'pullRequest' | 'contentKey' | 'workspaceId'> {
  fullName: string
  prNumber: number | null
  prUrl: string | null
  createdAt: Date
  /** With microseconds, for the next page. */
  us: string
}

const CHECK = (tx: OrgTx) => tx.fragment`c.id, c.repository_id as "repositoryId", r.full_name as "fullName", c.branch, c.commit_sha as commit, c.pr_number as "prNumber", c.pr_url as "prUrl", c.state, c.whys, c.outcome, c.hits,
  c.lines, c.files, c.set_made as "setMade", c.service, c.created_at as "createdAt", (extract(epoch from c.created_at) * 1000000)::bigint::text as us`

export interface CheckFilter {
  show: 'all' | 'hits' | 'not_checked'
  repositoryId?: string | undefined
  q?: string | undefined
  /** Null: every repository. */
  open: readonly string[] | null
  before?: { us: string; id: string } | null
  limit: number
}

const uuids = (ids: readonly string[]): string => `{${ids.join(',')}}`
const like = (text: string): string => `%${text.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`

export async function readChecks(tx: OrgTx, f: CheckFilter): Promise<CheckRow[]> {
  return [...await tx.named('public_code.checks')<CheckRow>`
    select ${CHECK(tx)} from public_code_checks c join repositories r on r.org_id = c.org_id and r.id = c.repository_id
    where c.org_id = ${tx.orgId}
      and ${f.open === null ? tx.fragment`true` : tx.fragment`c.repository_id = any(${uuids(f.open)}::uuid[])`}
      and ${f.repositoryId ? tx.fragment`c.repository_id = ${f.repositoryId}` : tx.fragment`true`}
      and ${f.show === 'hits' ? tx.fragment`c.hits <> '[]'::jsonb` : f.show === 'not_checked' ? tx.fragment`c.state <> 'checked'` : tx.fragment`true`}
      and ${f.q ? tx.fragment`(lower(c.branch) like ${like(f.q)} or lower(r.full_name) like ${like(f.q)} or exists (
        select 1 from jsonb_array_elements(c.hits) h where lower(concat_ws(' ', h->>'path', h #>> '{project,name}', h #>> '{project,version}', h #>> '{project,licence}', h->>'theirPath')) like ${like(f.q)}
          or exists (select 1 from jsonb_array_elements(h->'also') a where lower(concat_ws(' ', a->>'name', a->>'version', a->>'licence')) like ${like(f.q)})))` : tx.fragment`true`}
      and ${f.before ? tx.fragment`(c.created_at, c.id) < (to_timestamp(${f.before.us}::numeric / 1000000), ${f.before.id}::uuid)` : tx.fragment`true`}
    order by c.created_at desc, c.id desc limit ${f.limit}`]
}

/** The repositories that have a check. */
export async function checkedRepositories(tx: OrgTx): Promise<string[]> {
  return (await tx.named('public_code.repositories')<{ id: string }>`
    select r.id from repositories r where r.org_id = ${tx.orgId} and exists (select 1 from public_code_checks c where c.org_id = r.org_id and c.repository_id = r.id)`).map((r) => r.id)
}

export async function countChecks(tx: OrgTx, open: readonly string[] | null, since: Date): Promise<{ checks: number; withHits: number; notChecked: number }> {
  const [row] = await tx.named('public_code.counts')<{ checks: number; withHits: number; notChecked: number }>`
    select count(*)::int as checks, count(*) filter (where hits <> '[]'::jsonb)::int as "withHits", count(*) filter (where state <> 'checked')::int as "notChecked"
    from public_code_checks where org_id = ${tx.orgId} and created_at > ${since} and ${open === null ? tx.fragment`true` : tx.fragment`repository_id = any(${uuids(open)}::uuid[])`}`
  return row!
}

/** The hits of a check that this workspace made, held for a change. */
export async function hitsHeld(tx: OrgTx, workspaceId: string, id: string): Promise<PublicCodeHit[] | null> {
  const [row] = await tx.named('public_code.hits')<{ hits: PublicCodeHit[] }>`select hits from public_code_checks where org_id = ${tx.orgId} and id = ${id} and workspace_id = ${workspaceId} for update`
  return row?.hits ?? null
}
export async function putHits(tx: OrgTx, id: string, hits: readonly PublicCodeHit[], pullRequest: { number: number; url: string } | null): Promise<void> {
  await tx.named('public_code.put_hits')`
    update public_code_checks set hits = ${JSON.stringify(hits)}::text::jsonb, pr_number = coalesce(${pullRequest?.number ?? null}, pr_number), pr_url = coalesce(${pullRequest?.url ?? null}, pr_url)
    where org_id = ${tx.orgId} and id = ${id}`
}

export const CHECKS_KEPT_DAYS = 3 * 365
/** What a legal department may still ask for is kept for three years. */
export async function forgetOldChecks(db: Db, now: number): Promise<number> {
  return db.system(
    'retention.sweep',
    async (tx) => {
      const [gone] = await tx.named('public_code.forget_old')<{ n: number }>`
        with gone as (delete from public_code_checks where created_at < ${new Date(now - CHECKS_KEPT_DAYS * 86_400_000)} returning 1) select count(*)::int as n from gone`
      return gone?.n ?? 0
    },
    { name: 'public_code.forget_old' },
  )
}
