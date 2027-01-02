/** What the page Security reads (SCN-1): the list with its filters, one finding with its history, groups, numbers and settings. */
import type { OrgTx } from '@nexgile/db'
import {
  CODE_FINDING_LIMITS, type CodeFinding, type CodeFindingEvent, type CodeFindingGroup, type CodeFindingNumbers, type CodeFindingRow, type CodeFindingSettings, type CodeFindingSeverity, type CodeFindingSourceKind,
  type CodeFindingEntry, type CodeFindingState, CODE_FINDING_SEVERITIES,
} from '@nexgile/platform-client'
import { isQualityArea } from '@nexgile/shared/security-scan/quality-kinds'
import { ApiError } from '../../http/errors.ts'
import { isMoment } from '../../http/moments.ts'
import { filePage } from '../../specs/repo-sync/host-pages.ts'
import { holdsWords } from '../../text-search/looked-for.ts'
import type { OpenRepositories } from './access.ts'
import { readRepair } from './repair.ts'
import { foundBy, inArea, inOpenRepository, listedColumns, type ListedRow, openFindings, personOf, type PersonRef, rowJson } from './rows.ts'
import type { CodeWindow } from '@nexgile/shared/security-scan/fingerprint'

type Fragment = ReturnType<OrgTx['fragment']>

/** What somebody wants to see of the list; the query of the routes, read. */
export interface Filter {
  query?: string
  repositoryId?: string
  area?: string
  kind?: string
  group?: string
  severity?: CodeFindingSeverity
  state: CodeFindingState | 'open' | 'all'
  source?: CodeFindingSourceKind
  assignee?: 'me' | 'nobody'
}

function chosen(tx: OrgTx, f: Filter, userId: string | null): Fragment {
  const all: Fragment[] = []
  if (f.state === 'open') all.push(tx.fragment`f.is_open`)
  else if (f.state !== 'all') all.push(tx.fragment`f.state = ${f.state}`)
  if (f.repositoryId) all.push(tx.fragment`f.repository_id = ${f.repositoryId}`)
  all.push(inArea(tx, tx.fragment`f.area`, f.area))
  if (f.kind) all.push(tx.fragment`f.kind = ${f.kind}`)
  if (f.group) all.push(tx.fragment`f.group_key = ${f.group}`)
  if (f.severity) all.push(tx.fragment`f.severity = ${f.severity}`)
  if (f.source) all.push(tx.fragment`exists (select 1 from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id and p.source_kind = ${f.source})`)
  if (f.assignee === 'nobody') all.push(tx.fragment`f.assignee_id is null`)
  if (f.assignee === 'me') all.push(userId === null ? tx.fragment`false` : tx.fragment`f.assignee_id = ${userId}`)
  if (f.query) {
    const cwe = /^cwe[-\s]?(\d{1,5})$/i.exec(f.query)?.[1]
    all.push(
      cwe
        ? tx.fragment`${Number(cwe)}::integer = any(f.cwe)`
        : holdsWords(tx, tx.fragment`concat_ws(' ', f.title, f.path, f.dependency ->> 'name', array_to_string(f.advisories, ' '), r.full_name)`, f.query),
    )
  }
  return all.reduce((sql, one) => tx.fragment`${sql} and ${one}`, tx.fragment``)
}

interface Cursor {
  s: number
  o: string
  i: string
}

const cursorOf = (row: ListedRow): string => Buffer.from(JSON.stringify({ s: row.severityRank, o: row.openedAt.toISOString(), i: row.id } satisfies Cursor)).toString('base64url')

