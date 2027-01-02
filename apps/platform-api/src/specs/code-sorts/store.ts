/**
 * OLD-2: the rows of `code_sorts`, `code_sort_repositories`, `code_sort_files`, `code_sort_pieces` and `code_sort_jobs`.
 * Whoever changes a sorting or something below it holds the row of the sorting.
 */
import type { OrgTx } from '@nexgile/db'
import { CODE_SORT_LIMITS, type CodePieceDecider, type CodePieceState, type CodeSortKind, type CodeSortPause, type CodeSortReading, type CodeSortState, type CodeSortUnknown } from '@nexgile/platform-client'
import { textArray } from '../../modules/oauth/clients.ts'
import { ofClosedProject } from '../authz.ts'
import { repositoryUrlSql } from '../code-imports/address.ts'
import type { CodeRepositoryAddress } from '../rule-evidence/rows.ts'
import { uuidArray } from '../work-items/rules.ts'
import { nameOrder } from '../../text-search/name-order.ts'

export interface SortRow {
  id: string
  projectId: string
  state: CodeSortState
  pause: CodeSortPause | null
  error: string | null
  budgetUsd: number | null
  spentUsd: number
  failures: number
  createdBy: string | null
  startedBy: string | null
  createdAt: Date
  startedAt: Date | null
  endedAt: Date | null
}

export interface RepositoryRow {
  id: string
  sortId: string
  projectId: string
  /** The project's connection (`spec_project_repositories.id`), and the repository it connects. */
  repositoryId: string
  gitRepositoryId: string
  fullName: string
  state: CodeSortReading
  error: string | null
  commitSha: string | null
  files: number
  unreadable: number
  truncated: boolean
  /** Files of kinds that nothing reads, by their ending. */
  unknown: CodeSortUnknown[]
  readAt: Date | null
}

/** `hidden`: `.nexgileignore` keeps it from agents; `not_code`: only its lines say that it is none. */
export type FileReason = 'too_large' | 'no_text' | 'hidden' | 'not_code'

export interface FileRow {
  id: string
  path: string
  blobSha: string
  commitSha: string
  reason: FileReason | null
  /** What a file that was read is (OLD-1): its language, empty when nothing says it; whether it is a program or a job; and its lines of code. */
  language: string | null
  unit: 'program' | 'job' | null
  codeLines: number | null
}

export interface Look {
  kind: CodeSortKind
  why: string
}
export type LookNo = 1 | 2 | 3

export interface Verdict {
  state: CodePieceState
  kind: CodeSortKind | null
  settledBy: CodePieceDecider | null
}

export interface PieceRow extends Verdict {
  id: string
  sortRepositoryId: string
  /** Null: its file has it no more. */
  fileId: string | null
  ordinal: number
  unit: string
  name: string
  likeName: string
  partNth: number | null
  partOf: number | null
  lineFrom: number
  lineTo: number
  codeLines: number
  chars: number
  wordsHash: string
  first: Look | null
  firstTries: number
  second: Look | null
  secondTries: number
  third: (Look & { sure: boolean }) | null
  thirdTries: number
  decidedBy: string | null
  decidedAt: Date | null
}

/** A piece with the file it stands in. */
export interface PlacedPiece extends PieceRow {
  repositoryId: string
  path: string
  commitSha: string
}

export interface JobRow {
  id: string
  sortId: string
  agentJobId: string | null
  look: LookNo
  pieceIds: string[]
  chars: number
  maxCostUsd: number
  costUsd: number | null
  answered: number
  endedAt: Date | null
}

// ---- sortings ----

const SORT = (tx: OrgTx) => tx.fragment`
  id, project_id as "projectId", state, pause, error, budget_usd::float8 as "budgetUsd", spent_usd::float8 as "spentUsd", failures, created_by as "createdBy", started_by as "startedBy",
  created_at as "createdAt", started_at as "startedAt", ended_at as "endedAt"`

export async function insertSort(tx: OrgTx, s: Pick<SortRow, 'id' | 'projectId'> & { createdBy: string; at: Date }): Promise<void> {
  await tx.named('specs.code_sorts.insert')`
    insert into code_sorts (id, org_id, project_id, created_by, created_at, updated_at) values (${s.id}, ${tx.orgId}, ${s.projectId}, ${s.createdBy}, ${s.at}, ${s.at})`
}

