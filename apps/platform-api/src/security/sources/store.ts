/** The rows of the scanners that an organisation reads (SCN-3), in its transaction. The key of a scanner is read by `keyOf` alone, to ask it. */
import type { OrgTx } from '@nexgile/db'
import { type DecryptForOrg, type EncryptForOrg, packEncrypted, unpackEncrypted } from '../../notifications/email-data.ts'
import type { ThereProject, ThereState } from './scanner.ts'

const LABEL = 'security-source'
export type SourceKind = 'github' | 'gitlab' | 'sonarqube' | 'snyk' | 'pipeline'
/** Those whose projects are the repositories of the organisation themselves. */
export const isByRepository = (kind: SourceKind): boolean => kind === 'github' || kind === 'gitlab' || kind === 'pipeline'
export const REPOSITORY_HOSTS: Readonly<Partial<Record<SourceKind, readonly string[]>>> = { github: ['github'], gitlab: ['gitlab'], pipeline: ['github', 'gitlab'] }

export interface SourceRow {
  id: string
  kind: SourceKind
  name: string
  address: string | null
  account: string | null
  /** `result`: what the files of a pipeline are called. */
  settings: { result?: string }
  hasKey: boolean
  takesNew: boolean
  writesBack: boolean
  isPaused: boolean
  problem: string | null
  problemAt: Date | null
  lastReadAt: Date | null
  nextReadAt: Date
  version: number
}

export interface ProjectRow extends ThereProject {
  id: string
  sourceId: string
  repositoryId: string | null
  isChosen: boolean
  isOn: boolean
  isThere: boolean
  problem: string | null
  lastReadAt: Date | null
  open: number
  readingId: string | null
  readingAt: Date | null
  readingNext: string | null
  lastRef: string | null
}

const SOURCE = (tx: OrgTx) => tx.fragment`s.id, s.kind, s.name, s.address, s.account, s.settings, s.credential is not null as "hasKey", s.takes_new as "takesNew", s.writes_back as "writesBack", s.is_paused as "isPaused",
  s.problem, s.problem_at as "problemAt", s.last_read_at as "lastReadAt", s.next_read_at as "nextReadAt", s.version`

export const readSources = (tx: OrgTx): Promise<SourceRow[]> => tx.named('security.sources')<SourceRow>`select ${SOURCE(tx)} from security_sources s where s.org_id = ${tx.orgId} order by lower(s.name)`