function readCursor(cursor: string): Cursor {
  try {
    const c = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Cursor
    if (Number.isInteger(c.s) && Math.abs(c.s) < 100 && isMoment(c.o) && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(c.i)) return c
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not one that this list gave' }] })
}

/** The worst first, and the newest of these. */
export async function listFindings(tx: OrgTx, open: OpenRepositories, userId: string | null, filter: Filter, page: { limit: number; cursor?: string }) {
  const where = chosen(tx, filter, userId)
  const after = page.cursor === undefined ? null : readCursor(page.cursor)
  const rows = await tx.named('security.list')<ListedRow>`
    select ${listedColumns(tx)} from ${openFindings(tx, open)} ${where}
      ${after ? tx.fragment`and (f.severity_rank > ${after.s} or (f.severity_rank = ${after.s} and (f.opened_at, f.id) < (${after.o}::timestamptz, ${after.i}::uuid)))` : tx.fragment``}
    order by f.severity_rank, f.opened_at desc, f.id desc limit ${page.limit + 1}`
  const [counted] = await tx.named('security.count')<{ n: number }>`select count(*)::integer as n from ${openFindings(tx, open)} ${where}`
  const items = rows.slice(0, page.limit)
  return { items: items.map(rowJson), nextCursor: rows.length > page.limit ? cursorOf(items.at(-1)!) : null, total: counted!.n }
}

/** These findings as the list shows them, in the same order. */
export async function rowsOf(tx: OrgTx, open: OpenRepositories, ids: readonly string[]): Promise<CodeFindingRow[]> {
  const rows = await tx.named('security.rows')<ListedRow>`
    select ${listedColumns(tx)} from ${openFindings(tx, open)} and f.id = any(array(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb)))`
  const by = new Map(rows.map((row) => [row.id, row]))
  return ids.flatMap((id) => by.get(id) ?? []).map(rowJson)
}

/** Every finding of the filter, for a file. */
export async function everyFinding(tx: OrgTx, open: OpenRepositories, userId: string | null, filter: Filter): Promise<FileRow[]> {
  return tx.named('security.file')<FileRow>`
    select ${listedColumns(tx)}, f.end_line as "endLine", ${reachOf(tx)} as reach, f.description, to_jsonb(f.steps) as steps, f.proposal, f.code, to_jsonb(f.advisories) as advisories, f.print_exact as "printExact", f.state_reason as "stateReason",
      f.first_seen_at as "firstSeenAt", f.closed_at as "closedAt", r.html_url as "repositoryUrl", r.default_branch as "defaultBranch", (
        select p.commit_sha from security_finding_places p where p.org_id = f.org_id and p.finding_id = f.id order by p.gone_at is null desc, p.branch = r.default_branch desc, p.last_seen_at desc limit 1) as commit
    from ${openFindings(tx, open)} ${chosen(tx, filter, userId)}
    order by r.full_name, f.severity_rank, f.opened_at desc, f.id desc limit ${CODE_FINDING_LIMITS.perFile + 1}`
}

export interface FileRow extends ListedRow {
  endLine: number | null
  description: string | null
  steps: string[]
  proposal: string | null
  code: CodeWindow | null
  advisories: string[]
  printExact: string | null
  stateReason: string | null
  firstSeenAt: Date
  closedAt: Date | null
  repositoryUrl: string | null
  defaultBranch: string | null
  commit: string | null
}

interface OneRow extends ListedRow {
  endLine: number | null
  description: string | null
  steps: string[]
  proposal: string | null
  code: CodeWindow | null
  advisories: string[]
  stateReason: string | null
  stateBy: PersonRef | null
  stateAt: Date
  firstSeenAt: Date
  groupKey: string
  reach: CodeFinding['reach']
  provider: string
  htmlUrl: string | null
  defaultBranch: string | null
}

interface PlaceRow {
  branch: string
  kind: CodeFindingSourceKind
  name: string
  ref: string | null
  rule: string | null
  url: string | null
  path: string | null
  startLine: number | null
  endLine: number | null
  commit: string | null
  firstSeenAt: Date
  lastSeenAt: Date
  goneAt: Date | null
  goneWhy: 'scan' | 'merged' | 'branch' | 'taken_out' | null
}

interface EventRow {
  id: string
  at: Date
  what: CodeFindingEvent['what']
  from: string | null
  to: string | null
  details: Record<string, unknown>
  reason: string | null
  by: PersonRef | null
  assignee: PersonRef | null
}

const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

function eventJson(e: EventRow): CodeFindingEvent {
  const d = e.details
  const source = d.source as { kind: CodeFindingSourceKind; name: string; ref: string | null } | undefined
  return {
    id: e.id, at: e.at.toISOString(), what: e.what, from: e.from, to: e.to, because: text(d.because) as CodeFindingEvent['because'], source: source ? foundBy({ ...source, ref: source.ref ?? null }) : null,
    branch: text(d.branch), commit: text(d.commit), fromPath: text(d.fromPath), toPath: text(d.toPath) ?? text(d.path), line: typeof d.line === 'number' ? d.line : null, until: text(d.until), assignee: e.assignee,
    reason: e.reason, by: e.by,
  }
}

export interface Viewer {
  /** Null: a token of the organisation. */
  userId: string | null
  mayAccept: boolean
  publicUrl: string
}

/** One finding with everything about it; 404 also for one of a repository that is not open to them. */
export async function readFinding(tx: OrgTx, open: OpenRepositories, id: string, viewer: Viewer): Promise<CodeFinding> {
  const [row] = await tx.named('security.get')<OneRow>`
    select ${listedColumns(tx)}, f.end_line as "endLine", ${reachOf(tx)} as reach, f.description, to_jsonb(f.steps) as steps, f.proposal, f.code, to_jsonb(f.advisories) as advisories, f.state_reason as "stateReason",
      ${personOf(tx, tx.fragment`f.state_by`)} as "stateBy", f.state_at as "stateAt", f.first_seen_at as "firstSeenAt", f.group_key as "groupKey", r.provider, r.html_url as "htmlUrl", r.default_branch as "defaultBranch"
    from ${openFindings(tx, open)} and f.id = ${id}`
  if (!row) throw new ApiError('not_found')
  const places = await tx.named('security.places')<PlaceRow>`
    select branch, source_kind as kind, source_name as name, source_ref as ref, source_rule as rule, source_url as url, path, start_line as "startLine", end_line as "endLine", commit_sha as commit,
      first_seen_at as "firstSeenAt", last_seen_at as "lastSeenAt", gone_at as "goneAt", gone_why as "goneWhy"
    from security_finding_places where org_id = ${tx.orgId} and finding_id = ${id} order by gone_at is null desc, branch = ${row.defaultBranch} desc, last_seen_at desc, source_kind, source_name, branch limit 200`
  const events = await tx.named('security.events')<EventRow>`
    select e.id, e.at, e.what, e.from_state as "from", e.to_state as "to", e.details, e.reason, ${personOf(tx, tx.fragment`e.by_user`)} as by,
      ${personOf(tx, tx.fragment`(e.details ->> 'assigneeId')::uuid`)} as assignee
    from security_finding_events e where e.org_id = ${tx.orgId} and e.finding_id = ${id} order by e.at desc, e.id desc limit 200`
  const similar = await tx.named('security.similar')<ListedRow & { total: number }>`
    select ${listedColumns(tx)}, count(*) over ()::integer as total from ${openFindings(tx, open)} and f.group_key = ${row.groupKey} and f.id <> ${id}
    order by f.is_open desc, f.severity_rank, f.opened_at desc, f.id desc limit 5`
  const seen = places.find((p) => p.path === row.path) ?? places[0]
  return {
    ...rowJson(row),
    endLine: row.endLine,
    fileUrl: row.path === null ? null : filePage({ provider: row.provider, htmlUrl: row.htmlUrl }, { path: row.path, commit: seen?.commit ?? null, branch: seen?.branch ?? null, from: row.startLine, to: row.endLine }),
    description: row.description,
    steps: row.steps,
    proposal: row.proposal,
    code: row.code && { startLine: row.code.startLine, lines: [...row.code.lines] },
    advisories: row.advisories,
    stateReason: row.stateReason,
    stateBy: row.stateBy,
    stateAt: row.stateAt.toISOString(),
    firstSeenAt: row.firstSeenAt.toISOString(),
    places: places.map((p) => ({
      branch: p.branch, isDefaultBranch: p.branch === row.defaultBranch, source: foundBy(p), rule: p.rule, url: p.url, path: p.path, startLine: p.startLine, endLine: p.endLine, commit: p.commit,
      firstSeenAt: p.firstSeenAt.toISOString(), lastSeenAt: p.lastSeenAt.toISOString(), goneAt: p.goneAt?.toISOString() ?? null, goneWhy: p.goneWhy,
    })),
    events: events.map(eventJson),
    groupKey: row.groupKey,
    similar: { items: similar.map(rowJson), total: similar[0]?.total ?? 0 },
    repair: await readRepair(tx, { findingId: id }, viewer),
    entries: await readEntries(tx, id),
    reach: row.reach,
    mayAccept: viewer.mayAccept,
  }
}

const reachOf = (tx: OrgTx) => tx.fragment`case when f.reach is not null then jsonb_build_object('reach', f.reach, 'by', nullif(f.reach_by, ${CODE_GRAPH}), 'from', coalesce(f.reach_from, '[]'),
  'at', to_char(f.reach_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) end`
/** `security_findings.reach_by` of the code graph of a workspace; the others are names of scanners. */
export const CODE_GRAPH = 'code_graph'

/** What of other scanners this finding is (SCN-3), the open ones first. */
async function readEntries(tx: OrgTx, findingId: string): Promise<CodeFinding['entries']> {
  const rows = await tx.named('security.entries')<Omit<CodeFindingEntry, 'lastSeenAt'> & { lastSeenAt: Date }>`
    select s.name as source, e.number, e.url, e.state, e.wants is not null as "isWaiting", e.refused, e.last_seen_at as "lastSeenAt"
    from security_source_entries e join security_source_projects p on p.org_id = e.org_id and p.id = e.project_id join security_sources s on s.org_id = p.org_id and s.id = p.source_id
    where e.org_id = ${tx.orgId} and e.finding_id = ${findingId} order by e.state = 'open' desc, lower(s.name), e.key limit 50`
  return rows.map((row) => ({ ...row, lastSeenAt: row.lastSeenAt.toISOString() }))
}

interface GroupRow {
  key: string
  repository: { id: string; fullName: string } | null
  area: string | null
  kind: string | null
  dependency: Dependency | null
  worst: number
  total: number
  repositories: number
}
type Dependency = { ecosystem: string; name: string }

/** By repository, or by what is alike: the same kind, or the same package. The worst first, and the largest of these. */
export async function listGroups(tx: OrgTx, open: OpenRepositories, userId: string | null, filter: Filter, by: 'repository' | 'alike'): Promise<CodeFindingGroup[]> {
  const where = chosen(tx, filter, userId)
  const rows =
    by === 'repository'
      ? await tx.named('security.groups_repository')<GroupRow>`
          select r.id::text as key, jsonb_build_object('id', r.id, 'fullName', r.full_name) as repository, null as area, null as kind, null::jsonb as dependency, min(f.severity_rank)::integer as worst,
            count(*)::integer as total, 1 as repositories
          from ${openFindings(tx, open)} ${where} group by r.id, r.full_name order by worst, total desc, r.full_name limit 1000`
      : await tx.named('security.groups_alike')<GroupRow>`
          select f.group_key as key, null::jsonb as repository, min(f.area) as area, min(f.kind) as kind,
            (array_agg(f.dependency) filter (where f.dependency is not null))[1] as dependency, min(f.severity_rank)::integer as worst, count(*)::integer as total, count(distinct f.repository_id)::integer as repositories
          from ${openFindings(tx, open)} ${where} group by f.group_key order by worst, total desc, f.group_key limit 1000`
  return rows.map(({ worst, dependency, ...row }) => ({
    ...row,
    dependency: dependency && row.key.startsWith('package:') ? { ecosystem: dependency.ecosystem, name: dependency.name } : null,
    rule: row.key.startsWith('rule:') ? row.key.split(':').slice(2).join(':').slice(0, 300) : null,
    worst: CODE_FINDING_SEVERITIES[worst]!,
  }))
}

export interface MayDo {
  mayWrite: boolean
  mayManage: boolean
  mayRepair: boolean
}

const WEEK = 7 * 86_400_000
const MONTH = 30 * 86_400_000

/** Of everything about security, or of one area. */
export async function readNumbers(tx: OrgTx, open: OpenRepositories, now: Date, may: MayDo, area?: string): Promise<CodeFindingNumbers> {
  const mine = inArea(tx, tx.fragment`f.area`, area)
  const [week, month] = [new Date(now.getTime() - WEEK), new Date(now.getTime() - MONTH)]
  const [n] = await tx.named('security.numbers')<{
    open: Record<CodeFindingSeverity, number>
    before: Record<CodeFindingSeverity, number>
    repositories: number
    repaired30: number
    hours: number | null
    notAProblem: number
    accepted: number
  }>`
    with past as (
      -- what it was a week ago: where its first change after that began
      select distinct on (e.finding_id) e.finding_id, e.from_state from security_finding_events e
      where e.org_id = ${tx.orgId} and e.what = 'state' and e.at > ${week} order by e.finding_id, e.at, e.id),
    dropped as (
      -- gone only because their branch was deleted, or because a scanner belongs to another repository: nobody repaired them
      select e.finding_id, e.at from security_finding_events e where e.org_id = ${tx.orgId} and e.what = 'state' and e.at > ${month} and e.details ->> 'because' in ('branch', 'taken_out')),
    listed as (
      select f.id, f.severity, f.state, f.is_open, f.repository_id, f.first_seen_at, f.opened_at, f.closed_at,
        f.state = 'repaired' and f.closed_at > ${month} and not exists (select 1 from dropped d where d.finding_id = f.id and d.at = f.closed_at) as is_repaired
      from ${openFindings(tx, open)} and ${mine}),
    mine as (
      select l.*, l.first_seen_at <= ${week} and coalesce(p.from_state, l.state) in ('new', 'confirmed', 'in_repair') as was_open from listed l left join past p on p.finding_id = l.id),
    counted as (select severity, count(*) filter (where is_open)::integer as open, count(*) filter (where was_open)::integer as before from mine group by severity)
    select (select coalesce(jsonb_object_agg(severity, open), '{}') from counted) as open, (select coalesce(jsonb_object_agg(severity, before), '{}') from counted) as before,
      count(distinct repository_id) filter (where is_open)::integer as repositories, count(*) filter (where is_repaired)::integer as "repaired30",
      percentile_cont(0.5) within group (order by extract(epoch from closed_at - opened_at) / 3600) filter (where is_repaired) as hours,
      count(*) filter (where state = 'not_a_problem')::integer as "notAProblem", count(*) filter (where state = 'accepted')::integer as accepted
    from mine`
  const areas = await tx.named('security.areas')<{ area: string; open: number }>`
    select f.area, count(*) filter (where f.is_open)::integer as open from ${openFindings(tx, open)} group by f.area order by f.area = 'security' desc, f.area limit 50`
  const found = await tx.named('security.found')<{ id: string; fullName: string; open: number }>`
    select r.id, r.full_name as "fullName", count(*) filter (where f.is_open)::integer as open from ${openFindings(tx, open)} and ${mine} group by r.id, r.full_name order by r.full_name limit 1000`
  const [asked] = await tx.named('security.asked')<{ was: boolean }>`select exists (
      select 1 from security_takes t where t.org_id = ${tx.orgId} and t.area is not distinct from ${area !== undefined && isQualityArea(area) ? area : null}::text and ${inOpenRepository(tx, tx.fragment`t.repository_id`, open)}) as was`
  const settings = await readSettings(tx)
  const each = (counts: Partial<Record<CodeFindingSeverity, number>>) => ({ critical: counts.critical ?? 0, high: counts.high ?? 0, medium: counts.medium ?? 0, low: counts.low ?? 0 })
  return {
    open: each(n!.open), weekAgo: each(n!.before), repositories: n!.repositories, repaired30: n!.repaired30, hoursUntilRepaired: n!.hours === null ? null : Math.max(0, Math.round(Number(n!.hours) * 10) / 10),
    notAProblem: n!.notAProblem, accepted: n!.accepted, areas: [...areas], found: [...found], isAsked: asked!.was, notShown: open.problem, ...may, mayAccept: may.mayWrite && (may.mayManage || !settings.acceptNeedsAdmin),
  }
}

/** Until an organisation says otherwise: as many pull requests as somebody reads in a day. */
export const REPAIRS_AT_ONCE = 5

export async function readSettings(tx: OrgTx): Promise<CodeFindingSettings> {
  const [row] = await tx.named('security.settings')<{ acceptNeedsAdmin: boolean; tellFrom: CodeFindingSettings['tellFrom']; repairsAtOnce: number; version: number; changedAt: Date }>`
    select accept_needs_admin as "acceptNeedsAdmin", tell_from as "tellFrom", repairs_at_once as "repairsAtOnce", version, changed_at as "changedAt" from security_settings where org_id = ${tx.orgId}`
  return row ? { ...row, changedAt: row.changedAt.toISOString() } : { acceptNeedsAdmin: false, tellFrom: 'high', repairsAtOnce: REPAIRS_AT_ONCE, version: 0, changedAt: null }
}