export async function listSorts(tx: OrgTx, projectId: string): Promise<SortRow[]> {
  return tx.named('specs.code_sorts.list')<SortRow>`select ${SORT(tx)} from code_sorts where org_id = ${tx.orgId} and project_id = ${projectId} order by created_at desc, id desc limit ${CODE_SORT_LIMITS.sorts}`
}

/** A sorting by its id; `projectId` absent: of any project (a job). */
export async function readSort(tx: OrgTx, id: string, opts: { projectId?: string; lock?: boolean } = {}): Promise<SortRow | null> {
  const [row] = await tx.named('specs.code_sorts.read')<SortRow>`
    select ${SORT(tx)} from code_sorts where org_id = ${tx.orgId} and id = ${id} and (${opts.projectId ?? null}::uuid is null or project_id = ${opts.projectId ?? null}::uuid)
    ${opts.lock ? tx.fragment`for update` : tx.fragment``}`
  return row ?? null
}

export async function writeSort(tx: OrgTx, s: SortRow, at: Date): Promise<void> {
  await tx.named('specs.code_sorts.update')`
    update code_sorts set state = ${s.state}, pause = ${s.pause}, error = ${s.error}, budget_usd = ${s.budgetUsd}, spent_usd = ${s.spentUsd}, failures = ${s.failures}, started_by = ${s.startedBy}::uuid,
      started_at = ${s.startedAt}, ended_at = ${s.endedAt}, updated_at = ${at}
    where org_id = ${tx.orgId} and id = ${s.id}`
}

export async function deleteSortRow(tx: OrgTx, id: string): Promise<void> {
  await tx.named('specs.code_sorts.delete')`delete from code_sorts where org_id = ${tx.orgId} and id = ${id}`
}

// ---- repositories ----

const REPOSITORY = (tx: OrgTx) => tx.fragment`
  x.id, x.sort_id as "sortId", x.project_id as "projectId", x.repository_id as "repositoryId", c.git_repository_id as "gitRepositoryId", g.full_name as "fullName", x.state, x.error, x.commit_sha as "commitSha",
  x.files, x.unreadable, x.truncated, x.unknown_files as "unknown", x.read_at as "readAt"
  from code_sort_repositories x join spec_project_repositories c on c.org_id = x.org_id and c.id = x.repository_id join repositories g on g.org_id = c.org_id and g.id = c.git_repository_id`

/** Adds the connections that are in no sorting yet; answers their rows' ids, fewer than asked for when one is in another. */
export async function insertRepositories(tx: OrgTx, sort: Pick<SortRow, 'id' | 'projectId'>, repositoryIds: readonly string[], at: Date): Promise<string[]> {
  const rows = await tx.named('specs.code_sorts.repositories_insert')<{ id: string }>`
    insert into code_sort_repositories (id, org_id, project_id, sort_id, repository_id, created_at)
    select w.id, ${tx.orgId}, ${sort.projectId}, ${sort.id}, w.repository, ${at} from jsonb_to_recordset((${{ v: repositoryIds.map((repository) => ({ id: Bun.randomUUIDv7(), repository })) }}::jsonb) -> 'v') as w(id uuid, repository uuid)
    on conflict (org_id, repository_id) do nothing returning id`
  return rows.map((r) => r.id)
}

export async function repositoriesOf(tx: OrgTx, sortIds: readonly string[]): Promise<RepositoryRow[]> {
  if (sortIds.length === 0) return []
  return tx.named('specs.code_sorts.repositories')<RepositoryRow>`
    select ${REPOSITORY(tx)} where x.org_id = ${tx.orgId} and x.sort_id = any(${uuidArray(sortIds)}::uuid[]) order by ${nameOrder(tx, tx.fragment`g.full_name`)}, x.id`
}

export async function readRepository(tx: OrgTx, id: string): Promise<RepositoryRow | null> {
  const [row] = await tx.named('specs.code_sorts.repository')<RepositoryRow>`select ${REPOSITORY(tx)} where x.org_id = ${tx.orgId} and x.id = ${id}`
  return row ?? null
}

/** The sorting that already has one of these connections. */
export async function sortWithRepository(tx: OrgTx, repositoryIds: readonly string[]): Promise<string | null> {
  const [row] = await tx.named('specs.code_sorts.of_repository')<{ id: string }>`
    select sort_id as id from code_sort_repositories where org_id = ${tx.orgId} and repository_id = any(${uuidArray(repositoryIds)}::uuid[]) order by created_at, id limit 1`
  return row?.id ?? null
}

