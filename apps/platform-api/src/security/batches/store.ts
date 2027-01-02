/** The rows behind "Repair in groups" (SCN-3): what is open and nobody repairs yet, and what was started. */
import type { OrgTx } from '@nexgile/db'
import type { CodeFindingSourceKind, RepairBatch, RepairBatchPiece } from '@nexgile/platform-client'
import { linkOf, type ThreadRow } from '../../cowork/threads/store.ts'
import { placeFor } from '../../modules/runners/access.ts'
import type { OpenRepositories } from '../findings/access.ts'
import { inArea, inOpenRepository, openFindings, personOf, type PersonRef } from '../findings/rows.ts'
import type { Groupable, Piece } from './groups.ts'

const MOST_ROWS = 20_000

/** One start at a time in an organisation, and one after the other whoever begins the next pull request. */
export const holdBatches = (tx: OrgTx): Promise<unknown> => tx.named('security.batches_hold')`select pg_advisory_xact_lock(hashtextextended(${`security_batches:${tx.orgId}`}, 0))`

/** Findings on the default branch that are open, that nobody repairs, and that no start has taken: of one area, or without one what is about security; of these groups alone. */
export async function groupable(tx: OrgTx, open: OpenRepositories, area?: string, groupKeys?: readonly string[]): Promise<Groupable[]> {
  const rows = await tx.named('security.groupable')<Omit<Groupable, 'repository' | 'fixes'> & { repositoryId: string; repositoryName: string; fixes: string[] }>`
    with taken as (
      select unnest(p.findings) as id from security_batch_pieces p join security_batches b on b.org_id = p.org_id and b.id = p.batch_id where p.org_id = ${tx.orgId} and b.ended_at is null and p.state <> 'ended')
    select f.id, f.version, r.id as "repositoryId", r.full_name as "repositoryName", f.area, f.kind, f.group_key as "groupKey", l.rule, f.severity, f.path, to_jsonb(f.advisories) as advisories,
      case when f.dependency is not null then jsonb_build_object('ecosystem', f.dependency ->> 'ecosystem', 'name', f.dependency ->> 'name', 'version', f.dependency ->> 'version') end as dependency,
      (select coalesce(jsonb_agg(distinct v), '[]') from (
        select f.dependency ->> 'fixedIn' as v union select e.fixed_in from security_source_entries e where e.org_id = f.org_id and e.finding_id = f.id and e.state = 'open') x where v is not null) as fixes,
      l.places || coalesce((
        select jsonb_agg(jsonb_build_object('kind', 'scanner', 'name', n.name, 'entries', n.entries)) from (
          select s.name, count(*) as entries from security_source_entries e join security_source_projects p on p.org_id = e.org_id and p.id = e.project_id join security_sources s on s.org_id = p.org_id and s.id = p.source_id
          where e.org_id = f.org_id and e.finding_id = f.id and e.state = 'open' group by s.name) n), '[]') as "seenBy"
    from (select f.* from ${openFindings(tx, open)} and ${inArea(tx, tx.fragment`f.area`, area)} and ${groupKeys ? tx.fragment`f.group_key = any(array(select jsonb_array_elements_text(${JSON.stringify(groupKeys)}::text::jsonb)))` : tx.fragment`true`} and f.state in ('new', 'confirmed') and f.id not in (select id from taken) order by f.severity_rank, f.id limit ${MOST_ROWS}) f
      join repositories r on r.org_id = f.org_id and r.id = f.repository_id
      cross join lateral (
        select min(p.source_rule) as rule, count(*) as n, coalesce(jsonb_agg(jsonb_build_object('kind', p.source_kind, 'name', p.source_name, 'entries', 1)) filter (where not exists (
            select 1 from security_source_entries e join security_source_projects j on j.org_id = e.org_id and j.id = e.project_id join security_sources s on s.org_id = j.org_id and s.id = j.source_id and s.name = p.source_name
            where e.org_id = f.org_id and e.finding_id = f.id and p.source_kind = 'scanner')), '[]') as places
        from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.gone_at is null and p.branch = r.default_branch) l
    where l.n > 0 order by f.severity_rank, f.id`
  return rows.map(({ repositoryId, repositoryName, ...row }) => ({ ...row, repository: { id: repositoryId, fullName: repositoryName } }))
}

export interface BatchRow {
  id: string
  what: 'packages' | 'rule'
  groupKey: string
  area: string | null
  kind: string | null
  rule: string | null
  note: string | null
  askedBy: string | null
}
export interface PieceRow {
  batchId: string
  n: number
  repositoryId: string
  packages: StoredPackage[]
  findings: string[]
}
export type StoredPackage = Pick<Piece['packages'][number], 'ecosystem' | 'name' | 'from' | 'files' | 'step'> & { to: string | null }

