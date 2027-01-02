/** The home of the company map in a repository (USE-9; migration company_map_home says what each column is for). */
import type { OrgTx, Tx } from '@nexgile/db'
import { COMPANY_MAP_HOME_LIMITS as L, type CompanyMapFileMistake, type CompanyMapHomeProblem, type CompanyMapKey } from '@nexgile/platform-client'
import { isOpenOrg } from '../../../authz/halted.ts'
import { textList } from '../../../studio/lists.ts'

/** A program that works on a home says so again and again. Without a word of it for so long, it is gone, and another one goes on. */
export const LEASE_MS = 120_000

export interface HomeProblem {
  code: CompanyMapHomeProblem
  since: string
  /** In the words of the host. */
  said?: string
  /** The commit of which nothing came in. */
  commit?: string
  retryAt?: string
  total?: number
  mistakes?: CompanyMapFileMistake[]
}
/**
 * The last pull request of the platform. `making`: its branch is there or is about to be, and nobody has its number yet. `closed`: by somebody who did not want it. `done`: closed by the platform,
 * because the two say the same again.
 */
export interface HomeRequest {
  state: 'making' | 'open' | 'merged' | 'closed' | 'done'
  branch: string
  /** The newest commit of it that the platform made. Null: one with `files` is in the making after `before`, or is there already and the pull request does not say so yet. */
  commit: string | null
  before: string | null
  /** Each file in which it is different from the branch of the home, by its path in the folder. Null: it is not there. */
  files: Record<string, string | null>
  number: number | null
  url: string | null
  /** Of everything that it says. */
  wants: string
  entries: number
  isTakenOver: boolean
}
export interface HomeRow {
  repositoryId: string
  branch: string
  folder: string
  chosenBy: string | null
  chosenAt: Date
  commit: string | null
  changes: number
  askedAt: Date
  nextAt: Date
  lookedAt: Date | null
  leaseUntil: Date | null
  problem: HomeProblem | null
  request: HomeRequest | null
}
export interface HomeFile {
  path: string
  blob: string
  /** Null: the head of the files. */
  key: CompanyMapKey | null
  digest: string | null
  area: string | null
  /** The digests of what the platform wrote there in a pull request and has not seen there yet. `[UNHEARD]`: read while its entry was taken out of the map, so nobody has heard of it. */
  sent: readonly string[]
}
export const UNHEARD = 'out'

const columns = (tx: Pick<Tx, 'fragment'>) => tx.fragment`
  repository_id as "repositoryId", branch, folder, chosen_by as "chosenBy", chosen_at as "chosenAt", commit_id as commit, changes::float8 as changes, asked_at as "askedAt", next_at as "nextAt",
  looked_at as "lookedAt", lease_until as "leaseUntil", problem, request`

export async function readHome(tx: OrgTx): Promise<HomeRow | null> {
  const [row] = await tx.named('company_map_home.get')<HomeRow>`select ${columns(tx)} from company_map_homes where org_id = ${tx.orgId}`
  return row ? { ...row } : null
}
export async function hasHome(tx: OrgTx): Promise<boolean> {
  return (await tx.named('company_map_home.has')`select 1 from company_map_homes where org_id = ${tx.orgId}`).length > 0
}

export type HomePlace = Pick<HomeRow, 'repositoryId' | 'branch' | 'folder'>
/** Another place begins anew: what the files of the one before said is not known any more. */
export async function putHome(tx: OrgTx, { repositoryId, branch, folder }: HomePlace, by: string, at: Date): Promise<void> {
  await deleteHome(tx)
  await tx.named('company_map_home.put')`
    insert into company_map_homes (org_id, repository_id, branch, folder, chosen_by, chosen_at, next_at, asked_at) values (${tx.orgId}, ${repositoryId}, ${branch}, ${folder}, ${by}, ${at}, ${at}, ${at})`
}
export async function deleteHome(tx: OrgTx): Promise<void> {
  await tx.named('company_map_home.delete')`delete from company_map_homes where org_id = ${tx.orgId}`
}

/** Somebody wants to have it looked at, now, and again when a look has begun already, whatever the clock of that program says. `place`: only when it is this one. False: there is none. */
export async function askForLook(tx: OrgTx, at: Date, place?: Pick<HomePlace, 'repositoryId'> & { branch: string | null }): Promise<boolean> {
  return (await tx.named('company_map_home.ask')`
    update company_map_homes set asked_at = greatest(${at}::timestamptz, began_at + interval '1 millisecond'), next_at = ${at} where org_id = ${tx.orgId}
      and ${place ? tx.fragment`repository_id = ${place.repositoryId} and ${place.branch === null ? tx.fragment`true` : tx.fragment`(branch = ${place.branch} or request->>'branch' = ${place.branch})`}` : tx.fragment`true`}
    returning 1`).length > 0
}