/** The rows of every project that sorts the code of a Git repository, for a push to it. */
export async function sortedConnections(tx: OrgTx, gitRepositoryId: string): Promise<Array<{ id: string; projectId: string }>> {
  return tx.named('specs.code_sorts.connections')<{ id: string; projectId: string }>`
    select x.id, x.project_id as "projectId" from spec_project_repositories c join code_sort_repositories x on x.org_id = c.org_id and x.repository_id = c.id
    where c.org_id = ${tx.orgId} and c.git_repository_id = ${gitRepositoryId} and not ${ofClosedProject(tx, tx.fragment`c.org_id`, tx.fragment`c.project_id`)} order by x.id`
}

export async function writeRepository(tx: OrgTx, r: RepositoryRow): Promise<void> {
  await tx.named('specs.code_sorts.repository_update')`
    update code_sort_repositories set state = ${r.state}, error = ${r.error}, commit_sha = ${r.commitSha}, files = ${r.files}, unreadable = ${r.unreadable}, truncated = ${r.truncated}, unknown_files = (${{ v: r.unknown }}::jsonb) -> 'v', read_at = ${r.readAt}
    where org_id = ${tx.orgId} and id = ${r.id}`
}

/** Where the connections are on their hosts, by the connection's id. */
export async function addressesOf(tx: OrgTx, repositoryIds: readonly string[]): Promise<Map<string, CodeRepositoryAddress>> {
  if (repositoryIds.length === 0) return new Map()
  const rows = await tx.named('specs.code_sorts.addresses')<CodeRepositoryAddress & { id: string }>`
    select c.id, r.provider, ${repositoryUrlSql(tx)} as "htmlUrl" from spec_project_repositories c join repositories r on r.org_id = c.org_id and r.id = c.git_repository_id
    where c.org_id = ${tx.orgId} and c.id = any(${uuidArray([...new Set(repositoryIds)])}::uuid[])`
  return new Map(rows.map((r) => [r.id, r]))
}

// ---- files ----

export async function filesOf(tx: OrgTx, sortRepositoryId: string): Promise<FileRow[]> {
  return tx.named('specs.code_sorts.files')<FileRow>`
    select id, path, blob_sha as "blobSha", commit_sha as "commitSha", reason, language, unit, code_lines as "codeLines" from code_sort_files where org_id = ${tx.orgId} and sort_repository_id = ${sortRepositoryId}`
}

/** Files that the commit has no more. Their pieces stay without a file until the reading ends. */
export async function deleteFiles(tx: OrgTx, ids: readonly string[]): Promise<void> {
  if (ids.length > 0) await tx.named('specs.code_sorts.files_delete')`delete from code_sort_files where org_id = ${tx.orgId} and id = any(${uuidArray(ids)}::uuid[])`
}

export async function writeFiles(tx: OrgTx, repository: Pick<RepositoryRow, 'id' | 'projectId'>, files: readonly FileRow[], at: Date): Promise<void> {
  if (files.length === 0) return
  await tx.named('specs.code_sorts.files_write')`
    insert into code_sort_files (id, org_id, project_id, sort_repository_id, path, blob_sha, commit_sha, reason, language, unit, code_lines, read_at)
    select w.id, ${tx.orgId}, ${repository.projectId}, ${repository.id}, w.path, w."blobSha", w."commitSha", w.reason, w.language, w.unit, w."codeLines", ${at}
    from jsonb_to_recordset((${{ v: files }}::jsonb) -> 'v') as w(id uuid, path text, "blobSha" text, "commitSha" text, reason text, language text, unit text, "codeLines" int)
    on conflict (org_id, id) do update set blob_sha = excluded.blob_sha, commit_sha = excluded.commit_sha, reason = excluded.reason, language = excluded.language, unit = excluded.unit, code_lines = excluded.code_lines, read_at = excluded.read_at`
}

export async function countFiles(tx: OrgTx, sortRepositoryId: string): Promise<Pick<RepositoryRow, 'files' | 'unreadable'>> {
  const [row] = await tx.named('specs.code_sorts.files_count')<Pick<RepositoryRow, 'files' | 'unreadable'>>`
    select count(*) filter (where reason is distinct from 'not_code')::int as files, count(*) filter (where reason in ('too_large', 'no_text', 'hidden'))::int as unreadable
    from code_sort_files where org_id = ${tx.orgId} and sort_repository_id = ${sortRepositoryId}`
  return row!
}