export async function readSource(tx: OrgTx, id: string, { lock = false } = {}): Promise<SourceRow | null> {
  const [row] = await tx.named('security.source')<SourceRow>`select ${SOURCE(tx)} from security_sources s where s.org_id = ${tx.orgId} and s.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** The key in plain text, to ask the scanner with it now. */
export async function keyOf(tx: OrgTx, decrypt: DecryptForOrg, id: string): Promise<string | null> {
  const [row] = await tx.named('security.source_key')<{ encrypted: Uint8Array | null }>`select credential as encrypted from security_sources where org_id = ${tx.orgId} and id = ${id}`
  return row?.encrypted ? new TextDecoder().decode(await decrypt(tx, { label: LABEL, id }, unpackEncrypted(new Uint8Array(row.encrypted)))) : null
}
export const encryptedKey = async (tx: OrgTx, encrypt: EncryptForOrg, id: string, key: string): Promise<Uint8Array> => packEncrypted(await encrypt(tx, { label: LABEL, id }, key))

const PROJECT = (tx: OrgTx) => tx.fragment`p.id, p.source_id as "sourceId", p.key, p.name, p.branch, p.path, p.url, null::text as repository, p.repository_id as "repositoryId", p.is_chosen as "isChosen", p.is_on as "isOn",
  p.is_there as "isThere", p.problem, p.last_read_at as "lastReadAt", p.open, p.reading_id as "readingId", p.reading_at as "readingAt", p.reading_next as "readingNext", p.last_ref as "lastRef"`

/** Those that are read and were not read since `before`, the ones first whose reading has begun. */
export const dueProjects = (tx: OrgTx, sourceId: string, before: Date): Promise<ProjectRow[]> => tx.named('security.source_due_projects')<ProjectRow>`
  select ${PROJECT(tx)} from security_source_projects p join repositories r on r.org_id = p.org_id and r.id = p.repository_id and r.removed_at is null
  where p.org_id = ${tx.orgId} and p.source_id = ${sourceId} and p.is_on and p.is_there and (p.last_read_at is null or p.last_read_at < ${before}) and (p.tried_at is null or p.tried_at < ${before})
  order by p.reading_id is null, p.last_read_at nulls first, p.id limit 200`

export async function readProject(tx: OrgTx, id: string, { lock = false } = {}): Promise<ProjectRow | null> {
  const [row] = await tx.named('security.source_project')<ProjectRow>`select ${PROJECT(tx)} from security_source_projects p where p.org_id = ${tx.orgId} and p.id = ${id} ${lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

/** What the scanner says that it has: new ones come in, known ones follow their names. `whole`: these are all, so others are not there any more. */
export async function putProjects(tx: OrgTx, source: Pick<SourceRow, 'id' | 'takesNew'>, items: readonly ThereProject[], { round, whole }: { round: Date; whole: boolean }): Promise<string[]> {
  const rows = items.map((one) => ({ id: Bun.randomUUIDv7(), key: one.key.slice(0, 500), name: one.name.slice(0, 500), branch: one.branch?.slice(0, 255) ?? null, path: one.path?.slice(0, 1024) ?? null, url: webAddress(one.url) }))
  const added = await tx.named('security.source_projects_put')<{ id: string }>`
    insert into security_source_projects as p (org_id, id, source_id, key, name, branch, path, url, is_on, listed_at)
    select ${tx.orgId}::uuid, r.id, ${source.id}::uuid, r.key, r.name, r.branch, r.path, r.url, ${source.takesNew}, ${round}::timestamptz
    from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(id uuid, key text, name text, branch text, path text, url text)
    on conflict (org_id, source_id, key) do update set name = excluded.name, branch = coalesce(excluded.branch, p.branch), path = coalesce(excluded.path, p.path), url = coalesce(excluded.url, p.url), is_there = true, listed_at = excluded.listed_at
    returning case when xmax = 0 then id end as id`
  if (whole) await tx.named('security.source_projects_gone')`update security_source_projects set is_there = false where org_id = ${tx.orgId} and source_id = ${source.id} and is_there and (listed_at is null or listed_at < ${round})`
  return added.flatMap(({ id }) => (id ? [id] : []))
}

/** Of a scanner that reads the repositories themselves: each repository of its host is a project. */
export async function followRepositories(tx: OrgTx, source: Pick<SourceRow, 'id' | 'kind' | 'takesNew'>, round: Date): Promise<void> {
  const hosts = JSON.stringify(REPOSITORY_HOSTS[source.kind] ?? [])
  await tx.named('security.source_repositories')`
    insert into security_source_projects as p (org_id, id, source_id, key, name, repository_id, is_on, listed_at)
    select ${tx.orgId}::uuid, gen_random_uuid(), ${source.id}::uuid, r.id::text, r.full_name, r.id, ${source.takesNew}, ${round}::timestamptz from repositories r
    where r.org_id = ${tx.orgId} and r.removed_at is null and r.provider = any(array(select jsonb_array_elements_text(${hosts}::text::jsonb)))
    on conflict (org_id, source_id, key) do update set name = excluded.name, repository_id = excluded.repository_id, is_there = true, listed_at = excluded.listed_at`
  await tx.named('security.source_projects_gone')`update security_source_projects set is_there = false where org_id = ${tx.orgId} and source_id = ${source.id} and is_there and (listed_at is null or listed_at < ${round})`
}

/** Only an address of the web is shown as a link. */
export const webAddress = (url: string | null | undefined): string | null => (url && /^https?:\/\/[^\s/]/i.test(url) && url.length <= 2048 ? url : null)

export interface EntryRow {
  key: string
  findingId: string
  state: ThereState
  wants: 'open' | 'not_a_problem' | 'accepted' | null
  writtenAt: Date | null
}
export const entriesOf = (tx: OrgTx, projectId: string): Promise<EntryRow[]> => tx.named('security.source_entries')<EntryRow>`
  select key, finding_id as "findingId", state, wants, written_at as "writtenAt" from security_source_entries where org_id = ${tx.orgId} and project_id = ${projectId} order by key`

/** One copy of the platform at a time reads a scanner, or writes to it. Null: this one does now; or until when another one holds it. The row is locked. */
export async function holdSource(tx: OrgTx, id: string, what: 'reading' | 'writing', now: Date, ms: number): Promise<Date | null> {
  const column = what === 'reading' ? tx.fragment`reading_until` : tx.fragment`writing_until`
  const [row] = await tx.named('security.source_held')<{ until: Date | null }>`select ${column} as until from security_sources where org_id = ${tx.orgId} and id = ${id}`
  if (row?.until && row.until > now) return row.until
  await tx.named('security.source_hold')`update security_sources set ${column} = ${new Date(now.getTime() + ms)} where org_id = ${tx.orgId} and id = ${id}`
  return null
}