export async function insertBatch(tx: OrgTx, batch: BatchRow, pieces: readonly Piece[], now: Date): Promise<void> {
  await tx.named('security.batch_insert')`
    insert into security_batches (org_id, id, kind, group_key, area, finding_kind, rule, note, asked_by, asked_at)
    values (${tx.orgId}, ${batch.id}, ${batch.what}, ${batch.groupKey}, ${batch.area}, ${batch.kind}, ${batch.rule}, ${batch.note}, ${batch.askedBy}, ${now})`
  const rows = pieces.map(({ repository, packages, findings }, i) => ({
    n: i + 1, repository_id: repository.id, findings: findings.map(({ id }) => id), packages: packages.map(({ ecosystem, name, from, to, files, step }): StoredPackage => ({ ecosystem, name, from, to, files, step })),
  }))
  await tx.named('security.batch_pieces_insert')`
    insert into security_batch_pieces (org_id, batch_id, n, repository_id, packages, findings, changed_at)
    select ${tx.orgId}::uuid, ${batch.id}::uuid, r.n, r.repository_id, r.packages, r.findings, ${now} from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(n integer, repository_id uuid, packages jsonb, findings uuid[])`
}

/** The newest start of this group that has not ended: whoever presses twice gets it again. */
export async function openBatchOf(tx: OrgTx, groupKey: string): Promise<string | null> {
  const [row] = await tx.named('security.batch_of_group')<{ id: string }>`select id from security_batches where org_id = ${tx.orgId} and group_key = ${groupKey} and ended_at is null and stopped_at is null order by asked_at desc limit 1`
  return row?.id ?? null
}

/** Pull requests of groups that are open now, or whose thread works. */
export async function openNow(tx: OrgTx): Promise<number> {
  const [row] = await tx.named('security.batches_open_now')<{ n: number }>`
    select count(*)::int as n from security_batch_pieces p join security_repairs s on s.org_id = p.org_id and s.id = p.repair_id where p.org_id = ${tx.orgId} and p.state = 'working' and s.ended_at is null`
  return row!.n
}

/** What the repairs say about their pieces, and which starts are over with that. */
export async function followRepairs(tx: OrgTx, now: Date): Promise<void> {
  await tx.named('security.batch_pieces_follow')`
    update security_batch_pieces p set state = case when s.ended_at is null then 'working' else 'ended' end, outcome = s.ended_why, why = null, changed_at = ${now}
    from security_repairs s, security_batches b where p.org_id = ${tx.orgId} and s.org_id = p.org_id and s.id = p.repair_id and b.org_id = p.org_id and b.id = p.batch_id and b.asked_at > ${new Date(now.getTime() - FOLLOWED_MS)}
      and (p.state <> case when s.ended_at is null then 'working' else 'ended' end or p.outcome is distinct from s.ended_why)`
  // the repair was deleted with its repository or by somebody
  await tx.named('security.batch_pieces_lost')`update security_batch_pieces set state = 'ended', outcome = 'no_change', changed_at = ${now} where org_id = ${tx.orgId} and state = 'working' and repair_id is null`
  // what keeps one after the other from being done, such as an AI provider without credit, keeps the others from it too
  await tx.named('security.batches_failing')`
    update security_batch_pieces p set state = 'ended', outcome = 'left_out', why = 'failing', changed_at = ${now} where p.org_id = ${tx.orgId} and p.state = 'waiting' and (
      select count(*) = ${FAILS_TO_STOP} and bool_and(last.failed) from (
        select o.state = 'ended' and o.outcome = 'no_change' and coalesce(t.state = 'failed', false) as failed from security_batch_pieces o
          join security_repairs s on s.org_id = o.org_id and s.id = o.repair_id left join cowork_threads t on t.org_id = s.org_id and t.id = s.thread_id
        where o.org_id = p.org_id and o.batch_id = p.batch_id and o.state = 'ended' order by o.changed_at desc, o.n desc limit ${FAILS_TO_STOP}) last)`
  await tx.named('security.batches_end')`
    update security_batches b set ended_at = ${now}, held_by = null where b.org_id = ${tx.orgId} and b.ended_at is null and not exists (
      select 1 from security_batch_pieces p where p.org_id = b.org_id and p.batch_id = b.id and p.state <> 'ended')`
  await tx.named('security.batches_open_again')`
    update security_batches b set ended_at = null where b.org_id = ${tx.orgId} and b.ended_at is not null and b.asked_at > ${new Date(now.getTime() - FOLLOWED_MS)} and exists (
      select 1 from security_batch_pieces p where p.org_id = b.org_id and p.batch_id = b.id and p.state <> 'ended')`
}
/** So many that failed after one another end a start: the others would only cost time and money. */
const FAILS_TO_STOP = 3
/** A thread may go on after its end; so long the group hears of it. */
const FOLLOWED_MS = 90 * 86_400_000