// ---- pieces ----

const PIECE = (tx: OrgTx) => tx.fragment`
  p.id, p.sort_repository_id as "sortRepositoryId", p.file_id as "fileId", p.ordinal, p.unit, p.name, p.like_name as "likeName", p.part_nth as "partNth", p.part_of as "partOf", p.line_from as "lineFrom", p.line_to as "lineTo",
  p.code_lines as "codeLines", p.chars, p.words_hash as "wordsHash", p.state, p.kind, p.settled_by as "settledBy",
  case when p.first_kind is not null then jsonb_build_object('kind', p.first_kind, 'why', p.first_why) end as first, p.first_tries as "firstTries",
  case when p.second_kind is not null then jsonb_build_object('kind', p.second_kind, 'why', p.second_why) end as second, p.second_tries as "secondTries",
  case when p.third_kind is not null then jsonb_build_object('kind', p.third_kind, 'why', p.third_why, 'sure', p.third_sure) end as third, p.third_tries as "thirdTries",
  p.decided_by as "decidedBy", p.decided_at as "decidedAt"`
const PLACED = (tx: OrgTx) => tx.fragment`${PIECE(tx)}, x.repository_id as "repositoryId", f.path, f.commit_sha as "commitSha"
  from code_sort_pieces p join code_sort_files f on f.org_id = p.org_id and f.id = p.file_id join code_sort_repositories x on x.org_id = p.org_id and x.id = p.sort_repository_id`

/** The pieces that stand in these files. */
export async function piecesOfFiles(tx: OrgTx, fileIds: readonly string[]): Promise<PieceRow[]> {
  if (fileIds.length === 0) return []
  return tx.named('specs.code_sorts.pieces_of_files')<PieceRow>`select ${PIECE(tx)} from code_sort_pieces p where p.org_id = ${tx.orgId} and p.file_id = any(${uuidArray(fileIds)}::uuid[]) order by p.file_id, p.ordinal`
}

/** The technical code of one file; `whole`: nothing else is in it. */
export interface TechnicalFile {
  path: string
  whole: boolean
  pieces: Array<{ name: string; lineFrom: number; lineTo: number }>
}

/** The technical code of a project's connection in the files that `has` takes, by path. A piece that waits, for an agent or a person, is none. */
export async function technicalCode(tx: OrgTx, connectionId: string, has: (path: string) => boolean): Promise<TechnicalFile[]> {
  const files = await tx.named('specs.code_sorts.connection_files')<{ id: string; path: string }>`
    select f.id, f.path from code_sort_repositories x join code_sort_files f on f.org_id = x.org_id and f.sort_repository_id = x.id
    where x.org_id = ${tx.orgId} and x.repository_id = ${connectionId} and f.reason is null order by f.path`
  const here = files.filter((f) => has(f.path))
  if (here.length === 0) return []
  const rows = await tx.named('specs.code_sorts.technical')<{ fileId: string; technical: boolean; name: string; lineFrom: number; lineTo: number }>`
    select file_id as "fileId", coalesce(kind = 'technical', false) as technical, name, line_from as "lineFrom", line_to as "lineTo"
    from code_sort_pieces where org_id = ${tx.orgId} and file_id = any(${uuidArray(here.map((f) => f.id))}::uuid[]) order by file_id, ordinal`
  const byFile = Map.groupBy(rows, (r) => r.fileId)
  return here.flatMap(({ id, path }) => {
    const all = byFile.get(id) ?? []
    const pieces = all.filter((r) => r.technical).map(({ name, lineFrom, lineTo }) => ({ name, lineFrom, lineTo }))
    return pieces.length === 0 ? [] : [{ path, whole: pieces.length === all.length, pieces }]
  })
}

/** Pieces in one statement. */
const PIECES_AT_ONCE = 1_000

