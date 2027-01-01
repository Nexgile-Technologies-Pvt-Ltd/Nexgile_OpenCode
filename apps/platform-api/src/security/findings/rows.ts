/** How a finding is read out of the database, as the routes answer it (SCN-1). */
import type { OrgTx } from '@nexgile/db'
import { CODE_QUALITY_AREAS, type CodeAmount, type CodeFindingConfidence, type CodeFindingFoundBy, type CodeFindingRow, type CodeFindingSeverity, type CodeFindingSourceKind, type CodeFindingState } from '@nexgile/platform-client'
import type { OpenRepositories } from './access.ts'
import type { Dependency } from './types.ts'

type Fragment = ReturnType<OrgTx['fragment']>

export interface PersonRef {
  userId: string
  displayName: string | null
}

export interface ListedRow {
  id: string
  repositoryId: string
  repositoryName: string
  area: string
  kind: string
  cwe: number[]
  severity: CodeFindingSeverity
  severityRank: number
  confidence: CodeFindingConfidence
  title: string
  path: string | null
  startLine: number | null
  dependency: Dependency | null
  amount: CodeAmount | null
  state: CodeFindingState
  acceptedUntil: string | null
  /** Of the repair that works on it, or that repaired it. */
  pullRequest: { number: number; url: string } | null
  assignee: PersonRef | null
  foundBy: Array<{ kind: CodeFindingSourceKind; name: string; ref: string | null }>
  openedAt: Date
  lastSeenAt: Date
  version: number
}

/** SQL: whether the repository `id` is one of those that are open to the person. */
export const inOpenRepository = (tx: OrgTx, id: Fragment, { ids }: OpenRepositories): Fragment =>
  ids === null ? tx.fragment`true` : tx.fragment`${id} = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`

/** SQL: `f`, a finding, and `r`, its repository, for whom these repositories are open. A repository that is not connected any more is not there. */
export const openFindings = (tx: OrgTx, open: OpenRepositories): Fragment => tx.fragment`
  security_findings f join repositories r on r.org_id = f.org_id and r.id = f.repository_id and r.removed_at is null
  where f.org_id = ${tx.orgId} and ${inOpenRepository(tx, tx.fragment`f.repository_id`, open)}`

/** SQL: `area`, of a finding, is `wanted`; without one: it is about security, and nothing that the searches for speed, unused code, tests and barriers found (SCN-5). */
export const inArea = (tx: Pick<OrgTx, 'fragment'>, area: Fragment, wanted?: string): Fragment =>
  wanted === undefined ? tx.fragment`${area} <> all(array(select jsonb_array_elements_text(${JSON.stringify(CODE_QUALITY_AREAS)}::text::jsonb)))` : tx.fragment`${area} = ${wanted}`

/** "214 questions (one page of 50 orders)", for a file and for an agent. */
export const amountText = ({ value, unit, of }: CodeAmount): string => `${value} ${unit}${of ? ` (${of})` : ''}`

/** SQL: a person of `users` as `{ userId, displayName }`, or null. */
export const personOf = (tx: OrgTx, id: Fragment): Fragment => tx.fragment`(select jsonb_build_object('userId', u.id, 'displayName', left(u.display_name, 200)) from users u where u.id = ${id})`

/** SQL: the columns of `ListedRow` from `f` and `r`. */
export const listedColumns = (tx: OrgTx): Fragment => tx.fragment`
  f.id, f.repository_id as "repositoryId", r.full_name as "repositoryName", f.area, f.kind, to_jsonb(f.cwe) as cwe, f.severity, f.severity_rank as "severityRank", f.confidence, f.title, f.path,
  f.start_line as "startLine", f.dependency, f.amount, f.state, f.accepted_until::text as "acceptedUntil", ${personOf(tx, tx.fragment`f.assignee_id`)} as assignee, f.opened_at as "openedAt", f.last_seen_at as "lastSeenAt",
  f.version, case when f.state in ('in_repair', 'repaired') then (
    select jsonb_build_object('number', s.pr_number, 'url', s.pr_url) from security_repair_findings l join security_repairs s on s.org_id = l.org_id and s.id = l.repair_id
    where l.org_id = f.org_id and l.finding_id = f.id and s.pr_number is not null and (s.ended_at is null or s.ended_why = 'merged') order by s.asked_at desc limit 1) end as "pullRequest", (
    select coalesce(jsonb_agg(s.source order by s.first, s.source ->> 'kind', s.source ->> 'name'), '[]') from (
      select jsonb_build_object('kind', p.source_kind, 'name', p.source_name, 'ref', p.source_ref) as source, min(p.first_seen_at) as first
      from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and (p.gone_at is null or not exists (
        select 1 from security_finding_places n where n.org_id = f.org_id and n.finding_id = f.id and n.gone_at is null))
      group by p.source_kind, p.source_name, p.source_ref order by 2 limit 50) s) as "foundBy"`

/** A source of our own has the name of its kind in the database, and none in an answer: the app has the words for it. */
export const foundBy = ({ kind, name, ref }: { kind: CodeFindingSourceKind; name: string; ref: string | null }): CodeFindingFoundBy => ({ kind, name: name === kind ? '' : name, ref })

export const dependencyOf = (dependency: Dependency | null): CodeFindingRow['dependency'] =>
  dependency && { ecosystem: dependency.ecosystem, name: dependency.name, version: dependency.version, fixedIn: dependency.fixedIn ?? null }

export const rowJson = (row: ListedRow): CodeFindingRow => ({
  id: row.id,
  repository: { id: row.repositoryId, fullName: row.repositoryName },
  area: row.area,
  kind: row.kind,
  cwe: row.cwe,
  severity: row.severity,
  confidence: row.confidence,
  title: row.title,
  path: row.path,
  startLine: row.startLine,
  dependency: dependencyOf(row.dependency),
  amount: row.amount,
  state: row.state,
  acceptedUntil: row.acceptedUntil,
  pullRequest: row.pullRequest,
  assignee: row.assignee,
  foundBy: row.foundBy.map(foundBy),
  openedAt: row.openedAt.toISOString(),
  lastSeenAt: row.lastSeenAt.toISOString(),
  version: row.version,
})