/** The piece that begins next: of the oldest start first. */
export async function nextPiece(tx: OrgTx): Promise<{ batch: BatchRow; piece: PieceRow } | null> {
  const [row] = await tx.named('security.batch_next')<BatchRow & PieceRow>`
    select b.id, b.kind as what, b.group_key as "groupKey", b.area, b.finding_kind as kind, b.rule, b.note, b.asked_by as "askedBy", p.batch_id as "batchId", p.n, p.repository_id as "repositoryId", p.packages, to_jsonb(p.findings) as findings
    from security_batch_pieces p join security_batches b on b.org_id = p.org_id and b.id = p.batch_id and b.ended_at is null and b.stopped_at is null where p.org_id = ${tx.orgId} and p.state = 'waiting' order by b.asked_at, b.id, p.n limit 1`
  if (!row) return null
  const { batchId, n, repositoryId, packages, findings, ...batch } = row
  return { batch, piece: { batchId, n, repositoryId, packages, findings } }
}

export const leaveOut = (tx: OrgTx, now: Date, { batchId, n }: Pick<PieceRow, 'batchId' | 'n'>, why: NonNullable<RepairBatchPiece['why']>): Promise<unknown> => tx.named('security.batch_leave_out')`
  update security_batch_pieces set state = 'ended', outcome = 'left_out', why = ${why}, changed_at = ${now} where org_id = ${tx.orgId} and batch_id = ${batchId} and n = ${n} and state = 'waiting'`

export const heldBy = (tx: OrgTx, why: RepairBatch['heldBy']): Promise<unknown> => tx.named('security.batches_held')`
  update security_batches b set held_by = case when exists (select 1 from security_batch_pieces p where p.org_id = b.org_id and p.batch_id = b.id and p.state = 'waiting') then ${why} end where b.org_id = ${tx.orgId} and b.ended_at is null`

interface ShownPiece {
  batchId: string
  n: number
  repositoryId: string
  repositoryName: string | null
  isOpen: boolean
  state: 'waiting' | 'working' | 'ended'
  outcome: 'merged' | 'closed' | 'no_change' | 'left_out' | null
  why: RepairBatchPiece['why']
  packages: StoredPackage[]
  findings: number
  closes: Array<{ kind: CodeFindingSourceKind; name: string; entries: number }>
  prNumber: number | null
  prUrl: string | null
  threadState: ThreadRow['state'] | null
  /** Its workspace could not start: the thread goes on when somebody starts the workspace again. */
  isWorkspaceDown: boolean
  threadPullRequest: Pick<NonNullable<ThreadRow['pullRequest']>, 'state' | 'checks'> | null
  report: string | null
  question: string | null
  workspaceId: string | null
  orgSlug: string
  runnerProjectSlug: string | null
  runnerThreadId: string | null
}

const ENDED: ReadonlySet<string> = new Set(['finished', 'failed', 'stopped'])
function stateOf({ state, outcome, threadState, isWorkspaceDown, threadPullRequest: pr }: ShownPiece): RepairBatchPiece['state'] {
  if (state === 'waiting') return 'waiting'
  if (outcome) return outcome
  // it goes on when a person answered: whoever looks at the group has to hear of it
  if (threadState === 'needs_you') return 'asks'
  if (isWorkspaceDown && threadState !== null && !ENDED.has(threadState)) return 'no_workspace'
  // while the thread works its pull request may be a draft whose tests fail: that says nothing yet
  if (!pr || (threadState !== null && !ENDED.has(threadState))) return 'working'
  return pr.state === 'draft' || pr.checks === 'failing' ? 'tests_fail' : 'ready'
}