/** Adds the pieces that are new, and writes the others as they are given. */
export async function writePieces(tx: OrgTx, sort: { sortId: string; projectId: string }, pieces: readonly PieceRow[], at: Date): Promise<void> {
  for (let i = 0; i < pieces.length; i += PIECES_AT_ONCE) {
    const rows = pieces.slice(i, i + PIECES_AT_ONCE).map(({ first, second, third, ...p }) => ({
      ...p,
      firstKind: first?.kind ?? null,
      firstWhy: first?.why ?? null,
      secondKind: second?.kind ?? null,
      secondWhy: second?.why ?? null,
      thirdKind: third?.kind ?? null,
      thirdWhy: third?.why ?? null,
      thirdSure: third?.sure ?? null,
      decidedAt: p.decidedAt?.toISOString() ?? null,
    }))
    await tx.named('specs.code_sorts.pieces_write')`
      insert into code_sort_pieces (id, org_id, project_id, sort_id, sort_repository_id, file_id, ordinal, unit, name, like_name, part_nth, part_of, line_from, line_to, code_lines, chars, words_hash, state, kind, settled_by,
        first_kind, first_why, first_tries, second_kind, second_why, second_tries, third_kind, third_why, third_sure, third_tries, decided_by, decided_at, created_at)
      select w.id, ${tx.orgId}, ${sort.projectId}, ${sort.sortId}, w."sortRepositoryId", w."fileId", w.ordinal, w.unit, w.name, w."likeName", w."partNth", w."partOf", w."lineFrom", w."lineTo", w."codeLines", w.chars, w."wordsHash", w.state, w.kind, w."settledBy",
        w."firstKind", w."firstWhy", w."firstTries", w."secondKind", w."secondWhy", w."secondTries", w."thirdKind", w."thirdWhy", w."thirdSure", w."thirdTries", w."decidedBy", w."decidedAt", ${at}
      from jsonb_to_recordset((${{ v: rows }}::jsonb) -> 'v')
        as w(id uuid, "sortRepositoryId" uuid, "fileId" uuid, ordinal int, unit text, name text, "likeName" text, "partNth" int, "partOf" int, "lineFrom" int, "lineTo" int, "codeLines" int, chars int, "wordsHash" text, state text, kind text,
             "settledBy" text, "firstKind" text, "firstWhy" text, "firstTries" int, "secondKind" text, "secondWhy" text, "secondTries" int, "thirdKind" text, "thirdWhy" text, "thirdSure" boolean, "thirdTries" int, "decidedBy" uuid, "decidedAt" timestamptz)
      on conflict (org_id, id) do update set file_id = excluded.file_id, ordinal = excluded.ordinal, unit = excluded.unit, name = excluded.name, like_name = excluded.like_name, part_nth = excluded.part_nth, part_of = excluded.part_of,
        line_from = excluded.line_from, line_to = excluded.line_to, code_lines = excluded.code_lines, chars = excluded.chars, words_hash = excluded.words_hash, state = excluded.state, kind = excluded.kind, settled_by = excluded.settled_by,
        first_kind = excluded.first_kind, first_why = excluded.first_why, first_tries = excluded.first_tries, second_kind = excluded.second_kind, second_why = excluded.second_why, second_tries = excluded.second_tries,
        third_kind = excluded.third_kind, third_why = excluded.third_why, third_sure = excluded.third_sure, third_tries = excluded.third_tries, decided_by = excluded.decided_by, decided_at = excluded.decided_at`
  }
}

/** The pieces of a repository whose files have them no more. */
export async function loosePieces(tx: OrgTx, sortRepositoryId: string): Promise<PieceRow[]> {
  return tx.named('specs.code_sorts.loose')<PieceRow>`select ${PIECE(tx)} from code_sort_pieces p where p.org_id = ${tx.orgId} and p.sort_repository_id = ${sortRepositoryId} and p.file_id is null order by ${nameOrder(tx, tx.fragment`p.name`)}, p.id`
}

export async function deleteLoose(tx: OrgTx, sortRepositoryId: string): Promise<void> {
  await tx.named('specs.code_sorts.loose_delete')`delete from code_sort_pieces where org_id = ${tx.orgId} and sort_repository_id = ${sortRepositoryId} and file_id is null`
}

/** The pieces of a sorting that say the same as one of `hashes`, in their places; `waiting`: those that wait for an agent. */
export async function piecesWithWords(tx: OrgTx, sortId: string, hashes: readonly string[], opts: { waiting?: boolean; sortRepositoryId?: string } = {}): Promise<PlacedPiece[]> {
  if (hashes.length === 0) return []
  return tx.named('specs.code_sorts.same_words')<PlacedPiece>`
    select ${PLACED(tx)} where p.org_id = ${tx.orgId} and p.sort_id = ${sortId} and p.words_hash = any(${textArray([...new Set(hashes)])}::text[])
      and (${!(opts.waiting ?? false)} or p.state = 'waiting') and (${opts.sortRepositoryId ?? null}::uuid is null or p.sort_repository_id = ${opts.sortRepositoryId ?? null}::uuid)
    order by p.id`
}