/** What is to be looked at, in every organisation: in its turn, because somebody asked, or because the map says something else than at the last look. Where something has to be repaired first, only the first two: reading thousands of files again costs the host as many calls. */
export async function homesDue(tx: Tx, { at, mapSince }: { at: Date; /** Somebody who approves ten entries in a row makes one commit, not ten. */ mapSince: Date }): Promise<string[]> {
  const rows = await tx.named('company_map_home.due')<{ orgId: string }>`
    select h.org_id as "orgId" from company_map_homes h left join company_maps m on m.org_id = h.org_id
    where (h.lease_until is null or h.lease_until < ${at})
      and (h.next_at <= ${at} or (coalesce(m.changes, 0) <> h.changes and coalesce(h.began_at < ${mapSince}, true) and h.problem is null))
      and ${isOpenOrg(tx, tx.fragment`h.org_id`)}
    order by h.next_at, h.org_id`
  return rows.map(({ orgId }) => orgId)
}

// ── one program at a time ────────────────────────────────────────────────────

/** Null: there is no home, or another program works on it. */
export async function takeHome(tx: OrgTx, leaseId: string, at: Date): Promise<HomeRow | null> {
  const [row] = await tx.named('company_map_home.take')<HomeRow>`
    update company_map_homes set lease_id = ${leaseId}, lease_until = ${new Date(at.getTime() + LEASE_MS)}, began_at = ${at}
    where org_id = ${tx.orgId} and (lease_until is null or lease_until < ${at}) returning ${columns(tx)}`
  return row ? { ...row } : null
}
/** False: another program works on it by now, or somebody chose another place. */
export async function stillMine(tx: OrgTx, leaseId: string, at: Date): Promise<boolean> {
  return (await tx.named('company_map_home.still_mine')`update company_map_homes set lease_until = ${new Date(at.getTime() + LEASE_MS)} where org_id = ${tx.orgId} and lease_id = ${leaseId} returning 1`).length > 0
}
export async function putCommit(tx: OrgTx, commit: string, at: Date): Promise<void> {
  await tx.named('company_map_home.came_in')`update company_map_homes set commit_id = ${commit}, came_at = ${at} where org_id = ${tx.orgId}`
}
export async function putRequest(tx: OrgTx, request: HomeRequest): Promise<void> {
  await tx.named('company_map_home.request')`update company_map_homes set request = ${JSON.stringify(request)}::text::json where org_id = ${tx.orgId}`
}
/** The end of a look. What somebody asked for meanwhile is looked at again. */
export async function finishLook(tx: OrgTx, leaseId: string, { at, nextAt, problem, changes }: { at: Date; nextAt: Date; problem: HomeProblem | null; changes: number | null }): Promise<void> {
  await tx.named('company_map_home.finish')`
    update company_map_homes set lease_id = null, lease_until = null, looked_at = ${at}, problem = ${problem && JSON.stringify(problem)}::text::json, changes = coalesce(${changes}::bigint, changes),
      next_at = case when asked_at > began_at then ${at}::timestamptz else ${nextAt}::timestamptz end
    where org_id = ${tx.orgId} and lease_id = ${leaseId}`
}

// ── the files ────────────────────────────────────────────────────────────────

interface FileRow extends Pick<HomeFile, 'path' | 'blob' | 'digest' | 'area' | 'sent'> { kind: CompanyMapKey['kind'] | null; id: string | null }
const fileColumns = (tx: Pick<Tx, 'fragment'>) => tx.fragment`f.path, f.blob, f.kind, f.entry_id as id, f.digest, f.area, to_jsonb(f.sent) as sent`
const fromRow = ({ kind, id, ...row }: FileRow): HomeFile => ({ ...row, key: kind === null ? null : { kind, id: id! } })