export async function shownBatches(tx: OrgTx, open: OpenRepositories, viewer: { userId: string | null; publicUrl: string; mayStop: boolean }, which: { id: string } | { area: string | undefined }): Promise<RepairBatch[]> {
  const batches = await tx.named('security.batches')<Omit<BatchRow, 'askedBy' | 'note'> & { askedBy: PersonRef | null; askedAt: Date; endedAt: Date | null; isStopped: boolean; heldBy: RepairBatch['heldBy'] }>`
    select b.id, b.kind as what, b.group_key as "groupKey", b.area, b.finding_kind as kind, b.rule, ${personOf(tx, tx.fragment`b.asked_by`)} as "askedBy", b.asked_at as "askedAt", b.ended_at as "endedAt", b.stopped_at is not null as "isStopped", b.held_by as "heldBy"
    from security_batches b where b.org_id = ${tx.orgId} and ${'id' in which ? tx.fragment`b.id = ${which.id}` : inArea(tx, tx.fragment`coalesce(b.area, '')`, which.area)} order by b.ended_at is null desc, b.asked_at desc, b.id desc limit 20`
  const pieces = await tx.named('security.batch_pieces')<ShownPiece>`
    select p.batch_id as "batchId", p.n, p.repository_id as "repositoryId", r.full_name as "repositoryName", ${inOpenRepository(tx, tx.fragment`p.repository_id`, open)} as "isOpen", p.state, p.outcome, p.why, p.packages, cardinality(p.findings) as findings,
      s.pr_number as "prNumber", s.pr_url as "prUrl", t.state as "threadState", exists (select 1 from workspaces w where w.org_id = t.org_id and w.id = t.workspace_id and w.state = 'failed') as "isWorkspaceDown", case when t.pr_url is null then null else json_build_object('state', coalesce(t.pr_state, 'open'), 'checks', coalesce(t.pr_checks, 'none')) end as "threadPullRequest", t.report, t.question ->> 'text' as question, t.workspace_id as "workspaceId", (select o.slug from organizations o where o.id = p.org_id) as "orgSlug",
      t.runner_project_slug as "runnerProjectSlug", t.runner_thread_id as "runnerThreadId",
      coalesce((select jsonb_agg(jsonb_build_object('kind', c.kind, 'name', c.name, 'entries', c.entries) order by c.entries desc, c.name) from (
        select 'scanner' as kind, src.name, count(*) as entries from security_source_entries e join security_source_projects j on j.org_id = e.org_id and j.id = e.project_id join security_sources src on src.org_id = j.org_id and src.id = j.source_id
          where e.org_id = p.org_id and e.finding_id = any(p.findings) group by src.name
        union all
        select l.source_kind, l.source_name, count(distinct l.finding_id) from security_finding_places l where l.org_id = p.org_id and l.finding_id = any(p.findings)
          and not (l.source_kind = 'scanner' and exists (select 1 from security_sources src where src.org_id = l.org_id and src.name = l.source_name)) group by l.source_kind, l.source_name) c), '[]') as closes
    from security_batch_pieces p join repositories r on r.org_id = p.org_id and r.id = p.repository_id left join security_repairs s on s.org_id = p.org_id and s.id = p.repair_id left join cowork_threads t on t.org_id = s.org_id and t.id = s.thread_id
    where p.org_id = ${tx.orgId} and p.batch_id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(batches.map((one) => one.id))}::text::jsonb))) order by p.batch_id, p.n`
  const roles = new Map<string, boolean>()
  const mayOpen = async (workspaceId: string): Promise<boolean> => {
    if (viewer.userId === null) return false
    if (!roles.has(workspaceId)) roles.set(workspaceId, (await placeFor(tx, workspaceId, viewer.userId)) !== null)
    return roles.get(workspaceId)!
  }
  const shown: RepairBatch[] = []
  for (const { groupKey, askedAt, endedAt, ...batch } of batches) {
    const mine: RepairBatchPiece[] = []
    // of a repository that is not open to them nothing is said, not even that it is there
    for (const piece of pieces.filter((one) => one.batchId === batch.id && one.isOpen)) {
      const isMine = piece.workspaceId !== null && (await mayOpen(piece.workspaceId))
      const state = stateOf(piece)
      const said = { asks: piece.question, no_change: piece.report } as Partial<Record<RepairBatchPiece['state'], string | null>>
      mine.push({
        n: piece.n, repository: { id: piece.repositoryId, fullName: piece.repositoryName! }, state, packages: piece.packages.map(({ name, from, to }) => ({ name, from, to })), findings: piece.findings, closes: piece.closes,
        pullRequest: piece.prNumber === null ? null : { number: piece.prNumber, url: piece.prUrl! }, why: piece.why, said: (isMine && said[state]?.slice(0, 2_000)) || null,
        link: isMine ? linkOf({ state: piece.threadState!, orgSlug: piece.orgSlug, workspaceId: piece.workspaceId!, runnerProjectSlug: piece.runnerProjectSlug, runnerThreadId: piece.runnerThreadId }, viewer.publicUrl) : null,
      })
    }
    if (mine.length === 0) continue
    shown.push({ ...batch, key: groupKey, askedAt: askedAt.toISOString(), endedAt: endedAt?.toISOString() ?? null, pieces: mine, mayStop: viewer.mayStop && endedAt === null && !batch.isStopped && mine.some(({ state }) => state === 'waiting') })
  }
  return shown
}