/** Pieces nobody was asked about yet that say the same as one of the sorting that the agents looked at: `from` has what they said. */
export async function knownElsewhere(tx: OrgTx, sortId: string, sortRepositoryId: string): Promise<Array<{ piece: PieceRow; from: PieceRow }>> {
  const rows = await tx.named('specs.code_sorts.known_elsewhere')<{ id: string; fromId: string }>`
    select p.id, k.id as "fromId" from code_sort_pieces p
      join lateral (select q.id from code_sort_pieces q where q.org_id = p.org_id and q.sort_id = p.sort_id and q.words_hash = p.words_hash and q.id <> p.id and q.file_id is not null
        and q.first_kind is not null and q.second_kind is not null order by (q.settled_by is not null and q.settled_by <> 'person') desc, q.id limit 1) k on true
    where p.org_id = ${tx.orgId} and p.sort_id = ${sortId} and p.sort_repository_id = ${sortRepositoryId} and p.file_id is not null and p.state = 'waiting' and p.first_kind is null and p.second_kind is null`
  const byId = new Map((await piecesByIds(tx, sortId, [...new Set(rows.flatMap((r) => [r.id, r.fromId]))])).map((p) => [p.id, p]))
  return rows.flatMap((r) => (byId.has(r.id) && byId.has(r.fromId) ? [{ piece: byId.get(r.id)!, from: byId.get(r.fromId)! }] : []))
}

export async function piecesByIds(tx: OrgTx, sortId: string, ids: readonly string[]): Promise<PlacedPiece[]> {
  if (ids.length === 0) return []
  return tx.named('specs.code_sorts.pieces_by_id')<PlacedPiece>`
    select ${PLACED(tx)} where p.org_id = ${tx.orgId} and p.sort_id = ${sortId} and p.id = any(${uuidArray(ids)}::uuid[]) order by x.repository_id, f.path, p.ordinal`
}

/**
 * Pieces that wait for this look, in the order of their files, but for those that a job at work reads (also under another
 * name: what says the same is asked once). The third look waits for the other two. `sortRepositoryIds` null: of all.
 */
export async function nextPieces(tx: OrgTx, sortId: string, look: LookNo, tries: number, sortRepositoryIds: readonly string[] | null, limit: number): Promise<PlacedPiece[]> {
  const T = CODE_SORT_LIMITS.tries
  const over = tx.fragment`((p.first_kind is not null or p.first_tries >= ${T}) and (p.second_kind is not null or p.second_tries >= ${T}))`
  const open =
    look === 1
      ? tx.fragment`p.first_kind is null and p.first_tries >= ${tries} and p.first_tries < ${T}`
      : look === 2
        ? tx.fragment`p.second_kind is null and p.second_tries >= ${tries} and p.second_tries < ${T}`
        : tx.fragment`p.third_kind is null and p.third_tries >= ${tries} and p.third_tries < ${T} and ${over}`
  return tx.named('specs.code_sorts.next')<PlacedPiece>`
    select ${PLACED(tx)} where p.org_id = ${tx.orgId} and p.sort_id = ${sortId} and p.state = 'waiting' and ${open}
      and (${sortRepositoryIds === null} or p.sort_repository_id = any(${uuidArray(sortRepositoryIds ?? [])}::uuid[]))
      and not exists (select 1 from code_sort_jobs j join code_sort_pieces q on q.org_id = j.org_id and q.id = any(j.piece_ids) where j.org_id = p.org_id and j.sort_id = p.sort_id and j.ended_at is null and j.look = ${look} and q.words_hash = p.words_hash)
    order by p.sort_repository_id, f.path, p.ordinal limit ${limit}`
}

export interface Counted {
  sortId: string
  state: CodePieceState
  kind: CodeSortKind | null
  settledBy: CodePieceDecider | null
  pieces: number
  lines: number
  /** Those for a person because an agent gave no usable answer: a start asks the agents again. */
  unanswered: number
}