export async function readFiles(tx: OrgTx): Promise<Map<string, HomeFile>> {
  const rows = await tx.named('company_map_home.files')<FileRow>`select ${fileColumns(tx)} from company_map_home_files f where f.org_id = ${tx.orgId}`
  return new Map(rows.map((row) => [row.path, fromRow(row)]))
}
/** The files of which nobody has heard because their entries were taken out, and a person has brought those back since. */
export async function unheardFiles(tx: OrgTx): Promise<string[]> {
  const rows = await tx.named('company_map_home.unheard')<{ path: string }>`
    select f.path from company_map_home_files f join company_map_entries e on e.org_id = f.org_id and e.kind = f.kind and e.entry_id = f.entry_id
    where f.org_id = ${tx.orgId} and f.sent = array[${UNHEARD}::text] and e.state <> 'removed' order by f.path`
  return rows.map(({ path }) => path)
}
const IN_PART = 1_000
/** `gone`: their files are not there any more, or are another entry now. */
export async function putFiles(tx: OrgTx, files: readonly HomeFile[], gone: readonly string[]): Promise<void> {
  const out = [...gone, ...files.map(({ path }) => path)]
  for (let from = 0; from < out.length; from += IN_PART) await tx.named('company_map_home.files_out')`delete from company_map_home_files where org_id = ${tx.orgId} and path = any(${textList(tx, out.slice(from, from + IN_PART))})`
  for (let from = 0; from < files.length; from += IN_PART) {
    const values = files.slice(from, from + IN_PART).map(({ key, sent, ...file }) => ({ ...file, kind: key?.kind ?? null, id: key?.id ?? null, sent: sent.slice(-20) }))
    await tx.named('company_map_home.files_in')`
      insert into company_map_home_files (org_id, path, blob, kind, entry_id, digest, area, sent)
      select ${tx.orgId}, r.path, r.blob, r.kind, r.id, r.digest, r.area, array(select jsonb_array_elements_text(r.sent))
      from jsonb_to_recordset((${{ values }}::jsonb)->'values') as r(path text, blob text, kind text, id text, digest text, area text, sent jsonb)`
  }
}

export interface Different {
  /** The entry counts, and its file says something else, or is not there. */
  key: CompanyMapKey
  file: HomeFile | null
}
/** What of the two is not the same: entries that count with another file or none, and files of entries that count no more. */
export async function differences(tx: OrgTx): Promise<{ texts: Different[]; files: HomeFile[] }> {
  const texts = await tx.named('company_map_home.other_texts')<{ kind: CompanyMapKey['kind']; id: string; file: FileRow | null }>`
    select t.kind, t.entry_id as id, case when f.path is null then null else json_build_object('path', f.path, 'blob', f.blob, 'kind', f.kind, 'id', f.entry_id, 'digest', f.digest, 'area', f.area, 'sent', f.sent) end as file
    from company_map_texts t left join company_map_home_files f on f.org_id = t.org_id and f.kind = t.kind and f.entry_id = t.entry_id
    where t.org_id = ${tx.orgId} and t.to_version is null and f.digest is distinct from t.digest order by t.kind, t.entry_id`
  const files = await tx.named('company_map_home.other_files')<FileRow>`
    select ${fileColumns(tx)} from company_map_home_files f join company_map_entries e on e.org_id = f.org_id and e.kind = f.kind and e.entry_id = f.entry_id
    where f.org_id = ${tx.orgId} and e.state = 'removed' order by f.path`
  return { texts: texts.map(({ kind, id, file }) => ({ key: { kind, id }, file: file && fromRow(file) })), files: files.map(fromRow) }
}

/** To which areas the entries that have a file belong: by the map where they count, and else by the head of the files. */
export async function areasOfFiles(tx: OrgTx): Promise<Array<CompanyMapKey & { area: string | null; says: string | null }>> {
  return tx.named('company_map_home.areas')<CompanyMapKey & { area: string | null; says: string | null }>`
    select f.kind, f.entry_id as id, case when t.entry_id is null then f.area else t.area end as area, f.area as says
    from company_map_home_files f left join company_map_texts t on t.org_id = f.org_id and t.kind = f.kind and t.entry_id = f.entry_id and t.to_version is null
    where f.org_id = ${tx.orgId} and f.kind is not null`
}

/** Of so many entries the file says something on which nobody has decided yet. What an entry remembers of a file that is not there any more, or says something else, waits for nobody. */
export async function countWaiting(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('company_map_home.waiting')<{ n: number }>`
    select count(*)::int as n from company_map_entries e where e.org_id = ${tx.orgId} and e.state <> 'removed' and e.about->'inCode' is not null
      and (((e.state in ('draft', 'tested') and e.digest = e.about->'inCode'->>'digest')
          or exists (select 1 from json_array_elements(coalesce(e.about->'proposals', '[]'::json)) p where p->>'digest' = e.about->'inCode'->>'waits'))
          and exists (select 1 from company_map_home_files f where f.org_id = e.org_id and f.kind = e.kind and f.entry_id = e.entry_id and f.digest = e.about->'inCode'->>'digest')
        or (e.about->'inCode'->>'gone' = 'true' and e.about->'leaving' is not null))`
  return row!.n
}

export const MISTAKES = L.mistakes