/** The pieces of these sortings and their lines of code, by what became of them; `connections`: only of the code of these repositories. */
export async function countPieces(tx: OrgTx, sortIds: readonly string[], connections: readonly string[] | null = null): Promise<Counted[]> {
  if (sortIds.length === 0) return []
  return tx.named('specs.code_sorts.numbers')<Counted>`
    select sort_id as "sortId", state, kind, settled_by as "settledBy", count(*)::int as pieces, coalesce(sum(code_lines), 0)::int as lines,
      count(*) filter (where state = 'person' and third_kind is null)::int as unanswered from code_sort_pieces
    where org_id = ${tx.orgId} and sort_id = any(${uuidArray(sortIds)}::uuid[]) and file_id is not null
      and (${connections === null} or sort_repository_id in (select x.id from code_sort_repositories x where x.org_id = ${tx.orgId} and x.repository_id = any(${uuidArray(connections ?? [])}::uuid[])))
    group by sort_id, state, kind, settled_by`
}

/** Lets the agents try again what they gave no usable answer for. What a person decided, and what all three looked at, stays. */
export async function askAgain(tx: OrgTx, sortId: string): Promise<void> {
  await tx.named('specs.code_sorts.ask_again')`
    update code_sort_pieces set state = 'waiting', first_tries = case when first_kind is null then 0 else first_tries end, second_tries = case when second_kind is null then 0 else second_tries end, third_tries = 0
    where org_id = ${tx.orgId} and sort_id = ${sortId} and state in ('waiting', 'person') and third_kind is null and first_tries + second_tries + third_tries > 0`
}

export async function piecesPerRepository(tx: OrgTx, sortIds: readonly string[]): Promise<Map<string, number>> {
  if (sortIds.length === 0) return new Map()
  const rows = await tx.named('specs.code_sorts.per_repository')<{ id: string; pieces: number }>`
    select sort_repository_id as id, count(*)::int as pieces from code_sort_pieces where org_id = ${tx.orgId} and sort_id = any(${uuidArray(sortIds)}::uuid[]) and file_id is not null group by sort_repository_id`
  return new Map(rows.map((r) => [r.id, r.pieces]))
}

/** How many looks of agents the waiting pieces still need, and their characters: the first two, and the third where the others are over. */
export async function looksLeft(tx: OrgTx, sortId: string): Promise<{ looks: number; chars: number; thirds: number }> {
  const T = CODE_SORT_LIMITS.tries
  const [row] = await tx.named('specs.code_sorts.looks_left')<{ looks: number; chars: number; thirds: number }>`
    with w as (
      select chars, (first_kind is null and first_tries < ${T})::int + (second_kind is null and second_tries < ${T})::int as n from code_sort_pieces
      where org_id = ${tx.orgId} and sort_id = ${sortId} and state = 'waiting' and file_id is not null)
    select coalesce(sum(greatest(n, 1)), 0)::int as looks, coalesce(sum(greatest(n, 1) * chars::bigint), 0)::float8 as chars, count(*) filter (where n = 0)::int as thirds from w`
  return row!
}

export interface PiecesFilter {
  state?: CodePieceState | undefined
  kind?: CodeSortKind | undefined
  settledBy?: CodePieceDecider | undefined
  repository?: string | undefined
  path?: string | undefined
  after: { repository: string; path: string; ordinal: number } | null
}

/** The pieces of a sorting by repository, file and place, one more than a page. */
export async function pagePieces(tx: OrgTx, sortId: string, q: PiecesFilter): Promise<PlacedPiece[]> {
  const path = q.path?.replace(/^\/+|\/+$/g, '') || null
  const { after } = q
  return tx.named('specs.code_sorts.page')<PlacedPiece>`
    select ${PLACED(tx)} where p.org_id = ${tx.orgId} and p.sort_id = ${sortId}
      and (${q.state ?? null}::text is null or p.state = ${q.state ?? null}) and (${q.kind ?? null}::text is null or p.kind = ${q.kind ?? null}) and (${q.settledBy ?? null}::text is null or p.settled_by = ${q.settledBy ?? null})
      and (${q.repository ?? null}::uuid is null or x.repository_id = ${q.repository ?? null}::uuid)
      and (${path}::text is null or f.path = ${path} or starts_with(f.path, ${path}::text || '/'))
      and (${after?.repository ?? null}::uuid is null or (x.repository_id, f.path, p.ordinal) > (${after?.repository ?? null}::uuid, ${after?.path ?? null}::text collate "C", ${after?.ordinal ?? null}::int))
    order by x.repository_id, f.path, p.ordinal limit ${CODE_SORT_LIMITS.page + 1}`
}

/** Pieces that are called as one of these or say the same, of another kind or none yet, that no person decided. */
export async function alikePieces(tx: OrgTx, sortId: string, of: readonly PieceRow[], kind: CodeSortKind): Promise<{ total: number; pieces: PlacedPiece[] }> {
  const names = [...new Set(of.map((p) => p.likeName).filter((n) => n !== ''))]
  const rows = await tx.named('specs.code_sorts.alike')<PlacedPiece & { total: number }>`
    select count(*) over ()::int as total, ${PLACED(tx)} where p.org_id = ${tx.orgId} and p.sort_id = ${sortId} and not (p.id = any(${uuidArray(of.map((p) => p.id))}::uuid[]))
      and p.settled_by is distinct from 'person' and p.kind is distinct from ${kind} and (p.like_name = any(${textArray(names)}::text[]) and p.like_name <> '' or p.words_hash = any(${textArray([...new Set(of.map((p) => p.wordsHash))])}::text[]))
    order by x.repository_id, f.path, p.ordinal limit ${CODE_SORT_LIMITS.alike}`
  return { total: rows[0]?.total ?? 0, pieces: rows.map(({ total: _, ...p }) => p) }
}

// ---- jobs ----

const JOB = (tx: OrgTx) => tx.fragment`
  id, sort_id as "sortId", agent_job_id as "agentJobId", look, piece_ids as "pieceIds", chars, max_cost_usd::float8 as "maxCostUsd", cost_usd::float8 as "costUsd", answered, ended_at as "endedAt"`

export async function insertJob(tx: OrgTx, sort: Pick<SortRow, 'id' | 'projectId'>, j: Omit<JobRow, 'sortId' | 'costUsd' | 'answered' | 'endedAt'>, at: Date): Promise<void> {
  await tx.named('specs.code_sorts.job_insert')`
    insert into code_sort_jobs (id, org_id, project_id, sort_id, agent_job_id, look, piece_ids, chars, max_cost_usd, created_at)
    values (${j.id}, ${tx.orgId}, ${sort.projectId}, ${sort.id}, ${j.agentJobId}::uuid, ${j.look}, ${uuidArray(j.pieceIds)}::uuid[], ${j.chars}, ${j.maxCostUsd}, ${at})`
}

export async function runningJobs(tx: OrgTx, sortId: string): Promise<JobRow[]> {
  return tx.named('specs.code_sorts.jobs_running')<JobRow>`select ${JOB(tx)} from code_sort_jobs where org_id = ${tx.orgId} and sort_id = ${sortId} and ended_at is null order by id`
}

/** The job of a sorting that an agent job is; one that ended is none any more. */
export async function jobOf(tx: OrgTx, agentJobId: string): Promise<JobRow | null> {
  const [row] = await tx.named('specs.code_sorts.job_of')<JobRow>`select ${JOB(tx)} from code_sort_jobs where org_id = ${tx.orgId} and agent_job_id = ${agentJobId} and ended_at is null`
  return row ?? null
}

export async function setAnswered(tx: OrgTx, id: string, answered: number): Promise<void> {
  await tx.named('specs.code_sorts.job_answered')`update code_sort_jobs set answered = ${answered} where org_id = ${tx.orgId} and id = ${id}`
}

export async function endJob(tx: OrgTx, id: string, end: { costUsd: number; error: string | null }, at: Date): Promise<void> {
  await tx.named('specs.code_sorts.job_end')`update code_sort_jobs set cost_usd = ${end.costUsd}, error = ${end.error}, ended_at = ${at} where org_id = ${tx.orgId} and id = ${id}`
}

/** What the jobs that ended with an answer cost, and the characters they read. */
export async function jobCosts(tx: OrgTx, sortId: string): Promise<Array<{ chars: number; pieces: number; costUsd: number }>> {
  return tx.named('specs.code_sorts.job_costs')<{ chars: number; pieces: number; costUsd: number }>`
    select chars, answered as pieces, cost_usd::float8 as "costUsd" from code_sort_jobs where org_id = ${tx.orgId} and sort_id = ${sortId} and ended_at is not null and answered > 0 and cost_usd > 0 order by ended_at desc limit 500`
}
